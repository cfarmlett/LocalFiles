import { inflateSync } from "node:zlib";

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFPageLeaf,
  PDFPageTree,
  PDFRawStream,
  PDFRef,
  type PDFObject,
} from "pdf-lib";
import { describe, expect, it } from "vitest";

import { LocalPdfAdapter } from "./index";

/** PDF source text by object number. A stream is its dictionary and content. */
type PdfObjects = Readonly<
  Record<number, string | readonly [dictionary: string, content: string]>
>;

const adapter = new LocalPdfAdapter();

function createPdf(objects: PdfObjects): Uint8Array {
  const body = Object.entries(objects).map(([number, object]) => {
    const text =
      typeof object === "string"
        ? object
        : `<< ${object[0]} /Length ${object[1].length} >>\nstream\n${object[1]}\nendstream`;

    return `${number} 0 obj\n${text}\nendobj\n`;
  });

  return new Uint8Array(
    Buffer.from(
      `%PDF-1.7\n${body.join("")}trailer\n<< /Root 1 0 R >>\n%%EOF\n`,
      "latin1",
    ),
  );
}

type PageEntries = Readonly<Record<number, string>>;

/**
 * Three pages, objects 11 to 13, that show "body-1" to "body-3". Everything that
 * belongs to page 2 has a marker ending in "-2", and so on.
 */
function threePages(
  pageEntries: PageEntries = {},
  objects: PdfObjects = {},
  catalogEntries = "",
): PdfObjects {
  const pages = [1, 2, 3].map((page) => [
    [
      10 + page,
      `<< /Type /Page /Parent 2 0 R /Contents ${20 + page} 0 R ${pageEntries[page] ?? ""} >>`,
    ],
    [20 + page, ["", `BT /F1 18 Tf 40 200 Td (body-${page}) Tj ET`]],
  ]);

  return {
    1: `<< /Type /Catalog /Pages 2 0 R ${catalogEntries} >>`,
    2: `<< /Type /Pages /Count 3 /Kids [11 0 R 12 0 R 13 0 R]
          /MediaBox [0 0 300 300] /Resources << /Font << /F1 3 0 R >> >> >>`,
    3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...Object.fromEntries(pages.flat()),
    ...objects,
  };
}

const link = (entries: string) =>
  `<< /Type /Annot /Subtype /Link /Rect [40 190 200 220] ${entries} >>`;
const widget = (page: number, entries: string) =>
  `<< /Type /Annot /Subtype /Widget /Rect [40 90 200 120] /P ${10 + page} 0 R ${entries} >>`;
const form = (content: string, entries = ""): readonly [string, string] => [
  `/Type /XObject /Subtype /Form /BBox [0 0 100 50] ${entries}`,
  content,
];

/**
 * The bytes of a file with every stream decompressed. It does not use pdf-lib,
 * so it also finds what pdf-lib or a viewer would not show.
 */
function readRawContent(bytes: Uint8Array): string {
  const file = Buffer.from(bytes);
  const text = file.toString("latin1");
  const streams = [...text.matchAll(/(?<!end)stream\r?\n/g)].map((match) => {
    const start = match.index + match[0].length;

    try {
      return inflateSync(file.subarray(start)).toString("latin1");
    } catch {
      return "";
    }
  });

  return [text, ...streams].join("\n");
}

/** The pages whose content is anywhere in the file, shown or not. */
function findPagesWithContent(bytes: Uint8Array): number[] {
  const markers = readRawContent(bytes).matchAll(
    /(?:body|value|picture)-(\d)/g,
  );

  return [...new Set([...markers].map(([, page]) => Number(page)))].sort();
}

async function deletePage(
  objects: PdfObjects,
  pageNumber: number,
): Promise<Uint8Array> {
  return adapter.deletePages({
    document: createPdf(objects),
    pageNumbers: [pageNumber],
  });
}

async function splitPages(objects: PdfObjects): Promise<readonly Uint8Array[]> {
  return adapter.split({
    document: createPdf(objects),
    ranges: [1, 2, 3].map((page) => ({ start: page, end: page })),
  });
}

/** Loads a result and checks that it contains nothing unattached or missing. */
async function load(bytes: Uint8Array): Promise<PDFDocument> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const objects = new Map(pdf.context.enumerateIndirectObjects());
  const pageRefs = pdf.getPages().map(({ ref }) => ref);
  const checkReferences = (object: PDFObject): void => {
    if (object instanceof PDFRef) {
      expect(objects.has(object)).toBe(true);
    } else if (object instanceof PDFArray) {
      object.asArray().forEach(checkReferences);
    } else if (object instanceof PDFDict) {
      object.values().forEach(checkReferences);
    } else if (object instanceof PDFRawStream) {
      checkReferences(object.dict);
    }
  };

  for (const [ref, object] of objects) {
    checkReferences(object);

    if (object instanceof PDFPageLeaf) {
      expect(pageRefs).toContain(ref);
    } else if (object instanceof PDFPageTree) {
      expect(ref).toBe(pdf.catalog.get(PDFName.of("Pages")));
    }
  }

  return pdf;
}

function getAnnotations(pdf: PDFDocument, pageIndex: number): PDFDict[] {
  const annotations = pdf.getPage(pageIndex).node.Annots();

  return (annotations?.asArray() ?? []).map((annotation) =>
    pdf.context.lookup(annotation, PDFDict),
  );
}

/** Documents in which page 1 leads to page 2 in some way. */
const referencesToPage2: Record<string, PdfObjects> = {
  "a link": threePages(
    { 1: "/Annots [31 0 R]" },
    { 31: link("/Dest [12 0 R /Fit]") },
  ),
  "a link written inside the page": threePages({
    1: `/Annots [${link("/Dest [12 0 R /Fit]")}]`,
  }),
  "a link made of separate objects": threePages(
    { 1: "/Annots 30 0 R" },
    {
      30: "[31 0 R]",
      31: link("/A 32 0 R"),
      32: "<< /S /GoTo /D 33 0 R >>",
      33: "[12 0 R /XYZ 0 0 0]",
    },
  ),
  "a link by way of page 3": threePages(
    { 1: "/Annots [31 0 R]", 3: "/Annots [32 0 R]" },
    { 31: link("/Dest [13 0 R /Fit]"), 32: link("/Dest [12 0 R /Fit]") },
  ),
  "a follow-up action": threePages(
    { 1: "/Annots [31 0 R]" },
    {
      31: link(
        "/A << /S /URI /URI (https://example.test/) /Next << /S /GoTo /D [12 0 R /Fit] >> >>",
      ),
    },
  ),
  "a page action": threePages({
    1: "/AA << /O << /S /GoTo /D [12 0 R /Fit] >> >>",
  }),
  "a destination in the document structure": threePages(
    { 1: "/Annots [31 0 R]" },
    {
      31: link("/A << /S /GoTo /D [11 0 R /Fit] /SD [62 0 R /Fit] >>"),
      60: "<< /Type /StructTreeRoot /K 61 0 R >>",
      61: "<< /S /Document /P 60 0 R /K [62 0 R 63 0 R] >>",
      62: "<< /S /P /P 61 0 R /Pg 11 0 R /K 0 >>",
      63: "<< /S /P /P 61 0 R /Pg 12 0 R /K 0 /ActualText (value-2) >>",
    },
    "/StructTreeRoot 60 0 R",
  ),
  "an article": threePages(
    { 1: "/B [42 0 R]", 2: "/B [43 0 R]" },
    {
      41: "<< /Type /Thread /F 43 0 R /I << /Title (value-2) >> >>",
      42: "<< /T 41 0 R /N 43 0 R /V 43 0 R /P 11 0 R /R [0 0 9 9] >>",
      43: "<< /T 41 0 R /N 42 0 R /V 42 0 R /P 12 0 R /R [0 0 9 9] >>",
    },
    "/Threads [41 0 R]",
  ),
  "a document part": threePages(
    { 1: "/DPart 72 0 R", 2: "/DPart 73 0 R" },
    {
      70: "<< /Type /DPartRoot /DPartRootNode 71 0 R >>",
      71: "<< /Type /DPart /Parent 70 0 R /DParts [[72 0 R 73 0 R]] >>",
      72: "<< /Type /DPart /Parent 71 0 R /Start 11 0 R >>",
      73: "<< /Type /DPart /Parent 71 0 R /Start 12 0 R /DPM << /Name (value-2) >> >>",
    },
    "/DPartRoot 70 0 R",
  ),
  "an action on an annotation": threePages(
    { 1: "/Annots [31 0 R]", 2: "/Annots [32 0 R]" },
    {
      31: link("/A << /S /Hide /T [31 0 R 32 0 R] >>"),
      32: "<< /Type /Annot /Subtype /FreeText /Rect [0 0 9 9] /Contents (value-2) >>",
    },
  ),
  "a form field with parts on both pages": threePages(
    { 1: "/Annots [41 0 R]", 2: "/Annots [42 0 R]" },
    {
      40: "<< /FT /Tx /T (both) /V (shared) /Kids [41 0 R 42 0 R] >>",
      41: widget(1, "/Parent 40 0 R /AP << /N 51 0 R >>"),
      42: widget(2, "/Parent 40 0 R /AP << /N 52 0 R >>"),
      51: form("(value-1) Tj"),
      52: form("(value-2) Tj"),
    },
    "/AcroForm << /Fields [40 0 R] >>",
  ),
  "an action on a form field that no page shows": threePages(
    { 1: "/Annots [31 0 R]" },
    {
      31: link("/A << /S /ResetForm /Fields [40 0 R] >>"),
      40: "<< /FT /Tx /T (hidden) /V (value-2) >>",
    },
    "/AcroForm << /Fields [40 0 R] >>",
  ),
  "a signature of the whole document": threePages(
    { 1: "/Annots [41 0 R]" },
    {
      6: "<< /Type /Outlines /First 7 0 R /Last 7 0 R /Count 1 >>",
      7: "<< /Title (value-2) /Parent 6 0 R /Dest [12 0 R /Fit] >>",
      41: widget(1, "/FT /Sig /T (signature) /V 42 0 R"),
      42: `<< /Type /Sig /Filter /Adobe.PPKLite /Contents <00> /Reference
             [<< /Type /SigRef /TransformMethod /FieldMDP /Data 1 0 R >>] >>`,
    },
    "/AcroForm << /Fields [41 0 R] >> /Outlines 6 0 R",
  ),
};

describe("removed pages", () => {
  for (const [reference, objects] of Object.entries(referencesToPage2)) {
    it(`leave no content behind when kept pages have ${reference}`, async () => {
      expect(findPagesWithContent(createPdf(objects))).toEqual([1, 2, 3]);

      const deleted = await deletePage(objects, 2);
      const split = await splitPages(objects);

      expect(findPagesWithContent(deleted)).toEqual([1, 3]);
      expect(split.map(findPagesWithContent)).toEqual([[1], [2], [3]]);
      expect((await load(deleted)).getPageCount()).toBe(2);

      for (const output of split) {
        expect((await load(output)).getPageCount()).toBe(1);
      }
    });
  }

  it("leave no form fields behind, while kept fields stay whole", async () => {
    const output = await deletePage(
      threePages(
        { 1: "/Annots [41 0 R]", 2: "/Annots [43 0 R]" },
        {
          40: "<< /T (person) /Kids [41 0 R 42 0 R 44 0 R] >>",
          41: widget(1, "/Parent 40 0 R /FT /Tx /T (name) /V (value-1)"),
          42: "<< /Parent 40 0 R /FT /Tx /T (number) /V (value-2) /Kids [43 0 R] >>",
          43: widget(2, "/Parent 42 0 R"),
          44: "<< /Parent 40 0 R /FT /Tx /T (nowhere) /V (value-2) >>",
        },
        "/AcroForm << /Fields [40 0 R] >>",
      ),
      2,
    );
    const pdf = await load(output);
    const [field] = getAnnotations(pdf, 0);
    const parent = field.lookup(PDFName.of("Parent"), PDFDict);

    expect(findPagesWithContent(output)).toEqual([1, 3]);
    expect(field.get(PDFName.of("P"))).toBe(pdf.getPage(0).ref);
    expect(String(field.get(PDFName.of("V")))).toBe("(value-1)");
    expect(String(parent.get(PDFName.of("T")))).toBe("(person)");
    expect(parent.lookup(PDFName.of("Kids"), PDFArray).asArray()).toEqual(
      pdf.getPage(0).node.Annots()?.asArray(),
    );
  });

  it("leave no content behind when an annotation is damaged", async () => {
    const output = await deletePage(
      threePages(
        { 1: "/Annots [31 0 R 32 0 R]" },
        {
          31: link("/Parent 12 0 R /P 12 0 R /Dest [12 0 R]"),
          32: link("/Parent 2 0 R"),
        },
      ),
      2,
    );

    expect(findPagesWithContent(output)).toEqual([1, 3]);
    expect(getAnnotations(await load(output), 0)).toHaveLength(2);
  });

  it("leave no content behind in a file that already hid it", async () => {
    // As in files made by 1.5.0: page 9 is linked to but is not in the page tree.
    const output = await deletePage(
      threePages(
        { 1: "/Annots [31 0 R]" },
        {
          9: "<< /Type /Page /Contents 29 0 R /MediaBox [0 0 9 9] >>",
          29: ["", "(body-9) Tj"],
          31: link("/P 9 0 R /Dest [9 0 R /Fit]"),
        },
      ),
      2,
    );

    expect(findPagesWithContent(output)).toEqual([1, 3]);
    expect(getAnnotations(await load(output), 0)).toHaveLength(1);
  });
});

describe("links on kept pages", () => {
  const objects = threePages(
    {
      1: "/Annots [31 0 R 32 0 R 33 0 R 34 0 R]",
      3: "/Annots [35 0 R]",
    },
    {
      31: link("/Contents (kept) /A << /S /GoTo /D [13 0 R /Fit] >>"),
      32: link("/Contents (removed) /A << /S /GoTo /D [12 0 R /Fit] >>"),
      33: link("/Contents (web) /A << /S /URI /URI (https://example.test/) >>"),
      34: link(
        "/Contents (file) /A << /S /GoToR /F (other.pdf) /D [1 /Fit] >>",
      ),
      35: link("/Dest [11 0 R /XYZ 10 20 0]"),
    },
  );

  it("still lead to pages that are kept", async () => {
    const pdf = await load(await deletePage(objects, 2));
    const [first, , web, file] = getAnnotations(pdf, 0);
    const [back] = getAnnotations(pdf, 1);
    const action = first.lookup(PDFName.of("A"), PDFDict);

    expect(action.lookup(PDFName.of("D"), PDFArray).get(0)).toBe(
      pdf.getPage(1).ref,
    );
    expect(back.lookup(PDFName.of("Dest"), PDFArray).toString()).toBe(
      `[ ${pdf.getPage(0).ref.toString()} /XYZ 10 20 0 ]`,
    );
    expect(String(web.get(PDFName.of("A")))).toContain("https://example.test/");
    expect(String(file.get(PDFName.of("A")))).toContain("[ 1 /Fit ]");
  });

  it("stay on the page but lead nowhere if their page is removed", async () => {
    const deleted = await load(await deletePage(objects, 2));
    const [split] = await splitPages(objects);
    const dead = getAnnotations(deleted, 0)[1];

    expect(String(dead.get(PDFName.of("Contents")))).toBe("(removed)");
    expect(dead.has(PDFName.of("A"))).toBe(false);
    expect(
      getAnnotations(await load(split), 0).map((annotation) =>
        annotation.has(PDFName.of("A")),
      ),
    ).toEqual([false, false, true, true]);
  });

  it("do not limit how long a linked document can be", async () => {
    const pageCount = 1000;
    const pages = Array.from({ length: pageCount }, (_, index) => index + 10);
    const output = await adapter.deletePages({
      document: createPdf({
        1: "<< /Type /Catalog /Pages 2 0 R >>",
        2: `<< /Type /Pages /Count ${pageCount} /MediaBox [0 0 9 9]
              /Kids [${pages.map((page) => `${page} 0 R`).join(" ")}] >>`,
        ...Object.fromEntries(
          pages.map((page) => [
            page,
            `<< /Type /Page /Parent 2 0 R /Annots [${link(`/Dest [${page + 1} 0 R /Fit]`)}] >>`,
          ]),
        ),
      }),
      pageNumbers: [1],
    });

    expect((await adapter.readMetadata(output)).pageCount).toBe(pageCount - 1);
  }, 20_000);
});

describe("resources shared between pages", () => {
  const picture = (page: number): readonly [string, string] => [
    "/Type /XObject /Subtype /Image /Width 9 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /DCTDecode",
    `picture-${page}`,
  ];
  /** Every page uses one resource dictionary, as some PDF software writes it. */
  const sharedResources = (
    contents: readonly [string, string, string],
    resources = "",
    objects: PdfObjects = {},
  ) =>
    threePages(
      {
        1: "/Resources 4 0 R",
        2: "/Resources 4 0 R",
        3: "/Resources 4 0 R",
      },
      {
        4: `<< /Font << /F1 3 0 R /F2 5 0 R >> /XObject << /Im1 81 0 R /Im2 82 0 R /Im3 83 0 R ${resources} >> >>`,
        21: ["", contents[0]],
        22: ["", contents[1]],
        23: ["", contents[2]],
        81: picture(1),
        82: picture(2),
        83: picture(3),
        ...objects,
      },
    );

  it("keep only the pictures that kept pages draw", async () => {
    const objects = sharedResources(["/Im1 Do", "/Im2 Do", "q/Im3 Do Q"]);
    const output = await deletePage(objects, 2);
    const pictures = (await load(output))
      .getPages()
      .map(({ node }) =>
        node.Resources()?.lookup(PDFName.of("XObject"), PDFDict).keys().join(),
      );

    expect(findPagesWithContent(output)).toEqual([1, 3]);
    expect((await splitPages(objects)).map(findPagesWithContent)).toEqual([
      [1],
      [2],
      [3],
    ]);
    expect(pictures).toEqual(["/Im1", "/Im3"]);
    expect(readRawContent(output)).toContain("/Helvetica");
  });

  it("are found when every page inherits them", async () => {
    const { 2: pageTree, ...objects } = sharedResources([
      "/Im1 Do",
      "/Im2 Do",
      "/Im3 Do",
    ]);
    const inherited = Object.fromEntries(
      Object.entries(objects).map(([number, object]) => [
        number,
        typeof object === "string" && object.includes("/Type /Page")
          ? object.replace("/Resources 4 0 R", "")
          : object,
      ]),
    );
    const output = await deletePage(
      {
        ...inherited,
        2: String(pageTree).replace(/\/Resources .*$/s, "/Resources 4 0 R >>"),
      },
      2,
    );

    expect(findPagesWithContent(output)).toEqual([1, 3]);
  });

  it("keep what a kept page draws indirectly", async () => {
    // Fm1 and the font F2 have no resources of their own and so use those of the
    // page. Fm2 uses the shared list itself. Im#33 and Im#6b are other ways to
    // write Im3 and Imk.
    const objects = sharedResources(
      ["/Fm1 Do /Fm2 Do /F2 9 Tf (a) Tj /Im#6b Do", "/Im2 Do /Im4 Do", ""],
      "/Fm1 85 0 R /Fm2 86 0 R /Im4 84 0 R /Im5 87 0 R /Imk 88 0 R",
      {
        5: `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1]
               /FontMatrix [1 0 0 1 0 0] /CharProcs << /a 6 0 R >> >>`,
        6: ["", "/Im5 Do"],
        84: picture(4),
        85: form("/Im1 Do"),
        86: form("/Im#33 Do", "/Resources 4 0 R"),
        87: picture(5),
        88: picture(6),
      },
    );
    const [first] = await splitPages(objects);

    expect(findPagesWithContent(first)).toEqual([1, 3, 5, 6]);
    await load(first);
  });

  it("are reduced in fonts that draw their own characters", async () => {
    const objects = sharedResources(["/F2 9 Tf (a) Tj", "/Im2 Do", ""], "", {
      5: `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /Resources 4 0 R
             /FontMatrix [1 0 0 1 0 0] /CharProcs << /a 6 0 R >> >>`,
      6: ["", "/Im1 Do"],
    });
    const [first] = await splitPages(objects);

    expect(findPagesWithContent(first)).toEqual([1]);
  });

  it("stay complete when it is unclear what a kept page draws", async () => {
    for (const encoding of [
      "/Filter /Unknown",
      "/Filter /FlateDecode",
      "/DecodeParms << /Predictor 12 >>",
      "/DecodeParms [null << /Predictor 15 >>]",
    ]) {
      const objects = sharedResources(["", "/Im2 Do", "/Im3 Do"], "", {
        21: [encoding, "unreadable"],
      });
      const [first] = await splitPages(objects);

      expect(findPagesWithContent(first)).toEqual([1, 2, 3]);
    }
  });

  it("are reduced when a kept page has an empty content stream", async () => {
    const objects = sharedResources(["/Im1 Do", "/Im2 Do", ""], "", {
      11: `<< /Type /Page /Parent 2 0 R /Resources 4 0 R
              /Contents [21 0 R 24 0 R] >>`,
      24: ["/Filter /FlateDecode", ""],
    });
    const [first] = await splitPages(objects);

    expect(findPagesWithContent(first)).toEqual([1]);
  });

  it("keep only the patterns, effects, and labels that kept pages use", async () => {
    const resources = [1, 2, 3].map((page) => [
      `/P${page} 9${page} 0 R`,
      `/G${page} << /SMask << /S /Alpha /G 9${page + 3} 0 R >> >>`,
      `/L${page} << /ActualText (value-${page}) >>`,
    ]);
    const list = (index: number) =>
      resources.map((entries) => entries[index]).join(" ");
    const objects = threePages(
      {},
      {
        2: `<< /Type /Pages /Count 3 /Kids [11 0 R 12 0 R 13 0 R]
              /MediaBox [0 0 300 300] /Resources << /Pattern << ${list(0)} >>
              /ExtGState << ${list(1)} >> /Properties << ${list(2)} >> >> >>`,
        ...Object.fromEntries(
          [1, 2, 3].flatMap((page) => [
            [
              20 + page,
              ["", `/P${page} scn /G${page} gs /Span /L${page} BDC EMC`],
            ],
            [90 + page, ["/PatternType 1", `(body-${page}) Tj`]],
            [93 + page, form(`(picture-${page}) Tj`)],
          ]),
        ),
      },
    );

    for (const [index, output] of (await splitPages(objects)).entries()) {
      const content = readRawContent(output);

      expect(findPagesWithContent(output)).toEqual([index + 1]);
      expect(content).toContain(`body-${index + 1}`);
      expect(content).toContain(`picture-${index + 1}`);
      expect(content).toContain(`value-${index + 1}`);
    }
  });

  it("are left alone when removed pages do not share them", async () => {
    const objects = threePages(
      { 1: "/Resources << /XObject << /Im1 81 0 R /Unused 83 0 R >> >>" },
      { 21: ["", "/Im1 Do"], 81: picture(1), 83: picture(3) },
    );
    const [first] = await splitPages(objects);

    expect(findPagesWithContent(first)).toEqual([1, 3]);
  });
});

describe("kept pages", () => {
  it("keep what they inherit and their other entries", async () => {
    const objects = threePages(
      { 3: "/Rotate 90 /UserUnit 2 /Contents [23 0 R 24 0 R]" },
      { 24: ["", "(body-3 continued) Tj"] },
    );
    const [, , third] = await splitPages(objects);
    const page = (await load(third)).getPage(0);

    expect(page.getSize()).toEqual({ height: 300, width: 300 });
    expect(page.getRotation().angle).toBe(90);
    expect(String(page.node.get(PDFName.of("UserUnit")))).toBe("2");
    expect(page.node.Resources()?.has(PDFName.of("Font"))).toBe(true);
    expect(readRawContent(third)).toContain("(body-3 continued)");
  });

  it("may be one page that the document lists twice", async () => {
    const objects = threePages({}, { 13: "null" });
    const output = await adapter.deletePages({
      document: createPdf({
        ...objects,
        2: String(objects[2]).replace("13 0 R", "11 0 R"),
      }),
      pageNumbers: [2],
    });
    const pdf = await load(output);

    expect(new Set(pdf.getPages().map(({ ref }) => ref)).size).toBe(2);
    expect(findPagesWithContent(output)).toEqual([1]);
  });
});
