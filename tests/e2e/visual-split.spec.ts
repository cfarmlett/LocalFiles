import { expect, test, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

import { appOriginPattern } from "./origin";

const { PDFDocument } = createRequire(
  join(process.cwd(), "packages/pdf/package.json"),
)("pdf-lib") as {
  PDFDocument: {
    load(bytes: Uint8Array): Promise<{ getPages(): { getWidth(): number }[] }>;
  };
};

/** A synthetic PDF in which page n is 200 + n points wide. */
function pdf(name: string, pageCount: number) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageCount} /Kids [${Array.from(
      { length: pageCount },
      (_, index) => `${index * 2 + 3} 0 R`,
    ).join(" ")}] >>`,
    ...Array.from({ length: pageCount }, (_, index) => {
      const content = "0.2 0.4 0.6 rg 20 20 60 60 re f";

      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${201 + index} 300]
          /Contents ${index * 2 + 4} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }).flat(),
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;

    body += `${index + 1} 0 obj\n${object}\nendobj\n`;

    return offset;
  });
  const xref = body.length;

  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  body += `startxref\n${xref}\n%%EOF`;

  return {
    buffer: Buffer.from(body, "latin1"),
    mimeType: "application/pdf",
    name,
  };
}

/** The numbers that the pages of a file had in the original. */
async function readPages(bytes: Uint8Array): Promise<number[]> {
  return (await PDFDocument.load(bytes))
    .getPages()
    .map((page) => page.getWidth() - 200);
}

const range = (start: number, end: number) =>
  Array.from({ length: end - start + 1 }, (_, index) => start + index);

async function openSplit(page: Page, file: ReturnType<typeof pdf>) {
  await page.goto("/");
  await page.locator("#workspace-file-input").setInputFiles(file);
  await page.locator(".tool-option", { hasText: "Split PDF" }).click();
  await expect(tile(page, 1).locator("canvas")).toBeVisible();
}

function button(page: Page, name: string | RegExp) {
  return page.locator("#split").getByRole("button", { exact: true, name });
}

function tile(page: Page, pageNumber: number) {
  return page.locator(`[data-split-page="${pageNumber}"]`);
}

function pageButton(page: Page, pageNumber: number) {
  return tile(page, pageNumber).locator(".split-tile__page");
}

function bandButton(page: Page, pageNumber: number) {
  return tile(page, pageNumber).locator(".split-band__button");
}

function summary(page: Page) {
  return page.locator(".split-bar__summary");
}

function choice(page: Page, name: string | RegExp) {
  return page.locator("#split").getByRole("radio", { name });
}

function results(page: Page) {
  return page.locator("#split").getByRole("region", { name: "Export result" });
}

/** The pages above which each file is named. For a document that fits the view. */
async function shownFiles(page: Page): Promise<Record<string, number[]>> {
  return page.locator("[data-split-page]").evaluateAll((elements) => {
    const files: Record<string, number[]> = {};

    // What a screen reader is told, which names the file of every page.
    for (const element of elements) {
      const label = element
        .querySelector(".split-tile__page")!
        .getAttribute("aria-label")!;
      const names = /, (?:files? (.+)|left out)$/.exec(label);

      for (const file of names?.[1]?.split(", ") ?? []) {
        (files[file] ??= []).push(
          Number((element as HTMLElement).dataset.splitPage),
        );
      }
    }

    return files;
  });
}

async function split(page: Page) {
  await button(page, "Split PDF").click();
  await expect(results(page)).toBeVisible();
}

async function download(page: Page, click: () => Promise<void>) {
  const downloadPromise = page.waitForEvent("download");

  await click();

  const file = await downloadPromise;

  return { bytes: await readFile(await file.path()), file };
}

/** Every file that was created, in order. */
async function downloadFiles(page: Page) {
  const links = results(page).locator("a[download]");
  const files: { bytes: Buffer; name: string }[] = [];

  for (let index = 0; index < (await links.count()); index += 1) {
    const { bytes, file } = await download(page, () =>
      links.nth(index).click(),
    );

    files.push({ bytes, name: file.suggestedFilename() });
  }

  return files;
}

/** The entries of a ZIP file without compression. */
function readZip(zip: Buffer): Buffer[] {
  const entries: Buffer[] = [];

  for (let offset = 0; zip.readUInt32LE(offset) === 0x04034b50; ) {
    const start = offset + 30 + zip.readUInt16LE(offset + 26);

    offset = start + zip.readUInt32LE(offset + 18);
    entries.push(zip.subarray(start, offset));
  }

  return entries;
}

test("the files have the pages that were shown for them", async ({ page }) => {
  await openSplit(page, pdf("report.pdf", 14));

  // Nothing is split at first, and that is said instead of making a copy.
  await expect(summary(page)).toHaveText("Nothing is split yet.");
  await expect(page.locator(".split-band")).toHaveCount(0);
  await button(page, "Split PDF").click();
  await expect(page.getByRole("alert")).toHaveText(
    "Choose where a new file starts, or split by page numbers.",
  );

  await pageButton(page, 9).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await pageButton(page, 4).click();
  await pageButton(page, 6).click();
  await pageButton(page, 12).click();
  await pageButton(page, 6).click();
  await bandButton(page, 4).click();
  await expect(summary(page)).toHaveText(
    "3 files: pages 1–3, 9–11, and 12–14. 5 pages left out.",
  );

  const shown = await shownFiles(page);

  expect(shown).toEqual({
    1: range(1, 3),
    2: range(9, 11),
    3: range(12, 14),
  });

  // The list says the same, with the names of the files.
  await button(page, "Show files").click();
  await expect(page.locator(".split-files__item")).toHaveText([
    /^File 1pages 1–3 \(3 pages\)part-1-pages-1-3\.pdfLeave out$/,
    /^Left outpages 4–8 \(5 pages\)Include$/,
    /^File 2pages 9–11 \(3 pages\)part-2-pages-9-11\.pdfLeave out$/,
    /^File 3pages 12–14 \(3 pages\)part-3-pages-12-14\.pdfLeave out$/,
  ]);

  await split(page);

  const files = await downloadFiles(page);

  expect(files.map(({ name }) => name)).toEqual([
    "part-1-pages-1-3.pdf",
    "part-2-pages-9-11.pdf",
    "part-3-pages-12-14.pdf",
  ]);
  expect(await Promise.all(files.map(({ bytes }) => readPages(bytes)))).toEqual(
    Object.values(shown),
  );

  const zip = await download(page, () => button(page, "Download ZIP").click());

  expect(zip.file.suggestedFilename()).toBe("report-split.zip");
  expect(
    readZip(zip.bytes).map((entry, index) => entry.equals(files[index].bytes)),
  ).toEqual([true, true, true]);
});

test("an interval, the pages, and typed ranges give identical files", async ({
  page,
}) => {
  // Otherwise the time and random names in new files differ from run to run.
  await page.clock.setFixedTime(new Date("2026-01-01T00:00:00Z"));
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  await openSplit(page, pdf("report.pdf", 10));

  const create = async () => {
    await split(page);

    return (await downloadFiles(page)).map(({ bytes, name }) => ({
      bytes: bytes.toString("base64"),
      name,
    }));
  };

  await page.getByLabel("Pages per split PDF").fill("4");
  await expect(summary(page)).toHaveText("3 files: pages 1–4, 5–8, and 9–10.");

  const byInterval = await create();

  // Still the same split points, set by hand.
  await button(page, "Reset tool").click();
  await expect(choice(page, "Choose on the pages")).toBeChecked();
  await pageButton(page, 5).click();
  await pageButton(page, 9).click();

  const onPages = await create();

  await button(page, "Reset tool").click();
  await choice(page, "Custom Ranges").check();
  await page.getByLabel("Page ranges").fill("1-4, 5-8\n9–10");

  const byRanges = await create();

  expect(byInterval).toHaveLength(3);
  expect(onPages).toEqual(byInterval);
  expect(byRanges).toEqual(byInterval);
});

test("split points from an interval can be adjusted on the pages", async ({
  page,
}) => {
  await openSplit(page, pdf("report.pdf", 12));
  await page.getByLabel("Pages per split PDF").fill("4");
  await expect(choice(page, "Split every 4 pages")).toBeChecked();
  expect(await shownFiles(page)).toEqual({
    1: range(1, 4),
    2: range(5, 8),
    3: range(9, 12),
  });

  await pageButton(page, 9).click();
  await pageButton(page, 7).click();
  await expect(choice(page, "Choose on the pages")).toBeChecked();
  expect(await shownFiles(page)).toEqual({
    1: range(1, 4),
    2: range(5, 6),
    3: range(7, 12),
  });

  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await expect(choice(page, "Split every 4 pages")).toBeChecked();
  await expect(summary(page)).toContainText("5–8");
});

test("changes can be undone and redone, by button and by key", async ({
  page,
}) => {
  await openSplit(page, pdf("report.pdf", 12));

  const undo = button(page, "Undo");
  const redo = button(page, "Redo");
  const steps = [
    "Nothing is split yet.",
    "2 files: pages 1–4 and 5–12.",
    "1 file: pages 5–12. 4 pages left out.",
    "3 files: pages 1–5, 6–10, and 11–12.",
    "3 files: pages 1–5, 6–8, and 9–12.",
    "2 files: pages 3–6 and 1–4.",
  ];

  await expect(undo).toHaveAttribute("aria-disabled", "true");
  await expect(redo).toHaveAttribute("aria-disabled", "true");
  await pageButton(page, 5).click();
  await bandButton(page, 1).click();
  await page.getByLabel("Pages per split PDF").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("5");
  await choice(page, "Choose on the pages").check();
  await button(page, "Show files").click();
  await button(page, "Hide files").click();
  await pageButton(page, 9).click();
  await expect(summary(page)).toHaveText(
    "4 files: pages 1–5, 6–8, 9–10, and 11–12.",
  );
  await pageButton(page, 11).click();
  await choice(page, "Custom Ranges").check();
  await page.getByLabel("Page ranges").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("3-6, 1-4");
  await expect(summary(page)).toHaveText(steps[5]);

  // All that was typed in a field is one step.
  await undo.click();
  await expect(summary(page)).toHaveText(steps[4]);
  await expect(page.getByLabel("Page ranges")).toHaveValue("1-5, 6-8, 9-12");
  await undo.click();
  await expect(page.getByLabel("Page ranges")).toHaveCount(0);
  await expect(summary(page)).toContainText("4 files");
  await undo.click();
  await expect(summary(page)).toHaveText(steps[3]);
  await undo.click();
  await expect(summary(page)).toHaveText(steps[2]);

  await pageButton(page, 1).focus();
  await page.keyboard.press("Control+z");
  await expect(summary(page)).toHaveText(steps[1]);
  await page.keyboard.press("Control+z");
  await expect(summary(page)).toHaveText(steps[0]);
  await expect(undo).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Control+Shift+z");
  await expect(summary(page)).toHaveText(steps[1]);
  await page.keyboard.press("Control+y");
  await expect(summary(page)).toHaveText(steps[2]);
  await redo.click();
  await expect(summary(page)).toHaveText(steps[3]);
  await redo.click();
  await redo.click();
  await redo.click();
  await expect(summary(page)).toHaveText(steps[5]);
  await expect(page.getByLabel("Page ranges")).toHaveValue("3-6, 1-4");
  await expect(redo).toHaveAttribute("aria-disabled", "true");

  // Files belong to the step they were created at, and a new change ends Redo.
  await split(page);
  await undo.click();
  await expect(results(page)).toHaveCount(0);
  await split(page);
  await redo.click();
  await expect(results(page)).toHaveCount(0);
  await undo.click();
  await pageButton(page, 2).click();
  await expect(redo).toHaveAttribute("aria-disabled", "true");

  // Nothing of it is left for another start.
  await undo.click();
  await expect(redo).toHaveAttribute("aria-disabled", "false");
  await button(page, "Reset tool").click();
  await expect(tile(page, 1).locator("canvas")).toBeVisible();
  await expect(undo).toHaveAttribute("aria-disabled", "true");
  await expect(redo).toHaveAttribute("aria-disabled", "true");
});

test("typed ranges and the pages stay in step", async ({ page }) => {
  await openSplit(page, pdf("report.pdf", 12));
  await pageButton(page, 4).click();
  await pageButton(page, 9).click();
  await bandButton(page, 4).click();
  await choice(page, "Custom Ranges").check();

  const ranges = page.getByLabel("Page ranges");

  await expect(ranges).toHaveValue("1-3, 9-12");
  await ranges.fill("1-3, 9-10");
  expect(await shownFiles(page)).toEqual({ 1: range(1, 3), 2: range(9, 10) });

  // A change on the pages is a choice on the pages, and the text follows.
  await bandButton(page, 11).click();
  await expect(choice(page, "Choose on the pages")).toBeChecked();
  await choice(page, "Custom Ranges").check();
  await expect(ranges).toHaveValue("1-3, 9-10, 11-12");
});

test("ranges that overlap or are out of order work, but only as text", async ({
  page,
}) => {
  await openSplit(page, pdf("report.pdf", 12));
  await choice(page, "Custom Ranges").check();
  await page.getByLabel("Page ranges").fill("5-8, 1-6, 12, 1-6");
  expect(await shownFiles(page)).toEqual({
    1: range(5, 8),
    2: range(1, 6),
    3: [12],
    4: range(1, 6),
  });
  await expect(page.getByText("they can be changed only here")).toBeVisible();

  // The pages say that they are disabled, so the click has to be forced.
  await pageButton(page, 3).click({ force: true });
  await expect(page.getByLabel("Page ranges")).toHaveValue("5-8, 1-6, 12, 1-6");
  await expect(page.locator(".split-band__button")).toHaveCount(0);

  await split(page);

  const files = await downloadFiles(page);

  expect(await Promise.all(files.map(({ bytes }) => readPages(bytes)))).toEqual(
    [range(5, 8), range(1, 6), [12], range(1, 6)],
  );
});

test("wrong ranges are explained and create nothing", async ({ page }) => {
  await openSplit(page, pdf("report.pdf", 12));
  await choice(page, "Custom Ranges").check();

  for (const [text, message] of [
    ["8-5", '"8-5" is the wrong way round. Enter 5-8 instead.'],
    ["0-3", 'Page numbers start at 1, so "0-3" is not a page range.'],
    ["1-13", "This PDF contains 12 pages, but the range includes page 13."],
    ["one", "Use page ranges like 1-3, 4, or 5-8"],
    ["", "Enter at least one page range."],
  ]) {
    await page.getByLabel("Page ranges").fill(text);
    // Said at once, but as a warning only when the user goes on.
    await expect(summary(page)).toContainText(message);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await button(page, "Split PDF").click();
    await expect(page.getByRole("alert")).toContainText(message);
    await expect(results(page)).toHaveCount(0);
  }
});

test("everything can be done from the keyboard", async ({ page }) => {
  await openSplit(page, pdf("report.pdf", 12));
  await pageButton(page, 1).focus();
  await page.keyboard.press("ArrowDown");
  await expect(pageButton(page, 7)).toBeFocused();
  await expect(pageButton(page, 7)).toHaveAccessibleName(
    "Start a new file at page 7",
  );
  await page.keyboard.press("Enter");
  await expect(pageButton(page, 7)).toHaveAccessibleName(
    "Start a new file at page 7, file 2",
  );
  await expect(pageButton(page, 7)).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByText("A new file starts at page 7.", { exact: true }),
  ).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");

  // The first page of a file also has the control for the whole file.
  await page.keyboard.press("Shift+Tab");
  await expect(bandButton(page, 9)).toBeFocused();
  await expect(bandButton(page, 9)).toHaveAccessibleName(
    "Leave out pages 9–12",
  );
  await page.keyboard.press("Enter");
  await expect(bandButton(page, 9)).toHaveAccessibleName("Include pages 9–12");
  await expect(bandButton(page, 9)).toBeFocused();
  await expect(summary(page)).toHaveText(
    "2 files: pages 1–6 and 7–8. 4 pages left out.",
  );
  await page.keyboard.press("Control+z");
  await expect(summary(page)).toHaveText("3 files: pages 1–6, 7–8, and 9–12.");
  await button(page, "Split PDF").focus();
  await page.keyboard.press("Enter");
  await expect(results(page)).toBeVisible();
});

test("split points belong to one PDF, and stay while other tools are used", async ({
  page,
}) => {
  await openSplit(page, pdf("report.pdf", 12));
  await pageButton(page, 5).click();
  await split(page);

  const openTool = async (id: string, label: string) => {
    await page.getByRole("button", { name: "More Tools" }).click();
    await page
      .getByRole("navigation", { name: "PDF tools" })
      .getByRole("link", { name: label })
      .click();
    await expect(page.locator(`#${id}`)).toBeVisible();
  };

  await openTool("organize", "Organize Pages");
  await openTool("split", "Split PDF");
  await expect(results(page)).toBeVisible();
  await expect(tile(page, 1).locator("canvas")).toBeVisible();
  expect(await shownFiles(page)).toEqual({ 1: range(1, 4), 2: range(5, 12) });

  await button(page, "Reset tool").click();
  await expect(results(page)).toHaveCount(0);
  await expect(summary(page)).toHaveText("Nothing is split yet.");
  await expect(tile(page, 1).locator("canvas")).toBeVisible();

  await pageButton(page, 3).click();
  await page.getByRole("button", { name: "Clear files" }).click();
  await expect(page.locator("[data-split-page]")).toHaveCount(0);
  await openTool("split", "Split PDF");

  // Chosen in the tool itself, one after the other.
  const input = page.locator("#split-file-input");

  await input.setInputFiles(pdf("one.pdf", 6));
  await expect(tile(page, 1).locator("canvas")).toBeVisible();
  await pageButton(page, 4).click();
  await input.setInputFiles(pdf("two.pdf", 8));
  await expect(page.locator("[data-split-page]")).toHaveCount(8);
  await expect(summary(page)).toHaveText("Nothing is split yet.");
  await expect(page.locator(".split-band")).toHaveCount(0);
});

test("a change discards files that no longer match", async ({ page }) => {
  await openSplit(page, pdf("report.pdf", 12));
  await pageButton(page, 5).click();

  for (const change of [
    () => pageButton(page, 9).click(),
    () => bandButton(page, 5).click(),
    () => button(page, "Undo").click(),
    () => page.getByLabel("Pages per split PDF").fill("6"),
    () => choice(page, "Custom Ranges").check(),
    () => page.getByLabel("Page ranges").fill("2-3"),
  ]) {
    await split(page);
    await change();
    await expect(results(page)).toHaveCount(0);
  }

  // Looking at the pages differently is not a change.
  await split(page);
  await button(page, "Larger pages").click();
  await expect(results(page)).toBeVisible();
});

test("numbers still work if the pages cannot be shown", async ({ page }) => {
  await page.route(/pdfEngine/, (route) => route.abort());
  await page.goto("/#split");
  await page.locator("#split-file-input").setInputFiles(pdf("a.pdf", 5));
  await expect(
    page.getByText("The pages of this PDF cannot be shown."),
  ).toBeVisible();
  await expect(page.locator("[data-split-page]")).toHaveCount(0);
  await expect(choice(page, "Choose on the pages")).toHaveCount(0);
  await expect(choice(page, "Split every 1 page")).toBeChecked();
  await expect(summary(page)).toHaveText("5 files: pages 1, 2, 3, and 2 more.");

  await page.getByLabel("Pages per split PDF").fill("3");
  await split(page);
  await expect(results(page).locator("strong")).toHaveText([
    "part-1-pages-1-3.pdf",
    "part-2-pages-4-5.pdf",
  ]);

  await choice(page, "Custom Ranges").check();
  await page.getByLabel("Page ranges").fill("4-5, 1-4");
  await split(page);

  const files = await downloadFiles(page);

  expect(await Promise.all(files.map(({ bytes }) => readPages(bytes)))).toEqual(
    [range(4, 5), range(1, 4)],
  );
});

test("pages are not shown if the two libraries count them differently", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const paths = [
      "/node_modules/.vite/deps/react.js",
      "/node_modules/.vite/deps/react-dom_client.js",
      "/src/SplitPdfPage.tsx",
    ];
    const [react, reactDom, { SplitPdfPage }] = await Promise.all(
      paths.map((path) => import(path)),
    );
    const root = document.createElement("div");
    const harness = window as typeof window & { destroyed?: number };

    document.body.replaceChildren(root);
    (reactDom.createRoot ?? reactDom.default.createRoot)(root).render(
      (react.createElement ?? react.default.createElement)(SplitPdfPage, {
        openPreview: async () => ({
          destroy: async () => {
            harness.destroyed = (harness.destroyed ?? 0) + 1;
          },
          pageCount: 4,
        }),
      }),
    );
  });
  await page.locator("#split-file-input").setInputFiles(pdf("a.pdf", 5));
  await expect(
    page.getByText("The pages of this PDF cannot be shown."),
  ).toBeVisible();
  await expect(page.locator("[data-split-page]")).toHaveCount(0);
  await expect(
    page.getByRole("radio", { name: "Split every 1 page" }),
  ).toBeChecked();
  expect(
    await page.evaluate(
      () => (window as typeof window & { destroyed?: number }).destroyed,
    ),
  ).toBe(1);
});

test("a PDF with thousands of pages stays usable", async ({ page }) => {
  await openSplit(page, pdf("long.pdf", 2000));
  expect(await page.locator("[data-split-page]").count()).toBeLessThan(80);

  await page.getByLabel("Go to page").fill("1234");
  await page.keyboard.press("Enter");
  await expect(pageButton(page, 1234)).toBeFocused();
  await expect(pageButton(page, 1234)).toBeInViewport({ ratio: 1 });
  await expect(tile(page, 1234).locator("canvas")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(summary(page)).toHaveText(
    "2 files: pages 1–1233 and 1234–2000.",
  );

  // The view stays with the pages when their size changes.
  await button(page, "Larger pages").click();
  await expect(pageButton(page, 1234)).toBeInViewport();

  await page.getByLabel("Pages per split PDF").fill("100");
  await expect(summary(page)).toHaveText(
    "20 files: pages 1–100, 101–200, 201–300, and 17 more.",
  );
  await button(page, "Show files").click();
  await button(page, "Go to pages 1901–2000").click();
  await expect(pageButton(page, 1901)).toBeInViewport();
  await bandButton(page, 1901).click();
  await split(page);
  await expect(results(page).locator("strong")).toHaveCount(19);
  expect(await page.locator("[data-split-page]").count()).toBeLessThan(80);
});

test("pages are shown without telling anyone about the PDF", async ({
  page,
}) => {
  const requests: string[] = [];

  page.on("request", (request) => requests.push(request.url()));
  await openSplit(page, pdf("confidential.pdf", 6));
  await pageButton(page, 3).click();
  await split(page);
  expect(
    requests.filter(
      (url) =>
        !new RegExp(`^(data:|(blob:)?${appOriginPattern}/)`).test(url) ||
        url.includes("confidential"),
    ),
  ).toEqual([]);
});

test.describe("on a phone", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 780, width: 390 },
  });

  test("a tap starts a file, and a swipe only scrolls", async ({ page }) => {
    await openSplit(page, pdf("report.pdf", 30));

    const touch = await page.context().newCDPSession(page);
    const send = (type: string, points: readonly { x: number; y: number }[]) =>
      touch.send("Input.dispatchTouchEvent", {
        touchPoints: [...points],
        type: type as "touchStart",
      });
    const box = (await pageButton(page, 2).boundingBox())!;
    const x = box.x + box.width / 2;

    await send("touchStart", [{ x, y: box.y + 60 }]);
    for (let step = 1; step <= 10; step += 1) {
      await send("touchMove", [{ x, y: box.y + 60 - step * 20 }]);
      // At the pace of a finger. After an instant swipe, the browser takes the
      // next tap as one that stops the scrolling.
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(150);
    await send("touchEnd", []);
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(50);
    await expect(summary(page)).toHaveText("Nothing is split yet.");

    await pageButton(page, 4).tap();
    await expect(summary(page)).toHaveText("2 files: pages 1–3 and 4–30.");
    await bandButton(page, 4).tap();
    await expect(summary(page)).toHaveText(
      "1 file: pages 1–3. 27 pages left out.",
    );
  });

  for (const width of [320, 360, 390]) {
    test(`everything fits a ${width}px screen`, async ({ page }) => {
      await page.setViewportSize({ height: 640, width });
      await openSplit(page, pdf("a-rather-long-file-name.pdf", 40));
      // Phones have fonts of about this width. That of Linux on GitHub is much wider.
      await page.addStyleTag({ content: ":root { font-family: Arial; }" });

      const expectFit = async () => {
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        ).toBe(0);
      };
      const bar = page.locator(".split-bar");

      await expectFit();
      await pageButton(page, 3).tap();
      await expectFit();

      // The controls leave most of a small screen to the pages.
      expect((await bar.boundingBox())!.height).toBeLessThan(640 / 3);
      await button(page, "Show files").tap();
      await expectFit();
      await expect(bar).toBeInViewport({ ratio: 1 });
      await button(page, "Larger pages").tap();
      await expectFit();
      await button(page, "Split PDF").tap();
      await expect(results(page)).toBeVisible();
      await expect(bar).toBeInViewport({ ratio: 1 });
      await expectFit();
      expect((await bar.boundingBox())!.height).toBeLessThan(640 * 0.65);
    });
  }
});

test("typed ranges come back after a look at another way to split", async ({
  page,
}) => {
  const typed = "1-8, 5-13, 2, 4";
  const ranges = page.locator("#split").getByLabel("Page ranges");

  await openSplit(page, pdf("report.pdf", 13));
  await choice(page, /^Split every/).check();
  await page.locator("#split-interval").fill("5");
  await choice(page, "Custom Ranges").check();
  await expect(ranges).toHaveValue("1-5, 6-10, 11-13");
  await ranges.fill(typed);
  await choice(page, /^Split every/).check();
  await choice(page, "Custom Ranges").check();
  await expect(ranges).toHaveValue("1-5, 6-10, 11-13");

  await button(page, "Undo").click();
  await expect(ranges).toHaveValue(typed);
  await button(page, "Redo").click();
  await expect(ranges).toHaveValue("1-5, 6-10, 11-13");
  await button(page, "Undo").click();
  await expect(choice(page, "Custom Ranges")).toBeChecked();
  await expect(ranges).toHaveValue(typed);

  // The files are those of the ranges that are shown again.
  await split(page);

  const files = await downloadFiles(page);

  expect(await Promise.all(files.map(({ bytes }) => readPages(bytes)))).toEqual(
    [range(1, 8), range(5, 13), [2], [4]],
  );
});
