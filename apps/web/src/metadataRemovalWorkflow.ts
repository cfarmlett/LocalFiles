import type {
  PdfAdapter,
  PdfDocumentMetadata,
  PdfInfoField,
} from "@localfiles/pdf";

import { getPdfErrorMessage, validatePdfFile } from "./mergeWorkflow";

export type MetadataRemovalFileItem = Readonly<{
  id: string;
  file: File;
  bytes: Uint8Array;
  metadata: PdfDocumentMetadata;
}>;

export type MetadataRemovalResult = Readonly<{
  bytes: Uint8Array;
  filename: string;
}>;

export type MetadataDisplayField = Readonly<{
  label: string;
  value: string;
}>;

export async function buildMetadataRemovalFileItem(
  file: File,
  adapter: PdfAdapter,
  createId: () => string,
): Promise<MetadataRemovalFileItem> {
  const validation = validatePdfFile(file);

  if (!validation.valid) {
    throw new Error(validation.message);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const metadata = await adapter.readMetadata(bytes);

  return {
    id: createId(),
    file,
    bytes,
    metadata,
  };
}

const metadataFields: readonly Readonly<{
  field: PdfInfoField;
  label: string;
}>[] = [
  { field: "title", label: "Title" },
  { field: "author", label: "Author" },
  { field: "subject", label: "Subject" },
  { field: "keywords", label: "Keywords" },
  { field: "creator", label: "Creator" },
  { field: "producer", label: "Producer" },
  { field: "createdAt", label: "Creation Date" },
  { field: "modifiedAt", label: "Modification Date" },
];

export function getMetadataDisplayFields(
  metadata: PdfDocumentMetadata,
): MetadataDisplayField[] {
  return metadataFields.flatMap(({ field, label }) => {
    if (metadata.unreadableFields?.includes(field)) {
      return [{ label, value: "In the PDF, but cannot be read" }];
    }

    const value = metadata[field];
    const text = value instanceof Date ? value.toISOString() : value;

    return text === undefined || text.trim() === ""
      ? []
      : [{ label, value: text }];
  });
}

export async function removeMetadataFromFile(
  file: MetadataRemovalFileItem,
  adapter: PdfAdapter,
): Promise<MetadataRemovalResult> {
  const bytes = await adapter.removeMetadata({
    document: file.bytes,
  });

  return {
    bytes,
    filename: createMetadataRemovedFilename(file.file.name),
  };
}

export function createMetadataRemovedFilename(filename: string): string {
  const trimmed = filename.trim();

  if (trimmed === "") {
    return "document-metadata-removed.pdf";
  }

  const withoutExtension = trimmed.replace(/\.pdf$/i, "");
  const withoutRemovalSuffix = withoutExtension.replace(
    /-metadata-removed$/i,
    "",
  );
  const safeBase = withoutRemovalSuffix.trim() || "document";

  return `${safeBase}-metadata-removed.pdf`;
}

export function getMetadataRemovalErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (
      error.message === "Choose one PDF before removing metadata." ||
      error.message.endsWith(" is not a PDF file.")
    ) {
      return error.message;
    }
  }

  const message = getPdfErrorMessage(error);

  if (
    message ===
    "One of the selected PDFs could not be read. It may be corrupted or unsupported."
  ) {
    return "The selected PDF could not be read. It may be corrupted or unsupported.";
  }

  return message;
}
