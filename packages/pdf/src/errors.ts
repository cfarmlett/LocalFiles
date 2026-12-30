export type PdfProcessingErrorCode =
  | "unsupported-operation"
  | "invalid-document"
  | "encrypted-document"
  | "invalid-page-range"
  | "inseparable-pages"
  | "processing-failed";

export class PdfProcessingError extends Error {
  readonly code: PdfProcessingErrorCode;

  constructor(code: PdfProcessingErrorCode, message: string) {
    super(message);
    this.name = "PdfProcessingError";
    this.code = code;
  }
}
