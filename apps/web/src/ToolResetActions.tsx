export type ToolResetActionsProps = Readonly<{
  canReset: boolean;
  hasFiles: boolean;
  /** Left out when Clear files is already offered next to the shared files. */
  onClearFiles: (() => void) | undefined;
  onReset: () => void;
}>;

/**
 * The same two ways back in every tool. Reset tool undoes the work in the tool
 * and keeps its files. Clear files ends the whole session.
 */
export function ToolResetActions({
  canReset,
  hasFiles,
  onClearFiles,
  onReset,
}: ToolResetActionsProps) {
  return (
    <>
      <button disabled={!canReset} onClick={onReset} type="button">
        Reset tool
      </button>
      {onClearFiles === undefined ? null : (
        <button
          className="button-secondary"
          disabled={!hasFiles}
          onClick={onClearFiles}
          type="button"
        >
          Clear files
        </button>
      )}
    </>
  );
}
