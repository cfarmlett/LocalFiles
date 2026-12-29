import { describe, expect, it } from "vitest";

import { getNearestGap, getPageGridLayout } from "./pageGridLayout";

describe("page grid layout", () => {
  it("fits the width with at least two columns", () => {
    expect(getPageGridLayout(1040, 12)).toMatchObject({
      columns: 6,
      rows: 2,
      tileSize: 160,
    });
    expect(getPageGridLayout(280, 5)).toMatchObject({ columns: 2, rows: 3 });
  });

  it("finds the gap nearest to the pointer, also past the last page", () => {
    const layout = getPageGridLayout(1040, 8);
    const gapAt = (x: number, y: number) => getNearestGap(layout, 8, x, y).gap;

    expect(gapAt(10, 10)).toBe(0);
    expect(gapAt(150, 10)).toBe(1);
    expect(gapAt(1035, 10)).toBe(6);
    expect(gapAt(5, 210)).toBe(6);
    expect(gapAt(900, 210)).toBe(8);
    expect(gapAt(-50, 5000)).toBe(6);
  });
});
