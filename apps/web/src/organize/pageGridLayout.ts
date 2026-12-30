/** Where the pages go. Every tile has the same size, so positions are computed. */
export type PageGridLayout = Readonly<{
  columns: number;
  rows: number;
  tileSize: number;
  columnStep: number;
  rowStep: number;
  height: number;
}>;

export type GridPlace = Readonly<{ column: number; row: number }>;

const columnGap = 16;
const rowGap = 14;
const captionHeight = 26;

export type PageGridOptions = Readonly<{
  /** Room above each page. */
  headerHeight?: number;
  minimumColumns?: number;
  minimumTileSize?: number;
}>;

export function getPageGridLayout(
  width: number,
  pageCount: number,
  {
    headerHeight = 0,
    minimumColumns = 2,
    minimumTileSize = 148,
  }: PageGridOptions = {},
): PageGridLayout {
  const columns = Math.max(
    minimumColumns,
    Math.floor((width + columnGap) / (minimumTileSize + columnGap)),
  );
  const tileSize = Math.floor((width - columnGap * (columns - 1)) / columns);
  const rows = Math.ceil(pageCount / columns);
  const rowStep = headerHeight + tileSize + captionHeight + rowGap;

  return {
    columns,
    columnStep: tileSize + columnGap,
    height: rows * rowStep,
    rows,
    rowStep,
    tileSize,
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
