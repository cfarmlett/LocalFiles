import { expect, test, type Locator, type Page } from "playwright/test";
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

// Tall enough for five PDFs, so that they can be dragged without scrolling.
test.use({ viewport: { height: 1300, width: 1280 } });

type PdfOptions = Readonly<{
  /** The width of the first page. Each further page is one point wider. */
  from?: number;
  height?: number;
}>;

/** A synthetic PDF. Its pages can be told apart by their widths. */
function pdf(
  name: string,
  pageCount: number,
  { from = 201, height = 300 }: PdfOptions = {},
) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageCount} /Kids [${Array.from(
      { length: pageCount },
      (_, index) => `${index * 2 + 3} 0 R`,
    ).join(" ")}] >>`,
    ...Array.from({ length: pageCount }, (_, index) => {
      const content = "0.2 0.4 0.6 rg 20 20 60 60 re f";

      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${from + index} ${height}]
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

type Pdf = ReturnType<typeof pdf>;

const letters = [
  pdf("a.pdf", 1, { from: 101 }),
  pdf("b.pdf", 2, { from: 201 }),
  pdf("c.pdf", 3, { from: 301 }),
  pdf("d.pdf", 1, { from: 401 }),
  pdf("e.pdf", 2, { from: 501 }),
];

async function openMerge(page: Page, files: readonly Pdf[]) {
  await page.goto("/");
  await page.locator("#workspace-file-input").setInputFiles([...files]);
  await page.locator(".tool-option", { hasText: "Merge PDF" }).click();
  await expect(rows(page)).toHaveCount(files.length);
}

const tool = (page: Page) => page.locator("#merge");
const rows = (page: Page) => page.locator("#merge .merge-file");
const names = (page: Page) => page.locator("#merge .merge-file strong");
const bar = (page: Page) => page.locator("#merge .organize-bar");
const grid = (page: Page) => page.locator("#merge .merge-pages");
const card = (page: Page, name: string) =>
  rows(page)
    .filter({ has: page.locator("strong", { hasText: name }) })
    .locator(".merge-document");
const downloadLink = (page: Page) =>
  tool(page).getByRole("link", { name: /^Download PDF/ });

function button(page: Page, name: string | RegExp) {
  return tool(page).getByRole("button", { exact: true, name });
}

/** The PDFs from first to last. Removed ones are in capitals. */
async function expectOrder(page: Page, order: string) {
  const isKept = (letter: string) => letter === letter.toLowerCase();
  let position = 0;

  await expect(names(page)).toHaveText(
    [...order].map((letter) => `${letter.toLowerCase()}.pdf`),
  );
  await expect(rows(page)).toHaveClass(
    [...order].map((letter) =>
      isKept(letter) ? /^(?!.*--removed)/ : /merge-file--removed/,
    ),
  );
  // The numbers count what is merged.
  await expect(rows(page)).toContainText(
    [...order].map((letter) =>
      isKept(letter) ? `PDF ${(position += 1)}` : "Removed, ",
    ),
  );
}

async function merge(page: Page): Promise<Buffer> {
  await button(page, "Merge PDFs").click();
  await expect(downloadLink(page)).toBeVisible();

  const downloadPromise = page.waitForEvent("download");

  await downloadLink(page).click();

  return readFile(await (await downloadPromise).path());
}

/** The widths of all pages, which say what they are and where they came from. */
async function readWidths(bytes: Uint8Array): Promise<number[]> {
  return (await PDFDocument.load(bytes))
    .getPages()
    .map((page) => page.getWidth());
}

const widths: Record<string, number[]> = {
  a: [101],
  b: [201, 202],
  c: [301, 302, 303],
  d: [401],
  e: [501, 502],
};
const widthsOf = (order: string) =>
  [...order].flatMap((letter) => widths[letter]);

/** Drags a PDF to just above or below the middle of another one. */
async function drag(
  page: Page,
  from: Locator,
  to: Locator,
  side: "above" | "below",
) {
  const start = (await from.boundingBox())!;

  await page.mouse.move(start.x + 200, start.y + 40);
  await page.mouse.down();
  await page.mouse.move(start.x + 210, start.y + 52, { steps: 3 });

  // Measured now, because shown pages go away when a drag begins.
  const end = (await to.boundingBox())!;

  await page.mouse.move(
    end.x + 210,
    end.y + end.height / 2 + (side === "above" ? -12 : 12),
    { steps: 6 },
  );
}

/** Counts the workers that run, and the most that ever did. */
async function countWorkers(page: Page) {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const counts = { most: 0, now: 0, started: 0 };
    const running = new Set<Worker>();

    Object.assign(window, { workerCounts: counts });
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        counts.started += 1;
        running.add(this);
        counts.now = running.size;
        counts.most = Math.max(counts.most, counts.now);
      }

      terminate() {
        super.terminate();
        running.delete(this);
        counts.now = running.size;
      }
    };
  });

  return () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            workerCounts: { most: number; now: number; started: number };
          }
        ).workerCounts,
    );
}

function getOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

test("the PDFs are shown in order, with what tells them apart", async ({
  page,
}) => {
  const longName = `${"A very long name that says what is in it ".repeat(4)}.pdf`;

  await openMerge(page, [
    pdf(longName, 1),
    pdf("scan.pdf", 2),
    pdf("scan.pdf", 3, { from: 500 }),
    pdf("scans.pdf", 1),
  ]);
  await expect(names(page)).toHaveText([
    longName,
    "scan.pdf",
    "scan.pdf",
    "scans.pdf",
  ]);
  await expect(rows(page).nth(1)).toContainText("2 pages");
  await expect(rows(page).nth(2)).toContainText("3 pages");

  // All of the name can be read.
  expect(
    await names(page)
      .first()
      .evaluate(
        (element) =>
          element.scrollWidth <= element.clientWidth + 1 &&
          element.scrollHeight <= element.clientHeight + 1,
      ),
  ).toBe(true);

  // PDFs of the same name say more, and their buttons have different names.
  await expect(rows(page).nth(1)).toContainText("changed");
  await expect(rows(page).nth(3)).not.toContainText("changed");
  await expect(button(page, "Move scan.pdf, PDF 2 later")).toHaveCount(1);
  await expect(button(page, "Move scan.pdf, PDF 3 later")).toHaveCount(1);
  await expect(button(page, "Move scans.pdf later")).toHaveCount(1);

  // Each has the picture of its own first page.
  const covers = page.locator("#merge .merge-document__cover canvas");

  await expect(covers).toHaveCount(4);
  expect(
    await covers.evaluateAll((canvases) =>
      (canvases as HTMLCanvasElement[]).map(
        ({ height, width }) => width > height,
      ),
    ),
  ).toEqual([false, false, true, false]);
  await expect(bar(page)).toContainText(
    "4 PDFs will become one PDF with 7 pages.",
  );
});

test("the merged PDF has the pages in the order that is shown", async ({
  page,
}) => {
  // Otherwise the time and random names in new files differ from run to run.
  await page.clock.setFixedTime(new Date("2026-01-01T00:00:00Z"));
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  await openMerge(page, letters);
  await expectOrder(page, "abcde");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("abcde"));

  await drag(page, card(page, "d.pdf"), card(page, "a.pdf"), "above");
  await expect(page.locator(".page-ghost")).toContainText("d.pdf");
  await expect(page.locator(".merge-file--gap-before")).toContainText("a.pdf");
  // The order changes when the PDF is dropped, not before.
  await expect(downloadLink(page)).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".page-ghost")).toHaveCount(0);
  await expectOrder(page, "dabce");
  await expect(downloadLink(page)).toHaveCount(0);

  await drag(page, card(page, "a.pdf"), card(page, "e.pdf"), "below");
  await expect(page.locator(".merge-file--gap-after")).toContainText("e.pdf");
  await page.mouse.up();
  await expectOrder(page, "dbcea");

  const dragged = await merge(page);

  expect(await readWidths(dragged)).toEqual(widthsOf("dbcea"));

  // The way in which the PDFs got into this order makes no difference.
  await button(page, "Reset tool").click();
  await expectOrder(page, "abcde");
  await button(page, "Move a.pdf to position").click();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await button(page, "Move d.pdf earlier").click();
  await button(page, "Move d.pdf earlier").click();
  await expectOrder(page, "dbcea");
  expect((await merge(page)).equals(dragged)).toBe(true);
});

test("the order can be changed, undone, and redone from the keyboard", async ({
  page,
}) => {
  await openMerge(page, letters);

  const undo = button(page, "Undo");
  const redo = button(page, "Redo");

  await expect(undo).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "Move a.pdf earlier")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(button(page, "Move e.pdf later")).toHaveAttribute(
    "aria-disabled",
    "true",
  );

  // The button keeps the focus as it moves along, also at the end.
  await button(page, "Move d.pdf later").focus();
  await page.keyboard.press("Enter");
  await expectOrder(page, "abced");
  await expect(button(page, "Move d.pdf later")).toBeFocused();
  await page.keyboard.press("Enter");
  await expectOrder(page, "abced");

  await button(page, "Move d.pdf to position").focus();
  await page.keyboard.press("Enter");
  for (const wrong of ["0", "6", "two", "1.5", ""]) {
    await tool(page).getByLabel("Move to position").fill(wrong);
    await page.keyboard.press("Enter");
    await expect(tool(page).getByRole("alert")).toHaveText(
      "Enter a position from 1 to 5.",
    );
  }
  await tool(page).getByLabel("Move to position").fill("2");
  await page.keyboard.press("Enter");
  await expectOrder(page, "adbce");
  await expect(button(page, "Move d.pdf to position")).toBeFocused();
  await expect(tool(page).locator(":scope [role=status]")).toHaveText(
    "d.pdf moved to position 2 of 5.",
  );
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(button(page, "Move d.pdf to position")).toBeFocused();

  await button(page, "Move c.pdf earlier").click();
  await expectOrder(page, "adcbe");

  await page.keyboard.press("Control+z");
  await expectOrder(page, "adbce");
  await undo.click();
  await expectOrder(page, "abced");
  await undo.click();
  await expectOrder(page, "abcde");
  await expect(undo).toHaveAttribute("aria-disabled", "true");
  await redo.click();
  await page.keyboard.press("Control+y");
  await page.keyboard.press("Control+Shift+z");
  await expectOrder(page, "adcbe");
  await expect(redo).toHaveAttribute("aria-disabled", "true");

  // A PDF belongs to the order in which it was made, and a new move ends Redo.
  await merge(page);
  await undo.click();
  await expect(downloadLink(page)).toHaveCount(0);
  await button(page, "Move e.pdf earlier").click();
  await expect(redo).toHaveAttribute("aria-disabled", "true");
  await expectOrder(page, "adbec");

  await button(page, "Reset tool").click();
  await expectOrder(page, "abcde");
  await expect(undo).toHaveAttribute("aria-disabled", "true");
  await expect(redo).toHaveAttribute("aria-disabled", "true");
});

test("removed PDFs keep their place and can be restored", async ({ page }) => {
  await openMerge(page, letters);
  await merge(page);

  // The focus stays with the PDF, whichever button it has.
  await button(page, "Remove c.pdf").focus();
  await page.keyboard.press("Enter");
  await expectOrder(page, "abCde");
  await expect(button(page, "Restore c.pdf")).toBeFocused();
  await expect(tool(page).getByRole("status")).toHaveText(
    "c.pdf removed. 4 PDFs left.",
  );
  await expect(downloadLink(page)).toHaveCount(0);
  await expect(bar(page)).toContainText(
    "4 PDFs will become one PDF with 6 pages. 1 removed.",
  );
  await expect(card(page, "c.pdf").locator("canvas")).toBeVisible();
  await expect(rows(page).nth(2).getByRole("button")).toHaveCount(1);
  expect(await readWidths(await merge(page))).toEqual(widthsOf("abde"));
  await expect(
    tool(page).getByRole("region", { name: "Export result" }),
  ).toContainText("6 pages");

  // Others move past it, and positions do not count it.
  await button(page, "Move d.pdf earlier").click();
  await expectOrder(page, "adbCe");
  await button(page, "Move b.pdf later").click();
  await expectOrder(page, "adCeb");
  await button(page, "Move a.pdf to position").click();
  await tool(page).getByLabel("Move to position").fill("5");
  await page.keyboard.press("Enter");
  await expect(tool(page).getByRole("alert")).toHaveText(
    "Enter a position from 1 to 4.",
  );
  await tool(page).getByLabel("Move to position").fill("4");
  await page.keyboard.press("Enter");
  await expectOrder(page, "dCeba");
  await drag(page, card(page, "a.pdf"), card(page, "c.pdf"), "above");
  await page.mouse.up();
  await expectOrder(page, "daCeb");

  // It cannot be dragged itself.
  await drag(page, card(page, "c.pdf"), card(page, "d.pdf"), "above");
  await expect(page.locator(".page-ghost")).toHaveCount(0);
  await page.mouse.up();
  await expectOrder(page, "daCeb");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("daeb"));

  // It returns to the place that it was kept in.
  await button(page, "Restore c.pdf").click();
  await expectOrder(page, "daceb");
  await expect(button(page, "Remove c.pdf")).toBeFocused();
  await expect(tool(page).getByRole("status")).toHaveText(
    "c.pdf restored to position 3 of 5.",
  );
  await expect(downloadLink(page)).toHaveCount(0);
  await expect(bar(page)).toContainText(
    "5 PDFs will become one PDF with 9 pages.",
  );
  await expect(bar(page)).not.toContainText("removed");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("daceb"));

  await button(page, "Remove a.pdf").click();
  await button(page, "Remove e.pdf").click();
  await button(page, "Reset tool").click();
  await expectOrder(page, "abcde");
  await expect(button(page, "Undo")).toHaveAttribute("aria-disabled", "true");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("abcde"));
});

test("Undo and Redo cover moves, removals, and restorations", async ({
  page,
}) => {
  await openMerge(page, letters);
  await button(page, "Remove b.pdf").click();
  await button(page, "Move e.pdf to position").click();
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await button(page, "Remove a.pdf").click();
  await button(page, "Restore b.pdf").click();
  await button(page, "Move d.pdf earlier").click();
  await button(page, "Remove d.pdf").click();

  const steps = ["abcde", "aBcde", "eaBcd", "eABcd", "eAbcd", "eAbdc", "eAbDc"];

  await expectOrder(page, steps[6]);
  for (const step of steps.slice(0, 6).reverse()) {
    // With the keys only, so the focus must not get lost on the way.
    await page.keyboard.press("Control+z");
    await expectOrder(page, step);
  }
  await expect(button(page, "Undo")).toHaveAttribute("aria-disabled", "true");
  for (const step of steps.slice(1)) {
    await page.keyboard.press("Control+y");
    await expectOrder(page, step);
  }
  expect(await readWidths(await merge(page))).toEqual(widthsOf("ebc"));

  await button(page, "Undo").click();
  await expect(downloadLink(page)).toHaveCount(0);
  await expectOrder(page, "eAbdc");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("ebdc"));
  await button(page, "Restore a.pdf").click();
  await expect(button(page, "Redo")).toHaveAttribute("aria-disabled", "true");
  await button(page, "Undo").click();
  await expectOrder(page, "eAbdc");
});

test("nothing is merged while every PDF is removed", async ({ page }) => {
  await openMerge(page, letters.slice(0, 2));
  await button(page, "Remove a.pdf").click();
  await expect(button(page, "Move b.pdf to position")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(await readWidths(await merge(page))).toEqual(widthsOf("b"));
  await button(page, "Remove b.pdf").click();
  await expectOrder(page, "AB");
  await expect(bar(page)).toContainText(
    "Every PDF is removed. Restore at least one to merge.",
  );
  await expect(button(page, "Merge PDFs")).toBeDisabled();
  await button(page, "Undo").click();
  await expect(button(page, "Merge PDFs")).toBeEnabled();

  // A single PDF can be removed and restored too.
  await page.getByRole("button", { name: "Clear files" }).click();
  await page.goto("/#merge");
  await page.locator("#merge-file-input").setInputFiles(letters[2]);
  await button(page, "Remove c.pdf").click();
  await expect(button(page, "Merge PDFs")).toBeDisabled();
  await button(page, "Undo").click();
  await expectOrder(page, "c");
  await button(page, "Remove c.pdf").click();
  await button(page, "Restore c.pdf").click();
  expect(await readWidths(await merge(page))).toEqual(widthsOf("c"));
});

test("removing a PDF closes its pages for good", async ({ page }) => {
  const getWorkers = await countWorkers(page);

  await openMerge(page, letters);
  await expect(card(page, "e.pdf").locator("canvas")).toBeVisible();
  await button(page, "Show pages of c.pdf").click();
  await expect(grid(page).locator("canvas")).toHaveCount(3);
  await expect.poll(async () => (await getWorkers()).now).toBe(2);
  await button(page, "Remove c.pdf").click();
  await expect(grid(page)).toHaveCount(0);
  await expect.poll(async () => (await getWorkers()).now).toBe(0);
  await button(page, "Restore c.pdf").click();
  await expect(button(page, "Show pages of c.pdf")).toBeVisible();
  await expect(grid(page)).toHaveCount(0);

  // Also by Redo, from inside the pages, and without losing the focus.
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await button(page, "Show pages of c.pdf").click();
  await expect(button(page, "Hide pages of c.pdf")).toBeFocused();
  await page.keyboard.press("Control+y");
  await expectOrder(page, "abCde");
  await expect(grid(page)).toHaveCount(0);
  await expect(button(page, "Restore c.pdf")).toBeFocused();
  await expect.poll(async () => (await getWorkers()).now).toBe(0);
});

test("a removal ends a merge that is still running", async ({ page }) => {
  await openMerge(page, [pdf("long.pdf", 500), ...letters.slice(0, 2)]);

  // Removed in the same moment, before the merge can finish.
  await tool(page).evaluate((element) => {
    const click = (selector: string) =>
      element.querySelector<HTMLElement>(selector)!.click();

    click(".organize-bar__primary");
    click('[aria-label="Remove a.pdf"]');
  });
  await expect(bar(page)).toContainText("2 PDFs will become one PDF");
  await page.waitForTimeout(1500);
  await expect(downloadLink(page)).toHaveCount(0);
  await expect(button(page, "Merge PDFs")).toBeEnabled();
  await button(page, "Remove long.pdf").click();
  expect(await readWidths(await merge(page))).toEqual(widthsOf("b"));
});

test("removed PDFs stay selected for all tools", async ({ page }) => {
  await openMerge(page, letters.slice(0, 3));
  await button(page, "Move c.pdf earlier").click();
  await button(page, "Remove b.pdf").click();
  await expectOrder(page, "acB");

  // The home page still has every file, and can take one away from all tools.
  await page.getByRole("link", { name: "LocalFiles.org" }).click();
  await expect(page.locator(".workspace-files__name")).toHaveText([
    "a.pdf",
    "b.pdf",
    "c.pdf",
  ]);
  await page.locator(".tool-option", { hasText: "Merge PDF" }).click();
  await expectOrder(page, "acB");

  // New files join the end, and what was removed stays so.
  // Not the field of the home page, which can still be there for a moment.
  await page
    .locator(".carried-files input[type=file]")
    .setInputFiles(letters.slice(3, 4));
  await expectOrder(page, "acBd");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("acd"));

  await page.getByRole("link", { name: "LocalFiles.org" }).click();
  await page
    .locator(".workspace-files")
    .getByRole("button", { name: /^Remove c\.pdf/ })
    .click();
  await page.locator(".tool-option", { hasText: "Merge PDF" }).click();
  await expectOrder(page, "aBd");
  await expect(downloadLink(page)).toHaveCount(0);
  await button(page, "Undo").click();
  await expectOrder(page, "abd");
  // The step before only moved the PDF that is gone.
  await expect(button(page, "Undo")).toHaveAttribute("aria-disabled", "true");
  await button(page, "Redo").click();
  await expectOrder(page, "aBd");
  await button(page, "Reset tool").click();
  await expectOrder(page, "abd");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("abd"));

  await button(page, "Remove a.pdf").click();
  await page.getByRole("button", { name: "Clear files" }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("a.pdf")).toHaveCount(0);
});

test("adding and removing PDFs keeps the order and its history", async ({
  page,
}) => {
  await page.goto("/#merge");

  const input = page.locator("#merge-file-input");

  await input.setInputFiles(letters.slice(0, 3));
  await button(page, "Move c.pdf to position").click();
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await expectOrder(page, "cab");
  await merge(page);
  await input.setInputFiles(letters.slice(3));
  await expectOrder(page, "cabde");
  await expect(downloadLink(page)).toHaveCount(0);
  await button(page, "Move e.pdf earlier").click();
  await button(page, "Remove c.pdf").click();
  await expectOrder(page, "Cabed");

  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await expectOrder(page, "cabde");
  await button(page, "Undo").click();
  await expectOrder(page, "abcde");
  await button(page, "Redo").click();
  await button(page, "Redo").click();
  await button(page, "Redo").click();
  await expectOrder(page, "Cabed");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("abed"));

  await page.getByRole("button", { name: "Clear files" }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(downloadLink(page)).toHaveCount(0);
});

test("only a drag of the PDF itself moves it", async ({ page }) => {
  await openMerge(page, letters);
  await merge(page);

  // Not from a button, and not if it is dropped where it was or given up.
  const start = (await button(page, "Move a.pdf later").boundingBox())!;

  await page.mouse.move(start.x + 20, start.y + 20);
  await page.mouse.down();
  await page.mouse.move(start.x + 20, start.y + 300, { steps: 5 });
  await expect(page.locator(".page-ghost")).toHaveCount(0);
  await page.mouse.up();

  await drag(page, card(page, "a.pdf"), card(page, "a.pdf"), "below");
  await expect(page.locator(".page-ghost")).toBeVisible();
  await page.mouse.up();
  await expectOrder(page, "abcde");

  await drag(page, card(page, "a.pdf"), card(page, "c.pdf"), "below");
  await page.keyboard.press("Escape");
  await expect(page.locator(".page-ghost")).toHaveCount(0);
  await page.mouse.up();
  await expectOrder(page, "abcde");
  await expect(button(page, "Undo")).toHaveAttribute("aria-disabled", "true");
  await expect(downloadLink(page)).toBeVisible();
});

test("the pages of one PDF can be looked at without changing anything", async ({
  page,
}) => {
  await openMerge(page, [
    ...letters.slice(0, 2),
    pdf("c.pdf", 12, { from: 301 }),
    letters[3],
  ]);
  await button(page, "Move d.pdf earlier").click();
  await merge(page);
  await page.mouse.move(0, 0);

  const readState = async () => ({
    bar: await bar(page).textContent(),
    names: await names(page).allTextContents(),
    url: await downloadLink(page).getAttribute("href"),
  });
  const before = await readState();
  const show = (name: string) => button(page, `Show pages of ${name}`);
  const hide = (name: string) => button(page, `Hide pages of ${name}`);

  await show("c.pdf").click();
  await expect(hide("c.pdf")).toBeFocused();
  await expect(grid(page).locator(".page-tile")).toHaveCount(12);
  await expect(grid(page).locator("canvas")).toHaveCount(12);

  // Every size of the other tools.
  const columns = async () =>
    grid(page)
      .locator(".page-tile")
      .evaluateAll((tiles) => {
        const tops = tiles.map((tile) =>
          Math.round(tile.getBoundingClientRect().top),
        );

        return tops.filter((top) => top === tops[0]).length;
      });
  const seen = [await columns()];

  for (const name of [
    ...Array<string>(2).fill("Smaller pages"),
    ...Array<string>(7).fill("Larger pages"),
  ]) {
    await button(page, name).click();
    seen.push(await columns());
    expect(await getOverflow(page)).toBe(0);
  }
  expect(seen).toEqual([6, 8, 10, 8, 6, 5, 4, 3, 2, 1]);
  await expect(button(page, "Larger pages")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  for (let step = 0; step < 5; step += 1) {
    await button(page, "Smaller pages").click();
  }

  // One page, by its glass, by a click anywhere on it, and by the keyboard.
  const page3 = grid(page).locator('[data-view-page="3"]');
  const dialog = page.locator("dialog[open]");

  await page3.click({ position: { x: 40, y: 40 } });
  await expect(dialog).toHaveAccessibleName("Page 3");
  await expect(dialog.locator("canvas")).toBeVisible();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(button(page, "Magnify page 3")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveAccessibleName("Page 4");
  await dialog.getByRole("button", { name: "Close" }).click();

  // The pages cannot be dragged, selected, turned, or deleted.
  const from = (await page3.boundingBox())!;

  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y - 150, { steps: 5 });
  await expect(page.locator(".page-ghost")).toHaveCount(0);
  await page.mouse.up();
  await expect(
    grid(page).getByRole("button", { name: /rotate|delete|move/i }),
  ).toHaveCount(0);

  // Another PDF takes over, and stays where its button was.
  const top = (await card(page, "d.pdf").boundingBox())!.y;

  await show("d.pdf").click();
  await expect(grid(page)).toHaveCount(1);
  await expect(hide("c.pdf")).toHaveCount(0);
  await expect(grid(page).locator("canvas")).toHaveCount(1);
  expect(
    Math.abs((await card(page, "d.pdf").boundingBox())!.y - top),
  ).toBeLessThan(80);
  await hide("d.pdf").click();
  await expect(show("d.pdf")).toBeFocused();
  await expect(grid(page)).toHaveCount(0);

  await page.mouse.move(0, 0);
  expect(await readState()).toEqual(before);

  // Shown pages stay with their PDF when it moves.
  await show("b.pdf").click();
  await button(page, "Move b.pdf earlier").click();
  await expectOrder(page, "badc");
  await expect(rows(page).first().locator(".merge-pages canvas")).toHaveCount(
    2,
  );
});

test("a long PDF can be looked at, left, and dragged past", async ({
  page,
}) => {
  test.slow();
  await openMerge(page, [
    letters[0],
    pdf("b.pdf", 2000),
    letters[2],
    letters[3],
  ]);
  await button(page, "Show pages of b.pdf").click();
  await expect(grid(page).locator("canvas").first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 30_000));
  await expect(grid(page).locator(".page-tile:not(:has(canvas))")).toHaveCount(
    0,
  );
  expect(await grid(page).locator(".page-tile").count()).toBeLessThan(80);

  // The way back is always in view, and leads to the PDF.
  const hide = button(page, "Hide pages of b.pdf");

  await expect(hide).toBeInViewport({ ratio: 1 });
  await hide.click();
  await expect(card(page, "b.pdf")).toBeInViewport({ ratio: 1 });
  await expect(button(page, "Show pages of b.pdf")).toBeFocused();

  // During a drag, the pages are out of the way.
  await button(page, "Show pages of b.pdf").click();
  await expect(grid(page).locator("canvas").first()).toBeVisible();
  await card(page, "d.pdf").scrollIntoViewIfNeeded();
  await drag(page, card(page, "d.pdf"), card(page, "a.pdf"), "above");
  await expect(grid(page)).toBeHidden();
  await page.mouse.up();
  await expectOrder(page, "dabc");
  await expect(grid(page)).toBeVisible();
  await expect(card(page, "d.pdf")).toBeInViewport();
});

test("many PDFs are never open at the same time", async ({ page }) => {
  const getWorkers = await countWorkers(page);
  const files = Array.from({ length: 40 }, (_, index) =>
    pdf(`part-${index + 1}.pdf`, 3, { from: 200 + index }),
  );

  await openMerge(page, files);
  await expect(card(page, "part-1.pdf").locator("canvas")).toBeVisible();
  await expect.poll(async () => (await getWorkers()).now).toBe(0);
  // Only those in view were opened, and two at a time.
  expect((await getWorkers()).most).toBeGreaterThan(1);
  expect((await getWorkers()).started).toBeLessThan(40);
  expect((await getWorkers()).most).toBeLessThanOrEqual(4);

  // From one end to the other, so that many are cancelled while they are opened.
  for (let step = 0; step < 16; step += 1) {
    await page.evaluate(() => window.scrollBy(0, 400));
    await page.waitForTimeout(70 + step * 5);
  }
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(card(page, "part-40.pdf").locator("canvas")).toBeVisible();
  expect((await getWorkers()).most).toBeLessThanOrEqual(4);
  await expect(card(page, "part-40.pdf").locator("canvas")).toBeVisible();
  await button(page, "Move part-40.pdf to position").click();
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await expect(names(page).first()).toHaveText("part-40.pdf");
  await expect(card(page, "part-40.pdf")).toBeInViewport({ ratio: 1 });
  await expect(card(page, "part-40.pdf").locator("canvas")).toBeVisible();

  await button(page, "Show pages of part-40.pdf").click();
  await expect(grid(page).locator("canvas")).toHaveCount(3);
  await expect.poll(async () => (await getWorkers()).now).toBe(2);
  expect((await getWorkers()).most).toBeLessThanOrEqual(6);
  await button(page, "Hide pages of part-40.pdf").click();
  await expect.poll(async () => (await getWorkers()).now).toBe(0);

  const pages = await readWidths(await merge(page));

  expect(pages).toHaveLength(120);
  expect(pages.slice(0, 4)).toEqual([239, 240, 241, 200]);
});

test("opening a PDF ends when it is cancelled, whatever it waits for", async ({
  page,
}) => {
  await page.goto("/");

  // An opening that never ended would keep one of the two places for good, and
  // after the second one no more first pages would be drawn.
  const outcomes = await page.evaluate(
    async ({ bytes, path }) => {
      const { openPdfPreview } = await import(path);
      const postMessage = Worker.prototype.postMessage;
      const outcomes: Record<string, string> = {};

      for (const action of ["GetPermissions", "GetAttachments", "GetPage"]) {
        const controller = new AbortController();

        Worker.prototype.postMessage = function (
          this: Worker,
          message: { action?: string },
          ...rest: []
        ) {
          if (message.action === action) {
            controller.abort();
          }

          postMessage.call(this, message, ...rest);
        };
        outcomes[action] = await Promise.race([
          openPdfPreview(new Uint8Array(bytes), controller.signal).then(
            () => "opened",
            (error: Error) => error.name,
          ),
          new Promise<string>((resolve) =>
            setTimeout(() => resolve("still waiting"), 3000),
          ),
        ]);
      }

      return outcomes;
    },
    {
      bytes: [...letters[2].buffer],
      path: `/@fs/${join(process.cwd(), "packages/pdf/src/preview.ts").replaceAll("\\", "/")}`,
    },
  );

  expect(outcomes).toEqual({
    GetAttachments: "AbortError",
    GetPage: "AbortError",
    GetPermissions: "AbortError",
  });
});

test("previews end with their PDF, their files, and their tool", async ({
  page,
}) => {
  const getWorkers = await countWorkers(page);

  await openMerge(page, letters);
  await button(page, "Show pages of c.pdf").click();
  await expect(grid(page).locator("canvas")).toHaveCount(3);
  await expect.poll(async () => (await getWorkers()).now).toBe(2);

  // Another tool, and back.
  await page.goto("/#privacy");
  await expect.poll(async () => (await getWorkers()).now).toBe(0);
  await expect(page.locator("#merge canvas")).toHaveCount(0);
  await page.goBack();
  await expect(grid(page).locator("canvas")).toHaveCount(3);
  await expect(card(page, "a.pdf").locator("canvas")).toBeVisible();

  await button(page, "Remove c.pdf").click();
  await expect(grid(page)).toHaveCount(0);
  await expect.poll(async () => (await getWorkers()).now).toBe(0);

  // Changed while the pictures are still being drawn.
  await button(page, "Reset tool").click();
  await expectOrder(page, "abcde");
  await button(page, "Remove c.pdf").click();
  await button(page, "Show pages of e.pdf").click();
  await button(page, "Move e.pdf to position").click();
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await expectOrder(page, "eabCd");
  await expect(rows(page).first().locator(".merge-pages canvas")).toHaveCount(
    2,
  );
  await expect(
    page.locator("#merge .merge-document__cover canvas"),
  ).toHaveCount(5);
  // Each has its own first page, which are all of different widths.
  expect(
    await page
      .locator("#merge .merge-document__cover canvas")
      .evaluateAll((canvases) =>
        (canvases as HTMLCanvasElement[]).map(
          ({ height, width }) => Math.round((width / height) * 10) / 10,
        ),
      ),
  ).toEqual([1.7, 0.3, 0.7, 1, 1.3]);

  await button(page, "Show pages of a.pdf").click();
  await page.getByRole("button", { name: "Clear files" }).click();
  await expect(page.locator("#merge canvas")).toHaveCount(0);
  await expect.poll(async () => (await getWorkers()).now).toBe(0);
});

test("PDFs are merged also if they cannot be shown", async ({ page }) => {
  await page.route(/pdfEngine/, (route) => route.abort());
  await openMerge(page, letters);
  await expect(card(page, "a.pdf")).toContainText("No preview");
  await button(page, "Show pages of b.pdf").click();
  await expect(grid(page)).toContainText(
    "The pages of this PDF cannot be shown. You can still merge it.",
  );
  await expect(grid(page).locator(".page-tile")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await button(page, "Hide pages of b.pdf").click();

  await button(page, "Move e.pdf earlier").click();
  await drag(page, card(page, "a.pdf"), card(page, "b.pdf"), "below");
  await page.mouse.up();
  await expectOrder(page, "baced");
  expect(await readWidths(await merge(page))).toEqual(widthsOf("baced"));
});

test("no page is shown if the two libraries count them differently", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const paths = [
      "/node_modules/.vite/deps/react.js",
      "/node_modules/.vite/deps/react-dom_client.js",
      "/src/MergePdfPage.tsx",
    ];
    const [react, reactDom, { MergePdfPage }] = await Promise.all(
      paths.map((path) => import(path)),
    );
    const root = document.createElement("div");
    const harness = window as typeof window & { openCount?: number };

    harness.openCount = 0;
    root.id = "merge";
    document.body.replaceChildren(root);
    (reactDom.createRoot ?? reactDom.default.createRoot)(root).render(
      (react.createElement ?? react.default.createElement)(MergePdfPage, {
        openPreview: async () => {
          harness.openCount! += 1;

          return {
            destroy: async () => {
              harness.openCount! -= 1;
            },
            pageCount: 7,
            renderPage: async () => document.createElement("canvas"),
          };
        },
      }),
    );
  });
  await page.locator("#merge-file-input").setInputFiles(letters.slice(0, 2));
  await expect(card(page, "a.pdf")).toContainText("No preview");
  await expect(card(page, "b.pdf")).toContainText("No preview");
  await button(page, "Show pages of b.pdf").click();
  await expect(grid(page)).toContainText("cannot be shown");
  await expect(page.locator("#merge canvas")).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as typeof window & { openCount?: number }).openCount,
    ),
  ).toBe(0);
  expect(await readWidths(await merge(page))).toEqual(widthsOf("ab"));
});

test("hidden layers stay hidden, or nothing is merged", async ({ page }) => {
  /** One page with a red square that is always shown and a blue one on a layer. */
  const layered = (name: string, configuration: string, alternatives = "") => {
    const content =
      "1 0 0 rg 0 0 100 100 re f /OC /L BDC 0 0 1 rg 100 0 100 100 re f EMC";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R /OCProperties 5 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R
         /Resources << /Properties << /L 6 0 R >> >> >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      `<< /OCGs [6 0 R] /D << ${configuration} >> ${alternatives} >>`,
      "<< /Type /OCG /Name (notes) >>",
    ];

    return {
      buffer: Buffer.from(
        `%PDF-1.7\n${objects
          .map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`)
          .join("")}trailer\n<< /Size 7 /Root 1 0 R >>\n%%EOF`,
        "latin1",
      ),
      mimeType: "application/pdf",
      name,
    };
  };
  const hidden = layered("a.pdf", "/OFF [6 0 R]");
  const shown = layered("b.pdf", "");
  const incompatible = layered("c.pdf", "/Intent /All /OFF [6 0 R]");

  await openMerge(page, [hidden, shown, incompatible]);
  await button(page, "Merge PDFs").click();
  await expect(tool(page).getByRole("alert")).toContainText(
    "“a.pdf” and “c.pdf” have layers with settings that can't be combined.",
  );
  await expect(downloadLink(page)).toHaveCount(0);

  // Chrome would hide the layer of this one, although the default does not.
  await openMerge(page, [
    hidden,
    shown,
    layered("d.pdf", "", "/Configs [<< /Intent /View /OFF [6 0 R] >>]"),
  ]);
  await button(page, "Merge PDFs").click();
  await expect(tool(page).getByRole("alert")).toContainText(
    "“d.pdf” has alternative layer settings that can't be kept",
  );
  await expect(tool(page).getByRole("alert")).toContainText(
    "No file was created.",
  );
  await expect(downloadLink(page)).toHaveCount(0);

  // The advice in the message works.
  await button(page, "Remove d.pdf").click();
  await expect(tool(page).getByRole("alert")).toHaveCount(0);
  await button(page, "Merge PDFs").click();

  const downloading = page.waitForEvent("download");

  await downloadLink(page).click();

  // The merged PDF is read again by the tool, whose pictures show what is visible.
  await openMerge(page, [
    {
      buffer: await readFile(await (await downloading).path()),
      mimeType: "application/pdf",
      name: "merged.pdf",
    },
    hidden,
  ]);
  await button(page, /^Show pages of merged\.pdf/).click();

  const pictures = grid(page).locator("canvas");

  await expect(pictures).toHaveCount(2);

  const colors = await pictures.evaluateAll((canvases) =>
    (canvases as HTMLCanvasElement[]).map((canvas) =>
      [0.25, 0.75].map((x) =>
        [
          ...canvas
            .getContext("2d")!
            .getImageData(canvas.width * x, canvas.height / 2, 1, 1).data,
        ].join(),
      ),
    ),
  );

  expect(colors).toEqual([
    ["255,0,0,255", "255,255,255,255"],
    ["255,0,0,255", "0,0,255,255"],
  ]);
});

test("PDFs are shown without telling anyone about them", async ({ page }) => {
  const requests: string[] = [];

  page.on("request", (request) => requests.push(request.url()));
  await openMerge(page, [pdf("confidential.pdf", 3), letters[0]]);
  await button(page, "Show pages of confidential.pdf").click();
  await expect(grid(page).locator("canvas")).toHaveCount(3);
  await merge(page);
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

  test("a swipe scrolls, and a held PDF or its handle is dragged", async ({
    page,
  }) => {
    await openMerge(page, letters);

    const touch = await page.context().newCDPSession(page);
    const send = (type: string, x?: number, y?: number) =>
      touch.send("Input.dispatchTouchEvent", {
        touchPoints: x === undefined ? [] : [{ x, y: y! }],
        type: type as "touchStart",
      });
    const swipe = async (x: number, from: number, to: number) => {
      for (let step = 1; step <= 10; step += 1) {
        await send("touchMove", x, from + ((to - from) * step) / 10);
        await page.waitForTimeout(25);
      }
      await page.waitForTimeout(150);
    };
    const scrollToList = async () => {
      await page
        .locator(".merge-list")
        .evaluate((list) =>
          window.scrollBy(0, list.getBoundingClientRect().top - 20),
        );
      await page.waitForTimeout(150);
    };
    const place = async (name: string) =>
      (await card(page, name).boundingBox())!;

    await scrollToList();

    const start = await place("b.pdf");
    const before = await page.evaluate(() => window.scrollY);

    await send("touchStart", start.x + 200, start.y + 40);
    await swipe(200, start.y + 40, start.y - 120);
    await send("touchEnd");
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(
      before + 50,
    );
    await expectOrder(page, "abcde");

    // Held still first, then dragged.
    await page.waitForTimeout(400);
    await scrollToList();

    const held = await place("a.pdf");

    await send("touchStart", held.x + 200, held.y + 40);
    await expect(page.locator(".page-ghost")).toBeVisible();

    const below = await place("b.pdf");

    await swipe(200, held.y + 40, below.y + below.height + 30);
    await send("touchEnd");
    await expectOrder(page, "bacde");

    // The handle needs no wait.
    const handle = (await rows(page)
      .nth(1)
      .locator(".merge-document__grip")
      .boundingBox())!;
    const first = await place("b.pdf");

    await send("touchStart", handle.x + 12, handle.y + 30);
    await swipe(handle.x + 12, handle.y + 30, first.y + 5);
    await send("touchEnd");
    await expectOrder(page, "abcde");
  });

  for (const width of [320, 360, 390]) {
    test(`everything fits a ${width}px screen`, async ({ page }) => {
      await page.setViewportSize({ height: 640, width });
      await openMerge(page, [
        pdf(`a-rather-long-file-name-${"without-any-spaces".repeat(4)}.pdf`, 9),
        ...letters,
      ]);
      // Phones have fonts of about this width. That of Linux on GitHub is much wider.
      await page.addStyleTag({ content: ":root { font-family: Arial; }" });

      const expectFit = async () => {
        expect(await getOverflow(page)).toBe(0);
        expect((await bar(page).boundingBox())!.height).toBeLessThan(640 / 3);
      };

      await expectFit();
      for (const name of ["earlier", "later", "to position"]) {
        const box = (await button(page, `Move c.pdf ${name}`).boundingBox())!;

        expect(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(44);
      }
      await button(page, "Move c.pdf to position").tap();
      await expectFit();
      // The form is in view, above the bar.
      const form = (await tool(page).locator("form").boundingBox())!;

      expect(form.y + form.height).toBeLessThanOrEqual(
        (await bar(page).boundingBox())!.y + 1,
      );
      await tool(page).getByRole("textbox").fill("1");
      await button(page, "Move").tap();
      await expect(names(page).first()).toHaveText("c.pdf");
      await button(page, "Remove d.pdf").tap();
      await expectFit();
      await expect(button(page, "Restore d.pdf")).toBeInViewport({ ratio: 1 });
      expect(
        (await button(page, "Restore d.pdf").boundingBox())!.height,
      ).toBeGreaterThanOrEqual(44);
      await button(page, "Show pages of c.pdf").tap();
      await expect(grid(page).locator("canvas")).toHaveCount(3);
      await expectFit();
      await button(page, "Magnify page 2").tap();
      await expect(page.locator("dialog[open] canvas")).toBeVisible();
      await page.locator("dialog").getByRole("button").tap();
      await button(page, "Hide pages of c.pdf").tap();
      await button(page, "Merge PDFs").tap();
      await expect(downloadLink(page)).toBeVisible();
      expect(await getOverflow(page)).toBe(0);
    });
  }
});
