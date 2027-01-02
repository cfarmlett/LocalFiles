import { readFile } from "node:fs/promises";

import {
  expect as baseExpect,
  test as base,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "playwright/test";

import {
  inseparablePdf,
  marker,
  richPdf,
  textPdf,
  type TestFile,
} from "./pdfs";
import {
  startServer,
  type ProductionServer,
  type ServerOptions,
} from "./server";

export const expect = baseExpect.configure({ timeout: 15_000 });

export type Visit = Readonly<{
  /** Every address that the page has had, also if only for a moment. */
  addresses: readonly string[];
  context: BrowserContext;
  page: Page;
  server: ProductionServer;
}>;

/** What the page notes about itself. None of it is visible from outside. */
type NotingWindow = typeof globalThis & { __noted: string[] };

/** Opens a browser for which the test server is the whole network. */
async function visitBuild(
  browser: Browser,
  options?: ServerOptions,
): Promise<Visit> {
  const server = await startServer(options);
  const context = await browser.newContext({
    proxy: { server: server.origin },
  });

  await context.addInitScript(() => {
    const noted: string[] = [];

    (window as unknown as NotingWindow).__noted = noted;
    document.addEventListener("securitypolicyviolation", (event) => {
      // Firefox asks for an icon by itself. LocalFiles has none.
      if (!event.blockedURI.endsWith("/favicon.ico")) {
        noted.push(
          `policy violation: ${event.effectiveDirective} ${event.blockedURI}`,
        );
      }
    });

    // Neither a proxy nor the policy sees what this sends.
    for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
      if (name in window) {
        Object.defineProperty(window, name, {
          value: function () {
            noted.push("peer connection");
          },
        });
      }
    }
  });

  const page = await context.newPage();
  const addresses: string[] = [];

  // Also if a script changes the address, without loading anything.
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) {
      addresses.push(frame.url());
    }
  });

  return { addresses, context, page, server };
}

export const readNotes = (page: Page) =>
  page.evaluate(() => [...(window as unknown as NotingWindow).__noted]);

export const test = base.extend<{
  /** Opens the production build, or a changed one, in a new browser context. */
  visit: (options?: ServerOptions) => Promise<Visit>;
}>({
  visit: async ({ browser }, use) => {
    const visits: Visit[] = [];

    await use(async (options) => {
      const visit = await visitBuild(browser, options);

      visits.push(visit);

      return visit;
    });

    for (const { context, server } of visits) {
      await context.close();
      await server.close();
    }
  },
});

/** Chooses files on the start page, and then the tool. Nothing is loaded again. */
export async function openTool(
  page: Page,
  label: string,
  ...files: readonly TestFile[]
): Promise<Locator> {
  const clear = page.getByRole("button", { name: "Clear files" });

  await page.evaluate(() => (window.location.hash = "#"));

  if ((await clear.count()) > 0) {
    await clear.first().click();
    await page.evaluate(() => (window.location.hash = "#"));
  }

  await page.locator("#workspace-file-input").setInputFiles([...files]);
  await page.locator(".tool-option", { hasText: label }).click();

  return page.locator(
    `#${new URL(page.url()).hash.slice(1) || "no-tool-was-opened"}`,
  );
}

export async function download(
  page: Page,
  control: Locator,
): Promise<Readonly<{ content: string; name: string }>> {
  const started = page.waitForEvent("download");

  await control.click();

  const file = await started;

  return {
    content: await readFile(await file.path(), "latin1"),
    name: file.suggestedFilename(),
  };
}

async function confirmRisk(page: Page, tool: Locator, confirmation: string) {
  await tool.getByRole("button", { name: "Review risk" }).click();

  const dialog = page.getByRole("dialog");

  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: confirmation }).click();
}

async function magnify(page: Page, tool: Locator, name: string | RegExp) {
  await tool.getByRole("button", { name }).first().click();
  await expect(page.getByRole("dialog").locator("canvas")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

const downloadLink = (tool: Locator) =>
  tool.getByRole("link", { name: /^Download PDF/ }).first();

export type Workflow = Readonly<{
  label: string;
  /** The parts of the build that it loads, after the start page. */
  engine: readonly string[];
  /** Does all that the tool can do with marked documents, and checks the results. */
  run: (page: Page) => Promise<void>;
  name: string;
}>;

const previewEngine = ["pdfEngine.js", "pdfJs.js"];

export const workflows: readonly Workflow[] = [
  {
    engine: previewEngine,
    label: "Organize Pages",
    name: "Organize Pages",
    async run(page) {
      const tool = await openTool(page, "Organize Pages", richPdf);

      await expect(tool.locator("canvas")).toHaveCount(3);
      await magnify(page, tool, "Magnify page 1");
      await deletePage(tool, 2);
      await tool.getByRole("button", { name: /^Create PDF/ }).click();

      const { content, name } = await download(page, downloadLink(tool));

      expect(name).toContain(marker);
      expect(content).toContain(`${marker} page three`);
      expect(content).not.toContain(`${marker} page two`);
    },
  },
  {
    engine: previewEngine,
    label: "Organize Pages",
    name: "Organize Pages, with a confirmed risk",
    async run(page) {
      const tool = await openTool(page, "Organize Pages", inseparablePdf);

      await deletePage(tool, 2);
      await tool.getByRole("button", { name: /^Create PDF/ }).click();
      await expect(tool.getByRole("alert")).toContainText(
        "No output file was created.",
      );
      await expect(downloadLink(tool)).toHaveCount(0);
      await confirmRisk(page, tool, "Create PDF anyway");

      const { content } = await download(page, downloadLink(tool));

      expect(content).toContain(`${marker} pattern`);
      await expect(tool.getByText(/may be recoverable/).first()).toBeVisible();
    },
  },
  {
    engine: previewEngine,
    label: "Split PDF",
    name: "Split PDF",
    async run(page) {
      const tool = await openTool(page, "Split PDF", richPdf);

      await expect(tool.locator("canvas")).toHaveCount(3);
      await magnify(page, tool, "Magnify page 1");
      await tool.getByRole("radio", { name: "Split every 1 page" }).check();
      await tool
        .getByRole("button", { exact: true, name: "Split PDF" })
        .click();

      const { content } = await download(page, downloadLink(tool));

      expect(content).toContain(`${marker} page one`);
      expect(content).not.toContain(`${marker} page two`);

      const zip = await download(
        page,
        tool.getByRole("button", { name: "Download ZIP" }),
      );

      expect(zip.content.split("PK\x03\x04")).toHaveLength(4);
      expect(zip.content).toContain(`${marker} page three`);
    },
  },
  {
    engine: previewEngine,
    label: "Split PDF",
    name: "Split PDF, with a confirmed risk",
    async run(page) {
      const tool = await openTool(page, "Split PDF", inseparablePdf);

      await tool.getByRole("radio", { name: "Split every 1 page" }).check();
      await tool
        .getByRole("button", { exact: true, name: "Split PDF" })
        .click();
      await expect(tool.getByRole("alert")).toContainText(
        "No output files were created.",
      );
      await expect(downloadLink(tool)).toHaveCount(0);
      await confirmRisk(page, tool, "Create split files anyway");
      await expect(tool.getByText(/may be recoverable/).first()).toBeVisible();

      const zip = await download(
        page,
        tool.getByRole("button", { name: "Download ZIP" }),
      );

      expect(zip.content).toContain(`${marker} pattern`);
    },
  },
  {
    engine: previewEngine,
    label: "Merge PDF",
    name: "Merge PDF",
    async run(page) {
      const tool = await openTool(
        page,
        "Merge PDF",
        richPdf,
        textPdf(`${marker}-annex.pdf`, `${marker} annex`),
      );

      await expect(tool.locator("canvas")).toHaveCount(2);
      await tool
        .getByRole("button", { name: `Show pages of ${richPdf.name}` })
        .click();
      await expect(tool.locator("canvas")).toHaveCount(5);
      await tool.getByRole("button", { name: "Merge PDFs" }).click();

      const { content } = await download(page, downloadLink(tool));

      expect(content).toContain(`${marker} page two`);
      expect(content).toContain(`${marker} annex`);
    },
  },
  {
    engine: [],
    label: "Remove Metadata",
    name: "Remove Metadata",
    async run(page) {
      const tool = await openTool(page, "Remove Metadata", richPdf);

      await expect(tool).toContainText(`${marker} title`);
      await tool.getByRole("button", { name: "Remove Metadata" }).click();

      const { content } = await download(page, downloadLink(tool));

      expect(content).toContain(`${marker} page one`);
      expect(content).not.toContain(`${marker} title`);
    },
  },
  {
    engine: ["inspectEngine.js", ...previewEngine],
    label: "Inspect PDF",
    name: "Inspect PDF",
    async run(page) {
      const tool = await openTool(page, "Inspect PDF", richPdf);

      await expect(tool.getByText("3 pages. Text: 3.")).toBeVisible();
      await expect(tool.locator("canvas")).toHaveCount(3);

      // Not with the mouse: a list that has just been opened still moves what is below it.
      for (const summary of await tool.locator("details > summary").all()) {
        await summary.press("Enter");
      }

      for (const text of [
        `${marker}.txt`,
        "window.hasRun = true;",
        `https://${marker}.example/link`,
        `https://${marker}.example/form`,
        `${marker} comment`,
        `${marker} layer`,
        `${marker} title`,
      ]) {
        await expect(tool).toContainText(text);
      }

      // An address in a PDF is only shown, and a script is never run.
      await expect(tool.locator("a")).toHaveCount(0);
      expect(await page.evaluate(() => "hasRun" in window)).toBe(false);

      await tool.getByLabel("Find in the text").fill(`${marker} page two`);
      await expect(tool.getByText("On 1 page")).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(tool.locator("pre")).toHaveText(`${marker} page two`);
      await magnify(page, tool, "Magnify page 2");
    },
  },
];

async function deletePage(tool: Locator, pageNumber: number) {
  await tool
    .locator("[data-drag-page]")
    .nth(pageNumber - 1)
    .hover();
  await tool
    .getByRole("button", { exact: true, name: `Delete page ${pageNumber}` })
    .click();
}

/** Loads all that a tool needs, with a PDF in which nothing is private. */
export async function warmUp(page: Page, { engine, label }: Workflow) {
  const pdfs = ["a.pdf", "b.pdf"].map((name) => textPdf(name, "One", "Two"));
  const tool = await openTool(
    page,
    label,
    ...(label === "Merge PDF" ? pdfs : pdfs.slice(1)),
  );

  if (engine.length > 0) {
    await expect(tool.locator("canvas").first()).toBeVisible();
  }
}
