import { tools, type Tool } from "./toolCatalog";

export type WorkspaceFile = Readonly<{
  id: string;
  file: File;
  /** Undefined until the PDF has been opened successfully. */
  pageCount?: number;
}>;

export type ReadyWorkspaceFile = WorkspaceFile &
  Readonly<{
    pageCount: number;
  }>;

export type ReadResult = Readonly<
  { id: string; pageCount: number } | { id: string; problem: string }
>;

export type FileWorkspace = Readonly<{
  files: readonly WorkspaceFile[];
  /** The PDF chosen for tools that work on one PDF at a time. */
  chosenFileId?: string;
  problems: readonly string[];
}>;

export type FileWorkspaceAction =
  | Readonly<{
      type: "add";
      files: readonly WorkspaceFile[];
      problems: readonly string[];
      /** Files the added ones take the place of. */
      replacedFiles?: readonly File[];
      /** Set when the user picked one of the files for the open tool. */
      chosenFileId?: string;
    }>
  | Readonly<{ type: "finish-reading"; results: readonly ReadResult[] }>
  | Readonly<{ type: "choose"; id: string | undefined }>
  | Readonly<{ type: "remove"; id: string }>
  | Readonly<{ type: "dismiss-problems" }>
  | Readonly<{ type: "clear" }>;

export const emptyFileWorkspace: FileWorkspace = { files: [], problems: [] };

export function fileWorkspaceReducer(
  workspace: FileWorkspace,
  action: FileWorkspaceAction,
): FileWorkspace {
  switch (action.type) {
    case "add": {
      const keptFiles = workspace.files.filter(
        ({ file }) => !action.replacedFiles?.includes(file),
      );

      return {
        files: [...keptFiles, ...action.files],
        chosenFileId:
          action.chosenFileId ??
          getRemainingChoice(workspace.chosenFileId, keptFiles),
        problems: action.problems,
      };
    }
    case "finish-reading":
      return finishReading(workspace, action.results);
    case "choose":
      return { ...workspace, chosenFileId: action.id };
    case "remove":
      return {
        files: workspace.files.filter((file) => file.id !== action.id),
        chosenFileId:
          workspace.chosenFileId === action.id
            ? undefined
            : workspace.chosenFileId,
        problems: [],
      };
    case "dismiss-problems":
      return { ...workspace, problems: [] };
    case "clear":
      return emptyFileWorkspace;
  }
}

function finishReading(
  workspace: FileWorkspace,
  results: readonly ReadResult[],
): FileWorkspace {
  const resultsById = new Map(results.map((result) => [result.id, result]));
  const files: WorkspaceFile[] = [];
  const problems = [...workspace.problems];

  // Files removed while they were being read are no longer in the workspace, so
  // their results are ignored.
  for (const file of workspace.files) {
    const result = resultsById.get(file.id);

    if (result === undefined) {
      files.push(file);
    } else if ("problem" in result) {
      problems.push(result.problem);
    } else {
      files.push({ ...file, pageCount: result.pageCount });
    }
  }

  return {
    files,
    chosenFileId: getRemainingChoice(workspace.chosenFileId, files),
    problems,
  };
}

function getRemainingChoice(
  chosenFileId: string | undefined,
  files: readonly WorkspaceFile[],
): string | undefined {
  return files.some((file) => file.id === chosenFileId)
    ? chosenFileId
    : undefined;
}

export function getReadyFiles(
  workspace: FileWorkspace,
): readonly ReadyWorkspaceFile[] {
  return workspace.files.filter(
    (file): file is ReadyWorkspaceFile => file.pageCount !== undefined,
  );
}

export function hasEnoughPages(tool: Tool, file: ReadyWorkspaceFile): boolean {
  return file.pageCount >= tool.minimumPages;
}

export type ToolOptions = Readonly<{
  /** Tools that can use the whole selection as it is. */
  ready: readonly Tool[];
  /** Tools that can use one of the selected files, once the user picks it. */
  needsChoice: readonly Tool[];
  /** Tools that need more pages than any selected file has. */
  needsMorePages: readonly Tool[];
  /** Tools that need more files than are selected. */
  needsMoreFiles: readonly Tool[];
}>;

export function getToolOptions(
  files: readonly ReadyWorkspaceFile[],
): ToolOptions {
  const ready: Tool[] = [];
  const needsChoice: Tool[] = [];
  const needsMorePages: Tool[] = [];
  const needsMoreFiles: Tool[] = [];

  for (const tool of files.length === 0 ? [] : tools) {
    if (tool.accepts === "several") {
      (files.length > 1 ? ready : needsMoreFiles).push(tool);
    } else if (!files.some((file) => hasEnoughPages(tool, file))) {
      needsMorePages.push(tool);
    } else {
      (files.length > 1 ? needsChoice : ready).push(tool);
    }
  }

  return { ready, needsChoice, needsMorePages, needsMoreFiles };
}

/**
 * The files a tool should work on. An empty result means the user still has to
 * pick one: a tool that takes a single PDF never picks for them. It is also empty
 * while the PDF they picked is still being opened, so that another file which
 * happens to be ready first is not used in its place.
 */
export function getFilesForTool(
  tool: Tool,
  files: readonly ReadyWorkspaceFile[],
  chosenFileId: string | undefined,
): readonly ReadyWorkspaceFile[] {
  const isChoiceReady =
    chosenFileId === undefined || files.some(({ id }) => id === chosenFileId);

  if (tool.accepts === "several" || (files.length < 2 && isChoiceReady)) {
    return files;
  }

  return files.filter(
    (file) => file.id === chosenFileId && hasEnoughPages(tool, file),
  );
}

export function formatCount(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function formatSize(bytes: number): string {
  return bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}
