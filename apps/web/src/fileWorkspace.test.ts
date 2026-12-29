import { describe, expect, it } from "vitest";

import {
  emptyFileWorkspace,
  fileWorkspaceReducer,
  getFilesForTool,
  getReadyFiles,
  getToolOptions,
  type FileWorkspace,
  type FileWorkspaceAction,
  type ReadyWorkspaceFile,
} from "./fileWorkspace";
import { tools, type Tool, type ToolId } from "./toolCatalog";

function readyFile(id: string, pageCount: number): ReadyWorkspaceFile {
  return { id, file: new File([], `${id}.pdf`), pageCount };
}

function getTool(id: ToolId): Tool {
  const tool = tools.find((candidate) => candidate.id === id);

  if (tool === undefined) {
    throw new Error(`Unknown tool: ${id}`);
  }

  return tool;
}

function ids(options: readonly Tool[]): ToolId[] {
  return options.map((tool) => tool.id);
}

function reduce(...actions: FileWorkspaceAction[]): FileWorkspace {
  return actions.reduce(fileWorkspaceReducer, emptyFileWorkspace);
}

describe("getToolOptions", () => {
  it("offers nothing without files", () => {
    expect(getToolOptions([])).toEqual({
      ready: [],
      needsChoice: [],
      needsMorePages: [],
      needsMoreFiles: [],
    });
  });

  it("offers every single-PDF tool for one PDF with several pages", () => {
    const options = getToolOptions([readyFile("report", 3)]);

    expect(ids(options.ready)).toEqual([
      "organize",
      "split",
      "reorder",
      "rotate",
      "delete",
      "metadata",
    ]);
    expect(ids(options.needsMoreFiles)).toEqual(["merge"]);
    expect(options.needsMorePages).toEqual([]);
  });

  it("does not offer tools that cannot change a one-page PDF", () => {
    const options = getToolOptions([readyFile("cover", 1)]);

    expect(ids(options.ready)).toEqual(["organize", "rotate", "metadata"]);
    expect(ids(options.needsMorePages)).toEqual(["split", "reorder", "delete"]);
  });

  it("offers Merge for several PDFs and a choice for single-PDF tools", () => {
    const options = getToolOptions([readyFile("a", 1), readyFile("b", 4)]);

    expect(ids(options.ready)).toEqual(["merge"]);
    expect(ids(options.needsChoice)).toEqual([
      "organize",
      "split",
      "reorder",
      "rotate",
      "delete",
      "metadata",
    ]);
  });
});

describe("getFilesForTool", () => {
  const first = readyFile("first", 3);
  const second = readyFile("second", 1);

  it("gives Merge every file", () => {
    expect(getFilesForTool(getTool("merge"), [first, second], "first")).toEqual(
      [first, second],
    );
  });

  it("uses the only file, even when the tool was not suggested for it", () => {
    expect(getFilesForTool(getTool("split"), [second], undefined)).toEqual([
      second,
    ]);
  });

  it("never picks one of several files for the user", () => {
    expect(
      getFilesForTool(getTool("rotate"), [first, second], undefined),
    ).toEqual([]);
    expect(
      getFilesForTool(getTool("rotate"), [first, second], "second"),
    ).toEqual([second]);
  });

  it("does not use another file while the chosen one is being opened", () => {
    expect(getFilesForTool(getTool("rotate"), [first], "opening")).toEqual([]);
    expect(getFilesForTool(getTool("merge"), [first], "opening")).toEqual([
      first,
    ]);
  });

  it("asks again when the chosen file is too short for the tool", () => {
    expect(
      getFilesForTool(getTool("delete"), [first, second], "second"),
    ).toEqual([]);
  });
});

describe("fileWorkspaceReducer", () => {
  const files = ["a", "b"].map((id) => ({ id, file: new File([], id) }));

  it("keeps readable files and explains the others", () => {
    const workspace = reduce(
      { type: "add", files, problems: ["notes.txt is not a PDF file."] },
      {
        type: "finish-reading",
        results: [
          { id: "a", pageCount: 2 },
          { id: "b", problem: "b could not be read." },
        ],
      },
    );

    expect(getReadyFiles(workspace).map((file) => file.id)).toEqual(["a"]);
    expect(workspace.files).toHaveLength(1);
    expect(workspace.problems).toEqual([
      "notes.txt is not a PDF file.",
      "b could not be read.",
    ]);
  });

  it("ignores results that arrive after the files were cleared", () => {
    expect(
      reduce(
        { type: "add", files, problems: [] },
        { type: "clear" },
        { type: "finish-reading", results: [{ id: "a", pageCount: 2 }] },
      ),
    ).toEqual(emptyFileWorkspace);
  });

  it("keeps the selection order whichever file is opened first", () => {
    const [a, b] = files;
    const workspace = reduce(
      { type: "add", files: [a], problems: [] },
      { type: "add", files: [b], problems: [], chosenFileId: "b" },
      { type: "finish-reading", results: [{ id: "b", pageCount: 1 }] },
      { type: "finish-reading", results: [{ id: "a", pageCount: 2 }] },
    );

    expect(getReadyFiles(workspace).map((file) => file.id)).toEqual(["a", "b"]);
    expect(workspace.chosenFileId).toBe("b");
  });

  it("does not bring back a file replaced while it was being opened", () => {
    const [a, b] = files;
    const workspace = reduce(
      { type: "add", files: [a], problems: [], chosenFileId: "a" },
      { type: "add", files: [b], problems: [], replacedFiles: [a.file] },
      { type: "finish-reading", results: [{ id: "a", pageCount: 2 }] },
    );

    expect(workspace.files).toEqual([b]);
    expect(workspace.chosenFileId).toBeUndefined();
  });

  it("forgets the chosen file when it cannot be opened", () => {
    expect(
      reduce(
        { type: "add", files, problems: [], chosenFileId: "b" },
        {
          type: "finish-reading",
          results: [
            { id: "a", pageCount: 2 },
            { id: "b", problem: "b could not be read." },
          ],
        },
      ).chosenFileId,
    ).toBeUndefined();
  });

  it("forgets the chosen file only when that file is removed", () => {
    const chosen = [
      { type: "add", files, problems: [] },
      { type: "choose", id: "a" },
    ] as const;

    expect(reduce(...chosen, { type: "remove", id: "b" }).chosenFileId).toBe(
      "a",
    );
    expect(
      reduce(...chosen, { type: "remove", id: "a" }).chosenFileId,
    ).toBeUndefined();
  });
});
