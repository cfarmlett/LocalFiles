import { useMemo, useReducer } from "react";

import {
  LocalPdfAdapter,
  PdfProcessingError,
  type PdfAdapter,
} from "@localfiles/pdf";

import type { ToolFile } from "./carriedFiles";
import {
  emptyFileWorkspace,
  fileWorkspaceReducer,
  getReadyFiles,
  type ReadResult,
  type WorkspaceFile,
} from "./fileWorkspace";
import { createItemId } from "./itemId";
import {
  sortFilesByNaturalFilename,
  unsupportedFilesMessage,
  validatePdfFile,
} from "./mergeWorkflow";

const defaultAdapter = new LocalPdfAdapter();

/**
 * Holds the files a user brings to the page before choosing a tool.
 *
 * Only browser `File` handles and page counts are kept, in memory. Each tool
 * reads the file again when it is opened, through its own existing workflow.
 */
export function useFileWorkspace(adapter: PdfAdapter = defaultAdapter) {
  const [workspace, dispatch] = useReducer(
    fileWorkspaceReducer,
    emptyFileWorkspace,
  );
  const readyFiles = useMemo(() => getReadyFiles(workspace), [workspace]);

  function addFiles(selectedFiles: readonly File[]) {
    const pdfFiles = selectedFiles.filter(
      (file) => validatePdfFile(file).valid,
    );
    const problems =
      pdfFiles.length < selectedFiles.length ? [unsupportedFilesMessage] : [];

    return openFiles(
      sortFilesByNaturalFilename(pdfFiles).map((file) => ({ file })),
      { problems },
    );
  }

  /**
   * Brings the workspace in line with a tool's own picker: files the tool let go
   * of are removed, and new ones are added.
   */
  function addToolFiles(
    toolFiles: readonly ToolFile[],
    {
      isChoice = false,
      previousFiles = [],
      problems = [],
    }: Readonly<{
      isChoice?: boolean;
      previousFiles?: readonly File[];
      problems?: readonly string[];
    }> = {},
  ) {
    const newFiles = toolFiles.filter(
      ({ file }) => !workspace.files.some((item) => item.file === file),
    );
    const replacedFiles = previousFiles.filter(
      (previousFile) => !toolFiles.some(({ file }) => file === previousFile),
    );

    if (newFiles.length === 0 && replacedFiles.length === 0) {
      return;
    }

    return openFiles(newFiles, { isChoice, problems, replacedFiles });
  }

  // The files join the workspace at once, in the order the user selected them.
  // Reading only fills in their page counts, so it never decides which files are
  // selected: results for files that were removed meanwhile are ignored.
  async function openFiles(
    addedFiles: readonly ToolFile[],
    {
      isChoice = false,
      problems,
      replacedFiles,
    }: Readonly<{
      isChoice?: boolean;
      problems: readonly string[];
      replacedFiles?: readonly File[];
    }>,
  ) {
    const files = addedFiles.map<WorkspaceFile>(({ file, metadata }) => ({
      id: createItemId(),
      file,
      pageCount: metadata?.pageCount,
    }));

    dispatch({
      type: "add",
      files,
      problems,
      replacedFiles,
      chosenFileId: isChoice ? files[0]?.id : undefined,
    });

    const results: ReadResult[] = [];

    for (const { id, file, pageCount } of files) {
      if (pageCount !== undefined) {
        continue;
      }

      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const metadata = await adapter.readMetadata(bytes);

        results.push({ id, pageCount: metadata.pageCount });
      } catch (error) {
        results.push({
          id,
          problem: getReadProblem(file.name, error),
        });
      }
    }

    if (results.length > 0) {
      dispatch({ type: "finish-reading", results });
    }
  }

  return {
    addFiles,
    addToolFiles,
    chosenFileId: workspace.chosenFileId,
    chooseFile: (id: string | undefined) => dispatch({ type: "choose", id }),
    clear: () => dispatch({ type: "clear" }),
    dismissProblems: () => dispatch({ type: "dismiss-problems" }),
    files: workspace.files,
    isReading: readyFiles.length < workspace.files.length,
    problems: workspace.problems,
    readyFiles,
    removeFile: (id: string) => dispatch({ type: "remove", id }),
  };
}

function getReadProblem(filename: string, error: unknown): string {
  return error instanceof PdfProcessingError &&
    error.code === "encrypted-document"
    ? `${filename} is password-protected. Password-protected PDFs are not supported yet.`
    : `${filename} could not be read. It may be damaged or unsupported.`;
}

export type FileWorkspaceController = ReturnType<typeof useFileWorkspace>;
