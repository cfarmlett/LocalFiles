import { describe, expect, it } from "vitest";

import type { MergeFileItem } from "../mergeWorkflow";
import {
  mergeSessionReducer,
  newMergeSession,
  type MergeAction,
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
const move = (id: string, index: number): MergeAction => ({
  id,
  index,
  type: "move",
});
const undo: MergeAction = { type: "undo" };
const redo: MergeAction = { type: "redo" };

const run = (...actions: MergeAction[]): MergeSession =>
  actions.reduce(mergeSessionReducer, newMergeSession);
const order = ({ files }: MergeSession) => files.map(({ id }) => id).join("");

describe("mergeSessionReducer", () => {
  it("moves a PDF to a place and keeps the others in order", () => {
    expect(order(run(add("abcd"), move("a", 2)))).toBe("bcad");
    expect(order(run(add("abcd"), move("d", 0)))).toBe("dabc");
    expect(order(run(add("abcd"), move("b", 99)))).toBe("acdb");
  });

  it("undoes and redoes moves in order", () => {
    const session = run(add("abcd"), move("a", 1), move("d", 0), move("b", 3));
    const shown = [order(session)];
    let current = session;

    for (const action of [undo, undo, undo, undo, redo, redo, redo, redo]) {
      current = mergeSessionReducer(current, action);
      shown.push(order(current));
    }

    expect(shown).toEqual([
      "dacb",
      "dbac",
      "bacd",
      "abcd",
      "abcd",
      "bacd",
      "dbac",
      "dacb",
      "dacb",
    ]);
  });

  it("ends redo with another move, but not with one that does nothing", () => {
    const undone = run(add("abc"), move("a", 2), undo);

    expect(mergeSessionReducer(undone, move("a", 0))).toBe(undone);
    expect(mergeSessionReducer(undone, move("z", 0))).toBe(undone);
    expect(mergeSessionReducer(undone, move("b", 0)).future).toEqual([]);
  });

  it("does not undo that a PDF was added or removed", () => {
    const added = run(add("ab"), move("b", 0), add("c"));

    expect(order(added)).toBe("bac");
    expect(order(mergeSessionReducer(added, undo))).toBe("abc");

    const removed = run(add("abc"), move("c", 0), move("b", 0), keep("bc"));

    expect(order(removed)).toBe("bc");
    expect(order(mergeSessionReducer(removed, undo))).toBe("cb");
    expect(order([undo, undo].reduce(mergeSessionReducer, removed))).toBe("bc");
  });

  it("drops steps that only concerned a removed PDF", () => {
    const { future, past } = run(
      add("abc"),
      move("a", 1),
      move("a", 2),
      move("c", 0),
      undo,
      undo,
      keep("bc"),
    );

    expect(past).toHaveLength(0);
    expect(future.map((files) => order({ files, future, past }))).toEqual([
      "cb",
    ]);
  });

  it("starts over when cleared", () => {
    expect(run(add("abc"), move("a", 2), { type: "clear" })).toEqual(
      newMergeSession,
    );
  });
});
