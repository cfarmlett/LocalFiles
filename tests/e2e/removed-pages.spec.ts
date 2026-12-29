import { expect, test, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";

/**
 * Three pages that link to each other and share one list of pictures. The text
 * and picture of each page are marked with its number and are not compressed.
 */
function makeLinkedPdf(): Buffer {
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
        "",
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
