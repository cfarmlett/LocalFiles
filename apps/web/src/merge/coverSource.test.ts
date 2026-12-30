import { describe, expect, it, vi } from "vitest";

import type { PdfPreview } from "@localfiles/pdf/preview";

import { createCoverSource } from "./coverSource";

function setUp({ pageCount = 3, renderError = undefined as unknown } = {}) {
  const canvas = {} as HTMLCanvasElement;
  const preview = {
    destroy: vi.fn(async () => {}),
    pageCount: 3,
    renderPage: vi.fn(async () => {
      if (renderError !== undefined) {
        throw renderError;
      }

      return canvas;
    }),
  } as unknown as PdfPreview;
  const file = new File([], "a.pdf");
  const openPreview = vi.fn(async () => preview);
  const source = createCoverSource(
    (number) => (number === 7 ? { file, pageCount } : undefined),
    openPreview,
  );
  const { signal } = new AbortController();
  const render = (number: number) =>
    source.renderPage(number, { maxSide: 100, signal });

  return { canvas, file, openPreview, preview, render, signal };
}

describe("createCoverSource", () => {
  it("draws the first page and closes the PDF again", async () => {
    const { canvas, file, openPreview, preview, render, signal } = setUp();

    expect(await render(7)).toBe(canvas);
    expect(openPreview).toHaveBeenCalledWith(file, signal);
    expect(preview.renderPage).toHaveBeenCalledWith(1, {
      maxSide: 100,
      signal,
    });
    expect(preview.destroy).toHaveBeenCalledOnce();
  });

  it("closes a PDF that cannot be drawn", async () => {
    const { preview, render } = setUp({ renderError: new Error("damaged") });

    await expect(render(7)).rejects.toThrow("damaged");
    expect(preview.destroy).toHaveBeenCalledOnce();
  });

  it("shows no page of a PDF whose pages are counted differently", async () => {
    const { preview, render } = setUp({ pageCount: 4 });

    await expect(render(7)).rejects.toThrow();
    expect(preview.renderPage).not.toHaveBeenCalled();
    expect(preview.destroy).toHaveBeenCalledOnce();
  });

  it("does not open a PDF that is no longer selected", async () => {
    const { openPreview, render } = setUp();

    await expect(render(8)).rejects.toThrow();
    expect(openPreview).not.toHaveBeenCalled();
  });
});
