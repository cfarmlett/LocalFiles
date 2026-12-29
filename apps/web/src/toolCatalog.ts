export type ToolId =
  | "organize"
  | "split"
  | "merge"
  | "reorder"
  | "rotate"
  | "delete"
  | "metadata";

export type Tool = Readonly<{
  id: ToolId;
  label: string;
  /** What the tool does, in the words shown when it is suggested. */
  summary: string;
  /** Whether the tool works on one PDF or combines several. */
  accepts: "one" | "several";
  /** Fewest pages for which the tool can do something useful. */
  minimumPages: number;
}>;

export const tools: readonly Tool[] = [
  {
    id: "organize",
    label: "Organize Pages",
    summary: "See your pages. Reorder, rotate, and delete them together.",
    accepts: "one",
    minimumPages: 1,
  },
  {
    id: "split",
    label: "Split PDF",
    summary: "Turn pages or page ranges into separate PDFs.",
    accepts: "one",
    minimumPages: 2,
  },
  {
    id: "merge",
    label: "Merge PDF",
    summary: "Combine your PDFs into one, in the order you choose.",
    accepts: "several",
    minimumPages: 1,
  },
  {
    id: "reorder",
    label: "Reorder Pages",
    summary: "Move pages into a different order.",
    accepts: "one",
    minimumPages: 2,
  },
  {
    id: "rotate",
    label: "Rotate Pages",
    summary: "Turn individual pages left or right.",
    accepts: "one",
    minimumPages: 1,
  },
  {
    id: "delete",
    label: "Delete Pages",
    summary: "Make a copy without the pages you mark.",
    accepts: "one",
    minimumPages: 2,
  },
  {
    id: "metadata",
    label: "Remove Metadata",
    summary: "Clear standard fields such as title and author.",
    accepts: "one",
    minimumPages: 1,
  },
];
