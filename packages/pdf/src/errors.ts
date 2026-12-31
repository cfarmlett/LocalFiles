export type PdfProcessingErrorCode =
  | "unsupported-operation"
  | "invalid-document"
  | "encrypted-document"
  | "invalid-page-range"
  | "inseparable-pages"
  | "incompatible-layers"
  | "processing-failed";

export class PdfProcessingError extends Error {
  readonly code: PdfProcessingErrorCode;

  constructor(code: PdfProcessingErrorCode, message: string) {
    super(message);
    this.name = "PdfProcessingError";
    this.code = code;
  }
}

/** Two documents have layer settings that one document cannot have together. */
export class IncompatibleLayersError extends PdfProcessingError {
  /** The places of the two among the documents to merge. */
  readonly documentIndexes: readonly [number, number];

  constructor(documentIndexes: readonly [number, number]) {
    super(
      "incompatible-layers",
      "The layer settings of these documents cannot be combined.",
    );
    this.documentIndexes = documentIndexes;
  }
}
