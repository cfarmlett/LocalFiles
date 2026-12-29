import { useRef, useState, type DragEvent } from "react";

import { isFileDrop } from "./PdfFilePicker";

/** Accepts files dropped anywhere on an element, ignoring other drags. */
export function useFileDrop(onFilesDropped: (files: readonly File[]) => void) {
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepth = useRef(0);

  function reset() {
    dragDepth.current = 0;
    setIsDraggingFiles(false);
  }

  return {
    isDraggingFiles,
    dropTargetProps: {
      onDragEnter(event: DragEvent) {
        if (isFileDrop(event.dataTransfer)) {
          event.preventDefault();
          dragDepth.current += 1;
          setIsDraggingFiles(true);
        }
      },
      onDragLeave(event: DragEvent) {
        if (isFileDrop(event.dataTransfer)) {
          dragDepth.current = Math.max(0, dragDepth.current - 1);

          if (dragDepth.current === 0) {
            setIsDraggingFiles(false);
          }
        }
      },
      onDragOver(event: DragEvent) {
        if (isFileDrop(event.dataTransfer)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }
      },
      onDrop(event: DragEvent) {
        if (isFileDrop(event.dataTransfer)) {
          event.preventDefault();
          reset();
          onFilesDropped(Array.from(event.dataTransfer.files));
        }
      },
    },
  };
}
