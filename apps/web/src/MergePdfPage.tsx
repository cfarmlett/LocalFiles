import {
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { LocalPdfAdapter, type PdfAdapter } from "@localfiles/pdf";

import { createAsyncOperationTracker } from "./asyncOperationToken";
import { getHistoryKey } from "./BarButton";
import {
  useCarriedFiles,
  type CarriedFiles,
  type FilesPickedHandler,
  type ToolFile,
} from "./carriedFiles";
import { ClearFilesButton } from "./ClearFilesButton";
import {
  buildMergeFileItem,
  getPdfErrorMessage,
  mergeFiles,
  sortFilesByNaturalFilename,
  unsupportedFilesMessage,
  validatePdfFile,
  type MergeFileItem,
  type MergeResult,
} from "./mergeWorkflow";
import { useExportResultUrls, type ExportResult } from "./exportResults";
import { createItemId } from "./itemId";
import { MergeBar } from "./merge/MergeBar";
import { MergeList } from "./merge/MergeList";
import {
  mergeSessionReducer,
  newMergeSession,
  type MergeAction,
} from "./merge/mergeSession";
import {
  openLocalPreview,
  type OpenPreview,
} from "./pageGrid/openLocalPreview";
import { PdfFilePicker } from "./PdfFilePicker";

export type MergePdfPageProps = Readonly<{
  adapter?: PdfAdapter;
  carried?: CarriedFiles;
  onClearFiles?: () => void;
  onFilesPicked?: FilesPickedHandler;
  openPreview?: OpenPreview;
}>;

const defaultAdapter = new LocalPdfAdapter();

export function MergePdfPage({
  adapter = defaultAdapter,
  carried,
  onClearFiles,
  onFilesPicked,
  openPreview = openLocalPreview,
}: MergePdfPageProps) {
  const [session, dispatch] = useReducer(mergeSessionReducer, newMergeSession);
  const { files } = session;
  const [announcement, setAnnouncement] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  /** Why there is no merged PDF, as opposed to why there is no PDF to merge. */
  const [problem, setProblem] = useState<string>();
  const [readingFiles, setReadingFiles] = useState<readonly File[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<readonly File[]>([]);
  const [isMerging, setIsMerging] = useState(false);
  const [mergeResult, setMergeResult] = useState<MergeResult>();
  const inputRef = useRef<HTMLInputElement>(null);
  const fileOperations = useRef(createAsyncOperationTracker());
  const mergeOperations = useRef(createAsyncOperationTracker());
  const isCarried = carried !== undefined;
  const isReading = readingFiles.length > 0;
  // In the order they were selected, not as arranged for merging. That order is
  // what a reset returns to, and what other tools are given.
  const toolFiles = useMemo<readonly ToolFile[]>(() => {
    const heldFiles = [...files, ...readingFiles.map((file) => ({ file }))];

    return selectedFiles.flatMap((selectedFile) =>
      heldFiles.filter(({ file }) => file === selectedFile),
    );
  }, [files, readingFiles, selectedFiles]);

  useCarriedFiles({
    carried,
    onFilesPicked,
    problems: errors,
    toolFiles,
    receiveFiles: receiveCarriedFiles,
  });

  // Merging uses every selected file, so it waits until all have been opened.
  const canMerge =
    files.length > 0 && !isReading && !isMerging && carried?.isOpening !== true;
  const canReset =
    files.length > 0 ||
    errors.length > 0 ||
    problem !== undefined ||
    isReading ||
    isMerging ||
    mergeResult !== undefined;
  const exportResults = useMemo<readonly ExportResult[]>(
    () =>
      mergeResult === undefined
        ? []
        : [
            {
              id: mergeResult.filename,
              filename: mergeResult.filename,
              content: mergeResult.bytes,
            },
          ],
    [mergeResult],
  );
  const [output] = useExportResultUrls(exportResults);

  const totalPages = useMemo(
    () => files.reduce((sum, file) => sum + (file.metadata?.pageCount ?? 0), 0),
    [files],
  );
  const selectionSummary =
    files.length === 0
      ? "No PDFs selected yet."
      : `${files.length} PDF${files.length === 1 ? "" : "s"} selected${
          totalPages > 0 ? `, ${totalPages} total pages` : ""
        }.`;

  function addFiles(addedFiles: FileList | readonly File[]) {
    const pdfFiles = sortFilesByNaturalFilename(
      Array.from(addedFiles).filter((file) => validatePdfFile(file).valid),
    );

    clearOutput();
    setErrors(
      pdfFiles.length < addedFiles.length ? [unsupportedFilesMessage] : [],
    );

    if (pdfFiles.length > 0) {
      // Files selected earlier may still be opening. They are opened again with
      // the new ones, so that none is left out and their order is kept.
      setSelectedFiles([...selectedFiles, ...pdfFiles]);
      void openFiles([...readingFiles, ...pdfFiles]);
    }
  }

  async function openFiles(filesToOpen: readonly File[]) {
    const operationToken = fileOperations.current.begin();
    const nextErrors: string[] = [];
    const nextItems: MergeFileItem[] = [];

    setReadingFiles(filesToOpen);

    for (const file of filesToOpen) {
      try {
        const nextItem = await buildMergeFileItem(file, adapter, createItemId);

        if (!fileOperations.current.isCurrent(operationToken)) {
          return;
        }

        nextItems.push(nextItem);
      } catch (error) {
        if (!fileOperations.current.isCurrent(operationToken)) {
          return;
        }

        nextErrors.push(`${file.name}: ${getPdfErrorMessage(error)}`);
      }
    }

    if (!fileOperations.current.isCurrent(operationToken)) {
      return;
    }

    dispatch({ files: nextItems, type: "add" });
    setErrors((currentErrors) => [...currentErrors, ...nextErrors]);
    setReadingFiles([]);

    resetInput();
  }

  // Keeps the order the user already arranged: files still carried stay where
  // they are, and new ones join the end.
  function receiveCarriedFiles(carriedFiles: readonly File[]) {
    if (carriedFiles.length === 0) {
      clearWorkflow();
      return;
    }

    const addedFiles = carriedFiles.filter(
      (carriedFile) => !files.some((item) => item.file === carriedFile),
    );

    fileOperations.current.invalidate();
    setSelectedFiles(carriedFiles);
    dispatch({ files: carriedFiles, type: "keep" });
    setErrors([]);
    setReadingFiles([]);
    clearOutput();

    if (addedFiles.length > 0) {
      void openFiles(addedFiles);
    }
  }

  async function mergeSelectedFiles() {
    clearOutput();
    setErrors([]);

    const operationToken = mergeOperations.current.begin();

    setIsMerging(true);

    try {
      const nextResult = await mergeFiles(files, adapter);

      if (mergeOperations.current.isCurrent(operationToken)) {
        setMergeResult(nextResult);
      }
    } catch (error) {
      if (mergeOperations.current.isCurrent(operationToken)) {
        setProblem(getPdfErrorMessage(error));
      }
    } finally {
      if (mergeOperations.current.isCurrent(operationToken)) {
        setIsMerging(false);
      }
    }
  }

  // Also cancels a merge in progress, whose result would be out of date.
  function clearOutput() {
    mergeOperations.current.invalidate();
    setIsMerging(false);
    setMergeResult(undefined);
    setProblem(undefined);
  }

  // Any change of the order makes a PDF that exists, or is being created, outdated.
  function update(action: MergeAction, message: string) {
    clearOutput();
    setErrors([]);
    dispatch(action);
    setAnnouncement(message);
  }

  function moveFile(id: string, index: number) {
    const from = files.findIndex((item) => item.id === id);

    if (from !== -1 && from !== index) {
      update(
        { id, index, type: "move" },
        `${files[from].file.name} moved to position ${index + 1} of ${files.length}.`,
      );
    }
  }

  function removeFile({ file }: MergeFileItem) {
    if (carried !== undefined) {
      carried.onRemoveFile(file);
      return;
    }

    const remaining = selectedFiles.filter((item) => item !== file);

    setSelectedFiles(remaining);
    update({ files: remaining, type: "keep" }, `${file.name} removed.`);
  }

  function undo() {
    update({ type: "undo" }, "Undone.");
  }

  function redo() {
    update({ type: "redo" }, "Redone.");
  }

  function onKeyDown(event: KeyboardEvent) {
    const key = getHistoryKey(event);

    if (key === "undo" && session.past.length > 0) {
      event.preventDefault();
      undo();
    } else if (key === "redo" && session.future.length > 0) {
      event.preventDefault();
      redo();
    }
  }

  function clearWorkflow() {
    fileOperations.current.invalidate();
    setSelectedFiles([]);
    dispatch({ type: "clear" });
    setAnnouncement("");
    setErrors([]);
    setReadingFiles([]);
    clearOutput();
    resetInput();
  }

  function resetTool() {
    const originalFiles = carried?.files ?? toolFiles.map(({ file }) => file);

    clearWorkflow();

    if (originalFiles.length > 0) {
      setSelectedFiles(originalFiles);
      void openFiles(originalFiles);
    }
  }

  function resetInput() {
    if (inputRef.current !== null) {
      inputRef.current.value = "";
    }
  }

  return (
    <div className="merge-tool" onKeyDown={onKeyDown}>
      {isCarried || onClearFiles === undefined ? null : (
        <ClearFilesButton
          disabled={toolFiles.length === 0}
          onClearFiles={onClearFiles}
        />
      )}
      {isCarried ? null : (
        <div className="tool-intro">
          <p>
            Select one or more PDFs, put them in the order you want, then merge
            them locally in your browser. Files are not uploaded.
          </p>
        </div>
      )}

      <PdfFilePicker
        errors={errors}
        inputId="merge-file-input"
        inputRef={inputRef}
        isFileCarried={isCarried}
        multiple
        onFilesSelected={addFiles}
        selectionSummary={selectionSummary}
      />

      {isReading ? (
        <p aria-live="polite" className="loading-note">
          Reading PDFs locally...
        </p>
      ) : null}

      <div className="merge-workspace">
        {files.length === 0 ? null : (
          <MergeList
            files={files}
            isOpen={carried?.isOpen ?? true}
            onMove={moveFile}
            onRemove={removeFile}
            openPreview={openPreview}
          />
        )}

        <MergeBar
          canMerge={canMerge && mergeResult === undefined}
          canRedo={session.future.length > 0}
          canReset={canReset}
          canUndo={session.past.length > 0}
          created={
            mergeResult === undefined || output === undefined
              ? undefined
              : {
                  filename: output.filename,
                  size: mergeResult.bytes.byteLength,
                  url: output.url,
                }
          }
          fileCount={files.length}
          isMerging={isMerging}
          onMerge={() => void mergeSelectedFiles()}
          onRedo={redo}
          onReset={resetTool}
          onUndo={undo}
          pageCount={totalPages}
          problem={problem}
        />
      </div>

      <p className="visually-hidden" role="status">
        {announcement}
      </p>
    </div>
  );
}
