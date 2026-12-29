import { describe, expect, it } from "vitest";

import {
  createArrangement,
  createOrganizedFilename,
  deletePages,
  getKeptPages,
  getPositions,
  isSameArrangement,
  movePagesToGap,
  movePagesToPosition,
  parsePositions,
  restorePages,
  shiftPages,
  toOrganizedPages,
  turnPages,
  type Arrangement,
} from "./arrangement";

/** The pages of the new PDF, by their original numbers. */
const order = (arrangement: Arrangement) =>
  getKeptPages(arrangement).map(({ pageNumber }) => pageNumber);
/** What is on screen. Deleted pages are negative. */
const places = (arrangement: Arrangement) =>
  arrangement.map(({ isDeleted, pageNumber }) =>
    isDeleted ? -pageNumber : pageNumber,
  );
const five = createArrangement(5);

describe("arrangement", () => {
  it("keeps a page's identity and turn through every other change", () => {
    let next = turnPages(five, new Set([4]), "left");

    next = movePagesToPosition(next, new Set([4]), 1);
    next = deletePages(next, new Set([1, 5]));
    next = shiftPages(next, new Set([4]), "later");

    expect(toOrganizedPages(next)).toEqual([
      { pageNumber: 2, turn: 0 },
      { pageNumber: 4, turn: 270 },
      { pageNumber: 3, turn: 0 },
    ]);
    expect(order(five)).toEqual([1, 2, 3, 4, 5]);
  });

  it("treats a full circle as no change", () => {
    let next = five;

    for (let turns = 0; turns < 4; turns += 1) {
      next = turnPages(next, new Set([2]), "right");
    }

    expect(next[1].turn).toBe(360);
    expect(isSameArrangement(next, five)).toBe(true);
  });

  it("moves a scattered selection together, in its current order", () => {
    const selected = new Set([5, 2]);

    expect(order(movePagesToPosition(five, selected, 1))).toEqual([
      2, 5, 1, 3, 4,
    ]);
    expect(order(movePagesToPosition(five, selected, 5))).toEqual([
      1, 3, 4, 2, 5,
    ]);
  });

  it.each([
    { expected: [1, 3, 4, 2, 5], gap: 4, selected: [2] },
    { expected: [1, 2, 3, 4, 5], gap: 1, selected: [2] },
    { expected: [1, 2, 3, 4, 5], gap: 2, selected: [2] },
    { expected: [2, 3, 1, 5, 4], gap: 3, selected: [1, 5] },
    { expected: [2, 3, 4, 5, 1], gap: 5, selected: [1] },
  ])(
    "drops $selected into gap $gap where the marker was",
    ({ expected, gap, selected }) => {
      expect(order(movePagesToGap(five, new Set(selected), gap))).toEqual(
        expected,
      );
    },
  );

  it("shifts pages by one place and stops at the ends", () => {
    expect(order(shiftPages(five, new Set([2, 3, 5]), "earlier"))).toEqual([
      2, 3, 1, 5, 4,
    ]);
    expect(order(shiftPages(five, new Set([1, 2]), "earlier"))).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(order(shiftPages(five, new Set([1, 5]), "later"))).toEqual([
      2, 1, 3, 4, 5,
    ]);
  });

  it("restores one page to its kept place and turn, and nothing else", () => {
    let next = turnPages(five, new Set([3]), "right");

    next = deletePages(next, new Set([2, 3]));
    next = turnPages(next, new Set([1]), "left");
    next = movePagesToPosition(next, new Set([5]), 1);
    next = deletePages(next, new Set([4]));
    expect(places(next)).toEqual([5, 1, -2, -3, -4]);

    next = restorePages(next, new Set([3]));
    expect(places(next)).toEqual([5, 1, -2, 3, -4]);
    expect(toOrganizedPages(next)).toEqual([
      { pageNumber: 5, turn: 0 },
      { pageNumber: 1, turn: 270 },
      { pageNumber: 3, turn: 90 },
    ]);
  });

  it("restores every page, also when none is left", () => {
    const empty = deletePages(five, new Set([1, 2, 3, 4, 5]));

    expect(toOrganizedPages(empty)).toEqual([]);
    expect(restorePages(empty)).toEqual(five);
  });

  it("numbers only the pages that will be in the new PDF", () => {
    const next = deletePages(five, new Set([1, 3]));

    expect(getPositions(next)).toEqual([undefined, 1, undefined, 2, 3]);
    expect(parsePositions("2-3", next)).toEqual(new Set([4, 5]));
    expect(parsePositions("4", next)).toBeUndefined();
  });

  it("shifts a page past deleted ones, so that its position changes", () => {
    const next = deletePages(five, new Set([2, 3]));

    expect(places(shiftPages(next, new Set([4]), "earlier"))).toEqual([
      4, 1, -2, -3, 5,
    ]);
    expect(places(shiftPages(next, new Set([1]), "later"))).toEqual([
      -2, -3, 4, 1, 5,
    ]);
    expect(places(shiftPages(next, new Set([1, 4]), "later"))).toEqual([
      -2, -3, 5, 1, 4,
    ]);
    expect(places(shiftPages(next, new Set([1]), "earlier"))).toEqual(
      places(next),
    );
  });

  it("moves to a position in the new PDF, whatever is deleted around it", () => {
    const next = deletePages(five, new Set([1, 3, 5]));

    expect(places(movePagesToPosition(next, new Set([4]), 1))).toEqual([
      4, -1, 2, -3, -5,
    ]);
    expect(places(movePagesToPosition(next, new Set([2]), 2))).toEqual([
      -1, -3, 4, -5, 2,
    ]);
    // It is at that position already.
    expect(movePagesToPosition(next, new Set([2]), 1)).toBe(next);
  });

  it("drops pages beside a deleted one on the side that was chosen", () => {
    const next = deletePages(five, new Set([2]));

    expect(places(movePagesToGap(next, new Set([5]), 1))).toEqual([
      1, 5, -2, 3, 4,
    ]);
    expect(places(movePagesToGap(next, new Set([5]), 2))).toEqual([
      1, -2, 5, 3, 4,
    ]);
  });

  it("keeps deleted pages untouched through any mix of other changes", () => {
    // A small fixed random sequence, so that a failure can be repeated.
    let seed = 20261229;
    const random = (limit: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };

    for (let round = 0; round < 200; round += 1) {
      let next = createArrangement(12);

      for (let step = 0; step < 12; step += 1) {
        const kept = order(next);

        if (kept.length < 2) {
          break;
        }

        const selected = new Set(kept.filter(() => random(3) === 0));
        const direction = random(2) === 0;
        const deleted = next.filter(({ isDeleted }) => isDeleted);

        next = [
          () => turnPages(next, selected, direction ? "left" : "right"),
          () => shiftPages(next, selected, direction ? "earlier" : "later"),
          () => movePagesToGap(next, selected, random(13)),
          () => movePagesToPosition(next, selected, 1 + random(kept.length)),
        ][random(4)]();

        // The same deleted pages, turned as before and in the same order.
        expect(next.filter(({ isDeleted }) => isDeleted)).toEqual(deleted);
        expect([...order(next)].sort()).toEqual([...kept].sort());

        next = deletePages(next, new Set([order(next)[random(kept.length)]]));

        const all = next.map(({ pageNumber }) => pageNumber);
        const gone = next.filter(({ isDeleted }) => isDeleted);
        const { pageNumber, turn } = gone[random(gone.length)];
        const restored = restorePages(next, new Set([pageNumber]));

        expect(restored.map((page) => page.pageNumber)).toEqual(all);
        expect(restored[all.indexOf(pageNumber)]).toEqual({
          isDeleted: false,
          pageNumber,
          turn,
        });
        expect(restored.filter(({ isDeleted }) => isDeleted)).toHaveLength(
          gone.length - 1,
        );
      }
    }
  });

  it("reads positions in the document as it is arranged now", () => {
    const reversed = movePagesToPosition(five, new Set([5]), 1);

    expect(parsePositions("1, 3-4", reversed)).toEqual(new Set([5, 2, 3]));

    for (const text of ["", "0", "6", "2-9", "4-2", "a", "1,,2", "1 2"]) {
      expect(parsePositions(text, reversed)).toBeUndefined();
    }
  });

  it.each([
    ["Report.PDF", "Report-organized.pdf"],
    [" .pdf", "document-organized.pdf"],
  ])("names the result of %s", (filename, expected) => {
    expect(createOrganizedFilename(filename)).toBe(expected);
  });
});
