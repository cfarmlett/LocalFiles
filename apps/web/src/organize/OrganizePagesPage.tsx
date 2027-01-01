import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { PdfProcessingError } from "@localfiles/pdf";
import type { PdfPreview, PdfSourceFeatures } from "@localfiles/pdf/preview";

import { getHistoryKey } from "../BarButton";
import {
  isReplacedFile,
  useCarriedFiles,
  useSingleToolFile,
  type CarriedFiles,
  type FilesPickedHandler,
  type ToolFile,
} from "../carriedFiles";
import { ClearFilesButton } from "../ClearFilesButton";
import { useExportResultUrls } from "../exportResults";
import { formatCount } from "../fileWorkspace";
import { getPdfErrorMessage, validatePdfFile } from "../mergeWorkflow";
import {
  openLocalPreview,
  type OpenPreview,
} from "../pageGrid/openLocalPreview";
import { usePageThumbnails } from "../pageGrid/usePageThumbnails";
import { PdfFilePicker } from "../PdfFilePicker";
import { usePageRisk, type ReviewScope } from "../PageRisk";
import {
  createOrganizedFilename,
  deletePages,
  getKeptPages,
  isSameArrangement,
  movePagesToGap,
  movePagesToPosition,
  parsePositions,
  restorePages,
  shiftPages,
  toOrganizedPages,
  turnPages,
  type Arrangement,
  type PageSet,
} from "./arrangement";
import {
  createOrganizedPdf,
  RefusedDeletion,
  type OrganizedPdf,
  type OrganizedPdfRequest,
} from "./createOrganizedPdf";
import "./organize.css";
import { OrganizeBar } from "./OrganizeBar";
import { organizeSessionReducer } from "./organizeSession";
import { PageGrid } from "./PageGrid";

export type OrganizePagesPageProps = Readonly<{
  reviewScope?: ReviewScope;
  carried?: CarriedFiles;
  /** The page count found when the carried file was opened, if it was. */
  carriedPageCount?: number;
  createPdf?: typeof createOrganizedPdf;
  onClearFiles?: () => void;
  onFilesPicked?: FilesPickedHandler;
  openPreview?: OpenPreview;
}>;

type CreatedResult = OrganizedPdf &
  Readonly<{ filename: string; warning?: string }>;

const noPages: PageSet = new Set();

const signatureNote =
  "This PDF is digitally signed. The new PDF will not have a valid signature.";

export function OrganizePagesPage({
  reviewScope,
  carried,
  carriedPageCount,
  createPdf = createOrganizedPdf,
  onClearFiles,
  onFilesPicked,
  openPreview = openLocalPreview,
}: OrganizePagesPageProps) {
  const [heldFile, setFile] = useState<File>();
  const [heldOpenedFile, setOpenedFile] = useState<ToolFile>();
  const [features, setFeatures] = useState<PdfSourceFeatures>();
  const [heldSession, dispatch] = useReducer(organizeSessionReducer, undefined);
  const [errors, setErrors] = useState<string[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [created, setCreated] = useState<CreatedResult>();
  const [problem, setProblem] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  const [focusRequest, setFocusRequest] = useState(0);
  const [sizeStep, setSizeStep] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // The PDF to work on, known at once. `file` follows only when React renders again,
  // and until then, a PDF that is no longer wanted can still finish opening.
  const chosenFile = useRef<File>(undefined);
  const creation = useRef<AbortController>(undefined);
  const isCarried = carried !== undefined;
  const isOpen = carried?.isOpen ?? true;
  const isReplaced = isReplacedFile(heldFile, carried);
  const risk = usePageRisk(isReplaced ? undefined : reviewScope);
  const file = isReplaced ? undefined : heldFile;
  const openedFile = isReplaced ? undefined : heldOpenedFile;
  const session = isReplaced ? undefined : heldSession;
  const isOpening =
    isReplaced || (file !== undefined && openedFile === undefined);
  const toolFiles = useSingleToolFile(openedFile, isOpening ? file : undefined);

  useCarriedFiles({
    carried,
    onFilesPicked,
    problems: errors,
    toolFiles,
    receiveFiles: selectFiles,
  });

  const thumbnails = usePageThumbnails({
    file,
    isOpen,
    onFailed: onOpenFailed,
    onOpened,
    openPreview,
  });

  useEffect(() => () => creation.current?.abort(), []);

  const [output] = useExportResultUrls(
    useMemo(
      () =>
        created === undefined
          ? []
          : [
              {
                content: created.pdf,
                filename: created.filename,
                id: created.filename,
              },
            ],
      [created],
    ),
  );
  const createdPdf = useMemo(
    () =>
      created === undefined || output === undefined
        ? undefined
        : {
            filename: created.filename,
            warning: created.warning,
            losses: describeLosses(created),
            size: created.pdf.size,
            url: output.url,
          },
    [created, output],
  );

  function onOpened(nextFile: File, preview: PdfPreview): boolean {
    if (nextFile !== chosenFile.current) {
      return false;
    }

    if (
      carriedPageCount !== undefined &&
      carriedPageCount !== preview.pageCount
    ) {
      onOpenFailed(
        nextFile,
        new PdfProcessingError(
          "processing-failed",
          "The pages of this PDF could not be identified reliably.",
        ),
      );
      return false;
    }

    // The file is opened again each time the user returns to the tool. The session
    // is still there, so it is not started over.
    if (session === undefined) {
      dispatch({ pageCount: preview.pageCount, type: "open" });
      setFeatures(preview.features);
      setAnnouncement(preview.features.isSigned ? signatureNote : "");
      setOpenedFile({
        file: nextFile,
        metadata: { pageCount: preview.pageCount },
      });
    }

    return true;
  }

  function onOpenFailed(failedFile: File, error: unknown) {
    if (failedFile !== chosenFile.current) {
      return;
    }

    clearSelection();
    setErrors([`${failedFile.name}: ${getOrganizeErrorMessage(error)}`]);
  }

  function selectFiles(selectedFiles: FileList | readonly File[]) {
    const selected = Array.from(selectedFiles);

    clearSelection();
    setErrors([]);

    if (inputRef.current !== null) {
      inputRef.current.value = "";
    }

    if (selected.length === 0) {
      return;
    }

    if (selected.length > 1) {
      setErrors(["Choose exactly one PDF before organizing pages."]);
      return;
    }

    const validation = validatePdfFile(selected[0]);

    if (validation.valid) {
      chosenFile.current = selected[0];
      setFile(selected[0]);
    } else {
      setErrors([validation.message]);
    }
  }

  function clearSelection() {
    discardResult();
    chosenFile.current = undefined;
    setFile(undefined);
    setOpenedFile(undefined);
    setFeatures(undefined);
    dispatch({ type: "close" });
    setAnnouncement("");
  }

  // Also ends the work in progress, whose result would be out of date.
  function discardResult() {
    risk.clear();
    creation.current?.abort();
    creation.current = undefined;
    setIsCreating(false);
    setCreated(undefined);
    setProblem(undefined);
  }

  function edit(next: Arrangement, message: string) {
    if (session === undefined || isSameArrangement(session.present, next)) {
      return;
    }

    discardResult();
    setErrors([]);
    dispatch({ arrangement: next, type: "edit" });
    setAnnouncement(message);
  }

  function changeHistory(type: "undo" | "redo" | "reset", message: string) {
    discardResult();
    setErrors([]);
    dispatch({ type });
    setAnnouncement(message);
  }

  function select(selected: PageSet) {
    risk.clear();
    dispatch({ selected, type: "select" });
  }

  function create() {
    if (session === undefined || openedFile?.metadata === undefined) {
      return;
    }

    void runCreation(
      {
        file: openedFile.file,
        pages: toOrganizedPages(session.present),
        sourcePageCount: openedFile.metadata.pageCount,
      },
      createOrganizedFilename(openedFile.file.name),
    );
  }

  async function runCreation(request: OrganizedPdfRequest, filename: string) {
    discardResult();
    const offer = risk.begin();
    setErrors([]);
    // What is created is the whole document, never just the selected pages.
    dispatch({ selected: noPages, type: "select" });
    setIsCreating(true);

    const controller = new AbortController();

    creation.current = controller;

    try {
      const result = await createPdf(request, controller.signal);

      if (!controller.signal.aborted) {
        const warning =
          "confirmedSource" in request
            ? "Content from deleted pages may be recoverable in this PDF."
            : undefined;
        setCreated({ ...result, filename, warning });
        setAnnouncement(
          `Your new PDF is ready to download. ${warning ?? ""} ${describeLosses(result)}`,
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem(getOrganizeErrorMessage(error));
        if ("file" in request && error instanceof RefusedDeletion) {
          const { pages, sourcePageCount } = request;
          const confirmedSource = error.source;
          offer(
            {
              tool: "organize",
              sourceName: request.file.name,
              filename,
              deleted: sourcePageCount - pages.length,
            },
            () =>
              void runCreation(
                { confirmedSource, pages, sourcePageCount },
                filename,
              ),
            // Drop the buffer immediately where supported. Else clearing the
            // retry releases the application's last reference to it.
            () =>
              globalThis.structuredClone?.(null, {
                transfer: [confirmedSource.buffer],
              }),
          );
        }
      }
    } finally {
      if (creation.current === controller) {
        creation.current = undefined;
        setIsCreating(false);
      }
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    const key = getHistoryKey(event);

    if (session === undefined || key === undefined) {
      return;
    }

    if (key === "undo" && session.past.length > 0) {
      event.preventDefault();
      changeHistory("undo", "Undone.");
    } else if (key === "redo" && session.future.length > 0) {
      event.preventDefault();
      changeHistory("redo", "Redone.");
    }
  }

  function turn(pages: PageSet, direction: "left" | "right") {
    if (session !== undefined) {
      edit(
        turnPages(session.present, pages, direction),
        `${formatCount(pages.size, "page")} rotated ${direction}.`,
      );
    }
  }

  function remove(pages: PageSet) {
    if (session !== undefined) {
      const next = deletePages(session.present, pages);
      const message = `${formatCount(pages.size, "page")} deleted. ${formatCount(
        getKeptPages(next).length,
        "page",
      )} left.`;

      // Said once, when the first page goes.
      edit(next, deletedCount === 0 ? `${message} ${deletionNote}` : message);
    }
  }

  function restore(pageNumber: number) {
    if (session !== undefined) {
      const next = restorePages(session.present, new Set([pageNumber]));

      edit(
        next,
        `Page restored to position ${getPosition(next, new Set([pageNumber]))}.`,
      );
    }
  }

  function move(next: Arrangement, pages: PageSet) {
    edit(
      next,
      `${formatCount(pages.size, "page")} moved to position ${getPosition(
        next,
        pages,
      )}.`,
    );
  }

  const keptPages = session === undefined ? [] : getKeptPages(session.present);
  const deletedCount = (session?.present.length ?? 0) - keptPages.length;
  const deletionNote =
    features === undefined ? "" : describeDeletionLosses(features);

  return (
    <div className="merge-tool organize-tool" onKeyDown={onKeyDown}>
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
            Select one PDF to see its pages. Reorder, rotate, and delete them,
            then create one new PDF locally in your browser. Files are not
            uploaded.
          </p>
        </div>
      )}

      <PdfFilePicker
        errors={errors}
        inputId="organize-file-input"
        inputRef={inputRef}
        isFileCarried={isCarried}
        onFilesSelected={selectFiles}
        selectionSummary={
          openedFile?.metadata === undefined
            ? "No PDF selected yet."
            : `${openedFile.file.name}, ${formatCount(
                openedFile.metadata.pageCount,
                "page",
              )}.`
        }
      />

      {isOpening ? (
        <p aria-live="polite" className="loading-note">
          Reading PDF locally...
        </p>
      ) : null}

      {session === undefined ? null : (
        <div className="organize-workspace">
          {features?.isSigned ? (
            <p className="organize-note">{signatureNote}</p>
          ) : null}
          {deletionNote !== "" && deletedCount > 0 ? (
            <p className="organize-note">{deletionNote}</p>
          ) : null}
          <PageGrid
            focusRequest={focusRequest}
            onDelete={remove}
            onMove={(pages, gap) =>
              move(movePagesToGap(session.present, pages, gap), pages)
            }
            onRestore={restore}
            onSelect={select}
            onSizeStepChange={setSizeStep}
            onTurn={turn}
            pages={session.present}
            selected={session.selected}
            sizeStep={sizeStep}
            thumbnails={thumbnails}
          />
          <OrganizeBar
            review={risk.action}
            createButton={risk.createButton}
            canRedo={session.future.length > 0}
            canUndo={session.past.length > 0}
            created={createdPdf}
            deletedCount={deletedCount}
            isCreating={
              isCreating || (created !== undefined && output === undefined)
            }
            onClearSelection={() => {
              select(noPages);
              setFocusRequest((count) => count + 1);
            }}
            onCreate={create}
            onDelete={() => {
              remove(session.selected);
              setFocusRequest((count) => count + 1);
            }}
            onMoveTo={(position) =>
              move(
                movePagesToPosition(
                  session.present,
                  session.selected,
                  position,
                ),
                session.selected,
              )
            }
            onRedo={() => changeHistory("redo", "Redone.")}
            onReset={() => changeHistory("reset", "All changes discarded.")}
            onRestoreAll={() => {
              edit(restorePages(session.present), "Deleted pages restored.");
              setFocusRequest((count) => count + 1);
            }}
            onSelect={select}
            onSelectAll={() =>
              select(new Set(keptPages.map(({ pageNumber }) => pageNumber)))
            }
            onShift={(direction) =>
              move(
                shiftPages(session.present, session.selected, direction),
                session.selected,
              )
            }
            onTurn={(direction) => turn(session.selected, direction)}
            onUndo={() => changeHistory("undo", "Undone.")}
            pageCount={keptPages.length}
            parsePositions={(text) => parsePositions(text, session.present)}
            problem={problem}
            selectedCount={session.selected.size}
          />
        </div>
      )}

      <p className="visually-hidden" role="status">
        {announcement}
      </p>
    </div>
  );
}

/** The position in the new PDF of the first of these pages. */
function getPosition(arrangement: Arrangement, pages: PageSet): number {
  return (
    getKeptPages(arrangement).findIndex(({ pageNumber }) =>
      pages.has(pageNumber),
    ) + 1
  );
}

/**
 * What this PDF has that a new one without some of its pages will not. Empty if
 * nothing, so that nobody reads about features their PDF does not have.
 */
function describeDeletionLosses({
  hasFiles,
  hasScripts,
  isTagged,
}: PdfSourceFeatures): string {
  const losses = listLosses(hasFiles, hasScripts, isTagged);

  return [
    ...(losses.length > 0
      ? [
          `Because pages are deleted, the new PDF will not keep ${new Intl.ListFormat(
            "en",
            { type: "disjunction" },
          ).format(losses)}.`,
        ]
      : []),
    ...(isTagged ? ["Tags help screen readers."] : []),
    ...(hasScripts ? ["Forms that rely on the scripts may stop working."] : []),
  ].join(" ");
}

/** What the new PDF could not keep, in full sentences. */
function describeLosses(result: OrganizedPdf): string {
  const losses = new Intl.ListFormat("en").format(
    listLosses(result.hasLostFiles, result.hasLostScripts, result.hasLostTags),
  );

  return [
    ...(result.hasBrokenSignature
      ? ["Its digital signature is no longer valid."]
      : []),
    ...(losses === ""
      ? []
      : [`${losses[0].toUpperCase()}${losses.slice(1)} were not kept.`]),
  ].join(" ");
}

// Files behind a comment and scripts of a form field stay with their page.
function listLosses(
  hasFiles: boolean,
  hasScripts: boolean,
  hasTags: boolean,
): readonly string[] {
  return [
    ...(hasFiles ? ["files attached to the document"] : []),
    ...(hasScripts ? ["document scripts"] : []),
    ...(hasTags ? ["accessibility tags"] : []),
  ];
}

function getOrganizeErrorMessage(error: unknown): string {
  switch (error instanceof PdfProcessingError ? error.code : undefined) {
    case "invalid-document":
      return "The PDF could not be read. It may be corrupted or unsupported.";
    case "inseparable-pages":
      return "We couldn't safely remove the deleted pages from this PDF, because we can't tell which of its shared content belongs to them. No output file was created. A new copy of the PDF, saved from another PDF program, may work.";
    default:
      return getPdfErrorMessage(error);
  }
}
