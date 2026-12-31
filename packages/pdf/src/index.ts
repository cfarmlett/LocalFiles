import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFObjectCopier,
  PDFPage,
  ParseSpeeds,
} from "pdf-lib";

import { copyLayerSettings } from "./documentFeatures";
import { PdfProcessingError } from "./errors";
import { createPageExtractor } from "./extractPages";
import { mergeLayerSettings, type CopiedLayerSettings } from "./mergeLayers";

export {
  IncompatibleLayersError,
  PdfProcessingError,
  type IncompatibleLayersReason,
  type PdfProcessingErrorCode,
} from "./errors";

export type PdfDocumentMetadata = Readonly<{
  pageCount: number;
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  createdAt?: Date;
  modifiedAt?: Date;
}>;

export type PdfPageRange = Readonly<{
  start: number;
  end: number;
}>;

export type PdfSplitRequest = Readonly<{
  document: Uint8Array;
  ranges: readonly PdfPageRange[];
}>;

export type PdfMergeRequest = Readonly<{
  documents: readonly Uint8Array[];
}>;

export type PdfRemoveMetadataRequest = Readonly<{
  document: Uint8Array;
}>;

export interface PdfAdapter {
  readonly name: string;

  readMetadata(document: Uint8Array): Promise<PdfDocumentMetadata>;
  split(request: PdfSplitRequest): Promise<readonly Uint8Array[]>;
  merge(request: PdfMergeRequest): Promise<Uint8Array>;
  removeMetadata(request: PdfRemoveMetadataRequest): Promise<Uint8Array>;
}

export class LocalPdfAdapter implements PdfAdapter {
  readonly name = "local-pdf-lib-adapter";

  async readMetadata(document: Uint8Array): Promise<PdfDocumentMetadata> {
    assertDocumentBytes(document);
    const pdfDocument = await loadPdfDocument(document);

    return {
      pageCount: pdfDocument.getPageCount(),
      title: pdfDocument.getTitle() ?? undefined,
      author: pdfDocument.getAuthor() ?? undefined,
      subject: pdfDocument.getSubject() ?? undefined,
      keywords: pdfDocument.getKeywords() ?? undefined,
      creator: pdfDocument.getCreator() ?? undefined,
      producer: pdfDocument.getProducer() ?? undefined,
      createdAt: pdfDocument.getCreationDate() ?? undefined,
      modifiedAt: pdfDocument.getModificationDate() ?? undefined,
    };
  }

  async split(request: PdfSplitRequest): Promise<readonly Uint8Array[]> {
    assertSplitRequest(request);
    assertDocumentBytes(request.document);
    assertPageRanges(request.ranges);

    const sourceDocument = await loadPdfDocument(request.document);
    const pageCount = sourceDocument.getPageCount();
    const extractPages = createPageExtractor(sourceDocument);

    return Promise.all(
      request.ranges.map(async (range) => {
        if (range.end > pageCount) {
          throw new PdfProcessingError(
            "invalid-page-range",
            `Page range end must be less than or equal to page count (${pageCount}).`,
          );
        }

        const splitDocument = await extractPages(rangeToPageIndexes(range));

        return splitDocument.save();
      }),
    );
  }

  async merge(request: PdfMergeRequest): Promise<Uint8Array> {
    assertMergeRequest(request);

    const mergedDocument = await PDFDocument.create();
    const { catalog, context } = mergedDocument;
    const layerSettings: CopiedLayerSettings[] = [];

    for (const [documentIndex, document] of request.documents.entries()) {
      assertDocumentBytes(document);
      const sourceDocument = await loadPdfDocument(document);
      // As in `PDFDocument.copyPages`, which does not share its copier. With the
      // same one, the settings are about the very layers that the pages use.
      const copier = PDFObjectCopier.for(sourceDocument.context, context);
      const copiedPages = sourceDocument.getPages().map(({ node }) => {
        const copy = copier.copy(node);

        return PDFPage.of(copy, context.register(copy), mergedDocument);
      });

      copiedPages.forEach((page) => mergedDocument.addPage(page));

      const settings = copyLayerSettings(sourceDocument, mergedDocument, {
        copy: (object) => copier.copy(object),
        // Every page is copied, and so is every layer.
        hasCopied: () => true,
        hasPage: () => true,
      });

      if (settings !== undefined) {
        layerSettings.push({ documentIndex, settings });
      }
    }

    const mergedSettings = mergeLayerSettings(context, layerSettings);

    if (mergedSettings !== undefined) {
      catalog.set(PDFName.of("OCProperties"), mergedSettings);
    }

    return mergedDocument.save();
  }

  async removeMetadata(request: PdfRemoveMetadataRequest): Promise<Uint8Array> {
    assertRemoveMetadataRequest(request);
    assertDocumentBytes(request.document);

    const pdfDocument = await loadPdfDocument(request.document);
    removeStandardInfoMetadata(pdfDocument);

    return pdfDocument.save();
  }
}

export class StubLocalPdfAdapter implements PdfAdapter {
  readonly name = "stub-local-pdf-adapter";

  async readMetadata(document: Uint8Array): Promise<PdfDocumentMetadata> {
    this.assertDocumentBytes(document);
    throw this.unsupported("Reading PDF metadata is not implemented yet.");
  }

  async split(request: PdfSplitRequest): Promise<readonly Uint8Array[]> {
    this.assertSplitRequest(request);
    this.assertDocumentBytes(request.document);
    this.assertPageRanges(request.ranges);
    throw this.unsupported("Splitting PDFs is not implemented yet.");
  }

  async merge(request: PdfMergeRequest): Promise<Uint8Array> {
    assertMergeRequest(request);
    request.documents.forEach((document) => assertDocumentBytes(document));
    throw this.unsupported("Merging PDFs is not implemented yet.");
  }

  async removeMetadata(request: PdfRemoveMetadataRequest): Promise<Uint8Array> {
    assertRemoveMetadataRequest(request);
    assertDocumentBytes(request.document);
    throw this.unsupported("Removing PDF metadata is not implemented yet.");
  }

  private assertSplitRequest(request: PdfSplitRequest): void {
    if (!isRecord(request)) {
      throw new PdfProcessingError(
        "invalid-document",
        "PDF split request must be an object.",
      );
    }
  }

  private assertDocumentBytes(document: Uint8Array): void {
    assertDocumentBytes(document);
  }

  private assertPageRanges(ranges: readonly PdfPageRange[]): void {
    if (!Array.isArray(ranges) || ranges.length === 0) {
      throw new PdfProcessingError(
        "invalid-page-range",
        "At least one page range is required.",
      );
    }

    for (const range of ranges) {
      if (
        !Number.isInteger(range.start) ||
        !Number.isInteger(range.end) ||
        range.start < 1 ||
        range.end < range.start
      ) {
        throw new PdfProcessingError(
          "invalid-page-range",
          "Page ranges must use positive one-based start and end values.",
        );
      }
    }
  }

  private unsupported(message: string): PdfProcessingError {
    return new PdfProcessingError("unsupported-operation", message);
  }
}

function assertMergeRequest(request: PdfMergeRequest): void {
  if (!isRecord(request)) {
    throw new PdfProcessingError(
      "invalid-document",
      "PDF merge request must be an object.",
    );
  }

  if (!Array.isArray(request.documents) || request.documents.length === 0) {
    throw new PdfProcessingError(
      "invalid-document",
      "At least one PDF document is required.",
    );
  }
}

function assertRemoveMetadataRequest(request: PdfRemoveMetadataRequest): void {
  if (!isRecord(request)) {
    throw new PdfProcessingError(
      "invalid-document",
      "PDF remove metadata request must be an object.",
    );
  }
}

function removeStandardInfoMetadata(pdfDocument: PDFDocument): void {
  const infoRef = pdfDocument.context.trailerInfo.Info;

  if (infoRef === undefined) {
    return;
  }

  const info = pdfDocument.context.lookup(infoRef);

  if (!(info instanceof PDFDict)) {
    return;
  }

  [
    "Title",
    "Author",
    "Subject",
    "Keywords",
    "Creator",
    "Producer",
    "CreationDate",
    "ModDate",
  ].forEach((key) => info.delete(PDFName.of(key)));
}

function assertSplitRequest(request: PdfSplitRequest): void {
  if (!isRecord(request)) {
    throw new PdfProcessingError(
      "invalid-document",
      "PDF split request must be an object.",
    );
  }
}

function assertPageRanges(ranges: readonly PdfPageRange[]): void {
  if (!Array.isArray(ranges) || ranges.length === 0) {
    throw new PdfProcessingError(
      "invalid-page-range",
      "At least one page range is required.",
    );
  }

  for (const range of ranges) {
    const start = isRecord(range) ? range.start : undefined;
    const end = isRecord(range) ? range.end : undefined;

    if (
      typeof start !== "number" ||
      typeof end !== "number" ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < start
    ) {
      throw new PdfProcessingError(
        "invalid-page-range",
        "Page ranges must use positive one-based start and end values.",
      );
    }
  }
}

function rangeToPageIndexes(range: PdfPageRange): number[] {
  return Array.from(
    { length: range.end - range.start + 1 },
    (_, index) => range.start - 1 + index,
  );
}

export function assertDocumentBytes(document: Uint8Array): void {
  if (!(document instanceof Uint8Array) || document.byteLength === 0) {
    throw new PdfProcessingError(
      "invalid-document",
      "PDF document bytes must be a non-empty Uint8Array.",
    );
  }

  if (!hasPdfHeader(document)) {
    throw new PdfProcessingError(
      "invalid-document",
      "Only PDF files can be processed.",
    );
  }
}

export async function loadPdfDocument(
  document: Uint8Array,
  parseSpeed: ParseSpeeds = ParseSpeeds.Slow,
): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(document, {
      ignoreEncryption: false,
      parseSpeed,
      updateMetadata: false,
    });
  } catch (error) {
    if (isLikelyEncryptedPdfError(error)) {
      throw new PdfProcessingError(
        "encrypted-document",
        "Password-protected or encrypted PDFs are not supported yet.",
      );
    }

    throw new PdfProcessingError(
      "invalid-document",
      "The PDF could not be read. It may be corrupted or unsupported.",
    );
  }
}

function isLikelyEncryptedPdfError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  return /encrypt|password/i.test(`${error.name} ${error.message}`);
}

function hasPdfHeader(document: Uint8Array): boolean {
  const maxOffset = Math.min(document.length - 5, 1024);

  for (let offset = 0; offset <= maxOffset; offset += 1) {
    if (
      document[offset] === 0x25 &&
      document[offset + 1] === 0x50 &&
      document[offset + 2] === 0x44 &&
      document[offset + 3] === 0x46 &&
      document[offset + 4] === 0x2d
    ) {
      return true;
    }
  }

  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
