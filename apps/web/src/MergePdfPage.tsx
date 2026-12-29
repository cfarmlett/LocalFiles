import { useMemo, useRef, useState } from "react";

import { LocalPdfAdapter, type PdfAdapter } from "@localfiles/pdf";

import { createAsyncOperationTracker } from "./asyncOperationToken";
import {
  useCarriedFiles,
  type CarriedFiles,
  type FilesPickedHandler,
  type ToolFile,
} from "./carriedFiles";
import { ClearFilesButton } from "./ClearFilesButton";
import { CollapsibleSection } from "./CollapsibleSection";
import {
  buildMergeFileItem,
  getPdfErrorMessage,
  mergeFiles,
  moveMergeFile,
  removeMergeFile,
  sortFilesByNaturalFilename,
  unsupportedFilesMessage,
  validatePdfFile,
  type MergeFileItem,
  type MergeResult,
} from "./mergeWorkflow";
import { ExportResultPanel } from "./ExportResultPanel";
import { useExportResultUrls, type ExportResult } from "./exportResults";
import { createItemId } from "./itemId";
import { PdfFilePicker } from "./PdfFilePicker";

export type MergePdfPageProps = Readonly<{
  adapter?: PdfAdapter;
  carried?: CarriedFiles;
  onClearFiles?: () => void;
  onFilesPicked?: FilesPickedHandler;
}>;

const defaultAdapter = new LocalPdfAdapter();

export function MergePdfPage({
  adapter = defaultAdapter,
  carried,
  onClearFiles,
  onFilesPicked,
}: MergePdfPageProps) {
  const [files, setFiles] = useState<MergeFileItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [readingFiles, setReadingFiles] = useState<readonly File[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<readonly File[]>([]);
  const [isMerging, setIsMerging] = useState(false);
  const [isFileListExpanded, setIsFileListExpanded] = useState(true);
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
              bytes: mergeResult.bytes,
              mimeType: "application/pdf",
            },
          ],
    [mergeResult],
  );
  const downloadableResults = useExportResultUrls(exportResults);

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

    setFiles((currentFiles) => [...currentFiles, ...nextItems]);
    setIsFileListExpanded(true);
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
    setFiles(files.filter((item) => carriedFiles.includes(item.file)));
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
        setErrors([getPdfErrorMessage(error)]);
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
  }

  function clearWorkflow() {
    fileOperations.current.invalidate();
    setSelectedFiles([]);
    setFiles([]);
    setErrors([]);
    setReadingFiles([]);
    setIsFileListExpanded(true);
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
    <div className="merge-tool">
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

      {files.length > 0 ? (
        <CollapsibleSection
          isOpen={isFileListExpanded}
          onToggle={setIsFileListExpanded}
          title={`Selected PDF${files.length === 1 ? "" : "s"} (${files.length})`}
        >
          <ol className="file-list" aria-label="Selected PDFs in merge order">
            {files.map((file, index) => (
              <li className="file-list__item" key={file.id}>
                <div>
                  <strong>{file.file.name}</strong>
                  <span>
                    {file.metadata?.pageCount === undefined
                      ? "Page count unavailable"
                      : `${file.metadata.pageCount} page${
                          file.metadata.pageCount === 1 ? "" : "s"
                        }`}
                  </span>
                </div>
                <div className="file-actions">
                  <button
                    aria-label={`Move ${file.file.name} up`}
                    disabled={index === 0}
                    onClick={() => {
                      setFiles((currentFiles) =>
                        moveMergeFile(currentFiles, file.id, "up"),
                      );
                      setErrors([]);
                      clearOutput();
                    }}
                    type="button"
                  >
                    Move up
                  </button>
                  <button
                    aria-label={`Move ${file.file.name} down`}
                    disabled={index === files.length - 1}
                    onClick={() => {
                      setFiles((currentFiles) =>
                        moveMergeFile(currentFiles, file.id, "down"),
                      );
                      setErrors([]);
                      clearOutput();
                    }}
                    type="button"
                  >
                    Move down
                  </button>
                  <button
                    aria-label={`Remove ${file.file.name}`}
                    onClick={() => {
                      if (carried !== undefined) {
                        carried.onRemoveFile(file.file);
                        return;
                      }

                      setFiles((currentFiles) =>
                        removeMergeFile(currentFiles, file.id),
                      );
                      setSelectedFiles(
                        selectedFiles.filter((item) => item !== file.file),
                      );
                      setErrors([]);
                      clearOutput();
                    }}
                    type="button"
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </CollapsibleSection>
      ) : null}

      <div className="merge-actions">
        <button disabled={!canMerge} onClick={mergeSelectedFiles} type="button">
          {isMerging ? "Merging..." : "Merge PDFs"}
        </button>
        <button disabled={!canReset} onClick={resetTool} type="button">
          Reset tool
        </button>
      </div>

      <ExportResultPanel results={downloadableResults} />

      {isReading ? (
        <p aria-live="polite" className="loading-note">
          Reading PDFs locally...
        </p>
      ) : null}
    </div>
  );
}
