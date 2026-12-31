import { useEffect, useEffectEvent, useMemo, useRef } from "react";

/** Files the user already selected, offered to a tool so it need not ask again. */
export type CarriedFiles = Readonly<{
  /** Every file in the workspace, including those still being opened. */
  available: readonly File[];
  /** The files this tool should work on. Empty while the user has to choose. */
  files: readonly File[];
  /** Whether some of the available files are still being opened. */
  isOpening: boolean;
  /** Whether this is the tool the user has open. */
  isOpen: boolean;
}>;

/** A file selected in a tool. It has metadata once the tool has opened it. */
export type ToolFile = Readonly<{
  file: File;
  metadata?: Readonly<{ pageCount: number }>;
}>;

/**
 * Called when the files chosen in a tool's own picker change. That is when the
 * user selects them, not when they have been opened, so that a slow file cannot
 * be mistaken for a new selection. It is called again once they are opened.
 */
export type FilesPickedHandler = (
  picked: Readonly<{
    files: readonly ToolFile[];
    previousFiles: readonly File[];
    /** What the tool is telling the user about files it could not use. */
    problems: readonly string[];
  }>,
) => void;

export type UseCarriedFilesOptions = Readonly<{
  carried: CarriedFiles | undefined;
  onFilesPicked?: FilesPickedHandler;
  problems: readonly string[];
  /**
   * The files selected in the tool, including those still being opened. Keep the
   * array the same until they change.
   */
  toolFiles: readonly ToolFile[];
  receiveFiles: (files: readonly File[]) => void;
}>;

/**
 * Keeps a tool in step with the files carried into it.
 *
 * `receiveFiles` is called only when the files the tool should hold change, so
 * leaving a tool and returning with the same files keeps its settings and
 * results. It is called with no files once the carried files are cleared.
 */
export function useCarriedFiles({
  carried,
  onFilesPicked,
  problems,
  toolFiles,
  receiveFiles,
}: UseCarriedFilesOptions): void {
  const heldFiles = useRef<readonly File[]>([]);
  const wasCarried = useRef(false);
  const onReceiveFiles = useEffectEvent(receiveFiles);
  const onPickFiles = useEffectEvent((previousFiles: readonly File[]) => {
    onFilesPicked?.({ files: toolFiles, previousFiles, problems });
  });

  useEffect(() => {
    if (carried === undefined && !wasCarried.current) {
      const previousFiles = heldFiles.current;

      heldFiles.current = toolFiles.map(({ file }) => file);
      onPickFiles(previousFiles);
      return;
    }

    wasCarried.current = carried !== undefined;

    const nextFiles = getFilesToHold(heldFiles.current, carried);

    if (!hasSameFiles(heldFiles.current, nextFiles)) {
      heldFiles.current = nextFiles;
      onReceiveFiles(nextFiles);
    }
  }, [carried, toolFiles]);
}

/** The selection of a tool that works on one PDF, as `useCarriedFiles` needs it. */
export function useSingleToolFile(
  openedFile: ToolFile | undefined,
  readingFile: File | undefined,
): readonly ToolFile[] {
  return useMemo(() => {
    if (readingFile !== undefined) {
      return [{ file: readingFile }];
    }

    return openedFile === undefined ? [] : [openedFile];
  }, [openedFile, readingFile]);
}

export function getFilesToHold(
  heldFiles: readonly File[],
  carried: CarriedFiles | undefined,
): readonly File[] {
  if (carried === undefined) {
    return [];
  }

  if (carried.isOpen && carried.files.length > 0) {
    return carried.files;
  }

  return heldFiles.filter((file) => carried.available.includes(file));
}

/**
 * Whether a tool still holds a file although the user has chosen another one. It is
 * given that one only after it has rendered, and until then the page already names it.
 * So nothing of the old file may be shown, or used, as soon as this is true.
 */
export function isReplacedFile(
  heldFile: File | undefined,
  carried: CarriedFiles | undefined,
): boolean {
  return (
    heldFile !== undefined &&
    carried?.isOpen === true &&
    carried.files.length > 0 &&
    !carried.files.includes(heldFile)
  );
}

/**
 * The same for a tool that works on several files: whether it still holds one that is no
 * longer chosen, or has not received one that is. A file that it received but could not
 * open is not held, and changes nothing.
 */
export function hasReplacedFiles(
  heldFiles: readonly ToolFile[],
  receivedFiles: readonly File[],
  carried: CarriedFiles | undefined,
): boolean {
  return (
    heldFiles.some(({ file }) => isReplacedFile(file, carried)) ||
    (carried?.isOpen === true &&
      carried.files.some((file) => !receivedFiles.includes(file)))
  );
}

// Order is ignored: a tool may let the user arrange its files.
function hasSameFiles(left: readonly File[], right: readonly File[]): boolean {
  return (
    left.length === right.length && left.every((file) => right.includes(file))
  );
}
