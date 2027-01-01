import { expect, test, type Locator, type Page } from "playwright/test";
import { readFile, writeFile } from "node:fs/promises";

const ordinaryPattern = "q /Pattern cs /P1 scn 20 20 90 50 re f Q";

/**
 * Three pages that link to each other and share one list of pictures. The text
 * and picture of each page are marked with its number and are not compressed.
 * The content of page 1 can be given an encoding that it does not have, and streams
 * in front of what it shows. The list can have a pattern, which page 2 shows.
 */
function makeLinkedPdf(
  firstPageEncoding = "",
  firstPageStart: readonly string[] = [],
  hasPattern = false,
): Buffer {
  const stream = (dictionary: string, content: string) =>
    `<< ${dictionary} /Length ${content.length} >>\nstream\n${content}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count 3 /Kids [5 0 R 6 0 R 7 0 R]
        /MediaBox [0 0 200 300] /Resources 3 0 R >>`,
    `<< /Font << /F1 4 0 R >>
        /XObject << /Im1 11 0 R /Im2 12 0 R /Im3 13 0 R >>
        ${hasPattern ? `/Pattern << /P1 ${14 + firstPageStart.length} 0 R >>` : ""} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...[1, 2, 3].map(
      (page) => `<< /Type /Page /Parent 2 0 R /Contents [${(page === 1
        ? firstPageStart
        : []
      )
        .map((_, index) => `${14 + index} 0 R `)
        .join("")}${7 + page} 0 R]
        /Annots [<< /Type /Annot /Subtype /Link /Rect [20 20 80 40]
          /Dest [${5 + (page % 3)} 0 R /Fit] >>] >>`,
    ),
    ...[1, 2, 3].map((page) =>
      stream(
        page === 1 ? firstPageEncoding : "",
        `${hasPattern && page === 2 ? ordinaryPattern : ""}
          BT /F1 20 Tf 20 200 Td (text-${page}) Tj ET 50 0 0 50 20 100 cm /Im${page} Do`,
      ),
    ),
    ...[1, 2, 3].map((page) =>
      stream(
        `/Type /XObject /Subtype /Image /Width 9 /Height 1
          /BitsPerComponent 8 /ColorSpace /DeviceGray`,
        `picture-${page}`,
      ),
    ),
    ...firstPageStart.map((content) => stream("", content)),
    ...(hasPattern
      ? [
          stream(
            `/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 9 9]
              /XStep 9 /YStep 9 /Resources << >>`,
            "1 0 0 rg 0 0 5 9 re f % pattern-2",
          ),
        ]
      : []),
  ];
  const offsets: number[] = [];
  let body = "%PDF-1.4\n";

  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  return Buffer.from(
    `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
      .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
      .join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>
startxref\n${body.length}\n%%EOF`,
    "latin1",
  );
}

const linkedPdf = {
  buffer: makeLinkedPdf(),
  mimeType: "application/pdf",
  name: "linked.pdf",
};

/** What page 1 shows is unclear, and so which of the shared pictures it needs. */
const inseparablePdf = {
  buffer: makeLinkedPdf("/Filter /FlateDecode"),
  mimeType: "application/pdf",
  name: "inseparable.pdf",
};

/** The text, pictures, and pattern anywhere in a file, whether shown or not. */
function findContent(bytes: Buffer): string[] {
  return [
    ...new Set(bytes.toString("latin1").match(/(?:text|picture|pattern)-\d/g)),
  ].sort();
}

/** Presses a button that a page shows while the pointer is over it. */
async function changePage(
  tool: Locator,
  position: number,
  name: string,
): Promise<void> {
  await tool
    .locator("[data-drag-page]")
    .nth(position - 1)
    .hover();
  await tool.getByRole("button", { exact: true, name }).click();
}

async function download(page: Page, click: () => Promise<void>) {
  const downloadPromise = page.waitForEvent("download");

  await click();

  const file = await downloadPromise;

  return { bytes: await readFile(await file.path()), file };
}

/** The entries of a ZIP that stores files without compressing them. */
function readZip(zip: Buffer): Record<string, Buffer> {
  const entries: Record<string, Buffer> = {};
  let offset = 0;

  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const nameStart = offset + 30;
    const start = nameStart + nameLength + zip.readUInt16LE(offset + 28);

    entries[zip.toString("utf8", nameStart, nameStart + nameLength)] =
      zip.subarray(start, start + size);
    offset = start + size;
  }

  return entries;
}

test("Organize Pages leaves nothing of a deleted page in the file", async ({
  page,
}) => {
  await page.goto("/#organize");

  const tool = page.locator("#organize");
  const create = tool.getByRole("button", { name: /^Create PDF/ });
  const downloadLink = tool.getByRole("link", { name: "Download PDF" });
  const createAndDownload = async () => {
    await create.click();

    const { bytes } = await download(page, () => downloadLink.click());

    return findContent(bytes);
  };

  await tool.locator("#organize-file-input").setInputFiles(linkedPdf);

  // Deleted first, so that everything else happens around the placeholder.
  await changePage(tool, 2, "Delete page 2");
  await changePage(tool, 2, "Rotate page 2 left");
  await tool.getByRole("button", { name: /^Page 2, was page 3/ }).click();
  await tool.getByRole("button", { name: "Move earlier" }).click();

  expect(findContent(linkedPdf.buffer)).toHaveLength(6);
  expect(await createAndDownload()).toEqual([
    "picture-1",
    "picture-3",
    "text-1",
    "text-3",
  ]);

  // A page that is restored is complete, and one deleted instead is gone.
  await tool
    .getByRole("button", { name: "Restore deleted page, was page 2" })
    .click();
  await changePage(tool, 1, "Delete page 1");
  expect(await createAndDownload()).toEqual([
    "picture-1",
    "picture-2",
    "text-1",
    "text-2",
  ]);
});

test("Split PDF puts only its own pages in each file and in the ZIP", async ({
  page,
}) => {
  await page.goto("/#split");

  const tool = page.locator("#split");

  await tool.locator("#split-file-input").setInputFiles(linkedPdf);
  await tool.getByRole("radio", { name: "Split every 1 page" }).check();
  await tool.getByRole("button", { exact: true, name: "Split PDF" }).click();

  const zip = await download(page, () =>
    tool.getByRole("button", { name: "Download ZIP" }).click(),
  );
  const entries = readZip(zip.bytes);

  expect(Object.keys(entries)).toHaveLength(3);

  for (const [index, [filename, entry]] of Object.entries(entries).entries()) {
    const single = await download(page, () =>
      tool
        .getByRole("link", { exact: true, name: `Download PDF: ${filename}` })
        .click(),
    );

    expect(single.file.suggestedFilename()).toBe(filename);
    expect(single.bytes.equals(entry)).toBe(true);
    expect(findContent(entry)).toEqual([
      `picture-${index + 1}`,
      `text-${index + 1}`,
    ]);
  }
});

test("Organize Pages gives no file if deleted content might stay in it", async ({
  page,
}) => {
  await page.goto("/#organize");

  const tool = page.locator("#organize");
  const create = tool.getByRole("button", { name: /^Create PDF/ });
  const downloadLink = tool.getByRole("link", { name: /Download|Open/ });
  const bar = tool.locator(".organize-bar");

  await tool.locator("#organize-file-input").setInputFiles(inseparablePdf);

  // Without page 1, the others can be separated.
  await changePage(tool, 1, "Delete page 1");
  await create.click();
  await expect(downloadLink).toHaveCount(2);

  await tool
    .getByRole("button", { name: "Restore deleted page, was page 1" })
    .click();
  await changePage(tool, 2, "Delete page 2");
  await page.setViewportSize({ height: 640, width: 320 });
  await create.click();

  await expect(tool.getByRole("alert")).toContainText(
    "We couldn't safely remove the deleted pages from this PDF",
  );
  await expect(tool.getByRole("alert")).toContainText(
    "No output file was created.",
  );
  await expect(downloadLink).toHaveCount(0);
  await expect(create).toBeEnabled();

  // The whole explanation is in view, and leaves room for the pages.
  await expect(bar).toBeInViewport({ ratio: 1 });
  expect((await bar.boundingBox())!.height).toBeLessThan(640 / 2);

  // Nothing has to be separated if every page stays.
  await tool.getByRole("button", { name: "Undo" }).click();
  await expect(tool.getByRole("alert")).toHaveCount(0);
  await create.click();
  await expect(downloadLink).toHaveCount(2);
});

test("Split PDF gives no files or ZIP if one of them might hold other pages", async ({
  page,
}) => {
  await page.goto("/#split");

  const tool = page.locator("#split");
  const splitPdf = tool.getByRole("button", { exact: true, name: "Split PDF" });
  const results = tool
    .getByRole("link", { name: /Download|Open/ })
    .or(tool.getByRole("button", { name: /ZIP/ }));

  await tool.locator("#split-file-input").setInputFiles(inseparablePdf);

  // Pages 2 and 3 can be separated from page 1, but not page 1 from them.
  await tool.getByRole("radio", { name: "Custom Ranges" }).check();
  await tool.getByLabel("Page ranges").fill("2, 3");
  await splitPdf.click();
  await expect(results).toHaveCount(5);

  await tool.getByLabel("Page ranges").fill("2, 3, 1");
  await splitPdf.click();

  await expect(tool.getByRole("alert")).toContainText(
    "We couldn't safely split this PDF",
  );
  await expect(tool.getByRole("alert")).toContainText(
    "No output files were created.",
  );
  await expect(results).toHaveCount(0);
  await expect(splitPdf).toBeEnabled();
});

/**
 * What page 1 starts with. It never needs the picture of page 2, but might need the
 * pattern, if there is one.
 */
const starts: readonly Readonly<{
  hasPattern?: true;
  isClear: boolean;
  label: string;
  start: readonly string[];
}>[] = [
  {
    isClear: true,
    label: "an image as text that seems to end early",
    start: [
      "q BI /W 20 /H 1 /BPC 8 /CS /G /F /A85 ID AAAEI/Im2 Do BI /W 1 /H 1 ID AAAA~>\nEI Q",
    ],
  },
  {
    isClear: true,
    label: "a comment that ends with its stream",
    start: ["% /Im2 Do\n"],
  },
  {
    isClear: false,
    label: "an image that seems to end early",
    start: [
      "q BI /W 45 /H 1 /BPC 8 /CS /G ID a EI /Im2 Do BI /W 1 /H 1 /BPC 8 /CS /G ID bc\nEI Q",
    ],
  },
  {
    isClear: false,
    label: "a comment that some viewers go on with in the next stream",
    start: ["% page", "(a\n/Im2 Do % ) pop\n"],
  },
  {
    hasPattern: true,
    isClear: true,
    label: "a pattern that page 2 shows as well",
    start: [ordinaryPattern],
  },
  {
    hasPattern: true,
    isClear: false,
    label: "a pattern that is given a color it does not take",
    start: ["q /Pattern cs 0 /P1 scn 20 20 90 50 re f Q"],
  },
  {
    hasPattern: true,
    isClear: false,
    label: "a pattern in gray that is given too many colors",
    start: [`q /DeviceGray cs ${"0 ".repeat(32)}/P1 scn 20 20 90 50 re f Q`],
  },
];

for (const { hasPattern, isClear, label, start } of starts) {
  const pattern = hasPattern ? ["pattern-2"] : [];

  test(`a page with ${label} ${
    isClear ? "takes no more of others than it shows" : "gives no file"
  }`, async ({ page }) => {
    const source = {
      buffer: makeLinkedPdf("", start, hasPattern),
      mimeType: "application/pdf",
      name: "start.pdf",
    };
    const split = page.locator("#split");
    const organize = page.locator("#organize");

    await page.goto("/#split");
    await split.locator("#split-file-input").setInputFiles(source);
    await split.getByRole("radio", { name: "Split every 1 page" }).check();
    await split.getByRole("button", { exact: true, name: "Split PDF" }).click();

    if (isClear) {
      const zip = await download(page, () =>
        split.getByRole("button", { name: "Download ZIP" }).click(),
      );

      expect(Object.values(readZip(zip.bytes)).map(findContent)).toEqual([
        [...pattern, "picture-1", "text-1"],
        [...pattern, "picture-2", "text-2"],
        ["picture-3", "text-3"],
      ]);
    } else {
      await expect(split.getByRole("alert")).toContainText(
        "No output files were created.",
      );
      await expect(split.getByRole("link", { name: /PDF:/ })).toHaveCount(0);
      await expect(split.getByRole("button", { name: /ZIP/ })).toHaveCount(0);
    }

    await page.goto("/");
    await page.goto("/#organize");
    await organize.locator("#organize-file-input").setInputFiles(source);
    await changePage(organize, 2, "Delete page 2");
    await organize.getByRole("button", { name: /^Create PDF/ }).click();

    const link = organize.getByRole("link", { name: "Download PDF" });

    if (isClear) {
      const { bytes } = await download(page, () => link.click());

      expect(findContent(bytes)).toEqual([
        ...pattern,
        "picture-1",
        "picture-3",
        "text-1",
        "text-3",
      ]);
    } else {
      await expect(organize.getByRole("alert")).toContainText(
        "No output file was created.",
      );
      await expect(link).toHaveCount(0);
    }
  });
}

const riskyPattern = {
  ...linkedPdf,
  buffer: makeLinkedPdf(
    "",
    ["q /Pattern cs 0 /P1 scn 20 20 90 50 re f Q"],
    true,
  ),
  name: "plans.pdf",
};

async function refuseSplit(page: Page, shared = false) {
  await page.goto(shared ? "/" : "/#split");
  const tool = page.locator("#split");
  if (shared) {
    await page.locator("#workspace-file-input").setInputFiles(riskyPattern);
    await page.locator(".tool-option", { hasText: "Split PDF" }).click();
  } else {
    await tool.locator("#split-file-input").setInputFiles(riskyPattern);
  }
  await tool.getByRole("radio", { name: "Custom Ranges" }).check();
  await tool.getByLabel("Page ranges").fill("1, 2, 1, 3");
  await tool.getByRole("button", { name: "Split PDF", exact: true }).click();
  await expect(tool.getByRole("button", { name: "Review risk" })).toBeVisible();
  return tool;
}

test("Split reviews only the affected positions and marks the same files in the ZIP batch", async ({
  page,
}) => {
  const downloads: string[] = [];
  page.on("download", (file) => downloads.push(file.suggestedFilename()));
  const tool = await refuseSplit(page);
  const requests: string[] = [];
  page.context().on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 320, height: 568 });
  const review = tool.getByRole("button", { name: "Review risk" });
  const dialog = page.getByRole("dialog", {
    name: "Some files may contain content from other pages",
  });
  await review.click();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(dialog).toContainText(riskyPattern.name);
  await expect(dialog.getByRole("listitem")).toHaveText([
    "File 1 of 4 · part-1-pages-1-1.pdf · page 1",
    "File 3 of 4 · part-3-pages-1-1.pdf · page 1",
  ]);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  const confirm = dialog.getByRole("button", {
    name: "Create split files anyway",
  });
  await expect(confirm).toBeDisabled();
  await page.keyboard.press("Control+z");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const split = tool.getByRole("button", { name: "Split PDF", exact: true });
  await expect(split).toBeFocused();
  await expect(review).toHaveCount(0);
  await split.click();
  await review.click();
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await dialog.getByRole("checkbox").check();
  await confirm.click();
  const rows = tool.locator(".export-result-list__item");
  await expect(rows).toHaveCount(4);
  expect(downloads).toEqual([]);
  for (const i of [0, 1, 2, 3]) {
    await expect(rows.nth(i).getByText(/may be recoverable/)).toHaveCount(
      i % 2 === 0 ? 1 : 0,
    );
  }
  await expect(tool.getByText(/The ZIP includes files marked/)).toHaveCount(1);
  const zip = await download(page, () =>
    tool.getByRole("button", { name: "Download ZIP" }).click(),
  );
  const entries = Object.entries(readZip(zip.bytes));
  expect(entries).toHaveLength(4);
  for (const [i, [name, bytes]] of entries.entries()) {
    const single = await download(page, () =>
      rows
        .nth(i)
        .getByRole("link", { name: /Download PDF/ })
        .click(),
    );
    expect(single.file.suggestedFilename()).toBe(name);
    expect(single.bytes.equals(bytes)).toBe(true);
    const n = [1, 2, 1, 3][i];
    expect(findContent(bytes)).toEqual([
      ...(n === 3 ? [] : ["pattern-2"]),
      `picture-${n}`,
      `text-${n}`,
    ]);
  }
  await split.click();
  await expect(review).toBeVisible();
  await expect(rows).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("WebKit keeps the warning start and actions visible on short phones", async ({
  baseURL,
  playwright,
}) => {
  const browser = await playwright.webkit.launch();
  try {
    const page = await browser.newPage({ baseURL });
    const tool = await refuseSplit(page);
    await tool.getByLabel("Page ranges").fill("1, 2, 1, 3, 1");
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [568, 320],
      [667, 375],
    ]) {
      await page.setViewportSize({ width, height });
      await tool
        .getByRole("button", { name: "Split PDF", exact: true })
        .click();
      await tool.getByRole("button", { name: "Review risk" }).click();
      const dialog = page.getByRole("dialog");
      const cancel = dialog.getByRole("button", { name: "Cancel" });
      const create = dialog.getByRole("button", {
        name: "Create split files anyway",
      });
      await expect(cancel).toBeFocused();
      await expect(dialog.getByRole("listitem")).toHaveCount(3);
      await expect(dialog.getByRole("heading")).toBeInViewport({ ratio: 1 });
      await expect(dialog.locator("p").first()).toBeInViewport({ ratio: 0.2 });
      await expect(cancel).toBeInViewport({ ratio: 1 });
      await expect(create).toBeDisabled();
      const check = dialog.getByRole("checkbox");
      await check.check();
      await expect(
        dialog.getByText("Cancel if those pages must stay private."),
      ).toBeInViewport();
      await expect(create).toBeEnabled();
      await expect(create).toBeInViewport({ ratio: 1 });
      await cancel.click();
      await expect(dialog).toHaveCount(0);
    }
  } finally {
    await browser.close();
  }
});

test("long filenames keep primary actions on narrow screens", async ({
  page,
}) => {
  const pdf = { ...riskyPattern, name: "W".repeat(65) + ".pdf" };
  for (const mode of ["split", "organize", "metadata", "merge"]) {
    await page.goto("/#" + mode);
    const tool = page.locator("#" + mode);
    await tool
      .locator("#" + mode + "-file-input")
      .setInputFiles(mode === "merge" ? [pdf, linkedPdf] : pdf);
    await expect(
      tool.getByText(pdf.name, { exact: false }).first(),
    ).toBeVisible();
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 568 });
      const action = tool
        .getByRole("button", {
          name: /^(Split PDF|Create PDF|Remove Metadata|Merge PDF)/,
        })
        .first();
      await expect(action).toBeVisible();
      expect(
        await action.evaluate((el) => el.getBoundingClientRect().right),
      ).toBeLessThanOrEqual(width);
      expect(
        await tool
          .locator(".merge-summary")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
    await page.goto("about:blank");
  }
});

test("WebKit history keys in the dialog cannot edit the ranges behind it", async ({
  baseURL,
  playwright,
}) => {
  const browser = await playwright.webkit.launch();
  try {
    const page = await browser.newPage({ baseURL });
    const tool = await refuseSplit(page);
    await tool.getByRole("button", { name: "Review risk" }).click();
    const dialog = page.getByRole("dialog");
    const ranges = tool.getByLabel("Page ranges");
    await page.keyboard.press("Control+z");
    await expect(dialog).toBeVisible();
    await expect(ranges).toHaveValue("1, 2, 1, 3");
    await dialog.getByRole("checkbox").focus();
    for (const key of ["Control+z", "Control+y", "Meta+Shift+z"]) {
      await page.keyboard.press(key);
      await expect(dialog).toBeVisible();
      await expect(ranges).toHaveValue("1, 2, 1, 3");
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(ranges).toHaveValue("1, 2, 1, 3");
  } finally {
    await browser.close();
  }
});

test("edits, undo, reset and replacement discard a Split review", async ({
  page,
}) => {
  const tool = await refuseSplit(page);
  const review = tool.getByRole("button", { name: "Review risk" });
  const ranges = tool.getByLabel("Page ranges");
  const split = tool.getByRole("button", { name: "Split PDF", exact: true });
  await ranges.fill("1, 2");
  await expect(review).toHaveCount(0);
  await split.click();
  await expect(review).toBeVisible();
  await tool.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(review).toHaveCount(0);
  await split.click();
  await expect(review).toBeVisible();
  await tool.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(review).toHaveCount(0);
  await ranges.fill("1");
  await split.click();
  await review.click();
  await expect(page.getByRole("dialog")).not.toContainText("ZIP");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(review).toHaveCount(0);
  await split.click();
  await expect(review).toBeVisible();
  await tool
    .locator("#split-file-input")
    .setInputFiles({ ...linkedPdf, name: riskyPattern.name });
  await expect(review).toHaveCount(0);
  await split.click();
  await expect(
    tool.getByRole("region", { name: "Export result" }),
  ).toBeVisible();
  await expect(tool.getByText(/may be recoverable/)).toHaveCount(0);
  await tool.locator("#split-file-input").setInputFiles(riskyPattern);
  await split.click();
  await expect(review).toBeVisible();
  await tool.getByRole("button", { name: "Reset tool" }).click();
  await expect(review).toHaveCount(0);
});

test("intake invalidates a pending review even if the added PDF is refused", async ({
  page,
}) => {
  const tool = await refuseSplit(page, true);
  await page.locator("main").evaluate((el) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(["bad"], "bad.pdf", { type: "application/pdf" }),
    );
    el.dispatchEvent(
      new DragEvent("drop", { bubbles: true, dataTransfer: transfer }),
    );
  });
  await expect(tool.getByRole("button", { name: "Review risk" })).toHaveCount(
    0,
  );
  await expect(tool.getByLabel("Page ranges")).toHaveValue("1, 2, 1, 3");
});

async function refuseDeletion(
  page: Page,
  source: typeof riskyPattern | string = riskyPattern,
) {
  await page.goto("/#organize");
  const tool = page.locator("#organize");
  await tool.locator("#organize-file-input").setInputFiles(source);
  await changePage(tool, 2, "Delete page 2");
  await tool.getByRole("button", { name: /^Create PDF/ }).click();
  await expect(tool.getByRole("button", { name: "Review risk" })).toBeVisible();
  return tool;
}

/** Observe the actual transfer without holding the application open or changing its requests. */
async function watchWorker(page: Page, holdInitial = false) {
  await page.addInitScript((holdInitial) => {
    const original = Worker.prototype.postMessage;
    const state = {
      source: undefined as Uint8Array | undefined,
      retries: 0,
      terminated: 0,
      hold: false,
      fail: false,
      requests: [] as string[],
    };
    Object.assign(window, { observed: state });
    Worker.prototype.postMessage = function (
      this: Worker,
      message,
      ...rest: []
    ) {
      if (message?.sourcePageCount !== undefined) {
        state.requests.push(
          JSON.stringify([message.pages, message.sourcePageCount]),
        );
        if ("confirmedSource" in message) {
          state.retries++;
          if (message.confirmedSource !== state.source || "file" in message)
            throw new Error("different source");
          const terminate = this.terminate.bind(this);
          this.terminate = () => {
            state.terminated++;
            terminate();
          };
          if (state.fail) throw new Error("simulated post failure");
          if (state.hold) {
            Object.assign(window, {
              resumeWorker: () => original.call(this, message, ...rest),
              lateCompletion: () =>
                this.dispatchEvent(
                  new MessageEvent("message", {
                    data: {
                      pdf: new Blob(["stale"], { type: "application/pdf" }),
                    },
                  }),
                ),
            });
            return;
          }
        } else {
          this.addEventListener("message", (event) => {
            state.source = event.data.source;
          });
          if (holdInitial) {
            Object.assign(window, {
              resumeWorker: () => original.call(this, message, ...rest),
            });
            return;
          }
        }
      }
      original.call(this, message, ...rest);
    };
  }, holdInitial);
}

function observed(page: Page) {
  return page.evaluate(() => {
    const state = (
      window as unknown as {
        observed: {
          source?: Uint8Array;
          retries: number;
          terminated: number;
          requests: string[];
        };
      }
    ).observed;
    return {
      bytes: state.source?.byteLength,
      retries: state.retries,
      terminated: state.terminated,
      requests: state.requests,
    };
  });
}

test("Organize retries once from the exact refused bytes even after a change on disk", async ({
  page,
}, info) => {
  await watchWorker(page);
  const path = info.outputPath("plans.pdf");
  await writeFile(path, riskyPattern.buffer);
  const tool = await refuseDeletion(page, path);
  expect((await observed(page)).bytes).toBe(riskyPattern.buffer.length);
  await writeFile(
    path,
    Buffer.from(
      riskyPattern.buffer.toString("latin1").replace("text-1", "text-9"),
      "latin1",
    ),
  );
  await tool.getByRole("button", { name: "Review risk" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Content from deleted pages may remain",
  });
  await expect(dialog).toContainText("plans-organized.pdf");
  await page.keyboard.press("Control+z");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("checkbox").check();
  await dialog
    .getByRole("button", { name: "Create PDF anyway" })
    .evaluate((el: HTMLButtonElement) => {
      el.click();
      el.click();
    });
  await expect(
    tool.getByRole("region", { name: "Export result" }),
  ).toContainText("Content from deleted pages may be recoverable");
  const state = await observed(page);
  expect(state.retries).toBe(1);
  expect(state.bytes).toBe(0);
  expect(state.requests).toEqual([state.requests[0], state.requests[0]]);
  await tool.locator("[data-drag-page]").first().click();
  for (const width of [320, 1024]) {
    await page.setViewportSize({ width, height: 568 });
    const warning = tool.getByText(
      "Content from deleted pages may be recoverable in this PDF.",
      { exact: true },
    );
    await expect(warning).toBeVisible();
    expect(
      await warning.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect(
      await tool
        .locator(".organize-bar__pages")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  }
  const { bytes } = await download(page, () =>
    tool.getByRole("link", { name: "Download PDF" }).click(),
  );
  expect(findContent(bytes)).toEqual([
    "pattern-2",
    "picture-1",
    "picture-3",
    "text-1",
    "text-3",
  ]);
});

test("hiding the tool closes the modal and drops the refused bytes", async ({
  page,
}) => {
  await watchWorker(page);
  const tool = await refuseDeletion(page);
  const review = tool.getByRole("button", { name: "Review risk" });
  await review.click();
  await page.getByRole("checkbox").check();
  await page.evaluate(() => {
    location.hash = "#split";
  });
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect.poll(async () => (await observed(page)).bytes).toBe(0);
  await page
    .locator("#split")
    .getByRole("radio", { name: "Custom Ranges" })
    .check();
  await page.goBack();
  await expect(tool).toBeVisible();
  await expect(review).toHaveCount(0);
  expect((await observed(page)).retries).toBe(0);
});

async function sharedDeletion(page: Page) {
  await page.goto("/");
  await page.locator("#workspace-file-input").setInputFiles(riskyPattern);
  await page.locator(".tool-option", { hasText: "Organize Pages" }).click();
  const tool = page.locator("#organize");
  await changePage(tool, 2, "Delete page 2");
  await tool.getByRole("button", { name: /^Create PDF/ }).click();
  return tool;
}

test("hiding shared Organize closes its review without changing the selection", async ({
  page,
}) => {
  await watchWorker(page);
  const tool = await sharedDeletion(page);
  await tool.getByRole("button", { name: "Review risk" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.evaluate(() => {
    location.hash = "#split";
  });
  await expect(tool).toBeHidden();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect.poll(async () => (await observed(page)).bytes).toBe(0);
  await page
    .locator("#split")
    .getByRole("radio", { name: "Custom Ranges" })
    .check();
});

test("leaving during the initial safe operation invalidates a late refusal", async ({
  page,
}) => {
  await watchWorker(page, true);
  const tool = await sharedDeletion(page);
  await expect.poll(async () => (await observed(page)).requests.length).toBe(1);
  await page.evaluate(() => {
    location.hash = "#split";
  });
  await expect(tool).toBeHidden();
  await page.goBack();
  await expect(tool).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as { resumeWorker: () => void }).resumeWorker(),
  );
  await expect(tool.getByRole("alert")).toContainText(
    "No output file was created",
  );
  await expect(tool.getByRole("button", { name: "Review risk" })).toHaveCount(
    0,
  );
  await expect.poll(async () => (await observed(page)).bytes).toBe(0);
});

test("a failed retry needs a fresh decision, and undo terminates a confirmed worker", async ({
  page,
}) => {
  await watchWorker(page);
  const tool = await refuseDeletion(page);
  const review = tool.getByRole("button", { name: "Review risk" });
  const create = tool.getByRole("button", { name: /^Create PDF/ });
  const confirm = async () => {
    await review.click();
    await page.getByRole("dialog").getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create PDF anyway" }).click();
  };
  await page.evaluate(() =>
    Object.assign((window as unknown as { observed: object }).observed, {
      fail: true,
    }),
  );
  await confirm();
  await expect(tool.getByRole("alert")).toBeVisible();
  await expect(review).toHaveCount(0);
  await create.click();
  await expect(review).toBeVisible();
  await page.evaluate(() =>
    Object.assign((window as unknown as { observed: object }).observed, {
      fail: false,
      hold: true,
    }),
  );
  await confirm();
  await expect.poll(async () => (await observed(page)).retries).toBe(2);
  await tool.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await observed(page)).terminated).toBe(2);
  await page.evaluate(() =>
    (window as unknown as { lateCompletion: () => void }).lateCompletion(),
  );
  await expect(tool.getByRole("link", { name: "Download PDF" })).toHaveCount(0);
  await expect(review).toHaveCount(0);
});

test("a confirmed deletion can finish in a hidden tool and keeps its warning", async ({
  page,
}) => {
  await watchWorker(page);
  const tool = await refuseDeletion(page);
  await page.evaluate(() => {
    (window as unknown as { observed: { hold: boolean } }).observed.hold = true;
  });
  await tool.getByRole("button", { name: "Review risk" }).click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create PDF anyway" }).click();
  await expect.poll(async () => (await observed(page)).retries).toBe(1);
  await page.evaluate(() => {
    location.hash = "#split";
  });
  await expect(tool).toBeHidden();
  await page.evaluate(() =>
    (window as unknown as { resumeWorker: () => void }).resumeWorker(),
  );
  await expect.poll(async () => (await observed(page)).terminated).toBe(1);
  await page.goBack();
  await expect(
    tool.getByRole("region", { name: "Export result" }),
  ).toContainText("Content from deleted pages may be recoverable");
});

test("cancel, selection and clearing files release the refused source", async ({
  page,
}) => {
  await watchWorker(page);
  const tool = await refuseDeletion(page);
  const review = tool.getByRole("button", { name: "Review risk" });
  const create = tool.getByRole("button", { name: /^Create PDF/ });
  await review.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect.poll(async () => (await observed(page)).bytes).toBe(0);
  await create.click();
  await expect(review).toBeVisible();
  await tool.locator("[data-drag-page]").first().click();
  await expect(review).toHaveCount(0);
  await expect.poll(async () => (await observed(page)).bytes).toBe(0);
  await tool.getByRole("button", { name: "Clear selection" }).click();
  await create.click();
  await expect(review).toBeVisible();
  await page.getByRole("button", { name: "Clear files" }).click();
  await expect.poll(async () => (await observed(page)).bytes).toBe(0);
  expect((await observed(page)).retries).toBe(0);
});
