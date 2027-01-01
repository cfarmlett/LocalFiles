import { expect, test, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";

import { appOrigin, appOriginPattern } from "./origin";

type TestPage = Readonly<{ rotate?: number }>;

/**
 * Builds a synthetic PDF whose pages can be told apart: each has its own size
 * and a square in its own color in the lower-left corner.
 */
function makePdf(pages: readonly TestPage[], catalog = ""): Buffer {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages
      .map((_, index) => `${index * 2 + 3} 0 R`)
      .join(" ")}] >>`,
    ...pages.flatMap(({ rotate = 0 }, index) => {
      const content = `${getMarkerColor(index + 1)
        .map((value) => value / 255)
        .join(" ")} rg 0 0 70 70 re f`;

      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${
          200 + (index % 20) * 10
        } 300] /Rotate ${rotate} /Contents ${index * 2 + 4} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  const offsets: number[] = [];
  let body = "%PDF-1.4\n";

  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xrefOffset = body.length;

  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  body += `startxref\n${xrefOffset}\n%%EOF`;

  return Buffer.from(body, "latin1");
}

function getMarkerColor(pageNumber: number): readonly number[] {
  return [
    (pageNumber % 4) * 60,
    (Math.floor(pageNumber / 4) % 4) * 60,
    (Math.floor(pageNumber / 16) % 4) * 60,
  ];
}

function pdf(name: string, pages: number | readonly TestPage[]) {
  return {
    name,
    mimeType: "application/pdf",
    buffer: makePdf(
      typeof pages === "number"
        ? Array.from({ length: pages }, () => ({}))
        : pages,
    ),
  };
}

type TestFile = ReturnType<typeof pdf>;

/** What a document can have besides its pages, as far as a program can tell. */
const features = {
  files: `/EmbeddedFiles << /Names [(a.txt) << /Type /Filespec /F (a.txt) >>] >>`,
  scripts: `/JavaScript << /Names [(init) << /S /JavaScript /JS (0;) >>] >>`,
  signature: `/AcroForm << /SigFlags 3 /Fields [<< /FT /Sig /T (signature) /V <<
    /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached
    /ByteRange [0 100 110 100] /Contents <00> >> >>] >>`,
  tags: `/MarkInfo << /Marked true >>
    /StructTreeRoot << /Type /StructTreeRoot >>`,
};

/** Three pages in a document with some of these features. */
function pdfWith(
  name: string,
  ...wanted: readonly (keyof typeof features)[]
): TestFile {
  const get = (feature: keyof typeof features) =>
    wanted.includes(feature) ? features[feature] : "";

  return {
    ...pdf(name, 0),
    buffer: makePdf(
      [{}, {}, {}],
      `/Names << ${get("files")} ${get("scripts")} >>
        ${get("signature")} ${get("tags")}`,
    ),
  };
}

async function openOrganize(page: Page, file: TestFile): Promise<void> {
  await page.goto("/");
  await page.locator("#workspace-file-input").setInputFiles(file);
  await page.locator(".tool-option", { hasText: "Organize Pages" }).click();
  await expect(tiles(page).first()).toBeVisible();
}

/**
 * After a swipe the page can glide on, and scrolling to the top does not stop it. A
 * touch in the meantime belongs to the scrolling, so the browser ends any drag.
 */
async function waitUntilAtRest(page: Page): Promise<void> {
  await page.evaluate(async () => {
    let position = window.scrollY;

    for (let unchanged = 0; unchanged < 10; unchanged += 1) {
      await new Promise(requestAnimationFrame);

      if (window.scrollY !== position) {
        position = window.scrollY;
        unchanged = -1;
      }
    }
  });
}

function tiles(page: Page) {
  return page.locator("[data-drag-page]");
}

/** The placeholder of a deleted page, by its original number. */
function placeholder(page: Page, pageNumber: number) {
  return page.getByRole("button", {
    name: `Restore deleted page, was page ${pageNumber}`,
    exact: true,
  });
}

/** Everything in the grid, in order. Deleted pages are negative. */
function shownPlaces(page: Page): Promise<number[]> {
  return page
    .locator("[data-page]")
    .evaluateAll((elements) =>
      elements.map(
        (element) =>
          Number((element as HTMLElement).dataset.page) *
          (element.querySelector("[data-drag-page]") === null ? -1 : 1),
      ),
    );
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function downloadLink(page: Page) {
  return page.locator("#organize").getByRole("link", { name: "Download PDF" });
}

/** The original page numbers, in the order in which the pages are shown. */
function shownPages(page: Page): Promise<number[]> {
  return tiles(page).evaluateAll((elements) =>
    elements.map((element) =>
      Number((element as HTMLElement).dataset.dragPage),
    ),
  );
}

/**
 * What the user sees of each page: its proportions and the colors in its four
 * corners, after the rotation shown on screen.
 */
async function describePictures(page: Page) {
  await expect(page.locator("[data-drag-page]:not(:has(canvas))")).toHaveCount(
    0,
  );

  return tiles(page).evaluateAll((elements) =>
    elements.map((element) => {
      const source = element.querySelector("canvas")!;
      const { transform } =
        element.querySelector<HTMLElement>(".page-picture")!.style;
      const degrees = Number(/rotate\((-?\d+)deg\)/.exec(transform)?.[1] ?? 0);
      const isSideways = degrees % 180 !== 0;
      const canvas = document.createElement("canvas");

      canvas.width = isSideways ? source.height : source.width;
      canvas.height = isSideways ? source.width : source.height;

      const context = canvas.getContext("2d")!;

      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate((degrees * Math.PI) / 180);
      context.drawImage(source, -source.width / 2, -source.height / 2);

      const inset = 12;
      const corners = [
        [inset, inset],
        [canvas.width - inset, inset],
        [canvas.width - inset, canvas.height - inset],
        [inset, canvas.height - inset],
      ].map(([x, y]) =>
        // Rounded, because pictures are not drawn to the exact color.
        [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]
          .map((value) => Math.round(value / 60) * 60)
          .join(),
      );

      return { corners, height: canvas.height, width: canvas.width };
    }),
  );
}

async function createAndDownload(page: Page) {
  await page.getByRole("button", { name: /^Create PDF/ }).click();

  const downloadPromise = page.waitForEvent("download");

  await downloadLink(page).click();

  const download = await downloadPromise;

  return {
    buffer: await readFile(await download.path()),
    mimeType: "application/pdf",
    name: download.suggestedFilename(),
  };
}

async function dragPage(page: Page, from: number, before: number) {
  // Pages slide to their places. They have to stand still to be measured.
  await page.evaluate(() =>
    Promise.allSettled(
      document.getAnimations().map((animation) => animation.finished),
    ),
  );

  const source = (await tiles(page).nth(from).boundingBox())!;
  const target = (await tiles(page).nth(before).boundingBox())!;

  await page.mouse.move(source.x + 40, source.y + 40);
  await page.mouse.down();
  await page.mouse.move(target.x + 30, target.y + 50, { steps: 8 });
  await page.mouse.up();
}

test("the new PDF has the pages that were shown, as they were shown", async ({
  page,
}) => {
  const file = pdf("report.pdf", [
    {},
    { rotate: 90 },
    {},
    { rotate: 180 },
    {},
    {},
    { rotate: 270 },
    {},
  ]);

  await openOrganize(page, file);
  await expect(tiles(page)).toHaveCount(8);

  // One session combines a drag, turns, a bulk move and deletions.
  await dragPage(page, 5, 1);
  await expect.poll(() => shownPages(page)).toEqual([1, 6, 2, 3, 4, 5, 7, 8]);
  await page.mouse.move(0, 0);
  await tiles(page).nth(0).click();
  await tiles(page).nth(2).click();
  await button(page, "Rotate right").click();
  await button(page, "Move later").click();
  await button(page, "Clear selection").click();
  await tiles(page).nth(6).click();
  await button(page, "Rotate left").click();
  await button(page, "Clear selection").click();
  await tiles(page).nth(4).click();
  await tiles(page)
    .nth(5)
    .click({ modifiers: ["Shift"] });
  await button(page, "Delete selected").click();

  const shown = await shownPages(page);
  const pictures = await describePictures(page);

  expect(shown).toHaveLength(6);
  expect([...shown].sort()).not.toContain(5);

  const result = await createAndDownload(page);

  expect(result.name).toBe("report-organized.pdf");

  await openOrganize(page, result);
  await expect(tiles(page)).toHaveCount(6);
  expect(await describePictures(page)).toEqual(pictures);
});

test("dragging a selected page takes the whole selection along", async ({
  page,
}) => {
  await openOrganize(page, pdf("report.pdf", 6));
  await tiles(page).nth(0).click();
  await tiles(page).nth(2).click();
  await dragPage(page, 0, 4);
  await expect.poll(() => shownPages(page)).toEqual([2, 4, 1, 3, 5, 6]);

  // The drag itself neither selects nor clears anything.
  await expect(page.locator('[aria-pressed="true"]')).toHaveCount(2);
  await button(page, "Undo").click();
  await expect.poll(() => shownPages(page)).toEqual([1, 2, 3, 4, 5, 6]);
  await button(page, "Redo").click();
  await expect.poll(() => shownPages(page)).toEqual([2, 4, 1, 3, 5, 6]);
});

test("a page dropped before the screen could catch up is not lost", async ({
  page,
}) => {
  await openOrganize(page, pdf("report.pdf", 6));

  // All in one go, as when a quick drag meets a busy computer.
  await tiles(page).evaluateAll((elements) => {
    const [from, to] = [elements[0], elements[3]].map((element) =>
      element.getBoundingClientRect(),
    );
    const send = (type: string, x: number, y: number, buttons: number) =>
      elements[0].dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          buttons,
          clientX: x,
          clientY: y,
          isPrimary: true,
          pointerId: 1,
          pointerType: "mouse",
        }),
      );

    // Only real pointers can be captured.
    Element.prototype.setPointerCapture = () => undefined;
    send("pointerdown", from.x + 40, from.y + 40, 1);
    send("pointermove", from.x + 80, from.y + 40, 1);
    send("pointermove", to.x + 10, to.y + 40, 1);
    send("pointerup", to.x + 10, to.y + 40, 0);
  });
  await expect.poll(() => shownPages(page)).toEqual([2, 3, 1, 4, 5, 6]);
});

test("everything can be done from the keyboard", async ({ page }) => {
  await openOrganize(page, pdf("report.pdf", 6));
  await tiles(page).first().focus();

  await page.keyboard.press("ArrowRight");
  await expect(tiles(page).nth(1)).toBeFocused();
  await page.keyboard.press("Delete");
  await expect.poll(() => shownPages(page)).toEqual([1, 3, 4, 5, 6]);

  // The focus stays in place, so a mistake is one key away from being undone.
  await expect(placeholder(page, 2)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tiles(page).nth(1)).toBeFocused();
  await expect.poll(() => shownPages(page)).toEqual([1, 2, 3, 4, 5, 6]);
  await page.keyboard.press("Delete");
  await expect(placeholder(page, 2)).toBeFocused();

  // That also holds when a shortcut brings the page back and removes it again.
  await page.keyboard.press("Control+z");
  await expect(tiles(page).nth(1)).toBeFocused();
  await page.keyboard.press("Control+y");
  await expect(placeholder(page, 2)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tiles(page).nth(1)).toBeFocused();

  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.locator('[aria-pressed="true"]')).toHaveCount(2);
  await button(page, "Move to position").focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByLabel("Move 2 pages to position", { exact: true }),
  ).toBeFocused();
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Enter a position from 1 to 5.")).toBeVisible();
  await page.keyboard.press("Backspace");
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await expect.poll(() => shownPages(page)).toEqual([3, 4, 1, 5, 6]);

  await tiles(page).nth(4).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Page 5, was page 6, rotated left" }),
  ).toBeVisible();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(() => shownPages(page)).toEqual([1, 3, 4, 5, 6]);

  await page.getByRole("button", { name: /^Create PDF/ }).focus();
  await page.keyboard.press("Enter");
  await expect(downloadLink(page)).toBeFocused();
});

test("one deleted page can return without giving up any later work", async ({
  page,
}) => {
  await openOrganize(page, pdf("report.pdf", 9));

  // Page 3 is turned and then deleted by mistake, together with page 6.
  await tiles(page).nth(2).click();
  await button(page, "Rotate right").click();
  await tiles(page).nth(5).click();
  await button(page, "Delete selected").click();
  await expect
    .poll(() => shownPlaces(page))
    .toEqual([1, 2, -3, 4, 5, -6, 7, 8, 9]);

  // Much else is done before the mistake is noticed.
  await tiles(page).nth(0).click();
  await tiles(page).nth(3).click();
  await button(page, "Rotate left").click();
  await button(page, "Move later").click();
  await button(page, "Clear selection").click();
  await dragPage(page, 6, 0);
  await page.mouse.move(0, 0);
  await tiles(page).nth(5).focus();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("button", { name: /^Create PDF/ })).toContainText(
    "6 pages",
  );

  const before = [9, 2, 1, -3, 4, -6, 7, -5, 8];

  await expect.poll(() => shownPlaces(page)).toEqual(before);
  await placeholder(page, 3).click();
  await expect
    .poll(() => shownPlaces(page))
    .toEqual([9, 2, 1, 3, 4, -6, 7, -5, 8]);
  await expect(page.locator('[data-drag-page="3"]')).toHaveAccessibleName(
    /, rotated right$/,
  );

  // Restoring is a step of its own for Undo and Redo.
  await button(page, "Undo").click();
  await expect.poll(() => shownPlaces(page)).toEqual(before);
  await button(page, "Redo").click();
  await expect(placeholder(page, 3)).toHaveCount(0);

  const pictures = await describePictures(page);

  expect(pictures).toHaveLength(7);

  await openOrganize(page, await createAndDownload(page));
  await expect(tiles(page)).toHaveCount(7);
  expect(await describePictures(page)).toEqual(pictures);
});

test("deleted pages take no part in selecting, moving or numbering", async ({
  page,
}) => {
  await openOrganize(page, pdf("report.pdf", 8));
  await tiles(page).nth(1).click();
  await tiles(page).nth(4).click();
  await button(page, "Delete selected").click();
  await expect
    .poll(() => shownPlaces(page))
    .toEqual([1, -2, 3, 4, -5, 6, 7, 8]);
  await expect(page.locator(".page-tile__caption")).toHaveText([
    "1",
    "Deleted, was 2",
    "2 was 3",
    "3 was 4",
    "Deleted, was 5",
    "4 was 6",
    "5 was 7",
    "6 was 8",
  ]);

  const selectedPages = () =>
    page
      .locator('[aria-pressed="true"]')
      .evaluateAll((elements) =>
        elements.map((element) =>
          Number((element as HTMLElement).dataset.dragPage),
        ),
      );

  await button(page, "Select all").click();
  await expect.poll(selectedPages).toEqual([1, 3, 4, 6, 7, 8]);
  await button(page, "Clear selection").click();

  // A range passes over them, and numbers are those of the new PDF.
  await tiles(page).nth(0).click();
  await tiles(page)
    .nth(3)
    .click({ modifiers: ["Shift"] });
  await expect.poll(selectedPages).toEqual([1, 3, 4, 6]);
  await button(page, "Clear selection").click();
  await button(page, "Select by number").click();
  await page.getByLabel("Select pages", { exact: true }).fill("2-4");
  await page.keyboard.press("Enter");
  await expect.poll(selectedPages).toEqual([3, 4, 6]);

  // Turning the selection leaves the deleted page between them alone.
  await button(page, "Rotate right").click();
  await button(page, "Clear selection").click();

  // One step earlier is one position earlier, past the deleted page.
  await tiles(page).nth(1).click();
  await button(page, "Move earlier").click();
  await expect
    .poll(() => shownPlaces(page))
    .toEqual([3, 1, -2, 4, -5, 6, 7, 8]);
  await button(page, "Clear selection").click();

  // A placeholder cannot be dragged, but pages can be dropped beside it.
  const from = (await placeholder(page, 2).boundingBox())!;

  await page.mouse.move(from.x - 20, from.y - 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 300, from.y, { steps: 5 });
  await expect(page.locator(".page-ghost")).toHaveCount(0);
  await page.mouse.up();
  await dragPage(page, 5, 1);
  await expect
    .poll(() => shownPlaces(page))
    .toEqual([3, 8, 1, -2, 4, -5, 6, 7]);

  await placeholder(page, 5).click();
  await expect(
    page.getByRole("button", { name: "Page 5", exact: true }),
  ).toBeVisible();
  await button(page, "Restore all").click();
  await expect.poll(() => shownPlaces(page)).toEqual([3, 8, 1, 2, 4, 5, 6, 7]);
});

test("a PDF needs one page, which can be any deleted one", async ({ page }) => {
  await openOrganize(page, pdf("report.pdf", 4));

  const create = page.getByRole("button", { name: /^Create PDF/ });

  await tiles(page).nth(1).focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await expect(page.getByText("Every page is deleted.")).toBeVisible();
  await expect(create).toBeDisabled();
  await expect(placeholder(page, 2)).toBeFocused();

  await placeholder(page, 3).click();
  await expect.poll(() => shownPlaces(page)).toEqual([-1, -2, 3, -4]);
  await expect(create).toContainText("1 page");

  const pictures = await describePictures(page);

  await openOrganize(page, await createAndDownload(page));
  await expect(tiles(page)).toHaveCount(1);
  expect(await describePictures(page)).toEqual(pictures);
});

test("Reset tool keeps the PDF, and leaving the tool keeps the changes", async ({
  page,
}) => {
  await openOrganize(page, pdf("report.pdf", 4));
  await tiles(page).nth(3).focus();
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: /^Create PDF/ }).click();
  await expect(downloadLink(page)).toBeVisible();

  await page.getByRole("link", { name: "Other tools" }).click();
  await page.locator(".tool-option", { hasText: "Organize Pages" }).click();
  await expect.poll(() => shownPlaces(page)).toEqual([1, 2, 3, -4]);
  await expect(downloadLink(page)).toBeVisible();
  await describePictures(page);

  await button(page, "Reset tool").click();
  await expect.poll(() => shownPages(page)).toEqual([1, 2, 3, 4]);
  await expect(downloadLink(page)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Using report.pdf" }),
  ).toBeVisible();

  await button(page, "Clear files").click();
  await expect(page.locator(".landing h1")).toBeFocused();
  await expect(tiles(page)).toHaveCount(0);
});

test("a change discards a result, so an old one cannot be downloaded", async ({
  page,
}) => {
  await openOrganize(page, pdf("report.pdf", 3));
  await page.getByRole("button", { name: /^Create PDF/ }).click();
  await expect(downloadLink(page)).toBeVisible();
  await tiles(page).nth(0).focus();
  await page.keyboard.press("Delete");
  await expect(downloadLink(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Create PDF/ })).toContainText(
    "2 pages",
  );
  await page.getByRole("button", { name: /^Create PDF/ }).click();
  await expect(downloadLink(page)).toBeVisible();
  await placeholder(page, 1).click();
  await expect(downloadLink(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Create PDF/ })).toContainText(
    "3 pages",
  );
});

type Held = Readonly<{ waiting: () => number; release: () => Promise<void> }>;

/** Holds back a script, so that the work it does cannot finish yet. */
async function hold(page: Page, url: RegExp): Promise<Held> {
  const held: (() => Promise<void>)[] = [];

  await page.route(url, (route) => {
    held.push(() => route.continue().catch(() => undefined));
  });

  return {
    waiting: () => held.length,
    async release() {
      await page.unroute(url);
      await Promise.all(held.map((proceed) => proceed()));
      // Time for anything out of date to show up, if it is going to.
      await page.waitForTimeout(400);
    },
  };
}

for (const [name, interrupt] of [
  ["a change", (page: Page) => button(page, "Undo").click()],
  ["Restore", (page: Page) => placeholder(page, 1).click()],
  ["Reset tool", (page: Page) => button(page, "Reset tool").click()],
] as const) {
  test(`${name} while the PDF is being created stops that run`, async ({
    page,
  }) => {
    const worker = await hold(page, /organizeWorker.*worker_file/);

    await openOrganize(page, pdf("report.pdf", 3));
    await tiles(page).nth(0).focus();
    await page.keyboard.press("Delete");
    await page.getByRole("button", { name: /^Create PDF/ }).click();
    await expect(page.getByText("Creating...")).toBeVisible();
    await expect.poll(worker.waiting).toBe(1);
    await interrupt(page);
    await expect(
      page.getByRole("button", { name: /^Create PDF/ }),
    ).toBeEnabled();
    await worker.release();
    await expect(downloadLink(page)).toHaveCount(0);
    await expect.poll(() => shownPages(page)).toEqual([1, 2, 3]);

    await page.getByRole("button", { name: /^Create PDF/ }).click();
    await expect(downloadLink(page)).toContainText("3 pages");
  });
}

test("files cleared while the PDF is being created do not come back", async ({
  page,
}) => {
  const worker = await hold(page, /organizeWorker.*worker_file/);

  await openOrganize(page, pdf("report.pdf", 3));
  await page.getByRole("button", { name: /^Create PDF/ }).click();
  await expect.poll(worker.waiting).toBe(1);
  await button(page, "Clear files").click();
  await worker.release();
  await expect(page.locator(".landing h1")).toBeVisible();
  await expect(downloadLink(page)).toHaveCount(0);
  await expect(page.getByText("report.pdf")).toHaveCount(0);
});

test("another PDF chosen while one is being created replaces it", async ({
  page,
}) => {
  const worker = await hold(page, /organizeWorker.*worker_file/);
  const chooseFile = (name: string) =>
    page.getByRole("button", { name: new RegExp(`^${name}`) }).click();

  await page.goto("/");
  await page
    .locator("#workspace-file-input")
    .setInputFiles([pdf("first.pdf", 4), pdf("second.pdf", 2)]);
  await page.locator(".tool-option", { hasText: "Organize Pages" }).click();
  await chooseFile("first.pdf");
  await expect(tiles(page)).toHaveCount(4);
  await page.getByRole("button", { name: /^Create PDF/ }).click();
  await expect.poll(worker.waiting).toBe(1);
  await button(page, "Use a different PDF").click();
  await chooseFile("second.pdf");
  await expect(tiles(page)).toHaveCount(2);
  await worker.release();
  await expect(downloadLink(page)).toHaveCount(0);
  await page.getByRole("button", { name: /^Create PDF/ }).click();
  await expect(downloadLink(page)).toContainText("2 pages");
});

test("a PDF picked while another is opening replaces it", async ({ page }) => {
  const worker = await hold(page, /pdf\.worker/);

  await page.goto("/#organize");
  await page.locator("#organize-file-input").setInputFiles(pdf("first.pdf", 5));
  await expect.poll(worker.waiting).toBe(1);
  await page
    .locator("#organize-file-input")
    .setInputFiles(pdf("second.pdf", 2));
  await worker.release();
  await expect(tiles(page)).toHaveCount(2);
  await expect(page.getByText("second.pdf, 2 pages.")).toBeVisible();
  await expect(page.getByText("first.pdf")).toHaveCount(0);
});

test("files cleared while the pages are opening do not come back", async ({
  page,
}) => {
  const worker = await hold(page, /pdf\.worker/);

  await page.goto("/");
  await page
    .locator("#workspace-file-input")
    .setInputFiles(pdf("report.pdf", 5));
  await page.locator(".tool-option", { hasText: "Organize Pages" }).click();
  await expect.poll(worker.waiting).toBe(1);
  await button(page, "Clear files").click();
  await worker.release();
  await expect(tiles(page)).toHaveCount(0);
  await expect(page.getByText("report.pdf")).toHaveCount(0);
});

test("a damaged PDF is refused with an explanation", async ({ page }) => {
  await page.goto("/#organize");
  await page.locator("#organize-file-input").setInputFiles({
    buffer: Buffer.from("%PDF-1.4 this is not a document"),
    mimeType: "application/pdf",
    name: "damaged.pdf",
  });
  await expect(page.getByRole("alert")).toContainText(
    "damaged.pdf: The PDF could not be read.",
  );
  await expect(tiles(page)).toHaveCount(0);
});

test("a file that is not a PDF is refused, and the next one opens", async ({
  page,
}) => {
  await page.goto("/#organize");
  await page.locator("#organize-file-input").setInputFiles({
    buffer: Buffer.from("not a pdf"),
    mimeType: "text/plain",
    name: "wrong.txt",
  });
  await expect(page.getByRole("alert")).toContainText(
    "wrong.txt is not a PDF file.",
  );
  await page.locator("#organize-file-input").setInputFiles(pdf("right.pdf", 2));
  await expect(tiles(page)).toHaveCount(2);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a PDF without pages is refused", async ({ page }) => {
  await page.goto("/#organize");
  await page.locator("#organize-file-input").setInputFiles(pdf("none.pdf", 0));
  await expect(page.getByRole("alert")).toContainText(
    "none.pdf: The PDF could not be read.",
  );
});

for (const address of ["reorder", "rotate", "delete"]) {
  test(`the address of the earlier ${address} tool still works`, async ({
    page,
  }) => {
    await page.goto(`/#${address}`);
    await expect(
      page.getByRole("heading", { name: "Organize Pages" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "More Tools" }).click();
    await expect(
      page.getByRole("link", { exact: true, name: "Organize Pages" }),
    ).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    await page.locator("#organize-file-input").setInputFiles(pdf("old.pdf", 3));
    await expect(tiles(page)).toHaveCount(3);

    // The address also works with files that are already open.
    await page.getByRole("link", { name: "LocalFiles.org" }).click();
    await expect(tiles(page).first()).toBeHidden();
    await page.goto(`/#${address}`);
    await expect(
      page.getByRole("heading", { name: "Using old.pdf" }),
    ).toBeVisible();
    await expect(tiles(page)).toHaveCount(3);
  });
}

test("what a new PDF cannot keep is said before and after creating it", async ({
  page,
}) => {
  const signatureNote = page.getByText("This PDF is digitally signed.");
  const tagsNote = page.getByText("Because pages are deleted");
  const create = page.getByRole("button", { name: /^Create PDF/ });
  const result = page.getByRole("region", { name: "Export result" });

  await openOrganize(page, pdfWith("contract.pdf", "signature", "tags"));
  await expect(signatureNote).toHaveCount(2);
  await expect(signatureNote.first()).toBeVisible();
  await expect(tagsNote).toHaveCount(0);

  // Tags stay if every page does, but any new file breaks a signature.
  await create.click();
  await expect(result).toContainText(
    "Its digital signature is no longer valid.",
  );
  await expect(result).not.toContainText("Accessibility tags");

  await tiles(page).nth(1).focus();
  await page.keyboard.press("Delete");
  await expect(tagsNote.first()).toBeVisible();
  await expect(page.getByRole("status").last()).toContainText(
    "1 page deleted. 2 pages left. Because pages are deleted, the new PDF will not keep accessibility tags. Tags help screen readers.",
  );
  await create.click();
  await expect(result).toContainText("Accessibility tags were not kept.");
  await expect(page.getByRole("status").last()).toContainText(
    "Your new PDF is ready to download. Its digital signature is no longer valid. Accessibility tags were not kept.",
  );

  await button(page, "Restore all").or(button(page, "Undo")).last().click();
  await expect(tagsNote.first()).toBeHidden();

  // The notes belong to the file, not to the tool.
  await openOrganize(page, pdf("plain.pdf", 2));
  await tiles(page).nth(0).focus();
  await page.keyboard.press("Delete");
  await expect(signatureNote).toHaveCount(0);
  await expect(tagsNote).toHaveCount(0);
});

test("notes name only what a PDF has and will lose", async ({ page }) => {
  const notes = page.locator(".organize-note");
  const result = page.getByRole("region", { name: "Export result" });
  const create = page.getByRole("button", { name: /^Create PDF/ });
  const filesLost =
    "Because pages are deleted, the new PDF will not keep files attached to the document.";

  for (const [wanted, note, loss] of [
    [["files"], filesLost, "Files attached to the document were not kept."],
    [
      ["scripts"],
      "Because pages are deleted, the new PDF will not keep document scripts. Forms that rely on the scripts may stop working.",
      "Document scripts were not kept.",
    ],
    [
      ["files", "scripts", "tags"],
      "Because pages are deleted, the new PDF will not keep files attached to the document, document scripts, or accessibility tags. Tags help screen readers. Forms that rely on the scripts may stop working.",
      "Files attached to the document, document scripts, and accessibility tags were not kept.",
    ],
    [[], undefined, undefined],
  ] as const) {
    await openOrganize(page, pdfWith("a.pdf", ...wanted));

    // Nothing is lost while every page stays.
    await expect(notes).toHaveCount(0);
    await create.click();
    await expect(result).toContainText("a-organized.pdf is ready");
    await expect(result).not.toContainText("not kept");

    await tiles(page).nth(1).focus();
    await page.keyboard.press("Delete");
    await expect(notes).toHaveText(note === undefined ? [] : [note]);
    await create.click();
    await expect(result).toContainText("2 pages");
    await expect(result).toContainText(loss ?? "a-organized.pdf is ready");

    if (loss === undefined) {
      await expect(result).not.toContainText("not kept");
    }

    // The note goes with the reason for it.
    await placeholder(page, 2).click();
    await expect(notes).toHaveCount(0);
  }
});

test("a lost connection is named if the tool cannot be loaded", async ({
  page,
}) => {
  await page.route(/pdfEngine/, (route) => route.abort());
  await page.goto("/#organize");
  await page.locator("#organize-file-input").setInputFiles(pdf("a.pdf", 2));
  await expect(page.getByRole("alert")).toContainText(
    "The page preview could not be loaded. Check your connection",
  );
});

test("a PDF with thousands of pages stays usable", async ({ page }) => {
  await openOrganize(page, pdf("long.pdf", 3836));

  // Only the pages near the visible part exist.
  expect(await tiles(page).count()).toBeLessThan(80);
  await tiles(page).first().focus();
  await page.keyboard.press("End");
  await expect(
    page.getByRole("button", { name: "Page 3836", exact: true }),
  ).toBeFocused();
  await expect(page.locator('[data-drag-page="3836"] canvas')).toBeVisible();
  expect(await tiles(page).count()).toBeLessThan(80);

  await button(page, "Select by number").click();
  await page.getByLabel("Select pages", { exact: true }).fill("1-3000");
  await page.keyboard.press("Enter");
  await button(page, "Delete selected").click();
  await page.getByRole("button", { name: /^Create PDF/ }).click();
  await expect(downloadLink(page)).toContainText("836 pages");

  // Thousands of placeholders cost no more than pages do.
  await page.evaluate(() => window.scrollTo(0, 0));
  await placeholder(page, 1).click();
  await expect(page.getByRole("button", { name: /^Create PDF/ })).toContainText(
    "837 pages",
  );
  expect(await page.locator("[data-page]").count()).toBeLessThan(80);
});

test("pages are drawn and saved without telling anyone about the PDF", async ({
  page,
}) => {
  const requests: string[] = [];

  page.on("request", (request) => {
    requests.push(`${request.method()} ${request.url()}`);
  });
  await openOrganize(page, pdf("confidential.pdf", 4));
  await describePictures(page);
  await tiles(page).nth(0).focus();
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: /^Create PDF/ }).click();
  await expect(downloadLink(page)).toBeVisible();

  expect(
    requests.filter(
      (request) =>
        !new RegExp(`^GET (data:|(blob:)?${appOriginPattern}/)`).test(
          request,
        ) || request.includes("confidential"),
    ),
  ).toEqual([]);
  expect(
    await page.evaluate(async () => ({
      caches: await caches.keys(),
      cookies: document.cookie,
      databases: await indexedDB.databases(),
      localStorage: localStorage.length,
      sessionStorage: sessionStorage.length,
      url: window.location.href,
    })),
  ).toEqual({
    caches: [],
    cookies: "",
    databases: [],
    localStorage: 0,
    sessionStorage: 0,
    url: `${appOrigin}/#organize`,
  });
});

test.describe("on a phone", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 780 },
  });

  test("a swipe scrolls, and holding a page drags it", async ({ page }) => {
    await openOrganize(page, pdf("report.pdf", 30));

    const touch = await page.context().newCDPSession(page);
    const send = (type: string, x?: number, y?: number) =>
      touch.send("Input.dispatchTouchEvent", {
        touchPoints: x === undefined || y === undefined ? [] : [{ x, y }],
        type: type as "touchStart",
      });
    const original = Array.from({ length: 30 }, (_, index) => index + 1);
    const center = async (index: number) => {
      const box = (await tiles(page).nth(index).boundingBox())!;

      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const first = await center(0);

    await send("touchStart", first.x, first.y + 150);
    for (let step = 1; step <= 10; step += 1) {
      await send("touchMove", first.x, first.y + 150 - step * 15);
    }
    await send("touchEnd");
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(50);
    expect((await shownPages(page)).slice(0, 5)).toEqual(original.slice(0, 5));

    await waitUntilAtRest(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    // The grid then draws other rows, so measure the pages after that.
    await waitUntilAtRest(page);

    const from = await center(0);
    const target = (await tiles(page).nth(3).boundingBox())!;

    await send("touchStart", from.x, from.y);
    await expect(page.locator(".page-ghost")).toBeVisible();
    for (let step = 1; step <= 8; step += 1) {
      await send(
        "touchMove",
        from.x + ((target.x + 5 - from.x) * step) / 8,
        from.y + ((target.y + 40 - from.y) * step) / 8,
      );
    }
    await send("touchEnd");
    await expect
      .poll(async () => (await shownPages(page)).slice(0, 4))
      .toEqual([2, 3, 1, 4]);
    await expect(page.locator('[aria-pressed="true"]')).toHaveCount(0);
  });

  for (const width of [320, 360, 390]) {
    test(`everything fits a ${width}px screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await openOrganize(page, pdf("a-rather-long-file-name.pdf", 12));

      const getOverflow = () =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );

      expect(await getOverflow()).toBe(0);
      await tiles(page).nth(0).tap();
      expect(await getOverflow()).toBe(0);

      // The controls never take over a small screen.
      const bar = (await page
        .locator("#organize .organize-bar")
        .boundingBox())!;

      expect(bar.height).toBeLessThan(640 / 3);
      await button(page, "Move to position").tap();
      expect(await getOverflow()).toBe(0);
      await button(page, "Cancel").tap();
      await button(page, "Delete selected").tap();
      expect(await getOverflow()).toBe(0);

      // The placeholder offers a target that is easy to touch.
      const restore = (await placeholder(page, 1).boundingBox())!;

      expect(Math.min(restore.height, restore.width)).toBeGreaterThanOrEqual(
        44,
      );
      await placeholder(page, 1).tap();
      await expect(placeholder(page, 1)).toHaveCount(0);
      await page.getByRole("button", { name: /^Create PDF/ }).tap();
      await expect(downloadLink(page)).toBeVisible();
      expect(await getOverflow()).toBe(0);
    });

    test(`notes about losses fit a ${width}px screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await openOrganize(
        page,
        pdfWith(
          "a-rather-long-name.pdf",
          "files",
          "scripts",
          "signature",
          "tags",
        ),
      );

      const bar = page.locator("#organize .organize-bar");
      const create = page.getByRole("button", { name: /^Create PDF/ });
      const expectToFit = async () => {
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        ).toBe(0);
        await expect(bar).toBeInViewport({ ratio: 1 });
        expect((await bar.boundingBox())!.height).toBeLessThan(640 / 2);
      };

      await tiles(page).nth(0).tap();
      await button(page, "Delete selected").tap();
      await expectToFit();
      await create.tap();
      await expect(downloadLink(page)).toBeVisible();
      await expectToFit();
    });
  }
});
