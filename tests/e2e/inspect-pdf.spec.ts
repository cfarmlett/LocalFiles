import { deflateSync } from "node:zlib";

import { expect as baseExpect, test, type Page } from "playwright/test";

import { appOrigin, appOriginPattern } from "./origin";

// The first use makes the development server prepare the code of the tool, which takes
// several seconds while other tests are running.
const expect = baseExpect.configure({ timeout: 15_000 });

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

  await expect(fact(page, "Attached files")).toContainText("1 file");

  // Not with the mouse: a list that has just been opened still moves what is below it.
  for (const title of ["Attached files", "Scripts", "Links to web addresses"]) {
    await fact(page, title).locator("summary").press("Enter");
  }

  await expect(fact(page, "Attached files")).toContainText("confidential.txt");
  await expect(fact(page, "Scripts")).toContainText(
    "Runs when the PDF is opened",
  );
  await expect(fact(page, "Scripts")).toContainText(
    "LocalFiles does not run them",
  );
  await expect(fact(page, "Links to web addresses")).toContainText("1 link");
  await expect(fact(page, "Links to web addresses")).toContainText(
    "https://example.com/confidential",
  );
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

test("refuses a PDF without pages, and goes on with the next one", async ({
  page,
}) => {
  const picker = page.locator("#inspect-file-input");
  const errors: string[] = [];

  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/#inspect");

  for (const name of ["empty.pdf", "again.pdf"]) {
    await picker.setInputFiles(pdf(name, pages([])));
    await expect(tool(page).getByRole("alert")).toHaveText(
      `${name}: The PDF could not be read. It may be corrupted or unsupported.`,
    );
  }

  await picker.setInputFiles(pdf("fine.pdf", pages(["Words"])));
  await expect(tool(page).getByText("1 page. Text: 1.")).toBeVisible();
  await expect(panel(page).locator("pre")).toHaveText("Words");
  await expect(tool(page).getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("keeps the text of a page that is damaged in part, and says so", async ({
  page,
}) => {
  const commands = deflateSync(
    "BT /F1 14 Tf 30 300 Td (Lost) Tj ET ".repeat(20),
  ).toString("latin1");
  const damaged = `${commands.slice(0, 2)}\xff\xff\xff${commands.slice(5)}`;

  await open(
    page,
    pdf(
      "partial.pdf",
      pages(["Kept words", "All words"], {
        11: "<< /Type /Page /Parent 2 0 R /Contents [12 0 R 50 0 R] >>",
        50: ["/Filter /FlateDecode", damaged],
      }),
    ),
  );

  await expect(
    tool(page).getByText("2 pages. Text: 1. Maybe incomplete: 1."),
  ).toBeVisible();
  await expect(
    pageButton(page, 1).and(page.getByLabel("maybe incomplete")),
  ).toBeVisible();
  await expect(panel(page).locator("pre")).toHaveText("Kept words");
  await expect(panel(page)).toContainText("Some of its text may be missing");
  await pageButton(page, 2).click();
  await expect(panel(page).locator("pre")).toHaveText("All words");
  await expect(panel(page)).not.toContainText("may be missing");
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

/** Annotations, as entries of a page. */
const annots = (...annotations: readonly string[]) =>
  `/Annots [${annotations.map((entries) => `<< /Type /Annot /Rect [0 0 9 9] ${entries} >>`).join(" ")}]`;
const pageWith = (object: number, entries: string) =>
  `<< /Type /Page /Parent 2 0 R /Contents ${object + 1} 0 R ${entries} >>`;
const xmp = (value: string): readonly [string, string] => [
  "/Type /Metadata /Subtype /XML",
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/">${value}</rdf:Description></rdf:RDF></x:xmpmeta>`,
];

test("lists annotations by kind, and leads to their pages and back", async ({
  page,
}) => {
  const requests: string[] = [];
  const comment = `Beginning ${"long comment ".repeat(200)}end`;

  await open(
    page,
    pdf(
      "notes.pdf",
      pages(["one", "two", "three"], {
        11: pageWith(
          11,
          annots(
            "/Subtype /Link /Dest [15 0 R /Fit]",
            "/Subtype /Link /A << /S /URI /URI (https://example.com/a) >>",
            `/Subtype /Text /T (Ada) /Contents (${comment})`,
          ),
        ),
        13: pageWith(
          13,
          annots(
            "/Subtype /Highlight",
            "/Subtype /Text /Contents (<img src=x onerror=alert\\(1\\)>)",
            "/Subtype /Link /Dest [99 0 R /Fit]",
          ),
        ),
      }),
    ),
  );

  const annotations = fact(page, "Comments and annotations");
  const entries = annotations.locator(".entry");

  await expect(annotations).toContainText(
    "6 items: 2 notes and comments, 1 highlight or other mark, 1 link to a web address (see “Links to web addresses”), 1 link within this PDF, 1 other link",
  );
  await expect(tool(page).getByText("3 pages. Text: 3.")).toBeVisible();
  page.on("request", (request) => requests.push(request.url()));

  // With the keyboard alone.
  await annotations.locator("summary").first().focus();
  await page.keyboard.press("Enter");
  await expect(annotations.getByRole("heading")).toHaveText([
    "Notes and comments 2",
    "Highlights and other marks 1",
    "Links within this PDF 1",
    "Other links 1",
  ]);
  await expect(entries.nth(0)).toContainText("Author stated as Ada");
  await expect(entries.nth(0)).not.toContainText("end");
  await page.keyboard.press("Tab");
  await expect(
    entries.nth(0).getByRole("button", { name: "Page 1: Note" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(entries.nth(0)).toContainText("end");

  // What a PDF says is only ever text.
  await expect(entries.nth(1)).toContainText("<img src=x");
  await expect(annotations.locator("img, a")).toHaveCount(0);
  await expect(entries.nth(2)).toHaveText(/^Page 2Highlight\s*$/);
  await expect(entries.nth(4)).toContainText("could not be determined");

  const target = annotations.getByRole("button", {
    name: "Page 3: where the link leads",
  });

  await target.focus();
  await page.keyboard.press("Enter");
  await expect(pageButton(page, 3)).toBeFocused();
  await expect(pageButton(page, 3)).toBeInViewport();
  await expect(panel(page).locator("pre")).toHaveText("three");
  await panel(page).getByRole("button", { name: "Back to the list" }).click();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();

  // The same page again, after looking at another one.
  await pageButton(page, 1).click();
  await expect(
    panel(page).getByRole("button", { name: "Back to the list" }),
  ).toHaveCount(0);
  await target.click();
  await expect(panel(page).locator("pre")).toHaveText("three");
  expect(requests.filter((url) => !/^(data|blob):/.test(url))).toEqual([]);
});

test("lists links to web addresses once, with their pages", async ({
  page,
}) => {
  const requests: string[] = [];
  const uri = (path: string) =>
    `/A << /S /URI /URI (https://example.com/${path}) >>`;

  await open(
    page,
    pdf(
      "links.pdf",
      pages(
        ["one", "two", "three"],
        {
          11: pageWith(
            11,
            annots(
              `/Subtype /Link ${uri("repeated")}`,
              `/Subtype /Link /Contents (Our terms) ${uri("terms")}`,
            ),
          ),
          15: pageWith(
            15,
            annots(
              `/Subtype /Link ${uri("repeated")}`,
              "/Subtype /Link /A << /S /URI /URI (javascript:alert\\(1\\)) >>",
            ),
          ),
          60: "<< /First 61 0 R /Last 61 0 R /Count 1 >>",
          61: `<< /Title (Website) /Parent 60 0 R ${uri("bookmark")} >>`,
        },
        "/Outlines 60 0 R",
      ),
    ),
  );

  const links = fact(page, "Links to web addresses");
  const annotations = fact(page, "Comments and annotations");

  await expect(links).toContainText("5 links");
  await expect(annotations).toContainText(
    "4 items: 4 links to web addresses (3 only under “Links to web addresses”)",
  );
  await expect(tool(page).getByText("3 pages. Text: 3.")).toBeVisible();
  page.on("request", (request) => requests.push(request.url()));

  await links.locator("summary").click();
  // The same address is listed for each of its places.
  await expect(links.locator(".entry")).toHaveText([
    /^Page 1\s*Link\s*https:\/\/example\.com\/repeated$/,
    /^Page 1\s*Link\s*https:\/\/example\.com\/terms$/,
    /^Page 3\s*Link\s*https:\/\/example\.com\/repeated$/,
    /^Page 3\s*Link\s*javascript:alert\(1\)$/,
    /^Bookmark “Website”\s*https:\/\/example\.com\/bookmark$/,
  ]);
  await expect(links.locator("a")).toHaveCount(0);
  // A bookmark is on no page, so there is none to go to.
  await expect(links.getByRole("button")).toHaveCount(4);

  // Only what says more than its address is listed a second time.
  await annotations.locator("summary").click();
  await expect(annotations.locator(".entry")).toHaveCount(1);
  await expect(annotations.locator(".entry")).toContainText("Our terms");

  const second = links.getByRole("button", { name: "Page 3: Link" }).first();

  await second.click();
  await expect(pageButton(page, 3)).toBeFocused();
  await expect(panel(page).locator("pre")).toHaveText("three");
  await panel(page).getByRole("button", { name: "Back to the list" }).click();
  await expect(second).toBeFocused();
  expect(requests.filter((url) => !/^(data|blob):/.test(url))).toEqual([]);
});

test("does not present former addresses and lookalikes as links in use", async ({
  page,
}) => {
  const uri = (path: string) =>
    `<< /S /URI /URI (https://example.com/${path}) >>`;

  await open(
    page,
    pdf(
      "former.pdf",
      pages(
        ["one", "two"],
        {
          11: pageWith(
            11,
            annots(
              `/Subtype /Link /A << /S /GoTo /D [13 0 R /Fit] >> /PA ${uri("before")}`,
              `/Subtype /Link /A ${uri("now")}`,
            ),
          ),
          // The document has no bookmarks.
          60: `<< /Title (Website) /Parent 61 0 R /A ${uri("private")} >>`,
          61: "<< /Something 1 >>",
        },
        "/Private 60 0 R",
      ),
    ),
  );

  const links = fact(page, "Links to web addresses");
  const annotations = fact(page, "Comments and annotations");

  await expect(links).toContainText("2 links, and 1 former address");
  await links.locator("summary").click();
  await expect(links.locator(".entry")).toHaveText([
    /^Page 1\s*Former address of a link\s*https:\/\/example\.com\/before\s*From before the link was changed\. The link no longer uses it$/,
    /^Page 1\s*Link\s*https:\/\/example\.com\/now$/,
    /^Link\s*https:\/\/example\.com\/private\s*Its place in the PDF could not be determined$/,
  ]);

  await annotations.locator("summary").click();
  await expect(annotations.locator(".entry")).toHaveText([
    /^Page 1\s*Link to\s*page 2$/i,
  ]);
  await expect(annotations).not.toContainText("Starts more than one action");
});

test("stays quick with thousands of links to web addresses", async ({
  page,
}) => {
  const count = 6000;

  await open(
    page,
    pdf(
      "links.pdf",
      pages(["one", "two"], {
        11: pageWith(
          11,
          annots(
            ...Array.from(
              { length: count },
              (_, index) =>
                `/Subtype /Link /A << /S /URI /URI (https://example.com/${index}) >>`,
            ),
          ),
        ),
      }),
    ),
  );

  const links = fact(page, "Links to web addresses");
  const entries = links.locator(".entry");

  await expect(links).toContainText(`${count} links`);
  await expect(fact(page, "Comments and annotations")).toContainText(
    `${count} links to web addresses (see “Links to web addresses”)`,
  );
  await expect(
    fact(page, "Comments and annotations").locator("summary"),
  ).toHaveCount(0);
  await links.locator("summary").click();
  await expect(entries).toHaveCount(500);
  await expect(links).toContainText("And 1000 more");
  await links.getByRole("button", { name: "Show 500 more" }).click();
  await expect(entries).toHaveCount(1000);
  expect(
    await links
      .locator(".fact__entries")
      .evaluate((list) => [
        list.clientHeight < 500,
        list.scrollHeight > 10_000,
      ]),
  ).toEqual([true, true]);
});

test("does not take annotations that it cannot read for none", async ({
  page,
}) => {
  const annotations = fact(page, "Comments and annotations");

  await open(
    page,
    pdf("lost.pdf", pages(["one"], { 11: pageWith(11, "/Annots 99 0 R") })),
  );
  await expect(annotations).toContainText("Uncertain");
  await expect(annotations).toContainText("It may contain some");
  await expect(fact(page, "Form fields")).toContainText("Uncertain");
  await expect(fact(page, "Scripts")).toContainText("None found");

  await open(
    page,
    pdf(
      "partial.pdf",
      pages(["one"], {
        11: pageWith(
          11,
          "/Annots [<< /Type /Annot /Subtype /Text /Contents (Kept) >> 99 0 R]",
        ),
      }),
    ),
  );
  await expect(annotations).toContainText("At least 1 item: 1 note or comment");
  await expect(annotations).toContainText("so there may be more");
  await annotations.locator("summary").click();
  await expect(annotations.locator(".entry")).toContainText("Kept");
});

test("does not take form fields and actions that it cannot read for none", async ({
  page,
}) => {
  const searches = ["Scripts", "Links to web addresses", "Other actions"];

  // Nothing is uncertain about a form without fields, or a page to open at.
  await open(
    page,
    pdf(
      "whole.pdf",
      pages(
        ["one"],
        {},
        "/AcroForm << /Fields [] >> /OpenAction [11 0 R /Fit]",
      ),
    ),
  );

  for (const title of ["Form fields", ...searches]) {
    await expect(fact(page, title)).toContainText("None found");
    await expect(fact(page, title)).not.toContainText("Uncertain");
  }

  await open(
    page,
    pdf(
      "lost.pdf",
      pages(["one"], {}, "/AcroForm << /Fields 99 0 R >> /OpenAction 98 0 R"),
    ),
  );

  for (const title of ["Form fields", ...searches]) {
    await expect(fact(page, title)).toContainText("Uncertain");
    await expect(fact(page, title)).toContainText("It may contain some");
  }

  await expect(fact(page, "Attached files")).toContainText("None found");

  await open(
    page,
    pdf(
      "partial.pdf",
      pages(
        ["one"],
        { 60: "<< /FT /Tx /T (a) >>" },
        `/AcroForm << /Fields [60 0 R 99 0 R] >>
         /OpenAction << /S /JavaScript /JS 99 0 R /Next 98 0 R >>`,
      ),
    ),
  );
  await expect(fact(page, "Form fields")).toContainText("At least 1 field");
  await expect(fact(page, "Scripts")).toContainText("At least 1 script");
  await fact(page, "Scripts").locator("summary").click();
  await expect(fact(page, "Scripts")).toContainText("It could not be read");
});

test("says how many standard properties are not listed", async ({ page }) => {
  const properties = fact(page, "Standard properties");
  const entries = Array.from({ length: 237 }, (_, index) => `/Key${index} (v)`);

  await open(
    page,
    pdf(
      "properties.pdf",
      pages(["one"], { 60: `<< /Title (Plan) ${entries.join(" ")} >>` }),
      "/Info 60 0 R",
    ),
  );
  await expect(properties).toContainText("238 properties. Listed here: 201");
  await properties.locator("summary").click();
  await expect(properties.locator("dt")).toHaveCount(202);
  await expect(properties.locator("dt").last()).toHaveText("And 37 more");
});

test("stays quick with thousands of annotations", async ({ page }) => {
  const count = 3000;

  await open(
    page,
    pdf(
      "links.pdf",
      pages(["one", "two"], {
        11: pageWith(
          11,
          annots(
            ...Array.from({ length: count }, (_, index) =>
              index === count - 1
                ? "/Subtype /Text /Contents (The only comment)"
                : "/Subtype /Link /Dest [13 0 R /Fit]",
            ),
          ),
        ),
      }),
    ),
  );

  const annotations = fact(page, "Comments and annotations");
  const entries = annotations.locator(".entry");

  await expect(annotations).toContainText(`${count} items`);
  await expect(entries).toHaveCount(0);
  await annotations.locator("summary").click();
  await expect(entries).toHaveCount(501);
  await expect(entries.first()).toContainText("The only comment");

  const more = annotations.getByRole("button", { name: "Show 500 more" });

  await more.click();
  await expect(entries).toHaveCount(1001);
  // The list scrolls by itself, so the rest of the page stays within reach.
  expect(
    await annotations
      .locator(".fact__entries")
      .evaluate((list) => [
        list.clientHeight < 500,
        list.scrollHeight > 10_000,
      ]),
  ).toEqual([true, true]);
});

test("tells metadata of the document from that of its objects", async ({
  page,
}) => {
  const requests: string[] = [];

  page.on("request", (request) => requests.push(request.url()));
  await open(
    page,
    pdf(
      "metadata.pdf",
      pages(["one", "two", "three"], {
        11: pageWith(11, "/Metadata 70 0 R"),
        13: pageWith(13, "/Metadata 71 0 R"),
        15: pageWith(15, "/Metadata 98 0 R"),
        70: xmp(
          "<dc:creator><rdf:Seq><rdf:li>Ada</rdf:li><rdf:li>Noor</rdf:li></rdf:Seq></dc:creator>",
        ),
        // Would fetch a file if it was treated like any other XML.
        71: [
          "/Type /Metadata /Subtype /XML",
          '<!DOCTYPE x [<!ENTITY a SYSTEM "https://example.com/secret">]><x>&a;</x>',
        ],
      }),
    ),
  );

  const ofDocument = fact(page, "Document-level XMP metadata");
  const ofObjects = fact(page, "Object-level XMP metadata");
  const entries = ofObjects.locator(".entry");

  await expect(ofDocument).toContainText("None found");
  await expect(ofObjects).toContainText(
    "Found in 3 objects, 1 of them not readable",
  );
  await ofObjects.locator("summary").first().click();
  await entries.nth(0).locator("summary").click();
  await expect(entries.nth(0)).toContainText("Author (dc:creator)");
  await expect(entries.nth(0)).toContainText("Ada, Noor");
  await entries.nth(1).locator("summary").click();
  await expect(entries.nth(1)).toContainText("not written as it should be");
  await expect(entries.nth(2)).toContainText("Its metadata could not be read");
  await entries
    .nth(1)
    .getByRole("button", { name: "Page 2: The page itself" })
    .click();
  await expect(panel(page).locator("pre")).toHaveText("two");
  expect(requests.filter((url) => url.includes("example.com"))).toEqual([]);
});

test("says how many XMP properties are not listed", async ({ page }) => {
  const ofDocument = fact(page, "Document-level XMP metadata");
  const openWith = (count: number) =>
    open(
      page,
      pdf(
        `${count}.pdf`,
        pages(
          ["one"],
          {
            70: xmp(
              Array.from(
                { length: count },
                (_, index) => `<dc:p${index}>v</dc:p${index}>`,
              ).join(""),
            ),
          },
          "/Metadata 70 0 R",
        ),
      ),
    );

  await openWith(237);
  await expect(ofDocument).toContainText("237 properties. Listed here: 200");
  await ofDocument.locator("summary").click();
  await expect(ofDocument.locator("dt")).toHaveCount(201);
  await expect(ofDocument.locator("dt").last()).toHaveText("And 37 more");

  await openWith(200);
  await expect(ofDocument).toContainText("200 properties");
  await expect(ofDocument).not.toContainText("Listed here");
  await ofDocument.locator("summary").click();
  await expect(ofDocument.locator("dt")).toHaveCount(200);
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
      pages(
        ["Words"],
        {
          11: pageWith(
            11,
            `/Metadata 70 0 R ${annots(
              `/Subtype /Text /Contents (${"y".repeat(900)})`,
              `/Subtype /Link /A << /S /URI /URI (https://example.com/${"z".repeat(200)}) >>`,
            )}`,
          ),
          70: xmp(`<dc:title>${"t".repeat(900)}</dc:title>`),
        },
        `/Lang (${"x".repeat(200)})`,
      ),
    ),
  );
  await expect(panel(page).locator("pre")).toHaveText("Words");

  for (const title of [
    "Comments and annotations",
    "Links to web addresses",
    "Object-level XMP metadata",
  ]) {
    await fact(page, title).locator("summary").first().press("Enter");
  }

  await fact(page, "Object-level XMP metadata")
    .getByText("Show its metadata")
    .click();

  const showAll = tool(page).getByRole("button", { name: "Show all" });

  await expect(showAll).toHaveCount(2);
  // Each one has another name afterwards.
  await showAll.first().click();
  await showAll.first().click();
  await expect(showAll).toHaveCount(0);

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
