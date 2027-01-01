import {
  AnnotationMode,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";

import { openPdf } from "./pdfJs";

export type RenderPageOptions = Readonly<{
  /** The longer side of the picture, in device pixels. */
  maxSide: number;
  signal: AbortSignal;
}>;

/** What a new PDF might not keep, as far as PDF.js can tell. */
export type PdfSourceFeatures = Readonly<{
  /** Files attached to the document, not those behind a comment on a page. */
  hasFiles: boolean;
  /** Scripts of the document, not those of a page or of something on it. */
  hasScripts: boolean;
  /** A digital signature. */
  isSigned: boolean;
  /** Tags for assistive technology on the first page. */
  isTagged: boolean;
}>;

/** Pictures of the pages of one PDF, drawn in this browser. */
export interface PdfPreview {
  readonly pageCount: number;
  readonly features: PdfSourceFeatures;
  /** Draws a page as the document shows it, including its own rotation. */
  renderPage(
    pageNumber: number,
    options: RenderPageOptions,
  ): Promise<HTMLCanvasElement>;
  /** Stops all work and releases the document. */
  destroy(): Promise<void>;
}

/** Opens a PDF for preview. The bytes are handed over and cannot be reused. */
export function openPdfPreview(
  document: Uint8Array,
  signal: AbortSignal,
): Promise<PdfPreview> {
  return openPdf(document, { signal }, async (pdf, loadingTask) =>
    createPreview(pdf, loadingTask, await readFeatures(pdf)),
  );
}

function createPreview(
  pdf: PDFDocumentProxy,
  loadingTask: PDFDocumentLoadingTask,
  features: PdfSourceFeatures,
): PdfPreview {
  return {
    features,
    pageCount: pdf.numPages,
    async renderPage(pageNumber, { maxSide, signal }) {
      const page = await pdf.getPage(pageNumber);

      signal.throwIfAborted();

      const fullSize = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: maxSide / Math.max(fullSize.width, fullSize.height),
      });
      const canvas = globalThis.document.createElement("canvas");

      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const task = page.render({
        annotationMode: AnnotationMode.ENABLE,
        canvas,
        viewport,
      });
      const cancel = () => task.cancel();

      signal.addEventListener("abort", cancel, { once: true });

      try {
        await task.promise;
      } catch (error) {
        releaseCanvas(canvas);
        throw error;
      } finally {
        signal.removeEventListener("abort", cancel);
        page.cleanup();
      }

      return canvas;
    },
    destroy: () => loadingTask.destroy(),
  };
}

/** Frees the pixels at once instead of when the canvas is garbage collected. */
function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

// These only decide which notes are shown early. What was lost is known once the
// new PDF is there, so a damaged part of the document is no reason to refuse it.
async function readFeatures(pdf: PDFDocumentProxy): Promise<PdfSourceFeatures> {
  // Each is null if there is none, in one case contrary to its type.
  const [files, scripts, signatures, tags] = await Promise.allSettled([
    pdf.getAttachments(),
    pdf.getJSActions(),
    pdf.getSignatures(),
    pdf.getPage(1).then((page) => page.getStructTree()),
  ]);
  const isFound = (result: PromiseSettledResult<unknown>) =>
    result.status === "fulfilled" && Boolean(result.value);

  return {
    hasFiles: isFound(files),
    hasScripts: isFound(scripts),
    isSigned: isFound(signatures),
    isTagged: isFound(tags),
  };
}
