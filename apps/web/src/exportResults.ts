import { useEffect, useState } from "react";

import { createPdfObjectUrl } from "./pdfObjectUrl";

/** A PDF that a tool created. */
export type ExportResult = Readonly<{
  id: string;
  filename: string;
  content: Uint8Array | Blob;
  detail?: string;
  warning?: string;
}>;

export type DownloadableExportResult = ExportResult &
  Readonly<{
    url: string;
  }>;

type DownloadableExportResultState = Readonly<{
  sourceResults: readonly ExportResult[];
  downloadableResults: readonly DownloadableExportResult[];
}>;

/**
 * An address for each PDF, to open or download it. The addresses are revoked as soon
 * as these are no longer the results, so an old PDF cannot be downloaded.
 */
export function useExportResultUrls(
  results: readonly ExportResult[],
): readonly DownloadableExportResult[] {
  const [resultState, setResultState] = useState<DownloadableExportResultState>(
    {
      sourceResults: results,
      downloadableResults: [],
    },
  );

  useEffect(() => {
    const nextResults = results.map((result) => ({
      ...result,
      url: createPdfObjectUrl(result.content),
    }));

    setResultState({
      sourceResults: results,
      downloadableResults: nextResults,
    });

    return () => {
      nextResults.forEach((result) => URL.revokeObjectURL(result.url));
    };
  }, [results]);

  if (resultState.sourceResults !== results) {
    return [];
  }

  return resultState.downloadableResults;
}
