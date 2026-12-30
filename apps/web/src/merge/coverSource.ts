import type { OpenPreview } from "../pageGrid/openLocalPreview";
import type { PageSource } from "../pageGrid/thumbnailStore";

export type CoveredFile = Readonly<{
  file: File;
  /** Undefined if it is not known, and then nothing is compared with it. */
  pageCount: number | undefined;
}>;

/**
 * Draws the first page of many PDFs, each under a number of its own. A PDF is open
 * only while its page is drawn: an open one keeps its bytes and two workers, so a
 * long list would soon need more than a phone has.
 */
export function createCoverSource(
  getFile: (number: number) => CoveredFile | undefined,
  openPreview: OpenPreview,
): PageSource {
  return {
    async renderPage(number, options) {
      const covered = getFile(number);

      if (covered === undefined) {
        throw new Error("This PDF is no longer selected.");
      }

      const preview = await openPreview(covered.file, options.signal);

      try {
        if (
          covered.pageCount !== undefined &&
          covered.pageCount !== preview.pageCount
        ) {
          throw new Error("The first page could not be identified reliably.");
        }

        return await preview.renderPage(1, options);
      } finally {
        // Waited for, so that the next PDF does not add to its workers.
        await preview.destroy();
      }
    },
    // Whatever is still open is closed when its drawing is cancelled.
    destroy: () => Promise.resolve(),
  };
}
