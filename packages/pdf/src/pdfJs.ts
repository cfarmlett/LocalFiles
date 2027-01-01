import {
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

/** What PDF.js can ask for by name when a document needs it, as data URLs. */
export type BundledData = Readonly<Record<string, string>>;

// All of PDF.js comes with this module, so nothing is requested once a document
// is open: no request can depend on it, and a lost connection does not matter.
GlobalWorkerOptions.workerSrc = createScriptUrl(workerCode);
GlobalWorkerOptions.rendererSrc = createScriptUrl(rendererCode);

const commonData: BundledData = {
  "FoxitDingbats.pfb": dingbatsFont,
  "FoxitSymbol.pfb": symbolFont,
  "jbig2.wasm": jbig2Wasm,
  "openjpeg.wasm": openJpegWasm,
};

/**
 * Opens a PDF and hands it to `use`, which is not waited for once it is cancelled. The
 * document is freed if that happens or if anything fails. Otherwise, `use` decides
 * when. The bytes are handed over and cannot be reused.
 */
export async function openPdf<Result>(
  document: Uint8Array,
  {
    extraData = {},
    signal,
  }: Readonly<{ extraData?: BundledData; signal: AbortSignal }>,
  use: (
    pdf: PDFDocumentProxy,
    loadingTask: PDFDocumentLoadingTask,
  ) => Promise<Result>,
): Promise<Result> {
  signal.throwIfAborted();

  const loadingTask = getDocument({
    BinaryDataFactory: createDataFactory({ ...commonData, ...extraData }),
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

    return use(pdf, loadingTask);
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

function createDataFactory(bundledData: BundledData) {
  return class {
    async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
      const dataUrl = bundledData[filename];

      if (dataUrl === undefined) {
        throw new Error(`${filename} is not part of LocalFiles.`);
      }

      const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));

      return Uint8Array.from(binary, (character) => character.charCodeAt(0));
    }
  };
}

// PDF.js can show some protected PDFs, but a changed copy cannot be saved.
async function assertNotEncrypted(pdf: PDFDocumentProxy): Promise<void> {
  if ((await pdf.getPermissions()) !== null) {
    throw createEncryptedError();
  }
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
