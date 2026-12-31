import {
  createSplitPlan,
  type SplitMode,
  type SplitPlan,
} from "../splitWorkflow";
import {
  createGroups,
  formatRanges,
  getIncludedRanges,
  groupsFromRanges,
  isSameGroups,
  isUnsplit,
  toggleLeftOut,
  toggleStart,
  type SplitGroups,
} from "./splitGroups";

/** How the user says where to split. */
export type SplitChoice = "pages" | SplitMode;

type SplitDefinition = Readonly<{
  choice: SplitChoice;
  /** As typed, so it can be something that is not a number. */
  interval: string;
  /** As typed. Rewritten whenever the groups change in another way. */
  ranges: string;
  /**
   * What the pages show. It follows every choice, so changing over to another one
   * starts from what is on screen. Only ranges that overlap or are out of page
   * order have no groups; then these are the last ones there were.
   */
  groups: SplitGroups;
}>;

type TypedField = "interval" | "ranges";

export type SplitSession = SplitDefinition &
  Readonly<{
    pageCount: number;
    /** Whether pages can be shown. Without them, ranges and intervals still work. */
    hasPages: boolean;
    /** The choice was made for the user, because pages cannot be shown. */
    isFallback: boolean;
    past: readonly SplitDefinition[];
    /** What was undone, the last of it first. */
    future: readonly SplitDefinition[];
    /** The field that is being typed in. All of the typing is one change. */
    typingIn: TypedField | undefined;
  }>;

export type SplitAction =
  | Readonly<{ type: "open"; pageCount: number }>
  | Readonly<{ type: "lose-pages" }>
  | Readonly<{ type: "choose"; choice: SplitChoice }>
  | Readonly<{ type: "set-interval"; interval: string }>
  | Readonly<{ type: "set-ranges"; ranges: string }>
  | Readonly<{ type: "toggle-start"; pageNumber: number }>
  | Readonly<{ type: "toggle-left-out"; start: number }>
  | Readonly<{ type: "stop-typing" }>
  | Readonly<{ type: "undo" }>
  | Readonly<{ type: "redo" }>
  | Readonly<{ type: "reset" }>;

/** What would be created now. */
export type SplitPreview = Readonly<{
  /** Undefined if the ranges can only be changed as text. */
  groups: SplitGroups | undefined;
  /** Undefined if something has to be corrected or chosen first. */
  plan: SplitPlan | undefined;
  problem: string | undefined;
}>;

const maximumUndoSteps = 100;

export const newSplitSession: SplitSession = {
  choice: "pages",
  future: [],
  groups: [],
  hasPages: true,
  interval: "1",
  isFallback: false,
  pageCount: 0,
  past: [],
  ranges: "",
  typingIn: undefined,
};

export function splitSessionReducer(
  session: SplitSession,
  action: SplitAction,
): SplitSession {
  switch (action.type) {
    case "open": {
      const opened: SplitSession = {
        ...session,
        // A choice of numbers stays for the next PDF, as it always did. Split
        // points on the pages of another PDF mean nothing here.
        ...(session.choice === "pages" || session.isFallback
          ? newSplitSession
          : {}),
        future: [],
        groups: createGroups(action.pageCount),
        hasPages: true,
        pageCount: action.pageCount,
        past: [],
        typingIn: undefined,
      };

      return { ...opened, ...applyTypedNumbers(opened) };
    }
    case "lose-pages":
      if (session.choice !== "pages") {
        return { ...session, future: [], hasPages: false, past: [] };
      }

      return {
        ...session,
        ...applyTypedNumbers({
          ...session,
          choice: isUnsplit(session.groups) ? "interval" : "custom-ranges",
        }),
        future: [],
        hasPages: false,
        isFallback: true,
        past: [],
      };
    case "choose":
      return change(
        session,
        applyTypedNumbers({ ...session, choice: action.choice }),
        // Going to the number of pages splits the PDF already, and typing the
        // number that is wanted then completes the same change.
        action.choice === "interval" ? "interval" : undefined,
      );
    case "set-interval":
      return change(
        session,
        applyTypedNumbers({
          ...session,
          choice: "interval",
          interval: action.interval,
        }),
        "interval",
      );
    case "set-ranges":
      return change(
        session,
        applyTypedNumbers({
          ...session,
          choice: "custom-ranges",
          ranges: action.ranges,
        }),
        "ranges",
      );
    case "toggle-start":
      return change(
        session,
        withGroups(session, toggleStart(session.groups, action.pageNumber)),
      );
    case "toggle-left-out":
      return change(
        session,
        withGroups(session, toggleLeftOut(session.groups, action.start)),
      );
    case "stop-typing":
      return session.typingIn === undefined
        ? session
        : { ...session, typingIn: undefined };
    case "undo": {
      const previous = session.past.at(-1);

      return previous === undefined
        ? session
        : {
            ...session,
            ...previous,
            future: [getDefinition(session), ...session.future],
            past: session.past.slice(0, -1),
            typingIn: undefined,
          };
    }
    case "redo": {
      const [next, ...future] = session.future;

      return next === undefined
        ? session
        : {
            ...session,
            ...next,
            future,
            past: [...session.past, getDefinition(session)],
            typingIn: undefined,
          };
    }
    case "reset":
      return newSplitSession;
  }
}

/**
 * Can be undone if the pages look different or typed ranges are replaced, and then
 * takes the place of what was undone before. Only looking at another way to split
 * changes nothing.
 */
function change(
  session: SplitSession,
  definition: SplitDefinition,
  typingIn?: TypedField,
): SplitSession {
  const isLosingRanges = losesTypedRanges(session, definition);
  // Without pages there is no undo, so the ranges have to stay as they were typed.
  const next =
    isLosingRanges && !session.hasPages
      ? { ...definition, ranges: session.ranges }
      : definition;
  const isTypingOn = typingIn !== undefined && typingIn === session.typingIn;
  const isVisible =
    isLosingRanges ||
    !isSameGroups(session.groups, next.groups) ||
    (next.choice === "custom-ranges" && next.ranges !== session.ranges);

  if (!isVisible) {
    return { ...session, ...getDefinition(next), isFallback: false };
  }

  return {
    ...session,
    ...getDefinition(next),
    future: [],
    isFallback: false,
    past:
      isTypingOn || !session.hasPages
        ? session.past
        : [...session.past, getDefinition(session)].slice(-maximumUndoSteps),
    typingIn,
  };
}

/**
 * Whether another way to split replaces ranges that were typed and that the new ones
 * do not stand for, because they overlap, are out of page order, or are not finished.
 */
function losesTypedRanges(
  session: SplitSession,
  next: SplitDefinition,
): boolean {
  if (
    next.choice === "custom-ranges" ||
    next.ranges === session.ranges ||
    session.ranges.trim() === ""
  ) {
    return false;
  }

  const { plan } = getPlan({ ...session, choice: "custom-ranges" });
  const groups = plan && groupsFromRanges(plan.ranges, session.pageCount);

  return (
    // One file with every page looks like no split at all, but it is a choice.
    next.ranges === "" ||
    groups === undefined ||
    !isSameGroups(groups, next.groups)
  );
}

function getDefinition({
  choice,
  groups,
  interval,
  ranges,
}: SplitDefinition): SplitDefinition {
  return { choice, groups, interval, ranges };
}

/** A change on the pages is a choice on the pages, whatever was chosen before. */
function withGroups(
  definition: SplitDefinition,
  groups: SplitGroups,
): SplitDefinition {
  return {
    ...definition,
    choice: "pages",
    groups,
    ranges: isUnsplit(groups) ? "" : formatRanges(getIncludedRanges(groups)),
  };
}

/** Brings the groups in line with the numbers that apply, if they can be. */
function applyTypedNumbers<
  Definition extends SplitDefinition & { pageCount: number },
>(definition: Definition): SplitDefinition {
  const { choice, pageCount, ranges } = definition;

  if (choice === "pages" || pageCount === 0) {
    return definition;
  }

  if (choice === "custom-ranges" && ranges.trim() === "") {
    return { ...definition, groups: createGroups(pageCount) };
  }

  const { plan } = getPlan(definition);

  if (choice === "interval") {
    const { groups, ranges: text } = withGroups(
      definition,
      (plan && groupsFromRanges(plan.ranges, pageCount)) ??
        createGroups(pageCount),
    );

    return { ...definition, groups, ranges: text };
  }

  return {
    ...definition,
    groups:
      (plan && groupsFromRanges(plan.ranges, pageCount)) ?? definition.groups,
  };
}

export const nothingChosen =
  "Choose where a new file starts, or split by page numbers.";
export const everythingLeftOut =
  "Every page is left out. Include at least one group of pages.";

function getPlan({
  choice,
  groups,
  interval,
  pageCount,
  ranges,
}: SplitDefinition & Readonly<{ pageCount: number }>): Readonly<{
  plan?: SplitPlan;
  problem?: string;
}> {
  if (choice === "pages" && isUnsplit(groups)) {
    return { problem: nothingChosen };
  }

  if (choice === "pages" && groups.every(({ isLeftOut }) => isLeftOut)) {
    return { problem: everythingLeftOut };
  }

  try {
    return {
      plan:
        choice === "interval"
          ? createSplitPlan("interval", pageCount, {
              interval: Number(interval),
            })
          : createSplitPlan("custom-ranges", pageCount, {
              customRanges:
                choice === "pages"
                  ? formatRanges(getIncludedRanges(groups))
                  : ranges,
            }),
    };
  } catch (error) {
    return {
      problem: error instanceof Error ? error.message : String(error),
    };
  }
}

export function getSplitPreview(session: SplitSession): SplitPreview {
  const { choice, groups, pageCount, ranges } = session;
  const { plan, problem } = getPlan(session);
  const canShowGroups =
    choice !== "custom-ranges" ||
    ranges.trim() === "" ||
    (plan !== undefined &&
      groupsFromRanges(plan.ranges, pageCount) !== undefined);

  return { groups: canShowGroups ? groups : undefined, plan, problem };
}

/** What the Split PDF workflow needs to create the files that are shown. */
export function getSplitRequest(session: SplitSession): Readonly<{
  mode: SplitMode;
  options: Readonly<{ interval: number; customRanges: string }>;
}> {
  return {
    mode: session.choice === "interval" ? "interval" : "custom-ranges",
    options: {
      customRanges:
        session.choice === "pages"
          ? formatRanges(getIncludedRanges(session.groups))
          : session.ranges,
      interval: Number(session.interval),
    },
  };
}
