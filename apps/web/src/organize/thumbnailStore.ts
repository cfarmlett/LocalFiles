import type { PdfPreview } from "@localfiles/pdf/preview";

export type Thumbnail =
  | Readonly<{ status: "ready"; canvas: HTMLCanvasElement }>
  | Readonly<{ status: "failed" }>;

export type ThumbnailStoreOptions = Readonly<{
  /** Longer side of a picture in device pixels. */
  maxSide: number;
  /** Most pictures kept, so memory use does not grow with the document. */
  capacity?: number;
  /** Pages drawn at the same time. */
  concurrency?: number;
  /** Wait before drawing, so pages that are only scrolled past are skipped. */
  settleMilliseconds?: number;
}>;

/**
 * Draws pictures of the pages that are on screen, and only those. It owns the
 * preview: destroying the store stops all work and frees every picture.
 */
export class ThumbnailStore {
  readonly #preview: PdfPreview;
  readonly #options: Required<ThumbnailStoreOptions>;
  /** Least recently shown first. */
  readonly #thumbnails = new Map<number, Thumbnail>();
  readonly #running = new Map<number, AbortController>();
  readonly #listeners = new Map<number, Set<() => void>>();
  #wanted: readonly number[] = [];
  #settleTimer: ReturnType<typeof setTimeout> | undefined;
  #isDestroyed = false;

  constructor(preview: PdfPreview, options: ThumbnailStoreOptions) {
    this.#preview = preview;
    this.#options = {
      capacity: 160,
      concurrency: 2,
      settleMilliseconds: 60,
      ...options,
    };
  }

  /** Says which pages are on screen now, most important first. */
  show(pageNumbers: readonly number[]): void {
    if (this.#isDestroyed) {
      return;
    }

    this.#wanted = pageNumbers;

    for (const [pageNumber, controller] of this.#running) {
      if (!pageNumbers.includes(pageNumber)) {
        controller.abort();
      }
    }

    for (const pageNumber of pageNumbers) {
      const thumbnail = this.#thumbnails.get(pageNumber);

      if (thumbnail !== undefined) {
        this.#thumbnails.delete(pageNumber);
        this.#thumbnails.set(pageNumber, thumbnail);
      }
    }

    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(
      () => this.#drawNext(),
      this.#options.settleMilliseconds,
    );
  }

  get(pageNumber: number): Thumbnail | undefined {
    return this.#thumbnails.get(pageNumber);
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
    this.#thumbnails.forEach(releaseThumbnail);
    this.#thumbnails.clear();
    void this.#preview.destroy();
  }

  #drawNext(): void {
    while (this.#running.size < this.#options.concurrency) {
      const pageNumber = this.#wanted.find(
        (wanted) => !this.#thumbnails.has(wanted) && !this.#running.has(wanted),
      );

      if (pageNumber === undefined) {
        return;
      }

      void this.#draw(pageNumber);
    }
  }

  async #draw(pageNumber: number): Promise<void> {
    const controller = new AbortController();
    const { signal } = controller;
    let thumbnail: Thumbnail | undefined;

    this.#running.set(pageNumber, controller);

    try {
      const canvas = await this.#preview.renderPage(pageNumber, {
        maxSide: this.#options.maxSide,
        signal,
      });

      thumbnail = { canvas, status: "ready" };
    } catch {
      // One page that cannot be drawn can still be moved, turned, or deleted.
      thumbnail = signal.aborted ? undefined : { status: "failed" };
    }

    this.#running.delete(pageNumber);

    if (this.#isDestroyed) {
      releaseThumbnail(thumbnail);
      return;
    }

    if (thumbnail !== undefined) {
      this.#thumbnails.set(pageNumber, thumbnail);
      this.#listeners.get(pageNumber)?.forEach((listener) => listener());
      this.#discardOldest();
    }

    this.#drawNext();
  }

  #discardOldest(): void {
    for (const [pageNumber, thumbnail] of this.#thumbnails) {
      if (this.#thumbnails.size <= this.#options.capacity) {
        return;
      }

      if (!this.#wanted.includes(pageNumber)) {
        this.#thumbnails.delete(pageNumber);
        releaseThumbnail(thumbnail);
      }
    }
  }
}

// Clearing the size frees the pixels at once, not when memory is next collected.
function releaseThumbnail(thumbnail: Thumbnail | undefined): void {
  if (thumbnail?.status === "ready") {
    thumbnail.canvas.width = 0;
    thumbnail.canvas.height = 0;
  }
}
