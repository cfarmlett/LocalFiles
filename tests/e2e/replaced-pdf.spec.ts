import { expect, test, type Locator, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const { PDFDocument } = createRequire(
  join(process.cwd(), "packages/pdf/package.json"),
)("pdf-lib") as {
  PDFDocument: {
    load(bytes: Uint8Array): Promise<{
      getPages(): { getWidth(): number }[];
      getTitle(): string | undefined;
    }>;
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

/** A synthetic PDF whose pages are full of its color, and have widths of their own. Its title is the color. */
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
  .join("")}${pageCount + 4} 0 obj
<< /Title (${color}) >>
endobj
trailer
<< /Size ${pageCount + 5} /Root 1 0 R /Info ${pageCount + 4} 0 R >>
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
  const document = await PDFDocument.load(await readFile(await file.path()));

  return {
    name: file.suggestedFilename(),
    pages: document.getPages().map((page) => page.getWidth()),
    title: document.getTitle(),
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
  expect(await download(page, tool.locator("a[download]"))).toMatchObject({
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
    expect(await download(page, tool.locator("a[download]"))).toMatchObject({
      name: "localfiles-merged.pdf",
      pages: pagesOf(second),
    });
  });
}

type CreatingTool = Readonly<{
  /** Creates files for the sources and checks where they come from. */
  create: (page: Page, ...sources: Source[]) => Promise<void>;
  hash: string;
  label: string;
  /** Buttons that create something, as far as the tool shows them. */
  press: RegExp;
  /** Waits until the tool shows the sources, ready to create something. */
  show: (page: Page, ...sources: Source[]) => Promise<void>;
}>;

const organizeTool: CreatingTool = {
  create: expectOrganized,
  hash: "#organize",
  label: "Organize Pages",
  press: /^Create PDF/,
  show: (page, source) =>
    expectPicturesOf(page.locator("#organize [data-drag-page] canvas"), source),
};

const splitTool: CreatingTool = {
  async create(page, source) {
    const tool = page.locator("#split");

    await splitTool.show(page, source);
    await expect(tool.locator("a[download]")).toHaveCount(0);
    await tool.getByRole("button", { exact: true, name: "Split PDF" }).click();
    await expect(tool.locator("a[download]")).toHaveCount(source.pageCount);

    const widthsOfFiles = [];

    for (const link of await tool.locator("a[download]").all()) {
      widthsOfFiles.push(...(await download(page, link)).pages);
    }

    expect(widthsOfFiles).toEqual(pagesOf(source));
  },
  hash: "#split",
  label: "Split PDF",
  press: /^(Split PDF|Download ZIP)$/,
  async show(page, source) {
    const tool = page.locator("#split");

    await expectPicturesOf(tool.locator("[data-split-page] canvas"), source);
    await tool.getByRole("radio", { name: /^Split every/ }).click();
  },
};

const metadataTool: CreatingTool = {
  async create(page, source) {
    const tool = page.locator("#metadata");

    await metadataTool.show(page, source);
    await expect(tool.locator("a[download]")).toHaveCount(0);
    await tool.getByRole("button", { name: "Remove Metadata" }).click();
    expect(await download(page, tool.locator("a[download]"))).toEqual({
      name: source.name.replace(".pdf", "-metadata-removed.pdf"),
      pages: pagesOf(source),
      title: undefined,
    });
  },
  hash: "#metadata",
  label: "Remove Metadata",
  press: /^Remove Metadata$/,
  async show(page, source) {
    const tool = page.locator("#metadata");

    await expect(tool.locator(".file-list__item")).toHaveText([
      `Title${source.color}`,
    ]);
    await expect(tool.getByText("Reading PDF locally...")).toHaveCount(0);
    await expect(
      tool.getByRole("button", { name: "Remove Metadata" }),
    ).toBeEnabled();
  },
};

const mergeTool: CreatingTool = {
  async create(page, ...sources) {
    const tool = page.locator("#merge");

    await mergeTool.show(page, ...sources);
    await expect(tool.locator("a[download]")).toHaveCount(0);
    await tool.getByRole("button", { name: "Merge PDFs" }).click();
    expect(await download(page, tool.locator("a[download]"))).toMatchObject({
      name: "localfiles-merged.pdf",
      pages: pagesOf(...sources),
    });
  },
  hash: "#merge",
  label: "Merge PDF",
  press: /^Merge PDFs$/,
  show: (page, ...sources) =>
    expectPictures(
      page.locator("#merge .merge-document canvas"),
      sources.map(({ color }) => color),
    ),
};

const singleTools = [organizeTool, splitTool, metadataTool];

type Change = Readonly<
  | { type: "add"; name: string; bytes: string }
  | { type: "choose" }
  | { type: "open" }
  | { type: "remove" }
>;

/**
 * Changes the files of a tool, and presses what creates something as soon as the page
 * names the new ones, before the tool can take them in. Somebody could do this on a slow
 * device. Everything happens at once, because the page is hardly able to react.
 */
async function pressBeforeTakenIn(
  page: Page,
  { hash, label, press }: Pick<CreatingTool, "hash" | "label" | "press">,
  change: Change,
  heading: string | null,
) {
  // Work that React has already planned would not be slowed down.
  await page.waitForTimeout(300);

  return page.evaluate(
    async ({ change, hash, heading, label, press }) => {
      Object.assign((window as unknown as { delays: Delays }).delays, {
        rendering: 1500,
      });

      const section = document.querySelector(hash)!;

      if (change.type === "add") {
        const input = document.querySelector<HTMLInputElement>(
          "#workspace-file-input",
        )!;
        const files = new DataTransfer();

        files.items.add(
          new File(
            [Uint8Array.from(atob(change.bytes), (byte) => byte.charCodeAt(0))],
            change.name,
            { type: "application/pdf" },
          ),
        );
        input.files = files.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      } else if (change.type === "choose") {
        document
          .querySelectorAll<HTMLButtonElement>(".file-choices button")[1]
          .click();
      } else {
        if (change.type === "remove") {
          document
            .querySelector<HTMLButtonElement>('button[aria-label^="Remove "]')!
            .click();
        }
        location.hash = hash;
      }

      const isShown = () =>
        !(section as HTMLElement).hidden &&
        (document.querySelector(".carried-files h1")?.textContent ?? null) ===
          heading &&
        document.querySelector(".current-section")!.textContent ===
          `Current section: ${label}`;

      for (const end = performance.now() + 10000; !isShown(); ) {
        if (performance.now() > end) {
          throw new Error("The page did not name the new files.");
        }
        await new Promise((resolve) => setTimeout(resolve, 1));
      }

      const results = section.querySelectorAll("a[download]").length;
      let pressed = 0;

      for (const button of section.querySelectorAll("button")) {
        if (
          new RegExp(press).test(button.textContent.trim()) &&
          !button.disabled
        ) {
          button.click();
          pressed += 1;
        }
      }

      return { pressed, results };
    },
    { change, hash, heading, label, press: press.source },
  );
}

/** Lets the tool take in everything. It must not have made anything by itself. */
async function expectNothingCreated(
  page: Page,
  { hash }: CreatingTool,
  downloads: readonly string[],
) {
  await page.waitForTimeout(3500);
  await setDelays(page, { reading: 0, rendering: 0 });
  // What was delayed before still has to arrive.
  await page.waitForTimeout(1800);
  expect.soft(downloads).toEqual([]);

  const files = [];

  for (const link of await page.locator(`${hash} a[download]`).all()) {
    files.push(await download(page, link));
  }
  expect(files).toEqual([]);
}

function watchDownloads(page: Page): readonly string[] {
  const downloads: string[] = [];

  page.on("download", (file) => downloads.push(file.suggestedFilename()));

  return downloads;
}

async function openWith(
  page: Page,
  tool: CreatingTool,
  sources: readonly Source[],
) {
  await allowDelays(page);
  await page.goto("/");
  await page.locator("#workspace-file-input").setInputFiles(sources.map(pdf));
  await openTool(page, tool.hash);
}

const nothing = { pressed: 0, results: 0 };

for (const tool of singleTools) {
  const { create, hash, label, press, show } = tool;

  for (const { hasResult, isElsewhere } of [
    { hasResult: false, isElsewhere: false },
    { hasResult: true, isElsewhere: false },
    { hasResult: false, isElsewhere: true },
    { hasResult: true, isElsewhere: true },
  ]) {
    test(`${label} creates nothing from the previous PDF once another is chosen${
      isElsewhere ? " in another tool" : ""
    }${hasResult ? ", also with a result" : ""}`, async ({ page }) => {
      const first = red("report.pdf", 3);
      const second = blue("report.pdf", 3);

      await openWith(page, tool, [first, second]);
      await chooserButton(page, first).click();
      await (hasResult ? create : show)(page, first);
      if (isElsewhere) {
        await openTool(page, hash === "#split" ? "#organize" : "#split");
      }
      await page.getByRole("button", { name: "Use a different PDF" }).click();
      if (isElsewhere) {
        await chooserButton(page, second, 1).click();
        await expect(usingHeading(page, second)).toBeVisible();
      }

      const downloads = watchDownloads(page);

      expect
        .soft(
          await pressBeforeTakenIn(
            page,
            tool,
            { type: isElsewhere ? "open" : "choose" },
            "Using report.pdf",
          ),
        )
        .toEqual(nothing);
      await expectNothingCreated(page, tool, downloads);
      await create(page, second);
    });
  }

  test(`${label} can be reset before it has taken in another PDF`, async ({
    page,
  }) => {
    const first = red("report.pdf", 3);
    const second = blue("report.pdf", 3);

    await openWith(page, tool, [first, second]);
    await chooserButton(page, first).click();
    await create(page, first);
    await page.getByRole("button", { name: "Use a different PDF" }).click();

    const downloads = watchDownloads(page);

    await pressBeforeTakenIn(
      page,
      { ...tool, press: /^Reset( tool)?$/ },
      { type: "choose" },
      "Using report.pdf",
    );
    await expectNothingCreated(page, tool, downloads);
    await create(page, second);
  });

  test(`${label} never shows what it was creating from the previous PDF`, async ({
    page,
  }) => {
    const first = red("report.pdf", 3);
    const second = blue("report.pdf", 3);

    await openWith(page, tool, [first, second]);
    await chooserButton(page, first).click();
    await show(page, first);

    // The files are created while React takes in the choice, which is slow here.
    const mostResults = await page.evaluate(
      async ({ hash, press }) => {
        const section = document.querySelector(hash)!;
        const click = (root: ParentNode, name: RegExp, index = 0) => {
          const buttons = [...root.querySelectorAll("button")].filter(
            (button) => name.test(button.textContent.trim()),
          );

          buttons[index].click();
        };
        const wait = (time: number) =>
          new Promise((resolve) => setTimeout(resolve, time));

        click(section, new RegExp(press));
        click(document, /^Use a different PDF/);
        await wait(0);
        Object.assign((window as unknown as { delays: Delays }).delays, {
          rendering: 1500,
        });
        click(document, /^report\.pdf/, 1);

        let most = 0;

        for (const end = performance.now() + 4000; performance.now() < end; ) {
          await wait(5);
          most = Math.max(most, section.querySelectorAll("a[download]").length);
        }

        return most;
      },
      { hash, press: press.source },
    );

    expect(mostResults).toBe(0);
    await setDelays(page, { reading: 0, rendering: 0 });
    await create(page, second);
  });
}

for (const tool of [...singleTools, mergeTool]) {
  const { create, hash, label, press, show } = tool;
  const isMerge = tool === mergeTool;

  test(`${label} creates nothing from a PDF that was removed from the files`, async ({
    page,
  }) => {
    const first = red("report.pdf", 3);
    const second = blue("report.pdf", 3);

    await openWith(page, tool, [first, second]);
    if (isMerge) {
      await create(page, first, second);
    } else {
      await chooserButton(page, first).click();
      await create(page, first);
    }
    await openTool(page, "#home");
    await expect(
      page.getByRole("button", { name: "Remove report.pdf" }),
    ).toHaveCount(2);

    const downloads = watchDownloads(page);
    const seen = await pressBeforeTakenIn(
      page,
      tool,
      { type: "remove" },
      "Using report.pdf",
    );

    expect.soft(seen.results).toBe(0);
    if (isMerge && seen.pressed > 0) {
      // Nothing has to be opened to merge what is left, so that may start at once.
      const result = page.locator("#merge a[download]");

      await setDelays(page, { reading: 0, rendering: 0 });
      expect((await download(page, result)).pages).toEqual(pagesOf(second));
    } else {
      expect.soft(seen.pressed).toBe(0);
      await expectNothingCreated(page, tool, downloads);
      await create(page, second);
    }
  });

  test(`${label} creates nothing from the last PDF once it was removed`, async ({
    page,
  }) => {
    const first = red("report.pdf", 3);
    const second = blue("report.pdf", 3);

    await openWith(page, tool, [first]);
    await create(page, first);
    await openTool(page, "#home");
    await expect(
      page.getByRole("button", { name: "Remove report.pdf" }),
    ).toHaveCount(1);

    const downloads = watchDownloads(page);

    expect
      .soft(await pressBeforeTakenIn(page, tool, { type: "remove" }, null))
      .toEqual(nothing);
    await expectNothingCreated(page, tool, downloads);
    // The tool's own picker works again.
    await page.locator(`${hash}-file-input`).setInputFiles(pdf(second));
    await create(page, second);
  });

  test(`${label} forgets what it was creating when the files are cleared, and keeps it when another tool is opened`, async ({
    page,
  }) => {
    const first = red("report.pdf", 3);
    const second = blue("report.pdf", 3);
    const results = page.locator(`${hash} a[download]`);
    const start = () =>
      page.locator(hash).getByRole("button", { name: press }).first().click();

    await openWith(page, tool, [first]);
    await show(page, first);
    await setDelays(page, { reading: 1000, rendering: 0 });
    await start();
    await openTool(page, hash === "#split" ? "#merge" : "#split");
    await page.waitForTimeout(1500);
    await openTool(page, hash);
    await expect(results.first()).toBeVisible();
    expect((await download(page, results.first())).pages[0]).toBe(widths.red);

    // Again, now without letting it finish.
    await setDelays(page, { reading: 0, rendering: 0 });
    await page
      .locator(hash)
      .getByRole("button", { name: /^Reset/ })
      .click();
    await show(page, first);
    await setDelays(page, { reading: 1000, rendering: 0 });
    await start();
    await page.getByRole("button", { name: "Clear files" }).first().click();
    await openTool(page, hash);
    await page.waitForTimeout(1500);
    await expect(results).toHaveCount(0);
    await expect(page.locator(hash).getByText(/locally\.\.\.$/)).toHaveCount(0);
    await setDelays(page, { reading: 0, rendering: 0 });
    await page.locator(`${hash}-file-input`).setInputFiles(pdf(second));
    await create(page, second);
  });
}

for (const reading of [300, 900]) {
  test(`Remove Metadata works on the chosen PDF, opened after ${reading} ms`, async ({
    page,
  }) => {
    const first = red("report.pdf", 3);
    const second = blue("report.pdf", 3);

    await openWith(page, metadataTool, [first, second]);
    await replaceWhileOpening(
      page,
      reading,
      async () => {
        await chooserButton(page, first).click();
        await page.getByRole("button", { name: "Use a different PDF" }).click();
      },
      () => chooserButton(page, second, 1).click(),
    );
    await metadataTool.create(page, second);
    await page
      .locator("#metadata")
      .getByRole("button", { name: "Reset tool" })
      .click();
    await metadataTool.create(page, second);
  });
}

for (const hasResult of [false, true]) {
  test(`Merge PDF creates nothing from the previous PDFs once another is added${
    hasResult ? ", also with a result" : ""
  }`, async ({ page }) => {
    const first = red("first.pdf", 2);
    const left = blue("left-out.pdf", 1);
    const added = blue("second.pdf", 3);
    const tool = page.locator("#merge");

    await openWith(page, mergeTool, [first, left]);
    await mergeTool.show(page, first, left);
    // Left out of the new PDF, but still one of the files of this tool.
    await tool.getByRole("button", { name: "Remove left-out.pdf" }).click();
    if (hasResult) {
      await tool.getByRole("button", { name: "Merge PDFs" }).click();
      expect((await download(page, tool.locator("a[download]"))).pages).toEqual(
        pagesOf(first),
      );
    }

    const downloads = watchDownloads(page);

    expect
      .soft(
        await pressBeforeTakenIn(
          page,
          mergeTool,
          {
            bytes: pdf(added).buffer.toString("base64"),
            name: added.name,
            type: "add",
          },
          "Using 3 PDFs",
        ),
      )
      .toEqual(nothing);
    await expectNothingCreated(page, mergeTool, downloads);
    await tool.getByRole("button", { name: "Merge PDFs" }).click();
    expect((await download(page, tool.locator("a[download]"))).pages).toEqual(
      pagesOf(first, added),
    );
    // What was left out can come back.
    await tool.getByRole("button", { name: "Restore left-out.pdf" }).click();
    await expect(tool.locator("a[download]")).toHaveCount(0);
    await tool.getByRole("button", { name: "Merge PDFs" }).click();
    expect((await download(page, tool.locator("a[download]"))).pages).toEqual(
      pagesOf(first, left, added),
    );
  });
}

for (const isAccepted of [true, false]) {
  test(`Merge PDF does not offer its PDF while another is opened that ${
    isAccepted ? "is added" : "cannot be read"
  }`, async ({ page }) => {
    const first = red("first.pdf", 2);
    const added = blue("second.pdf", 3);
    const tool = page.locator("#merge");
    const input = page.locator("#workspace-file-input");
    const links = tool.locator("a[href^='blob:']");
    const merge = tool.getByRole("button", { name: "Merge PDFs" });

    await openWith(page, mergeTool, [first]);
    await mergeTool.show(page, first);
    await merge.click();
    await expect(links).toHaveCount(2);

    await setDelays(page, { reading: 1500, rendering: 0 });
    await input.setInputFiles(
      isAccepted
        ? pdf(added)
        : { ...pdf(added), buffer: Buffer.from("%PDF-1.7 not a PDF") },
    );
    await expect(links).toHaveCount(0);
    await expect(merge).toBeDisabled();
    await expect(page.getByText("Opening your files")).toBeVisible();

    if (isAccepted) {
      await expect(merge).toBeEnabled({ timeout: 10_000 });
      await expect(links).toHaveCount(0);
      await setDelays(page, { reading: 0, rendering: 0 });
      await merge.click();
      expect((await download(page, links.first())).pages).toEqual(
        pagesOf(first, added),
      );
    } else {
      // Nothing was added, so what was created is still right.
      await expect(page.getByText("second.pdf could not be read")).toBeVisible({
        timeout: 10_000,
      });
      await expect(links).toHaveCount(2);
      await expect(links.first()).not.toBeFocused();
      await expect(links.last()).not.toBeFocused();
      expect((await download(page, tool.locator("a[download]"))).pages).toEqual(
        pagesOf(first),
      );
    }
  });
}

/** Not a PDF that can be read, whatever its name says. */
const broken = (name: string) => ({
  buffer: Buffer.from("%PDF-1.7 not a PDF"),
  mimeType: "application/pdf",
  name,
});

/** Merges a first PDF with Merge PDF alone, and makes it slow to open more. */
async function mergeInTool(page: Page, first: Source) {
  const tool = page.locator("#merge");

  await allowDelays(page);
  await page.goto("/#merge");
  await page.locator("#merge-file-input").setInputFiles(pdf(first));
  await mergeTool.create(page, first);
  await setDelays(page, { reading: 1500, rendering: 0 });

  return {
    add: (...files: ReturnType<typeof pdf>[]) =>
      page.locator("#merge-file-input").setInputFiles(files),
    /** To open what was created, and to download it. */
    links: tool.locator("a[href^='blob:']"),
    merge: tool.getByRole("button", { name: "Merge PDFs" }),
    reading: tool.getByText("Reading PDFs locally"),
    tool,
  };
}

const additions = [
  { isMixed: false, label: "is added" },
  { isMixed: true, label: "is added, next to one that cannot be read" },
];

for (const { isMixed, label } of additions) {
  test(`Merge PDF alone replaces its PDF once another ${label}`, async ({
    page,
  }) => {
    const first = red("first.pdf", 2);
    const added = blue("second.pdf", 3);
    const { add, links, merge, reading, tool } = await mergeInTool(page, first);

    await add(pdf(added), ...(isMixed ? [broken("broken.pdf")] : []));
    await expect(reading).toBeVisible();
    await expect(links).toHaveCount(0);
    await expect(merge).toBeDisabled();

    await expect(merge).toBeEnabled({ timeout: 10_000 });
    await expect(reading).toBeHidden();
    await expect(links).toHaveCount(0);
    await expect(tool.getByText("broken.pdf: ")).toHaveCount(isMixed ? 1 : 0);
    await setDelays(page, { reading: 0, rendering: 0 });
    await mergeTool.create(page, first, added);
  });
}

test("Merge PDF alone keeps its PDF if no other one is added", async ({
  page,
}) => {
  const first = red("first.pdf", 2);
  const { add, links, merge, reading, tool } = await mergeInTool(page, first);
  const url = await links.first().getAttribute("href");
  const expectSameResult = async () => {
    await expect(links).toHaveCount(2, { timeout: 10_000 });
    await expect(reading).toBeHidden();
    await expect(links.first()).toHaveAttribute("href", url!);
    expect((await download(page, tool.locator("a[download]"))).pages).toEqual(
      pagesOf(first),
    );
  };

  await add(broken("one.pdf"), broken("two.pdf"));
  await expect(reading).toBeVisible();
  await expect(links).toHaveCount(0);
  await expect(merge).toBeDisabled();
  await expect(tool.getByText("one.pdf: ")).toBeVisible({ timeout: 10_000 });
  await expect(tool.getByText("two.pdf: ")).toBeVisible();
  await expectSameResult();

  // There is nothing to open.
  await add({ ...broken("notes.txt"), mimeType: "text/plain" });
  await expect(
    tool.getByText("Only PDF files are currently supported."),
  ).toBeVisible();
  await expectSameResult();
});

test("Merge PDF alone finishes a PDF if no other one is added", async ({
  page,
}) => {
  const first = red("first.pdf", 2);
  const second = blue("second.pdf", 1);
  const { add, links, merge, reading, tool } = await mergeInTool(page, first);

  await add(pdf(second));
  await expect(merge).toBeEnabled({ timeout: 10_000 });

  // Merging takes only an instant, so both have to happen in the page.
  const label = await page.evaluate(async () => {
    const button = document.querySelector<HTMLButtonElement>(
      "#merge .organize-bar__primary",
    )!;
    const input =
      document.querySelector<HTMLInputElement>("#merge-file-input")!;
    const files = new DataTransfer();

    files.items.add(
      new File(["%PDF-1.7 not a PDF"], "broken.pdf", {
        type: "application/pdf",
      }),
    );
    button.click();
    await Promise.resolve();
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));

    return button.textContent;
  });

  expect(label).toBe("Merging...");
  await expect(reading).toBeVisible();
  await expect(tool.getByText("broken.pdf: ")).toBeVisible({ timeout: 10_000 });
  await expect(links).toHaveCount(2, { timeout: 10_000 });
  expect((await download(page, tool.locator("a[download]"))).pages).toEqual(
    pagesOf(first, second),
  );
});

test("Merge PDF alone does not bring back a PDF of another order", async ({
  page,
}) => {
  const first = red("first.pdf", 2);
  const { add, links, merge, reading, tool } = await mergeInTool(page, first);

  await add(broken("broken.pdf"));
  await expect(reading).toBeVisible();
  await tool.getByRole("button", { name: "Remove first.pdf" }).click();
  await tool.getByRole("button", { name: "Restore first.pdf" }).click();
  await expect(tool.getByText("broken.pdf: ")).toBeVisible({ timeout: 10_000 });
  await expect(merge).toBeEnabled();
  await expect(links).toHaveCount(0);
});

test("Merge PDF alone starts over when it is reset while it opens a PDF", async ({
  page,
}) => {
  const first = red("first.pdf", 2);
  const { add, links, merge, reading, tool } = await mergeInTool(page, first);

  await add(broken("broken.pdf"));
  await expect(reading).toBeVisible();
  await tool.getByRole("button", { name: "Reset tool" }).click();
  await expect(reading).toBeVisible();
  await expect(merge).toBeEnabled({ timeout: 10_000 });
  await expect(links).toHaveCount(0);
  await setDelays(page, { reading: 0, rendering: 0 });
  await mergeTool.create(page, first);

  await setDelays(page, { reading: 1500, rendering: 0 });
  await add(broken("broken.pdf"));
  await expect(reading).toBeVisible();
  await tool.getByRole("button", { name: "Clear files" }).click();
  // Long enough for the PDF to be opened.
  await page.waitForTimeout(2000);
  await openTool(page, mergeTool.hash);
  await expect(tool.getByText("No PDFs selected yet.")).toBeVisible();
  await expect(links).toHaveCount(0);
});

test("Merge PDF alone keeps its PDF if it is left while it opens another", async ({
  page,
}) => {
  const first = red("first.pdf", 2);
  const { add, links, merge, reading, tool } = await mergeInTool(page, first);

  await add(broken("broken.pdf"));
  await expect(reading).toBeVisible();
  // The files are now shared with other tools.
  await openTool(page, "#split");
  await openTool(page, mergeTool.hash);
  await expect(links).toHaveCount(0);
  await expect(merge).toBeDisabled();
  await expect(page.getByText("broken.pdf could not be read")).toBeVisible({
    timeout: 10_000,
  });
  await expect(links).toHaveCount(2);
  expect((await download(page, tool.locator("a[download]"))).pages).toEqual(
    pagesOf(first),
  );
});

test("Merge PDF never shows what it was creating once another PDF is added", async ({
  page,
}) => {
  const first = red("first.pdf", 2);
  const added = blue("second.pdf", 3);

  await openWith(page, mergeTool, [first]);
  await mergeTool.show(page, first);
  await page.waitForTimeout(300);

  const mostResults = await page.evaluate(
    async ({ bytes, name }) => {
      const section = document.querySelector("#merge")!;
      const input = document.querySelector<HTMLInputElement>(
        "#workspace-file-input",
      )!;
      const files = new DataTransfer();
      let most = 0;

      files.items.add(
        new File(
          [Uint8Array.from(atob(bytes), (byte) => byte.charCodeAt(0))],
          name,
          { type: "application/pdf" },
        ),
      );
      Object.assign((window as unknown as { delays: Delays }).delays, {
        rendering: 1000,
      });
      [...section.querySelectorAll("button")]
        .find((button) => button.textContent.trim() === "Merge PDFs")!
        .click();
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));

      for (const end = performance.now() + 5000; performance.now() < end; ) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (
          document.querySelector(".carried-files h1")!.textContent ===
          "Using 2 PDFs"
        ) {
          most = Math.max(most, section.querySelectorAll("a[download]").length);
        }
      }

      return most;
    },
    { bytes: pdf(added).buffer.toString("base64"), name: added.name },
  );

  expect(mostResults).toBe(0);
  await setDelays(page, { reading: 0, rendering: 0 });
  await mergeTool.create(page, first, added);
});
