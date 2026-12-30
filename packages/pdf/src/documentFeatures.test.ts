import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";
import { describe, expect, it } from "vitest";

import { organizePages, type PdfOrganizeResult } from "./organize";
import {
  createPdf,
  findContent,
  findPagesWithContent,
  form,
  link,
  load,
  picture,
  readRawContent,
  threePages,
  widget,
  type PdfObjects,
} from "./testing/markedPdf";

function organize(
  objects: PdfObjects,
  pageNumbers: readonly number[],
): Promise<PdfOrganizeResult> {
  return organizePages({
    document: createPdf(objects),
    pages: pageNumbers.map((pageNumber) => ({ pageNumber, turn: 0 })),
    sourcePageCount: 3,
  });
}

/** Deletes page 2 of three. */
async function withoutPage2(objects: PdfObjects) {
  const { document } = await organize(objects, [1, 3]);

  return { document, pdf: await load(document) };
}

function get(pdf: PDFDocument, ...path: readonly string[]): unknown {
  let object: PDFObject | undefined = pdf.catalog;

  for (const key of path) {
    object =
      object instanceof PDFDict ? object.lookup(PDFName.of(key)) : undefined;
  }

  return object;
}

/** The names of a name tree and the pages they lead to, counted from 1. */
function readDestinations(pdf: PDFDocument): Record<string, number> {
  const names = get(pdf, "Names", "Dests", "Names");
  const items = names instanceof PDFArray ? names.asArray() : [];

  return Object.fromEntries(
    items
      .map((item, index) => [item, items[index + 1]] as const)
      .filter((_, index) => index % 2 === 0)
      .map(([key, value]) => [String(key), getPageNumber(pdf, value)]),
  );
}

/** The page that a destination leads to, counted from 1, or 0. */
function getPageNumber(pdf: PDFDocument, destination?: PDFObject): number {
  const value = pdf.context.lookup(destination);
  const target =
    value instanceof PDFDict ? value.lookup(PDFName.of("D")) : value;

  return target instanceof PDFArray
    ? pdf.getPages().findIndex(({ ref }) => ref === target.get(0)) + 1
    : 0;
}

type ShownBookmark = Readonly<{
  title: string;
  page: number;
  count?: number;
  below?: readonly ShownBookmark[];
}>;

/** Reads the bookmarks forwards and checks that they also link backwards. */
function readBookmarks(
  pdf: PDFDocument,
  parent = get(pdf, "Outlines"),
): readonly ShownBookmark[] {
  const bookmarks: ShownBookmark[] = [];

  if (!(parent instanceof PDFDict)) {
    return bookmarks;
  }

  let item = parent.lookup(PDFName.of("First"));
  let previous: PDFObject | undefined;

  while (item instanceof PDFDict) {
    const action = item.lookup(PDFName.of("A"));
    const count = item.lookup(PDFName.of("Count"));
    const below = readBookmarks(pdf, item);

    expect(item.lookup(PDFName.of("Parent"))).toBe(parent);
    expect(item.lookup(PDFName.of("Prev"))).toBe(previous);

    bookmarks.push({
      page: getPageNumber(
        pdf,
        item.get(PDFName.of("Dest")) ??
          (action instanceof PDFDict ? action.get(PDFName.of("D")) : undefined),
      ),
      title: String(item.get(PDFName.of("Title"))),
      ...(count instanceof PDFNumber ? { count: count.asNumber() } : {}),
      ...(below.length > 0 ? { below } : {}),
    });
    previous = item;
    item = item.lookup(PDFName.of("Next"));
  }

  expect(parent.lookup(PDFName.of("Last"))).toBe(previous);

  return bookmarks;
}

describe("bookmarks after pages are deleted", () => {
  it("stay if they lead to a page that is kept", async () => {
    const { document, pdf } = await withoutPage2(
      threePages(
        {},
        {
          6: "<< /Type /Outlines /First 61 0 R /Last 65 0 R /Count 5 >>",
          61: "<< /Title (first) /Parent 6 0 R /Next 62 0 R /Dest [11 0 R /Fit] >>",
          62: "<< /Title (value-2) /Parent 6 0 R /Prev 61 0 R /Next 63 0 R /Dest [12 0 R /Fit] >>",
          63: "<< /Title (third) /Parent 6 0 R /Prev 62 0 R /Next 64 0 R /A << /S /GoTo /D [13 0 R /XYZ 0 9 0] >> /F 2 /C [1 0 0] >>",
          64: "<< /Title (value-2) /Parent 6 0 R /Prev 63 0 R /Next 65 0 R /A << /S /GoTo /D [12 0 R /Fit] >> >>",
          65: "<< /Title (web) /Parent 6 0 R /Prev 64 0 R /A << /S /URI /URI (https://example.test/) >> >>",
        },
        "/Outlines 6 0 R /PageMode /UseOutlines",
      ),
    );

    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(readBookmarks(pdf)).toEqual([
      { page: 1, title: "(first)" },
      { page: 2, title: "(third)" },
      { page: 0, title: "(web)" },
    ]);
    expect(String(get(pdf, "Outlines", "Count"))).toBe("3");
    expect(String(get(pdf, "Outlines", "First", "Next"))).toMatch(
      /\/C \[ 1 0 0 \][^]*\/F 2/,
    );
    expect(String(get(pdf, "PageMode"))).toBe("/UseOutlines");
  });

  it("move up if the bookmark above them leads to a deleted page", async () => {
    const { document, pdf } = await withoutPage2(
      threePages(
        {},
        {
          6: "<< /First 61 0 R /Last 68 0 R /Count 7 >>",
          61: "<< /Title (value-2) /Parent 6 0 R /Next 64 0 R /Dest [12 0 R /Fit] /First 62 0 R /Last 63 0 R /Count 2 >>",
          62: "<< /Title (value-2) /Parent 61 0 R /Next 63 0 R /Dest [12 0 R /Fit] >>",
          63: "<< /Title (below) /Parent 61 0 R /Prev 62 0 R /Dest [13 0 R /Fit] /First 69 0 R /Last 69 0 R /Count 1 >>",
          64: "<< /Title (heading of nothing) /Parent 6 0 R /Prev 61 0 R /Next 65 0 R /First 66 0 R /Last 66 0 R /Count -1 >>",
          65: "<< /Title (heading) /Parent 6 0 R /Prev 64 0 R /Next 68 0 R /First 67 0 R /Last 67 0 R /Count -1 >>",
          66: "<< /Title (value-2) /Parent 64 0 R /Dest [12 0 R /Fit] >>",
          67: "<< /Title (inside) /Parent 65 0 R /Dest [11 0 R /Fit] >>",
          68: "<< /Title (note) /Parent 6 0 R /Prev 65 0 R >>",
          69: "<< /Title (deeper) /Parent 63 0 R /Dest [11 0 R /Fit] >>",
        },
        "/Outlines 6 0 R",
      ),
    );

    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(readRawContent(document)).not.toContain("heading of nothing");
    expect(readBookmarks(pdf)).toEqual([
      {
        below: [{ page: 1, title: "(deeper)" }],
        count: 1,
        page: 2,
        title: "(below)",
      },
      {
        below: [{ page: 1, title: "(inside)" }],
        count: -1,
        page: 0,
        title: "(heading)",
      },
      { page: 0, title: "(note)" },
    ]);
    expect(String(get(pdf, "Outlines", "Count"))).toBe("4");
  });

  it("follow named and numbered pages", async () => {
    const { document, pdf } = await withoutPage2(
      threePages(
        {},
        {
          6: "<< /First 61 0 R /Last 65 0 R >>",
          61: "<< /Title (by name) /Parent 6 0 R /Next 62 0 R /Dest (c) >>",
          62: "<< /Title (value-2) /Parent 6 0 R /Next 63 0 R /A << /S /GoTo /D (b) >> >>",
          63: "<< /Title (by number) /Parent 6 0 R /Next 64 0 R /Dest [2 /Fit] >>",
          64: "<< /Title (value-2) /Parent 6 0 R /Next 65 0 R /Dest [1 /Fit] >>",
          65: "<< /Title (value-2) /Parent 6 0 R /Dest (missing) >>",
        },
        "/Outlines 6 0 R /Names << /Dests << /Names [(b) [12 0 R /Fit] (c) << /D [13 0 R /Fit] >>] >> >>",
      ),
    );

    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(readBookmarks(pdf).map(({ title }) => title)).toEqual([
      "(by name)",
      "(by number)",
    ]);
    expect(readBookmarks(pdf)[1].page).toBe(2);
  });

  it("are left out if none leads to a kept page, or they never end", async () => {
    const endless = {
      6: "<< /First 61 0 R /Last 61 0 R >>",
      61: "<< /Title (kept) /Parent 6 0 R /Next 61 0 R /First 6 0 R /Dest [11 0 R /Fit] >>",
    };
    const looped = await withoutPage2(
      threePages({}, endless, "/Outlines 6 0 R"),
    );
    const { pdf } = await withoutPage2(
      threePages(
        {},
        {
          6: "<< /First 61 0 R /Last 61 0 R >>",
          61: "<< /Title (value-2) /Parent 6 0 R /Dest [12 0 R /Fit] >>",
        },
        "/Outlines 6 0 R",
      ),
    );

    expect(readBookmarks(looped.pdf)).toHaveLength(1);
    expect(get(pdf, "Outlines")).toBeUndefined();
  });
});

describe("named destinations after pages are deleted", () => {
  it("stay if their page is kept, so that links still work", async () => {
    const { document, pdf } = await withoutPage2(
      threePages(
        { 1: "/Annots [31 0 R]" },
        {
          31: link("/Dest (c)"),
          70: "<< /Kids [71 0 R 72 0 R] >>",
          71: "<< /Limits [(a) (value-2)] /Names [(a) [11 0 R /Fit] (value-2) [12 0 R /Fit]] >>",
          72: "<< /Limits [(c) (d)] /Names [<63> 73 0 R (d) [2 /Fit]] >>",
          73: "<< /D [13 0 R /XYZ 0 100 0] >>",
        },
        "/Names << /Dests 70 0 R >>",
      ),
    );

    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(readDestinations(pdf)).toEqual({ "(a)": 1, "(d)": 2, "<63>": 2 });
  });

  it("stay in the form used before PDF 1.2", async () => {
    const { document, pdf } = await withoutPage2(
      threePages(
        {},
        {},
        "/Dests << /a [11 0 R /Fit] /value-2 [12 0 R /Fit] /c << /D [13 0 R /Fit] >> >>",
      ),
    );
    const destinations = pdf.catalog.lookup(PDFName.of("Dests"), PDFDict);

    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(
      destinations
        .entries()
        .map(([key, value]) => [String(key), getPageNumber(pdf, value)]),
    ).toEqual([
      ["/a", 1],
      ["/c", 2],
    ]);
  });

  it("decide on which page the document opens", async () => {
    const names = "/Names << /Dests << /Names [(c) [13 0 R /Fit]] >> >>";

    for (const [action, page] of [
      ["[13 0 R /Fit]", 2],
      ["<< /S /GoTo /D [13 0 R /Fit] >>", 2],
      ["<< /S /GoTo /D [2 /Fit] >>", 2],
      ["[12 0 R /Fit]", undefined],
      ["<< /S /GoTo /D [12 0 R /Fit] >>", undefined],
      ["(b)", undefined],
    ] as const) {
      const { pdf } = await withoutPage2(
        threePages({}, {}, `/OpenAction ${action} ${names}`),
      );
      const target = pdf.catalog.get(PDFName.of("OpenAction"));

      expect(target === undefined ? target : getPageNumber(pdf, target)).toBe(
        page,
      );
    }
  });
});

describe("forms after pages are deleted", () => {
  const fields = {
    41: widget(1, "/FT /Tx /T (one) /V (value-1) /DA (/Helv 9 Tf)"),
    42: widget(2, "/FT /Tx /T (two) /V (value-2)"),
    43: "<< /FT /Tx /T (nowhere) /V (value-2) >>",
  };

  it("keep the fields of kept pages in working order", async () => {
    const { document, pdf } = await withoutPage2(
      threePages(
        { 1: "/Annots [41 0 R]", 2: "/Annots [42 0 R]" },
        {
          ...fields,
          40: `<< /Fields [41 0 R 42 0 R 43 0 R << /T (inline) /V (value-2) >>]
                  /CO [42 0 R 41 0 R] /DA (/Helv 0 Tf 0 g) /NeedAppearances true
                  /DR << /Font << /Helv 3 0 R >> >>
                  /XFA [(datasets) 44 0 R] >>`,
          44: ["", "<two>value-2</two>"],
        },
        "/AcroForm 40 0 R",
      ),
    );
    const field = pdf.getPage(0).node.Annots()?.get(0);

    expect(findContent(document)).toEqual(["body-1", "body-3", "value-1"]);
    expect(pdf.getForm().getTextField("one").getText()).toBe("value-1");
    expect(get(pdf, "AcroForm", "Fields")).toMatchObject({ array: [field] });
    expect(get(pdf, "AcroForm", "CO")).toMatchObject({ array: [field] });
    expect(get(pdf, "AcroForm", "DR", "Font", "Helv")).toBeInstanceOf(PDFDict);
    expect(String(get(pdf, "AcroForm", "DA"))).toBe("(/Helv 0 Tf 0 g)");
    expect(String(get(pdf, "AcroForm", "NeedAppearances"))).toBe("true");
    expect(get(pdf, "AcroForm", "XFA")).toBeUndefined();
  });

  it("are left out if no kept page has a field", async () => {
    const { document, pdf } = await withoutPage2(
      threePages(
        { 2: "/Annots [42 0 R]" },
        fields,
        "/AcroForm << /Fields [42 0 R 43 0 R] >>",
      ),
    );

    // The field of page 1 is in the source but is on none of its pages.
    expect(findContent(document)).toEqual(["body-1", "body-3"]);
    expect(get(pdf, "AcroForm")).toBeUndefined();
  });

  it("do not bring back pictures in their list of resources", async () => {
    // The form and a removed page can use one list, or fonts made of drawings.
    const { document, pdf } = await withoutPage2(
      threePages(
        { 1: "/Annots [41 0 R]", 2: "/Resources 4 0 R" },
        {
          ...fields,
          4: `<< /Font << /Helv 3 0 R /Drawn 91 0 R >>
                 /XObject << /Im2 82 0 R >> /Pattern << /P2 92 0 R >> >>`,
          82: picture(2),
          91: `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 9 9]
                  /FontMatrix [1 0 0 1 0 0] /CharProcs << /a 93 0 R >>
                  /Encoding << /Differences [97 /a] >> /FirstChar 97 /LastChar 97
                  /Widths [9] >>`,
          92: form("(value-2) Tj", "/PatternType 1"),
          93: ["", "(value-2) Tj"],
        },
        "/AcroForm << /Fields [41 0 R] /DR 4 0 R >>",
      ),
    );

    expect(findContent(document)).toEqual(["body-1", "body-3", "value-1"]);
    expect(String(get(pdf, "AcroForm", "DR", "Font"))).toMatch(
      /^<<\n\/Helv \d+ 0 R\n>>$/,
    );
  });
});

describe("layers after pages are deleted", () => {
  const layer = (title: string) => `<< /Type /OCG /Name (${title}) >>`;
  const useLayer = (layerNumber: number) =>
    `/Resources << /Font << /F1 3 0 R >> /Properties << /L ${layerNumber} 0 R >> >>`;
  const drawOnLayer = (page: number): readonly [string, string] => [
    "",
    `/OC /L BDC BT /F1 9 Tf (body-${page}) Tj ET EMC`,
  ];
  const objects = (order: string) =>
    threePages(
      { 1: useLayer(51), 2: useLayer(52), 3: useLayer(53) },
      {
        21: drawOnLayer(1),
        22: drawOnLayer(2),
        23: drawOnLayer(3),
        50: `<< /OCGs [51 0 R 52 0 R 53 0 R] /D 54 0 R
                /Configs [<< /Name (print) /BaseState /OFF /ON [52 0 R 51 0 R] >>] >>`,
        51: layer("notes"),
        52: layer("value-2"),
        53: layer("drafts"),
        54: `<< /OFF [51 0 R 52 0 R] /Order ${order} /RBGroups [[52 0 R 53 0 R]]
                /AS [<< /Event /View /Category [/View] /OCGs [52 0 R 53 0 R] >>] >>`,
      },
      "/OCProperties 50 0 R",
    );
  const describeLayers = (pdf: PDFDocument, object: unknown): unknown => {
    const value = pdf.context.lookup(object as PDFObject);

    return value instanceof PDFArray
      ? value.asArray().map((item) => describeLayers(pdf, item))
      : value instanceof PDFDict && value.has(PDFName.of("Name"))
        ? String(value.get(PDFName.of("Name")))
        : String(value);
  };

  it("stay hidden, without the names of layers that are gone", async () => {
    const { document, pdf } = await withoutPage2(
      objects("[51 0 R 52 0 R 53 0 R]"),
    );
    const at = (...path: readonly string[]) =>
      describeLayers(pdf, get(pdf, "OCProperties", ...path));

    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(at("OCGs")).toEqual(["(notes)", "(drafts)"]);
    expect(at("D", "OFF")).toEqual(["(notes)"]);
    expect(at("D", "Order")).toEqual(["(notes)", "(drafts)"]);
    expect(at("D", "RBGroups")).toEqual([["(drafts)"]]);
    expect(
      String(get(pdf, "OCProperties", "Configs")).match(/\d+ 0 R/g),
    ).toHaveLength(1);

    // The setting is about the very layer that the page uses.
    const properties = pdf
      .getPage(0)
      .node.Resources()
      ?.lookup(PDFName.of("Properties"), PDFDict);
    const hidden = get(pdf, "OCProperties", "D", "OFF") as PDFArray;

    expect(hidden.get(0)).toBe(properties?.get(PDFName.of("L")));
  });

  it("keep their groups in the list that viewers show", async () => {
    for (const [order, expected] of [
      ["[52 0 R [51 0 R] 53 0 R]", ["(notes)", "(drafts)"]],
      ["[51 0 R [52 0 R] 53 0 R]", ["(notes)", "(drafts)"]],
      ["[[(value-2) 52 0 R] [(Shown) 53 0 R]]", [["(Shown)", "(drafts)"]]],
      [
        "[52 0 R [(Shown) 51 0 R 53 0 R]]",
        [["(Shown)", "(notes)", "(drafts)"]],
      ],
    ] as const) {
      const { document, pdf } = await withoutPage2(objects(order));

      expect(findPagesWithContent(document)).toEqual([1, 3]);
      expect(
        describeLayers(pdf, get(pdf, "OCProperties", "D", "Order")),
      ).toEqual(expected);
    }
  });

  it("are left out if no kept page has one", async () => {
    const { pdf } = await withoutPage2(
      threePages(
        { 2: useLayer(52) },
        { 50: "<< /OCGs [52 0 R] /D << /OFF [52 0 R] >> >>", 52: layer("x") },
        "/OCProperties 50 0 R",
      ),
    );

    expect(get(pdf, "OCProperties")).toBeUndefined();
  });
});

describe("attached files after pages are deleted", () => {
  const file = (title: string, data: number) =>
    `<< /Type /Filespec /F (${title}) /EF << /F ${data} 0 R >> >>`;
  const clip = (specification: number) =>
    `<< /Type /Annot /Subtype /FileAttachment /Rect [0 0 9 9] /FS ${specification} 0 R >>`;
  const files = {
    61: file("whole document", 71),
    62: file("value-2", 72),
    63: file("page 1", 73),
    71: ["/Type /EmbeddedFile", "document-file"],
    72: ["/Type /EmbeddedFile", "value-2"],
    73: ["/Type /EmbeddedFile", "page-file"],
  } as const;
  const clips = { 1: `/Annots [${clip(63)}]`, 2: `/Annots [${clip(62)}]` };

  it("go, except those behind a comment on a kept page", async () => {
    const source = threePages(
      clips,
      files,
      `/Names << /EmbeddedFiles << /Kids [<< /Names
         [(a) 61 0 R (b value-2) 62 0 R (c) 63 0 R] >>] >> >>
       /AF [61 0 R] /Collection << /View /D >> /PageMode /UseAttachments`,
    );
    const { document, hasLostFiles } = await organize(source, [1, 3]);
    const pdf = await load(document);

    expect(hasLostFiles).toBe(true);
    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(readRawContent(document)).not.toMatch(
      /document-file|whole document/,
    );
    expect(pdf.catalog.keys().map(String).sort()).toEqual(["/Pages", "/Type"]);

    // The paper clip still works.
    expect(readRawContent(document)).toContain("page-file");
    expect(pdf.getPage(0).node.Annots()?.size()).toBe(1);

    // Moving pages changes a copy of the whole document, which keeps them.
    const moved = await organize(source, [3, 2, 1]);

    expect(moved.hasLostFiles).toBe(false);
    expect(readRawContent(moved.document)).toContain("document-file");
  });

  it("are reported only if the document has some", async () => {
    for (const [catalog, expected] of [
      ["/Names << /EmbeddedFiles << /Names [(a) 61 0 R] >> >>", true],
      ["/AF [61 0 R]", true],
      ["/Names << /EmbeddedFiles << /Names [] >> >> /AF []", false],
      ["", false],
    ] as const) {
      expect(
        (await organize(threePages(clips, files, catalog), [1, 3]))
          .hasLostFiles,
      ).toBe(expected);
    }
  });
});

describe("scripts after pages are deleted", () => {
  const script = (text: string) => `<< /S /JavaScript /JS (${text}) >>`;
  const goTo = (page: number, next = "") =>
    `<< /S /GoTo /D [1${page} 0 R /Fit] ${next} >>`;
  const bookmark = (action: string) => ({
    6: "<< /First 61 0 R /Last 61 0 R >>",
    61: `<< /Title (Contents) /Parent 6 0 R /A ${action} >>`,
  });
  const web = "<< /S /URI /URI (https://example.test/) >>";

  it("go if they belong to the document", async () => {
    const sources = [
      threePages(
        {},
        { 60: script("document-script") },
        "/Names << /JavaScript << /Names [(init) 60 0 R] >> >>",
      ),
      threePages({}, {}, `/AA << /WC ${script("document-script")} >>`),
      threePages({}, {}, `/OpenAction ${script("document-script")}`),
      // Also if they run after something else, however deep.
      threePages(
        {},
        { 60: script("document-script") },
        `/OpenAction ${goTo(3, `/Next << /S /Named /N /Print /Next [60 0 R ${web}] >>`)}`,
      ),
      threePages({}, bookmark(script("document-script")), "/Outlines 6 0 R"),
      threePages(
        {},
        bookmark("<< /S /Rendition /OP 0 /JS (document-script) >>"),
        "/Outlines 6 0 R",
      ),
      threePages(
        {},
        bookmark(goTo(3, `/Next ${script("document-script")}`)),
        "/Outlines 6 0 R",
      ),
    ];

    for (const source of sources) {
      const { document, hasLostScripts } = await organize(source, [1, 3]);

      expect(hasLostScripts).toBe(true);
      expect(readRawContent(document)).not.toMatch(
        /JavaScript|document-script/,
      );

      const moved = await organize(source, [3, 2, 1]);

      expect(moved.hasLostScripts).toBe(false);
      expect(readRawContent(moved.document)).toContain("document-script");
    }
  });

  it("do not take the action before them, or others after it, along", async () => {
    const chain = goTo(3, `/Next [${script("document-script")} ${web}]`);
    const { pdf } = await withoutPage2(
      threePages(
        {},
        bookmark(chain),
        `/Outlines 6 0 R /OpenAction ${goTo(3, `/Next ${script("x")}`)}`,
      ),
    );
    const next = get(pdf, "Outlines", "First", "A", "Next");

    expect(readBookmarks(pdf)).toEqual([{ page: 2, title: "(Contents)" }]);
    expect(String(next)).toContain("https://example.test/");
    expect(getPageNumber(pdf, pdf.catalog.get(PDFName.of("OpenAction")))).toBe(
      2,
    );
    expect(get(pdf, "OpenAction", "Next")).toBeUndefined();
  });

  it("are found in actions that repeat each other", async () => {
    // Followed along every path, these would take longer than anyone can wait.
    const chain = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [
        100 + index,
        `<< /S /Named /N /NextPage /Next [${101 + index} 0 R ${101 + index} 0 R 100 0 R] >>`,
      ]),
    );
    const { document, hasLostScripts } = await organize(
      threePages(
        {},
        { ...chain, 160: script("document-script") },
        "/OpenAction 100 0 R",
      ),
      [1, 3],
    );

    expect(hasLostScripts).toBe(true);
    expect(readRawContent(document)).not.toContain("document-script");
  });

  it("stay if they belong to a kept page or to something on it", async () => {
    const calculate = (text: string) => `/AA << /C ${script(text)} >>`;
    const { document, hasLostScripts } = await organize(
      threePages(
        {
          1: `/Annots [41 0 R 42 0 R] /AA << /O ${script("opened")} >>`,
          2: "/Annots [43 0 R]",
        },
        {
          41: widget(1, `/FT /Tx /T (one) ${calculate("calculated")}`),
          42: link(`/A ${script("clicked")}`),
          43: widget(2, `/FT /Tx /T (two) ${calculate("value-2")}`),
        },
        "/AcroForm << /Fields [41 0 R 43 0 R] /CO [43 0 R 41 0 R] >>",
      ),
      [1, 3],
    );

    expect(hasLostScripts).toBe(false);
    expect(findPagesWithContent(document)).toEqual([1, 3]);

    for (const text of ["opened", "calculated", "clicked"]) {
      expect(readRawContent(document)).toContain(`/JS (${text})`);
    }
  });
});

describe("features of kept pages", () => {
  it("survive without the files and scripts of the document", async () => {
    const { document, ...losses } = await organize(
      threePages(
        {
          1: `/Annots [41 0 R 42 0 R 43 0 R]
              /Resources << /Font << /F1 3 0 R >> /Properties << /L 51 0 R >> >>`,
          2: "/Annots [44 0 R]",
        },
        {
          6: "<< /First 63 0 R /Last 63 0 R /Count 1 >>",
          41: widget(1, "/FT /Tx /T (one) /V (value-1)"),
          42: link("/A << /S /GoTo /D [13 0 R /Fit] >>"),
          43: "<< /Type /Annot /Subtype /Text /Rect [0 0 9 9] /Contents (a comment) >>",
          44: widget(2, "/FT /Tx /T (two) /V (value-2)"),
          50: "<< /OCGs [51 0 R] /D << /OFF [51 0 R] >> >>",
          51: "<< /Type /OCG /Name (hidden) >>",
          60: "<< /Type /Filespec /F (a.txt) /EF << /F 62 0 R >> >>",
          62: ["/Type /EmbeddedFile", "document-file"],
          63: "<< /Title (third) /Parent 6 0 R /Dest [13 0 R /Fit] >>",
        },
        `/AcroForm << /Fields [41 0 R 44 0 R] >> /OCProperties 50 0 R /Outlines 6 0 R
         /AA << /WS << /S /JavaScript /JS (document-script) >> >>
         /Names << /EmbeddedFiles << /Names [(a) 60 0 R] >>
                   /JavaScript << /Names [(b) << /S /JavaScript /JS (document-script) >>] >>
                   /Dests << /Names [(c) [13 0 R /Fit]] >> >>`,
      ),
      [1, 3],
    );
    const pdf = await load(document);
    const annotations = pdf.getPage(0).node.Annots();
    const target = annotations
      ?.lookup(1, PDFDict)
      .lookup(PDFName.of("A"), PDFDict)
      .get(PDFName.of("D"));

    expect(losses).toEqual({
      hasBrokenSignature: false,
      hasLostFiles: true,
      hasLostScripts: true,
      hasLostTags: false,
    });
    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(readRawContent(document)).not.toMatch(/document-(file|script)/);
    expect(annotations?.size()).toBe(3);
    expect(pdf.getForm().getTextField("one").getText()).toBe("value-1");
    expect(getPageNumber(pdf, target)).toBe(2);
    expect(readRawContent(document)).toContain("(a comment)");
    expect(readBookmarks(pdf)).toEqual([{ page: 2, title: "(third)" }]);
    expect(readDestinations(pdf)).toEqual({ "(c)": 2 });
    expect(String(get(pdf, "OCProperties", "D", "OFF"))).toBe(
      String(get(pdf, "OCProperties", "OCGs")),
    );
  });
});

describe("other information about the document", () => {
  const information = [
    "/Title (Report)",
    "/Author (A. Writer)",
    "/Subject (Results)",
    "/Keywords (one, two)",
    "/Creator (Word processor)",
    "/Producer (PDF library)",
    "/CreationDate (D:20200102030405Z)",
    "/ModDate (D:20210102030405Z)",
    "/Company (Example)",
  ];
  const catalog = `/Lang (de) /ViewerPreferences << /DisplayDocTitle true >>
    /PageLayout /TwoColumnLeft
    /Names << /Pages << /Names [(value-2) 12 0 R] >>
              /AP << /Names [(value-2) 82 0 R] >> >>
    /Metadata 83 0 R /PieceInfo << /App << /Private (value-2) >> >>
    /PageLabels << /Nums [0 << /P (value-2) >>] >>
    /Threads [<< /I << /Title (value-2) >> >>]
    /StructTreeRoot 60 0 R /MarkInfo << /Marked true >> /Unknown (value-2)`;
  const objects = threePages(
    {},
    {
      60: "<< /Type /StructTreeRoot /K << /S /P /P 60 0 R /Pg 12 0 R /K 0 /Alt (value-2) >> >>",
      82: picture(2),
      83: ["/Type /Metadata /Subtype /XML", "<x>value-2</x>"],
      90: `<< ${information.join(" ")} >>`,
    },
    catalog,
  );
  const withInfo = (source: PdfObjects) =>
    new Uint8Array(
      Buffer.from(
        Buffer.from(createPdf(source))
          .toString("latin1")
          .replace("/Root 1 0 R", "/Root 1 0 R /Info 90 0 R"),
        "latin1",
      ),
    );
  const readInformation = (pdf: PDFDocument) =>
    (pdf.context.lookup(pdf.context.trailerInfo.Info) as PDFDict)
      .entries()
      .map(([key, value]) => `${key} ${value}`);
  const run = (pageNumbers: readonly number[]) =>
    organizePages({
      document: withInfo(objects),
      pages: pageNumbers.map((pageNumber) => ({ pageNumber, turn: 0 })),
      sourcePageCount: 3,
    });

  it("stays if it cannot describe deleted pages", async () => {
    const { document, hasLostTags } = await run([1, 3]);
    const pdf = await load(document);

    expect(findPagesWithContent(document)).toEqual([1, 3]);
    expect(hasLostTags).toBe(true);
    expect(readInformation(pdf)).toEqual(information);
    expect(pdf.catalog.keys().map(String).sort()).toEqual([
      "/Lang",
      "/PageLayout",
      "/Pages",
      "/Type",
      "/ViewerPreferences",
    ]);
  });

  it("all stays if every page does, except labels of positions", async () => {
    for (const [pageNumbers, hasLabels] of [
      [[1, 2, 3], true],
      [[3, 1, 2], false],
    ] as const) {
      const { document, hasLostTags } = await run(pageNumbers);
      const pdf = await load(document);
      const keys = pdf.catalog.keys().map(String);

      expect(hasLostTags).toBe(false);
      expect(keys).toContain("/StructTreeRoot");
      expect(keys).toContain("/Metadata");
      expect(keys).toContain("/Unknown");
      expect(keys.includes("/PageLabels")).toBe(hasLabels);
      expect(readInformation(pdf)).toEqual(information);
    }
  });
});

describe("digital signatures", () => {
  const signature =
    "<< /Type /Sig /Filter /Adobe.PPKLite /Contents <00> /ByteRange [0 1 2 3] >>";
  const signed = (page: number, entries: string) =>
    threePages(
      { [page]: "/Annots [41 0 R]" },
      {
        40: `<< /T (parent) /FT /Sig /Kids [41 0 R] ${entries} >>`,
        41: widget(page, "/Parent 40 0 R"),
        42: signature,
      },
      "/AcroForm << /Fields [40 0 R] /SigFlags 3 >>",
    );

  it("are reported as broken by any change", async () => {
    for (const pageNumbers of [[1, 2, 3], [3, 2, 1], [1, 3], [3]]) {
      expect(
        (await organize(signed(1, "/V 42 0 R"), pageNumbers))
          .hasBrokenSignature,
      ).toBe(true);
    }
  });

  it("are not reported if a field for one is still empty", async () => {
    expect((await organize(signed(1, ""), [1, 3])).hasBrokenSignature).toBe(
      false,
    );
    expect((await organize(threePages(), [1, 3])).hasBrokenSignature).toBe(
      false,
    );
  });
});
