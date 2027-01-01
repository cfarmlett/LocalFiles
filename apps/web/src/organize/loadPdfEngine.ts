import { PdfProcessingError } from "@localfiles/pdf";

export function loadPdfEngine() {
  return import("./pdfEngine").catch(() => {
    throw new PdfProcessingError(
      "processing-failed",
      "The page preview could not be loaded. Check your connection, then reload this page and choose the PDF again.",
    );
  });
}
