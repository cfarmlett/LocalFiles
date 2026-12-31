import { describe, expect, it } from "vitest";

import { createSplitPlan } from "../splitWorkflow";
import {
  everythingLeftOut,
  getSplitPreview,
  getSplitRequest,
  newSplitSession,
  nothingChosen,
  splitSessionReducer,
  type SplitAction,
  type SplitSession,
} from "./splitSession";

function run(...actions: readonly SplitAction[]): SplitSession {
  return actions.reduce(splitSessionReducer, newSplitSession);
}

const open = (pageCount: number): SplitAction => ({ pageCount, type: "open" });
const start = (pageNumber: number): SplitAction => ({
  pageNumber,
  type: "toggle-start",
});
const leaveOut = (page: number): SplitAction => ({
  start: page,
  type: "toggle-left-out",
});
const typeRanges = (ranges: string): SplitAction => ({
  ranges,
  type: "set-ranges",
});
const typeInterval = (interval: string): SplitAction => ({
  interval,
  type: "set-interval",
});

function plannedRanges(session: SplitSession): string | undefined {
  return getSplitPreview(session)
    .plan?.ranges.map((range) => `${range.start}-${range.end}`)
    .join(" ");
}

/** What the workflow would be asked for, which must be what is shown. */
function requestedRanges({ ...session }: SplitSession): string {
  const { mode, options } = getSplitRequest(session);

  return createSplitPlan(mode, session.pageCount, options)
    .ranges.map((range) => `${range.start}-${range.end}`)
    .join(" ");
}

describe("split session", () => {
  it("opens without split points and asks for one", () => {
    const session = run(open(10));

    expect(session.choice).toBe("pages");
    expect(session.groups).toHaveLength(1);
    expect(getSplitPreview(session)).toMatchObject({
      plan: undefined,
      problem: nothingChosen,
    });
  });

  it("creates the files that the pages show", () => {
    const session = run(open(10), start(4), start(8), leaveOut(4));

    expect(plannedRanges(session)).toBe("1-3 8-10");
    expect(requestedRanges(session)).toBe("1-3 8-10");
    expect(getSplitPreview(session).plan?.filenames).toEqual([
      "part-1-pages-1-3.pdf",
      "part-2-pages-8-10.pdf",
    ]);
  });

  it("does not create a PDF without pages", () => {
    const session = run(open(4), start(3), leaveOut(1), leaveOut(3));

    expect(getSplitPreview(session).problem).toBe(everythingLeftOut);
  });

  it("splits every N pages, which can then be adjusted", () => {
    const every3 = run(open(10), typeInterval("3"));

    expect(plannedRanges(every3)).toBe("1-3 4-6 7-9 10-10");
    expect(getSplitRequest(every3)).toMatchObject({
      mode: "interval",
      options: { interval: 3 },
    });

    const adjusted = [start(7), start(8)].reduce(splitSessionReducer, every3);

    expect(adjusted.choice).toBe("pages");
    expect(plannedRanges(adjusted)).toBe("1-3 4-7 8-9 10-10");
  });

  it("carries what is shown over to typed ranges and back", () => {
    const typed = run(open(10), start(4), start(8), leaveOut(4), {
      choice: "custom-ranges",
      type: "choose",
    });

    expect(typed.ranges).toBe("1-3, 8-10");
    expect(plannedRanges(typed)).toBe("1-3 8-10");

    const changed = [
      typeRanges("1-2, 8-10"),
      { choice: "pages", type: "choose" } as const,
    ].reduce(splitSessionReducer, typed);

    expect(plannedRanges(changed)).toBe("1-2 8-10");
    expect(plannedRanges(splitSessionReducer(changed, leaveOut(3)))).toBe(
      "1-2 3-7 8-10",
    );
  });

  it("keeps overlapping ranges as typed and does not show them as groups", () => {
    const typed = run(open(10), start(6), typeRanges("4-6, 1-5, 1-5"));

    expect(getSplitPreview(typed).groups).toBeUndefined();
    expect(plannedRanges(typed)).toBe("4-6 1-5 1-5");
    expect(requestedRanges(typed)).toBe("4-6 1-5 1-5");

    // A look at the pages does not cost the text.
    const back = (
      [
        { choice: "pages", type: "choose" },
        { choice: "custom-ranges", type: "choose" },
      ] as const
    ).reduce(splitSessionReducer, typed);

    expect(back.ranges).toBe("4-6, 1-5, 1-5");
  });

  it.each([
    ["overlap", "1-8, 5-13, 2, 4"],
    ["are out of page order", "11-13, 1-5"],
    ["are not finished", "1-5, 6-"],
  ])("can bring back typed ranges that %s", (_, ranges) => {
    const typed = run(
      open(13),
      typeInterval("5"),
      { choice: "custom-ranges", type: "choose" },
      typeRanges(ranges),
      { type: "stop-typing" },
    );
    const looked = splitSessionReducer(typed, {
      choice: "interval",
      type: "choose",
    });

    expect(looked.ranges).toBe("1-5, 6-10, 11-13");
    expect(looked.past).toHaveLength(typed.past.length + 1);

    // Going back to the ranges changes nothing more.
    const back = splitSessionReducer(looked, {
      choice: "custom-ranges",
      type: "choose",
    });

    expect(back.past).toHaveLength(looked.past.length);

    for (const session of [looked, back]) {
      const undone = splitSessionReducer(session, { type: "undo" });

      expect(undone.choice).toBe("custom-ranges");
      expect(undone.ranges).toBe(ranges);
      expect(getSplitPreview(undone)).toEqual(getSplitPreview(typed));

      const redone = splitSessionReducer(undone, { type: "redo" });

      expect(redone.ranges).toBe("1-5, 6-10, 11-13");
      expect(plannedRanges(redone)).toBe("1-5 6-10 11-13");
    }
  });

  it("can bring back typed ranges while the pages are chosen", () => {
    const session = run(
      open(13),
      typeInterval("5"),
      typeRanges("1-8, 5-13"),
      { choice: "pages", type: "choose" },
      { choice: "interval", type: "choose" },
      typeInterval("4"),
      start(3),
      { type: "undo" },
      { type: "undo" },
    );

    // Choosing the number of pages and typing it are one change, as always.
    expect(session.choice).toBe("pages");
    expect(session.ranges).toBe("1-8, 5-13");
    expect(plannedRanges(session)).toBe("1-5 6-10 11-13");
  });

  it("can bring back a typed range of all pages", () => {
    const typed = run(open(13), typeInterval("13"), typeRanges("1-13"));
    const looked = splitSessionReducer(typed, {
      choice: "interval",
      type: "choose",
    });

    expect(looked.ranges).toBe("");

    const undone = splitSessionReducer(looked, { type: "undo" });

    expect(undone.ranges).toBe("1-13");
    expect(plannedRanges(undone)).toBe("1-13");
  });

  it("has nothing to undo if other ranges mean the same", () => {
    const typed = run(
      open(10),
      typeInterval("5"),
      { choice: "custom-ranges", type: "choose" },
      typeRanges("1-5,6 - 10"),
    );

    for (const choice of ["interval", "pages", "custom-ranges"] as const) {
      const looked = splitSessionReducer(typed, { choice, type: "choose" });

      expect(looked.past).toBe(typed.past);
      expect(plannedRanges(looked)).toBe("1-5 6-10");
    }
  });

  it("keeps typed ranges if there are no pages, and so no undo", () => {
    const typed = run(
      open(13),
      { type: "lose-pages" },
      typeInterval("5"),
      typeRanges("1-8, 5-13, 2, 4"),
      { choice: "interval", type: "choose" },
      typeInterval("4"),
    );

    expect(typed.past).toEqual([]);
    expect(plannedRanges(typed)).toBe("1-4 5-8 9-12 13-13");
    expect(requestedRanges(typed)).toBe("1-4 5-8 9-12 13-13");

    const back = splitSessionReducer(typed, {
      choice: "custom-ranges",
      type: "choose",
    });

    expect(back.ranges).toBe("1-8, 5-13, 2, 4");
    expect(plannedRanges(back)).toBe("1-8 5-13 2-2 4-4");
  });

  it("asks for nothing while numbers are missing or wrong", () => {
    for (const action of [
      typeRanges(""),
      typeRanges("5-"),
      typeRanges("9-11"),
      typeInterval("0"),
      typeInterval(""),
    ]) {
      const preview = getSplitPreview(run(open(10), start(5), action));

      expect(preview.plan).toBeUndefined();
      expect(preview.problem).not.toBe("");
    }
  });

  it("undoes changes one by one, but typing at once", () => {
    let session = run(
      open(30),
      start(4),
      typeInterval("1"),
      typeInterval("10"),
      leaveOut(11),
    );

    session = splitSessionReducer(session, { type: "undo" });
    expect(session.choice).toBe("interval");
    expect(plannedRanges(session)).toBe("1-10 11-20 21-30");
    session = splitSessionReducer(session, { type: "undo" });
    expect(session.choice).toBe("pages");
    expect(plannedRanges(session)).toBe("1-3 4-30");
    session = splitSessionReducer(session, { type: "undo" });
    expect(session.past).toEqual([]);
    expect(session.groups).toHaveLength(1);
  });

  it("redoes a mix of changes in the same order", () => {
    const steps: readonly SplitAction[] = [
      start(4),
      start(11),
      leaveOut(4),
      typeInterval("10"),
      start(15),
      { choice: "custom-ranges", type: "choose" },
      { type: "stop-typing" },
      typeRanges("9-12, 1-10"),
    ];
    const shown: (string | undefined)[] = [];
    let session = run(open(30));

    for (const step of steps) {
      const { past } = session;

      session = splitSessionReducer(session, step);

      if (session.past !== past) {
        shown.push(plannedRanges(session));
      }
    }

    expect(shown).toEqual([
      "1-3 4-30",
      "1-3 4-10 11-30",
      "1-3 11-30",
      "1-10 11-20 21-30",
      "1-10 11-14 15-20 21-30",
      "9-12 1-10",
    ]);

    for (const expected of [...shown.slice(0, -1).reverse(), undefined]) {
      session = splitSessionReducer(session, { type: "undo" });
      expect(plannedRanges(session)).toBe(expected);
    }

    expect(splitSessionReducer(session, { type: "undo" })).toBe(session);

    for (const expected of shown) {
      session = splitSessionReducer(session, { type: "redo" });
      expect(plannedRanges(session)).toBe(expected);
      expect(requestedRanges(session)).toBe(expected);
    }

    expect(session.choice).toBe("custom-ranges");
    expect(session.ranges).toBe("9-12, 1-10");
    expect(splitSessionReducer(session, { type: "redo" })).toBe(session);
  });

  it("cannot redo once something else was changed", () => {
    const undone = run(open(10), start(4), start(8), { type: "undo" });

    expect(undone.future).toHaveLength(1);

    // Only looking at another way to split changes nothing.
    expect(
      splitSessionReducer(undone, { choice: "custom-ranges", type: "choose" })
        .future,
    ).toHaveLength(1);

    for (const action of [
      start(6),
      leaveOut(1),
      typeInterval("5"),
      typeRanges("1-2"),
      open(10),
      { type: "lose-pages" } as const,
      { type: "reset" } as const,
    ]) {
      expect(splitSessionReducer(undone, action).future).toEqual([]);
    }
  });

  it("takes typing as one change until the field is left", () => {
    const typed = run(
      open(30),
      { choice: "interval", type: "choose" },
      typeInterval(""),
      typeInterval("1"),
      typeInterval("10"),
    );

    expect(typed.past).toHaveLength(1);

    const again = [
      { type: "stop-typing" } as const,
      typeInterval("1"),
      typeInterval("15"),
    ].reduce(splitSessionReducer, typed);

    expect(again.past).toHaveLength(2);
    expect(plannedRanges(splitSessionReducer(again, { type: "undo" }))).toBe(
      "1-10 11-20 21-30",
    );
  });

  it("drops split points for another PDF, but keeps numbers", () => {
    const pages = run(open(10), start(4), open(20));

    expect(pages.groups).toEqual([{ end: 20, isLeftOut: false, start: 1 }]);
    expect(pages.ranges).toBe("");
    expect(pages.past).toEqual([]);

    const every5 = run(open(10), typeInterval("5"), open(20));

    expect(plannedRanges(every5)).toBe("1-5 6-10 11-15 16-20");

    const typed = run(open(10), typeRanges("2-3"), open(20));

    expect(plannedRanges(typed)).toBe("2-3");
    expect(typed.groups).toHaveLength(3);
  });

  it("falls back to numbers without losing what was chosen", () => {
    expect(run(open(10), { type: "lose-pages" })).toMatchObject({
      choice: "interval",
      groups: { length: 10 },
      hasPages: false,
    });

    const withStart = run(open(10), start(4), { type: "lose-pages" });

    expect(withStart.choice).toBe("custom-ranges");
    expect(plannedRanges(withStart)).toBe("1-3 4-10");

    // The next PDF gets the usual start, unless numbers were really chosen.
    expect(run(open(10), { type: "lose-pages" }, open(5)).choice).toBe("pages");
    expect(
      run(open(10), { type: "lose-pages" }, typeInterval("2"), open(5)).choice,
    ).toBe("interval");
  });

  it("starts over", () => {
    expect(run(open(10), start(4), typeInterval("2"), { type: "reset" })).toBe(
      newSplitSession,
    );
  });

  it("accepts choices made before there is a PDF", () => {
    const session = run(typeRanges("1-2"), open(5));

    expect(plannedRanges(session)).toBe("1-2");
  });
});
