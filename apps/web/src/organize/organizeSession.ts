import {
  createArrangement,
  getKeptPages,
  isSameArrangement,
  type Arrangement,
  type PageSet,
} from "./arrangement";

/** One editing session on one PDF. Nothing in it refers to the file itself. */
export type OrganizeSession = Readonly<{
  original: Arrangement;
  past: readonly Arrangement[];
  present: Arrangement;
  future: readonly Arrangement[];
  /** Page numbers in the original PDF, so they stay valid when pages move. */
  selected: PageSet;
}>;

export type OrganizeAction =
  | Readonly<{ type: "open"; pageCount: number }>
  | Readonly<{ type: "edit"; arrangement: Arrangement }>
  | Readonly<{ type: "undo" }>
  | Readonly<{ type: "redo" }>
  | Readonly<{ type: "reset" }>
  | Readonly<{ type: "select"; selected: PageSet }>
  | Readonly<{ type: "close" }>;

const maximumUndoSteps = 100;
const noPages: PageSet = new Set();

export function organizeSessionReducer(
  session: OrganizeSession | undefined,
  action: OrganizeAction,
): OrganizeSession | undefined {
  if (action.type === "open") {
    return startSession(createArrangement(action.pageCount));
  }

  if (session === undefined || action.type === "close") {
    return undefined;
  }

  const { future, original, past, present, selected } = session;

  switch (action.type) {
    case "edit":
      return isSameArrangement(present, action.arrangement)
        ? session
        : {
            ...session,
            future: [],
            past: [...past, present].slice(-maximumUndoSteps),
            present: action.arrangement,
            selected: keepSelectable(selected, action.arrangement),
          };
    case "undo":
      return past.length === 0
        ? session
        : {
            ...session,
            future: [present, ...future],
            past: past.slice(0, -1),
            present: past[past.length - 1],
            selected: keepSelectable(selected, past[past.length - 1]),
          };
    case "redo":
      return future.length === 0
        ? session
        : {
            ...session,
            future: future.slice(1),
            past: [...past, present],
            present: future[0],
            selected: keepSelectable(selected, future[0]),
          };
    case "reset":
      return startSession(original);
    case "select":
      return { ...session, selected: action.selected };
  }
}

function startSession(original: Arrangement): OrganizeSession {
  return {
    future: [],
    original,
    past: [],
    present: original,
    selected: noPages,
  };
}

/** Only pages of the new PDF can be selected, so a deleted one is dropped. */
function keepSelectable(selected: PageSet, arrangement: Arrangement): PageSet {
  return new Set(
    getKeptPages(arrangement)
      .map(({ pageNumber }) => pageNumber)
      .filter((pageNumber) => selected.has(pageNumber)),
  );
}
