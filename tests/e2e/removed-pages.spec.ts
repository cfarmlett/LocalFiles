import { expect, test, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";

/**
 * Three pages that link to each other and share one list of pictures. The text
 * and picture of each page are marked with its number and are not compressed.
 * The content of page 1 can be given an encoding that it does not have.
 */
function makeLinkedPdf(firstPageEncoding = ""): Buffer {
  const stream = (dictionary: string, content: string) =>
    `<< ${dictionary} /Length ${content.length} >>\nstream\n${content}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count 3 /Kids [5 0 R 6 0 R 7 0 R]
        /MediaBox [0 0 200 300] /Resources 3 0 R >>`,
    `<< /Font << /F1 4 0 R >>
        /XObject << /Im1 11 0 R /Im2 12 0 R /Im3 13 0 R >> >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...[1, 2, 3].map(
      (page) => `<< /Type /Page /Parent 2 0 R /Contents ${7 + page} 0 R
        /Annots [<< /Type /Annot /Subtype /Link /Rect [20 20 80 40]
          /Dest [${5 + (page % 3)} 0 R /Fit] >>] >>`,
    ),
    ...[1, 2, 3].map((page) =>
      stream(
        page === 1 ? firstPageEncoding : "",
        `BT /F1 20 Tf 20 200 Td (text-${page}) Tj ET 50 0 0 50 20 100 cm /Im${page} Do`,
      ),
    ),
    ...[1, 2, 3].map((page) =>
      stream(
        `/Type /XObject /Subtype /Image /Width 9 /Height 1
          /BitsPerComponent 8 /ColorSpace /DeviceGray`,
        `picture-${page}`,
      ),
    ),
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

/** The text and pictures anywhere in a file, whether shown or not. */
function findContent(bytes: Buffer): string[] {
  return [
    ...new Set(bytes.toString("latin1").match(/(?:text|picture)-\d/g)),
  ].sort();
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

test("Delete Pages leaves nothing of a deleted page in the file", async ({
  page,
}) => {
  await page.goto("/#delete");

  const tool = page.locator("#delete");

  await tool.locator("#delete-file-input").setInputFiles(linkedPdf);
  await tool.getByRole("button", { name: "Delete page 2" }).click();
  await tool.getByRole("button", { exact: true, name: "Delete Pages" }).click();

  const { bytes } = await download(page, () =>
    tool.getByRole("link", { name: "Download PDF" }).click(),
  );

  expect(findContent(linkedPdf.buffer)).toHaveLength(6);
  expect(findContent(bytes)).toEqual([
    "picture-1",
    "picture-3",
    "text-1",
    "text-3",
  ]);
});

test("Split PDF puts only its own pages in each file and in the ZIP", async ({
  page,
}) => {
  await page.goto("/#split");

  const tool = page.locator("#split");

  await tool.locator("#split-file-input").setInputFiles(linkedPdf);
  await tool.getByRole("button", { exact: true, name: "Split PDF" }).click();

  const zip = await download(page, () =>
    tool.getByRole("button", { name: "Download ZIP" }).click(),
  );
  const entries = readZip(zip.bytes);

  expect(Object.keys(entries)).toHaveLength(3);

  for (const [index, [filename, entry]] of Object.entries(entries).entries()) {
    const single = await download(page, () =>
      tool
        .getByRole("link", { exact: true, name: `Download ${filename}` })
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

test("Delete Pages gives no file if deleted content might stay in it", async ({
  page,
}) => {
  await page.goto("/#delete");

  const tool = page.locator("#delete");
  const deletePages = tool.getByRole("button", {
    exact: true,
    name: "Delete Pages",
  });
  const downloadLink = tool.getByRole("link", { name: /Download|Open/ });

  await tool.locator("#delete-file-input").setInputFiles(inseparablePdf);

  // Without page 1, the others can be separated.
  await tool.getByRole("button", { name: "Delete page 1" }).click();
  await deletePages.click();
  await expect(downloadLink).toHaveCount(2);

  await tool.getByRole("button", { name: "Restore page 1" }).click();
  await tool.getByRole("button", { name: "Delete page 2" }).click();
  await deletePages.click();

  await expect(tool.getByRole("alert")).toContainText(
    "We couldn't safely remove the selected pages from this PDF",
  );
  await expect(tool.getByRole("alert")).toContainText(
    "No output file was created.",
  );
  await expect(downloadLink).toHaveCount(0);
  await expect(deletePages).toBeEnabled();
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
