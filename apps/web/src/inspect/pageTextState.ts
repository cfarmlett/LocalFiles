import type { PdfPageFacts } from "@localfiles/pdf/inspect";
import type { PdfPageText } from "@localfiles/pdf/text";

/**
 * What is known about the text of a page. Each library alone is not enough: PDF.js
 * finds no text on an empty, a scanned, and a damaged page alike.
 */
export type PageTextState =
  | "reading"
  | "text"
  | "doubtful"
  | "incomplete"
  | "picture"
  | "none"
  | "unreadable";

export function getPageTextState(
  page: PdfPageFacts,
  text: PdfPageText | undefined,
): PageTextState {
  if (text === undefined) {
    return "reading";
  }

  if (text.status === "failed") {
    return "unreadable";
  }

  if (text.status === "text") {
    return text.isGarbled || text.hasRightToLeft || page.hasUnmappedFont
      ? "doubtful"
      : page.content === "unreadable"
        ? "incomplete"
        : "text";
  }

  return page.content === "unreadable"
    ? "unreadable"
    : page.hasPicture
      ? "picture"
      : "none";
}

/** Short, as shown with each page. */
export const pageTextLabels: Readonly<Record<PageTextState, string>> = {
  doubtful: "Text, maybe wrong",
  incomplete: "Maybe incomplete",
  none: "No text",
  picture: "Picture, no text",
  reading: "Reading...",
  text: "Text",
  unreadable: "Cannot be read",
};

/** What it means, for the page that the user looks at. */
export const pageTextNotes: Readonly<Record<PageTextState, string>> = {
  doubtful:
    "Some of this text may be wrong or missing. Compare it with the page.",
  // The picture comes from the same library, which leaves out the same parts.
  incomplete:
    "Part of this page is damaged and could not be read. Some of its text may be missing here and in the picture of the page.",
  none: "No text was found on this page.",
  picture:
    "No text was found on this page, but it has a picture. It may be a scan, whose words are only part of the picture.",
  reading: "Reading the text of this page...",
  text: "In the order of the document, which can differ from the order on the page.",
  unreadable:
    "This page is damaged, so its text could not be read. It may still contain text.",
};

export function countPageTextStates(
  states: readonly PageTextState[],
): ReadonlyMap<PageTextState, number> {
  const counts = new Map<PageTextState, number>();

  for (const state of states) {
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }

  return counts;
}
