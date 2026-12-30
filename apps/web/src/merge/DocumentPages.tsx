import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";

import { Icon } from "../icons";
import type { OpenPreview } from "../pageGrid/openLocalPreview";
import { PageGridFrame } from "../pageGrid/PageGridFrame";
import { clamp, smallTileSize } from "../pageGrid/pageGridLayout";
import { MagnifyButton, usePageMagnifier } from "../pageGrid/PageMagnifier";
import { PagePicture } from "../pageGrid/PagePicture";
import { usePageGrid } from "../pageGrid/usePageGrid";
import { usePageThumbnails } from "../pageGrid/usePageThumbnails";

export type DocumentPagesProps = Readonly<{
  file: File;
  id: string;
  /** Kept, but out of the way, while the order is changed by dragging. */
  isHidden: boolean;
  /** Whether the tool is on screen. */
  isOpen: boolean;
  name: string;
  onHide: () => void;
  onSizeStepChange: (step: number) => void;
  openPreview: OpenPreview;
  pageCount: number;
  sizeStep: number;
}>;

/** All pages of one PDF, to look at. Nothing here changes what is merged. */
export function DocumentPages({
  file,
  id,
  isHidden,
  isOpen,
  name,
  onHide,
  onSizeStepChange,
  openPreview,
  pageCount,
  sizeStep,
}: DocumentPagesProps) {
  const gridRef = useRef<HTMLUListElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isUnavailable, setIsUnavailable] = useState(false);
  const pageNumbers = useMemo(
    () => Array.from({ length: pageCount }, (_, index) => index + 1),
    [pageCount],
  );
  const thumbnails = usePageThumbnails({
    file,
    isOpen,
    onFailed: () => setIsUnavailable(true),
    onOpened: (_file, preview) => {
      // Pages that the merged PDF will not have must not be shown as if it had.
      const isSame = preview.pageCount === pageCount;

      setIsUnavailable(!isSame);

      return isSame;
    },
    openPreview,
  });
  const { getShownIndexes, isMeasured, layout } = usePageGrid({
    activeIndex,
    gridRef,
    pageNumbers,
    sizeStep,
    thumbnails,
  });
  const { columns, columnStep, rowStep, tileSize } = layout;
  const { magnifier, magnify } = usePageMagnifier(thumbnails);

  function onKeyDown(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowDown: columns,
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      End: pageCount,
      Home: -pageCount,
      PageDown: columns * 3,
      PageUp: -columns * 3,
    };
    const step = steps[event.key];

    if (
      step !== undefined &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      setFocusedIndex(clamp(activeIndex + step, 0, pageCount - 1));
    }
  }

  function setFocusedIndex(index: number) {
    // The page may exist only once it is the active one.
    flushSync(() => setActiveIndex(index));
    gridRef.current
      ?.querySelector<HTMLElement>('button[tabindex="0"]')
      ?.focus();
  }

  return (
    <div className="merge-pages" hidden={isHidden} id={id}>
      <button
        aria-controls={id}
        aria-expanded="true"
        aria-label={`Hide pages of ${name}`}
        className="merge-pages__hide"
        data-control="pages"
        onClick={onHide}
        type="button"
      >
        <Icon name="up" />
        Hide pages
      </button>
      {isUnavailable ? (
        <p className="organize-note" role="status">
          The pages of this PDF cannot be shown. You can still merge it.
        </p>
      ) : (
        <PageGridFrame layout={layout} onSizeStepChange={onSizeStepChange}>
          <ul
            aria-label={`Pages of ${name}`}
            className="page-grid"
            onKeyDown={onKeyDown}
            ref={gridRef}
            style={{ height: layout.height }}
          >
            {!isMeasured
              ? null
              : getShownIndexes([activeIndex]).map((index) => (
                  <li
                    aria-posinset={index + 1}
                    aria-setsize={pageCount}
                    className={`page-tile page-tile--view-only${
                      tileSize < smallTileSize ? " page-tile--small" : ""
                    }`}
                    data-view-page={index + 1}
                    key={index}
                    onFocus={() => setActiveIndex(index)}
                    style={{
                      transform: `translate(${(index % columns) * columnStep}px, ${
                        Math.floor(index / columns) * rowStep
                      }px)`,
                      width: tileSize,
                    }}
                  >
                    <div
                      className="page-tile__page"
                      style={{ height: tileSize }}
                    >
                      <PagePicture
                        pageNumber={index + 1}
                        thumbnails={thumbnails}
                        turn={0}
                      />
                    </div>
                    <MagnifyButton
                      onMagnify={magnify}
                      page={{
                        label: `Page ${index + 1}`,
                        pageNumber: index + 1,
                      }}
                      tabIndex={index === activeIndex ? 0 : -1}
                    />
                    <p aria-hidden="true" className="page-tile__caption">
                      {index + 1}
                    </p>
                  </li>
                ))}
          </ul>
          {magnifier}
        </PageGridFrame>
      )}
    </div>
  );
}
