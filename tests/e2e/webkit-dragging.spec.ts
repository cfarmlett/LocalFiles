import { expect, test, type Locator, type Page } from "playwright/test";

// Safari's engine. While it drags, it also selects text, which other browsers do not
// do here. A press on selected text then starts a drag of its own.
test.use({ browserName: "webkit", viewport: { height: 1300, width: 1280 } });

/** A synthetic PDF whose pages show nothing. */
function pdf(name: string, pageCount: number) {
  const pages = Array.from({ length: pageCount }, (_, index) => index + 3);

  return {
    buffer: Buffer.from(
      `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Count ${pageCount} /Kids [${pages.map((page) => `${page} 0 R`).join(" ")}] >>
endobj
${pages
  .map(
    (page) => `${page} 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] >>
endobj
`,
  )
  .join("")}trailer
<< /Size ${pageCount + 3} /Root 1 0 R >>
%%EOF`,
      "latin1",
    ),
    mimeType: "application/pdf",
    name,
  };
}

async function openTool(
  page: Page,
  name: string,
  files: readonly ReturnType<typeof pdf>[],
) {
  await page.goto("/");
  await page.locator("#workspace-file-input").setInputFiles([...files]);
  await page.locator(".tool-option", { hasText: name }).click();
}

/** What moved slides to its place. It has to stand still to be measured. */
async function box(page: Page, locator: Locator) {
  await page.evaluate(() =>
    Promise.allSettled(
      document.getAnimations().map((animation) => animation.finished),
    ),
  );

  return (await locator.boundingBox())!;
}

type Point = Readonly<{ x: number; y: number }>;

/** Presses, moves in small steps as a hand does, and lets go. */
async function drag(page: Page, start: Point, getEnd: () => Promise<Point>) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 14, { steps: 3 });

  // Measured now, because beginning a drag can change what is shown.
  const end = await getEnd();

  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}

const names = (page: Page) => page.locator("#merge .merge-file strong");
const row = (page: Page, letter: string) =>
  page
    .locator("#merge .merge-file")
    .filter({ has: page.locator("strong", { hasText: `${letter}.pdf` }) });

const expectOrder = (page: Page, order: string) =>
  expect(names(page)).toHaveText([...order].map((letter) => `${letter}.pdf`));

/** Drags one PDF past another one, which changes the order that is given. */
async function dragPdf(
  page: Page,
  order: string,
  letter: string,
  target: string,
): Promise<string> {
  const isDown = order.indexOf(letter) < order.indexOf(target);
  const start = await box(page, row(page, letter).locator(".merge-document"));

  await drag(page, { x: start.x + 200, y: start.y + 30 }, async () => {
    const end = await box(page, row(page, target).locator(".merge-document"));

    return {
      x: end.x + 210,
      y: end.y + end.height / 2 + (isDown ? 12 : -12),
    };
  });

  const rest = order.replace(letter, "");
  const index = rest.indexOf(target) + (isDown ? 1 : 0);
  const changed = rest.slice(0, index) + letter + rest.slice(index);

  await expectOrder(page, changed);

  return changed;
}

test("PDFs can be dragged again and again in Merge PDF", async ({ page }) => {
  await openTool(
    page,
    "Merge PDF",
    [..."abcde"].map((letter) => pdf(`${letter}.pdf`, 1)),
  );
  await expectOrder(page, "abcde");

  let order = "abcde";

  for (const [letter, target] of ["ac", "da", "be", "cb", "ea", "ad", "ba"]) {
    order = await dragPdf(page, order, letter, target);
  }

  // Rows of removed PDFs are lower, and their text can be selected as well.
  const button = (name: string) =>
    page.locator("#merge").getByRole("button", { exact: true, name });

  await button("Remove b.pdf").click();
  await button("Remove d.pdf").click();

  for (const [letter, target] of ["ae", "ca", "ec", "ae", "ca"]) {
    order = await dragPdf(page, order, letter, target);
  }

  await button("Restore b.pdf").click();
  await button("Restore d.pdf").click();

  for (const [letter, target] of ["bd", "db", "ae", "ca"]) {
    order = await dragPdf(page, order, letter, target);
  }

  // The buttons work after all of this, and undo takes back one drag at a time.
  const last = order;

  await button(`Move ${order[0]}.pdf later`).click();
  await expectOrder(page, order[1] + order[0] + order.slice(2));
  await button("Undo").click();
  await expectOrder(page, last);
});

test("pages can be dragged again and again in Organize Pages", async ({
  page,
}) => {
  await openTool(page, "Organize Pages", [pdf("report.pdf", 6)]);

  const tiles = page.locator("[data-drag-page]");
  const readOrder = () =>
    tiles.evaluateAll((elements) =>
      elements.map((element) =>
        Number((element as HTMLElement).dataset.dragPage),
      ),
    );

  await expect(tiles).toHaveCount(6);
  await expect(page.locator("[data-drag-page]:not(:has(canvas))")).toHaveCount(
    0,
  );

  let order = await readOrder();

  for (const [from, to] of [
    [0, 3],
    [4, 1],
    [2, 5],
    [5, 0],
    [1, 4],
    [3, 0],
    [0, 5],
    [4, 2],
  ]) {
    const start = await box(page, tiles.nth(from));

    await drag(page, { x: start.x + 40, y: start.y + 40 }, async () => {
      const end = await box(page, tiles.nth(to));

      return {
        x: from < to ? end.x + end.width - 6 : end.x + 6,
        y: end.y + 60,
      };
    });

    const [moved] = order.splice(from, 1);

    order = [...order.slice(0, to), moved, ...order.slice(to)];
    await expect.poll(readOrder).toEqual(order);
  }
});
