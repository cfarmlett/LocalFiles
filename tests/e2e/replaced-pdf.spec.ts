import { expect, test, type Locator, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const { PDFDocument } = createRequire(
  join(process.cwd(), "packages/pdf/package.json"),
)("pdf-lib") as {
  PDFDocument: {
    load(bytes: Uint8Array): Promise<{ getPages(): { getWidth(): number }[] }>;
  };
};

type Source = Readonly<{
  color: "blue" | "red";
  name: string;
  pageCount: number;
}>;

const widths = { blue: 300, red: 200 };

const red = (name: string, pageCount: number): Source => ({
  color: "red",
  name,
  pageCount,
});
const blue = (name: string, pageCount: number): Source => ({
  color: "blue",
  name,
  pageCount,
});

/** A synthetic PDF whose pages are full of its color, and have widths of their own. */
function pdf({ color, name, pageCount }: Source) {
  const fill = `${color === "red" ? "1 0 0" : "0 0 1"} rg 0 0 400 400 re f`;
  const kids = Array.from({ length: pageCount }, (_, index) => index + 4);

  return {
    buffer: Buffer.from(
      `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Count ${pageCount} /Kids [${kids.map((kid) => `${kid} 0 R`).join(" ")}] >>
endobj
3 0 obj
<< /Length ${fill.length} >>
stream
${fill}
endstream
endobj
${kids
  .map(
    (kid, index) => `${kid} 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widths[color] + index} 300] /Contents 3 0 R >>
endobj
`,
  )
  .join("")}trailer
<< /Size ${pageCount + 4} /Root 1 0 R >>
%%EOF`,
      "latin1",
    ),
    mimeType: "application/pdf",
    name,
  };
}

/** The pages that a PDF made from all pages of these has. */
const pagesOf = (...sources: Source[]) =>
  sources.flatMap(({ color, pageCount }) =>
    Array.from({ length: pageCount }, (_, index) => widths[color] + index),
  );

type Delays = { reading: number; rendering: number };

/**
 * React takes in a new choice in several steps, a few milliseconds apart. This can make
 * them longer, so that a PDF is sure to finish opening between two of them.
 */
async function allowDelays(page: Page) {
  await page.addInitScript(() => {
    const delays: Delays = { reading: 0, rendering: 0 };
    const readBytes = Blob.prototype.arrayBuffer;
    const post = MessagePort.prototype.postMessage;

    Object.assign(window, { delays });
    Blob.prototype.arrayBuffer = async function () {
      await new Promise((resolve) => setTimeout(resolve, delays.reading));

      return readBytes.call(this);
    };
    MessagePort.prototype.postMessage = function (...message: [unknown]) {
      if (delays.rendering === 0) {
        post.apply(this, message);
      } else {
        setTimeout(() => post.apply(this, message), delays.rendering);
      }
    };
  });
}

const setDelays = (page: Page, delays: Delays) =>
  page.evaluate(
    (next) =>
      Object.assign((window as unknown as { delays: Delays }).delays, next),
    delays,
  );

const renderingDelay = 600;

/** While one PDF is still opening, does something that replaces it. */
async function replaceWhileOpening(
  page: Page,
  reading: number,
  open: () => Promise<void>,
  replace: () => Promise<void>,
) {
  await setDelays(page, { reading, rendering: 0 });
  await open();
  await setDelays(page, { reading: 0, rendering: renderingDelay });
  await replace();
  // Long enough for the old PDF to open, and for React to take in all of it.
  await page.waitForTimeout(reading + 3 * renderingDelay);
  await setDelays(page, { reading: 0, rendering: 0 });
}

const openTool = (page: Page, hash: string) =>
  page.evaluate((next) => {
    location.hash = next;
  }, hash);

const chooserButton = (page: Page, { name }: Source, index = 0) =>
  page.getByRole("button", { name: new RegExp(`^${name}`) }).nth(index);

const usingHeading = (page: Page, { name }: Source) =>
  page.getByRole("heading", { name: `Using ${name}` });

/** The color of every picture, which tells the PDF it was drawn from. */
async function expectPictures(pictures: Locator, colors: readonly string[]) {
  await expect
    .poll(() =>
      pictures.evaluateAll((elements) =>
        elements.map((element) => {
          const canvas = element as HTMLCanvasElement;
          const [r, , b] = canvas
            .getContext("2d")!
            .getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;

          return r > b ? "red" : b > r ? "blue" : "none";
        }),
      ),
    )
    .toEqual(colors);
}

const expectPicturesOf = (pictures: Locator, { color, pageCount }: Source) =>
  expectPictures(
    pictures,
    Array.from({ length: pageCount }, () => color),
  );

async function download(page: Page, link: Locator) {
  const downloadPromise = page.waitForEvent("download");

  await link.click();

  const file = await downloadPromise;
  const { getPages } = await PDFDocument.load(
    await readFile(await file.path()),
  ).then((document) => ({ getPages: () => document.getPages() }));

  return {
    name: file.suggestedFilename(),
    pages: getPages().map((page) => page.getWidth()),
  };
}

/** Everything that Organize Pages shows and creates belongs to this PDF. */
async function expectOrganized(page: Page, source: Source) {
  const tool = page.locator("#organize");

  await expect(tool.getByRole("alert")).toHaveCount(0);
  await expect(tool.locator("[data-drag-page]")).toHaveCount(source.pageCount);
  await expectPicturesOf(tool.locator("[data-drag-page] canvas"), source);
  // A PDF made from the previous one is gone.
  await expect(tool.locator("a[download]")).toHaveCount(0);
  await tool.getByRole("button", { name: /^Create PDF/ }).click();
  expect(await download(page, tool.locator("a[download]"))).toEqual({
    name: source.name.replace(".pdf", "-organized.pdf"),
    pages: pagesOf(source),
  });
}

const cases = [
  { first: red("first.pdf", 2), second: blue("second.pdf", 3) },
  { first: red("first.pdf", 3), second: blue("second.pdf", 3) },
  { first: red("report.pdf", 3), second: blue("report.pdf", 3) },
  { first: red("report-1.pdf", 3), second: blue("report-10.pdf", 3) },
];

for (const { first, second } of cases) {
  // The old PDF opens before and after React has rendered the new choice.
  for (const reading of [300, 900]) {
    test(`Organize Pages works on the chosen PDF: ${second.name} instead of ${first.name} with ${first.pageCount} pages, opened after ${reading} ms`, async ({
      page,
    }) => {
      const isSameName = first.name === second.name;

      await allowDelays(page);
      await page.goto("/");
      await page
        .locator("#workspace-file-input")
        .setInputFiles([pdf(first), pdf(second)]);
      await page.locator(".tool-option", { hasText: "Organize Pages" }).click();
      await page
        .getByRole("button", { name: new RegExp(`^${first.name}`) })
        .first()
        .click();
      // This also leaves a result behind.
      await expectOrganized(page, first);
      await openTool(page, "#split");
      await expect(page.getByText("Current section: Split PDF")).toBeAttached();

      // Back in the tool, the first PDF is opened again.
      await replaceWhileOpening(
        page,
        reading,
        async () => {
          await openTool(page, "#organize");
          await page
            .getByRole("button", { name: "Use a different PDF" })
            .click();
        },
        () => chooserButton(page, second, isSameName ? 1 : 0).click(),
      );

      await expect(usingHeading(page, second)).toBeVisible();
      await expectOrganized(page, second);

      // The first one can be chosen again.
      await page.getByRole("button", { name: "Use a different PDF" }).click();
      await chooserButton(page, first).click();
      await expect(usingHeading(page, first)).toBeVisible();
      await expectOrganized(page, first);
    });
  }
}

for (const reading of [300, 900]) {
  test(`cleared files do not come back in Organize Pages, opened after ${reading} ms`, async ({
    page,
  }) => {
    const first = red("first.pdf", 3);
    const second = blue("second.pdf", 3);
    const pages = page.locator("#organize [data-drag-page]");

    await allowDelays(page);
    await page.goto("/");
    await page.locator("#workspace-file-input").setInputFiles(pdf(first));
    await replaceWhileOpening(
      page,
      reading,
      () => page.locator(".tool-option", { hasText: "Organize Pages" }).click(),
      () => page.getByRole("button", { name: "Clear files" }).click(),
    );
    await openTool(page, "#organize");
    await expect(page.locator("#organize-file-input")).toBeAttached();
    await expect(page.locator("#organize").getByRole("alert")).toHaveCount(0);
    await expect(pages).toHaveCount(0);
    await expect(page.locator(".carried-files")).toHaveCount(0);
    await page.locator("#organize-file-input").setInputFiles(pdf(second));
    await expectOrganized(page, second);
  });

  for (const pageCount of [2, 3]) {
    test(`Split PDF works on the chosen PDF instead of one with ${pageCount} pages, opened after ${reading} ms`, async ({
      page,
    }) => {
      const first = red("first.pdf", pageCount);
      const second = blue("second.pdf", 3);
      const tool = page.locator("#split");
      const expectSplit = async (source: Source) => {
        await expect(usingHeading(page, source)).toBeVisible();
        await expectPicturesOf(
          tool.locator("[data-split-page] canvas"),
          source,
        );
        await expect(tool.locator("a[download]")).toHaveCount(0);
        await tool.getByRole("radio", { name: /^Split every/ }).click();
        await tool
          .getByRole("button", { exact: true, name: "Split PDF" })
          .click();
        await expect(tool.locator("a[download]")).toHaveCount(source.pageCount);

        const files = [];

        for (const link of await tool.locator("a[download]").all()) {
          files.push(await download(page, link));
        }

        expect(files.flatMap(({ pages }) => pages)).toEqual(pagesOf(source));
        expect(files.map(({ name }) => name)).toEqual(
          files.map((_, index) => `page-${index + 1}.pdf`),
        );
      };

      await allowDelays(page);
      await page.goto("/");
      await page
        .locator("#workspace-file-input")
        .setInputFiles([pdf(first), pdf(second)]);
      await page.locator(".tool-option", { hasText: "Split PDF" }).click();
      await chooserButton(page, first).click();
      await expectSplit(first);
      await openTool(page, "#merge");
      await expect(page.getByText("Current section: Merge PDF")).toBeAttached();
      await replaceWhileOpening(
        page,
        reading,
        async () => {
          await openTool(page, "#split");
          await page
            .getByRole("button", { name: "Use a different PDF" })
            .click();
        },
        () => chooserButton(page, second).click(),
      );
      await expectSplit(second);
    });
  }

  test(`Merge PDF works on the chosen PDFs, opened after ${reading} ms`, async ({
    page,
  }) => {
    const first = red("report.pdf", 3);
    const second = blue("report.pdf", 3);
    const tool = page.locator("#merge");
    const covers = tool.locator(".merge-document canvas");

    await allowDelays(page);
    await page.goto("/");
    await page.locator("#workspace-file-input").setInputFiles(pdf(first));
    await openTool(page, "#merge");
    await expectPictures(covers, ["red"]);
    await openTool(page, "#split");
    await expect(page.getByText("Current section: Split PDF")).toBeAttached();
    // Its first page is drawn again, but the files are cleared and replaced.
    await replaceWhileOpening(
      page,
      reading,
      () => openTool(page, "#merge"),
      async () => {
        await page.getByRole("button", { name: "Clear files" }).click();
        await page.locator("#workspace-file-input").setInputFiles(pdf(second));
        await openTool(page, "#merge");
      },
    );
    await expectPictures(covers, ["blue"]);
    await tool.getByRole("button", { name: /^Show pages/ }).click();
    await expectPicturesOf(tool.locator(".merge-pages canvas"), second);
    await tool.getByRole("button", { name: "Merge PDFs" }).click();
    expect(await download(page, tool.locator("a[download]"))).toEqual({
      name: "localfiles-merged.pdf",
      pages: pagesOf(second),
    });
  });
}
