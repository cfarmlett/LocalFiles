import type { RefObject } from "react";

import { FileChooserButton, FileProblems } from "./FileIntake";
import {
  formatCount,
  hasEnoughPages,
  type ReadyWorkspaceFile,
} from "./fileWorkspace";
import type { Tool } from "./toolCatalog";
import type { FileWorkspaceController } from "./useFileWorkspace";

export type CarriedFilesBarProps = Readonly<{
  headingRef: RefObject<HTMLHeadingElement | null>;
  onClearFiles: () => void;
  tool: Tool;
  toolFiles: readonly ReadyWorkspaceFile[];
  workspace: FileWorkspaceController;
}>;

/** Shows which files the open tool is using, and how to change that. */
export function CarriedFilesBar({
  headingRef,
  onClearFiles,
  tool,
  toolFiles,
  workspace,
}: CarriedFilesBarProps) {
  const { readyFiles } = workspace;
  const mustChoose = toolFiles.length === 0;
  const totalPages = toolFiles.reduce((sum, file) => sum + file.pageCount, 0);

  // The control that was used disappears, so focus moves to the heading, which
  // says which file is now in use.
  function chooseFile(id: string | undefined) {
    workspace.chooseFile(id);
    headingRef.current?.focus();
  }

  return (
    <div className="carried-files">
      <div className="carried-files__inner">
        <div className="carried-files__summary">
          <h1 ref={headingRef} tabIndex={-1}>
            {mustChoose
              ? `${tool.label} works on one PDF at a time`
              : `Using ${
                  toolFiles.length === 1
                    ? toolFiles[0].file.name
                    : `${toolFiles.length} PDFs`
                }`}
          </h1>
          <p>
            {mustChoose
              ? "Which one do you want to use?"
              : `${formatCount(totalPages, "page")}. Tools always start from the original ${
                  toolFiles.length === 1 ? "file" : "files"
                }.`}
          </p>
        </div>
        <div className="workspace__actions">
          <a className="button-link" href="#home">
            Other tools
          </a>
          {!mustChoose && toolFiles.length < readyFiles.length ? (
            <button
              className="button-secondary"
              onClick={() => chooseFile(undefined)}
              type="button"
            >
              Use a different PDF
            </button>
          ) : null}
          {tool.accepts === "several" ? (
            <FileChooserButton
              inputId="workspace-file-input"
              isSecondary
              label="Add files"
              onFilesSelected={(files) => {
                void workspace.addFiles(files);
              }}
            />
          ) : null}
          <button
            className="button-secondary"
            onClick={onClearFiles}
            type="button"
          >
            Clear files
          </button>
        </div>
        {mustChoose ? (
          <ul className="file-choices">
            {readyFiles.map((file) => (
              <li key={file.id}>
                <button
                  disabled={!hasEnoughPages(tool, file)}
                  onClick={() => chooseFile(file.id)}
                  type="button"
                >
                  <strong>{file.file.name}</strong>
                  <span>
                    {formatCount(file.pageCount, "page")}
                    {hasEnoughPages(tool, file) ? "" : ", needs more than one"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {workspace.isReading ? (
          <p className="workspace__status" role="status">
            Opening your files on this device...
          </p>
        ) : null}
        <FileProblems workspace={workspace} />
      </div>
    </div>
  );
}
