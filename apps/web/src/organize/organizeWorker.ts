import { PdfProcessingError } from "@localfiles/pdf";
import { organizePages } from "@localfiles/pdf/organize";

import type {
  OrganizedPdfRequest,
  OrganizedPdfResponse,
} from "./createOrganizedPdf";
import { readSourceFile } from "./readSourceFile";

function respond(response: OrganizedPdfResponse): void {
  globalThis.postMessage(response);
}

globalThis.onmessage = async ({ data }: MessageEvent<OrganizedPdfRequest>) => {
  try {
    const { document, ...losses } = await organizePages({
      document: await readSourceFile(data.file),
      pages: data.pages,
      sourcePageCount: data.sourcePageCount,
    });

    respond({
      ...losses,
      pdf: new Blob([document as Uint8Array<ArrayBuffer>], {
        type: "application/pdf",
      }),
    });
  } catch (error) {
    respond(
      error instanceof PdfProcessingError
        ? { code: error.code, message: error.message }
        : {
            code: "processing-failed",
            message: "The new PDF could not be created.",
          },
    );
  }
};
