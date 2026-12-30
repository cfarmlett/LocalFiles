import type { ReactNode, Ref } from "react";

import { formatCount, formatSize } from "./fileWorkspace";

export type PdfOutputActionsProps = Readonly<{
  /** A second line on the button, such as the number of pages. */
  detail?: ReactNode;
  downloadRef?: Ref<HTMLAnchorElement>;
  filename: string;
  /** One of several files, for which there is a more important action elsewhere. */
  isOneOfMany?: boolean;
  url: string;
}>;

/**
 * What can be done with a PDF that a tool created. The same in every tool: a link
 * opens it, and the button to its right downloads it. Whoever created the address
 * also revokes it; see `useExportResultUrls`.
 */
export function PdfOutputActions({
  detail,
  downloadRef,
  filename,
  isOneOfMany = false,
  url,
}: PdfOutputActionsProps) {
  const name = (label: string) =>
    isOneOfMany ? `${label}: ${filename}` : undefined;

  return (
    <div
      className={`pdf-output-actions${
        isOneOfMany ? " pdf-output-actions--one-of-many" : ""
      }`}
    >
      <a
        aria-label={name("Open PDF")}
        className="pdf-output-actions__open"
        href={url}
        rel="noreferrer"
        target="_blank"
      >
        Open PDF
      </a>
      <a
        aria-label={name("Download PDF")}
        className="pdf-output-actions__download"
        download={filename}
        href={url}
        ref={downloadRef}
      >
        Download PDF
        {detail === undefined ? null : <span>{detail}</span>}
      </a>
    </div>
  );
}

export type CreatedPdfMessageProps = Readonly<{
  filename: string;
  note?: string;
  pageCount: number;
  size: number;
}>;

/** Says what was created, in the bar of a tool that creates one PDF. */
export function CreatedPdfMessage({
  filename,
  note = "",
  pageCount,
  size,
}: CreatedPdfMessageProps) {
  return (
    <section
      aria-label="Export result"
      className="organize-bar__message"
      role="region"
    >
      <strong>{filename}</strong> is ready: {formatCount(pageCount, "page")},{" "}
      {formatSize(size)}. {note}
    </section>
  );
}
