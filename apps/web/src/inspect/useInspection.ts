import { useEffect, useState } from "react";

import { PdfProcessingError } from "@localfiles/pdf";
import type { PdfInspection } from "@localfiles/pdf/inspect";
import type { PdfPageText } from "@localfiles/pdf/text";

import { inspectDocument, readDocumentText } from "./inspectDocument";
import { readXmpProperties, type XmpProperties } from "./xmp";

/** All that is known about one file. It always names the file it is about. */
export type InspectedDocument = Readonly<{
  file: File;
  inspection: PdfInspection;
  xmpProperties: XmpProperties;
  /** From the first page on, as far as they have been read. */
  pageTexts: readonly PdfPageText[];
  text: "reading" | "ready" | "failed";
}>;

export type InspectionError = Readonly<{ file: File; message: string }>;

/** How often the page shows that more text was read. */
const reportMilliseconds = 200;

/** Looks into the file as long as its tool is open, and starts over if it was left. */
export function useInspection(
  file: File | undefined,
  isOpen: boolean,
): Readonly<{ document?: InspectedDocument; error?: InspectionError }> {
  const [found, setFound] = useState<InspectedDocument>();
  const [failed, setFailed] = useState<InspectionError>();
  const isDone = found?.file === file && found?.text !== "reading";

  useEffect(() => {
    if (file === undefined || !isOpen || isDone) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;

    void inspect(file, signal, setFound).catch((error) => {
      if (!signal.aborted) {
        setFailed({
          file,
          message:
            error instanceof PdfProcessingError
              ? error.message
              : "This PDF could not be inspected.",
        });
      }
    });

    return () => controller.abort();
  }, [file, isDone, isOpen]);

  // Nothing of an earlier file is given out, and it is freed with the next one.
  return {
    document: found?.file === file ? found : undefined,
    error: failed?.file === file ? failed : undefined,
  };
}

async function inspect(
  file: File,
  signal: AbortSignal,
  report: (document: InspectedDocument) => void,
): Promise<void> {
  const inspection = await inspectDocument(file, signal);
  const pageTexts: PdfPageText[] = [];
  let reportedAt = performance.now();
  const reportText = (text: InspectedDocument["text"]) => {
    signal.throwIfAborted();
    report({
      file,
      inspection,
      pageTexts: [...pageTexts],
      text,
      xmpProperties,
    });
  };
  const xmpProperties =
    inspection.xmp.status === "found"
      ? readXmpProperties(inspection.xmp.text)
      : undefined;

  reportText("reading");

  try {
    await readDocumentText(file, {
      onPage: (page) => {
        pageTexts.push(page);

        if (performance.now() - reportedAt > reportMilliseconds) {
          reportedAt = performance.now();
          reportText("reading");
        }
      },
      signal,
    });
  } catch {
    // What the document contains is known, even if its text cannot be read.
    reportText("failed");
    return;
  }

  reportText("ready");
}
