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

/**
 * - `alternatives`: the first document has further configurations of its layers,
 *   which a document with layers of the second one cannot keep.
 * - `intent`: the two documents take different kinds of layers into account.
 */
export type IncompatibleLayersReason = "alternatives" | "intent";

/** Two documents have layer settings that one document cannot have together. */
export class IncompatibleLayersError extends PdfProcessingError {
  readonly reason: IncompatibleLayersReason;
  /** The places of the two among the documents to merge. */
  readonly documentIndexes: readonly [number, number];

  constructor(
    reason: IncompatibleLayersReason,
    documentIndexes: readonly [number, number],
  ) {
    super(
      "incompatible-layers",
      "The layer settings of these documents cannot be combined.",
    );
    this.reason = reason;
    this.documentIndexes = documentIndexes;
  }
}
