import { expect, test, type Locator, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";

import { appOrigin } from "./origin";

/** Builds a small synthetic PDF with blank pages. */
function makePdf(
  pageCount: number,
  title?: string,
  creationDate?: string,
): Buffer {
  const pageIds = Array.from({ length: pageCount }, (_, index) => index + 3);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageCount} /Kids [${pageIds
      .map((id) => `${id} 0 R`)
      .join(" ")}] >>`,
    ...pageIds.map(
      () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] >>",
    ),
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
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${
    title === undefined
      ? ""
      : `/Info << /Title (${title}) ${
          creationDate === undefined ? "" : `/CreationDate (${creationDate})`
        } >> `
  }>>\n`;
  body += `startxref\n${xrefOffset}\n%%EOF`;

  return Buffer.from(body, "latin1");
}

function pdf(name: string, pageCount: number, title?: string) {
  return {
    name,
    mimeType: "application/pdf",
    buffer: makePdf(pageCount, title),
  };
}

const textFile = {
  name: "notes.txt",
  mimeType: "text/plain",
  buffer: Buffer.from("not a pdf"),
};

type TestFile = ReturnType<typeof pdf>;

async function chooseFiles(page: Page, files: TestFile[]): Promise<void> {
  await page.locator("#workspace-file-input").setInputFiles(files);
}

async function dropFiles(
  page: Page,
  selector: string,
  files: TestFile[],
): Promise<void> {
  await page.locator(selector).evaluate(
    (element, testFiles) => {
      const dataTransfer = new DataTransfer();

      for (const { base64, mimeType, name } of testFiles) {
        const bytes = Uint8Array.from(atob(base64), (character) =>
          character.charCodeAt(0),
        );

        dataTransfer.items.add(new File([bytes], name, { type: mimeType }));
      }

      for (const type of ["dragenter", "dragover", "drop"]) {
        element.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer,
          }),
        );
      }
    },
    files.map(({ buffer, mimeType, name }) => ({
      base64: buffer.toString("base64"),
      mimeType,
      name,
    })),
  );
}

function discoveryHeading(page: Page, selection: string) {
  return page.getByRole("heading", {
    level: 1,
    name: `What you can do with ${selection}`,
  });
}

function usingHeading(page: Page, selection: string) {
  return page.getByRole("heading", { level: 1, name: `Using ${selection}` });
}

function toolOption(page: Page, label: string) {
  return page.locator(".tool-option", { hasText: label });
}

async function openToolFromMenu(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "More Tools" }).click();
  await page
    .getByRole("navigation", { name: "PDF tools" })
    .getByRole("link", { name: label, exact: true })
    .click();
  await expect(page.getByText(`Current section: ${label}`)).toBeAttached();
}

/** The pages that Organize Pages shows, without deleted ones. */
function organizedPages(page: Page): Locator {
  return page.locator("#organize [data-drag-page]");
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

/** What a tool shows once it has created something, even if it is hidden. */
function exportResult(tool: Locator): Locator {
  return tool.locator('[aria-label="Export result"]');
}

/** The button of Organize Pages, which also says how many pages there will be. */
const createPdf = /^Create PDF/;

const toolIds = ["organize", "split", "merge", "metadata"];

async function expectOnlyVisibleTool(
  page: Page,
  visibleToolId: string | undefined,
): Promise<void> {
  for (const toolId of toolIds) {
    await expect(page.locator(`#${toolId}`)).toBeVisible({
      visible: toolId === visibleToolId,
    });
  }
}

test("one PDF leads to compatible tools and carries into them", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Drop your files. We’ll show you what you can do.",
    }),
  ).toBeInViewport();

  await chooseFiles(page, [pdf("report.pdf", 3)]);

  await expect(discoveryHeading(page, "this PDF")).toBeFocused();
  await expect(page.locator(".workspace-files li")).toContainText([
    "report.pdf3 pages",
  ]);
  expect(await page.locator(".tool-option strong").allTextContents()).toEqual([
    "Organize Pages",
    "Split PDF",
    "Remove Metadata",
    "Inspect PDF",
  ]);
  await expect(
    page.getByText("Add another PDF to use Merge PDF."),
  ).toBeVisible();

  await toolOption(page, "Split PDF").click();
  await expect(usingHeading(page, "report.pdf")).toBeFocused();
  await expectOnlyVisibleTool(page, "split");
  await expect(page.locator("#split .drop-zone")).toHaveCount(0);
  await page.getByRole("radio", { name: "Split every 1 page" }).check();
  await page.getByRole("button", { name: "Split PDF", exact: true }).click();
  await expect(page.getByText("3 files are ready to download.")).toBeVisible();

  // Switching keeps the original file, not the split results.
  await openToolFromMenu(page, "Organize Pages");
  await expect(usingHeading(page, "report.pdf")).toBeFocused();
  await expectOnlyVisibleTool(page, "organize");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(organizedPages(page)).toHaveCount(3);
  await changePage(page.locator("#organize"), 1, "Rotate page 1 right");
  await page.getByRole("button", { name: createPdf }).click();

  const downloadPromise = page.waitForEvent("download");
  await page
    .locator("#organize")
    .getByRole("link", { name: "Download PDF" })
    .click();
  const downloadPath = await (await downloadPromise).path();
  const downloaded = await readFile(downloadPath);

  expect(downloaded.subarray(0, 5).toString()).toBe("%PDF-");

  // Returning with the same file keeps that tool's own results.
  await page.goBack();
  await expectOnlyVisibleTool(page, "split");
  await expect(page.getByText("3 files are ready to download.")).toBeVisible();

  await page.getByRole("button", { name: "Reset tool" }).click();
  await expect(page.getByText("3 files are ready to download.")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Split PDF", exact: true }),
  ).toBeEnabled();
});

test("a one-page PDF is not offered tools that need more pages", async ({
  page,
}) => {
  await page.goto("/");
  await chooseFiles(page, [pdf("cover.pdf", 1)]);

  await expect(discoveryHeading(page, "this PDF")).toBeVisible();
  expect(await page.locator(".tool-option strong").allTextContents()).toEqual([
    "Organize Pages",
    "Remove Metadata",
    "Inspect PDF",
  ]);
  await expect(
    page.getByText("Split PDF needs a PDF with more than one page."),
  ).toBeVisible();
});

test("several PDFs merge together or are used one at a time", async ({
  page,
}) => {
  await page.goto("/");
  await chooseFiles(page, [
    pdf("part-10.pdf", 1),
    pdf("part-2.pdf", 2),
    pdf("part-1.pdf", 3),
  ]);

  await expect(discoveryHeading(page, "these 3 PDFs")).toBeVisible();
  await toolOption(page, "Merge PDF").click();
  await expect(usingHeading(page, "3 PDFs")).toBeVisible();

  const mergeNames = page.locator("#merge .merge-file strong");

  await expect(mergeNames).toHaveText([
    "part-1.pdf",
    "part-2.pdf",
    "part-10.pdf",
  ]);
  await page.getByRole("button", { name: "Move part-10.pdf earlier" }).click();
  await page.getByRole("button", { name: "Merge PDFs" }).click();
  await expect(
    page.locator("#merge").getByRole("link", { name: "Download PDF" }),
  ).toBeVisible();

  // Adding a file keeps the order already arranged and drops the old result.
  await chooseFiles(page, [pdf("extra.pdf", 1)]);
  await expect(mergeNames).toHaveText([
    "part-1.pdf",
    "part-10.pdf",
    "part-2.pdf",
    "extra.pdf",
  ]);
  await expect(
    page.locator("#merge").getByRole("link", { name: "Download PDF" }),
  ).toHaveCount(0);

  // Removing a file in the tool only leaves it out there. All tools keep it.
  await page.getByRole("button", { name: "Remove extra.pdf" }).click();
  await expect(usingHeading(page, "4 PDFs")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Restore extra.pdf" }),
  ).toBeVisible();

  // A tool that takes one PDF asks which, and does not show a tool until then.
  await openToolFromMenu(page, "Split PDF");
  await expect(
    page.getByRole("heading", { name: "Split PDF works on one PDF at a time" }),
  ).toBeFocused();
  await expectOnlyVisibleTool(page, undefined);
  await expect(
    page.getByRole("button", { name: /^part-10\.pdf/ }),
  ).toBeDisabled();
  await expect(page.getByRole("button", { name: /^extra\.pdf/ })).toBeVisible();
  await page.getByRole("button", { name: /^part-2\.pdf/ }).click();
  await expect(usingHeading(page, "part-2.pdf")).toBeFocused();

  // The choice follows to the next tool; a different choice discards results.
  const organized = exportResult(page.locator("#organize"));

  await openToolFromMenu(page, "Organize Pages");
  await expect(usingHeading(page, "part-2.pdf")).toBeVisible();
  await expect(organizedPages(page)).toHaveCount(2);
  await changePage(page.locator("#organize"), 1, "Delete page 1");
  await page.getByRole("button", { name: createPdf }).click();
  await expect(organized).toBeVisible();
  await openToolFromMenu(page, "Split PDF");
  await openToolFromMenu(page, "Organize Pages");
  await expect(organized).toBeVisible();
  await page.getByRole("button", { name: "Use a different PDF" }).click();
  await page.getByRole("button", { name: /^part-1\.pdf/ }).click();
  await expect(organizedPages(page)).toHaveCount(3);
  await expect(organized).toHaveCount(0);

  await openToolFromMenu(page, "Merge PDF");
  await expect(mergeNames).toHaveText([
    "part-1.pdf",
    "part-10.pdf",
    "part-2.pdf",
    "extra.pdf",
  ]);
  await expect(
    page.getByRole("button", { name: "Restore extra.pdf" }),
  ).toBeVisible();
});

const unsupportedMessage = "Only PDF files are currently supported.";

test("unsupported files get one message and damaged PDFs are named", async ({
  page,
}) => {
  const photo = { ...textFile, name: "photo.png", mimeType: "image/png" };
  const broken = { ...pdf("broken.pdf", 1), buffer: Buffer.from("%PDF-1.4 x") };
  const brokenMessage =
    "broken.pdf could not be read. It may be damaged or unsupported.";

  await page.goto("/");

  const problems = page.getByRole("alert").locator("p");

  await chooseFiles(page, [textFile, photo]);
  await expect(problems).toHaveText([unsupportedMessage]);
  await expectOnlyVisibleTool(page, undefined);
  await expect(page.locator(".landing")).toBeVisible();

  await chooseFiles(page, [broken]);
  await expect(problems).toHaveText([brokenMessage]);
  await expect(page.locator(".tool-option")).toHaveCount(0);

  await dropFiles(page, ".landing", [
    textFile,
    pdf("good.pdf", 2),
    broken,
    photo,
  ]);
  await expect(discoveryHeading(page, "this PDF")).toBeVisible();
  await expect(page.locator(".workspace-files__name")).toHaveText(["good.pdf"]);
  await expect(problems).toHaveText([unsupportedMessage, brokenMessage]);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(problems).toHaveCount(0);

  await toolOption(page, "Split PDF").click();
  await expect(usingHeading(page, "good.pdf")).toBeFocused();
  await dropFiles(page, "#split", [textFile, photo]);
  await expect(problems).toHaveText([unsupportedMessage]);
  await expect(usingHeading(page, "good.pdf")).toBeVisible();
});

for (const date of ["D:20260000000000", "D:20260230", "yesterday"]) {
  test(`a PDF with the invalid date "${date}" can be used, and costs no other work`, async ({
    page,
  }) => {
    const errors: Error[] = [];

    page.on("pageerror", (error) => errors.push(error));
    await page.goto("/");
    await chooseFiles(page, [
      pdf("good.pdf", 2),
      { ...pdf("undated.pdf", 1), buffer: makePdf(1, "Plan", date) },
    ]);
    await page.locator(".tool-option", { hasText: "Merge PDF" }).click();
    await page.getByRole("button", { name: "Merge PDFs" }).click();

    const merged = page.locator("#merge a[download]");

    await expect(merged).toBeVisible();
    await page.evaluate(() => {
      location.hash = "#metadata";
    });
    await page.getByRole("button", { name: /^undated\.pdf/ }).click();

    const metadata = page.locator("#metadata");

    await expect(metadata.locator(".file-list__item")).toHaveText([
      "TitlePlan",
      "Creation DateIn the PDF, but cannot be read",
    ]);
    await metadata.getByRole("button", { name: "Remove Metadata" }).click();
    await expect(metadata.locator("a[download]")).toBeVisible();
    await page.evaluate(() => {
      location.hash = "#merge";
    });
    await expect(merged).toBeVisible();
    expect(errors).toEqual([]);
  });
}

// Browsers differ in what they make of a date that does not exist.
for (const engine of ["chromium", "webkit"] as const) {
  test(`dates are read the same way in ${engine}`, async ({
    baseURL,
    playwright,
  }) => {
    const unreadable = "In the PDF, but cannot be read";
    const dates = {
      "D:20260230": unreadable,
      "D:20260229120000Z": unreadable,
      "D:20260431120000+02'00'": unreadable,
      "D:20260101240000Z": unreadable,
      "D:20260101000000+24'00'": unreadable,
      "D:2026": "2026-01-01T00:00:00.000Z",
      "D:202602": "2026-02-01T00:00:00.000Z",
      "D:20240229": "2024-02-29T00:00:00.000Z",
      "D:20260228235959-07'30'": "2026-03-01T07:29:59.000Z",
    };
    const browser = await playwright[engine].launch();
    const page = await browser.newPage();

    await page.goto(`${baseURL}/#metadata`);
    for (const [date, shown] of Object.entries(dates)) {
      await page.locator("#metadata-file-input").setInputFiles({
        ...pdf("dated.pdf", 1),
        buffer: makePdf(1, date.replaceAll("'", "."), date),
      });
      await expect(page.locator("#metadata .file-list__item")).toHaveText([
        `Title${date.replaceAll("'", ".")}`,
        `Creation Date${shown}`,
      ]);
    }
    await browser.close();
  });
}

for (const isCarried of [true, false]) {
  test(`Remove Metadata says what it leaves in ${
    isCarried ? "a PDF chosen before" : "a PDF chosen there"
  }`, async ({ page }) => {
    const tool = page.locator("#metadata");
    const planned = { ...pdf("plan.pdf", 1), buffer: makePdf(1, "Plan") };

    await page.goto(isCarried ? "/" : "/#metadata");
    if (isCarried) {
      await chooseFiles(page, [planned]);
      await toolOption(page, "Remove Metadata").click();
    } else {
      await page.locator("#metadata-file-input").setInputFiles(planned);
    }

    // Before anything is created, and again next to what was.
    await expect(
      tool.getByText(
        "Their values may still exist in bookmarks, other properties, XMP metadata, or earlier saved versions of the PDF. Sensitive information may remain recoverable.",
      ),
    ).toBeVisible();
    await tool.getByRole("button", { name: "Remove Metadata" }).click();
    await expect(
      tool
        .getByRole("region", { name: "Export result" })
        .getByText("sensitive information may remain recoverable"),
    ).toBeVisible();
  });
}

test("Merge's own picker keeps the PDFs from a mixed selection", async ({
  page,
}) => {
  await page.goto("/#merge");
  await page
    .locator("#merge-file-input")
    .setInputFiles([
      textFile,
      pdf("a.pdf", 1),
      { ...textFile, name: "more.txt" },
      pdf("b.pdf", 1),
    ]);
  await expect(page.locator("#merge .merge-file strong")).toHaveText([
    "a.pdf",
    "b.pdf",
  ]);
  await expect(page.getByRole("alert").locator("p")).toHaveText([
    unsupportedMessage,
  ]);
});

test("files can be dropped anywhere on the landing area or open view", async ({
  page,
}) => {
  await page.goto("/#privacy");
  await dropFiles(page, ".landing", [pdf("dropped.pdf", 2)]);

  // Dropping on the landing area always leads to the options first.
  await expect(discoveryHeading(page, "this PDF")).toBeVisible();
  await expect(page).toHaveURL(/#home$/);

  await toolOption(page, "Organize Pages").click();
  await dropFiles(page, "#organize [data-drag-page] >> nth=0", [
    pdf("second.pdf", 2),
  ]);
  await expect(
    page.getByRole("heading", {
      name: "Organize Pages works on one PDF at a time",
    }),
  ).toBeVisible();
  await expect(page.locator(".app-shell--drag-active")).toHaveCount(0);
});

test("dropping a file on a tool's own picker skips discovery", async ({
  page,
}) => {
  await page.goto("/#organize");
  await expectOnlyVisibleTool(page, "organize");
  await dropFiles(page, "#organize .drop-zone", [pdf("direct.pdf", 2)]);

  await expect(page.getByText("direct.pdf, 2 pages.")).toBeVisible();
  await expect(organizedPages(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Reset tool" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Clear files" })).toBeEnabled();
});

test("files chosen in a tool's own picker follow to other tools", async ({
  page,
}) => {
  await page.goto("/#merge");
  await page
    .locator("#merge-file-input")
    .setInputFiles([pdf("a.pdf", 2), pdf("b.pdf", 3)]);
  await page.getByRole("button", { name: "Move b.pdf earlier" }).click();
  await page.getByRole("button", { name: "Merge PDFs" }).click();
  await expect(
    page.locator("#merge").getByRole("link", { name: "Download PDF" }),
  ).toBeVisible();

  await openToolFromMenu(page, "Organize Pages");
  await page.getByRole("button", { name: /^b\.pdf/ }).click();
  await expect(usingHeading(page, "b.pdf")).toBeFocused();
  await expect(organizedPages(page)).toHaveCount(3);

  // The first tool keeps its order and result, and each file appears once.
  await openToolFromMenu(page, "Merge PDF");
  await expect(usingHeading(page, "2 PDFs")).toBeVisible();
  await expect(page.locator("#merge .merge-file strong")).toHaveText([
    "b.pdf",
    "a.pdf",
  ]);
  await expect(
    page.locator("#merge").getByRole("link", { name: "Download PDF" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "LocalFiles.org" }).click();
  await expect(discoveryHeading(page, "these 2 PDFs")).toBeFocused();
  await page.getByRole("button", { name: "Clear files" }).click();
  await expect(page.locator(".landing h1")).toBeFocused();
  await openToolFromMenu(page, "Merge PDF");
  await expect(page.getByText("No PDFs selected yet.")).toBeVisible();
});

/** Makes the browser wait to read files named "slow..." until released. */
async function holdSlowFiles(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const readFile = Blob.prototype.arrayBuffer;
    const released = new Set<string>();
    const waiting: { name: string; resolve: () => void }[] = [];

    Blob.prototype.arrayBuffer = async function (this: Blob) {
      const name = this instanceof File ? this.name : "";

      if (name.startsWith("slow") && !released.has(name)) {
        await new Promise<void>((resolve) => waiting.push({ name, resolve }));
      }

      return readFile.call(this);
    };
    Object.assign(window, {
      releaseFile(name: string) {
        released.add(name);
        waiting
          .filter((file) => file.name === name)
          .forEach((file) => file.resolve());
      },
    });
  });
}

/** Lets a slow file be read and gives the page time to react to it. */
async function releaseFile(page: Page, name: string): Promise<void> {
  await page.evaluate(async (filename) => {
    (window as unknown as { releaseFile: (name: string) => void }).releaseFile(
      filename,
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
  }, name);
}

test("a slow file joins the selection without replacing a newer one", async ({
  page,
}) => {
  await holdSlowFiles(page);
  await page.goto("/#split");
  await page.locator("#split-file-input").setInputFiles(pdf("slow.pdf", 5));
  await openToolFromMenu(page, "Organize Pages");

  // The slow file is on its way, but does not keep the user from picking one.
  await expect(
    page.getByText("Opening your files on this device..."),
  ).toBeVisible();
  await expect(page.locator("#organize .drop-zone")).toBeVisible();
  await page.locator("#organize-file-input").setInputFiles(pdf("newer.pdf", 2));
  await expect(usingHeading(page, "newer.pdf")).toBeVisible();
  await changePage(page.locator("#organize"), 1, "Rotate page 1 right");
  await page.getByRole("button", { name: createPdf }).click();

  const result = page
    .locator("#organize")
    .getByRole("link", { name: "Download PDF" });

  await expect(result).toBeVisible();
  await releaseFile(page, "slow.pdf");
  await expect(usingHeading(page, "newer.pdf")).toBeVisible();
  await expect(result).toBeVisible();
  await expect(organizedPages(page)).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Page 1, rotated right" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "LocalFiles.org" }).click();
  await expect(page.locator(".workspace-files__name")).toHaveText([
    "slow.pdf",
    "newer.pdf",
  ]);
});

test("a picked PDF is used even if an older one opens first", async ({
  page,
}) => {
  await holdSlowFiles(page);
  await page.goto("/#split");
  await page.locator("#split-file-input").setInputFiles(pdf("slow-1.pdf", 5));
  await openToolFromMenu(page, "Organize Pages");
  await page
    .locator("#organize-file-input")
    .setInputFiles(pdf("slow-2.pdf", 2));

  await releaseFile(page, "slow-1.pdf");
  await expect(usingHeading(page, "slow-1.pdf")).toHaveCount(0);
  await expectOnlyVisibleTool(page, undefined);

  await releaseFile(page, "slow-2.pdf");
  await expect(usingHeading(page, "slow-2.pdf")).toBeVisible();
  await expect(organizedPages(page)).toHaveCount(2);
});

test("files cleared while they are opening do not come back", async ({
  page,
}) => {
  await holdSlowFiles(page);
  await page.goto("/#split");
  await page.locator("#split-file-input").setInputFiles(pdf("slow.pdf", 5));
  await page.getByRole("link", { name: "LocalFiles.org" }).click();
  await chooseFiles(page, [pdf("ready.pdf", 2)]);
  await expect(discoveryHeading(page, "this PDF")).toBeVisible();
  await page.getByRole("button", { name: "Clear files" }).click();
  await releaseFile(page, "slow.pdf");
  await expect(page.locator(".landing")).toBeVisible();

  for (const label of ["Organize Pages", "Split PDF"]) {
    await openToolFromMenu(page, label);
    await expect(
      page.getByText("No PDF selected yet.").filter({ visible: true }),
    ).toHaveCount(1);
    await expect(page.locator(".carried-files")).toHaveCount(0);
    await expect(page.getByText("slow.pdf")).toHaveCount(0);
  }
});

test("a file replaced or cleared while it is opening does not come back", async ({
  page,
}) => {
  await holdSlowFiles(page);
  await page.goto("/#split");

  const splitInput = page.locator("#split-file-input");

  await splitInput.setInputFiles(pdf("slow-1.pdf", 5));
  await openToolFromMenu(page, "Organize Pages");
  await openToolFromMenu(page, "Split PDF");
  await page.getByRole("button", { name: "Clear files" }).click();
  await releaseFile(page, "slow-1.pdf");
  await expect(page.locator(".landing")).toBeVisible();
  await openToolFromMenu(page, "Split PDF");
  await expect(page.locator(".carried-files")).toHaveCount(0);

  await splitInput.setInputFiles(pdf("slow-2.pdf", 5));
  await openToolFromMenu(page, "Organize Pages");
  await openToolFromMenu(page, "Split PDF");
  await splitInput.setInputFiles(pdf("instead.pdf", 2));
  await expect(usingHeading(page, "instead.pdf")).toBeVisible();
  await releaseFile(page, "slow-2.pdf");
  await page.getByRole("link", { name: "LocalFiles.org" }).click();
  await expect(page.locator(".workspace-files__name")).toHaveText([
    "instead.pdf",
  ]);
});

test("a damaged pick is still explained once a slow file takes over", async ({
  page,
}) => {
  await holdSlowFiles(page);
  await page.goto("/#split");
  await page.locator("#split-file-input").setInputFiles(pdf("slow.pdf", 5));
  await openToolFromMenu(page, "Organize Pages");
  await page.locator("#organize-file-input").setInputFiles({
    ...pdf("broken.pdf", 1),
    buffer: Buffer.from("%PDF-1.4 broken"),
  });
  await expect(page.locator("#organize").getByRole("alert")).toContainText(
    "broken.pdf",
  );
  await releaseFile(page, "slow.pdf");
  await expect(usingHeading(page, "slow.pdf")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("broken.pdf");
});

test("Merge waits for every selected file", async ({ page }) => {
  await holdSlowFiles(page);
  await page.goto("/");
  await chooseFiles(page, [pdf("slow.pdf", 1)]);
  await chooseFiles(page, [pdf("b.pdf", 1), pdf("a.pdf", 1)]);
  await expect(discoveryHeading(page, "these 2 PDFs")).toBeVisible();
  await toolOption(page, "Merge PDF").click();
  await page.getByRole("button", { name: "Move b.pdf earlier" }).click();

  const mergeButton = page.getByRole("button", { name: "Merge PDFs" });

  await expect(mergeButton).toBeDisabled();
  await releaseFile(page, "slow.pdf");
  await expect(page.locator("#merge .merge-file strong")).toHaveText([
    "b.pdf",
    "a.pdf",
    "slow.pdf",
  ]);
  await mergeButton.click();
  await expect(
    page.locator("#merge").getByRole("link", { name: "Download PDF" }),
  ).toBeVisible();
});

/** Returns a switch that pauses every run half way, and lets it go on. */
async function prepareToHoldRuns(
  page: Page,
): Promise<(hold: boolean) => Promise<void>> {
  // pdf-lib yields through timers, so holding them pauses it.
  await page.addInitScript(() => {
    const setTimer = window.setTimeout.bind(window);
    const held: TimerHandler[] = [];
    let isHolding = false;

    Object.assign(window, {
      setTimeout: (handler: TimerHandler, delay?: number) =>
        isHolding && !delay ? held.push(handler) : setTimer(handler, delay),
      holdRuns(hold: boolean) {
        isHolding = hold;
        held.splice(0).forEach((handler) => setTimer(handler, 0));
      },
    });
  });

  return (hold) =>
    page.evaluate(
      (value) =>
        (window as unknown as { holdRuns: (hold: boolean) => void }).holdRuns(
          value,
        ),
      hold,
    );
}

test("switching PDF during a run leaves the tool usable", async ({ page }) => {
  const holdRuns = await prepareToHoldRuns(page);

  await page.goto("/");
  await chooseFiles(page, [pdf("a.pdf", 150, "Title of a"), pdf("b.pdf", 2)]);
  await expect(discoveryHeading(page, "these 2 PDFs")).toBeVisible();

  for (const [id, label] of [
    ["split", "Split PDF"],
    ["metadata", "Remove Metadata"],
  ] as const) {
    const run = page
      .locator(`#${id} .merge-actions button, #${id} .split-bar__primary`)
      .first();
    const otherFile = page.getByRole("button", { name: "Use a different PDF" });
    const result = exportResult(page.locator(`#${id}`));

    await openToolFromMenu(page, label);

    // The choice made in the previous tool is still in use.
    if (id !== "split") {
      await otherFile.click();
    }

    await page.getByRole("button", { name: /^a\.pdf/ }).click();
    await expect(usingHeading(page, "a.pdf")).toBeVisible();

    // The button can still be enabled for b.pdf, and opening a.pdf needs timers,
    // so wait for what the tool only shows once it has opened a.pdf.
    if (id === "metadata") {
      await expect(page.locator(`#${id}`)).toContainText("Title of a");
    }

    if (id === "split") {
      await page.getByRole("radio", { name: "Split every 1 page" }).check();
    }

    await expect(run).toBeEnabled();
    await holdRuns(true);
    await run.click();
    await expect(run).toBeDisabled();

    await otherFile.click();
    await page.getByRole("button", { name: /^b\.pdf/ }).click();
    await holdRuns(false);
    await expect(run).toHaveText(label);
    await expect(result).toHaveCount(0);
    await run.click();
    await expect(result).toBeVisible();
  }
});

test("clearing files releases them from every tool", async ({ page }) => {
  await page.goto("/");
  await chooseFiles(page, [pdf("private.pdf", 2)]);
  await toolOption(page, "Split PDF").click();
  await page.getByRole("radio", { name: "Split every 1 page" }).check();
  await page.getByRole("button", { name: "Split PDF", exact: true }).click();
  await expect(page.getByText("2 files are ready to download.")).toBeVisible();
  await openToolFromMenu(page, "Remove Metadata");
  await expect(usingHeading(page, "private.pdf")).toBeVisible();
  await page.getByRole("button", { name: "Clear files" }).click();

  await expectOnlyVisibleTool(page, undefined);
  await expect(page.locator(".landing h1")).toBeFocused();
  await expect(page.getByText("private.pdf")).toHaveCount(0);
  await expect(page.getByText("No PDF selected yet.")).toHaveCount(4);
  await expect(page.getByRole("region", { name: "Export result" })).toHaveCount(
    0,
  );
});

type ToolScenario = Readonly<{
  id: string;
  label: string;
  run: string | RegExp;
  /** Changes a setting, so that the tool no longer has its defaults. */
  change: (tool: Locator) => Promise<void>;
  expectDefaults: (tool: Locator) => Promise<void>;
}>;

const toolScenarios: readonly ToolScenario[] = [
  {
    id: "split",
    label: "Split PDF",
    run: "Split PDF",
    async change(tool) {
      await tool.getByLabel("Pages per split PDF").fill("2");
      await tool.getByRole("radio", { name: "Custom Ranges" }).check();
      await tool.getByLabel("Page ranges").fill("1-2");
    },
    async expectDefaults(tool) {
      await expect(
        tool.locator('label:has-text("Choose on the pages") input'),
      ).toBeChecked();
      await expect(tool.locator("#split-interval")).toHaveValue("1");
      await expect(tool.locator("textarea")).toHaveCount(0);
    },
  },
  {
    id: "merge",
    label: "Merge PDF",
    run: "Merge PDFs",
    change: (tool) =>
      tool.getByRole("button", { name: "Move b.pdf earlier" }).click(),
    expectDefaults: (tool) =>
      expect(tool.locator(".merge-file strong")).toHaveText(["a.pdf", "b.pdf"]),
  },
  {
    id: "organize",
    label: "Organize Pages",
    run: createPdf,
    change: (tool) => changePage(tool, 1, "Delete page 1"),
    expectDefaults: (tool) =>
      // Also when the tool is not in view.
      expect(tool.locator("[data-drag-page]")).toHaveCount(3),
  },
  {
    id: "metadata",
    label: "Remove Metadata",
    run: "Remove Metadata",
    change: async () => {},
    expectDefaults: (tool) =>
      expect(
        tool.getByText("No removable standard metadata was found."),
      ).toHaveCount(1),
  },
];

/** Opens a tool with its files, chosen either there or before it. */
async function openToolWithFiles(
  page: Page,
  { id, label }: ToolScenario,
  isDirect: boolean,
): Promise<void> {
  const files = [pdf("a.pdf", 3), ...(id === "merge" ? [pdf("b.pdf", 2)] : [])];

  if (isDirect) {
    await page.goto(`/#${id}`);
    await page.locator(`#${id}-file-input`).setInputFiles(files);
  } else {
    await page.goto("/");
    await chooseFiles(page, files);
    await toolOption(page, label).click();
  }
}

/** Checks that no tool has files, settings or results left. */
async function expectFreshSession(page: Page): Promise<void> {
  await expect(page.locator(".landing h1")).toBeFocused();
  await expect(page).toHaveURL(/#home$/);
  await expectOnlyVisibleTool(page, undefined);
  await expect(page.locator(".carried-files, .workspace")).toHaveCount(0);
  await expect(page.locator(".merge-file")).toHaveCount(0);
  await expect(exportResult(page.locator("main"))).toHaveCount(0);
  await expect(page.getByText(/^No PDFs? selected yet\.$/)).toHaveCount(5);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await toolScenarios[0].expectDefaults(page.locator("#split"));
}

for (const scenario of toolScenarios) {
  for (const isDirect of [true, false]) {
    const start = isDirect ? "opened directly" : "opened with shared files";
    const { id, label, run } = scenario;

    test(`${label} ${start}: Reset tool undoes only its own work`, async ({
      page,
    }) => {
      const tool = page.locator(`#${id}`);

      await openToolWithFiles(page, scenario, isDirect);
      await scenario.change(tool);
      await tool.getByRole("button", { name: run, exact: true }).click();
      await expect(exportResult(tool)).toBeVisible();

      const url = page.url();

      const resetButton = tool.getByRole("button", { name: "Reset tool" });

      await resetButton.focus();
      await page.keyboard.press("Enter");
      await expect(exportResult(tool)).toHaveCount(0);
      await scenario.expectDefaults(tool);
      await expect(resetButton).toBeFocused();
      expect(page.url()).toBe(url);

      // The files are still selected, in the order they were chosen.
      await page.getByRole("link", { name: "LocalFiles.org" }).click();
      await expect(page.locator(".workspace-files__name")).toHaveText(
        id === "merge" ? ["a.pdf", "b.pdf"] : ["a.pdf"],
      );

      // Another tool's work survives a reset here.
      const other = toolScenarios.find(
        (candidate) =>
          candidate.id === (id === "organize" ? "split" : "organize"),
      )!;
      const otherTool = page.locator(`#${other.id}`);

      await openToolFromMenu(page, other.label);

      if (id === "merge") {
        await page.getByRole("button", { name: /^a\.pdf/ }).click();
      }

      await other.change(otherTool);
      await otherTool
        .getByRole("button", { name: other.run, exact: true })
        .click();
      await expect(exportResult(otherTool)).toBeVisible();
      await openToolFromMenu(page, label);
      await tool.getByRole("button", { name: "Reset tool" }).click();
      await scenario.expectDefaults(tool);
      await openToolFromMenu(page, other.label);
      await expect(exportResult(otherTool)).toBeVisible();
    });

    test(`${label} ${start}: Clear files ends the session`, async ({
      page,
    }) => {
      const tool = page.locator(`#${id}`);

      await openToolWithFiles(page, scenario, isDirect);
      await scenario.change(tool);
      await tool.getByRole("button", { name: run, exact: true }).click();
      await expect(exportResult(tool)).toBeVisible();
      await page.getByRole("button", { name: "Clear files" }).click();
      await expectFreshSession(page);

      // Neither the browser's history nor the tool itself brings anything back.
      await openToolFromMenu(page, label);
      await expect(tool.getByText(/^No PDFs? selected yet\.$/)).toBeVisible();
      await expect(
        tool.getByRole("button", { name: "Clear files" }),
      ).toBeDisabled();
      await page.goBack();
      await expectFreshSession(page);
      await page.goForward();
      await expect(tool.locator(".drop-zone")).toBeVisible();
      await expect(page.getByText("a.pdf")).toHaveCount(0);

      // New files lead to the options again.
      await page.getByRole("link", { name: "LocalFiles.org" }).click();
      await chooseFiles(page, [pdf("new.pdf", 2)]);
      await expect(discoveryHeading(page, "this PDF")).toBeFocused();
      await expect(page.locator(".workspace-files__name")).toHaveText([
        "new.pdf",
      ]);
    });
  }

  // Organize Pages works in the background, which its own tests cover.
  if (scenario.id !== "organize") {
    test(`${scenario.label}: files cleared during a run do not come back`, async ({
      page,
    }) => {
      const { id, label, run } = scenario;
      const tool = page.locator(`#${id}`);
      const holdRuns = await prepareToHoldRuns(page);

      await page.goto("/");
      await chooseFiles(page, [
        pdf("a.pdf", 150),
        ...(id === "merge" ? [pdf("b.pdf", 150)] : []),
      ]);
      await toolOption(page, label).click();

      if (id !== "metadata") {
        await expect(
          tool.getByRole("button", { name: run, exact: true }),
        ).toBeVisible();
        await scenario.change(tool);
      }

      const runButton = tool
        .locator(
          ".merge-actions button, .split-bar__primary, .organize-bar__primary",
        )
        .first();

      await expect(runButton).toBeEnabled();
      await holdRuns(true);
      await runButton.click();
      await expect(runButton).toHaveText(/ing\.\.\.$/);
      await page.getByRole("button", { name: "Clear files" }).click();
      await expectFreshSession(page);

      // Files chosen before the old run ends are not affected by it either.
      await holdRuns(false);
      await chooseFiles(page, [pdf("new.pdf", 2), pdf("other.pdf", 2)]);
      await page.waitForTimeout(300);
      await expect(page.locator(".workspace-files__name")).toHaveText([
        "new.pdf",
        "other.pdf",
      ]);
      await expect(exportResult(page.locator("main"))).toHaveCount(0);
    });
  }

  test(`${scenario.label}: files cleared while opening do not come back`, async ({
    page,
  }) => {
    const { id, label } = scenario;

    await holdSlowFiles(page);
    await page.goto(`/#${id}`);
    await page.locator(`#${id}-file-input`).setInputFiles(pdf("slow.pdf", 3));
    await expect(page.getByText(/^Reading PDFs? locally/)).toBeVisible();
    await page.getByRole("button", { name: "Clear files" }).click();
    await expectFreshSession(page);
    await releaseFile(page, "slow.pdf");
    await expectFreshSession(page);
    await openToolFromMenu(page, label);
    await expect(page.locator(`#${id} .drop-zone`)).toBeVisible();
    await expect(page.getByText("slow.pdf")).toHaveCount(0);
  });
}

test("Merge keeps the selected order for a reset and for other tools", async ({
  page,
}) => {
  const names = page.locator("#merge .merge-file strong");
  const mergeInput = page.locator("#merge-file-input");

  await page.goto("/#merge");
  await mergeInput.setInputFiles([pdf("a.pdf", 1), pdf("b.pdf", 1)]);
  await page.getByRole("button", { name: "Move b.pdf earlier" }).click();
  await mergeInput.setInputFiles([pdf("c.pdf", 1), pdf("0.pdf", 1)]);
  await expect(names).toHaveText(["b.pdf", "a.pdf", "0.pdf", "c.pdf"]);
  await page.getByRole("button", { name: "Remove 0.pdf" }).click();

  // Leaving shares the files. The arrangement stays in Merge until it is reset.
  await page.getByRole("link", { name: "LocalFiles.org" }).click();
  await expect(page.locator(".workspace-files__name")).toHaveText([
    "a.pdf",
    "b.pdf",
    "0.pdf",
    "c.pdf",
  ]);
  await openToolFromMenu(page, "Merge PDF");
  await expect(names).toHaveText(["b.pdf", "a.pdf", "0.pdf", "c.pdf"]);
  await expect(
    page.getByRole("button", { name: "Restore 0.pdf" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reset tool" }).click();
  await expect(names).toHaveText(["a.pdf", "b.pdf", "0.pdf", "c.pdf"]);
  await expect(page.getByRole("button", { name: /^Restore/ })).toHaveCount(0);
});

test("Clear files also discards settings made without a file", async ({
  page,
}) => {
  const split = page.locator("#split");

  await page.goto("/#split");
  await split.getByRole("radio", { name: "Custom Ranges" }).check();
  await split.getByLabel("Page ranges").fill("1-2");
  await page.getByRole("link", { name: "LocalFiles.org" }).click();
  await chooseFiles(page, [pdf("a.pdf", 3)]);
  await expect(discoveryHeading(page, "this PDF")).toBeVisible();
  await page.getByRole("button", { name: "Clear files" }).click();
  await expectFreshSession(page);
});

test("the file-first flow works from the keyboard", async ({ page }) => {
  // Registered before loading: the listener makes the browser hand the dialog to
  // the test, and a key press right after registering can arrive too early.
  page.on("filechooser", (fileChooser) => {
    void fileChooser.setFiles([pdf("keyboard.pdf", 2)]);
  });
  await page.goto("/");
  await page.locator("#workspace-file-input").focus();
  await expect(page.locator(".file-chooser")).toHaveCSS(
    "outline-style",
    "solid",
  );

  await page.keyboard.press("Enter");

  await expect(discoveryHeading(page, "this PDF")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(toolOption(page, "Organize Pages")).toBeFocused();
  await expect(toolOption(page, "Organize Pages")).toHaveCSS(
    "outline-style",
    "solid",
  );
  await page.keyboard.press("Enter");
  await expect(usingHeading(page, "keyboard.pdf")).toBeFocused();
});

for (const width of [1280, 390, 320]) {
  test(`Clear files keeps to the upper-right corner at ${width}px`, async ({
    page,
  }) => {
    const corners: { view: string; right: number }[] = [];

    async function checkCorner(view: string): Promise<void> {
      const corner = await page
        .getByRole("button", { name: "Clear files" })
        .evaluate((button) => {
          const box = button.getBoundingClientRect();
          const header = document.querySelector(".topbar");
          const headingLines = [...document.querySelectorAll("h1, h2")].flatMap(
            (heading) => {
              const text = document.createRange();

              text.selectNodeContents(heading);

              return [...text.getClientRects()];
            },
          );

          return {
            belowHeader:
              box.top - (header?.getBoundingClientRect().bottom ?? 0),
            coversHeading: headingLines.some(
              (line) =>
                line.right > box.left &&
                line.left < box.right &&
                line.bottom > box.top &&
                line.top < box.bottom,
            ),
            right: Math.round(box.right),
          };
        });

      expect(corner.coversHeading, view).toBe(false);
      expect(corner.belowHeader, view).toBeGreaterThan(0);
      expect(corner.belowHeader, view).toBeLessThan(45);
      corners.push({ view, right: corner.right });
    }

    await page.setViewportSize({ width, height: 800 });

    for (const id of toolIds) {
      await page.goto(`/#${id}`);
      await expectOnlyVisibleTool(page, id);
      await checkCorner(`${id} opened directly`);
    }

    await page.goto("/#home");
    await chooseFiles(page, [
      pdf(`${"a-long-file-name-".repeat(4)}.pdf`, 3),
      pdf("b.pdf", 2),
    ]);
    await expect(discoveryHeading(page, "these 2 PDFs")).toBeVisible();
    await checkCorner("file discovery");

    const { right } = await page.locator(".workspace").evaluate((element) => ({
      right: Math.round(element.getBoundingClientRect().right),
    }));

    await openToolFromMenu(page, "Split PDF");
    await expect(page.locator(".file-choices li")).toHaveCount(2);
    await checkCorner("choosing a file");
    await page.locator(".file-choices button").first().click();

    for (const id of toolIds) {
      await page.goto(`/#${id}`);
      await expectOnlyVisibleTool(page, id);
      await checkCorner(`${id} with shared files`);
    }

    expect(corners).toEqual(corners.map(({ view }) => ({ view, right })));
  });
}

test("the file-first views fit narrow screens", async ({ page }) => {
  const longName = `${"a-very-long-file-name-without-spaces".repeat(3)}.pdf`;

  async function expectNoOverflow(): Promise<void> {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    }
  }

  await page.goto("/");
  await expectNoOverflow();
  await expect(page.getByText("Choose files")).toBeInViewport();
  await chooseFiles(page, [pdf(longName, 2), pdf("b.pdf", 2), textFile]);
  await expect(discoveryHeading(page, "these 2 PDFs")).toBeVisible();
  await expectNoOverflow();
  await toolOption(page, "Split PDF").click();
  await expect(page.locator(".file-choices li")).toHaveCount(2);
  await expectNoOverflow();
  await page.locator(".file-choices button").first().click();
  await expect(page.locator("#split")).toBeVisible();
  await expectNoOverflow();
  await openToolFromMenu(page, "Merge PDF");
  await expect(page.locator("#merge .merge-file")).toHaveCount(2);
  await expectNoOverflow();
});

test("files stay in memory and nothing is transmitted or stored", async ({
  page,
}) => {
  const unexpectedRequests: string[] = [];

  page.on("request", (request) => {
    const url = new URL(request.url());
    const isLocalAsset =
      url.origin === appOrigin &&
      request.method() === "GET" &&
      request.postData() === null;

    if (!isLocalAsset || request.url().includes("confidential")) {
      unexpectedRequests.push(`${request.method()} ${request.url()}`);
    }
  });

  await page.goto("/");
  await chooseFiles(page, [
    pdf("confidential-1.pdf", 2),
    pdf("confidential-2.pdf", 2),
  ]);
  await toolOption(page, "Merge PDF").click();
  await page.getByRole("button", { name: "Merge PDFs" }).click();
  await expect(
    page.locator("#merge").getByRole("link", { name: "Download PDF" }),
  ).toBeVisible();

  expect(unexpectedRequests).toEqual([]);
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
    url: `${appOrigin}/#merge`,
  });

  await page.reload();
  await expect(page.getByText("confidential")).toHaveCount(0);
});

test("tools work where crypto.randomUUID is unavailable", async ({ page }) => {
  // Browsers omit it at plain http:// addresses, such as a phone opening the
  // app from this computer over the local network.
  await page.addInitScript(() => {
    Reflect.deleteProperty(Crypto.prototype, "randomUUID");
  });
  await page.goto("/");
  expect(await page.evaluate(() => "randomUUID" in crypto)).toBe(false);
  await chooseFiles(page, [pdf("a.pdf", 2), pdf("b.pdf", 2)]);
  await toolOption(page, "Merge PDF").click();
  await page.getByRole("button", { name: "Merge PDFs" }).click();
  await expect(
    page.locator("#merge").getByRole("link", { name: "Download PDF" }),
  ).toBeVisible();
});
