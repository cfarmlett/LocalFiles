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
  hasReplacedFiles,
  useCarriedFiles,
  type CarriedFiles,
  type FilesPickedHandler,
  type ToolFile,
} from "./carriedFiles";
import { ClearFilesButton } from "./ClearFilesButton";
import {
  buildMergeFileItem,
  getMergeErrorMessage,
  getPdfErrorMessage,
  mergeFiles,
  sortFilesByNaturalFilename,
  unsupportedFilesMessage,
  validatePdfFile,
  type MergeFileItem,
  type MergeResult,
} from "./mergeWorkflow";
import { formatCount } from "./fileWorkspace";
import { useExportResultUrls, type ExportResult } from "./exportResults";
import { createItemId } from "./itemId";
import { MergeBar } from "./merge/MergeBar";
import { MergeList } from "./merge/MergeList";
import {
  getKeptFiles,
  isSameOrder,
  mergeSessionReducer,
  moveToGap,
  moveToPosition,
  newMergeSession,
  setRemoved,
  shiftFile,
  type MergeAction,
  type MergeOrder,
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
  const keptFiles = useMemo(() => getKeptFiles(files), [files]);
  const [announcement, setAnnouncement] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  /** Why there is no merged PDF, as opposed to why there is no PDF to merge. */
  const [problem, setProblem] = useState<string>();
  const [readingFiles, setReadingFiles] = useState<readonly File[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<readonly File[]>([]);
  const [isMerging, setIsMerging] = useState(false);
  const [heldResult, setMergeResult] = useState<MergeResult>();
  const inputRef = useRef<HTMLInputElement>(null);
  const fileOperations = useRef(createAsyncOperationTracker());
  const mergeOperations = useRef(createAsyncOperationTracker());
  const isCarried = carried !== undefined;
  const isReading = readingFiles.length > 0;
  /** Here or, if the files are shared with other tools, there. */
  const isOpening = isReading || carried?.isOpening === true;
  // In the order they were selected, not as arranged for merging. That order is
  // what a reset returns to, and what other tools are given.
  const toolFiles = useMemo<readonly ToolFile[]>(() => {
    const heldFiles = [...files, ...readingFiles.map((file) => ({ file }))];

    return selectedFiles.flatMap((selectedFile) =>
      heldFiles.filter(({ file }) => file === selectedFile),
    );
  }, [files, readingFiles, selectedFiles]);

  const isReplaced = hasReplacedFiles(toolFiles, selectedFiles, carried);
  const mergeResult = isReplaced ? undefined : heldResult;

  useCarriedFiles({
    carried,
    onFilesPicked,
    problems: errors,
    toolFiles,
    receiveFiles: receiveCarriedFiles,
  });

  // Files that are still being opened will be merged too, so it waits for them.
  const canMerge =
    keptFiles.length > 0 && !isReplaced && !isOpening && !isMerging;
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

  const totalPages = countPages(files);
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

    // If none can be used, the PDFs are the same, and so is what was made of them.
    if (nextItems.length > 0) {
      clearOutput();
      dispatch({ files: nextItems, type: "add" });
    }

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
    setErrors([]);
    setReadingFiles([]);

    // They are the same if a file picked here has turned out to be unusable.
    if (addedFiles.length > 0 || carriedFiles.length < files.length) {
      clearOutput();
      dispatch({ files: carriedFiles, type: "keep" });
    }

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
      const nextResult = await mergeFiles(keptFiles, adapter);

      if (mergeOperations.current.isCurrent(operationToken)) {
        setMergeResult(nextResult);
      }
    } catch (error) {
      if (mergeOperations.current.isCurrent(operationToken)) {
        setProblem(getMergeErrorMessage(error, keptFiles));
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

  // Any change of what is merged makes a PDF that exists, or is being created, outdated.
  function update(action: MergeAction, message: string) {
    clearOutput();
    setErrors([]);
    dispatch(action);
    setAnnouncement(message);
  }

  function edit(next: MergeOrder, message: string) {
    if (!isSameOrder(files, next)) {
      update({ files: next, type: "edit" }, message);
    }
  }

  function moveFile(next: MergeOrder, { file, id }: MergeFileItem) {
    edit(next, `${file.name} moved to position ${describePosition(next, id)}.`);
  }

  function removeFile({ file, id }: MergeFileItem) {
    const next = setRemoved(files, id, true);

    edit(
      next,
      `${file.name} removed. ${formatCount(getKeptFiles(next).length, "PDF")} left.`,
    );
  }

  function restoreFile({ file, id }: MergeFileItem) {
    const next = setRemoved(files, id, false);

    edit(
      next,
      `${file.name} restored to position ${describePosition(next, id)}.`,
    );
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
            onDrop={(file, gap) =>
              moveFile(moveToGap(files, file.id, gap), file)
            }
            onMove={(file, position) =>
              moveFile(moveToPosition(files, file.id, position), file)
            }
            onRemove={removeFile}
            onRestore={restoreFile}
            onShift={(file, direction) =>
              moveFile(shiftFile(files, file.id, direction), file)
            }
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
          fileCount={keptFiles.length}
          isMerging={isMerging}
          isOpening={isOpening}
          onMerge={() => void mergeSelectedFiles()}
          onRedo={redo}
          onReset={resetTool}
          onUndo={undo}
          pageCount={countPages(keptFiles)}
          problem={problem}
          removedCount={files.length - keptFiles.length}
        />
      </div>

      <p className="visually-hidden" role="status">
        {announcement}
      </p>
    </div>
  );
}

function countPages(files: readonly MergeFileItem[]): number {
  return files.reduce((sum, file) => sum + (file.metadata?.pageCount ?? 0), 0);
}

function describePosition(files: MergeOrder, id: string): string {
  const kept = getKeptFiles(files);

  return `${kept.findIndex((file) => file.id === id) + 1} of ${kept.length}`;
}
