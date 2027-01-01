import { PdfProcessingError } from "@localfiles/pdf";
import { inspectPdf } from "@localfiles/pdf/inspect";

import { readSourceFile } from "../organize/readSourceFile";
import type { InspectionResponse } from "./inspectDocument";

function respond(response: InspectionResponse): void {
  globalThis.postMessage(response);
}

globalThis.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    respond({ inspection: await inspectPdf(await readSourceFile(data)) });
  } catch (error) {
    respond(
      error instanceof PdfProcessingError
        ? { code: error.code, message: error.message }
        : {
            code: "processing-failed",
            message: "This PDF could not be inspected.",
          },
    );
  }
};
