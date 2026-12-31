import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";

/** Where something would be dropped: a gap, and how to show it. */
export type DropPlace = Readonly<{ gap: number }> &
  Readonly<Record<string, number>>;

export type Drag<Place extends DropPlace> = Readonly<{
  /** What was under the pointer when the drag began. */
  item: string;
  place: Place;
}>;

export type DragPoint = Readonly<{ item: string; x: number; y: number }>;

type Press = {
  item: string;
  pointerId: number;
  x: number;
  y: number;
  isDragging: boolean;
  /** A handle has no other use, so a finger on it need not hold still first. */
  isHandle: boolean;
  holdTimer?: ReturnType<typeof setTimeout>;
};

export type UseDragOptions<Place extends DropPlace> = Readonly<{
  containerRef: RefObject<HTMLElement | null>;
  /** Follows the pointer during a drag. */
  ghostRef: RefObject<HTMLElement | null>;
  /** The gap nearest to a point in the window. */
  findPlace: (point: DragPoint) => Place;
  /** What a press on this element would drag, if anything. */
  getItem: (target: Element) => string | undefined;
  isHandle?: (target: Element) => boolean;
  onDrop: (item: string, gap: number) => void;
}>;

const mouseDragDistance = 6;
const touchHoldMilliseconds = 350;
const touchHoldTolerance = 10;
const scrollZone = 110;
const fastestScroll = 26;

/**
 * Dragging for mouse, pen, and touch. A mouse drags at once. A finger has to
 * hold still first, because moving it straight away scrolls the page.
 */
export function useDrag<Place extends DropPlace>({
  containerRef,
  findPlace,
  getItem,
  ghostRef,
  isHandle = () => false,
  onDrop,
}: UseDragOptions<Place>) {
  const [drag, setDrag] = useState<Drag<Place>>();
  const press = useRef<Press>(undefined);
  const skipClick = useRef(false);
  const isDragging = drag !== undefined;

  function begin(current: Press) {
    current.isDragging = true;
    containerRef.current?.setPointerCapture(current.pointerId);
    update(current);
  }

  function update(current: Press) {
    const { item } = current;
    const place = findPlace(current);

    placeGhost();
    setDrag((previous) =>
      previous?.item === item && isSamePlace(previous.place, place)
        ? previous
        : { item, place },
    );
  }

  // Moved directly, so that following the pointer does not redraw everything.
  function placeGhost() {
    if (ghostRef.current !== null && press.current !== undefined) {
      const { x, y } = press.current;
      const visibleX = Math.min(
        x,
        window.innerWidth - ghostRef.current.offsetWidth - 24,
      );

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
    const container = containerRef.current;
    const keepPageStill = (event: Event) => {
      if (press.current?.isDragging === true) {
        event.preventDefault();
      }
    };

    container?.addEventListener("touchmove", keepPageStill, { passive: false });

    return () => container?.removeEventListener("touchmove", keepPageStill);
  }, [containerRef]);

  useEffect(() => () => clearTimeout(press.current?.holdTimer), []);

  return {
    drag,
    dragProps: {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        skipClick.current = false;

        const target = event.target as Element;
        const item = getItem(target);

        if (item === undefined || !event.isPrimary || event.button !== 0) {
          return;
        }

        const current: Press = {
          isDragging: false,
          isHandle: isHandle(target),
          item,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
        };

        clearTimeout(press.current?.holdTimer);
        press.current = current;

        if (event.pointerType === "touch" && !current.isHandle) {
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

        if (event.pointerType === "touch" && !current.isHandle) {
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
        const place = current.isDragging ? findPlace(current) : undefined;

        end();

        if (place !== undefined) {
          onDrop(current.item, place.gap);
        }
      },
      onPointerCancel: end,
      // A press on selected text, which WebKit selects during a drag, would start the
      // browser's own drag. It takes the pointer away, so nothing would move.
      onDragStart(event: DragEvent<HTMLElement>) {
        event.preventDefault();
      },
      // The click that follows a drag must not also press what is there.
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

function isSamePlace(left: DropPlace, right: DropPlace): boolean {
  return Object.keys(right).every((key) => left[key] === right[key]);
}
