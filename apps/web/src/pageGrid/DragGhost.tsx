import { useLayoutEffect, useRef, type RefObject } from "react";

import "./pageGrid.css";
import type { ThumbnailStore } from "./thumbnailStore";

export type DragGhostProps = Readonly<{
  /** How many are dragged along with it, itself included. */
  count?: number;
  ghostRef: RefObject<HTMLDivElement | null>;
  label?: string;
  pageNumber: number;
  thumbnails: ThumbnailStore | undefined;
  turn?: number;
}>;

/** A small copy of what is dragged, which follows the pointer. */
export function DragGhost({
  count = 1,
  ghostRef,
  label,
  pageNumber,
  thumbnails,
  turn = 0,
}: DragGhostProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const thumbnail = thumbnails?.get(pageNumber);

    if (thumbnail?.status === "ready" && canvasRef.current !== null) {
      canvasRef.current.width = thumbnail.canvas.width;
      canvasRef.current.height = thumbnail.canvas.height;
      canvasRef.current.getContext("2d")?.drawImage(thumbnail.canvas, 0, 0);
    }
  }, [pageNumber, thumbnails]);

  return (
    <div
      aria-hidden="true"
      className={`page-ghost${count > 1 ? " page-ghost--several" : ""}`}
      ref={ghostRef}
    >
      <canvas
        height={0}
        ref={canvasRef}
        style={{ transform: `rotate(${turn}deg)` }}
        width={0}
      />
      {count > 1 ? <strong>{count}</strong> : null}
      {label === undefined ? null : <span>{label}</span>}
    </div>
  );
}
