import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";

import type { PageRange } from "@localfiles/core";

import { HistoryButtons } from "../BarButton";
import { formatCount } from "../fileWorkspace";
import type { SplitPlan } from "../splitWorkflow";
import { describePages, getFileNumbers } from "./SplitGrid";
import {
  formatRange,
  isUnsplit,
  type SplitGroup,
  type SplitGroups,
} from "./splitGroups";

export type SplitBarProps = Readonly<{
  review: ReactNode;
  createButton: Ref<HTMLButtonElement>;
  canRedo: boolean;
  canReset: boolean;
  canSplit: boolean;
  canUndo: boolean;
  /** Undefined if the ranges can only be changed as text. */
  groups: SplitGroups | undefined;
  isSplitting: boolean;
  /** Whether pages are shown to go to. */
  hasPages: boolean;
  onGoTo: (pageNumber: number) => void;
  onRedo: () => void;
  onReset: () => void;
  onSplit: () => void;
  onToggleLeftOut: (group: SplitGroup) => void;
  onUndo: () => void;
  pageCount: number;
  plan: SplitPlan | undefined;
  /** What keeps the files from being created, once the user has asked for them. */
  problem: string | undefined;
  /** What to do next, as long as there is nothing to create. */
  hint: ReactNode;
  /** The files that were created. They take the place of the planned ones. */
  results: ReactNode;
}>;

const longDocument = 30;

/** What will be created and the actions, in one place that stays in view. */
export function SplitBar({
  review,
  createButton,
  canRedo,
  canReset,
  canSplit,
  canUndo,
  groups,
  hasPages,
  hint,
  isSplitting,
  onGoTo,
  onRedo,
  onReset,
  onSplit,
  onToggleLeftOut,
  onUndo,
  pageCount,
  plan,
  problem,
  results,
}: SplitBarProps) {
  const [isListOpen, setIsListOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const hasResults = results !== undefined;
  const hasList =
    plan !== undefined || (groups !== undefined && !isUnsplit(groups));

  // As in Organize Pages, the new files are in view even if hardly any page is.
  useEffect(() => {
    if (hasResults) {
      barRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [hasResults]);

  return (
    <div className="organize-bar split-bar" ref={barRef}>
      {results !== undefined ? (
        <div className="split-bar__panel">{results}</div>
      ) : isListOpen && hasList ? (
        <div className="split-bar__panel" id="split-files">
          <PlannedFiles
            groups={groups}
            hasPages={hasPages}
            onGoTo={onGoTo}
            onToggleLeftOut={onToggleLeftOut}
            plan={plan}
          />
        </div>
      ) : null}
      <div className="organize-bar__pages">
        {problem !== undefined ? (
          <p
            className="organize-bar__message organize-bar__message--problem"
            role="alert"
          >
            {problem} {review}
          </p>
        ) : (
          <p className="organize-bar__message split-bar__summary">
            {plan === undefined ? hint : describePlan(plan, groups)}
          </p>
        )}
        {hasList && results === undefined ? (
          <button
            aria-controls="split-files"
            aria-expanded={isListOpen}
            className="organize-bar__link"
            onClick={() => setIsListOpen(!isListOpen)}
            type="button"
          >
            {isListOpen ? "Hide files" : "Show files"}
          </button>
        ) : null}
        {hasPages && pageCount > longDocument ? (
          <GoToPage onGoTo={onGoTo} pageCount={pageCount} />
        ) : null}
      </div>
      <div className="organize-bar__session">
        {hasPages ? (
          <HistoryButtons
            canRedo={canRedo}
            canUndo={canUndo}
            onRedo={onRedo}
            onUndo={onUndo}
          />
        ) : null}
        <button
          className="button-secondary"
          disabled={!canReset}
          onClick={onReset}
          type="button"
        >
          Reset tool
        </button>
        <button
          className="split-bar__primary"
          ref={createButton}
          disabled={!canSplit}
          onClick={onSplit}
          type="button"
        >
          {isSplitting ? "Splitting..." : "Split PDF"}
        </button>
      </div>
    </div>
  );
}

type PlannedFilesProps = Readonly<{
  groups: SplitGroups | undefined;
  hasPages: boolean;
  onGoTo: (pageNumber: number) => void;
  onToggleLeftOut: (group: SplitGroup) => void;
  plan: SplitPlan | undefined;
}>;

type Row = Readonly<{
  file: number | undefined;
  group?: SplitGroup;
  range: PageRange;
}>;

/** Every file that will be created, and the pages that go into none. */
function PlannedFiles({
  groups,
  hasPages,
  onGoTo,
  onToggleLeftOut,
  plan,
}: PlannedFilesProps) {
  const fileNumbers = getFileNumbers(groups ?? []);
  const rows: readonly Row[] =
    groups?.map((group, index) => ({
      file: fileNumbers[index],
      group,
      range: group,
    })) ??
    plan?.ranges.map((range, index) => ({ file: index + 1, range })) ??
    [];

  return (
    <ol aria-label="Files to create" className="split-files">
      {rows.map(({ file, group, range }, index) => {
        const pages = describePages(range);

        return (
          <li
            className={`split-files__item${
              file === undefined ? " split-files__item--left-out" : ""
            }`}
            key={group?.start ?? `range ${index}`}
          >
            <strong>{file === undefined ? "Left out" : `File ${file}`}</strong>
            <span className="split-files__pages">
              {hasPages ? (
                <button
                  aria-label={`Go to ${pages}`}
                  className="organize-bar__link"
                  onClick={() => onGoTo(range.start)}
                  type="button"
                >
                  {pages}
                </button>
              ) : (
                pages
              )}{" "}
              ({formatCount(range.end - range.start + 1, "page")})
            </span>
            <span className="split-files__name">
              {file === undefined ? "" : plan?.filenames[file - 1]}
            </span>
            {group === undefined || !hasPages ? null : (
              <button
                aria-label={`${file === undefined ? "Include" : "Leave out"} ${pages}`}
                className="button-secondary"
                onClick={() => onToggleLeftOut(group)}
                type="button"
              >
                {file === undefined ? "Include" : "Leave out"}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function GoToPage({
  onGoTo,
  pageCount,
}: Readonly<{ onGoTo: (pageNumber: number) => void; pageCount: number }>) {
  const [text, setText] = useState("");

  return (
    <form
      className="split-bar__go"
      onSubmit={(event) => {
        event.preventDefault();

        const pageNumber = Math.round(Number(text));

        if (pageNumber >= 1) {
          onGoTo(Math.min(pageNumber, pageCount));
        }
      }}
    >
      <label htmlFor="split-go-to">Go to page</label>
      <input
        autoComplete="off"
        id="split-go-to"
        inputMode="numeric"
        onChange={(event) => setText(event.currentTarget.value)}
        value={text}
      />
      <button className="button-secondary" type="submit">
        Go
      </button>
    </form>
  );
}

/** "3 files: pages 1–4, 5–9 and 10–12. 2 pages left out." */
function describePlan(
  { ranges }: SplitPlan,
  groups: SplitGroups | undefined,
): string {
  const named = ranges.length > 4 ? 3 : 4;
  const leftOut = (groups ?? [])
    .filter(({ isLeftOut }) => isLeftOut)
    .reduce((sum, { end, start }) => sum + end - start + 1, 0);
  const list = new Intl.ListFormat("en").format([
    ...ranges.slice(0, named).map((range) => formatRange(range)),
    ...(ranges.length > named ? [`${ranges.length - named} more`] : []),
  ]);

  return `${formatCount(ranges.length, "file")}: ${
    ranges.length === 1 && ranges[0].start === ranges[0].end ? "page" : "pages"
  } ${list}.${
    leftOut === 0 ? "" : ` ${formatCount(leftOut, "page")} left out.`
  }`;
}
