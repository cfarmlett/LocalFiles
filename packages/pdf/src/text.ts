import {
  readPageTexts,
  type PdfPageText,
  type ReadPageTextOptions,
} from "./pageText";
import { openPdf, type BundledData } from "./pdfJs";

export type { PdfPageText, ReadPageTextOptions } from "./pageText";

/**
 * What the character codes of many Chinese, Japanese, and Korean PDFs stand for. Without
 * them, such a PDF would look as if it had no text.
 */
const characterMaps: BundledData = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("../node_modules/pdfjs-dist/cmaps/*.bcmap", {
      eager: true,
      import: "default",
      query: "?url&inline",
    }),
  ).map(([path, dataUrl]) => [path.slice(path.lastIndexOf("/") + 1), dataUrl]),
);

/**
 * Reads the text of each page. The document is open only meanwhile, and the bytes are
 * handed over and cannot be reused. Nothing is kept here: the text is the caller's.
 */
export function extractPdfText(
  document: Uint8Array,
  options: ReadPageTextOptions,
): Promise<readonly PdfPageText[]> {
  return openPdf(
    document,
    { extraData: characterMaps, signal: options.signal },
    async (pdf, loadingTask) => {
      const pages = await readPageTexts(pdf, options);

      await loadingTask.destroy();

      return pages;
    },
  );
}
