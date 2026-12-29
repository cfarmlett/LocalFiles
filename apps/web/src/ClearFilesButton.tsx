export type ClearFilesButtonProps = Readonly<{
  disabled?: boolean;
  onClearFiles: () => void;
}>;

/** Ends the whole session. Every view shows it in its upper-right corner. */
export function ClearFilesButton({
  disabled = false,
  onClearFiles,
}: ClearFilesButtonProps) {
  return (
    <button
      className="button-secondary clear-files"
      disabled={disabled}
      onClick={onClearFiles}
      type="button"
    >
      Clear files
    </button>
  );
}
