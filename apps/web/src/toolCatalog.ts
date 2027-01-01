export type ToolId = "organize" | "split" | "merge" | "metadata" | "inspect";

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
    id: "metadata",
    label: "Remove Metadata",
    summary: "Clear standard fields such as title and author.",
    accepts: "one",
    minimumPages: 1,
  },
  {
    id: "inspect",
    label: "Inspect PDF",
    summary: "See what a PDF contains, including what its pages do not show.",
    accepts: "one",
    minimumPages: 1,
  },
];
