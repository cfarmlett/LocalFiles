import type { RefObject } from "react";

import { FileChooserButton, FileProblems } from "./FileIntake";
import { formatCount, getToolOptions } from "./fileWorkspace";
import type { Tool } from "./toolCatalog";
import type { FileWorkspaceController } from "./useFileWorkspace";

export type FileDiscoveryProps = Readonly<{
  headingRef: RefObject<HTMLHeadingElement | null>;
  onClearFiles: () => void;
  workspace: FileWorkspaceController;
}>;

/** Shows the selected files and the tools that can work on them. */
export function FileDiscovery({
  headingRef,
  onClearFiles,
  workspace,
}: FileDiscoveryProps) {
  const { readyFiles } = workspace;
  const { needsChoice, needsMoreFiles, needsMorePages, ready } =
    getToolOptions(readyFiles);
  const selection =
    readyFiles.length === 1 ? "this PDF" : `these ${readyFiles.length} PDFs`;

  return (
    <div className="workspace" id="home">
      <section aria-labelledby="workspace-files-title">
        <div className="workspace__header">
          <h2 id="workspace-files-title">
            Your {readyFiles.length === 1 ? "file" : "files"}
          </h2>
          <div className="workspace__actions">
            <FileChooserButton
              inputId="workspace-file-input"
              isSecondary
              label="Add files"
              onFilesSelected={(files) => {
                void workspace.addFiles(files);
              }}
            />
            <button
              className="button-secondary"
              onClick={onClearFiles}
              type="button"
            >
              Clear files
            </button>
          </div>
        </div>
        <ul className="workspace-files">
          {readyFiles.map((file) => (
            <li key={file.id}>
              <span className="workspace-files__name">{file.file.name}</span>
              <span className="workspace-files__pages">
                {formatCount(file.pageCount, "page")}
              </span>
              <button
                aria-label={`Remove ${file.file.name}`}
                className="button-secondary"
                onClick={() => {
                  workspace.removeFile(file.id);
                  headingRef.current?.focus({ preventScroll: true });
                }}
                type="button"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
        <p className="workspace__status" role="status">
          {workspace.isReading ? "Opening your files on this device..." : ""}
        </p>
        <FileProblems workspace={workspace} />
      </section>

      <section aria-labelledby="workspace-title">
        <h1 id="workspace-title" ref={headingRef} tabIndex={-1}>
          What you can do with {selection}
        </h1>
        <ul className="tool-options">
          {ready.map((tool) => (
            <ToolOption key={tool.id} tool={tool} />
          ))}
        </ul>
        {needsChoice.length > 0 ? (
          <>
            <h2 className="tool-options__title">
              Or work on one PDF at a time
            </h2>
            <p className="tool-options__copy">
              Open a tool, then pick which PDF to use.
            </p>
            <ul className="tool-options tool-options--compact">
              {needsChoice.map((tool) => (
                <ToolOption isCompact key={tool.id} tool={tool} />
              ))}
            </ul>
          </>
        ) : null}
        {needsMoreFiles.length > 0 ? (
          <p className="tool-options__copy">
            Add another PDF to use {listLabels(needsMoreFiles)}.
          </p>
        ) : null}
        {needsMorePages.length > 0 ? (
          <p className="tool-options__copy">
            {listLabels(needsMorePages)} need a PDF with more than one page.
          </p>
        ) : null}
      </section>
    </div>
  );
}

function ToolOption({
  isCompact = false,
  tool,
}: Readonly<{ isCompact?: boolean; tool: Tool }>) {
  return (
    <li>
      <a className="tool-option" href={`#${tool.id}`}>
        <strong>{tool.label}</strong>
        {isCompact ? null : <span>{tool.summary}</span>}
      </a>
    </li>
  );
}

function listLabels(tools: readonly Tool[]): string {
  const labels = tools.map((tool) => tool.label);

  return labels.length < 2
    ? labels.join("")
    : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}
