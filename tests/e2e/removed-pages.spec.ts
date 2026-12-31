import { expect, test, type Locator, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";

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
