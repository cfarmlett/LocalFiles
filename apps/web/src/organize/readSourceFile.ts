import { PdfProcessingError } from "@localfiles/pdf";

/** The bytes of a file, which may have changed or moved since it was picked. */
export async function readSourceFile(
  file: File,
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new PdfProcessingError(
      "processing-failed",
      "The original file could not be read. Choose it once more.",
    );
  }
}
