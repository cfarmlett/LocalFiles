import type { PdfPreview, RenderPageOptions } from "@localfiles/pdf/preview";

export type Thumbnail =
  | Readonly<{ status: "ready"; canvas: HTMLCanvasElement }>
  | Readonly<{ status: "failed" }>;

/** What draws the pages: a PDF, or anything else that numbers its pictures. */
export type PageSource = Pick<PdfPreview, "destroy" | "renderPage">;

export type ThumbnailStoreOptions = Readonly<{
  /**
   * Most pixels kept, so memory use grows neither with the document nor with the
   * size of the pages. Pages on screen are kept whatever they need.
   */
  capacity?: number;
  /** Pages drawn at the same time. */
  concurrency?: number;
  /** Wait before drawing, so pages that are only scrolled past are skipped. */
  settleMilliseconds?: number;
}>;

type Drawn = Readonly<{
  thumbnail: Thumbnail;
  /** What was asked for. */
  maxSide: number;
}>;

/**
 * Draws pictures of the pages that are on screen, and only those. It owns the
 * preview: destroying the store stops all work and frees every picture.
 */
export class ThumbnailStore {
  readonly #preview: PageSource;
  readonly #options: Required<ThumbnailStoreOptions>;
  /** Least recently shown first. */
  readonly #drawn = new Map<number, Drawn>();
  readonly #running = new Map<number, AbortController>();
  readonly #listeners = new Map<number, Set<() => void>>();
  #wanted: readonly number[] = [];
  #maxSide = 0;
  #settleTimer: ReturnType<typeof setTimeout> | undefined;
  #isDestroyed = false;

  constructor(preview: PageSource, options: ThumbnailStoreOptions = {}) {
    this.#preview = preview;
    this.#options = {
      capacity: 20_000_000,
      concurrency: 2,
      settleMilliseconds: 60,
      ...options,
    };
  }

  /**
   * Says which pages are on screen now, most important first, and how long the
   * longer side of a picture has to be in device pixels. A picture of another size
   * stays until there is a better one.
   */
  show(pageNumbers: readonly number[], maxSide: number): void {
    if (this.#isDestroyed) {
      return;
    }

    const isResized = maxSide !== this.#maxSide;

    this.#wanted = pageNumbers;
    this.#maxSide = maxSide;

    for (const [pageNumber, controller] of this.#running) {
      if (isResized || !pageNumbers.includes(pageNumber)) {
        controller.abort();
      }
    }

    for (const pageNumber of pageNumbers) {
      const drawn = this.#drawn.get(pageNumber);

      if (drawn !== undefined) {
        this.#drawn.delete(pageNumber);
        this.#drawn.set(pageNumber, drawn);
      }
    }

    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(
      () => this.#drawNext(),
      this.#options.settleMilliseconds,
    );
  }

  get(pageNumber: number): Thumbnail | undefined {
    return this.#drawn.get(pageNumber)?.thumbnail;
  }

  /** Draws one page apart from the others. The picture belongs to the caller. */
  drawPage(
    pageNumber: number,
    options: RenderPageOptions,
  ): Promise<HTMLCanvasElement> {
    return this.#preview.renderPage(pageNumber, options);
  }

  /** Frees the picture of a page that is no longer part of what is shown. */
  discard(pageNumber: number): void {
    const thumbnail = this.get(pageNumber);

    this.#wanted = this.#wanted.filter((wanted) => wanted !== pageNumber);
    this.#running.get(pageNumber)?.abort();
    this.#drawn.delete(pageNumber);
    releaseThumbnail(thumbnail);
  }

  subscribe(pageNumber: number, listener: () => void): () => void {
    const listeners = this.#listeners.get(pageNumber) ?? new Set();

    listeners.add(listener);
    this.#listeners.set(pageNumber, listeners);

    return () => {
      listeners.delete(listener);

      if (listeners.size === 0) {
        this.#listeners.delete(pageNumber);
      }
    };
  }

  destroy(): void {
    this.#isDestroyed = true;
    this.#wanted = [];
    clearTimeout(this.#settleTimer);
    this.#running.forEach((controller) => controller.abort());
    this.#drawn.forEach(({ thumbnail }) => releaseThumbnail(thumbnail));
    this.#drawn.clear();
    void this.#preview.destroy();
  }

  #drawNext(): void {
    while (this.#running.size < this.#options.concurrency) {
      const pageNumber = this.#wanted.find(
        (wanted) => !this.#running.has(wanted) && !this.#isGoodEnough(wanted),
      );

      if (pageNumber === undefined) {
        return;
      }

      void this.#draw(pageNumber);
    }
  }

  /** Neither blurred nor much larger than needed. */
  #isGoodEnough(pageNumber: number): boolean {
    const drawn = this.#drawn.get(pageNumber);

    return (
      drawn !== undefined &&
      (drawn.thumbnail.status === "failed" ||
        (drawn.maxSide >= this.#maxSide && drawn.maxSide <= this.#maxSide * 2))
    );
  }

  async #draw(pageNumber: number): Promise<void> {
    const controller = new AbortController();
    const maxSide = this.#maxSide;
    const { signal } = controller;
    let thumbnail: Thumbnail | undefined;

    this.#running.set(pageNumber, controller);

    try {
      const canvas = await this.#preview.renderPage(pageNumber, {
        maxSide,
        signal,
      });

      thumbnail = { canvas, status: "ready" };
    } catch {
      // One page that cannot be drawn can still be moved, turned, or deleted. If
      // there is a picture of another size, that one stays.
      thumbnail = signal.aborted
        ? undefined
        : (this.get(pageNumber) ?? { status: "failed" });
    }

    this.#running.delete(pageNumber);

    if (this.#isDestroyed) {
      releaseThumbnail(thumbnail);
      return;
    }

    if (thumbnail !== undefined) {
      const previous = this.get(pageNumber);

      this.#drawn.delete(pageNumber);
      this.#drawn.set(pageNumber, { maxSide, thumbnail });

      if (previous !== thumbnail) {
        this.#listeners.get(pageNumber)?.forEach((listener) => listener());
        releaseThumbnail(previous);
      }

      this.#discardOldest();
    }

    this.#drawNext();
  }

  #discardOldest(): void {
    let pixels = 0;

    this.#drawn.forEach(({ thumbnail }) => {
      pixels += countPixels(thumbnail);
    });

    for (const [pageNumber, { thumbnail }] of this.#drawn) {
      if (pixels <= this.#options.capacity) {
        return;
      }

      if (!this.#wanted.includes(pageNumber)) {
        pixels -= countPixels(thumbnail);
        this.#drawn.delete(pageNumber);
        releaseThumbnail(thumbnail);
      }
    }
  }
}

/**
 * The longer side of a picture, for a page tile of this size. Rounded up in steps,
 * so that a window that changes its width a little needs no new pictures.
 */
export function getPictureSize(tileSize: number): number {
  const needed = tileSize * Math.min(Math.max(window.devicePixelRatio, 1.5), 2);

  return Math.min(
    2048,
    Math.round(2 ** (Math.ceil(Math.log2(needed) * 3) / 3)),
  );
}

function countPixels(thumbnail: Thumbnail): number {
  return thumbnail.status === "ready"
    ? thumbnail.canvas.width * thumbnail.canvas.height
    : 0;
}

function releaseThumbnail(thumbnail: Thumbnail | undefined): void {
  if (thumbnail?.status === "ready") {
    releaseCanvas(thumbnail.canvas);
  }
}

/** Frees the pixels at once, not when memory is next collected. */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}
