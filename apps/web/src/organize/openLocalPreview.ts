import type { PdfPreview } from "@localfiles/pdf/preview";

import { loadPdfEngine } from "./loadPdfEngine";
import { readSourceFile } from "./readSourceFile";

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

/** The longer side of a picture, for a page tile of this size. */
export function getPictureSize(tileSize: number): number {
  return Math.round(
    tileSize * Math.min(Math.max(window.devicePixelRatio, 1.5), 2),
  );
}
