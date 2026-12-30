import type { KeyboardEvent } from "react";

import { Icon, type IconName } from "./icons";

export type BarButtonProps = Readonly<{
  /** Lets a tool find the button, to give it the focus. */
  control?: string;
  /** Keeps the focus, so that using up the last undo step does not lose it. */
  disabled?: boolean;
  icon: IconName;
  label: string;
  onClick: () => void;
  shortLabel: string;
}>;

/** An action in the bar of a tool: an icon with a word below it. */
export function BarButton({
  control,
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
      data-control={control}
      onClick={disabled ? undefined : onClick}
      title={label}
      type="button"
    >
      <Icon name={icon} />
      <span>{shortLabel}</span>
    </button>
  );
}

export type HistoryButtonsProps = Readonly<{
  canRedo: boolean;
  canUndo: boolean;
  onRedo: () => void;
  onUndo: () => void;
}>;

/** Undo and Redo, side by side and the same in every tool that has them. */
export function HistoryButtons({
  canRedo,
  canUndo,
  onRedo,
  onUndo,
}: HistoryButtonsProps) {
  return (
    <>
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
    </>
  );
}

/** The keys for Undo and Redo. In a text field, they belong to the text. */
export function getHistoryKey(
  event: KeyboardEvent,
): "undo" | "redo" | undefined {
  const { altKey, ctrlKey, metaKey, shiftKey, target } = event;

  if (
    altKey ||
    !(ctrlKey || metaKey) ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && target.type !== "radio")
  ) {
    return undefined;
  }

  switch (event.key.toLowerCase()) {
    case "y":
      return "redo";
    case "z":
      return shiftKey ? "redo" : "undo";
    default:
      return undefined;
  }
}
