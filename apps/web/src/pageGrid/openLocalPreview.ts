import type { PdfPreview } from "@localfiles/pdf/preview";

import { loadPdfEngine } from "../organize/loadPdfEngine";
import { readSourceFile } from "../organize/readSourceFile";

export type OpenPreview = (
  file: File,
  signal: AbortSignal,
) => Promise<PdfPreview>;

export const openLocalPreview: OpenPreview = async (file, signal) => {
  const [{ openPdfPreview }, bytes] = await Promise.all([
    loadPdfEngine(),
    readSourceFile(file),
  ]);

  return openPdfPreview(bytes, signal);
};
