/** Where the pages go. Every tile has the same size, so positions are computed. */
export type PageGridLayout = Readonly<{
  columns: number;
  rows: number;
  tileSize: number;
  columnStep: number;
  rowStep: number;
  height: number;
  /** What the page size controls can still do. */
  size: PageGridSize;
}>;

/** Steps from the usual size: larger pages above zero, smaller ones below. */
export type PageGridSize = Readonly<{
  step: number;
  smallest: number;
  largest: number;
}>;

export type GridPlace = Readonly<{ column: number; row: number }>;

export type PageGridOptions = Readonly<{
  /** Room above each page. */
  headerHeight?: number;
  /** The size the user asked for. Kept in range, which depends on the width. */
  sizeStep?: number;
}>;

const columnGap = 16;
const rowGap = 14;
const captionHeight = 26;
const usualTileSize = 148;
const smallestTileSize = 88;
/** Each step changes the size of the pages visibly. */
const columnChoices = [10, 8, 6, 5, 4, 3, 2, 1];

/** Below this there is room for a picture and its buttons, but not for words. */
export const smallTileSize = 124;

export function getPageGridLayout(
  width: number,
  pageCount: number,
  { headerHeight = 0, sizeStep = 0 }: PageGridOptions = {},
): PageGridLayout {
  const { columns, size } = chooseColumns(width, sizeStep);
  const tileSize = Math.floor((width - columnGap * (columns - 1)) / columns);
  const rows = Math.ceil(pageCount / columns);
  const rowStep = headerHeight + tileSize + captionHeight + rowGap;

  return {
    columns,
    columnStep: tileSize + columnGap,
    height: rows * rowStep,
    rows,
    rowStep,
    size,
    tileSize,
  };
}

function chooseColumns(
  width: number,
  sizeStep: number,
): Pick<PageGridLayout, "columns" | "size"> {
  const fit = (tileSize: number) =>
    Math.floor((width + columnGap) / (tileSize + columnGap));
  const usual = clamp(fit(usualTileSize), 2, 6);
  const most = Math.max(usual, fit(smallestTileSize));
  const choices = columnChoices.filter((columns) => columns <= most);
  const usualIndex = choices.indexOf(usual);
  const smallest = 0 - usualIndex;
  const largest = choices.length - 1 - usualIndex;
  const step = clamp(sizeStep, smallest, largest);

  return {
    columns: choices[usualIndex + step],
    size: { largest, smallest, step },
  };
}

/** The gap between two pages nearest to a point inside the grid. */
export function getNearestGap(
  { columns, columnStep, rowStep, rows }: PageGridLayout,
  pageCount: number,
  x: number,
  y: number,
): Readonly<{ gap: number; place: GridPlace }> {
  const row = clamp(Math.floor(y / rowStep), 0, Math.max(0, rows - 1));
  const pagesInRow = clamp(pageCount - row * columns, 0, columns);
  const column = clamp(
    Math.round((x + columnGap / 2) / columnStep),
    0,
    pagesInRow,
  );

  return { gap: row * columns + column, place: { column, row } };
}

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}
