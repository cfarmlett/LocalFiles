import { expect, test, type Page } from "playwright/test";

import { appOrigin, appOriginPattern } from "./origin";

/** PDF source text by object number. A stream is its dictionary and content. */
type PdfObjects = Record<number, string | readonly [string, string]>;

function createPdf(objects: PdfObjects, trailer = ""): Buffer {
  const body = Object.entries(objects).map(([number, object]) => {
    const text =
      typeof object === "string"
        ? object
        : `<< ${object[0]} /Length ${object[1].length} >>\nstream\n${object[1]}\nendstream`;

    return `${number} 0 obj\n${text}\nendobj\n`;
  });

  return Buffer.from(
    `%PDF-1.7\n${body.join("")}trailer\n<< /Root 1 0 R ${trailer} >>\n%%EOF\n`,
    "latin1",
  );
}

/** Pages with one line of text each, as objects 11, 13, and so on. */
function pages(
  lines: readonly string[],
  objects: PdfObjects = {},
  catalog = "",
): PdfObjects {
  const refs = lines.map((_, index) => 11 + index * 2);

  return {
    1: `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    2: `<< /Type /Pages /Count ${lines.length} /Kids [${refs.map((ref) => `${ref} 0 R`).join(" ")}]
      /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> >>`,
    3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...Object.fromEntries(
      lines.flatMap((line, index) => [
        [
          refs[index],
          `<< /Type /Page /Parent 2 0 R /Contents ${refs[index] + 1} 0 R >>`,
        ],
        [refs[index] + 1, ["", `BT /F1 14 Tf 30 350 Td (${line}) Tj ET`]],
      ]),
    ),
    ...objects,
  };
}

const pdf = (name: string, objects: PdfObjects, trailer?: string) => ({
  buffer: createPdf(objects, trailer),
  mimeType: "application/pdf",
  name,
});

type TestFile = ReturnType<typeof pdf>;

const tool = (page: Page) => page.locator("#inspect");
const fact = (page: Page, title: string) =>
  tool(page).locator(`[data-fact="${title}"]`);
const pageButton = (page: Page, pageNumber: number) =>
  tool(page).getByRole("button", {
    name: new RegExp(`^Page ${pageNumber}, `),
  });
const panel = (page: Page) => tool(page).locator(".page-text__panel");

async function open(page: Page, ...files: TestFile[]): Promise<void> {
  await page.goto("/");
  await page.locator("#workspace-file-input").setInputFiles(files);
  await page.locator(".tool-option", { hasText: "Inspect PDF" }).click();
}

const script = (code: string) => `<< /S /JavaScript /JS (${code}) >>`;
const everything = pages(
  ["First page", "Second page", "Third page"],
  {
    11: `<< /Type /Page /Parent 2 0 R /Contents 12 0 R /Annots [
      << /Type /Annot /Subtype /Link /Rect [0 0 9 9] /A << /S /URI /URI (https://example.com/confidential) >> >>
      << /Type /Annot /Subtype /Widget /FT /Sig /T (s) /Rect [0 0 9 9] /V 80 0 R >>] >>`,
    80: "<< /Type /Sig /Name (Ada) /SubFilter /adbe.pkcs7.detached /ByteRange [0 1 2 3] /Contents <00> >>",
    90: ["/Type /EmbeddedFile", "hello"],
    91: "<< /Type /OCG /Name (Prices) >>",
  },
  `/OpenAction ${script("window.hasRun = true; app.alert\\(1\\)")}
   /AF [<< /Type /Filespec /F (confidential.txt) /EF << /F 90 0 R >> >>]
   /OCProperties << /OCGs [91 0 R] /D << /OFF [91 0 R] >> >>`,
);

test("shows what a PDF contains, without running or changing it", async ({
  page,
}) => {
  const requests: string[] = [];
  const dialogs: string[] = [];
  const file = pdf("confidential.pdf", everything);

  page.on("request", (request) =>
    requests.push(`${request.method()} ${request.url()}`),
  );
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await open(page, file);

  await expect(fact(page, "Attached files")).toContainText("confidential.txt");
  await expect(fact(page, "Scripts")).toContainText(
    "Runs when the PDF is opened",
  );
  await expect(fact(page, "Scripts")).toContainText(
    "LocalFiles does not run them",
  );
  await expect(fact(page, "Links to web addresses")).toContainText("1 link");
  await expect(fact(page, "Layers")).toContainText("1 hidden at first");
  await expect(fact(page, "Digital signatures")).toContainText("Not verified");
  await expect(fact(page, "Other actions")).toContainText("None found");
  await expect(tool(page).getByText("3 pages. Text: 3.")).toBeVisible();
  // An address in a PDF is only shown. Nothing leads there.
  await expect(tool(page).locator("a")).toHaveCount(0);

  expect(dialogs).toEqual([]);
  expect(await page.evaluate(() => "hasRun" in window)).toBe(false);
  expect(
    await page
      .locator("#workspace-file-input")
      .evaluateAll((inputs) => inputs.length),
  ).toBe(0);
  expect(
    requests.filter(
      (request) =>
        !new RegExp(`^GET (data:|(blob:)?${appOriginPattern}/)`).test(
          request,
        ) || request.includes("confidential"),
    ),
  ).toEqual([]);
  expect(
    await page.evaluate(async () => ({
      caches: await caches.keys(),
      databases: await indexedDB.databases(),
      localStorage: localStorage.length,
      sessionStorage: sessionStorage.length,
      url: window.location.href,
    })),
  ).toEqual({
    caches: [],
    databases: [],
    localStorage: 0,
    sessionStorage: 0,
    url: `${appOrigin}/#inspect`,
  });
});

test("has what it needs to read Japanese, without requesting it", async ({
  page,
}) => {
  const requests: string[] = [];
  const takeRequests = () =>
    requests
      .splice(0)
      .filter((url) => url.startsWith(appOrigin))
      .sort();

  page.on("request", (request) => requests.push(request.url()));
  await open(page, pdf("english.pdf", pages(["Words"])));
  await expect(panel(page).locator("pre")).toHaveText("Words");
  await expect(tool(page).locator("canvas")).toHaveCount(1);

  const usual = takeRequests();

  // The codes of this font mean nothing without a character map.
  const font = `<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /90ms-RKSJ-H
    /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Test
      /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >>
      /FontDescriptor << /Type /FontDescriptor /FontName /Test /Flags 4 /FontBBox [0 0 1000 1000]
        /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >> >>] >>`;

  await open(
    page,
    pdf("japanese.pdf", {
      ...pages([""]),
      3: font,
      12: ["", "BT /F1 18 Tf 40 200 Td <93FA967B8CEA> Tj ET"],
    }),
  );
  await expect(panel(page)).toContainText("日本語");
  await expect(tool(page).locator("canvas")).toHaveCount(1);
  // A request for a single map would tell what language the PDF is in.
  expect(takeRequests()).toEqual(usual);
});

test("tells pages with text from empty, scanned, and damaged ones", async ({
  page,
}) => {
  await open(
    page,
    pdf("mixed.pdf", {
      ...pages(["Words", "", "", ""]),
      14: ["", ""],
      15: "<< /Type /Page /Parent 2 0 R /Contents 16 0 R /Resources << /XObject << /A 50 0 R >> >> >>",
      16: ["", "200 0 0 200 50 50 cm /A Do"],
      18: ["/Filter /FlateDecode", "damaged"],
      50: [
        "/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray",
        "x",
      ],
    }),
  );

  await expect(
    tool(page).getByText(
      "4 pages. Text: 1. Picture, no text: 1. No text: 1. Cannot be read: 1.",
    ),
  ).toBeVisible();
  await expect(panel(page).locator("pre")).toHaveText("Words");
  await pageButton(page, 3).click();
  await expect(panel(page)).toContainText("It may be a scan");
  await expect(panel(page).locator("pre")).toHaveCount(0);
  await pageButton(page, 4).click();
  await expect(panel(page)).toContainText("It may still contain text");
});

test("does not say that something is absent if a part cannot be read", async ({
  page,
}) => {
  await open(
    page,
    pdf(
      "broken.pdf",
      pages(["Words"], { 99: "<< /S /JavaScript /Broken [ ( >>" }),
    ),
  );

  await expect(tool(page).locator(".inspect-warning")).toContainText(
    "1 part of this PDF is damaged and could not be read.",
  );

  for (const title of ["Attached files", "Scripts", "Digital signatures"]) {
    await expect(fact(page, title)).toContainText("Uncertain");
  }

  await expect(tool(page).getByText("None found", { exact: true })).toHaveCount(
    2,
  );
});

test("finds words, and can be used with the keyboard", async ({ page }) => {
  await open(
    page,
    pdf("words.pdf", pages(["apples", "pears", "apples and plums"])),
  );
  await expect(tool(page).getByText("3 pages. Text: 3.")).toBeVisible();
  await tool(page).getByLabel("Find in the text").fill("Apples");
  await expect(tool(page).getByText("On 2 pages")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toContainText("apples and plums");
  await page.keyboard.press("Enter");
  await expect(panel(page).locator("pre")).toHaveText("apples");

  await pageButton(page, 1).focus();
  await page.keyboard.press("ArrowRight");
  await expect(pageButton(page, 2)).toBeFocused();
  await expect(panel(page).locator("pre")).toHaveText("pears");

  await tool(page).getByRole("button", { name: "Magnify page 2" }).click();
  await expect(
    page.getByRole("dialog").getByRole("img", { name: "Page 2, magnified" }),
  ).toBeVisible();
});

test("never shows one PDF under the name of another", async ({ page }) => {
  await open(
    page,
    pdf(
      "large.pdf",
      pages(Array.from({ length: 1500 }, (_, index) => `old ${index}`)),
    ),
    pdf("small.pdf", pages(["new words"])),
  );
  await page.locator(".file-choices button", { hasText: "large.pdf" }).click();
  await expect(tool(page).getByText(/^Reading page \d+ of 1500/)).toBeVisible();
  await page.getByRole("button", { name: "Use a different PDF" }).click();
  await page.locator(".file-choices button", { hasText: "small.pdf" }).click();
  await expect(tool(page).getByText("1 page. Text: 1.")).toBeVisible();
  await expect(panel(page).locator("pre")).toHaveText("new words");
  await expect(tool(page)).not.toContainText("old");
});

test("stops when it is left, and starts over on return", async ({ page }) => {
  const workers = () => page.workers().length;

  await open(
    page,
    pdf(
      "large.pdf",
      pages(Array.from({ length: 1500 }, (_, index) => `line ${index}`)),
    ),
  );
  await expect(tool(page).getByText(/^Reading page \d+ of 1500/)).toBeVisible();
  await page.getByRole("link", { name: "Other tools" }).click();
  await expect.poll(workers).toBe(0);

  await page.locator(".tool-option", { hasText: "Inspect PDF" }).click();
  await expect(tool(page).getByText("1500 pages. Text: 1500.")).toBeVisible({
    timeout: 30_000,
  });
  // Only what draws the pages is still there.
  await expect.poll(workers).toBeLessThanOrEqual(2);
  await page.getByRole("button", { name: "Clear files" }).click();
  await expect.poll(workers).toBe(0);
});

test("explains what it cannot open, with its own file picker", async ({
  page,
}) => {
  const picker = page.locator("#inspect-file-input");

  await page.goto("/#inspect");
  await picker.setInputFiles(
    pdf(
      "secret.pdf",
      pages(["Words"]),
      "/Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O (o) /U (u) >>",
    ),
  );
  await expect(tool(page).getByRole("alert")).toHaveText(
    "secret.pdf: Password-protected or encrypted PDFs are not supported yet.",
  );
  await picker.setInputFiles({
    buffer: Buffer.from("words"),
    mimeType: "text/plain",
    name: "notes.txt",
  });
  await expect(tool(page).getByRole("alert")).not.toContainText("secret.pdf");
  await picker.setInputFiles(pdf("fine.pdf", pages(["Words"])));
  await expect(tool(page).getByText("fine.pdf, 1 page.")).toBeVisible();
  await expect(tool(page).getByRole("alert")).toHaveCount(0);
  await expect(panel(page).locator("pre")).toHaveText("Words");
});

test("fits a phone", async ({ page }) => {
  await page.setViewportSize({ height: 740, width: 360 });
  await open(
    page,
    pdf(
      `${"long-name-".repeat(12)}.pdf`,
      pages(["Words"], {}, `/Lang (${"x".repeat(200)})`),
    ),
  );
  await expect(panel(page).locator("pre")).toHaveText("Words");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
