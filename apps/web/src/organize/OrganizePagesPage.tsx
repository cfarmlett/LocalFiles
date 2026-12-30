import {
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { PdfProcessingError } from "@localfiles/pdf";
import type { PdfPreview, PdfSourceFeatures } from "@localfiles/pdf/preview";

import {
  useCarriedFiles,
  useSingleToolFile,
  type CarriedFiles,
  type FilesPickedHandler,
  type ToolFile,
} from "../carriedFiles";
import { ClearFilesButton } from "../ClearFilesButton";
import { formatCount } from "../fileWorkspace";
import { getPdfErrorMessage, validatePdfFile } from "../mergeWorkflow";
import { PdfFilePicker } from "../PdfFilePicker";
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
import { createOrganizedPdf, type OrganizedPdf } from "./createOrganizedPdf";
import { loadPdfEngine } from "./loadPdfEngine";
import "./organize.css";
import { OrganizeBar } from "./OrganizeBar";
import { organizeSessionReducer } from "./organizeSession";
import { PageGrid } from "./PageGrid";
import { readSourceFile } from "./readSourceFile";
import { ThumbnailStore } from "./thumbnailStore";

export type OpenPreview = (
  file: File,
  signal: AbortSignal,
) => Promise<PdfPreview>;

export type OrganizePagesPageProps = Readonly<{
  carried?: CarriedFiles;
  /** The page count found when the carried file was opened, if it was. */
  carriedPageCount?: number;
  createPdf?: typeof createOrganizedPdf;
  onClearFiles?: () => void;
  onFilesPicked?: FilesPickedHandler;
  openPreview?: OpenPreview;
}>;

type CreatedResult = OrganizedPdf & Readonly<{ filename: string; url: string }>;

const longestTileSide = 180;
const noPages: PageSet = new Set();

const signatureNote =
  "This PDF is digitally signed. The new PDF will not have a valid signature.";

const openLocalPreview: OpenPreview = async (file, signal) => {
  const [{ openPdfPreview }, bytes] = await Promise.all([
    loadPdfEngine(),
    readSourceFile(file),
  ]);

  return openPdfPreview(bytes, signal);
};

export function OrganizePagesPage({
  carried,
  carriedPageCount,
  createPdf = createOrganizedPdf,
  onClearFiles,
  onFilesPicked,
  openPreview = openLocalPreview,
}: OrganizePagesPageProps) {
  const [file, setFile] = useState<File>();
  const [openedFile, setOpenedFile] = useState<ToolFile>();
  const [features, setFeatures] = useState<PdfSourceFeatures>();
  const [thumbnails, setThumbnails] = useState<ThumbnailStore>();
  const [session, dispatch] = useReducer(organizeSessionReducer, undefined);
  const [errors, setErrors] = useState<string[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [created, setCreated] = useState<CreatedResult>();
  const [problem, setProblem] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  const [focusRequest, setFocusRequest] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const creation = useRef<AbortController>(undefined);
  const isCarried = carried !== undefined;
  const isOpen = carried?.isOpen ?? true;
  const isOpening = file !== undefined && openedFile === undefined;
  const toolFiles = useSingleToolFile(openedFile, isOpening ? file : undefined);

  useCarriedFiles({
    carried,
    onFilesPicked,
    problems: errors,
    toolFiles,
    receiveFiles: selectFiles,
  });

  const onOpened = useEffectEvent(
    (nextFile: File, preview: PdfPreview): ThumbnailStore | undefined => {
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
        return undefined;
      }

      const store = new ThumbnailStore(preview, {
        maxSide: Math.round(
          longestTileSide * Math.min(Math.max(window.devicePixelRatio, 1.5), 2),
        ),
      });

      setThumbnails(store);

      // The file is opened again each time the user returns to the tool. The
      // session is still there, so it is not started over.
      if (session === undefined) {
        dispatch({ pageCount: preview.pageCount, type: "open" });
        setFeatures(preview.features);
        setAnnouncement(preview.features.isSigned ? signatureNote : "");
        setOpenedFile({
          file: nextFile,
          metadata: { pageCount: preview.pageCount },
        });
      }

      return store;
    },
  );
  const onOpenFailed = useEffectEvent((failedFile: File, error: unknown) => {
    clearSelection();
    setErrors([`${failedFile.name}: ${getOrganizeErrorMessage(error)}`]);
  });

  // The document and its pictures are kept only while the tool is on screen.
  useEffect(() => {
    if (file === undefined || !isOpen) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let store: ThumbnailStore | undefined;

    openPreview(file, signal).then(
      (preview) => {
        if (signal.aborted) {
          void preview.destroy();
          return;
        }

        store = onOpened(file, preview);

        if (store === undefined) {
          void preview.destroy();
        }
      },
      (error) => {
        if (!signal.aborted) {
          onOpenFailed(file, error);
        }
      },
    );

    return () => {
      controller.abort();
      store?.destroy();
      setThumbnails(undefined);
    };
  }, [file, isOpen, openPreview]);

  useEffect(() => () => creation.current?.abort(), []);

  useEffect(() => {
    const url = created?.url;

    return () => {
      if (url !== undefined) {
        URL.revokeObjectURL(url);
      }
    };
  }, [created]);

  const createdPdf = useMemo(
    () =>
      created === undefined
        ? undefined
        : {
            filename: created.filename,
            losses: describeLosses(created),
            size: created.pdf.size,
            url: created.url,
          },
    [created],
  );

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
      setFile(selected[0]);
    } else {
      setErrors([validation.message]);
    }
  }

  function clearSelection() {
    discardResult();
    setFile(undefined);
    setOpenedFile(undefined);
    setFeatures(undefined);
    dispatch({ type: "close" });
    setAnnouncement("");
  }

  // Also ends the work in progress, whose result would be out of date.
  function discardResult() {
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

  async function create() {
    if (session === undefined || openedFile?.metadata === undefined) {
      return;
    }

    discardResult();
    setErrors([]);
    // What is created is the whole document, never just the selected pages.
    dispatch({ selected: noPages, type: "select" });
    setIsCreating(true);

    const controller = new AbortController();

    creation.current = controller;

    try {
      const result = await createPdf(
        {
          file: openedFile.file,
          pages: toOrganizedPages(session.present),
          sourcePageCount: openedFile.metadata.pageCount,
        },
        controller.signal,
      );

      if (!controller.signal.aborted) {
        setCreated({
          ...result,
          filename: createOrganizedFilename(openedFile.file.name),
          url: URL.createObjectURL(result.pdf),
        });
        setAnnouncement(
          `Your new PDF is ready to download. ${describeLosses(result)}`,
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem(getOrganizeErrorMessage(error));
      }
    } finally {
      if (creation.current === controller) {
        creation.current = undefined;
        setIsCreating(false);
      }
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (
      session === undefined ||
      event.altKey ||
      !(event.ctrlKey || event.metaKey) ||
      event.target instanceof HTMLInputElement
    ) {
      return;
    }

    const key = event.key.toLowerCase();

    if (key === "z" && !event.shiftKey && session.past.length > 0) {
      event.preventDefault();
      changeHistory("undo", "Undone.");
    } else if (
      (key === "y" || (key === "z" && event.shiftKey)) &&
      session.future.length > 0
    ) {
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
            onSelect={(selected) => dispatch({ selected, type: "select" })}
            onTurn={turn}
            pages={session.present}
            selected={session.selected}
            thumbnails={thumbnails}
          />
          <OrganizeBar
            canRedo={session.future.length > 0}
            canUndo={session.past.length > 0}
            created={createdPdf}
            deletedCount={deletedCount}
            isCreating={isCreating}
            onClearSelection={() => {
              dispatch({ selected: noPages, type: "select" });
              setFocusRequest((count) => count + 1);
            }}
            onCreate={() => void create()}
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
            onSelect={(selected) => dispatch({ selected, type: "select" })}
            onSelectAll={() =>
              dispatch({
                selected: new Set(
                  keptPages.map(({ pageNumber }) => pageNumber),
                ),
                type: "select",
              })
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
