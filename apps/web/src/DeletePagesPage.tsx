import { useMemo, useRef, useState } from "react";

import { LocalPdfAdapter, type PdfAdapter } from "@localfiles/pdf";

import { createAsyncOperationTracker } from "./asyncOperationToken";
import {
  useCarriedFiles,
  useSingleToolFile,
  type CarriedFiles,
  type FilesPickedHandler,
} from "./carriedFiles";
import { ClearFilesButton } from "./ClearFilesButton";
import { CollapsibleSection } from "./CollapsibleSection";
import { validatePdfFile } from "./mergeWorkflow";
import { ExportResultPanel } from "./ExportResultPanel";
import { useExportResultUrls, type ExportResult } from "./exportResults";
import { createItemId } from "./itemId";
import { PdfFilePicker } from "./PdfFilePicker";
import {
  allPagesDeleted,
  buildDeleteFileItem,
  createDefaultDeletePages,
  deletePagesFile,
  getDeleteErrorMessage,
  markPageDeleted,
  restorePage,
  type DeleteFileItem,
  type DeletePageItem,
  type DeleteResult,
} from "./deleteWorkflow";

export type DeletePagesPageProps = Readonly<{
  adapter?: PdfAdapter;
  carried?: CarriedFiles;
  onClearFiles?: () => void;
  onFilesPicked?: FilesPickedHandler;
}>;

const defaultAdapter = new LocalPdfAdapter();

export function DeletePagesPage({
  adapter = defaultAdapter,
  carried,
  onClearFiles,
  onFilesPicked,
}: DeletePagesPageProps) {
  const [file, setFile] = useState<DeleteFileItem>();
  const [pages, setPages] = useState<readonly DeletePageItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [readingFile, setReadingFile] = useState<File>();
  const [isDeleting, setIsDeleting] = useState(false);
  const [isPageListExpanded, setIsPageListExpanded] = useState(true);
  const [deleteResult, setDeleteResult] = useState<DeleteResult>();
  const inputRef = useRef<HTMLInputElement>(null);
  const asyncOperations = useRef(createAsyncOperationTracker());
  const isCarried = carried !== undefined;
  const isReading = readingFile !== undefined;
  const toolFiles = useSingleToolFile(file, readingFile);

  useCarriedFiles({
    carried,
    onFilesPicked,
    problems: errors,
    toolFiles,
    receiveFiles: (files) => {
      if (files.length === 0) {
        clearWorkflow();
      } else {
        void selectFiles(files);
      }
    },
  });

  const hasDeletedPages = pages.some((page) => page.deleted);
  const isDeleteAllBlocked = allPagesDeleted(pages);
  const canDelete =
    file !== undefined &&
    hasDeletedPages &&
    !isDeleteAllBlocked &&
    !isReading &&
    !isDeleting;
  const canReset =
    file !== undefined ||
    pages.length > 0 ||
    errors.length > 0 ||
    isReading ||
    isDeleting ||
    deleteResult !== undefined;
  const displayedErrors = isDeleteAllBlocked
    ? [...errors, "Restore at least one page before generating a PDF."]
    : errors;
  const exportResults = useMemo<readonly ExportResult[]>(
    () =>
      deleteResult === undefined
        ? []
        : [
            {
              id: deleteResult.filename,
              filename: deleteResult.filename,
              bytes: deleteResult.bytes,
              mimeType: "application/pdf",
            },
          ],
    [deleteResult],
  );
  const downloadableResults = useExportResultUrls(exportResults);

  async function selectFiles(selectedFiles: FileList | readonly File[]) {
    const selected = Array.from(selectedFiles);

    clearOutput();

    if (selected.length === 0) {
      clearSelection();
      setErrors(["Choose one PDF before deleting pages."]);
      return;
    }

    if (selected.length > 1) {
      clearSelection();
      setErrors(["Choose exactly one PDF before deleting pages."]);
      resetInput();
      return;
    }

    const selectedFile = selected[0];
    const validation = validatePdfFile(selectedFile);

    if (!validation.valid) {
      clearSelection();
      setErrors([validation.message]);
      resetInput();
      return;
    }

    const operationToken = asyncOperations.current.begin();

    clearSelection();
    setReadingFile(selectedFile);
    setErrors([]);

    try {
      const nextFile = await buildDeleteFileItem(
        selectedFile,
        adapter,
        createItemId,
      );

      if (asyncOperations.current.isCurrent(operationToken)) {
        setFile(nextFile);
        setPages(createDefaultDeletePages(nextFile.metadata.pageCount));
        setIsPageListExpanded(true);
      }
    } catch (error) {
      if (asyncOperations.current.isCurrent(operationToken)) {
        clearSelection();
        setErrors([`${selectedFile.name}: ${getDeleteErrorMessage(error)}`]);
      }
    } finally {
      if (asyncOperations.current.isCurrent(operationToken)) {
        setReadingFile(undefined);
        resetInput();
      }
    }
  }

  async function deleteSelectedPages() {
    clearOutput();
    setErrors([]);

    if (file === undefined) {
      setErrors(["Choose one PDF before deleting pages."]);
      return;
    }

    const operationToken = asyncOperations.current.begin();

    setIsDeleting(true);

    try {
      const nextResult = await deletePagesFile(file, adapter, pages);

      if (asyncOperations.current.isCurrent(operationToken)) {
        setDeleteResult(nextResult);
      }
    } catch (error) {
      if (asyncOperations.current.isCurrent(operationToken)) {
        setErrors([getDeleteErrorMessage(error)]);
      }
    } finally {
      if (asyncOperations.current.isCurrent(operationToken)) {
        setIsDeleting(false);
      }
    }
  }

  function markSelectedPageDeleted(pageId: string) {
    setPages((currentPages) => markPageDeleted(currentPages, pageId));
    setErrors([]);
    clearOutput();
  }

  function restoreSelectedPage(pageId: string) {
    setPages((currentPages) => restorePage(currentPages, pageId));
    setErrors([]);
    clearOutput();
  }

  function clearSelection() {
    setFile(undefined);
    setReadingFile(undefined);
    setPages([]);
  }

  // Also cancels the work in progress, whose result would be out of date.
  function clearOutput() {
    asyncOperations.current.invalidate();
    setIsDeleting(false);
    setDeleteResult(undefined);
  }

  function clearWorkflow() {
    clearSelection();
    setErrors([]);
    setIsPageListExpanded(true);
    clearOutput();
    resetInput();
  }

  function resetTool() {
    const files = carried?.files ?? toolFiles.map(({ file }) => file);

    clearWorkflow();

    if (files.length > 0) {
      void selectFiles(files);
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
            Select one PDF, mark pages for deletion, then generate a copy with
            those pages removed locally in your browser. Files are not uploaded.
          </p>
        </div>
      )}

      <PdfFilePicker
        errors={displayedErrors}
        inputId="delete-file-input"
        inputRef={inputRef}
        isFileCarried={isCarried}
        onFilesSelected={(selectedFiles) => {
          void selectFiles(selectedFiles);
        }}
        selectionSummary={
          file === undefined
            ? "No PDF selected yet."
            : `${file.file.name}, ${file.metadata.pageCount} page${
                file.metadata.pageCount === 1 ? "" : "s"
              }.`
        }
      />

      {pages.length > 0 ? (
        <CollapsibleSection
          isOpen={isPageListExpanded}
          onToggle={setIsPageListExpanded}
          title={`Select Pages to Delete (${pages.length} Page${pages.length === 1 ? "" : "s"})`}
        >
          <ol className="file-list" aria-label="Pages with deletion settings">
            {pages.map((page) => (
              <li className="file-list__item" key={page.id}>
                <div>
                  <strong>Page {page.pageNumber}</strong>
                  <span>
                    {page.deleted ? "Marked for deletion" : "Kept in output"}
                  </span>
                </div>
                <div className="file-actions">
                  {page.deleted ? (
                    <button
                      aria-label={`Restore page ${page.pageNumber}`}
                      onClick={() => restoreSelectedPage(page.id)}
                      type="button"
                    >
                      Restore
                    </button>
                  ) : (
                    <button
                      aria-label={`Delete page ${page.pageNumber}`}
                      onClick={() => markSelectedPageDeleted(page.id)}
                      type="button"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </CollapsibleSection>
      ) : null}

      <div className="merge-actions">
        <button
          disabled={!canDelete}
          onClick={deleteSelectedPages}
          type="button"
        >
          {isDeleting ? "Deleting..." : "Delete Pages"}
        </button>
        <button disabled={!canReset} onClick={resetTool} type="button">
          Reset tool
        </button>
      </div>

      <ExportResultPanel results={downloadableResults} />

      {isReading ? (
        <p aria-live="polite" className="loading-note">
          Reading PDF locally...
        </p>
      ) : null}
    </div>
  );
}
