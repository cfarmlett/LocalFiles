import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { BarButton } from "../BarButton";
import { formatCount, formatSize } from "../fileWorkspace";
import { Icon } from "../icons";
import "../organize/organize.css";
import { DragGhost } from "../pageGrid/DragGhost";
import type { OpenPreview } from "../pageGrid/openLocalPreview";
import { PagePicture } from "../pageGrid/PagePicture";
import type { ThumbnailStore } from "../pageGrid/thumbnailStore";
import { PositionForm } from "../PositionForm";
import { useDrag } from "../useDrag";
import { DocumentPages } from "./DocumentPages";
import "./merge.css";
import {
  getKeptFiles,
  type ArrangedFile,
  type MergeOrder,
} from "./mergeSession";
import { getCoverNumber, useCovers } from "./useCovers";

export type MergeListProps = Readonly<{
  /** Removed PDFs are shown too, in the places they are kept in. */
  files: MergeOrder;
  /** Whether the tool is on screen. Without it, nothing is drawn. */
  isOpen: boolean;
  /** Moves a PDF to the gap before the one that is now at this index. */
  onDrop: (file: ArrangedFile, gap: number) => void;
  /** Moves a PDF to this position among those that are merged. */
  onMove: (file: ArrangedFile, position: number) => void;
  onRemove: (file: ArrangedFile) => void;
  onRestore: (file: ArrangedFile) => void;
  onShift: (file: ArrangedFile, direction: "earlier" | "later") => void;
  openPreview: OpenPreview;
}>;

/** What happens to a PDF once a change of the list is on screen. */
type NextFocus = Readonly<{
  id: string;
  control?: string;
  /** Where the PDF has to stay in the window. Otherwise it only has to be seen. */
  top?: number;
}>;

/** The PDFs from first to last, each with its first page. */
export function MergeList({
  files,
  isOpen,
  onDrop,
  onMove,
  onRemove,
  onRestore,
  onShift,
  openPreview,
}: MergeListProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const pagesId = useId();
  /** The one PDF whose pages are shown, so that only one is open for long. */
  const [shownId, setShownId] = useState<string>();
  const [movingId, setMovingId] = useState<string>();
  const [sizeStep, setSizeStep] = useState(0);
  const nextFocus = useRef<NextFocus>(undefined);
  /** Where the dragged PDF and the pointer were last. */
  const dragged =
    useRef<Readonly<{ item: string; top: number; y: number }>>(undefined);
  const covers = useCovers({ files, isOpen, listRef, openPreview });
  const names = useMemo(() => countNames(files), [files]);
  const keptFiles = useMemo(() => getKeptFiles(files), [files]);
  /** The PDF with the focus. */
  const focusedId = useRef<string>(undefined);
  const removedIds = files
    .filter(({ isRemoved }) => isRemoved)
    .map(({ id }) => id)
    .join();

  // Whichever way a PDF is removed, its pages are closed for good, and nothing of
  // it is left open that would come back with it.
  for (const { id, isRemoved } of files) {
    if (isRemoved && id === shownId) {
      setShownId(undefined);
    }

    if (isRemoved && id === movingId) {
      setMovingId(undefined);
    }
  }

  const { drag, dragProps } = useDrag({
    containerRef: listRef,
    findPlace: ({ item, y }) => {
      const cards = [
        ...listRef.current!.querySelectorAll(".merge-document"),
      ].map((card) => card.getBoundingClientRect());
      const from = files.findIndex(({ id }) => id === item);

      dragged.current = { item, top: cards[from]?.top ?? y, y };

      return {
        gap: cards.filter(({ height, top }) => top + height / 2 < y).length,
      };
    },
    getItem: (target) =>
      files.length < 2 ||
      target.closest("button, form, .merge-pages, .merge-file--removed") !==
        null
        ? undefined
        : target.closest<HTMLElement>("[data-document]")?.dataset.document,
    ghostRef,
    isHandle: (target) => target.closest(".merge-document__grip") !== null,
    onDrop: (id, gap) => {
      const file = files.find((item) => item.id === id);

      if (file !== undefined) {
        onDrop(file, gap);
      }
    },
  });
  const isDragging = drag !== undefined;
  const hasPages = files.some(({ id }) => id === shownId);
  const draggedFile = files.find(({ id }) => id === drag?.item);

  function getCard(id: string): HTMLElement | null | undefined {
    return listRef.current?.querySelector<HTMLElement>(
      `[data-document="${id}"] .merge-document`,
    );
  }

  // Pages are out of the way during a drag, or they would have to be dragged past.
  // What is dragged stays under the pointer when they go, and when they return.
  useLayoutEffect(() => {
    const last = dragged.current;
    const box =
      last === undefined
        ? undefined
        : getCard(last.item)?.getBoundingClientRect();

    if (last !== undefined && box !== undefined && hasPages) {
      scrollPage(box.top - (isDragging ? last.top : last.y - box.height / 2));
    }
    // Only the start and the end of a drag move anything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDragging]);

  useLayoutEffect(() => {
    const next = nextFocus.current;
    const card = next === undefined ? undefined : getCard(next.id);

    nextFocus.current = undefined;

    if (next === undefined || card === null || card === undefined) {
      return;
    }

    if (next.control !== undefined) {
      card.parentElement
        ?.querySelector<HTMLElement>(`[data-control="${next.control}"]`)
        ?.focus({ preventScroll: true });
    }

    if (next.top === undefined) {
      // The form to move it, if it was opened, is below it.
      (card.parentElement?.querySelector("form") ?? card).scrollIntoView({
        block: "nearest",
      });
    } else {
      scrollPage(card.getBoundingClientRect().top - next.top);
    }
  });

  // Removing and restoring swap the buttons, also through Undo and Redo. The focus
  // stays with the PDF.
  useLayoutEffect(() => {
    const row =
      focusedId.current === undefined
        ? undefined
        : getCard(focusedId.current)?.parentElement;

    if (row && !row.contains(document.activeElement)) {
      row
        .querySelector<HTMLElement>('[data-control="remove"]')
        ?.focus({ preventScroll: true });
    }
  }, [removedIds]);

  function togglePages(id: string) {
    const card = getCard(id);
    const viewTop = parseFloat(
      card ? getComputedStyle(card).scrollMarginTop : "0",
    );

    // Pages of another PDF above it may go, or its own from far below its start.
    nextFocus.current = {
      control: "pages",
      id,
      top: Math.max(card?.getBoundingClientRect().top ?? 0, viewTop),
    };
    setShownId(shownId === id ? undefined : id);
  }

  return (
    <div className="merge-list">
      {files.length < 2 ? null : (
        <p className="merge-list__hint">
          <span className="organize-bar__mouse-hint">
            The PDFs are merged from top to bottom. Drag them to reorder.
          </span>
          <span className="organize-bar__touch-hint">
            The PDFs are merged from top to bottom. Drag them by their handles
            to reorder.
          </span>
        </p>
      )}
      <ol
        aria-label="Selected PDFs in merge order"
        className={`merge-files${isDragging ? " merge-files--dragging" : ""}`}
        ref={listRef}
        {...dragProps}
      >
        {files.map((item, index) => {
          const { file, id, isRemoved, metadata } = item;
          const position = isRemoved ? undefined : keptFiles.indexOf(item) + 1;
          const details =
            names.get(file.name)! > 1
              ? `${formatSize(file.size)}, changed ${new Date(
                  file.lastModified,
                ).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}`
              : undefined;
          const name =
            details === undefined
              ? file.name
              : `${file.name}, ${isRemoved ? details : `PDF ${position}`}`;
          const isShown = id === shownId && metadata !== undefined;

          return (
            <li
              className={`merge-file${isRemoved ? " merge-file--removed" : ""}${
                drag?.item === id ? " merge-file--dragged" : ""
              }${drag?.place.gap === index ? " merge-file--gap-before" : ""}${
                drag?.place.gap === files.length && index === files.length - 1
                  ? " merge-file--gap-after"
                  : ""
              }`}
              data-document={id}
              key={id}
              onBlur={() => {
                focusedId.current = undefined;
              }}
              onFocus={() => {
                focusedId.current = id;
              }}
            >
              <DocumentCard
                covers={covers}
                details={details}
                file={file}
                isDraggable={files.length > 1 && !isRemoved}
                pageCount={metadata?.pageCount}
                position={position}
              >
                {metadata === undefined || isRemoved ? null : (
                  <button
                    aria-expanded="false"
                    aria-label={`Show pages of ${name}`}
                    className="organize-bar__link merge-document__show"
                    // The other button takes over as long as they are shown.
                    data-control={isShown ? undefined : "pages"}
                    onClick={() => togglePages(id)}
                    style={isShown ? { visibility: "hidden" } : undefined}
                    type="button"
                  >
                    Show pages
                  </button>
                )}
              </DocumentCard>
              <div className="merge-document__actions">
                {isRemoved ? (
                  <button
                    aria-label={`Restore ${name}`}
                    className="button-secondary"
                    data-control="remove"
                    onClick={() => onRestore(item)}
                    type="button"
                  >
                    Restore
                  </button>
                ) : (
                  <>
                    <BarButton
                      control="earlier"
                      disabled={position === 1}
                      icon="up"
                      label={`Move ${name} earlier`}
                      onClick={() => {
                        nextFocus.current = { control: "earlier", id };
                        onShift(item, "earlier");
                      }}
                      shortLabel="Earlier"
                    />
                    <BarButton
                      control="later"
                      disabled={position === keptFiles.length}
                      icon="down"
                      label={`Move ${name} later`}
                      onClick={() => {
                        nextFocus.current = { control: "later", id };
                        onShift(item, "later");
                      }}
                      shortLabel="Later"
                    />
                    <BarButton
                      control="position"
                      disabled={keptFiles.length < 2}
                      icon="moveTo"
                      label={`Move ${name} to position`}
                      onClick={() => {
                        nextFocus.current = { id };
                        setMovingId(id);
                      }}
                      shortLabel="Move to"
                    />
                    <BarButton
                      control="remove"
                      icon="close"
                      label={`Remove ${name}`}
                      onClick={() => onRemove(item)}
                      shortLabel="Remove"
                    />
                  </>
                )}
              </div>
              {movingId !== id || keptFiles.length < 2 ? null : (
                <PositionForm
                  label="Move to position"
                  onCancel={() => {
                    nextFocus.current = { control: "position", id };
                    setMovingId(undefined);
                  }}
                  onSubmit={(text) => {
                    const target = Number(text);

                    if (
                      !/^\s*\d+\s*$/.test(text) ||
                      target < 1 ||
                      target > keptFiles.length
                    ) {
                      return `Enter a position from 1 to ${keptFiles.length}.`;
                    }

                    setMovingId(undefined);
                    nextFocus.current = { control: "position", id };
                    onMove(item, target);
                    return undefined;
                  }}
                  placeholder={`1 to ${keptFiles.length}`}
                  submitLabel="Move"
                />
              )}
              {!isShown ? null : (
                <DocumentPages
                  file={file}
                  id={pagesId}
                  isHidden={isDragging}
                  isOpen={isOpen}
                  name={name}
                  onHide={() => togglePages(id)}
                  onSizeStepChange={setSizeStep}
                  openPreview={openPreview}
                  pageCount={metadata.pageCount}
                  sizeStep={sizeStep}
                />
              )}
            </li>
          );
        })}
      </ol>
      {draggedFile === undefined ? null : (
        <DragGhost
          ghostRef={ghostRef}
          label={draggedFile.file.name}
          pageNumber={getCoverNumber(draggedFile.file)}
          thumbnails={covers}
        />
      )}
    </div>
  );
}

type DocumentCardProps = Readonly<{
  children: ReactNode;
  covers: ThumbnailStore | undefined;
  /** Tells PDFs with the same name apart. */
  details: string | undefined;
  file: File;
  isDraggable: boolean;
  pageCount: number | undefined;
  /** Where the PDF is in the merged one, unless it is removed. */
  position: number | undefined;
}>;

/** What identifies a PDF. All of it can be dragged, not only the handle. */
function DocumentCard({
  children,
  covers,
  details,
  file,
  isDraggable,
  pageCount,
  position,
}: DocumentCardProps) {
  return (
    <div
      className={`merge-document${
        isDraggable ? " merge-document--draggable" : ""
      }`}
    >
      {!isDraggable ? null : (
        <span aria-hidden="true" className="merge-document__grip">
          <Icon name="grip" />
        </span>
      )}
      {position === undefined ? null : (
        <span className="merge-document__position">
          <span className="visually-hidden">PDF </span>
          {position}
        </span>
      )}
      <span aria-hidden="true" className="merge-document__cover">
        <PagePicture
          pageNumber={getCoverNumber(file)}
          thumbnails={covers}
          turn={0}
        />
      </span>
      <div className="merge-document__text">
        <strong>{file.name}</strong>
        <span>
          {position === undefined ? "Removed, " : null}
          {pageCount === undefined
            ? "Page count unavailable"
            : formatCount(pageCount, "page")}
        </span>
        {details === undefined ? null : <span>{details}</span>}
        {children}
      </div>
    </div>
  );
}

function countNames(files: MergeOrder): ReadonlyMap<string, number> {
  const names = new Map<string, number>();

  for (const { file } of files) {
    names.set(file.name, (names.get(file.name) ?? 0) + 1);
  }

  return names;
}

function scrollPage(distance: number): void {
  window.scrollBy({ behavior: "instant", top: distance });
}
