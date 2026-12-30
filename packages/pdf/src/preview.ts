import {
  AnnotationMode,
  GlobalWorkerOptions,
  VerbosityLevel,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import rendererCode from "pdfjs-dist/legacy/build/pdf.renderer.min.mjs?raw";
import workerCode from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw";
import dingbatsFont from "pdfjs-dist/standard_fonts/FoxitDingbats.pfb?url&inline";
import symbolFont from "pdfjs-dist/standard_fonts/FoxitSymbol.pfb?url&inline";
import jbig2Wasm from "pdfjs-dist/wasm/jbig2.wasm?url&inline";
import openJpegWasm from "pdfjs-dist/wasm/openjpeg.wasm?url&inline";

import { PdfProcessingError } from "./index";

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

// All of PDF.js comes with this module, so nothing is requested once a document
// is open: no request can depend on it, and a lost connection does not matter.
GlobalWorkerOptions.workerSrc = createScriptUrl(workerCode);
GlobalWorkerOptions.rendererSrc = createScriptUrl(rendererCode);

/** What PDF.js asks for by name when a document needs it. */
const bundledData: Readonly<Record<string, string>> = {
  "FoxitDingbats.pfb": dingbatsFont,
  "FoxitSymbol.pfb": symbolFont,
  "jbig2.wasm": jbig2Wasm,
  "openjpeg.wasm": openJpegWasm,
};

class BundledDataFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const dataUrl = bundledData[filename];

    if (dataUrl === undefined) {
      throw new Error(`${filename} is not part of the page preview.`);
    }

    const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));

    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }
}

/** Opens a PDF for preview. The bytes are handed over and cannot be reused. */
export async function openPdfPreview(
  document: Uint8Array,
  signal: AbortSignal,
): Promise<PdfPreview> {
  signal.throwIfAborted();

  const loadingTask = getDocument({
    BinaryDataFactory: BundledDataFactory,
    data: document,
    useWorkerFetch: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  const open = async () => {
    const pdf = await loadingTask.promise;

    if (pdf.numPages === 0) {
      throw createInvalidError();
    }

    await assertNotEncrypted(pdf);

    return createPreview(pdf, loadingTask, await readFeatures(pdf));
  };
  let abort = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
  });

  signal.addEventListener("abort", abort, { once: true });

  try {
    // PDF.js never answers what a document was asked before it was destroyed, so
    // opening it cannot be waited for once it is cancelled.
    return await Promise.race([open(), cancelled]);
  } catch (error) {
    // Waited for, so that whoever opens the next PDF does not add to its workers.
    await loadingTask.destroy().catch(() => {});
    signal.throwIfAborted();
    throw toProcessingError(error);
  } finally {
    signal.removeEventListener("abort", abort);
  }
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

// PDF.js can show some protected PDFs, but a changed copy cannot be saved.
async function assertNotEncrypted(pdf: PDFDocumentProxy): Promise<void> {
  if ((await pdf.getPermissions()) !== null) {
    throw createEncryptedError();
  }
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

function createScriptUrl(code: string): string {
  return URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
}

function toProcessingError(error: unknown): PdfProcessingError {
  if (error instanceof PdfProcessingError) {
    return error;
  }

  return error instanceof Error && error.name === "PasswordException"
    ? createEncryptedError()
    : createInvalidError();
}

function createInvalidError(): PdfProcessingError {
  return new PdfProcessingError(
    "invalid-document",
    "The PDF could not be read. It may be corrupted or unsupported.",
  );
}

function createEncryptedError(): PdfProcessingError {
  return new PdfProcessingError(
    "encrypted-document",
    "Password-protected or encrypted PDFs are not supported yet.",
  );
}
