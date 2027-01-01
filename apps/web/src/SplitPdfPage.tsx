import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import {
  InseparableSplitError,
  LocalPdfAdapter,
  type PdfAdapter,
} from "@localfiles/pdf";
import { usePageRisk, type ReviewScope } from "./PageRisk";

import { createAsyncOperationTracker } from "./asyncOperationToken";
import {
  isReplacedFile,
  useCarriedFiles,
  useSingleToolFile,
  type CarriedFiles,
  type FilesPickedHandler,
} from "./carriedFiles";
import { ClearFilesButton } from "./ClearFilesButton";
import { ExportResultPanel } from "./ExportResultPanel";
import { useExportResultUrls, type ExportResult } from "./exportResults";
import { validatePdfFile } from "./mergeWorkflow";
import { getHistoryKey } from "./BarButton";
import {
  openLocalPreview,
  type OpenPreview,
} from "./pageGrid/openLocalPreview";
import { usePageThumbnails } from "./pageGrid/usePageThumbnails";
import { PdfFilePicker } from "./PdfFilePicker";
import { SplitBar } from "./split/SplitBar";
import { SplitGrid, describePages, type ActivePage } from "./split/SplitGrid";
import type { SplitGroup } from "./split/splitGroups";
import {
  getSplitPreview,
  newSplitSession,
  nothingChosen,
  splitSessionReducer,
  type SplitAction,
  type SplitChoice,
} from "./split/splitSession";
import {
  buildSplitFileItem,
  getSplitErrorMessage,
  splitFile,
  type SplitFileItem,
  type SplitOutput,
  type SplitPlan,
} from "./splitWorkflow";
import { createSplitZipFilename, createZipArchive } from "./splitZip";

export type SplitPdfPageProps = Readonly<{
  reviewScope?: ReviewScope;
  adapter?: PdfAdapter;
  carried?: CarriedFiles;
  onClearFiles?: () => void;
  onFilesPicked?: FilesPickedHandler;
  openPreview?: OpenPreview;
}>;

const defaultAdapter = new LocalPdfAdapter();
const noOutputs: readonly SplitOutput[] = [];
const firstPage: ActivePage = { focusRequest: 0, isJump: false, pageNumber: 1 };

export function SplitPdfPage({
  reviewScope,
  adapter = defaultAdapter,
  carried,
  onClearFiles,
  onFilesPicked,
  openPreview = openLocalPreview,
}: SplitPdfPageProps) {
  const [heldFile, setFile] = useState<SplitFileItem>();
  const [session, dispatch] = useReducer(splitSessionReducer, newSplitSession);
  const [activePage, setActivePage] = useState(firstPage);
  const [sizeStep, setSizeStep] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  /** Why there are no files, as opposed to why there is no PDF. */
  const [problem, setProblem] = useState<string>();
  const [readingFile, setReadingFile] = useState<File>();
  const [isSplitting, setIsSplitting] = useState(false);
  const [isCreatingZip, setIsCreatingZip] = useState(false);
  const [heldOutputs, setOutputs] = useState<readonly SplitOutput[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileOperations = useRef(createAsyncOperationTracker());
  const splitOperations = useRef(createAsyncOperationTracker());
  const zipOperations = useRef(createAsyncOperationTracker());
  const isCarried = carried !== undefined;
  const isReplaced = isReplacedFile(heldFile?.file, carried);
  const risk = usePageRisk(isReplaced ? undefined : reviewScope);
  const file = isReplaced ? undefined : heldFile;
  const outputs = isReplaced ? noOutputs : heldOutputs;
  const isReading = isReplaced || readingFile !== undefined;
  const toolFiles = useSingleToolFile(file, readingFile);
  const { choice, hasPages, interval, pageCount, ranges } = session;
  const { groups, plan, problem: planProblem } = getSplitPreview(session);
  const showsPages = file !== undefined && hasPages;
  const thumbnails = usePageThumbnails({
    file: file?.file,
    isOpen: showsPages && (carried?.isOpen ?? true),
    onFailed: losePages,
    onOpened: (_file, preview) => {
      // If the two libraries see different pages, a picture could stand for a page
      // that ends up in another file.
      const isSame = preview.pageCount === pageCount;

      if (!isSame) {
        losePages();
      }

      return isSame;
    },
    openPreview,
  });

  function losePages() {
    risk.clear();
    dispatch({ type: "lose-pages" });
  }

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

  // Clearing the files removes this tool from the page. A ZIP still being
  // prepared must not be downloaded after that.
  useEffect(() => {
    const operations = zipOperations.current;

    return () => operations.invalidate();
  }, []);

  const canSplit = file !== undefined && !isReading && !isSplitting;
  const canReset =
    file !== undefined ||
    interval !== "1" ||
    ((choice !== "pages" || ranges !== "") && !session.isFallback) ||
    errors.length > 0 ||
    problem !== undefined ||
    isReading ||
    isSplitting ||
    outputs.length > 0;
  const exportResults = useMemo(
    () =>
      outputs.map<ExportResult>((output) => ({
        id: output.filename,
        filename: output.filename,
        content: output.bytes,
        warning: output.mayContainExcludedContent
          ? "Content from other pages may be recoverable in this file."
          : undefined,
        detail: `Pages ${output.range.start}${
          output.range.end === output.range.start ? "" : `-${output.range.end}`
        }`,
      })),
    [outputs],
  );
  const downloadableResults = useExportResultUrls(exportResults);
  const canDownloadZip =
    file !== undefined &&
    outputs.length > 1 &&
    !isReading &&
    !isSplitting &&
    !isCreatingZip;
  const intervalModeLabel = `Split every ${
    interval === "" ? "—" : interval
  } ${Number(interval) === 1 ? "page" : "pages"}`;

  async function selectFiles(selectedFiles: FileList | readonly File[]) {
    const operationToken = fileOperations.current.begin();
    const selected = Array.from(selectedFiles);

    discardResults();
    dispatch({ pageCount: 0, type: "open" });
    setActivePage(firstPage);
    setAnnouncement("");
    setReadingFile(undefined);

    if (selected.length === 0) {
      setFile(undefined);
      setErrors(["Choose one PDF before splitting."]);
      return;
    }

    if (selected.length > 1) {
      setFile(undefined);
      setErrors(["Choose exactly one PDF before splitting."]);
      return;
    }

    const selectedFile = selected[0];
    const validation = validatePdfFile(selectedFile);

    if (!validation.valid) {
      setFile(undefined);
      setErrors([validation.message]);
      resetInput();
      return;
    }

    setReadingFile(selectedFile);
    setFile(undefined);
    setErrors([]);

    try {
      const nextFile = await buildSplitFileItem(selectedFile, adapter);

      if (fileOperations.current.isCurrent(operationToken)) {
        dispatch({ pageCount: nextFile.metadata.pageCount, type: "open" });
        setFile(nextFile);
      }
    } catch (error) {
      if (fileOperations.current.isCurrent(operationToken)) {
        setFile(undefined);
        setErrors([`${selectedFile.name}: ${getSplitErrorMessage(error)}`]);
      }
    } finally {
      if (fileOperations.current.isCurrent(operationToken)) {
        setReadingFile(undefined);
        resetInput();
      }
    }
  }

  async function splitSelectedFile() {
    discardResults();
    setErrors([]);

    if (file === undefined) {
      setErrors(["Choose one PDF before splitting."]);
      return;
    }

    if (plan === undefined) {
      setProblem(planProblem);
      return;
    }

    await runSplit(file, plan);
  }

  async function runSplit(
    source: SplitFileItem,
    request: SplitPlan,
    confirmed?: ReadonlySet<number>,
  ) {
    const operationToken = splitOperations.current.begin();
    const offer = risk.begin();
    setProblem(undefined);

    setIsSplitting(true);

    try {
      const nextOutputs = await splitFile(source, adapter, request, confirmed);

      if (splitOperations.current.isCurrent(operationToken)) {
        setOutputs(nextOutputs);
      }
    } catch (error) {
      if (splitOperations.current.isCurrent(operationToken)) {
        setProblem(getSplitErrorMessage(error));
        if (confirmed === undefined && error instanceof InseparableSplitError) {
          const indexes = new Set(error.outputIndexes);
          offer(
            {
              tool: "split",
              sourceName: source.file.name,
              total: request.ranges.length,
              affected: error.outputIndexes.map(
                (index) =>
                  `File ${index + 1} of ${request.ranges.length} · ${request.filenames[index]} · ${describePages(request.ranges[index])}`,
              ),
            },
            () => void runSplit(source, request, indexes),
          );
        }
      }
    } finally {
      if (splitOperations.current.isCurrent(operationToken)) {
        setIsSplitting(false);
      }
    }
  }

  // Any change makes files that exist, or are being created, out of date.
  function update(action: SplitAction, message = "") {
    discardResults();
    setErrors([]);
    dispatch(action);
    setAnnouncement(message);
  }

  function choose(nextChoice: SplitChoice) {
    if (choice !== nextChoice) {
      update({ choice: nextChoice, type: "choose" });
    }
  }

  function toggleStart(pageNumber: number) {
    const isStart = groups?.some(({ start }) => start === pageNumber);

    update(
      { pageNumber, type: "toggle-start" },
      isStart
        ? `Page ${pageNumber} joined to the page before.`
        : `A new file starts at page ${pageNumber}.`,
    );
  }

  function toggleLeftOut(group: SplitGroup) {
    const pages = describePages(group);

    update(
      { start: group.start, type: "toggle-left-out" },
      `${pages[0].toUpperCase()}${pages.slice(1)} ${
        group.isLeftOut ? "included" : "left out"
      }.`,
    );
  }

  function undo() {
    update({ type: "undo" }, "Undone.");
  }

  function redo() {
    update({ type: "redo" }, "Redone.");
  }

  function stopTyping() {
    dispatch({ type: "stop-typing" });
  }

  function goTo(pageNumber: number) {
    setActivePage(({ focusRequest }) => ({
      focusRequest: focusRequest + 1,
      isJump: true,
      pageNumber,
    }));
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

  function discardResults() {
    risk.clear();
    invalidateSplitOperation();
    clearOutputs();
    setProblem(undefined);
  }

  function invalidateSplitOperation() {
    splitOperations.current.invalidate();
    setIsSplitting(false);
  }

  function clearOutputs() {
    zipOperations.current.invalidate();
    setOutputs([]);
    setIsCreatingZip(false);
  }

  function clearWorkflow() {
    fileOperations.current.invalidate();
    discardResults();
    setFile(undefined);
    dispatch({ type: "reset" });
    setActivePage(firstPage);
    setAnnouncement("");
    setErrors([]);
    setReadingFile(undefined);
    resetInput();
  }

  async function downloadZip() {
    if (!canDownloadZip) {
      return;
    }

    const operationToken = zipOperations.current.begin();
    let objectUrl: string | undefined;
    setIsCreatingZip(true);
    setProblem(undefined);

    try {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });

      if (!zipOperations.current.isCurrent(operationToken)) {
        return;
      }

      const bytes = createZipArchive(outputs);
      objectUrl = URL.createObjectURL(
        new Blob([bytes], { type: "application/zip" }),
      );
      const link = document.createElement("a");

      if (!zipOperations.current.isCurrent(operationToken)) {
        return;
      }

      link.href = objectUrl;
      link.download = createSplitZipFilename(file.file.name);
      link.click();
    } catch (error) {
      if (zipOperations.current.isCurrent(operationToken)) {
        setProblem(
          error instanceof Error
            ? error.message
            : "The ZIP file could not be prepared.",
        );
      }
    } finally {
      if (objectUrl !== undefined) {
        const urlToRevoke = objectUrl;

        window.setTimeout(() => URL.revokeObjectURL(urlToRevoke), 0);
      }

      if (zipOperations.current.isCurrent(operationToken)) {
        setIsCreatingZip(false);
      }
    }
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
    <div className="merge-tool split-tool" onKeyDown={onKeyDown}>
      {risk.dialog}
      {isCarried || onClearFiles === undefined ? null : (
        <ClearFilesButton
          disabled={toolFiles.length === 0}
          onClearFiles={onClearFiles}
        />
      )}
      {isCarried ? null : (
        <div className="tool-intro">
          <p>
            Select one PDF, choose how to split its pages, then generate
            separate PDF files locally in your browser. Files are not uploaded.
          </p>
        </div>
      )}

      <PdfFilePicker
        errors={errors}
        inputId="split-file-input"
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

      {isReading ? (
        <p aria-live="polite" className="loading-note">
          Reading PDF locally...
        </p>
      ) : null}

      <div className="split-workspace">
        <fieldset className="split-options">
          <legend>Where to split</legend>
          {hasPages ? (
            <label>
              <input
                checked={choice === "pages"}
                name="split-mode"
                onChange={() => choose("pages")}
                type="radio"
              />
              Choose on the pages
            </label>
          ) : null}
          <div className="split-interval-option">
            <input
              aria-label={intervalModeLabel}
              checked={choice === "interval"}
              id="split-mode-interval"
              name="split-mode"
              onChange={() => choose("interval")}
              type="radio"
            />
            <label htmlFor="split-mode-interval">Split every</label>
            <input
              aria-describedby="split-interval-unit"
              aria-label="Pages per split PDF"
              id="split-interval"
              min="1"
              onBlur={stopTyping}
              onChange={(event) =>
                update({
                  interval: event.currentTarget.value,
                  type: "set-interval",
                })
              }
              onFocus={() => choose("interval")}
              step="1"
              tabIndex={choice === "interval" ? 0 : -1}
              type="number"
              value={interval}
            />
            <span aria-live="polite" id="split-interval-unit">
              {Number(interval) === 1 ? "page" : "pages"}
            </span>
          </div>
          <label>
            <input
              checked={choice === "custom-ranges"}
              name="split-mode"
              onChange={() => choose("custom-ranges")}
              type="radio"
            />
            Custom Ranges
          </label>
        </fieldset>

        {choice === "custom-ranges" ? (
          <label className="field-row">
            Page ranges
            <textarea
              aria-describedby="split-ranges-help"
              onBlur={stopTyping}
              onChange={(event) =>
                update({
                  ranges: event.currentTarget.value,
                  type: "set-ranges",
                })
              }
              rows={showsPages ? 2 : 4}
              value={ranges}
            />
            <span className="field-help" id="split-ranges-help">
              Enter one range per output PDF, separated by commas or new lines.
              {showsPages && plan !== undefined && groups === undefined
                ? " These ranges overlap or are not in page order, so they can be changed only here, not on the pages."
                : ""}
            </span>
          </label>
        ) : null}

        {file !== undefined && !hasPages ? (
          <p className="organize-note">
            The pages of this PDF cannot be shown. You can still split it by
            page numbers.
          </p>
        ) : null}

        {showsPages ? (
          <SplitGrid
            activePage={activePage}
            groups={groups}
            hint={
              groups === undefined ? null : (
                <p>
                  <span className="organize-bar__mouse-hint">
                    Click a page to start a new file there. Click it again to
                    join it to the page before.
                  </span>
                  <span className="organize-bar__touch-hint">
                    Tap a page to start a new file there. Tap it again to join
                    it to the page before.
                  </span>
                </p>
              )
            }
            onActivate={(pageNumber, options) =>
              setActivePage(({ focusRequest }) => ({
                focusRequest:
                  options?.mustFocus === true ? focusRequest + 1 : focusRequest,
                isJump: false,
                pageNumber,
              }))
            }
            onSizeStepChange={setSizeStep}
            onToggleLeftOut={toggleLeftOut}
            onToggleStart={toggleStart}
            pageCount={pageCount}
            ranges={plan?.ranges}
            sizeStep={sizeStep}
            thumbnails={thumbnails}
          />
        ) : null}

        <SplitBar
          review={risk.action}
          createButton={risk.createButton}
          canRedo={session.future.length > 0}
          canReset={canReset}
          canSplit={canSplit}
          canUndo={session.past.length > 0}
          groups={file === undefined ? undefined : groups}
          hasPages={showsPages}
          hint={
            file === undefined
              ? "Choose a PDF to split."
              : choice === "pages" && planProblem === nothingChosen
                ? "Nothing is split yet."
                : planProblem
          }
          isSplitting={isSplitting}
          onGoTo={goTo}
          onRedo={redo}
          onReset={resetTool}
          onSplit={() => void splitSelectedFile()}
          onToggleLeftOut={toggleLeftOut}
          onUndo={undo}
          pageCount={pageCount}
          plan={file === undefined ? undefined : plan}
          problem={problem}
          results={
            downloadableResults.length === 0 ? undefined : (
              <ExportResultPanel
                primaryAction={
                  outputs.length > 1
                    ? {
                        busyLabel: "Preparing ZIP...",
                        description: outputs.some(
                          (output) => output.mayContainExcludedContent,
                        )
                          ? "The ZIP includes files marked below that may contain recoverable content from other pages."
                          : "Download all generated split PDFs together as one ZIP file.",
                        isBusy: isCreatingZip,
                        label: "Download ZIP",
                        onClick: () => {
                          void downloadZip();
                        },
                      }
                    : undefined
                }
                results={downloadableResults}
              />
            )
          }
        />
      </div>

      <p className="visually-hidden" role="status">
        {announcement}
      </p>
    </div>
  );
}
