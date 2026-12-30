import {
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import type { PageRange } from "@localfiles/core";

import "../organize/organize.css";
import { PageGridFrame } from "../pageGrid/PageGridFrame";
import { clamp, smallTileSize } from "../pageGrid/pageGridLayout";
import {
  MagnifyButton,
  usePageMagnifier,
  type MagnifyPage,
} from "../pageGrid/PageMagnifier";
import { PagePicture } from "../pageGrid/PagePicture";
import type { ThumbnailStore } from "../pageGrid/thumbnailStore";
import { usePageGrid } from "../pageGrid/usePageGrid";
import { Icon } from "../icons";
import "./split.css";
import {
  findGroup,
  formatRange,
  isUnsplit,
  type SplitGroup,
  type SplitGroups,
} from "./splitGroups";

/** The page that Tab reaches, and whether it was asked for from elsewhere. */
export type ActivePage = Readonly<{
  pageNumber: number;
  /** Each new number moves the focus to the page. */
  focusRequest: number;
  isJump: boolean;
}>;

export type SplitGridProps = Readonly<{
  activePage: ActivePage;
  /** Undefined if the ranges can only be changed as text, or are wrong. */
  groups: SplitGroups | undefined;
  hint: ReactNode;
  pageCount: number;
  /** The files, in order. Undefined as long as none can be created. */
  ranges: readonly PageRange[] | undefined;
  sizeStep: number;
  thumbnails: ThumbnailStore | undefined;
  onActivate: (pageNumber: number, options?: { mustFocus: boolean }) => void;
  onSizeStepChange: (step: number) => void;
  onToggleLeftOut: (group: SplitGroup) => void;
  onToggleStart: (pageNumber: number) => void;
}>;

/** What becomes of one page. */
type PageUse = Readonly<{
  /** The same for pages that stay together. */
  key: string;
  /** Numbers of the files with this page. Usually one, none if it is left out. */
  files: readonly number[];
  group?: SplitGroup;
}>;

const headerHeight = 34;

/**
 * The pages of the PDF, in order, with a band above those that go into one file.
 */
export function SplitGrid({
  activePage,
  groups,
  hint,
  pageCount,
  ranges,
  sizeStep,
  thumbnails,
  onActivate,
  onSizeStepChange,
  onToggleLeftOut,
  onToggleStart,
}: SplitGridProps) {
  const gridRef = useRef<HTMLUListElement>(null);
  const pageNumbers = useMemo(
    () => Array.from({ length: pageCount }, (_, index) => index + 1),
    [pageCount],
  );
  const fileNumbers = useMemo(() => getFileNumbers(groups ?? []), [groups]);
  const activeIndex = activePage.pageNumber - 1;
  const { focusRequest, isJump } = activePage;
  const { getShownIndexes, isMeasured, layout } = usePageGrid({
    activeIndex,
    gridRef,
    headerHeight,
    pageNumbers,
    sizeStep,
    thumbnails,
  });
  const { columns, columnStep, rowStep, tileSize } = layout;
  const { magnifier, magnify } = usePageMagnifier(thumbnails);

  useLayoutEffect(() => {
    if (focusRequest > 0) {
      const control = gridRef.current?.querySelector<HTMLElement>(
        '.split-tile__page[tabindex="0"]',
      );

      control?.focus({ preventScroll: isJump });

      if (isJump) {
        control?.scrollIntoView({ block: "start" });
      }
    }
  }, [focusRequest, isJump]);

  function getUse(pageNumber: number): PageUse | undefined {
    if (pageNumber < 1 || pageNumber > pageCount) {
      return undefined;
    }

    if (groups !== undefined) {
      const index = findGroup(groups, pageNumber);
      const file = fileNumbers[index];

      return {
        files: file === undefined ? [] : [file],
        group: groups[index],
        key: `group ${index}`,
      };
    }

    const files = (ranges ?? []).flatMap(({ end, start }, index) =>
      start <= pageNumber && pageNumber <= end ? [index + 1] : [],
    );

    return { files, key: files.join() };
  }

  function onKeyDown(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowDown: columns,
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      End: pageCount,
      Home: -pageCount,
      PageDown: columns * 3,
      PageUp: -columns * 3,
    };
    const step = steps[event.key];

    if (
      step !== undefined &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      onActivate(clamp(activeIndex + step, 0, pageCount - 1) + 1, {
        mustFocus: true,
      });
    }
  }

  const isPlain =
    groups === undefined ? ranges === undefined : isUnsplit(groups);
  const canEdit = groups !== undefined;

  return (
    <PageGridFrame
      hint={hint}
      layout={layout}
      onSizeStepChange={onSizeStepChange}
    >
      <ul
        aria-label="Pages of this PDF"
        className="page-grid split-grid"
        onKeyDown={onKeyDown}
        ref={gridRef}
        style={{ height: layout.height }}
      >
        {!isMeasured
          ? null
          : getShownIndexes([activeIndex]).map((index) => {
              const pageNumber = index + 1;
              const use = getUse(pageNumber)!;
              const column = index % columns;

              return (
                <SplitTile
                  canEdit={canEdit}
                  isActive={index === activeIndex}
                  isEnd={use.key !== getUse(pageNumber + 1)?.key}
                  isPlain={isPlain}
                  isRowEnd={column === columns - 1}
                  isRowStart={column === 0}
                  isStart={use.key !== getUse(pageNumber - 1)?.key}
                  key={pageNumber}
                  onActivate={onActivate}
                  onMagnify={magnify}
                  onToggleLeftOut={onToggleLeftOut}
                  onToggleStart={onToggleStart}
                  pageCount={pageCount}
                  pageNumber={pageNumber}
                  size={tileSize}
                  step={columnStep}
                  thumbnails={thumbnails}
                  use={use}
                  x={column * columnStep}
                  y={Math.floor(index / columns) * rowStep}
                />
              );
            })}
      </ul>
      {magnifier}
    </PageGridFrame>
  );
}

type SplitTileProps = Readonly<{
  canEdit: boolean;
  isActive: boolean;
  isEnd: boolean;
  /** Nothing to say about files yet. */
  isPlain: boolean;
  isRowEnd: boolean;
  isRowStart: boolean;
  isStart: boolean;
  onActivate: SplitGridProps["onActivate"];
  onMagnify: MagnifyPage;
  onToggleLeftOut: SplitGridProps["onToggleLeftOut"];
  onToggleStart: SplitGridProps["onToggleStart"];
  pageCount: number;
  pageNumber: number;
  size: number;
  step: number;
  thumbnails: ThumbnailStore | undefined;
  use: PageUse;
  x: number;
  y: number;
}>;

function SplitTile({
  canEdit,
  isActive,
  isEnd,
  isPlain,
  isRowEnd,
  isRowStart,
  isStart,
  onActivate,
  onMagnify,
  onToggleLeftOut,
  onToggleStart,
  pageCount,
  pageNumber,
  size,
  step,
  thumbnails,
  use: { files, group },
  x,
  y,
}: SplitTileProps) {
  const tabIndex = isActive ? 0 : -1;
  const isLeftOut = !isPlain && files.length === 0;
  const isSmall = size < smallTileSize;
  const toggleLabel = isLeftOut ? "Include" : "Leave out";
  const canToggle = canEdit && pageNumber > 1;
  const isGroupStart = isStart && pageNumber > 1 && canEdit;
  const place = isPlain ? "" : `, ${describeFiles(files).toLowerCase()}`;

  return (
    <li
      aria-posinset={pageNumber}
      aria-setsize={pageCount}
      className={`page-tile split-tile${
        isGroupStart ? " split-tile--start" : ""
      }${isLeftOut ? " split-tile--left-out" : ""}${
        isSmall ? " page-tile--small" : ""
      }`}
      data-split-page={pageNumber}
      onFocus={() => {
        if (!isActive) {
          onActivate(pageNumber);
        }
      }}
      style={{ transform: `translate(${x}px, ${y}px)`, width: size }}
    >
      <div className="split-tile__header" style={{ height: headerHeight }}>
        {isPlain ? null : (
          <div
            className={`split-band${
              isLeftOut
                ? " split-band--left-out"
                : files[0] % 2 === 0
                  ? " split-band--even"
                  : ""
            }`}
            // Reaches the next page if that one is in the same file.
            style={{ width: isEnd || isRowEnd ? size : step }}
          >
            {isStart || isRowStart ? (
              <span className="split-band__label">{describeFiles(files)}</span>
            ) : null}
            {isStart && group !== undefined ? (
              <button
                aria-label={`${toggleLabel} ${describePages(group)}`}
                className="split-band__button"
                onClick={() => onToggleLeftOut(group)}
                tabIndex={tabIndex}
                title={isSmall ? toggleLabel : undefined}
                type="button"
              >
                {!isSmall ? (
                  toggleLabel
                ) : (
                  <Icon name={isLeftOut ? "plus" : "close"} />
                )}
              </button>
            ) : null}
          </div>
        )}
      </div>
      <button
        aria-disabled={!canToggle}
        aria-label={
          canToggle
            ? `Start a new file at page ${pageNumber}${place}`
            : `Page ${pageNumber}${place}`
        }
        aria-pressed={canToggle ? isGroupStart : undefined}
        className="page-tile__page split-tile__page"
        onClick={() => {
          onActivate(pageNumber);

          if (canToggle) {
            onToggleStart(pageNumber);
          }
        }}
        style={{ height: size }}
        tabIndex={tabIndex}
        type="button"
      >
        <PagePicture pageNumber={pageNumber} thumbnails={thumbnails} turn={0} />
        {canToggle && !isSmall ? (
          <span aria-hidden="true" className="split-tile__hint">
            {isGroupStart ? "Join to page before" : "Start a new file here"}
          </span>
        ) : null}
      </button>
      <MagnifyButton
        onMagnify={onMagnify}
        page={{ label: `Page ${pageNumber}`, pageNumber }}
        tabIndex={tabIndex}
      />
      <p aria-hidden="true" className="page-tile__caption">
        <strong>{pageNumber}</strong>
      </p>
    </li>
  );
}

/** The number of the file that each group becomes. */
export function getFileNumbers(
  groups: SplitGroups,
): readonly (number | undefined)[] {
  let file = 0;

  return groups.map(({ isLeftOut }) => (isLeftOut ? undefined : (file += 1)));
}

export function describePages(range: PageRange): string {
  return `${range.start === range.end ? "page" : "pages"} ${formatRange(range)}`;
}

function describeFiles(files: readonly number[]): string {
  return files.length === 0
    ? "Left out"
    : `${files.length === 1 ? "File" : "Files"} ${files.join(", ")}`;
}
