import {
  PdfProcessingError,
  type PdfProcessingErrorCode,
} from "@localfiles/pdf";
import type {
  PdfOrganizedPage,
  PdfOrganizeResult,
} from "@localfiles/pdf/organize";

import { loadPdfEngine } from "./loadPdfEngine";

export type OrganizedPdfRequest = Readonly<{
  pages: readonly PdfOrganizedPage[];
  sourcePageCount: number;
}> &
  (
    | Readonly<{ file: File }>
    | Readonly<{ confirmedSource: Uint8Array<ArrayBuffer> }>
  );

export class RefusedDeletion extends PdfProcessingError {
  constructor(
    readonly source: Uint8Array<ArrayBuffer>,
    message: string,
  ) {
    super("inseparable-pages", message);
  }
}

/** The new PDF, and what it could not keep. */
export type OrganizedPdf = Readonly<{ pdf: Blob }> &
  Omit<PdfOrganizeResult, "document">;

export type OrganizedPdfResponse =
  | OrganizedPdf
  | Readonly<{
      code: "inseparable-pages";
      message: string;
      source: Uint8Array<ArrayBuffer>;
    }>
  | Readonly<{ code: PdfProcessingErrorCode; message: string }>;

/**
 * Creates the new PDF away from the page, which stays usable meanwhile. Aborting
 * really stops the work and frees its memory, because it ends the worker.
 */
export async function createOrganizedPdf(
  request: OrganizedPdfRequest,
  signal: AbortSignal,
): Promise<OrganizedPdf> {
  const { OrganizeWorker } = await loadPdfEngine();

  signal.throwIfAborted();

  return new Promise((resolve, reject) => {
    const worker = new OrganizeWorker();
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
      } else if ("source" in data && data.code === "inseparable-pages") {
        reject(new RefusedDeletion(data.source, data.message));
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
    try {
      worker.postMessage(
        request,
        "confirmedSource" in request ? [request.confirmedSource.buffer] : [],
      );
    } catch (error) {
      finish();
      reject(error);
    }
  });
}
