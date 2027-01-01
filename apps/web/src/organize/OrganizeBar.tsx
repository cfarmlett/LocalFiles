import { useState, type ReactNode, type Ref } from "react";

import { BarButton, HistoryButtons } from "../BarButton";
import { formatCount } from "../fileWorkspace";
import { CreatedPdfMessage, PdfOutputActions } from "../PdfOutputActions";
import { PositionForm } from "../PositionForm";
import { useBarNews } from "../useBarNews";
import type { PageSet } from "./arrangement";

export type CreatedPdf = Readonly<{
  warning?: string;
  filename: string;
  /** What it could not keep from the original. Empty if nothing. */
  losses: string;
  url: string;
  size: number;
}>;

export type OrganizeBarProps = Readonly<{
  createButton: Ref<HTMLButtonElement>;
  review: ReactNode;
  canRedo: boolean;
  canUndo: boolean;
  created: CreatedPdf | undefined;
  deletedCount: number;
  isCreating: boolean;
  onClearSelection: () => void;
  onCreate: () => void;
  onDelete: () => void;
  onMoveTo: (position: number) => void;
  onRedo: () => void;
  onReset: () => void;
  onRestoreAll: () => void;
  onSelect: (selected: PageSet) => void;
  onSelectAll: () => void;
  onShift: (direction: "earlier" | "later") => void;
  onTurn: (direction: "left" | "right") => void;
  onUndo: () => void;
  pageCount: number;
  /** Undefined when the text is not a list of positions in the document. */
  parsePositions: (text: string) => PageSet | undefined;
  /** Why the new PDF could not be created. */
  problem: string | undefined;
  selectedCount: number;
}>;

type OpenForm = "move" | "select" | undefined;

/**
 * Everything that can be done, in one place that stays in view. What applies to
 * the selected pages appears once there are some.
 */
export function OrganizeBar({
  createButton,
  review,
  canRedo,
  canUndo,
  created,
  deletedCount,
  isCreating,
  onClearSelection,
  onCreate,
  onDelete,
  onMoveTo,
  onRedo,
  onReset,
  onRestoreAll,
  onSelect,
  onSelectAll,
  onShift,
  onTurn,
  onUndo,
  pageCount,
  parsePositions,
  problem,
  selectedCount,
}: OrganizeBarProps) {
  const [openForm, setOpenForm] = useState<OpenForm>();
  const hasSelection = selectedCount > 0;
  // Selection controls take the place of the result message. Keep the
  // limitation visible while the download is still available.
  const selectionWarning = hasSelection ? created?.warning : undefined;
  const isEmpty = pageCount === 0;

  const { barRef, downloadRef } = useBarNews({ problem, url: created?.url });

  function renderPageActions() {
    if (openForm === "move" && hasSelection) {
      return (
        <PositionForm
          label={`Move ${formatCount(selectedCount, "page")} to position`}
          onCancel={() => setOpenForm(undefined)}
          onSubmit={(text) => {
            const position = Number(text);

            if (
              !/^\s*\d+\s*$/.test(text) ||
              position < 1 ||
              position > pageCount
            ) {
              return `Enter a position from 1 to ${pageCount}.`;
            }

            onMoveTo(position);
            setOpenForm(undefined);
            return undefined;
          }}
          placeholder={`1 to ${pageCount}`}
          submitLabel="Move"
        />
      );
    }

    if (
      openForm === "select" &&
      !hasSelection &&
      !created?.warning &&
      !review
    ) {
      return (
        <PositionForm
          label="Select pages"
          onCancel={() => setOpenForm(undefined)}
          onSubmit={(text) => {
            const selected = parsePositions(text);

            if (selected === undefined) {
              return `Use pages from 1 to ${pageCount}, such as 2-5, 9.`;
            }

            onSelect(selected);
            setOpenForm(undefined);
            return undefined;
          }}
          placeholder="Such as 2-5, 9"
          submitLabel="Select"
        />
      );
    }

    if (hasSelection) {
      return (
        <>
          <div
            aria-label="Selected pages"
            className="organize-bar__tools"
            role="group"
          >
            <BarButton
              icon="close"
              label="Clear selection"
              onClick={onClearSelection}
              shortLabel={`${selectedCount} selected`}
            />
            <BarButton
              icon="turnLeft"
              label="Rotate left"
              onClick={() => onTurn("left")}
              shortLabel="Left"
            />
            <BarButton
              icon="turnRight"
              label="Rotate right"
              onClick={() => onTurn("right")}
              shortLabel="Right"
            />
            <BarButton
              icon="earlier"
              label="Move earlier"
              onClick={() => onShift("earlier")}
              shortLabel="Earlier"
            />
            <BarButton
              icon="later"
              label="Move later"
              onClick={() => onShift("later")}
              shortLabel="Later"
            />
            <BarButton
              icon="moveTo"
              label="Move to position"
              onClick={() => setOpenForm("move")}
              shortLabel="Move to"
            />
            <BarButton
              icon="delete"
              label="Delete selected"
              onClick={onDelete}
              shortLabel="Delete"
            />
          </div>
        </>
      );
    }

    if (created !== undefined || problem !== undefined || isEmpty) {
      return renderMessage();
    }

    return (
      <>
        {renderMessage()}
        <div className="organize-bar__select">
          <button
            className="organize-bar__link"
            onClick={onSelectAll}
            type="button"
          >
            Select all
          </button>
          <button
            className="organize-bar__link"
            onClick={() => setOpenForm("select")}
            type="button"
          >
            Select by number
          </button>
        </div>
      </>
    );
  }

  function renderMessage(): ReactNode {
    if (created !== undefined) {
      return (
        <CreatedPdfMessage
          filename={created.filename}
          note={[created.warning, created.losses].filter(Boolean).join(" ")}
          pageCount={pageCount}
          size={created.size}
        />
      );
    }

    if (problem !== undefined) {
      return (
        <p
          className="organize-bar__message organize-bar__message--problem"
          role="alert"
        >
          {problem} {review}
        </p>
      );
    }

    if (deletedCount > 0) {
      return (
        <p className="organize-bar__message">
          {isEmpty
            ? "Every page is deleted. A PDF needs at least one."
            : `${formatCount(deletedCount, "page")} deleted.`}{" "}
          <button
            className="organize-bar__link"
            onClick={onRestoreAll}
            type="button"
          >
            Restore all
          </button>
        </p>
      );
    }

    return (
      <p className="organize-bar__message">
        <span className="organize-bar__mouse-hint">
          Click pages to select them. Drag to reorder.
        </span>
        <span className="organize-bar__touch-hint">
          Tap to select. Hold and drag to reorder.
        </span>
      </p>
    );
  }

  return (
    <div
      className={
        selectionWarning
          ? "organize-bar organize-bar--selection-warning"
          : "organize-bar"
      }
      ref={barRef}
    >
      <div className="organize-bar__pages">{renderPageActions()}</div>
      <div className="organize-bar__session">
        {selectionWarning && (
          <strong className="page-risk-warning">{selectionWarning}</strong>
        )}
        <HistoryButtons
          canRedo={canRedo}
          canUndo={canUndo}
          onRedo={onRedo}
          onUndo={onUndo}
        />
        <button className="button-secondary" onClick={onReset} type="button">
          Reset tool
        </button>
        {created === undefined ? (
          <button
            aria-busy={isCreating}
            className="organize-bar__primary"
            ref={createButton}
            disabled={isCreating || isEmpty}
            onClick={onCreate}
            type="button"
          >
            {isCreating ? "Creating..." : "Create PDF"}
            <span>{formatCount(pageCount, "page")}</span>
          </button>
        ) : (
          <PdfOutputActions
            detail={formatCount(pageCount, "page")}
            downloadRef={downloadRef}
            filename={created.filename}
            url={created.url}
          />
        )}
      </div>
    </div>
  );
}
