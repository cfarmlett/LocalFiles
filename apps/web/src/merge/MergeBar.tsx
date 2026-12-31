import { HistoryButtons } from "../BarButton";
import { formatCount } from "../fileWorkspace";
import { CreatedPdfMessage, PdfOutputActions } from "../PdfOutputActions";
import { useBarNews } from "../useBarNews";

export type MergedPdf = Readonly<{
  filename: string;
  size: number;
  url: string;
}>;

export type MergeBarProps = Readonly<{
  canMerge: boolean;
  canRedo: boolean;
  canReset: boolean;
  canUndo: boolean;
  created: MergedPdf | undefined;
  /** PDFs that will be merged, without the removed ones. */
  fileCount: number;
  isMerging: boolean;
  /**
   * More PDFs are being opened. What was created is not offered until it is known
   * whether they are added, because it would lack them.
   */
  isOpening: boolean;
  onMerge: () => void;
  onRedo: () => void;
  onReset: () => void;
  onUndo: () => void;
  pageCount: number;
  /** Why the PDFs could not be merged. */
  problem: string | undefined;
  removedCount: number;
}>;

/** What will be created and the actions, in one place that stays in view. */
export function MergeBar({
  canMerge,
  canRedo,
  canReset,
  canUndo,
  created,
  fileCount,
  isMerging,
  isOpening,
  onMerge,
  onRedo,
  onReset,
  onUndo,
  pageCount,
  problem,
  removedCount,
}: MergeBarProps) {
  const { barRef, downloadRef } = useBarNews({ problem, url: created?.url });
  const offered = isOpening ? undefined : created;

  return (
    <div className="organize-bar" ref={barRef}>
      <div className="organize-bar__pages">
        {offered !== undefined ? (
          <CreatedPdfMessage {...offered} pageCount={pageCount} />
        ) : problem !== undefined ? (
          <p
            className="organize-bar__message organize-bar__message--problem"
            role="alert"
          >
            {problem}
          </p>
        ) : (
          <p className="organize-bar__message">
            {fileCount > 0
              ? `${formatCount(fileCount, "PDF")} will become one PDF with ${formatCount(pageCount, "page")}.`
              : removedCount > 0
                ? "Every PDF is removed. Restore at least one to merge."
                : "Choose the PDFs to merge."}
            {fileCount > 0 && removedCount > 0
              ? ` ${removedCount} removed.`
              : null}
          </p>
        )}
      </div>
      <div className="organize-bar__session">
        {fileCount + removedCount === 0 ? null : (
          <HistoryButtons
            canRedo={canRedo}
            canUndo={canUndo}
            onRedo={onRedo}
            onUndo={onUndo}
          />
        )}
        <button
          className="button-secondary"
          disabled={!canReset}
          onClick={onReset}
          type="button"
        >
          Reset tool
        </button>
        {offered === undefined ? (
          <button
            className="organize-bar__primary"
            disabled={!canMerge}
            onClick={onMerge}
            type="button"
          >
            {isMerging ? "Merging..." : "Merge PDFs"}
          </button>
        ) : (
          <PdfOutputActions
            detail={formatCount(pageCount, "page")}
            downloadRef={downloadRef}
            filename={offered.filename}
            url={offered.url}
          />
        )}
      </div>
    </div>
  );
}
