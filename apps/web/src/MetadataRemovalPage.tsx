import { useMemo, useRef, useState } from "react";

import { LocalPdfAdapter, type PdfAdapter } from "@localfiles/pdf";

import { createAsyncOperationTracker } from "./asyncOperationToken";
import {
  isReplacedFile,
  useCarriedFiles,
  useSingleToolFile,
  type CarriedFiles,
  type FilesPickedHandler,
} from "./carriedFiles";
import { ClearFilesButton } from "./ClearFilesButton";
import {
  buildMetadataRemovalFileItem,
  getMetadataDisplayFields,
  getMetadataRemovalErrorMessage,
  removeMetadataFromFile,
  type MetadataRemovalFileItem,
  type MetadataRemovalResult,
} from "./metadataRemovalWorkflow";
import { validatePdfFile } from "./mergeWorkflow";
import { ExportResultPanel } from "./ExportResultPanel";
import { useExportResultUrls, type ExportResult } from "./exportResults";
import { createItemId } from "./itemId";
import { PdfFilePicker } from "./PdfFilePicker";

export type MetadataRemovalPageProps = Readonly<{
  adapter?: PdfAdapter;
  carried?: CarriedFiles;
  onClearFiles?: () => void;
  onFilesPicked?: FilesPickedHandler;
}>;

const defaultAdapter = new LocalPdfAdapter();

export function MetadataRemovalPage({
  adapter = defaultAdapter,
  carried,
  onClearFiles,
  onFilesPicked,
}: MetadataRemovalPageProps) {
  const [heldFile, setFile] = useState<MetadataRemovalFileItem>();
  const [errors, setErrors] = useState<string[]>([]);
  const [readingFile, setReadingFile] = useState<File>();
  const [isRemoving, setIsRemoving] = useState(false);
  const [heldResult, setRemovalResult] = useState<MetadataRemovalResult>();
  const inputRef = useRef<HTMLInputElement>(null);
  const asyncOperations = useRef(createAsyncOperationTracker());
  const isCarried = carried !== undefined;
  const isReplaced = isReplacedFile(heldFile?.file, carried);
  const file = isReplaced ? undefined : heldFile;
  const removalResult = isReplaced ? undefined : heldResult;
  const isReading = isReplaced || readingFile !== undefined;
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

  const canRemove = file !== undefined && !isReading && !isRemoving;
  const canReset =
    file !== undefined ||
    errors.length > 0 ||
    isReading ||
    isRemoving ||
    removalResult !== undefined;
  const metadataFields = useMemo(
    () => (file === undefined ? [] : getMetadataDisplayFields(file.metadata)),
    [file],
  );
  const exportResults = useMemo<readonly ExportResult[]>(
    () =>
      removalResult === undefined
        ? []
        : [
            {
              id: removalResult.filename,
              filename: removalResult.filename,
              content: removalResult.bytes,
            },
          ],
    [removalResult],
  );
  const downloadableResults = useExportResultUrls(exportResults);

  async function selectFiles(selectedFiles: FileList | readonly File[]) {
    const selected = Array.from(selectedFiles);

    clearOutput();

    if (selected.length === 0) {
      clearSelection();
      setErrors(["Choose one PDF before removing metadata."]);
      return;
    }

    if (selected.length > 1) {
      clearSelection();
      setErrors(["Choose exactly one PDF before removing metadata."]);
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
      const nextFile = await buildMetadataRemovalFileItem(
        selectedFile,
        adapter,
        createItemId,
      );

      if (asyncOperations.current.isCurrent(operationToken)) {
        setFile(nextFile);
      }
    } catch (error) {
      if (asyncOperations.current.isCurrent(operationToken)) {
        clearSelection();
        setErrors([
          `${selectedFile.name}: ${getMetadataRemovalErrorMessage(error)}`,
        ]);
      }
    } finally {
      if (asyncOperations.current.isCurrent(operationToken)) {
        setReadingFile(undefined);
        resetInput();
      }
    }
  }

  async function removeSelectedMetadata() {
    clearOutput();
    setErrors([]);

    if (file === undefined) {
      setErrors(["Choose one PDF before removing metadata."]);
      return;
    }

    const operationToken = asyncOperations.current.begin();

    setIsRemoving(true);

    try {
      const nextResult = await removeMetadataFromFile(file, adapter);

      if (asyncOperations.current.isCurrent(operationToken)) {
        setRemovalResult(nextResult);
      }
    } catch (error) {
      if (asyncOperations.current.isCurrent(operationToken)) {
        setErrors([getMetadataRemovalErrorMessage(error)]);
      }
    } finally {
      if (asyncOperations.current.isCurrent(operationToken)) {
        setIsRemoving(false);
      }
    }
  }

  function clearSelection() {
    setFile(undefined);
    setReadingFile(undefined);
  }

  // Also cancels the work in progress, whose result would be out of date.
  function clearOutput() {
    asyncOperations.current.invalidate();
    setIsRemoving(false);
    setRemovalResult(undefined);
  }

  function clearWorkflow() {
    clearSelection();
    setErrors([]);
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
      {isCarried ? (
        <div className="tool-intro">
          <p>
            Make a copy with the standard metadata fields listed below removed.
            Other hidden content is not checked or removed.
          </p>
        </div>
      ) : (
        <div className="tool-intro">
          <p>
            Select one PDF, inspect standard document metadata, then generate a
            copy with those displayed fields removed locally in your browser.
            Files are not uploaded.
          </p>
        </div>
      )}

      <PdfFilePicker
        errors={errors}
        inputId="metadata-file-input"
        inputRef={inputRef}
        isFileCarried={isCarried}
        instructions="Standard PDF document metadata exposed here can be removed. Processing stays on this device."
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

      {file !== undefined ? (
        metadataFields.length > 0 ? (
          <ol className="file-list" aria-label="Detected removable metadata">
            {metadataFields.map((field) => (
              <li className="file-list__item" key={field.label}>
                <div>
                  <strong>{field.label}</strong>
                  <span>{field.value}</span>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p aria-live="polite" className="loading-note">
            No removable standard metadata was found.
          </p>
        )
      ) : null}

      <p className="metadata-limits">
        Remove Metadata clears eight standard document properties. Their values
        may still exist in bookmarks, other properties, XMP metadata, or earlier
        saved versions of the PDF. Sensitive information may remain recoverable.
      </p>

      <div className="merge-actions">
        <button
          disabled={!canRemove}
          onClick={removeSelectedMetadata}
          type="button"
        >
          {isRemoving ? "Removing..." : "Remove Metadata"}
        </button>
        <button disabled={!canReset} onClick={resetTool} type="button">
          Reset tool
        </button>
      </div>

      <ExportResultPanel
        note="The eight standard properties are cleared. Their values may still exist elsewhere in this PDF, so sensitive information may remain recoverable."
        results={downloadableResults}
      />

      {isReading ? (
        <p aria-live="polite" className="loading-note">
          Reading PDF locally...
        </p>
      ) : null}
    </div>
  );
}
