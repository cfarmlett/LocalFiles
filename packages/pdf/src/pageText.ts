import type {
  PDFDocumentProxy,
  TextItem,
} from "pdfjs-dist/types/src/display/api";

export type PdfPageText = Readonly<{
  pageNumber: number;
  /**
   * - `none`: no text was found. The page can be empty, a picture such as a scan, or
   *   damaged, which PDF.js does not tell apart.
   * - `failed`: the page itself could not be opened.
   */
  status: "text" | "none" | "failed";
  /** In the order of the document, which is not always that of reading. */
  text: string;
  /** Much of the text has no meaning outside of its font, so it is not usable. */
  isGarbled: boolean;
}>;

export type ReadPageTextOptions = Readonly<{
  /** Called for each page, in order, as soon as its text is there. */
  onPage?: (page: PdfPageText) => void;
  signal: AbortSignal;
}>;

/** A line further away than this many times its height begins a new paragraph. */
const paragraphDistance = 1.75;
const garbledShare = 0.1;

/** Reads page after page, so that only one is in memory besides its text. */
export async function readPageTexts(
  pdf: PDFDocumentProxy,
  { onPage, signal }: ReadPageTextOptions,
): Promise<readonly PdfPageText[]> {
  const pages: PdfPageText[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    signal.throwIfAborted();

    const page = await readPageText(pdf, pageNumber);

    signal.throwIfAborted();
    pages.push(page);
    onPage?.(page);
  }

  return pages;
}

async function readPageText(
  pdf: PDFDocumentProxy,
  pageNumber: number,
): Promise<PdfPageText> {
  try {
    const page = await pdf.getPage(pageNumber);
    const { items } = await page.getTextContent();

    page.cleanup();

    const text = joinTextItems(
      items.filter((item): item is TextItem => "str" in item),
    );

    return {
      isGarbled: isGarbled(text),
      pageNumber,
      status: text === "" ? "none" : "text",
      text,
    };
  } catch {
    // One damaged page is no reason to give up on the others.
    return { isGarbled: false, pageNumber, status: "failed", text: "" };
  }
}

export type TextPart = Pick<
  TextItem,
  "hasEOL" | "height" | "str" | "transform"
>;

/**
 * PDF.js finds the spaces and the ends of lines. This adds an empty line between
 * paragraphs and columns, going by the distance of the lines.
 */
export function joinTextItems(items: readonly TextPart[]): string {
  let text = "";
  let lineStart: TextPart | undefined;
  let isNewLine = false;

  for (const item of items) {
    if (item.str.trim() !== "") {
      if (isNewLine && lineStart !== undefined) {
        text += isParagraphBreak(lineStart, item) ? "\n\n" : "\n";
      }

      if (isNewLine || lineStart === undefined) {
        lineStart = item;
        isNewLine = false;
      }
    }

    text += isNewLine ? "" : item.str;
    isNewLine ||= item.hasEOL;
  }

  return text
    .replace(/[^\P{Cc}\n]/gu, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();
}

function isParagraphBreak(line: TextPart, next: TextPart): boolean {
  // The direction in which the letters stand, because text can be turned.
  const [, , upX, upY, x, y] = line.transform as number[];
  const [, , nextUpX, nextUpY, nextX, nextY] = next.transform as number[];
  const length = Math.hypot(upX, upY);
  const nextLength = Math.hypot(nextUpX, nextUpY);

  if (length === 0 || nextLength === 0) {
    return false;
  }

  const isTurned =
    (upX * nextUpX + upY * nextUpY) / (length * nextLength) < 0.9;
  const distance = ((x - nextX) * upX + (y - nextY) * upY) / length;

  return (
    isTurned ||
    // Further up, as at the top of the next column.
    distance < -length / 2 ||
    distance > Math.max(length, nextLength) * paragraphDistance
  );
}

/** Characters for private use, and the one that stands for an unknown one. */
function isGarbled(text: string): boolean {
  const characters = [...text.replace(/\s+/g, "")];
  const unknown = characters.filter((character) =>
    /[\p{Co}\p{Cn}\uFFFD]/u.test(character),
  );

  return unknown.length > characters.length * garbledShare;
}
