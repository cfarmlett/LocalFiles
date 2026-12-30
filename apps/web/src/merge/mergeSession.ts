import type { MergeFileItem } from "../mergeWorkflow";

export type ArrangedFile = MergeFileItem &
  Readonly<{
    /** Left out of the merged PDF, but kept in its place so that it can return. */
    isRemoved: boolean;
  }>;

/**
 * Every selected PDF, in the order chosen so far. As with the deleted pages of
 * Organize Pages, removed PDFs stay in the sequence, so restoring one never depends
 * on what was changed since.
 *
 * A "position" counts only the PDFs that are merged.
 */
export type MergeOrder = readonly ArrangedFile[];

/** The PDFs in the order in which they are merged, and how it came about. */
export type MergeSession = Readonly<{
  files: MergeOrder;
  /** What was undone, the last of it first. */
  future: readonly MergeOrder[];
  past: readonly MergeOrder[];
}>;

export type MergeAction =
  | Readonly<{ type: "add"; files: readonly MergeFileItem[] }>
  | Readonly<{ type: "clear" }>
  | Readonly<{ type: "edit"; files: MergeOrder }>
  | Readonly<{ type: "keep"; files: readonly File[] }>
  | Readonly<{ type: "redo" }>
  | Readonly<{ type: "undo" }>;

export const newMergeSession: MergeSession = {
  files: [],
  future: [],
  past: [],
};

const maximumUndoSteps = 100;

/**
 * Moving, removing, and restoring are steps to undo. Which PDFs are selected belongs
 * to all tools, so when that changes, every step changes and none is added.
 */
export function mergeSessionReducer(
  session: MergeSession,
  action: MergeAction,
): MergeSession {
  const { files, future, past } = session;

  switch (action.type) {
    case "add":
      return changeFiles(session, (order) => [
        ...order,
        ...action.files.map((file) => ({ ...file, isRemoved: false })),
      ]);
    case "keep":
      return changeFiles(session, (order) =>
        order.filter(({ file }) => action.files.includes(file)),
      );
    case "clear":
      return newMergeSession;
    case "edit":
      return isSameOrder(files, action.files)
        ? session
        : {
            files: action.files,
            future: [],
            past: [...past, files].slice(-maximumUndoSteps),
          };
    case "undo": {
      const previous = past.at(-1);

      return previous === undefined
        ? session
        : {
            files: previous,
            future: [files, ...future],
            past: past.slice(0, -1),
          };
    }
    case "redo": {
      const [next, ...rest] = future;

      return next === undefined
        ? session
        : { files: next, future: rest, past: [...past, files] };
    }
  }
}

/** The PDFs that are merged. */
export function getKeptFiles(files: MergeOrder): MergeOrder {
  return files.filter(({ isRemoved }) => !isRemoved);
}

export function setRemoved(
  files: MergeOrder,
  id: string,
  isRemoved: boolean,
): MergeOrder {
  return files.map((file) =>
    file.id === id && file.isRemoved !== isRemoved
      ? { ...file, isRemoved }
      : file,
  );
}

/**
 * Moves a PDF to the gap before the one that is now at this index. Removed PDFs
 * count, because they are on screen.
 */
export function moveToGap(
  files: MergeOrder,
  id: string,
  gap: number,
): MergeOrder {
  const isOther = (file: ArrangedFile) => file.id !== id;

  return [
    ...files.slice(0, gap).filter(isOther),
    ...files.filter((file) => !isOther(file)),
    ...files.slice(gap).filter(isOther),
  ];
}

/** The first position is the very front, and the last one the very end. */
export function moveToPosition(
  files: MergeOrder,
  id: string,
  position: number,
): MergeOrder {
  const kept = getKeptFiles(files);

  // Passing nothing but removed PDFs would look as if something had happened.
  if (kept[position - 1]?.id === id) {
    return files;
  }

  const next = kept.filter((file) => file.id !== id)[position - 1];

  return moveToGap(
    files,
    id,
    position === 1
      ? 0
      : next === undefined
        ? files.length
        : files.indexOf(next),
  );
}

/** Moves a PDF past the next one that is merged, and past removed ones between. */
export function shiftFile(
  files: MergeOrder,
  id: string,
  direction: "earlier" | "later",
): MergeOrder {
  const kept = getKeptFiles(files);
  const index = kept.findIndex((file) => file.id === id);
  const passed = kept[direction === "earlier" ? index - 1 : index + 1];

  return index === -1 || passed === undefined
    ? files
    : moveToGap(
        files,
        id,
        files.indexOf(passed) + (direction === "earlier" ? 0 : 1),
      );
}

function changeFiles(
  { files, future, past }: MergeSession,
  change: (order: MergeOrder) => MergeOrder,
): MergeSession {
  const steps = [...past, files, ...future].map(change);
  const present = past.length;
  // Without the PDF that it moved, a step would do nothing.
  const isStep = (index: number) =>
    index === present ||
    !isSameOrder(steps[index], steps[index < present ? index + 1 : index - 1]);

  return {
    files: steps[present],
    future: steps.filter((_, index) => index > present && isStep(index)),
    past: steps.filter((_, index) => index < present && isStep(index)),
  };
}

export function isSameOrder(left: MergeOrder, right: MergeOrder): boolean {
  return (
    left.length === right.length &&
    left.every(
      ({ id, isRemoved }, index) =>
        id === right[index].id && isRemoved === right[index].isRemoved,
    )
  );
}
