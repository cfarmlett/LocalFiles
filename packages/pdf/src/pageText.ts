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
  /**
   * It has Arabic, Hebrew, or similar text. Many PDFs store that as it looks from left
   * to right, so that words or letters come out in the wrong order.
   */
  hasRightToLeft: boolean;
}>;

export type ReadPageTextOptions = Readonly<{
  /** Called for each page, in order, as soon as its text is there. */
  onPage?: (page: PdfPageText) => void;
  signal: AbortSignal;
}>;

/** A line further away than this many times its height begins a new paragraph. */
const paragraphDistance = 1.75;
const garbledShare = 0.1;
const rightToLeft = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;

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
      hasRightToLeft: rightToLeft.test(text),
      isGarbled: isGarbled(text),
      pageNumber,
      status: text === "" ? "none" : "text",
      text,
    };
  } catch {
    // One damaged page is no reason to give up on the others.
    return {
      hasRightToLeft: false,
      isGarbled: false,
      pageNumber,
      status: "failed",
      text: "",
    };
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
  let isNewLine = true;

  for (const item of items) {
    if (item.str.trim() !== "") {
      // PDF.js can take text that was turned for the rest of the same line.
      const isTurned = lineStart !== undefined && !isParallel(lineStart, item);

      if (lineStart !== undefined && (isNewLine || isTurned)) {
        text += isTurned || isFarApart(lineStart, item) ? "\n\n" : "\n";
      }

      if (isNewLine || isTurned) {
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

/** The direction in which the letters stand, and how large they are. */
function getUp({ transform }: TextPart) {
  const [, , x, y] = transform as number[];

  return { size: Math.hypot(x, y), x, y };
}

function isParallel(line: TextPart, next: TextPart): boolean {
  const up = getUp(line);
  const nextUp = getUp(next);

  return up.x * nextUp.x + up.y * nextUp.y >= 0.9 * up.size * nextUp.size;
}

function isFarApart(line: TextPart, next: TextPart): boolean {
  const up = getUp(line);
  const [, , , , x, y] = line.transform as number[];
  const [, , , , nextX, nextY] = next.transform as number[];
  const distance =
    up.size === 0 ? 0 : ((x - nextX) * up.x + (y - nextY) * up.y) / up.size;

  return (
    // Further up, as at the top of the next column.
    distance < -up.size / 2 ||
    distance > Math.max(up.size, getUp(next).size) * paragraphDistance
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
