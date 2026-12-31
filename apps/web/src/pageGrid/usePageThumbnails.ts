import { useEffect, useEffectEvent, useState } from "react";

import type { PdfPreview } from "@localfiles/pdf/preview";

import type { OpenPreview } from "./openLocalPreview";
import { ThumbnailStore } from "./thumbnailStore";

export type UsePageThumbnailsOptions = Readonly<{
  file: File | undefined;
  /** The document and its pictures are kept only while this is true. */
  isOpen: boolean;
  onFailed: (file: File, error: unknown) => void;
  /** Says whether these are the pages that the tool works with. */
  onOpened: (file: File, preview: PdfPreview) => boolean;
  openPreview: OpenPreview;
}>;

/** Pictures of the pages of the PDF, as long as its tool is on screen. */
export function usePageThumbnails({
  file,
  isOpen,
  onFailed,
  onOpened,
  openPreview,
}: UsePageThumbnailsOptions): ThumbnailStore | undefined {
  const [thumbnails, setThumbnails] = useState<ThumbnailStore>();
  // Another file can be chosen a moment before the opening of this one is cancelled.
  const accept = useEffectEvent(
    (opened: File, preview: PdfPreview) =>
      opened === file && onOpened(opened, preview),
  );
  const fail = useEffectEvent((failed: File, error: unknown) => {
    if (failed === file) {
      onFailed(failed, error);
    }
  });

  useEffect(() => {
    if (file === undefined || !isOpen) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let store: ThumbnailStore | undefined;

    openPreview(file, signal).then(
      (preview) => {
        if (signal.aborted || !accept(file, preview)) {
          void preview.destroy();
          return;
        }

        store = new ThumbnailStore(preview);
        setThumbnails(store);
      },
      (error) => {
        if (!signal.aborted) {
          fail(file, error);
        }
      },
    );

    return () => {
      controller.abort();
      store?.destroy();
      setThumbnails(undefined);
    };
  }, [file, isOpen, openPreview]);

  return thumbnails;
}
