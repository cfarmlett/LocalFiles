import { expect, test, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";

type HarnessWindow = typeof window & {
  finishOperation?: (index: number) => void;
  finishReading?: () => void;
};

type ToolCase = Readonly<{
  id: string;
  component: string;
  run: string;
  busy: string;
  /** What has to be done before the tool can run. */
  prepare?: string;
  /** A setting that can be changed while the tool is running. */
  change?: string;
}>;

const singlePdfTools: readonly ToolCase[] = [
  {
    id: "rotate",
    component: "RotatePagesPage",
    run: "Rotate Pages",
    busy: "Rotating...",
    change: "Rotate page 1 right",
  },
  {
    id: "delete",
    component: "DeletePagesPage",
    run: "Delete Pages",
    busy: "Deleting...",
    prepare: "Delete page 1",
    change: "Delete page 2",
  },
  {
    id: "reorder",
    component: "ReorderPagesPage",
    run: "Reorder Pages",
    busy: "Reordering...",
    change: "Move page 2 up",
  },
  {
    id: "metadata",
    component: "MetadataRemovalPage",
    run: "Remove Metadata",
    busy: "Removing...",
  },
  {
    id: "split",
    component: "SplitPdfPage",
    run: "Split PDF",
    busy: "Splitting...",
  },
];

const merge: ToolCase = {
  id: "merge",
  component: "MergePdfPage",
  run: "Merge PDFs",
  busy: "Merging...",
  change: "Move one.pdf down",
};

/**
 * Shows one tool on its own, with an adapter whose operations finish only when
 * the test says so. The bytes of each result are the number of its operation.
 */
async function mountTool(
  page: Page,
  { component }: ToolCase,
  { holdReading = false } = {},
): Promise<void> {
  await page.goto("/");
  await page.evaluate(
    async ({ component, holdReading }) => {
      const reactPath = "/node_modules/.vite/deps/react.js";
      const reactDomPath = "/node_modules/.vite/deps/react-dom_client.js";
      const toolPath = `/src/${component}.tsx`;
      const [react, reactDom, tool] = await Promise.all([
        import(reactPath),
        import(reactDomPath),
        import(toolPath),
      ]);
      const harness = window as HarnessWindow;
      const operations: ((bytes: Uint8Array) => void)[] = [];
      const operate = () =>
        new Promise<Uint8Array>((resolve) => operations.push(resolve));
      const reading = holdReading
        ? new Promise<void>((resolve) => {
            harness.finishReading = resolve;
          })
        : Promise.resolve();

      harness.finishOperation = (index) =>
        operations[index](new Uint8Array([index]));

      const root = document.createElement("div");

      document.body.replaceChildren(root);
      (reactDom.createRoot ?? reactDom.default.createRoot)(root).render(
        (react.createElement ?? react.default.createElement)(tool[component], {
          adapter: {
            name: "deferred-test-adapter",
            readMetadata: () => reading.then(() => ({ pageCount: 3 })),
            deletePages: operate,
            merge: operate,
            removeMetadata: operate,
            reorder: operate,
            rotate: operate,
            split: ({ ranges }: { ranges: readonly unknown[] }) =>
              operate().then((bytes) => ranges.map(() => bytes)),
          },
        }),
      );
    },
    { component, holdReading },
  );
}

async function pick(page: Page, { id }: ToolCase, name: string) {
  await page.locator(`#${id}-file-input`).setInputFiles({
    name,
    mimeType: name.endsWith(".pdf") ? "application/pdf" : "text/plain",
    buffer: Buffer.from("%PDF- synthetic"),
  });
}

async function prepare(page: Page, { prepare }: ToolCase) {
  if (prepare !== undefined) {
    await page.getByRole("button", { name: prepare, exact: true }).click();
  }
}

/** Finishes an operation and gives the page time to react to it. */
async function finishOperation(page: Page, index: number) {
  await page.evaluate(async (operationIndex) => {
    (window as HarnessWindow).finishOperation?.(operationIndex);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }, index);
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function results(page: Page) {
  return page.getByRole("region", { name: "Export result" });
}

function summary(page: Page) {
  return page.locator(".merge-summary");
}

/** What a tool says once it has opened one.pdf, and nothing else. */
function selectedSummary(tool: ToolCase): string {
  return tool === merge
    ? "1 PDF selected, 3 total pages."
    : "one.pdf, 3 pages.";
}

async function expectResultOf(page: Page, index: number) {
  await expect(results(page)).toBeVisible();

  const downloadPromise = page.waitForEvent("download");

  await results(page)
    .getByRole("link", { name: /^Download/ })
    .first()
    .click();
  expect([...(await readFile(await (await downloadPromise).path()))]).toEqual([
    index,
  ]);
}

for (const tool of [...singlePdfTools, merge]) {
  test(`${tool.run}: picking another PDF cancels the run in progress`, async ({
    page,
  }) => {
    await mountTool(page, tool);
    await pick(page, tool, "one.pdf");
    await prepare(page, tool);
    await button(page, tool.run).click();
    await expect(button(page, tool.busy)).toBeDisabled();

    await pick(page, tool, "two.pdf");
    await expect(button(page, tool.run)).toBeVisible();

    if (tool !== merge) {
      await prepare(page, tool);
    }

    await button(page, tool.run).click();
    await expect(button(page, tool.busy)).toBeDisabled();

    // The cancelled run neither shows its result nor ends the newer one.
    await finishOperation(page, 0);
    await expect(button(page, tool.busy)).toBeDisabled();
    await expect(results(page)).toHaveCount(0);

    await finishOperation(page, 1);
    await expect(button(page, tool.run)).toBeEnabled();
    await expectResultOf(page, 1);
  });

  test(`${tool.run}: a reset during a run keeps the PDF, not the result`, async ({
    page,
  }) => {
    await mountTool(page, tool);
    await pick(page, tool, "one.pdf");
    await prepare(page, tool);
    await button(page, tool.run).click();
    await expect(button(page, tool.busy)).toBeDisabled();

    await button(page, "Reset tool").click();
    await expect(button(page, tool.busy)).toHaveCount(0);
    await finishOperation(page, 0);
    await expect(results(page)).toHaveCount(0);
    await expect(summary(page)).toHaveText(selectedSummary(tool));

    await prepare(page, tool);
    await button(page, tool.run).click();
    await finishOperation(page, 1);
    await expectResultOf(page, 1);
  });

  test(`${tool.run}: a reset while a PDF is opening still opens it once`, async ({
    page,
  }) => {
    await mountTool(page, tool, { holdReading: true });
    await pick(page, tool, "one.pdf");

    for (let resets = 0; resets < 2; resets += 1) {
      await button(page, "Reset tool").click();
      await expect(page.getByText(/^Reading/)).toBeVisible();
    }

    await page.evaluate(() => (window as HarnessWindow).finishReading?.());
    await expect(page.getByText(/^Reading/)).toHaveCount(0);
    await expect(summary(page)).toHaveText(selectedSummary(tool));
  });

  if (tool.change !== undefined) {
    const change = tool.change;

    test(`${tool.run}: a change during a run discards its result`, async ({
      page,
    }) => {
      await mountTool(page, tool);
      await pick(page, tool, "one.pdf");

      if (tool === merge) {
        await pick(page, tool, "two.pdf");
        await expect(page.locator(".file-list__item")).toHaveCount(2);
      }

      await prepare(page, tool);
      await button(page, tool.run).click();
      await expect(button(page, tool.busy)).toBeDisabled();

      await button(page, change).click();
      await expect(button(page, tool.run)).toBeEnabled();
      await finishOperation(page, 0);
      await expect(results(page)).toHaveCount(0);

      await button(page, tool.run).click();
      await finishOperation(page, 1);
      await expectResultOf(page, 1);
    });
  }
}

for (const tool of singlePdfTools) {
  test(`${tool.run}: an unsupported file does not leave the tool busy`, async ({
    page,
  }) => {
    await mountTool(page, tool, { holdReading: true });
    await pick(page, tool, "one.pdf");
    await expect(page.getByText(/^Reading/)).toBeVisible();
    await pick(page, tool, "notes.txt");
    await expect(page.getByRole("alert")).toContainText("notes.txt");
    await expect(page.getByText(/^Reading/)).toHaveCount(0);

    await page.evaluate(() => (window as HarnessWindow).finishReading?.());
    await expect(page.getByText("No PDF selected yet.")).toBeVisible();
    await pick(page, tool, "two.pdf");
    await prepare(page, tool);
    await button(page, tool.run).click();
    await expect(button(page, tool.busy)).toBeDisabled();

    await pick(page, tool, "notes.txt");
    await expect(button(page, tool.run)).toBeDisabled();
    await finishOperation(page, 0);
    await expect(results(page)).toHaveCount(0);
  });
}

test("Merge PDFs: files added while others are opening are all kept", async ({
  page,
}) => {
  await mountTool(page, merge, { holdReading: true });

  for (const name of ["z.pdf", "a.pdf", "notes.txt"]) {
    await pick(page, merge, name);
  }

  await expect(page.getByRole("alert")).toHaveText(
    "Only PDF files are currently supported.",
  );
  await expect(button(page, merge.run)).toBeDisabled();
  await page.evaluate(() => (window as HarnessWindow).finishReading?.());
  await expect(page.locator(".file-list__item strong")).toHaveText([
    "z.pdf",
    "a.pdf",
  ]);
  await expect(button(page, merge.run)).toBeEnabled();
});
