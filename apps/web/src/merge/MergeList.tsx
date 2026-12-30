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
import type { MergeFileItem } from "../mergeWorkflow";
import "../organize/organize.css";
import { DragGhost } from "../pageGrid/DragGhost";
import type { OpenPreview } from "../pageGrid/openLocalPreview";
import { PagePicture } from "../pageGrid/PagePicture";
import type { ThumbnailStore } from "../pageGrid/thumbnailStore";
import { PositionForm } from "../PositionForm";
import { useDrag } from "../useDrag";
import { DocumentPages } from "./DocumentPages";
import "./merge.css";
import type { MergeOrder } from "./mergeSession";
import { getCoverNumber, useCovers } from "./useCovers";

export type MergeListProps = Readonly<{
  files: MergeOrder;
  /** Whether the tool is on screen. Without it, nothing is drawn. */
  isOpen: boolean;
  /** Moves a PDF to this place in the order, counted from zero. */
  onMove: (id: string, index: number) => void;
  onRemove: (file: MergeFileItem) => void;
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
  onMove,
  onRemove,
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
      files.length < 2 || target.closest("button, form, .merge-pages") !== null
        ? undefined
        : target.closest<HTMLElement>("[data-document]")?.dataset.document,
    ghostRef,
    isHandle: (target) => target.closest(".merge-document__grip") !== null,
    onDrop: (id, gap) => {
      const from = files.findIndex((file) => file.id === id);

      onMove(id, gap > from ? gap - 1 : gap);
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

  function move(id: string, index: number, control: string) {
    nextFocus.current = { control, id };
    onMove(id, index);
  }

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
          const { file, id, metadata } = item;
          const isTwin = names.get(file.name)! > 1;
          const name = isTwin ? `${file.name}, PDF ${index + 1}` : file.name;
          const isShown = id === shownId && metadata !== undefined;

          return (
            <li
              className={`merge-file${
                drag?.item === id ? " merge-file--dragged" : ""
              }${drag?.place.gap === index ? " merge-file--gap-before" : ""}${
                drag?.place.gap === files.length && index === files.length - 1
                  ? " merge-file--gap-after"
                  : ""
              }`}
              data-document={id}
              key={id}
            >
              <DocumentCard
                covers={covers}
                details={
                  isTwin
                    ? `${formatSize(file.size)}, changed ${new Date(
                        file.lastModified,
                      ).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}`
                    : undefined
                }
                file={file}
                isDraggable={files.length > 1}
                pageCount={metadata?.pageCount}
                position={index + 1}
              >
                {metadata === undefined ? null : (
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
                <BarButton
                  control="earlier"
                  disabled={index === 0}
                  icon="up"
                  label={`Move ${name} earlier`}
                  onClick={() => move(id, index - 1, "earlier")}
                  shortLabel="Earlier"
                />
                <BarButton
                  control="later"
                  disabled={index === files.length - 1}
                  icon="down"
                  label={`Move ${name} later`}
                  onClick={() => move(id, index + 1, "later")}
                  shortLabel="Later"
                />
                <BarButton
                  control="position"
                  disabled={files.length < 2}
                  icon="moveTo"
                  label={`Move ${name} to position`}
                  onClick={() => {
                    nextFocus.current = { id };
                    setMovingId(id);
                  }}
                  shortLabel="Move to"
                />
                <BarButton
                  icon="close"
                  label={`Remove ${name}`}
                  onClick={() => onRemove(item)}
                  shortLabel="Remove"
                />
              </div>
              {movingId !== id || files.length < 2 ? null : (
                <PositionForm
                  label="Move to position"
                  onCancel={() => {
                    nextFocus.current = { control: "position", id };
                    setMovingId(undefined);
                  }}
                  onSubmit={(text) => {
                    const position = Number(text);

                    if (
                      !/^\s*\d+\s*$/.test(text) ||
                      position < 1 ||
                      position > files.length
                    ) {
                      return `Enter a position from 1 to ${files.length}.`;
                    }

                    setMovingId(undefined);
                    move(id, position - 1, "position");
                    return undefined;
                  }}
                  placeholder={`1 to ${files.length}`}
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
  position: number;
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
      <span className="merge-document__position">
        <span className="visually-hidden">PDF </span>
        {position}
      </span>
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
