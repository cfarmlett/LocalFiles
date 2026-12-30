import {
  PdfProcessingError,
  type PdfProcessingErrorCode,
} from "@localfiles/pdf";
import type {
  PdfOrganizedPage,
  PdfOrganizeResult,
} from "@localfiles/pdf/organize";

export type OrganizedPdfRequest = Readonly<{
  file: File;
  pages: readonly PdfOrganizedPage[];
  sourcePageCount: number;
}>;

/** The new PDF, and what it could not keep. */
export type OrganizedPdf = Readonly<{ pdf: Blob }> &
  Omit<PdfOrganizeResult, "document">;

export type OrganizedPdfResponse =
  | OrganizedPdf
  | Readonly<{ code: PdfProcessingErrorCode; message: string }>;

/**
 * Creates the new PDF away from the page, which stays usable meanwhile. Aborting
 * really stops the work and frees its memory, because it ends the worker.
 */
export function createOrganizedPdf(
  request: OrganizedPdfRequest,
  signal: AbortSignal,
): Promise<OrganizedPdf> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();

    const worker = new Worker(new URL("./organizeWorker.ts", import.meta.url), {
      type: "module",
    });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };

    signal.addEventListener("abort", abort);
    worker.onmessage = ({ data }: MessageEvent<OrganizedPdfResponse>) => {
      finish();

      if ("pdf" in data) {
        resolve(data);
      } else {
        reject(new PdfProcessingError(data.code, data.message));
      }
    };
    worker.onerror = () => {
      finish();
      reject(
        new PdfProcessingError(
          "processing-failed",
          "The new PDF could not be created. It may be too large for this device.",
        ),
      );
    };
    worker.postMessage(request);
  });
}
