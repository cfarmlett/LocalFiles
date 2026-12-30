import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import {
  clamp,
  getPageGridLayout,
  type PageGridLayout,
} from "./pageGridLayout";
import { getPictureSize, type ThumbnailStore } from "./thumbnailStore";

type RowWindow = Readonly<{ first: number; last: number }>;

export type UsePageGridOptions = Readonly<{
  /** Stays in place when the pages change their size, if it is on screen. */
  activeIndex: number;
  gridRef: RefObject<HTMLElement | null>;
  /** Room above each page. */
  headerHeight?: number;
  /** The pages in the order in which they are shown. */
  pageNumbers: readonly number[];
  sizeStep: number;
  thumbnails: ThumbnailStore | undefined;
}>;

const rowsBeyondView = 1;

/**
 * Lays out a grid of pages, follows which of its rows are on screen, and has the
 * pages in them drawn. Only those need to exist, so thousands of pages cost no more
 * than a few dozen.
 */
export function usePageGrid({
  activeIndex,
  gridRef,
  headerHeight = 0,
  pageNumbers,
  sizeStep,
  thumbnails,
}: UsePageGridOptions): Readonly<{
  layout: PageGridLayout;
  /** False until the grid has been measured. */
  isMeasured: boolean;
  /**
   * The places that exist, in order. Others can be added, for a page that must not
   * go away while it has the focus or is being dragged.
   */
  getShownIndexes: (others: readonly number[]) => readonly number[];
}> {
  const pageCount = pageNumbers.length;
  const [width, setWidth] = useState(0);
  const [visibleRows, setVisibleRows] = useState<RowWindow>({
    first: 0,
    last: 0,
  });
  const layout = useMemo(
    () => getPageGridLayout(width, pageCount, { headerHeight, sizeStep }),
    [headerHeight, pageCount, sizeStep, width],
  );
  const { columns, tileSize } = layout;
  /** How the pages were laid out, and where in the window, when last measured. */
  const seen = useRef({ layout, top: 0 });
  /** The page that was kept in place, and where that left the grid. */
  const kept = useRef<Readonly<{ index: number; top: number }>>(undefined);

  // Pages of another size take other places. The view stays with the same ones.
  const keepPlace = useEffectEvent(() => {
    const grid = gridRef.current;
    const before = seen.current;

    seen.current = { layout, top: before.top };

    if (
      grid === null ||
      before.layout.tileSize <= 0 ||
      before.layout.columns === columns
    ) {
      return;
    }

    // Pages slide when they are moved, but not because all of them did.
    grid
      .getAnimations({ subtree: true })
      .forEach((animation) => animation.finish());

    const { scrollMarginBottom, scrollMarginTop } = getComputedStyle(grid);
    const viewTop = parseFloat(scrollMarginTop);
    const viewBottom = window.innerHeight - parseFloat(scrollMarginBottom);

    // The first pages are in view and stay there.
    if (before.top > viewTop) {
      return;
    }

    const index = getPageToKeep(before, viewTop, viewBottom);
    const place = clamp(
      getRowTop(index, before.layout, before.top),
      viewTop,
      Math.max(viewTop, viewBottom - layout.rowStep),
    );

    window.scrollBy({
      behavior: "instant",
      top: getRowTop(index, layout, grid.getBoundingClientRect().top) - place,
    });
    kept.current = { index, top: grid.getBoundingClientRect().top };
  });

  function getPageToKeep(
    before: Readonly<{ layout: PageGridLayout; top: number }>,
    viewTop: number,
    viewBottom: number,
  ): number {
    const activeTop = getRowTop(activeIndex, before.layout, before.top);

    if (
      activeTop < viewBottom - 40 &&
      activeTop + before.layout.rowStep > viewTop + 80
    ) {
      return activeIndex;
    }

    // Going through several sizes must not drift away from where it began.
    if (
      kept.current !== undefined &&
      Math.abs(kept.current.top - before.top) < 2
    ) {
      return kept.current.index;
    }

    const { columns: columnsBefore, rows, rowStep } = before.layout;
    const line = viewTop + Math.min(rowStep, viewBottom - viewTop) / 2;

    return (
      clamp(Math.floor((line - before.top) / rowStep), 0, rows - 1) *
      columnsBefore
    );
  }

  const measure = useEffectEvent(() => {
    const bounds = gridRef.current?.getBoundingClientRect();

    // A hidden tool has no size. Its last layout is kept for its return.
    if (bounds === undefined || bounds.width === 0) {
      return;
    }

    const { rows, rowStep } = getPageGridLayout(bounds.width, pageCount, {
      headerHeight,
      sizeStep,
    });
    const first = clamp(Math.floor(-bounds.top / rowStep), 0, rows);
    const last = clamp(
      Math.floor((window.innerHeight - bounds.top) / rowStep),
      0,
      rows,
    );

    seen.current = { ...seen.current, top: bounds.top };
    setWidth(bounds.width);
    setVisibleRows((previous) =>
      previous.first === first && previous.last === last
        ? previous
        : { first, last },
    );
  });

  useLayoutEffect(() => {
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => measure());
    };
    const observer = new ResizeObserver(schedule);

    measure();
    observer.observe(document.body);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  useLayoutEffect(() => {
    keepPlace();
    measure();
  }, [layout]);

  useEffect(() => {
    if (tileSize > 0) {
      thumbnails?.show(
        getPagesInView(pageNumbers, visibleRows, columns),
        getPictureSize(tileSize),
      );
    }
  }, [columns, pageNumbers, thumbnails, tileSize, visibleRows]);

  return {
    getShownIndexes: (others) =>
      getShownIndexes(visibleRows, columns, pageCount, others),
    isMeasured: width > 0,
    layout,
  };
}

function getRowTop(
  index: number,
  { columns, rowStep }: PageGridLayout,
  gridTop: number,
): number {
  return gridTop + Math.floor(index / columns) * rowStep;
}

/** The pages to draw, most important first: those on screen, then those near. */
function getPagesInView(
  pageNumbers: readonly number[],
  { first, last }: RowWindow,
  columns: number,
): readonly number[] {
  return [
    ...pageNumbers.slice(first * columns, (last + 1) * columns),
    ...pageNumbers.slice(
      (last + 1) * columns,
      (last + 1 + rowsBeyondView) * columns,
    ),
    ...pageNumbers.slice(
      Math.max(0, first - rowsBeyondView) * columns,
      first * columns,
    ),
  ];
}

function getShownIndexes(
  { first, last }: RowWindow,
  columns: number,
  pageCount: number,
  others: readonly number[],
): readonly number[] {
  const indexes = new Set(others);

  for (
    let index = Math.max(0, first - rowsBeyondView) * columns;
    index < (last + 1 + rowsBeyondView) * columns;
    index += 1
  ) {
    indexes.add(index);
  }

  return [...indexes]
    .filter((index) => index >= 0 && index < pageCount)
    .sort((left, right) => left - right);
}
