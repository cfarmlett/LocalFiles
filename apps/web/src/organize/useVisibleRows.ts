import {
  useEffectEvent,
  useLayoutEffect,
  useState,
  type RefObject,
} from "react";

import {
  clamp,
  getPageGridLayout,
  type PageGridLayout,
  type PageGridOptions,
} from "./pageGridLayout";

export type RowWindow = Readonly<{ first: number; last: number }>;

const rowsBeyondView = 1;

/** Measures a grid of pages, and follows which of its rows are on screen. */
export function useVisibleRows(
  gridRef: RefObject<HTMLElement | null>,
  pageCount: number,
  options?: PageGridOptions,
): Readonly<{
  layout: PageGridLayout;
  visibleRows: RowWindow;
  /** Zero until the grid has been measured. */
  width: number;
}> {
  const [width, setWidth] = useState(0);
  const [visibleRows, setVisibleRows] = useState<RowWindow>({
    first: 0,
    last: 0,
  });

  const measure = useEffectEvent(() => {
    const bounds = gridRef.current?.getBoundingClientRect();

    // A hidden tool has no size. Its last layout is kept for its return.
    if (bounds === undefined || bounds.width === 0) {
      return;
    }

    const { rows, rowStep } = getPageGridLayout(
      bounds.width,
      pageCount,
      options,
    );
    const first = clamp(Math.floor(-bounds.top / rowStep), 0, rows);
    const last = clamp(
      Math.floor((window.innerHeight - bounds.top) / rowStep),
      0,
      rows,
    );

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

  useLayoutEffect(() => measure(), [options, pageCount]);

  return {
    layout: getPageGridLayout(width, pageCount, options),
    visibleRows,
    width,
  };
}

/** The pages to draw, most important first: those on screen, then those near. */
export function getPagesInView<Page>(
  pages: readonly Page[],
  { first, last }: RowWindow,
  columns: number,
): readonly Page[] {
  return [
    ...pages.slice(first * columns, (last + 1) * columns),
    ...pages.slice((last + 1) * columns, (last + 1 + rowsBeyondView) * columns),
    ...pages.slice(
      Math.max(0, first - rowsBeyondView) * columns,
      first * columns,
    ),
  ];
}

/**
 * The places that exist, in order. Others can be added, for a page that must not
 * go away while it has the focus or is being dragged.
 */
export function getShownIndexes(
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
