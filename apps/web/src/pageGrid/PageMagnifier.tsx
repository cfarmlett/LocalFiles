import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { Icon } from "../icons";
import "./pageGrid.css";
import { releaseCanvas, type ThumbnailStore } from "./thumbnailStore";

export type MagnifiedPage = Readonly<{
  /** Such as "Page 3", as the grid calls it. */
  label: string;
  pageNumber: number;
  /** Degrees by which the grid shows the page turned. */
  turn?: number;
}>;

export type MagnifyPage = (page: MagnifiedPage) => void;

/**
 * Shows one page of a grid as large as the window allows. It only looks at the
 * document, so it needs nothing from the tool but its pictures, and it closes when
 * they go: with another file, or when the user leaves the tool.
 */
export function usePageMagnifier(
  thumbnails: ThumbnailStore | undefined,
): Readonly<{ magnifier: ReactNode; magnify: MagnifyPage }> {
  const [magnified, setMagnified] = useState<
    Readonly<{
      opening: number;
      page: MagnifiedPage;
      thumbnails: ThumbnailStore;
    }>
  >();
  const magnify = useCallback<MagnifyPage>(
    (page) => {
      if (thumbnails !== undefined) {
        setMagnified((previous) => ({
          opening: (previous?.opening ?? 0) + 1,
          page,
          thumbnails,
        }));
      }
    },
    [thumbnails],
  );

  return {
    magnifier:
      magnified === undefined || magnified.thumbnails !== thumbnails ? null : (
        // Browsers tell a little later that a dialog was closed. By then, it must
        // neither be used again nor close the next one.
        <PageMagnifier
          {...magnified.page}
          key={magnified.opening}
          onClose={() =>
            setMagnified((current) =>
              current === magnified ? undefined : current,
            )
          }
          thumbnails={thumbnails}
        />
      ),
    magnify,
  };
}

export type MagnifyButtonProps = Readonly<{
  onMagnify: MagnifyPage;
  page: MagnifiedPage;
  tabIndex: number;
}>;

/** Goes last into a page tile, beside the control that changes something. */
export function MagnifyButton({
  onMagnify,
  page,
  tabIndex,
}: MagnifyButtonProps) {
  return (
    <button
      aria-haspopup="dialog"
      aria-label={`Magnify ${page.label[0].toLowerCase()}${page.label.slice(1)}`}
      className="page-tile__magnify"
      onClick={() => onMagnify(page)}
      tabIndex={tabIndex}
      title="Magnify"
      type="button"
    >
      <span>
        <Icon name="magnify" />
      </span>
    </button>
  );
}

/** Keys that scroll. Except on a button, where the space bar presses it. */
const scrollKeys = new Set([
  " ",
  "ArrowDown",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
]);

type PageMagnifierProps = MagnifiedPage &
  Readonly<{ onClose: () => void; thumbnails: ThumbnailStore }>;

function PageMagnifier({
  label,
  onClose,
  pageNumber,
  thumbnails,
  turn = 0,
}: PageMagnifierProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [status, setStatus] = useState<"drawing" | "failed" | "ready">(
    "drawing",
  );
  const isSideways = turn % 180 !== 0;

  // The browser keeps the focus inside and gives it back when the dialog closes,
  // which has to happen before the dialog leaves the page.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;

    if (dialog === null) {
      return;
    }

    dialog.showModal();
    // React listens for these passively, which cannot stop the scrolling.
    dialog.addEventListener("wheel", keepStill, { passive: false });
    dialog.addEventListener("touchmove", keepStill, { passive: false });

    return () => {
      dialog.removeEventListener("wheel", keepStill);
      dialog.removeEventListener("touchmove", keepStill);
      dialog.close();
    };
  }, []);

  useEffect(() => {
    const stage = stageRef.current;

    if (stage === null) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let picture: HTMLCanvasElement | undefined;

    thumbnails
      .drawPage(pageNumber, {
        maxSide: getMagnifiedSize(stage, isSideways, thumbnails, pageNumber),
        signal,
      })
      .then(
        (canvas) => {
          if (signal.aborted) {
            releaseCanvas(canvas);
            return;
          }

          picture = canvas;
          stage.replaceChildren(canvas);
          setStatus("ready");
        },
        () => {
          if (!signal.aborted) {
            setStatus("failed");
          }
        },
      );

    return () => {
      controller.abort();

      if (picture !== undefined) {
        picture.remove();
        releaseCanvas(picture);
      }
    };
  }, [isSideways, pageNumber, thumbnails]);

  return (
    <dialog
      aria-labelledby={titleId}
      className="page-magnifier"
      onClick={(event) => {
        // Everything but the page itself closes it.
        if (!(event.target instanceof HTMLCanvasElement)) {
          event.currentTarget.close();
        }
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) {
          onClose();
        }
      }}
      onKeyDown={(event) => {
        // The keys of the tool do not apply here, and the page behind stays.
        event.stopPropagation();

        if (
          scrollKeys.has(event.key) &&
          (event.key !== " " || event.target === event.currentTarget)
        ) {
          event.preventDefault();
        }
      }}
      ref={dialogRef}
      tabIndex={-1}
    >
      <div className="page-magnifier__header">
        <p id={titleId}>{label}</p>
        <button aria-label="Close" title="Close" type="button">
          <Icon name="close" />
        </button>
      </div>
      <div
        aria-label={`${label}, magnified`}
        className={`page-magnifier__stage${
          isSideways ? " page-magnifier__stage--sideways" : ""
        }`}
        ref={stageRef}
        role="img"
        style={{ "--page-turn": `${turn}deg` } as CSSProperties}
      />
      {status === "ready" ? null : (
        <p className="page-magnifier__status" role="status">
          {status === "failed"
            ? "This page cannot be shown."
            : "Loading page..."}
        </p>
      )}
    </dialog>
  );
}

/** The page behind stays where it is. Zooming with two fingers is possible. */
function keepStill(event: WheelEvent | TouchEvent): void {
  const isZooming =
    event instanceof WheelEvent
      ? event.ctrlKey
      : event.touches.length > 1 || (window.visualViewport?.scale ?? 1) > 1;

  if (!isZooming && event.cancelable) {
    event.preventDefault();
  }
}

/**
 * The longer side of the picture in device pixels: sharp in the room there is, with
 * some to spare for zooming in with two fingers.
 */
function getMagnifiedSize(
  stage: HTMLElement,
  isSideways: boolean,
  thumbnails: ThumbnailStore,
  pageNumber: number,
): number {
  const { height, width } = stage.getBoundingClientRect();
  const thumbnail = thumbnails.get(pageNumber);
  const ratio = window.devicePixelRatio;
  const sharpness = ratio < 2 ? 2 : Math.min(ratio * 1.5, 4);
  let side = Math.max(height, width);

  if (thumbnail?.status === "ready") {
    const { canvas } = thumbnail;
    const [pageWidth, pageHeight] = isSideways
      ? [canvas.height, canvas.width]
      : [canvas.width, canvas.height];

    side =
      Math.max(pageWidth, pageHeight) *
      Math.min(width / pageWidth, height / pageHeight);
  }

  return Math.min(4096, Math.ceil(side * sharpness));
}
