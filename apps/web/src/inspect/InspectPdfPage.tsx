import { useMemo, useRef, useState } from "react";

import {
  isReplacedFile,
  useCarriedFiles,
  useSingleToolFile,
  type CarriedFiles,
  type FilesPickedHandler,
} from "../carriedFiles";
import { ClearFilesButton } from "../ClearFilesButton";
import { formatCount } from "../fileWorkspace";
import { validatePdfFile } from "../mergeWorkflow";
import {
  openLocalPreview,
  type OpenPreview,
} from "../pageGrid/openLocalPreview";
import { usePageThumbnails } from "../pageGrid/usePageThumbnails";
import { PdfFilePicker } from "../PdfFilePicker";
import { describeInspection } from "./describeInspection";
import { FactList } from "./FactList";
import "./inspect.css";
import { PageTextViewer, type PageRequest } from "./PageTextViewer";
import { useInspection } from "./useInspection";
import { readXmpProperties } from "./xmp";

export type InspectPdfPageProps = Readonly<{
  carried?: CarriedFiles;
  onClearFiles?: () => void;
  onFilesPicked?: FilesPickedHandler;
  openPreview?: OpenPreview;
}>;

/** Shows what a PDF contains. It only reads the file, and creates nothing. */
export function InspectPdfPage({
  carried,
  onClearFiles,
  onFilesPicked,
  openPreview = openLocalPreview,
}: InspectPdfPageProps) {
  const [heldFile, setFile] = useState<File>();
  const [pickProblem, setPickProblem] = useState<string>();
  const [pageRequest, setPageRequest] = useState<PageRequest>();
  const inputRef = useRef<HTMLInputElement>(null);
  const isCarried = carried !== undefined;
  const isOpen = carried?.isOpen ?? true;
  const isReplaced = isReplacedFile(heldFile, carried);
  const file = isReplaced ? undefined : heldFile;
  const { document, error } = useInspection(file, isOpen);
  const problem =
    pickProblem ??
    (error === undefined ? undefined : `${error.file.name}: ${error.message}`);
  const problems = problem === undefined ? [] : [problem];
  const inspection = document?.inspection;
  const pageCount = inspection?.pageCount;
  const groups = useMemo(
    () =>
      inspection === undefined
        ? []
        : describeInspection(inspection, readXmpProperties),
    [inspection],
  );
  const openedFile = useMemo(
    () =>
      file === undefined || pageCount === undefined
        ? undefined
        : { file, metadata: { pageCount } },
    [file, pageCount],
  );
  const isReading =
    isReplaced ||
    (file !== undefined && document === undefined && error === undefined);
  const toolFiles = useSingleToolFile(openedFile, isReading ? file : undefined);
  const thumbnails = usePageThumbnails({
    file: document?.file,
    isOpen,
    // The text and everything else can be seen without pictures.
    onFailed: () => {},
    onOpened: (_, preview) => preview.pageCount === pageCount,
    openPreview,
  });

  useCarriedFiles({
    carried,
    onFilesPicked,
    problems,
    receiveFiles: selectFiles,
    toolFiles,
  });

  function selectFiles(files: readonly File[]) {
    const validation =
      files.length === 1 ? validatePdfFile(files[0]) : undefined;

    setFile(validation?.valid ? files[0] : undefined);
    setPageRequest(undefined);
    setPickProblem(
      files.length === 0 || validation?.valid
        ? undefined
        : (validation?.message ?? "Choose one PDF to inspect."),
    );

    if (inputRef.current !== null) {
      inputRef.current.value = "";
    }
  }

  return (
    <div className="inspect-tool">
      {isCarried || onClearFiles === undefined ? null : (
        <ClearFilesButton
          disabled={toolFiles.length === 0}
          onClearFiles={onClearFiles}
        />
      )}
      <div className="tool-intro">
        <p>
          See what a PDF contains, including parts that are not on its pages. It
          is only read, on this device. Nothing in it is run or changed.
        </p>
      </div>

      <PdfFilePicker
        errors={problems}
        inputId="inspect-file-input"
        inputRef={inputRef}
        isFileCarried={isCarried}
        onFilesSelected={(files) => selectFiles([...files])}
        selectionSummary={
          document === undefined
            ? "No PDF selected yet."
            : `${document.file.name}, ${formatCount(document.inspection.pageCount, "page")}.`
        }
      />

      {isReading ? (
        <p className="loading-note" role="status">
          Looking into the PDF on this device...
        </p>
      ) : null}

      {document === undefined ? null : (
        <>
          {document.inspection.unreadableObjectCount === 0 ? null : (
            <p className="inspect-warning" role="status">
              {formatCount(
                document.inspection.unreadableObjectCount,
                "part of this PDF is damaged and",
                "parts of this PDF are damaged and",
              )}{" "}
              could not be read. What is marked as uncertain may be there.
            </p>
          )}
          <FactList
            groups={groups}
            onShowPage={(pageNumber, button) =>
              setPageRequest({ button, pageNumber })
            }
          />
          <p className="metadata-limits">
            This list helps you to look into a PDF. It is not proof that a PDF
            is safe or free of hidden content.
          </p>
          <PageTextViewer
            document={document}
            request={pageRequest}
            thumbnails={thumbnails}
          />
        </>
      )}
    </div>
  );
}
