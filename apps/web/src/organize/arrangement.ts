import type {
  PdfOrganizedPage,
  PdfQuarterTurn,
} from "@localfiles/pdf/organize";

export type ArrangedPage = Readonly<{
  /** The page's number in the original PDF. It identifies the page for good. */
  pageNumber: number;
  /**
   * Degrees the user has turned the page, clockwise. Not reduced to one full
   * circle, so that the picture on screen always turns the way it was asked to.
   */
  turn: number;
  /** Left out of the new PDF, but kept in its place so that it can return. */
  isDeleted: boolean;
}>;

/**
 * Every page of the original, in the order chosen so far. Deleted pages stay in
 * the sequence, so restoring one never depends on what was changed since.
 *
 * A "position" counts only the pages that will be in the new PDF.
 */
export type Arrangement = readonly ArrangedPage[];

export type PageSet = ReadonlySet<number>;

export function createArrangement(pageCount: number): Arrangement {
  return Array.from({ length: pageCount }, (_, index) => ({
    isDeleted: false,
    pageNumber: index + 1,
    turn: 0,
  }));
}

/** The pages that will be in the new PDF. */
export function getKeptPages(arrangement: Arrangement): Arrangement {
  return arrangement.filter(({ isDeleted }) => !isDeleted);
}

/** The position of each page in the new PDF. A deleted page has none. */
export function getPositions(
  arrangement: Arrangement,
): readonly (number | undefined)[] {
  let position = 0;

  return arrangement.map(({ isDeleted }) =>
    isDeleted ? undefined : (position += 1),
  );
}

export function turnPages(
  arrangement: Arrangement,
  selected: PageSet,
  direction: "left" | "right",
): Arrangement {
  const delta = direction === "left" ? -90 : 90;

  return arrangement.map((page) =>
    selected.has(page.pageNumber) ? { ...page, turn: page.turn + delta } : page,
  );
}

export function deletePages(
  arrangement: Arrangement,
  selected: PageSet,
): Arrangement {
  return arrangement.map((page) =>
    selected.has(page.pageNumber) ? { ...page, isDeleted: true } : page,
  );
}

/** Puts deleted pages back where they are kept, or all of them. */
export function restorePages(
  arrangement: Arrangement,
  restored?: PageSet,
): Arrangement {
  return arrangement.map((page) =>
    page.isDeleted && (restored?.has(page.pageNumber) ?? true)
      ? { ...page, isDeleted: false }
      : page,
  );
}

/**
 * Gathers the selected pages, in their current order, in the gap before the page
 * that is now at this index. Deleted pages count, because they are on screen.
 */
export function movePagesToGap(
  arrangement: Arrangement,
  selected: PageSet,
  gap: number,
): Arrangement {
  const isSelected = ({ pageNumber }: ArrangedPage) => selected.has(pageNumber);
  const isOther = (page: ArrangedPage) => !isSelected(page);

  return [
    ...arrangement.slice(0, gap).filter(isOther),
    ...arrangement.filter(isSelected),
    ...arrangement.slice(gap).filter(isOther),
  ];
}

/**
 * Gathers the selected pages so that the first one gets this position in the new
 * PDF. The first position is the very front, and the last one the very end.
 */
export function movePagesToPosition(
  arrangement: Arrangement,
  selected: PageSet,
  position: number,
): Arrangement {
  const next = getKeptPages(arrangement).filter(
    ({ pageNumber }) => !selected.has(pageNumber),
  )[position - 1];
  const moved = movePagesToGap(
    arrangement,
    selected,
    position === 1
      ? 0
      : next === undefined
        ? arrangement.length
        : arrangement.indexOf(next),
  );

  // Passing nothing but deleted pages would look as if something had happened.
  return isSameArrangement(getKeptPages(moved), getKeptPages(arrangement))
    ? arrangement
    : moved;
}

/**
 * Moves each selected page one position, keeping the gaps between them. A page
 * passes the deleted pages on its way, so that its position always changes.
 */
export function shiftPages(
  arrangement: Arrangement,
  selected: PageSet,
  direction: "earlier" | "later",
): Arrangement {
  const shifted = [...arrangement];

  if (direction === "later") {
    shifted.reverse();
  }

  let previousIndex: number | undefined;

  for (let index = 0; index < shifted.length; index += 1) {
    const page = shifted[index];

    if (page.isDeleted) {
      continue;
    }

    if (
      previousIndex !== undefined &&
      selected.has(page.pageNumber) &&
      !selected.has(shifted[previousIndex].pageNumber)
    ) {
      shifted.splice(index, 1);
      shifted.splice(previousIndex, 0, page);
      previousIndex += 1;
    } else {
      previousIndex = index;
    }
  }

  return direction === "later" ? shifted.reverse() : shifted;
}

export function isSameArrangement(
  left: Arrangement,
  right: Arrangement,
): boolean {
  return (
    left.length === right.length &&
    left.every(
      ({ isDeleted, pageNumber, turn }, index) =>
        isDeleted === right[index].isDeleted &&
        pageNumber === right[index].pageNumber &&
        getQuarterTurn(turn) === getQuarterTurn(right[index].turn),
    )
  );
}

export function getQuarterTurn(turn: number): PdfQuarterTurn {
  return (((turn % 360) + 360) % 360) as PdfQuarterTurn;
}

export function toOrganizedPages(arrangement: Arrangement): PdfOrganizedPage[] {
  return getKeptPages(arrangement).map(({ pageNumber, turn }) => ({
    pageNumber,
    turn: getQuarterTurn(turn),
  }));
}

/**
 * Reads positions such as "2-5, 9" in the new PDF as it is arranged now. The
 * result is undefined if any part of the text is not one of its positions.
 */
export function parsePositions(
  text: string,
  arrangement: Arrangement,
): PageSet | undefined {
  const pages = getKeptPages(arrangement);
  const selected = new Set<number>();

  for (const part of text.split(",")) {
    const match = /^\s*(\d+)\s*(?:[-–]\s*(\d+)\s*)?$/.exec(part);

    if (match === null) {
      return undefined;
    }

    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);

    if (first < 1 || last < first || last > pages.length) {
      return undefined;
    }

    for (const { pageNumber } of pages.slice(first - 1, last)) {
      selected.add(pageNumber);
    }
  }

  return selected;
}

export function createOrganizedFilename(filename: string): string {
  const base = filename
    .trim()
    .replace(/\.pdf$/i, "")
    .trim();

  return `${base || "document"}-organized.pdf`;
}
