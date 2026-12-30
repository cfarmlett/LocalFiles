import type { PageRange } from "@localfiles/core";

/** Consecutive pages that become one file, unless they are left out. */
export type SplitGroup = Readonly<{
  start: number;
  end: number;
  isLeftOut: boolean;
}>;

/**
 * Every page of the document, in order, in exactly one group. The first group
 * starts at page 1, and each other one starts where the previous one ends.
 */
export type SplitGroups = readonly SplitGroup[];

/** The whole document as one group: nothing is split yet. */
export function createGroups(pageCount: number): SplitGroups {
  return pageCount < 1 ? [] : [{ end: pageCount, isLeftOut: false, start: 1 }];
}

export function isUnsplit(groups: SplitGroups): boolean {
  return groups.length < 2 && groups.every(({ isLeftOut }) => !isLeftOut);
}

/** The index of the group with this page. */
export function findGroup(groups: SplitGroups, pageNumber: number): number {
  let low = 0;
  let high = groups.length - 1;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);

    if (groups[middle].end < pageNumber) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}

/**
 * Starts a new group at a page or, if one starts there already, joins it to the
 * group before. Pages that are kept stay kept when they join pages left out,
 * because pages that go missing unnoticed are worse than some too many.
 */
export function toggleStart(
  groups: SplitGroups,
  pageNumber: number,
): SplitGroups {
  const index = findGroup(groups, pageNumber);
  const group = groups[index];

  if (group === undefined || pageNumber <= 1 || pageNumber > group.end) {
    return groups;
  }

  if (group.start !== pageNumber) {
    return [
      ...groups.slice(0, index),
      { ...group, end: pageNumber - 1 },
      { ...group, start: pageNumber },
      ...groups.slice(index + 1),
    ];
  }

  const previous = groups[index - 1];

  return [
    ...groups.slice(0, index - 1),
    {
      end: group.end,
      isLeftOut: previous.isLeftOut && group.isLeftOut,
      start: previous.start,
    },
    ...groups.slice(index + 1),
  ];
}

/** Leaves the group that starts at this page out of the output, or puts it back. */
export function toggleLeftOut(groups: SplitGroups, start: number): SplitGroups {
  return groups.map((group) =>
    group.start === start ? { ...group, isLeftOut: !group.isLeftOut } : group,
  );
}

export function getIncludedRanges(groups: SplitGroups): readonly PageRange[] {
  return groups
    .filter(({ isLeftOut }) => !isLeftOut)
    .map(({ end, start }) => ({ end, start }));
}

/**
 * The groups that give exactly these files. Pages in none of them are left out.
 * Undefined if there are no such groups, because ranges overlap, are out of page
 * order, or go beyond the document.
 */
export function groupsFromRanges(
  ranges: readonly PageRange[],
  pageCount: number,
): SplitGroups | undefined {
  const groups: SplitGroup[] = [];
  let nextPage = 1;

  for (const { end, start } of ranges) {
    if (start < nextPage || end < start || end > pageCount) {
      return undefined;
    }

    if (start > nextPage) {
      groups.push({ end: start - 1, isLeftOut: true, start: nextPage });
    }

    groups.push({ end, isLeftOut: false, start });
    nextPage = end + 1;
  }

  if (nextPage <= pageCount) {
    groups.push({ end: pageCount, isLeftOut: true, start: nextPage });
  }

  return groups;
}

export function formatRange({ end, start }: PageRange, dash = "–"): string {
  return start === end ? `${start}` : `${start}${dash}${end}`;
}

/** The ranges as a user would type them. */
export function formatRanges(ranges: readonly PageRange[]): string {
  return ranges.map((range) => formatRange(range, "-")).join(", ");
}

export function isSameGroups(left: SplitGroups, right: SplitGroups): boolean {
  return (
    left.length === right.length &&
    left.every(
      ({ end, isLeftOut, start }, index) =>
        end === right[index].end &&
        isLeftOut === right[index].isLeftOut &&
        start === right[index].start,
    )
  );
}
