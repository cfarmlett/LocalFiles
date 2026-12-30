import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PdfPreview } from "@localfiles/pdf/preview";

import { ThumbnailStore } from "./thumbnailStore";

type Render = {
  maxSide: number;
  pageNumber: number;
  signal: AbortSignal;
  finish: (error?: Error) => Promise<void>;
};

function setUp(options: { capacity?: number } = {}) {
  const renders: Render[] = [];
  const canvases = new Map<number, { height: number; width: number }>();
  const preview: PdfPreview = {
    destroy: vi.fn(async () => {}),
    features: {
      hasFiles: false,
      hasScripts: false,
      isSigned: false,
      isTagged: false,
    },
    pageCount: 100,
    renderPage: (pageNumber, { maxSide, signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        renders.push({
          finish: async (error) => {
            const canvas = { height: 30, width: 20 };

            if (error === undefined) {
              canvases.set(pageNumber, canvas);
              resolve(canvas as HTMLCanvasElement);
            } else {
              reject(error);
            }

            await vi.advanceTimersByTimeAsync(0);
          },
          maxSide,
          pageNumber,
          signal,
        });
      }),
  };
  const store = new ThumbnailStore(preview, options);

  return {
    canvases,
    preview,
    renders,
    show: async (pageNumbers: number[], maxSide = 30) => {
      store.show(pageNumbers, maxSide);
      await vi.advanceTimersByTimeAsync(100);
    },
    store,
  };
}

const drawn = (renders: readonly Render[]) =>
  renders.map(({ pageNumber }) => pageNumber);

describe("ThumbnailStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("draws only the pages on screen, two at a time, in order", async () => {
    const { renders, show, store } = setUp();
    const listener = vi.fn();

    store.subscribe(7, listener);
    await show([7, 8, 9]);
    expect(drawn(renders)).toEqual([7, 8]);

    await renders[0].finish();
    expect(drawn(renders)).toEqual([7, 8, 9]);
    expect(listener).toHaveBeenCalledOnce();
    expect(store.get(7)?.status).toBe("ready");
  });

  it("skips pages that are only scrolled past", async () => {
    const { renders, show, store } = setUp();

    store.show([1, 2], 30);
    store.show([40, 41], 30);
    await show([80]);

    expect(drawn(renders)).toEqual([80]);
  });

  it("stops drawing pages that leave the screen and draws them again later", async () => {
    const { renders, show, store } = setUp();

    await show([1]);
    await show([2]);
    expect(renders[0].signal.aborted).toBe(true);
    expect(store.get(1)).toBeUndefined();

    await show([1]);
    expect(drawn(renders)).toEqual([1, 2, 1]);
  });

  it("reports a page that cannot be drawn without trying forever", async () => {
    const { renders, show, store } = setUp();

    await show([1, 2, 3]);
    await renders[0].finish(new Error("damaged"));
    expect(store.get(1)).toEqual({ status: "failed" });

    await show([1, 2, 3]);
    expect(drawn(renders)).toEqual([1, 2, 3]);
  });

  it("frees the oldest pictures but never one on screen", async () => {
    const { canvases, renders, show, store } = setUp({ capacity: 2 * 30 * 20 });

    for (const pageNumber of [1, 2, 3]) {
      await show([pageNumber]);
      await renders.at(-1)?.finish();
    }

    expect(store.get(1)).toBeUndefined();
    expect(canvases.get(1)).toEqual({ height: 0, width: 0 });
    expect(store.get(2)?.status).toBe("ready");

    await show([2, 3, 4, 5]);
    await renders.at(-2)?.finish();
    await renders.at(-1)?.finish();
    expect([2, 3, 4, 5].map((page) => store.get(page)?.status)).toEqual(
      Array(4).fill("ready"),
    );
  });

  it("keeps a picture until there is one of the size that is needed", async () => {
    const { renders, show, store } = setUp();
    const listener = vi.fn();

    await show([1]);
    await renders[0].finish();

    const small = store.get(1);

    store.subscribe(1, listener);
    await show([1], 90);
    expect(renders[1]).toMatchObject({ maxSide: 90, pageNumber: 1 });
    expect(store.get(1)).toBe(small);

    await renders[1].finish();
    expect(listener).toHaveBeenCalledOnce();
    expect(store.get(1)).not.toBe(small);
    expect(small).toMatchObject({ canvas: { height: 0, width: 0 } });

    // A somewhat larger one is good enough, a much larger one is a waste.
    await show([1], 50);
    expect(renders).toHaveLength(2);
    await show([1], 40);
    expect(renders).toHaveLength(3);
  });

  it("does not finish a picture of a size that is no longer needed", async () => {
    const { renders, show, store } = setUp();

    await show([1]);
    await show([1], 90);
    expect(renders[0].signal.aborted).toBe(true);
    await renders[1].finish(new Error("damaged"));
    expect(store.get(1)).toEqual({ status: "failed" });

    await show([2]);
    await renders[2].finish();

    const small = store.get(2);

    // If only the larger one cannot be drawn, the smaller one stays.
    await show([2], 90);
    await renders[3].finish(new Error("too large"));
    expect(store.get(2)).toBe(small);
    expect(small?.status).toBe("ready");
    await show([2], 90);
    expect(renders).toHaveLength(4);
  });

  it("frees a page that is no longer part of the list", async () => {
    const { canvases, renders, show, store } = setUp();

    await show([1, 2]);
    await renders[0].finish();
    store.discard(1);
    store.discard(2);
    expect(store.get(1)).toBeUndefined();
    expect(canvases.get(1)).toEqual({ height: 0, width: 0 });
    expect(renders[1].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(renders).toHaveLength(2);
  });

  it("frees everything when destroyed, including work in progress", async () => {
    const { canvases, preview, renders, show, store } = setUp();

    await show([1, 2]);
    await renders[0].finish();
    store.destroy();
    await vi.advanceTimersByTimeAsync(0);

    expect(renders[1].signal.aborted).toBe(true);
    expect(canvases.get(1)).toEqual({ height: 0, width: 0 });
    expect(preview.destroy).toHaveBeenCalledOnce();

    await show([3]);
    expect(drawn(renders)).toEqual([1, 2]);
  });
});
