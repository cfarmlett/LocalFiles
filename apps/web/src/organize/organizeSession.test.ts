import { describe, expect, it } from "vitest";

import { deletePages, restorePages, turnPages } from "./arrangement";
import {
  organizeSessionReducer,
  type OrganizeAction,
  type OrganizeSession,
} from "./organizeSession";

function run(
  session: OrganizeSession | undefined,
  ...actions: OrganizeAction[]
): OrganizeSession {
  const next = actions.reduce(organizeSessionReducer, session);

  if (next === undefined) {
    throw new Error("The session is closed.");
  }

  return next;
}

const opened = run(undefined, { pageCount: 3, type: "open" });
const withoutSecond = deletePages(opened.present, new Set([2]));

describe("organizeSessionReducer", () => {
  it("undoes and redoes edits, and drops redo steps after a new one", () => {
    const edited = run(opened, { arrangement: withoutSecond, type: "edit" });
    const undone = run(edited, { type: "undo" });

    expect(undone.present).toBe(opened.present);
    expect(run(undone, { type: "redo" }).present).toBe(withoutSecond);

    const changed = run(undone, {
      arrangement: turnPages(undone.present, new Set([1]), "left"),
      type: "edit",
    });

    expect(changed.future).toEqual([]);
    expect(run(changed, { type: "redo" })).toBe(changed);
  });

  it("ignores edits that change nothing", () => {
    const same = [...opened.present];

    expect(run(opened, { arrangement: same, type: "edit" })).toBe(opened);
  });

  it("does not keep a page selected once it is deleted", () => {
    const edited = run(
      opened,
      { selected: new Set([1, 2]), type: "select" },
      { arrangement: withoutSecond, type: "edit" },
    );

    expect(edited.selected).toEqual(new Set([1]));
  });

  it("restores one page without undoing later work, and can undo that", () => {
    const edited = run(
      opened,
      { arrangement: withoutSecond, type: "edit" },
      {
        arrangement: turnPages(withoutSecond, new Set([1]), "right"),
        type: "edit",
      },
    );
    const restored = run(edited, {
      arrangement: restorePages(edited.present, new Set([2])),
      type: "edit",
    });

    expect(restored.present).toEqual(
      turnPages(opened.present, new Set([1]), "right"),
    );
    expect(run(restored, { type: "undo" }).present).toBe(edited.present);
    expect(run(restored, { type: "undo" }, { type: "redo" }).present).toBe(
      restored.present,
    );
  });

  it("resets to the original document with nothing left to undo", () => {
    const reset = run(
      opened,
      { arrangement: withoutSecond, type: "edit" },
      { selected: new Set([1]), type: "select" },
      { type: "reset" },
    );

    expect(reset).toEqual(opened);
    expect(organizeSessionReducer(reset, { type: "close" })).toBeUndefined();
  });
});
