import type { MergeFileItem } from "../mergeWorkflow";

export type MergeOrder = readonly MergeFileItem[];

/** The PDFs in the order in which they are merged, and how it came about. */
export type MergeSession = Readonly<{
  files: MergeOrder;
  /** What was undone, the last of it first. */
  future: readonly MergeOrder[];
  past: readonly MergeOrder[];
}>;

export type MergeAction =
  | Readonly<{ type: "add"; files: MergeOrder }>
  | Readonly<{ type: "clear" }>
  | Readonly<{ type: "keep"; files: readonly File[] }>
  /** Moves a PDF to this place in the order, counted from zero. */
  | Readonly<{ type: "move"; id: string; index: number }>
  | Readonly<{ type: "redo" }>
  | Readonly<{ type: "undo" }>;

export const newMergeSession: MergeSession = {
  files: [],
  future: [],
  past: [],
};

const maximumUndoSteps = 100;

/**
 * Only changes of the order are steps to undo. Which PDFs there are belongs to all
 * tools, so adding or removing one changes every step and leaves the others.
 */
export function mergeSessionReducer(
  session: MergeSession,
  action: MergeAction,
): MergeSession {
  const { files, future, past } = session;

  switch (action.type) {
    case "add":
      return changeFiles(session, (order) => [...order, ...action.files]);
    case "keep":
      return changeFiles(session, (order) =>
        order.filter(({ file }) => action.files.includes(file)),
      );
    case "clear":
      return newMergeSession;
    case "move": {
      const next = moveFile(files, action.id, action.index);

      return isSameOrder(files, next)
        ? session
        : {
            files: next,
            future: [],
            past: [...past, files].slice(-maximumUndoSteps),
          };
    }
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

export function moveFile(
  files: MergeOrder,
  id: string,
  index: number,
): MergeOrder {
  const moved = files.find((file) => file.id === id);

  if (moved === undefined) {
    return files;
  }

  const others = files.filter((file) => file !== moved);
  const place = Math.min(Math.max(index, 0), others.length);

  return [...others.slice(0, place), moved, ...others.slice(place)];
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

function isSameOrder(left: MergeOrder, right: MergeOrder): boolean {
  return (
    left.length === right.length &&
    left.every((file, index) => file === right[index])
  );
}
