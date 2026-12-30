import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";

import {
  getNearestGap,
  type GridPlace,
  type PageGridLayout,
} from "../pageGrid/pageGridLayout";

export type PageDrag = Readonly<{
  /** The page under the pointer when the drag began. */
  pageNumber: number;
  gap: number;
  place: GridPlace;
}>;

type Press = {
  pageNumber: number;
  pointerId: number;
  x: number;
  y: number;
  isDragging: boolean;
  holdTimer?: ReturnType<typeof setTimeout>;
};

export type UsePageDragOptions = Readonly<{
  gridRef: RefObject<HTMLElement | null>;
  /** Follows the pointer while pages are dragged. */
  ghostRef: RefObject<HTMLElement | null>;
  layout: PageGridLayout;
  pageCount: number;
  onDrop: (pageNumber: number, gap: number) => void;
}>;

const mouseDragDistance = 6;
const touchHoldMilliseconds = 350;
const touchHoldTolerance = 10;
const scrollZone = 110;
const fastestScroll = 26;
const ghostSize = 120;

/**
 * Dragging for mouse, pen, and touch. A mouse drags at once. A finger has to
 * hold still first, because moving it straight away scrolls the page.
 */
export function usePageDrag({
  ghostRef,
  gridRef,
  layout,
  onDrop,
  pageCount,
}: UsePageDragOptions) {
  const [drag, setDrag] = useState<PageDrag>();
  const press = useRef<Press>(undefined);
  const skipClick = useRef(false);
  const isDragging = drag !== undefined;

  function begin(current: Press) {
    current.isDragging = true;
    gridRef.current?.setPointerCapture(current.pointerId);
    update(current);
  }

  function findGap({ x, y }: Press) {
    const bounds = gridRef.current?.getBoundingClientRect();

    return bounds === undefined
      ? undefined
      : getNearestGap(layout, pageCount, x - bounds.left, y - bounds.top);
  }

  function update(current: Press) {
    const nearest = findGap(current);
    const { pageNumber } = current;

    if (nearest === undefined) {
      return;
    }

    placeGhost();
    setDrag((previous) =>
      previous?.gap === nearest.gap &&
      previous.place.row === nearest.place.row &&
      previous.pageNumber === pageNumber
        ? previous
        : { ...nearest, pageNumber },
    );
  }

  // Moved directly, so that following the pointer does not redraw the grid.
  function placeGhost() {
    if (ghostRef.current !== null && press.current !== undefined) {
      const { x, y } = press.current;
      const visibleX = Math.min(x, window.innerWidth - ghostSize);

      ghostRef.current.style.transform = `translate(${visibleX}px, ${y}px)`;
    }
  }

  function end() {
    clearTimeout(press.current?.holdTimer);
    skipClick.current = press.current?.isDragging === true;
    press.current = undefined;
    setDrag(undefined);
  }

  const onScrollFrame = useEffectEvent(() => {
    const current = press.current;

    if (current === undefined) {
      return;
    }

    const fromTop = scrollZone - current.y;
    const fromBottom = current.y - (window.innerHeight - scrollZone);
    const depth = Math.max(fromTop, fromBottom, 0) / scrollZone;

    if (depth > 0) {
      window.scrollBy(
        0,
        Math.sign(fromTop - fromBottom) *
          -Math.ceil(fastestScroll * Math.min(depth, 1) ** 2),
      );
      update(current);
    }
  });
  const onCancel = useEffectEvent(end);
  const onGhostShown = useEffectEvent(placeGhost);

  useEffect(() => {
    if (!isDragging) {
      return;
    }

    let frame = requestAnimationFrame(function scroll() {
      onScrollFrame();
      frame = requestAnimationFrame(scroll);
    });
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCancel();
      }
    };

    onGhostShown();
    window.addEventListener("keydown", cancelOnEscape, true);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", cancelOnEscape, true);
    };
  }, [isDragging]);

  // React listens for touches passively, which cannot stop the page scrolling.
  useEffect(() => {
    const grid = gridRef.current;
    const keepPageStill = (event: Event) => {
      if (press.current?.isDragging === true) {
        event.preventDefault();
      }
    };

    grid?.addEventListener("touchmove", keepPageStill, { passive: false });

    return () => grid?.removeEventListener("touchmove", keepPageStill);
  }, [gridRef]);

  useEffect(() => () => clearTimeout(press.current?.holdTimer), []);

  return {
    drag,
    dragProps: {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        skipClick.current = false;

        const tile = (event.target as Element).closest<HTMLElement>(
          "[data-drag-page]",
        );

        if (tile === null || !event.isPrimary || event.button !== 0) {
          return;
        }

        const current: Press = {
          isDragging: false,
          pageNumber: Number(tile.dataset.dragPage),
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
        };

        clearTimeout(press.current?.holdTimer);
        press.current = current;

        if (event.pointerType === "touch") {
          current.holdTimer = setTimeout(
            () => begin(current),
            touchHoldMilliseconds,
          );
        }
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const current = press.current;

        if (current === undefined || event.pointerId !== current.pointerId) {
          return;
        }

        if (current.isDragging) {
          current.x = event.clientX;
          current.y = event.clientY;
          update(current);
          return;
        }

        const distance = Math.hypot(
          event.clientX - current.x,
          event.clientY - current.y,
        );

        if (event.pointerType === "touch") {
          if (distance > touchHoldTolerance) {
            end();
          }
        } else if (event.buttons === 0) {
          end();
        } else if (distance > mouseDragDistance) {
          current.x = event.clientX;
          current.y = event.clientY;
          begin(current);
        }
      },
      onPointerUp(event: PointerEvent<HTMLElement>) {
        const current = press.current;

        if (current === undefined || event.pointerId !== current.pointerId) {
          return;
        }

        current.x = event.clientX;
        current.y = event.clientY;

        // Not taken from what is drawn, which can be a moment behind.
        const target = current.isDragging ? findGap(current) : undefined;

        end();

        if (target !== undefined) {
          onDrop(current.pageNumber, target.gap);
        }
      },
      onPointerCancel: end,
      // The click that follows a drag must not also select the page.
      onClickCapture(event: MouseEvent<HTMLElement>) {
        // A click made with the keyboard has no detail and always counts.
        if (skipClick.current && event.detail > 0) {
          skipClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }
      },
      onContextMenu(event: MouseEvent<HTMLElement>) {
        if (press.current?.holdTimer !== undefined) {
          event.preventDefault();
        }
      },
    },
  };
}
