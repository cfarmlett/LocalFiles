import { expect, test, type Locator, type Page } from "playwright/test";
import { readFile } from "node:fs/promises";

function pdf(name: string, pageCount: number) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageCount} /Kids [${Array.from(
      { length: pageCount },
      (_, index) => `${index + 3} 0 R`,
    ).join(" ")}] >>`,
    ...Array.from(
      { length: pageCount },
      () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] >>",
    ),
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;

    body += `${index + 1} 0 obj\n${object}\nendobj\n`;

    return offset;
  });
  const xref = body.length;

  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  body += `startxref\n${xref}\n%%EOF`;

  return {
    buffer: Buffer.from(body, "latin1"),
    mimeType: "application/pdf",
    name,
  };
}

/** How each tool gets to one PDF, and what then makes it out of date. */
const tools = [
  {
    change: (tool: Locator) =>
      tool.getByRole("button", { name: "Undo", exact: true }).click(),
    create: async (tool: Locator) => {
      await tool.locator(".page-tile__page").first().focus();
      await tool.page().keyboard.press("Delete");
      await tool.getByRole("button", { name: /^Create PDF/ }).click();
    },
    filename: "report-organized.pdf",
    files: [pdf("report.pdf", 3)],
    id: "organize",
  },
  {
    change: (tool: Locator) =>
      tool.getByRole("button", { name: "Undo", exact: true }).click(),
    create: async (tool: Locator) => {
      await tool.getByRole("radio", { name: "Custom Ranges" }).check();
      await tool.getByLabel("Page ranges").fill("2-3");
      await tool.getByRole("button", { name: "Split PDF" }).click();
    },
    filename: "part-1-pages-2-3.pdf",
    files: [pdf("report.pdf", 3)],
    id: "split",
  },
  {
    change: (tool: Locator) =>
      tool.getByRole("button", { name: "Reset tool" }).click(),
    create: (tool: Locator) =>
      tool.getByRole("button", { name: "Merge PDFs" }).click(),
    filename: undefined,
    files: [pdf("a.pdf", 1), pdf("b.pdf", 2)],
    id: "merge",
  },
  {
    change: (tool: Locator) =>
      tool.getByRole("button", { name: "Reset tool" }).click(),
    create: (tool: Locator) =>
      tool.getByRole("button", { name: "Remove Metadata" }).click(),
    filename: undefined,
    files: [pdf("report.pdf", 3)],
    id: "metadata",
  },
] as const;

type RecordedWindow = typeof globalThis & {
  pdfUrls: Map<string, { isRevoked: boolean; size: number; type: string }>;
};

/** Notes what is behind each address, and whether it still works. */
async function recordUrls(page: Page) {
  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    const pdfUrls: RecordedWindow["pdfUrls"] = new Map();

    (window as unknown as RecordedWindow).pdfUrls = pdfUrls;
    URL.createObjectURL = (content: Blob) => {
      const url = create(content);

      pdfUrls.set(url, {
        isRevoked: false,
        size: content.size,
        type: content.type,
      });

      return url;
    };
    URL.revokeObjectURL = (url) => {
      const entry = pdfUrls.get(url);

      if (entry !== undefined) {
        entry.isRevoked = true;
      }

      revoke(url);
    };
  });
}

function readUrl(page: Page, url: string) {
  return page.evaluate(
    (address) => (window as unknown as RecordedWindow).pdfUrls.get(address),
    url,
  );
}

for (const { change, create, filename, files, id } of tools) {
  test(`${id}: a PDF is opened and downloaded in the usual way`, async ({
    page,
  }) => {
    await recordUrls(page);
    await page.goto(`/#${id}`);
    await page.locator(`#${id}-file-input`).setInputFiles([...files]);

    const tool = page.locator(`#${id}`);

    if (id === "organize" || id === "split") {
      await expect(tool.locator("canvas").first()).toBeVisible();
    }
    await create(tool);

    const open = tool.getByRole("link", { name: "Open PDF" });
    const download = tool.getByRole("link", { name: "Download PDF" });

    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ height: 800, width });
      await download.scrollIntoViewIfNeeded();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBe(0);

      const [left, right] = [
        (await open.boundingBox())!,
        (await download.boundingBox())!,
      ];

      // A link, and the button to its right.
      expect(left.x + left.width).toBeLessThanOrEqual(right.x);
      expect(
        Math.abs(left.y + left.height / 2 - right.y - right.height / 2),
      ).toBeLessThan(2);
      expect(Math.min(left.height, right.height)).toBeGreaterThanOrEqual(44);
    }

    const readLook = (target: Locator) =>
      target.evaluate((element) => {
        const { backgroundColor, textDecorationLine } =
          getComputedStyle(element);

        return { backgroundColor, textDecorationLine };
      });

    await page.mouse.move(0, 0);
    expect(await readLook(open)).toEqual({
      backgroundColor: "rgba(0, 0, 0, 0)",
      textDecorationLine: "underline",
    });
    expect(await readLook(download)).toEqual({
      backgroundColor: "rgb(37, 49, 61)",
      textDecorationLine: "none",
    });

    // Both are the same PDF. It opens in a tab of its own.
    await expect(open).toHaveAttribute("target", "_blank");
    await expect(open).toHaveAttribute("rel", "noreferrer");

    const url = (await open.getAttribute("href"))!;

    expect(url).toMatch(/^blob:/);
    await expect(download).toHaveAttribute("href", url);

    const downloadPromise = page.waitForEvent("download");

    await download.click();

    const saved = await downloadPromise;
    const bytes = await readFile(await saved.path());

    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(await readUrl(page, url)).toEqual({
      isRevoked: false,
      size: bytes.length,
      type: "application/pdf",
    });
    expect(saved.suggestedFilename()).toMatch(/\.pdf$/);

    if (filename !== undefined) {
      expect(saved.suggestedFilename()).toBe(filename);
    }

    await change(tool);
    await expect(download).toHaveCount(0);
    await expect(open).toHaveCount(0);
    expect(await readUrl(page, url)).toMatchObject({ isRevoked: true });
  });
}

test("one of several files competes less than the ZIP", async ({ page }) => {
  await recordUrls(page);
  await page.goto("/#split");
  await page.locator("#split-file-input").setInputFiles(pdf("report.pdf", 3));
  await page.getByRole("radio", { name: "Split every 1 page" }).check();
  await page.getByRole("button", { name: "Split PDF", exact: true }).click();

  const tool = page.locator("#split");
  const getColor = (target: Locator) =>
    target.evaluate((element) => getComputedStyle(element).backgroundColor);
  const file = tool.locator(".export-result-list__item").nth(1);

  await expect(file.getByRole("link")).toHaveText(["Open PDF", "Download PDF"]);
  expect(
    await file
      .getByRole("link")
      .evaluateAll((links) =>
        links.map((link) => link.getAttribute("aria-label")),
      ),
  ).toEqual(["Open PDF: page-2.pdf", "Download PDF: page-2.pdf"]);
  expect(
    await getColor(tool.getByRole("button", { name: "Download ZIP" })),
  ).toBe("rgb(37, 49, 61)");
  expect(await getColor(file.getByRole("link").nth(1))).toBe(
    "rgb(255, 255, 255)",
  );

  const urls = await tool
    .locator("a[download]")
    .evaluateAll((links) =>
      links.map((link) => (link as HTMLAnchorElement).href),
    );

  expect(new Set(urls).size).toBe(3);
  await tool.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(file).toHaveCount(0);
  for (const url of urls) {
    expect(await readUrl(page, url)).toMatchObject({ isRevoked: true });
  }
});
