import { useEffect, useRef, useState, type RefObject } from "react";

import type { OpenPreview } from "../pageGrid/openLocalPreview";
import { getPictureSize, ThumbnailStore } from "../pageGrid/thumbnailStore";
import { createCoverSource, type CoveredFile } from "./coverSource";
import type { MergeOrder } from "./mergeSession";

export type UseCoversOptions = Readonly<{
  files: MergeOrder;
  /** The pictures are kept only while this is true. */
  isOpen: boolean;
  /** Has an element with `data-document` for each PDF. */
  listRef: RefObject<HTMLElement | null>;
  openPreview: OpenPreview;
}>;

/** The longer side of a cover in the list. */
const coverSize = 88;
/** A little is drawn before it is scrolled into view. */
const viewMargin = "240px 0px";

const coverNumbers = new WeakMap<File, number>();
let lastCoverNumber = 0;

/** A number that a PDF keeps in every order, also when the tool is reset. */
export function getCoverNumber(file: File): number {
  const number = coverNumbers.get(file) ?? (lastCoverNumber += 1);

  coverNumbers.set(file, number);

  return number;
}

/** Pictures of the first pages of those PDFs in the list that are on screen. */
export function useCovers({
  files,
  isOpen,
  listRef,
  openPreview,
}: UseCoversOptions): ThumbnailStore | undefined {
  const [covers, setCovers] = useState<ThumbnailStore>();
  const covered = useRef<ReadonlyMap<number, CoveredFile>>(new Map());

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const store = new ThumbnailStore(
      createCoverSource((number) => covered.current.get(number), openPreview),
    );

    setCovers(store);

    return () => {
      store.destroy();
      setCovers(undefined);
    };
  }, [isOpen, openPreview]);

  useEffect(() => {
    const list = listRef.current;
    const previous = covered.current;

    covered.current = new Map(
      files.map(({ file, metadata }) => [
        getCoverNumber(file),
        { file, pageCount: metadata?.pageCount },
      ]),
    );

    if (covers === undefined || list === null) {
      return;
    }

    for (const number of previous.keys()) {
      if (!covered.current.has(number)) {
        covers.discard(number);
      }
    }

    const numbers = new Map(
      files.map(({ file, id }) => [id, getCoverNumber(file)]),
    );
    const inView = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          const { document: id = "" } = (target as HTMLElement).dataset;

          if (isIntersecting) {
            inView.add(id);
          } else {
            inView.delete(id);
          }
        }

        covers.show(
          files.flatMap(({ id }) => (inView.has(id) ? [numbers.get(id)!] : [])),
          getPictureSize(coverSize),
        );
      },
      { rootMargin: viewMargin },
    );

    list
      .querySelectorAll("[data-document]")
      .forEach((element) => observer.observe(element));

    return () => observer.disconnect();
  }, [covers, files, listRef]);

  return covers;
}
