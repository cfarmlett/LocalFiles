import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { formatCount } from "../fileWorkspace";
import { PageGridFrame } from "../pageGrid/PageGridFrame";
import { clamp, smallTileSize } from "../pageGrid/pageGridLayout";
import { MagnifyButton, usePageMagnifier } from "../pageGrid/PageMagnifier";
import { PagePicture } from "../pageGrid/PagePicture";
import type { ThumbnailStore } from "../pageGrid/thumbnailStore";
import { usePageGrid } from "../pageGrid/usePageGrid";
import { describePageSize } from "./describeInspection";
import {
  countPageTextStates,
  getPageTextState,
  pageTextLabels,
  pageTextNotes,
  type PageTextState,
} from "./pageTextState";
import type { InspectedDocument } from "./useInspection";

/** A page that the user wants to see, and the button that asked for it. */
export type PageRequest = Readonly<{
  button: HTMLElement;
  pageNumber: number;
}>;

export type PageTextViewerProps = Readonly<{
  document: InspectedDocument;
  request?: PageRequest;
  thumbnails: ThumbnailStore | undefined;
}>;

const summaryOrder: readonly PageTextState[] = [
  "text",
  "doubtful",
  "incomplete",
  "picture",
  "none",
  "unreadable",
];

/** The pages, and beside them the text that was read from the one that is chosen. */
export function PageTextViewer({
  document: { inspection, pageTexts, text },
  request,
  thumbnails,
}: PageTextViewerProps) {
  const { pages } = inspection;
  const gridRef = useRef<HTMLUListElement>(null);
  const [sizeStep, setSizeStep] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  /** Each new number moves the focus to the chosen page. */
  const [focusRequest, setFocusRequest] = useState(0);
  const [search, setSearch] = useState("");
  const [handledRequest, setHandledRequest] = useState<PageRequest>();

  if (request !== handledRequest) {
    setHandledRequest(request);

    if (request !== undefined) {
      setActiveIndex(clamp(request.pageNumber, 1, pages.length) - 1);
      setFocusRequest(focusRequest + 1);
    }
  }

  const pageNumbers = useMemo(
    () => pages.map(({ pageNumber }) => pageNumber),
    [pages],
  );
  const states = useMemo(
    () =>
      pages.map((page, index) =>
        text === "failed" && pageTexts[index] === undefined
          ? "unreadable"
          : getPageTextState(page, pageTexts[index]),
      ),
    [pages, pageTexts, text],
  );
  const matches = useMemo(
    () => findPages(pageTexts, search),
    [pageTexts, search],
  );
  const { getShownIndexes, isMeasured, layout } = usePageGrid({
    activeIndex,
    gridRef,
    pageNumbers,
    sizeStep,
    thumbnails,
  });
  const { columns, columnStep, rowStep, tileSize } = layout;
  const { magnifier, magnify } = usePageMagnifier(thumbnails);
  const activePage = pages[activeIndex];
  const activeState = states[activeIndex];
  const activeText = pageTexts[activeIndex]?.text ?? "";

  useLayoutEffect(() => {
    if (focusRequest > 0) {
      gridRef.current
        ?.querySelector<HTMLElement>('.page-tile__page[tabindex="0"]')
        ?.focus();
    }
  }, [focusRequest]);

  function onKeyDown(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowDown: columns,
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      End: pages.length,
      Home: -pages.length,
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
      setActiveIndex(clamp(activeIndex + step, 0, pages.length - 1));
      setFocusRequest((request) => request + 1);
    }
  }

  function showMatch(direction: 1 | -1) {
    const others =
      direction === 1
        ? matches.filter((index) => index > activeIndex)
        : matches.filter((index) => index < activeIndex).reverse();
    const next = others[0] ?? matches.at(direction === 1 ? 0 : -1);

    if (next !== undefined) {
      setActiveIndex(next);
    }
  }

  return (
    <section aria-label="Text of the pages" className="page-text">
      <h3>Text of the pages</h3>
      <p aria-live="polite" className="page-text__summary">
        {describeStates(states, text)}
      </p>
      <form
        className="page-text__search"
        onSubmit={(event) => {
          event.preventDefault();
          showMatch(1);
        }}
        role="search"
      >
        <label htmlFor="page-text-search">Find in the text</label>
        <input
          autoComplete="off"
          id="page-text-search"
          onChange={(event) => setSearch(event.currentTarget.value)}
          type="search"
          value={search}
        />
        <button
          className="button-secondary"
          disabled={matches.length === 0}
          onClick={() => showMatch(-1)}
          type="button"
        >
          Previous
        </button>
        <button
          className="button-secondary"
          disabled={matches.length === 0}
          type="submit"
        >
          Next
        </button>
        <span aria-live="polite">
          {search.trim() === ""
            ? ""
            : `${matches.length === 0 ? "Not found" : `On ${formatCount(matches.length, "page")}`}${
                text === "reading" ? " so far" : ""
              }`}
        </span>
      </form>
      <div className="page-text__columns">
        <PageGridFrame
          hint="Choose a page to see its text."
          layout={layout}
          onSizeStepChange={setSizeStep}
        >
          <ul
            aria-label="Pages of this PDF"
            className="page-grid"
            onKeyDown={onKeyDown}
            ref={gridRef}
            style={{ height: layout.height }}
          >
            {!isMeasured
              ? null
              : getShownIndexes([activeIndex]).map((index) => {
                  const isActive = index === activeIndex;
                  const pageNumber = index + 1;
                  const label = pageTextLabels[states[index]];

                  return (
                    <li
                      aria-posinset={pageNumber}
                      aria-setsize={pages.length}
                      className={`page-tile text-tile${
                        tileSize < smallTileSize ? " page-tile--small" : ""
                      }`}
                      key={pageNumber}
                      style={{
                        transform: `translate(${(index % columns) * columnStep}px, ${
                          Math.floor(index / columns) * rowStep
                        }px)`,
                        width: tileSize,
                      }}
                    >
                      <button
                        aria-label={`Page ${pageNumber}, ${label.toLowerCase()}`}
                        aria-pressed={isActive}
                        className="page-tile__page"
                        onClick={() => setActiveIndex(index)}
                        style={{ height: tileSize }}
                        tabIndex={isActive ? 0 : -1}
                        type="button"
                      >
                        <PagePicture
                          pageNumber={pageNumber}
                          thumbnails={thumbnails}
                          turn={0}
                        />
                      </button>
                      <MagnifyButton
                        onMagnify={magnify}
                        page={{ label: `Page ${pageNumber}`, pageNumber }}
                        tabIndex={isActive ? 0 : -1}
                      />
                      <p
                        aria-hidden="true"
                        className={`page-tile__caption text-tile__caption text-tile__caption--${states[index]}`}
                        title={label}
                      >
                        <strong>{pageNumber}</strong> <span>{label}</span>
                      </p>
                    </li>
                  );
                })}
          </ul>
          {magnifier}
        </PageGridFrame>
        <section
          aria-label={`Text of page ${activePage.pageNumber}`}
          className="page-text__panel"
        >
          <h4>
            Page {activePage.pageNumber}
            <span>{describePageSize(activePage)}</span>
          </h4>
          <p className="page-text__note">{pageTextNotes[activeState]}</p>
          {request?.pageNumber !== activePage.pageNumber ? null : (
            <button
              className="text-button page-text__back"
              onClick={() => request.button.focus()}
              type="button"
            >
              Back to the list
            </button>
          )}
          {activeText === "" ? null : (
            <pre className="page-text__content" dir="auto" tabIndex={0}>
              {activeText}
            </pre>
          )}
        </section>
      </div>
    </section>
  );
}

function describeStates(
  states: readonly PageTextState[],
  text: InspectedDocument["text"],
): string {
  if (text === "reading") {
    const done = states.filter((state) => state !== "reading").length;

    return `Reading page ${Math.min(done + 1, states.length)} of ${states.length} on this device...`;
  }

  const counts = countPageTextStates(states);

  return `${formatCount(states.length, "page")}. ${summaryOrder
    .filter((state) => counts.has(state))
    .map((state) => `${pageTextLabels[state]}: ${counts.get(state)}`)
    .join(". ")}.`;
}

/** The places of the pages with the words, wherever their lines end. */
function findPages(
  pageTexts: InspectedDocument["pageTexts"],
  search: string,
): readonly number[] {
  const words = normalize(search);

  return words === ""
    ? []
    : pageTexts.flatMap(({ text }, index) =>
        normalize(text).includes(words) ? [index] : [],
      );
}

function normalize(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}
