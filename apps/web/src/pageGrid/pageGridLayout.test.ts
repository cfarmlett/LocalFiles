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

  it("offers sizes from about ten pages across to one", () => {
    const getColumns = (width: number) => {
      const { largest, smallest } = getPageGridLayout(width, 12).size;

      return Array.from(
        { length: largest - smallest + 1 },
        (_, index) =>
          getPageGridLayout(width, 12, { sizeStep: smallest + index }).columns,
      );
    };

    expect(getColumns(1040)).toEqual([10, 8, 6, 5, 4, 3, 2, 1]);
    expect(getColumns(700)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(getColumns(350)).toEqual([3, 2, 1]);
    expect(getColumns(280)).toEqual([2, 1]);
  });

  it("keeps a size in range on a narrower screen", () => {
    const { columns, size } = getPageGridLayout(350, 12, { sizeStep: -2 });

    expect(columns).toBe(3);
    expect(size).toEqual({ largest: 1, smallest: -1, step: -1 });
  });

  it("never needs more than the width", () => {
    for (let width = 260; width <= 1040; width += 7) {
      for (let sizeStep = -3; sizeStep <= 6; sizeStep += 1) {
        const { columns, columnStep, tileSize } = getPageGridLayout(width, 50, {
          sizeStep,
        });

        expect((columns - 1) * columnStep + tileSize).toBeLessThanOrEqual(
          width,
        );
        expect(tileSize).toBeGreaterThanOrEqual(88);
      }
    }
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
