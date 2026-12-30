import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { Icon } from "../icons";
import { PageGridFrame } from "../pageGrid/PageGridFrame";
import { clamp, smallTileSize } from "../pageGrid/pageGridLayout";
import {
  MagnifyButton,
  usePageMagnifier,
  type MagnifyPage,
} from "../pageGrid/PageMagnifier";
import { PagePicture } from "../pageGrid/PagePicture";
import type { ThumbnailStore } from "../pageGrid/thumbnailStore";
import { usePageGrid } from "../pageGrid/usePageGrid";
import {
  getPositions,
  getQuarterTurn,
  type ArrangedPage,
  type Arrangement,
  type PageSet,
} from "./arrangement";
import { usePageDrag } from "./usePageDrag";

export type PageGridProps = Readonly<{
  /** Each new number moves the focus to the pages. */
  focusRequest: number;
  /** Deleted pages are shown too, in the places they are kept in. */
  pages: Arrangement;
  selected: PageSet;
  sizeStep: number;
  thumbnails: ThumbnailStore | undefined;
  onDelete: (selected: PageSet) => void;
  /** Moves pages to the gap before the page that is now at this index. */
  onMove: (selected: PageSet, gap: number) => void;
  onRestore: (pageNumber: number) => void;
  onSelect: (selected: PageSet) => void;
  onSizeStepChange: (step: number) => void;
  onTurn: (selected: PageSet, direction: "left" | "right") => void;
}>;

/**
 * The pages of the new document, in order, with placeholders for deleted ones.
 */
export function PageGrid({
  focusRequest,
  onDelete,
  onMove,
  onRestore,
  onSelect,
  onSizeStepChange,
  onTurn,
  pages,
  selected,
  sizeStep,
  thumbnails,
}: PageGridProps) {
  const gridRef = useRef<HTMLUListElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  /** The one page that Tab reaches; the arrow keys move it. */
  const [activePage, setActivePage] = useState(pages[0].pageNumber);
  const [anchorPage, setAnchorPage] = useState<number>();
  const mustFocusActivePage = useRef(false);
  const pageNumbers = useMemo(
    () => pages.map(({ pageNumber }) => pageNumber),
    [pages],
  );
  const activeIndex = pageNumbers.indexOf(activePage);
  const { getShownIndexes, isMeasured, layout } = usePageGrid({
    activeIndex,
    gridRef,
    pageNumbers,
    sizeStep,
    thumbnails,
  });
  const { magnifier, magnify } = usePageMagnifier(thumbnails);
  const { drag, dragProps } = usePageDrag({
    ghostRef,
    gridRef,
    layout,
    onDrop: (pageNumber, gap) => onMove(getDraggedPages(pageNumber), gap),
    pageCount: pages.length,
  });
  const positions = useMemo(() => getPositions(pages), [pages]);
  const draggedPages =
    drag === undefined ? undefined : getDraggedPages(drag.pageNumber);

  const { columns } = layout;

  useLayoutEffect(() => {
    if (mustFocusActivePage.current) {
      mustFocusActivePage.current = false;
      gridRef.current
        ?.querySelector<HTMLElement>(`[data-page="${activePage}"] button`)
        ?.focus();
    }
  }, [activePage, pages]);

  useEffect(() => {
    if (focusRequest > 0) {
      gridRef.current
        ?.querySelector<HTMLElement>('button[tabindex="0"]')
        ?.focus({ preventScroll: true });
    }
  }, [focusRequest]);

  /** Dragging a selected page takes the whole selection along. */
  function getDraggedPages(pageNumber: number): PageSet {
    return selected.has(pageNumber) ? selected : new Set([pageNumber]);
  }

  /** A range passes over deleted pages without selecting them. */
  function getRange(from: number | undefined, to: number): PageSet {
    const toIndex = pages.findIndex(({ pageNumber }) => pageNumber === to);
    const fromIndex =
      from === undefined
        ? toIndex
        : pages.findIndex(({ pageNumber }) => pageNumber === from);

    return new Set(
      pages
        .slice(Math.min(fromIndex, toIndex), Math.max(fromIndex, toIndex) + 1)
        .filter(({ isDeleted }) => !isDeleted)
        .map(({ pageNumber }) => pageNumber),
    );
  }

  function clickPage(pageNumber: number, isRange: boolean) {
    setActivePage(pageNumber);

    if (isRange) {
      onSelect(new Set([...selected, ...getRange(anchorPage, pageNumber)]));
      return;
    }

    const next = new Set(selected);

    if (!next.delete(pageNumber)) {
      next.add(pageNumber);
    }

    setAnchorPage(pageNumber);
    onSelect(next);
  }

  function onKeyDown(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowDown: columns,
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      End: pages.length,
      Home: -pages.length,
      PageDown: columns * 3,
      PageUp: -columns * 3,
    };
    const step = steps[event.key];
    const hasModifier = event.ctrlKey || event.metaKey;

    if (event.altKey) {
      return;
    }

    if (step !== undefined && !hasModifier) {
      const next =
        pages[clamp(activeIndex + step, 0, pages.length - 1)].pageNumber;

      event.preventDefault();
      mustFocusActivePage.current = true;
      setActivePage(next);

      if (event.shiftKey) {
        const anchor = anchorPage ?? activePage;

        setAnchorPage(anchor);
        onSelect(getRange(anchor, next));
      }
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();

      if (selected.size > 0) {
        onDelete(selected);
      } else if (!pages[activeIndex].isDeleted) {
        onDelete(new Set([activePage]));
      }
    } else if (hasModifier && event.key.toLowerCase() === "a") {
      event.preventDefault();
      onSelect(
        getRange(pages[0].pageNumber, pages[pages.length - 1].pageNumber),
      );
    } else if (event.key === "Escape" && selected.size > 0) {
      onSelect(new Set());
    }
  }

  // Outside the visible rows, a page still exists while it has the focus or is
  // being dragged. Removing it would drop the focus or end the touch.
  const shownIndexes = getShownIndexes([
    activeIndex,
    ...(drag === undefined ? [] : [pageNumbers.indexOf(drag.pageNumber)]),
  ]);

  return (
    <PageGridFrame layout={layout} onSizeStepChange={onSizeStepChange}>
      <ul
        aria-label="Pages in the new PDF"
        className={`page-grid${drag === undefined ? "" : " page-grid--dragging"}`}
        onKeyDown={onKeyDown}
        ref={gridRef}
        style={{ height: layout.height }}
        {...dragProps}
      >
        {!isMeasured
          ? null
          : shownIndexes.map((index) => (
              <PageTile
                isActive={index === activeIndex}
                isDragged={draggedPages?.has(pages[index].pageNumber) === true}
                isSelected={selected.has(pages[index].pageNumber)}
                key={pages[index].pageNumber}
                onClick={clickPage}
                onDelete={onDelete}
                onFocus={setActivePage}
                onMagnify={magnify}
                onRestore={onRestore}
                onTurn={onTurn}
                page={pages[index]}
                place={index + 1}
                placeCount={pages.length}
                position={positions[index]}
                size={layout.tileSize}
                thumbnails={thumbnails}
                x={(index % columns) * layout.columnStep}
                y={Math.floor(index / columns) * layout.rowStep}
              />
            ))}
        {drag === undefined ? null : (
          <li
            aria-hidden="true"
            className="page-grid__gap"
            style={{
              height: layout.tileSize,
              transform: `translate(${
                drag.place.column * layout.columnStep -
                (layout.columnStep - layout.tileSize) / 2
              }px, ${drag.place.row * layout.rowStep}px)`,
            }}
          />
        )}
      </ul>
      {drag === undefined || draggedPages === undefined ? null : (
        <DragGhost
          count={draggedPages.size}
          ghostRef={ghostRef}
          page={pages.find(({ pageNumber }) => pageNumber === drag.pageNumber)}
          thumbnails={thumbnails}
        />
      )}
      {magnifier}
    </PageGridFrame>
  );
}

type PageTileProps = Readonly<{
  isActive: boolean;
  isDragged: boolean;
  isSelected: boolean;
  onClick: (pageNumber: number, isRange: boolean) => void;
  onDelete: (selected: PageSet) => void;
  onFocus: (pageNumber: number) => void;
  onMagnify: MagnifyPage;
  onRestore: (pageNumber: number) => void;
  onTurn: (selected: PageSet, direction: "left" | "right") => void;
  page: ArrangedPage;
  /** Where the tile is among all tiles, deleted pages included. */
  place: number;
  placeCount: number;
  /** Where the page is in the new PDF, unless it is deleted. */
  position: number | undefined;
  size: number;
  thumbnails: ThumbnailStore | undefined;
  x: number;
  y: number;
}>;

function PageTile({
  isActive,
  isDragged,
  isSelected,
  onClick,
  onDelete,
  onFocus,
  onMagnify,
  onRestore,
  onTurn,
  page: { isDeleted, pageNumber, turn },
  place,
  placeCount,
  position,
  size,
  thumbnails,
  x,
  y,
}: PageTileProps) {
  const controlRef = useRef<HTMLButtonElement>(null);
  const hasFocus = useRef(false);
  const tabIndex = isActive ? 0 : -1;
  const hasMoved = pageNumber !== position;
  const origin = hasMoved ? `, was page ${pageNumber}` : "";
  const only = new Set([pageNumber]);
  const picture = (
    <PagePicture pageNumber={pageNumber} thumbnails={thumbnails} turn={turn} />
  );

  // Deleting and restoring swap the buttons. The focus stays with the page.
  useLayoutEffect(() => {
    if (hasFocus.current) {
      controlRef.current?.focus({ preventScroll: true });
    }
  }, [isDeleted]);

  return (
    <li
      aria-posinset={place}
      aria-setsize={placeCount}
      className={`page-tile${isSelected ? " page-tile--selected" : ""}${
        isDragged ? " page-tile--dragged" : ""
      }${isDeleted ? " page-tile--deleted" : ""}${
        size < smallTileSize ? " page-tile--small" : ""
      }`}
      data-page={pageNumber}
      onBlur={() => {
        hasFocus.current = false;
      }}
      onFocus={() => {
        hasFocus.current = true;

        if (!isActive) {
          onFocus(pageNumber);
        }
      }}
      style={{ transform: `translate(${x}px, ${y}px)`, width: size }}
    >
      {isDeleted ? (
        <div className="page-tile__place" style={{ height: size }}>
          {picture}
          <button
            aria-label={`Restore deleted page, was page ${pageNumber}`}
            className="page-tile__restore"
            onClick={() => onRestore(pageNumber)}
            ref={controlRef}
            tabIndex={tabIndex}
            type="button"
          >
            Restore
          </button>
        </div>
      ) : (
        <>
          <button
            aria-label={`Page ${position}${origin}${describeTurn(turn)}`}
            aria-pressed={isSelected}
            className="page-tile__page"
            data-drag-page={pageNumber}
            onClick={(event) => onClick(pageNumber, event.shiftKey)}
            ref={controlRef}
            style={{ height: size }}
            tabIndex={tabIndex}
            type="button"
          >
            {picture}
            <span aria-hidden="true" className="page-tile__check" />
          </button>
          <div className="page-tile__actions">
            <button
              aria-label={`Rotate page ${position} left`}
              onClick={() => onTurn(only, "left")}
              tabIndex={tabIndex}
              title="Rotate left"
              type="button"
            >
              <Icon name="turnLeft" />
            </button>
            <button
              aria-label={`Rotate page ${position} right`}
              onClick={() => onTurn(only, "right")}
              tabIndex={tabIndex}
              title="Rotate right"
              type="button"
            >
              <Icon name="turnRight" />
            </button>
            <button
              aria-label={`Delete page ${position}`}
              onClick={() => onDelete(only)}
              tabIndex={tabIndex}
              title="Delete"
              type="button"
            >
              <Icon name="delete" />
            </button>
          </div>
        </>
      )}
      <MagnifyButton
        onMagnify={onMagnify}
        page={{
          label: `${isDeleted ? "Deleted page" : `Page ${position}`}${origin}`,
          pageNumber,
          turn,
        }}
        tabIndex={tabIndex}
      />
      <p aria-hidden="true" className="page-tile__caption">
        {isDeleted ? "Deleted," : <strong>{position}</strong>}
        {hasMoved ? <span> was {pageNumber}</span> : null}
      </p>
    </li>
  );
}

type DragGhostProps = Readonly<{
  count: number;
  ghostRef: RefObject<HTMLDivElement | null>;
  page: ArrangedPage | undefined;
  thumbnails: ThumbnailStore | undefined;
}>;

/** A small copy of the page that follows the pointer. */
function DragGhost({ count, ghostRef, page, thumbnails }: DragGhostProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pageNumber = page?.pageNumber;

  useLayoutEffect(() => {
    const thumbnail =
      pageNumber === undefined ? undefined : thumbnails?.get(pageNumber);

    if (thumbnail?.status === "ready" && canvasRef.current !== null) {
      canvasRef.current.width = thumbnail.canvas.width;
      canvasRef.current.height = thumbnail.canvas.height;
      canvasRef.current.getContext("2d")?.drawImage(thumbnail.canvas, 0, 0);
    }
  }, [pageNumber, thumbnails]);

  return (
    <div
      aria-hidden="true"
      className={`page-ghost${count > 1 ? " page-ghost--several" : ""}`}
      ref={ghostRef}
    >
      <canvas
        ref={canvasRef}
        style={{ transform: `rotate(${page?.turn ?? 0}deg)` }}
      />
      {count > 1 ? <strong>{count}</strong> : null}
    </div>
  );
}

function describeTurn(turn: number): string {
  switch (getQuarterTurn(turn)) {
    case 0:
      return "";
    case 90:
      return ", rotated right";
    case 180:
      return ", upside down";
    case 270:
      return ", rotated left";
  }
}
