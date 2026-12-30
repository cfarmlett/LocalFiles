import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";

import "./pageGrid.css";
import type { ThumbnailStore } from "./thumbnailStore";

export type PagePictureProps = Readonly<{
  pageNumber: number;
  thumbnails: ThumbnailStore | undefined;
  turn: number;
}>;

export const PagePicture = memo(function PagePicture({
  pageNumber,
  thumbnails,
  turn,
}: PagePictureProps) {
  const holderRef = useRef<HTMLSpanElement>(null);
  const thumbnail = useThumbnail(thumbnails, pageNumber);
  const canvas = thumbnail?.status === "ready" ? thumbnail.canvas : undefined;

  useLayoutEffect(() => {
    canvas?.classList.toggle(
      "page-picture__wide",
      canvas.width > canvas.height,
    );
    holderRef.current?.replaceChildren(
      ...(canvas === undefined ? [] : [canvas]),
    );
  }, [canvas]);

  // The tile is square, so a page that fits it fits it at every quarter turn.
  return (
    <span className="page-picture" style={{ transform: `rotate(${turn}deg)` }}>
      <span
        className="page-picture__canvas"
        hidden={canvas === undefined}
        ref={holderRef}
      />
      {canvas !== undefined ? null : (
        <span className="page-picture__blank">
          {thumbnail?.status === "failed" ? "No preview" : ""}
        </span>
      )}
    </span>
  );
});

function useThumbnail(
  thumbnails: ThumbnailStore | undefined,
  pageNumber: number,
) {
  const subscribe = useCallback(
    (listener: () => void) =>
      thumbnails?.subscribe(pageNumber, listener) ?? (() => {}),
    [pageNumber, thumbnails],
  );

  return useSyncExternalStore(subscribe, () => thumbnails?.get(pageNumber));
}
