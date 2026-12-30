import { useEffect, useEffectEvent, useState } from "react";

import { getPictureSize, type OpenPreview } from "../organize/openLocalPreview";
import { ThumbnailStore } from "../organize/thumbnailStore";

export type UsePagePreviewOptions = Readonly<{
  file: File | undefined;
  /** The document and its pictures are kept only while this is true. */
  isOpen: boolean;
  onUnavailable: () => void;
  openPreview: OpenPreview;
  /** How many pages the PDF has for the library that will split it. */
  pageCount: number;
  /** The longest a page gets on screen. */
  tileSize: number;
}>;

/** Pictures of the pages of the PDF, if they can be shown. */
export function usePagePreview({
  file,
  isOpen,
  onUnavailable,
  openPreview,
  pageCount,
  tileSize,
}: UsePagePreviewOptions): ThumbnailStore | undefined {
  const [thumbnails, setThumbnails] = useState<ThumbnailStore>();
  const onFailed = useEffectEvent(onUnavailable);

  useEffect(() => {
    if (file === undefined || !isOpen) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let store: ThumbnailStore | undefined;

    openPreview(file, signal).then(
      (preview) => {
        // If the two libraries see different pages, a picture could stand for a
        // page that ends up in another file.
        const isUsable = preview.pageCount === pageCount;

        if (signal.aborted || !isUsable) {
          void preview.destroy();

          if (!signal.aborted) {
            onFailed();
          }

          return;
        }

        store = new ThumbnailStore(preview, {
          // Larger pictures need more memory, but fewer fit the screen.
          capacity: tileSize > 200 ? 60 : 160,
          maxSide: getPictureSize(tileSize),
        });
        setThumbnails(store);
      },
      () => {
        if (!signal.aborted) {
          onFailed();
        }
      },
    );

    return () => {
      controller.abort();
      store?.destroy();
      setThumbnails(undefined);
    };
  }, [file, isOpen, openPreview, pageCount, tileSize]);

  return thumbnails;
}
