import { describe, expect, it } from "vitest";

import {
  createGroups,
  findGroup,
  formatRanges,
  getIncludedRanges,
  groupsFromRanges,
  isUnsplit,
  toggleLeftOut,
  toggleStart,
  type SplitGroups,
} from "./splitGroups";

/** "1-3 x4-5 6-9", where x marks pages that are left out. */
function describeGroups(groups: SplitGroups): string {
  return groups
    .map(
      ({ end, isLeftOut, start }) => `${isLeftOut ? "x" : ""}${start}-${end}`,
    )
    .join(" ");
}

const startAt = (groups: SplitGroups, ...pages: readonly number[]) =>
  pages.reduce(toggleStart, groups);

describe("split groups", () => {
  it("starts with the whole document in one group", () => {
    expect(describeGroups(createGroups(9))).toBe("1-9");
    expect(isUnsplit(createGroups(9))).toBe(true);
    expect(createGroups(0)).toEqual([]);
  });

  it("starts files in any order, and joins them again", () => {
    const groups = startAt(createGroups(9), 7, 3);

    expect(describeGroups(groups)).toBe("1-2 3-6 7-9");
    expect(describeGroups(toggleStart(groups, 3))).toBe("1-6 7-9");
    expect(describeGroups(startAt(groups, 7, 3))).toBe("1-9");
  });

  it("splits at the last page, but not before the first or past the end", () => {
    const groups = createGroups(3);

    expect(describeGroups(toggleStart(groups, 3))).toBe("1-2 3-3");
    expect(toggleStart(groups, 1)).toBe(groups);
    expect(toggleStart(groups, 4)).toBe(groups);
    expect(toggleStart([], 1)).toEqual([]);
  });

  it("leaves whole groups out and puts them back", () => {
    const groups = toggleLeftOut(startAt(createGroups(9), 4, 7), 4);

    expect(describeGroups(groups)).toBe("1-3 x4-6 7-9");
    expect(getIncludedRanges(groups)).toEqual([
      { end: 3, start: 1 },
      { end: 9, start: 7 },
    ]);
    expect(describeGroups(toggleLeftOut(groups, 4))).toBe("1-3 4-6 7-9");
  });

  it("splits pages that are left out without bringing them back", () => {
    const groups = toggleLeftOut(startAt(createGroups(9), 4), 4);

    expect(describeGroups(toggleStart(groups, 7))).toBe("1-3 x4-6 x7-9");
  });

  it("never drops pages that are kept by joining them to others", () => {
    const groups = startAt(createGroups(6), 4);

    expect(describeGroups(toggleStart(toggleLeftOut(groups, 1), 4))).toBe(
      "1-6",
    );
    expect(describeGroups(toggleStart(toggleLeftOut(groups, 4), 4))).toBe(
      "1-6",
    );
  });

  it("finds the group of every page", () => {
    const groups = startAt(createGroups(9), 2, 5, 9);

    expect(
      Array.from({ length: 9 }, (_, index) => findGroup(groups, index + 1)),
    ).toEqual([0, 1, 1, 1, 2, 2, 2, 2, 3]);
  });

  it("turns ranges into groups, with other pages left out", () => {
    const toGroups = (...ranges: readonly (readonly [number, number])[]) => {
      const groups = groupsFromRanges(
        ranges.map(([start, end]) => ({ end, start })),
        10,
      );

      return groups && describeGroups(groups);
    };

    expect(toGroups([1, 4], [5, 10])).toBe("1-4 5-10");
    expect(toGroups([3, 4], [7, 7])).toBe("x1-2 3-4 x5-6 7-7 x8-10");
    // These need more than one place for a page, or another order.
    expect(toGroups([1, 5], [5, 10])).toBeUndefined();
    expect(toGroups([5, 10], [1, 4])).toBeUndefined();
    expect(toGroups([1, 11])).toBeUndefined();
  });

  it("gives the same files after a round trip through ranges", () => {
    // Small steps of a fixed sequence, so that a failure can be repeated.
    let seed = 7;
    const next = (limit: number) => {
      seed = (seed * 16807) % 2147483647;
      return (seed % limit) + 1;
    };
    let groups = createGroups(40);

    for (let step = 0; step < 500; step += 1) {
      groups =
        next(4) === 1
          ? toggleLeftOut(groups, groups[next(groups.length) - 1].start)
          : toggleStart(groups, next(40));

      // Every page is in exactly one group, whatever was changed.
      expect(groups[0].start).toBe(1);
      expect(groups.at(-1)?.end).toBe(40);
      groups.slice(1).forEach(({ end, start }, index) => {
        expect(start).toBe(groups[index].end + 1);
        expect(end).toBeGreaterThanOrEqual(start);
      });

      const ranges = getIncludedRanges(groups);

      expect(getIncludedRanges(groupsFromRanges(ranges, 40)!)).toEqual(ranges);
    }
  });

  it("writes ranges as they can be typed", () => {
    expect(
      formatRanges([
        { end: 3, start: 1 },
        { end: 7, start: 7 },
      ]),
    ).toBe("1-3, 7");
  });
});
