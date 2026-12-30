import { describe, expect, it } from "vitest";

import type { MergeFileItem } from "../mergeWorkflow";
import {
  getKeptFiles,
  mergeSessionReducer,
  moveToGap,
  moveToPosition,
  newMergeSession,
  setRemoved,
  shiftFile,
  type MergeAction,
  type MergeOrder,
  type MergeSession,
} from "./mergeSession";

const items = [..."abcdef"].map<MergeFileItem>((id) => ({
  bytes: new Uint8Array(),
  file: new File([], "same name.pdf"),
  id,
  status: "ready",
}));

const pick = (ids: string) =>
  [...ids].map((id) => items.find((item) => item.id === id)!);
const add = (ids: string): MergeAction => ({ files: pick(ids), type: "add" });
const keep = (ids: string): MergeAction => ({
  files: pick(ids).map(({ file }) => file),
  type: "keep",
});
/** An edit of the order as it is by then. */
type Edit = (files: MergeOrder) => MergeOrder;

const drag =
  (id: string, gap: number): Edit =>
  (files) =>
    moveToGap(files, id, gap);
const place =
  (id: string, position: number): Edit =>
  (files) =>
    moveToPosition(files, id, position);
const shift =
  (id: string, direction: "earlier" | "later"): Edit =>
  (files) =>
    shiftFile(files, id, direction);
const remove =
  (id: string): Edit =>
  (files) =>
    setRemoved(files, id, true);
const restore =
  (id: string): Edit =>
  (files) =>
    setRemoved(files, id, false);
const undo: MergeAction = { type: "undo" };
const redo: MergeAction = { type: "redo" };

const apply = (session: MergeSession, ...actions: (Edit | MergeAction)[]) =>
  actions.reduce<MergeSession>(
    (current, action) =>
      mergeSessionReducer(
        current,
        typeof action === "function"
          ? { files: action(current.files), type: "edit" }
          : action,
      ),
    session,
  );
const run = (...actions: (Edit | MergeAction)[]) =>
  apply(newMergeSession, ...actions);
/** Removed PDFs are in capitals. */
const show = (files: MergeOrder) =>
  files
    .map(({ id, isRemoved }) => (isRemoved ? id.toUpperCase() : id))
    .join("");
const order = ({ files }: MergeSession) => show(files);

describe("mergeSessionReducer", () => {
  it("moves a PDF and keeps the others in order", () => {
    expect(order(run(add("abcd"), place("a", 3)))).toBe("bcad");
    expect(order(run(add("abcd"), place("d", 1)))).toBe("dabc");
    expect(order(run(add("abcd"), place("b", 4)))).toBe("acdb");
    expect(order(run(add("abcd"), drag("a", 3)))).toBe("bcad");
    expect(order(run(add("abcd"), drag("d", 1)))).toBe("adbc");
    expect(order(run(add("abcd"), shift("c", "earlier")))).toBe("acbd");
    expect(order(run(add("abcd"), shift("d", "later")))).toBe("abcd");
  });

  it("keeps a removed PDF in its place and out of the merged one", () => {
    const session = run(add("abcd"), remove("b"));

    expect(order(session)).toBe("aBcd");
    expect(show(getKeptFiles(session.files))).toBe("acd");
    expect(order(apply(session, restore("b")))).toBe("abcd");
  });

  it("moves PDFs past removed ones, which keep their place", () => {
    const session = run(add("abcde"), remove("b"), remove("c"));

    expect(order(session)).toBe("aBCde");
    expect(order(apply(session, shift("a", "later")))).toBe("BCdae");
    expect(order(apply(session, shift("d", "earlier")))).toBe("daBCe");
    expect(order(apply(session, place("e", 2)))).toBe("aBCed");
    expect(order(apply(session, place("e", 1)))).toBe("eaBCd");
    expect(order(apply(session, place("a", 3)))).toBe("BCdea");
    expect(order(apply(session, drag("e", 2)))).toBe("aBeCd");
    // It is at this position already, although not at the very front.
    expect(
      apply(run(add("abc"), remove("a")), place("b", 1)).past,
    ).toHaveLength(1);
    expect(order(apply(session, place("e", 1), restore("c")))).toBe("eaBcd");
  });

  it("undoes and redoes a mix of moves, removals, and restorations", () => {
    const steps = ["abcd", "abCd", "dabC", "dAbC", "dAbc", "bdAc", "bdac"];
    let current = run(
      add("abcd"),
      remove("c"),
      place("d", 1),
      remove("a"),
      restore("c"),
      shift("b", "earlier"),
      restore("a"),
    );

    for (const step of [...steps].reverse()) {
      expect(order(current)).toBe(step);
      current = apply(current, undo);
    }
    // Nothing is left to undo.
    expect(order(current)).toBe("abcd");
    for (const step of steps) {
      expect(order(current)).toBe(step);
      current = apply(current, redo);
    }
    expect(order(current)).toBe("bdac");
  });

  it("ends redo with another edit, but not with one that does nothing", () => {
    const undone = run(add("abc"), remove("a"), undo);

    expect(apply(undone, restore("a"))).toBe(undone);
    expect(apply(undone, place("a", 1))).toBe(undone);
    expect(apply(undone, remove("z"))).toBe(undone);
    expect(apply(undone, remove("b")).future).toEqual([]);
    expect(apply(undone, place("b", 1)).future).toEqual([]);
  });

  it("does not undo that a PDF was selected or is no longer", () => {
    const added = run(add("ab"), remove("b"), add("c"));

    // What was removed stays so, also in the steps before.
    expect(order(added)).toBe("aBc");
    expect(order(apply(added, undo))).toBe("abc");
    expect(order(apply(added, undo, redo))).toBe("aBc");

    const left = run(add("abc"), place("c", 1), remove("b"), keep("bc"));

    expect(order(left)).toBe("cB");
    expect(order(apply(left, undo))).toBe("cb");
    expect(order(apply(left, undo, undo))).toBe("bc");
  });

  it("drops steps that only concerned a PDF that is gone", () => {
    const { future, past } = run(
      add("abc"),
      place("a", 2),
      remove("a"),
      restore("a"),
      place("c", 1),
      undo,
      undo,
      keep("bc"),
    );

    expect(past).toHaveLength(0);
    expect(future.map(show)).toEqual(["cb"]);
  });

  it("starts over when cleared", () => {
    expect(run(add("abc"), remove("a"), { type: "clear" })).toEqual(
      newMergeSession,
    );
  });
});
