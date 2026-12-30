import { useEffect, useRef, useState, type ReactNode } from "react";

import { formatCount } from "../fileWorkspace";
import type { PageSet } from "./arrangement";
import { Icon, type IconName } from "./icons";

export type CreatedPdf = Readonly<{
  filename: string;
  /** What it could not keep from the original. Empty if nothing. */
  losses: string;
  url: string;
  size: number;
}>;

export type OrganizeBarProps = Readonly<{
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
  const downloadRef = useRef<HTMLAnchorElement>(null);
  const hasSelection = selectedCount > 0;
  const isEmpty = pageCount === 0;
  const url = created?.url;

  // The button that was pressed gives way to the link, so focus follows it.
  useEffect(() => {
    if (url !== undefined) {
      downloadRef.current?.focus({ preventScroll: true });
    }
  }, [url]);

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

    if (openForm === "select" && !hasSelection) {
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
        <section
          aria-label="Export result"
          className="organize-bar__message"
          role="region"
        >
          <strong>{created.filename}</strong> is ready:{" "}
          {formatCount(pageCount, "page")}, {formatSize(created.size)}.{" "}
          {created.losses}{" "}
          <a href={created.url} rel="noreferrer" target="_blank">
            Open PDF
          </a>
        </section>
      );
    }

    if (problem !== undefined) {
      return (
        <p
          className="organize-bar__message organize-bar__message--problem"
          role="alert"
        >
          {problem}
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
    <div className="organize-bar">
      <div className="organize-bar__pages">{renderPageActions()}</div>
      <div className="organize-bar__session">
        <BarButton
          disabled={!canUndo}
          icon="undo"
          label="Undo"
          onClick={onUndo}
          shortLabel="Undo"
        />
        <BarButton
          disabled={!canRedo}
          icon="redo"
          label="Redo"
          onClick={onRedo}
          shortLabel="Redo"
        />
        <button className="button-secondary" onClick={onReset} type="button">
          Reset tool
        </button>
        {created === undefined ? (
          <button
            aria-busy={isCreating}
            className="organize-bar__primary"
            disabled={isCreating || isEmpty}
            onClick={onCreate}
            type="button"
          >
            {isCreating ? "Creating..." : "Create PDF"}
            <span>{formatCount(pageCount, "page")}</span>
          </button>
        ) : (
          <a
            className="organize-bar__primary"
            download={created.filename}
            href={created.url}
            ref={downloadRef}
          >
            Download PDF
            <span>{formatCount(pageCount, "page")}</span>
          </a>
        )}
      </div>
    </div>
  );
}

type BarButtonProps = Readonly<{
  /** Keeps the focus, so that using up the last undo step does not lose it. */
  disabled?: boolean;
  icon: IconName;
  label: string;
  onClick: () => void;
  shortLabel: string;
}>;

function BarButton({
  disabled = false,
  icon,
  label,
  onClick,
  shortLabel,
}: BarButtonProps) {
  return (
    <button
      aria-disabled={disabled}
      aria-label={label}
      className="bar-button"
      onClick={disabled ? undefined : onClick}
      title={label}
      type="button"
    >
      <Icon name={icon} />
      <span>{shortLabel}</span>
    </button>
  );
}

type PositionFormProps = Readonly<{
  label: string;
  onCancel: () => void;
  /** Returns what is wrong with the text, if anything. */
  onSubmit: (text: string) => string | undefined;
  placeholder: string;
  submitLabel: string;
}>;

function PositionForm({
  label,
  onCancel,
  onSubmit,
  placeholder,
  submitLabel,
}: PositionFormProps) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus({ preventScroll: true }), []);

  return (
    <form
      className="organize-bar__form"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onCancel();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        setProblem(onSubmit(text));
      }}
    >
      <label htmlFor="organize-position">{label}</label>
      <input
        aria-describedby="organize-position-problem"
        aria-invalid={problem !== undefined}
        autoComplete="off"
        id="organize-position"
        onChange={(event) => setText(event.currentTarget.value)}
        placeholder={placeholder}
        ref={inputRef}
        value={text}
      />
      <button type="submit">{submitLabel}</button>
      <button className="button-secondary" onClick={onCancel} type="button">
        Cancel
      </button>
      <p id="organize-position-problem" role="alert">
        {problem}
      </p>
    </form>
  );
}

function formatSize(bytes: number): string {
  return bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}
