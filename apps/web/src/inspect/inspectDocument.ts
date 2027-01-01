import {
  PdfProcessingError,
  type PdfProcessingErrorCode,
} from "@localfiles/pdf";
import type { PdfInspection } from "@localfiles/pdf/inspect";
import type { PdfPageText } from "@localfiles/pdf/text";

import { readSourceFile } from "../organize/readSourceFile";

export type InspectionResponse =
  | Readonly<{ inspection: PdfInspection }>
  | Readonly<{ code: PdfProcessingErrorCode; message: string }>;

/** Looks into a PDF away from the page. Aborting ends the worker and frees its memory. */
export async function inspectDocument(
  file: File,
  signal: AbortSignal,
): Promise<PdfInspection> {
  const { InspectWorker } = await loadInspectEngine();

  signal.throwIfAborted();

  return new Promise((resolve, reject) => {
    const worker = new InspectWorker();
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };

    signal.addEventListener("abort", abort);
    worker.onmessage = ({ data }: MessageEvent<InspectionResponse>) => {
      finish();

      if ("inspection" in data) {
        resolve(data.inspection);
      } else {
        reject(new PdfProcessingError(data.code, data.message));
      }
    };
    worker.onerror = () => {
      finish();
      reject(
        new PdfProcessingError(
          "processing-failed",
          "This PDF could not be inspected. It may be too large for this device.",
        ),
      );
    };
    worker.postMessage(file);
  });
}

/** Reads the text of each page, which stays in the memory of this browser tab. */
export async function readDocumentText(
  file: File,
  options: Readonly<{
    onPage?: (page: PdfPageText) => void;
    signal: AbortSignal;
  }>,
): Promise<readonly PdfPageText[]> {
  const [{ extractPdfText }, bytes] = await Promise.all([
    loadInspectEngine(),
    readSourceFile(file),
  ]);

  return extractPdfText(bytes, options);
}

function loadInspectEngine() {
  return import("./inspectEngine").catch(() => {
    throw new PdfProcessingError(
      "processing-failed",
      "Inspect PDF could not be loaded. Check your connection, then reload this page and choose the PDF again.",
    );
  });
}
