import type { RefObject } from "react";

import { PrivacyNote } from "@localfiles/ui";

import type { FileWorkspaceController } from "./useFileWorkspace";
import { useFileDrop } from "./useFileDrop";

export type FileIntakeProps = Readonly<{
  headingRef: RefObject<HTMLHeadingElement | null>;
  onFilesSelected: (files: readonly File[]) => void;
  workspace: FileWorkspaceController;
}>;

/** The landing area: files can be dropped anywhere on it, or chosen. */
export function FileIntake({
  headingRef,
  onFilesSelected,
  workspace,
}: FileIntakeProps) {
  const { dropTargetProps, isDraggingFiles } = useFileDrop(onFilesSelected);

  return (
    <div className="landing" id="home" {...dropTargetProps}>
      <div className="landing__inner">
        <div
          className={`file-intake${
            isDraggingFiles ? " file-intake--drag-active" : ""
          }`}
        >
          <h1 ref={headingRef} tabIndex={-1}>
            Drop your files. <span>We&rsquo;ll show you what you can do.</span>
          </h1>
          <FileChooserButton
            inputId="workspace-file-input"
            label="Choose files"
            onFilesSelected={onFilesSelected}
          />
          <p className="file-intake__hint" role="status">
            {workspace.isReading
              ? "Opening your files on this device..."
              : "Works with PDFs, one or several at once."}
          </p>
        </div>
        <FileProblems workspace={workspace} />
        <PrivacyNote>
          Your files are not uploaded to a LocalFiles server. No account is
          required.
        </PrivacyNote>
      </div>
    </div>
  );
}

export type FileChooserButtonProps = Readonly<{
  inputId: string;
  isSecondary?: boolean;
  label: string;
  onFilesSelected: (files: readonly File[]) => void;
}>;

export function FileChooserButton({
  inputId,
  isSecondary = false,
  label,
  onFilesSelected,
}: FileChooserButtonProps) {
  return (
    <label
      className={`file-chooser${isSecondary ? " file-chooser--secondary" : ""}`}
      htmlFor={inputId}
    >
      {label}
      <input
        accept="application/pdf,.pdf"
        className="visually-hidden"
        id={inputId}
        multiple
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);

          // Lets the same file be chosen again after it was removed.
          event.currentTarget.value = "";

          if (files.length > 0) {
            onFilesSelected(files);
          }
        }}
        type="file"
      />
    </label>
  );
}

export function FileProblems({
  workspace,
}: Readonly<{ workspace: FileWorkspaceController }>) {
  if (workspace.problems.length === 0) {
    return null;
  }

  return (
    <div className="error-list file-problems" role="alert">
      <div>
        {workspace.problems.map((problem, index) => (
          <p key={`${index}:${problem}`}>{problem}</p>
        ))}
      </div>
      <button
        className="button-secondary"
        onClick={workspace.dismissProblems}
        type="button"
      >
        Dismiss
      </button>
    </div>
  );
}
