import { PdfProcessingError } from "@localfiles/pdf";
import { organizePages } from "@localfiles/pdf/organize";

import type {
  OrganizedPdfRequest,
  OrganizedPdfResponse,
} from "./createOrganizedPdf";

function respond(response: OrganizedPdfResponse): void {
  globalThis.postMessage(response);
}

globalThis.onmessage = async ({ data }: MessageEvent<OrganizedPdfRequest>) => {
  try {
    const { document, ...losses } = await organizePages({
      document: new Uint8Array(await data.file.arrayBuffer()),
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
            // Reading fails if the file was changed or moved after it was picked.
            message:
              error instanceof DOMException
                ? "The original file could not be read again. Choose it once more."
                : "The new PDF could not be created.",
          },
    );
  }
};
