import { PdfProcessingError } from "@localfiles/pdf";
import { organizePages } from "@localfiles/pdf/organize";

import type {
  OrganizedPdfRequest,
  OrganizedPdfResponse,
} from "./createOrganizedPdf";
import { readSourceFile } from "./readSourceFile";

function respond(response: OrganizedPdfResponse): void {
  globalThis.postMessage(response, {
    transfer: "source" in response ? [response.source.buffer] : [],
  });
}

globalThis.onmessage = async ({ data }: MessageEvent<OrganizedPdfRequest>) => {
  let source: Uint8Array<ArrayBuffer> | undefined;
  try {
    source =
      "file" in data ? await readSourceFile(data.file) : data.confirmedSource;
    const { document, ...losses } = await organizePages({
      document: source,
      keepUncertainResources: "confirmedSource" in data ? true : undefined,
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
    if (
      "file" in data &&
      source !== undefined &&
      error instanceof PdfProcessingError &&
      error.code === "inseparable-pages"
    ) {
      respond({ code: error.code, message: error.message, source });
      return;
    }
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
