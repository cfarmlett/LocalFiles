import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

import { LocalPdfAdapter, PdfProcessingError } from "./index";
import { organizePages } from "./organize";
import {
  createPdf,
  findContent,
  findPagesWithContent,
  form,
  link,
  load,
  picture,
  readRawContent,
  sharedResources,
  threePages,
  unparsed,
  widget,
  type PdfObjects,
} from "./testing/markedPdf";

const adapter = new LocalPdfAdapter();

/** Deletes pages as Organize Pages does. */
async function deletePages(
  document: Uint8Array,
  pageCount: number,
  pageNumbers: readonly number[],
): Promise<Uint8Array> {
  const result = await organizePages({
    document,
    pages: Array.from({ length: pageCount }, (_, index) => index + 1)
      .filter((pageNumber) => !pageNumbers.includes(pageNumber))
      .map((pageNumber) => ({ pageNumber, turn: 0 })),
    sourcePageCount: pageCount,
  });

  return result.document;
}

async function deletePage(
  objects: PdfObjects,
  pageNumber: number,
): Promise<Uint8Array> {
  return deletePages(createPdf(objects), 3, [pageNumber]);
}

async function splitPages(objects: PdfObjects): Promise<readonly Uint8Array[]> {
  return adapter.split({
    document: createPdf(objects),
    ranges: [1, 2, 3].map((page) => ({ start: page, end: page })),
  });
}

/** The first page has its content in several streams. All pages share one list. */
function inParts(content: string, ...parts: readonly string[]): PdfObjects {
  const refs = parts.map((_, index) => `${24 + index} 0 R`).join(" ");

  return sharedResources([content, "/Im2 Do", "/Im3 Do"], "", {
    11: `<< /Type /Page /Parent 2 0 R /Resources 4 0 R /Contents [21 0 R ${refs}] >>`,
    ...Object.fromEntries(
      parts.map((part, index) => [24 + index, ["", part]] as const),
    ),
  });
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
    const output = await deletePages(
      createPdf({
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
      pageCount,
      [1],
    );

    expect((await adapter.readMetadata(output)).pageCount).toBe(pageCount - 1);
  }, 20_000);
});

describe("resources shared between pages", () => {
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
    expect(pictures).toEqual(["/Im1,/Im3", "/Im1,/Im3"]);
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

  it("are reduced when a kept page has an empty content stream", async () => {
    const objects = sharedResources(["/Im1 Do", "/Im2 Do", ""], "", {
      11: `<< /Type /Page /Parent 2 0 R /Resources 4 0 R
              /Contents [21 0 R 24 0 R] >>`,
      24: ["/Filter /FlateDecode", ""],
    });
    const [first] = await splitPages(objects);

    expect(findPagesWithContent(first)).toEqual([1]);
  });

  it("keep only the patterns, effects, shadings, and labels that kept pages use", async () => {
    const resources = [1, 2, 3].map((page) => [
      `/P${page} 9${page} 0 R`,
      `/G${page} << /SMask << /S /Alpha /G 9${page + 3} 0 R >> >>`,
      `/L${page} << /ActualText (value-${page}) >>`,
      `/S${page} << /ShadingType 1 /Function << /Title (picture-${page}) >> >>`,
    ]);
    const list = (index: number) =>
      resources.map((entries) => entries[index]).join(" ");
    const objects = threePages(
      {},
      {
        2: `<< /Type /Pages /Count 3 /Kids [11 0 R 12 0 R 13 0 R]
              /MediaBox [0 0 300 300] /Resources << /Pattern << ${list(0)} >>
              /ExtGState << ${list(1)} >> /Properties << ${list(2)} >>
              /Shading << ${list(3)} >> >> >>`,
        ...Object.fromEntries(
          [1, 2, 3].flatMap((page) => [
            [
              20 + page,
              [
                "",
                page === 1
                  ? "/P1 scn /G1 gs /S1 sh /Span /L1 BDC EMC"
                  : `/P${page} SCN /G${page} gs /S${page} sh /Span /L${page} DP`,
              ],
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
      expect(content).toContain(`(picture-${index + 1}) Tj`);
      expect(content).toContain(`/Title (picture-${index + 1})`);
      expect(content).toContain(`value-${index + 1}`);
    }
  });

  it("are left out when each page has a copy of the list", async () => {
    // The entries differ, but what they refer to is shared.
    const list = resourceList(
      ...[1, 2, 3].flatMap((page) => [
        ["XObject", `/Im${page} ${80 + page} 0 R`] as const,
        [
          "ExtGState",
          `/G${page} << /SMask << /S /Alpha /G ${90 + page} 0 R >> >>`,
        ] as const,
        ["Properties", `/L${page} << /ActualText (value-${page}) >>`] as const,
      ]),
    );
    const outputs = await splitPages(
      threePages(
        {
          1: `/Resources ${list}`,
          2: `/Resources ${list}`,
          3: `/Resources ${list}`,
        },
        {
          21: ["", "/Im1 Do /G1 gs /Span /L1 BDC EMC"],
          22: ["", "/Im2 Do /G2 gs /Span /L2 BDC EMC"],
          23: ["", "/Im3 Do /G3 gs /Span /L3 BDC EMC"],
          81: picture(1),
          82: picture(2),
          83: picture(3),
          91: form("(body-1) Tj"),
          92: form("(body-2) Tj"),
          93: form("(body-3) Tj"),
        },
      ),
    );

    expect(outputs.map(findContent)).toEqual([
      ["body-1", "picture-1", "value-1"],
      ["body-2", "picture-2", "value-2"],
      ["body-3", "picture-3", "value-3"],
    ]);
  });
});

/** A resource dictionary with the given entries, such as `["Font", "/F1 3 0 R"]`. */
function resourceList(
  ...entries: readonly (readonly [category: string, entry: string])[]
): string {
  const categories = [...new Set(entries.map(([category]) => category))];

  return `<< ${categories
    .map(
      (category) =>
        `/${category} << ${entries
          .filter(([other]) => other === category)
          .map(([, entry]) => entry)
          .join(" ")} >>`,
    )
    .join(" ")} >>`;
}

/** The entries of a pattern with colors. Some viewers show nothing without them. */
const tiling =
  "/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 9 9] /XStep 9 /YStep 9";

type Drawing = Readonly<{
  /** Its entry in a resource dictionary. */
  entry: readonly [category: string, entry: string];
  draw: string;
  objects: PdfObjects;
}>;

/** Everything other than a page that has content of its own. */
const drawings: Record<
  string,
  (number: number, content: string, resources: string) => Drawing
> = {
  "a form": (number, content, resources) => ({
    draw: `/D${number} Do`,
    entry: ["XObject", `/D${number} ${number} 0 R`],
    objects: { [number]: form(content, resources) },
  }),
  "a pattern": (number, content, resources) => ({
    draw: `/Pattern cs /D${number} scn 0 0 9 9 re f`,
    entry: ["Pattern", `/D${number} ${number} 0 R`],
    objects: { [number]: [`${tiling} ${resources}`, content] },
  }),
  "a font that draws its characters": (number, content, resources) => ({
    draw: `BT /D${number} -12.5 Tf (a) Tj ET`,
    entry: ["Font", `/D${number} ${number} 0 R`],
    objects: {
      [number]: `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] ${resources}
        /FontMatrix [1 0 0 1 0 0] /CharProcs << /a ${number + 100} 0 R >> >>`,
      [number + 100]: ["", content],
    },
  }),
  "a mask": (number, content, resources) => ({
    draw: `/D${number} gs 0 0 9 9 re f`,
    entry: [
      "ExtGState",
      `/D${number} << /SMask << /S /Alpha /G ${number} 0 R >> >>`,
    ],
    objects: { [number]: form(content, resources) },
  }),
};

const stamp = (appearance: string) =>
  `<< /Type /Annot /Subtype /Stamp /Rect [0 0 99 99] /AP << /N ${appearance} >> >>`;

describe("resources shared below the pages", () => {
  /** One list that has a picture and a form with text for every page. */
  const sharedList: PdfObjects = {
    4: resourceList(
      ...[1, 2, 3].flatMap((page) => [
        ["XObject", `/Im${page} ${80 + page} 0 R`] as const,
        ["XObject", `/Tx${page} ${83 + page} 0 R`] as const,
      ]),
    ),
    81: picture(1),
    82: picture(2),
    83: picture(3),
    84: form("(value-1) Tj"),
    85: form("(value-2) Tj"),
    86: form("(value-3) Tj"),
  };

  async function expectOnlyOwnContent(objects: PdfObjects) {
    const deleted = await deletePage(objects, 2);
    const split = await splitPages(objects);

    expect(findContent(deleted)).toEqual([
      "picture-1",
      "picture-3",
      "value-1",
      "value-3",
    ]);
    expect(split.map(findContent)).toEqual([
      ["picture-1", "value-1"],
      ["picture-2", "value-2"],
      ["picture-3", "value-3"],
    ]);
    await Promise.all([deleted, ...split].map(load));
  }

  for (const [kind, create] of Object.entries(drawings)) {
    it(`leave out what other pages draw with ${kind}`, async () => {
      const [first, second, third] = [1, 2, 3].map((page) =>
        create(90 + page, `/Im${page} Do /Tx${page} Do`, "/Resources 4 0 R"),
      );

      await expectOnlyOwnContent(
        threePages(
          {
            1: `/Resources ${resourceList(first.entry)}`,
            2: `/Resources ${resourceList(second.entry)}`,
            3: `/Resources ${resourceList(third.entry)}`,
          },
          {
            ...sharedList,
            ...first.objects,
            ...second.objects,
            ...third.objects,
            21: ["", first.draw],
            22: ["", second.draw],
            23: ["", third.draw],
          },
        ),
      );
    });
  }

  it("leave out what annotations of other pages draw", async () => {
    await expectOnlyOwnContent(
      threePages(
        {
          1: "/Annots [31 0 R]",
          2: "/Annots [32 0 R]",
          3: `/Annots [${stamp("93 0 R")}]`,
        },
        {
          ...sharedList,
          21: ["", ""],
          22: ["", ""],
          23: ["", ""],
          31: stamp("91 0 R"),
          32: stamp("<< /On 92 0 R /Off 94 0 R >>"),
          91: form("/Im1 Do /Tx1 Do", "/Resources 4 0 R"),
          92: form("/Im2 Do /Tx2 Do", "/Resources 4 0 R"),
          93: form("/Im3 Do /Tx3 Do", "/Resources 4 0 R"),
          94: form("", "/Resources 4 0 R"),
        },
      ),
    );
  });

  it("leave out a font that draws what only another page shows", async () => {
    const font = drawings["a font that draws its characters"](
      5,
      "/Im2 Do (value-2) Tj",
      "/Resources 4 0 R",
    );
    const outputs = await splitPages(
      sharedResources(
        ["/Im1 Do", "/F2 9 Tf (a) Tj", "/Im3 Do"],
        "",
        font.objects,
      ),
    );

    expect(outputs.map(findPagesWithContent)).toEqual([[1], [2], [3]]);
  });

  it("are found by what uses a name and where it is looked up", async () => {
    // Page 1 uses the names Im2 and Im3 as well, but not for the pictures of
    // pages 2 and 3: one is a comment, one a font, one is in a list of its own.
    const [first] = await splitPages(
      sharedResources(
        ["/Im1 % (/Im2\nDo /Im3 9 Tf (a) Tj /Fm1 Do", "/Im2 Do", "/Im3 Do"],
        "/Fm1 91 0 R",
        {
          91: form("/Im2 Do", "/Resources << /XObject << /Im2 84 0 R >> >>"),
          84: picture(4),
        },
      ),
    );

    expect(findPagesWithContent(first)).toEqual([1, 4]);
  });

  it.each([
    ["text", "(C/Im2 Document) Tj"],
    ["text with parentheses", String.raw`(a (b /Im2 Do) c \) /Im2 Do) Tj`],
    ["text in an array", "[(/Im2 Do) -20 (more)] TJ"],
    ["text as codes", "<2F496D3220446F> Tj"],
    ["a comment", "% /Im2 Do\n"],
    ["a comment that ends with a carriage return", "% /Im2 Do\r"],
    ["a list of properties", "/Span << /A /Im2 /B (/Im2 Do) >> BDC EMC"],
    ["an inline image", "BI /W 8 /H 1 /BPC 8 /CS /G ID /Im2 Do \nEI"],
    [
      "an inline image, as text with what looks like its end and another image",
      "BI /W 20 /H 1 /BPC 8 /CS /G /F /A85 ID AAAEI/Im2 Do BI /W 1 /H 1 ID AAAA~>\nEI",
    ],
  ])("are left out if only %s looks like their use", async (_, content) => {
    const objects = sharedResources([
      `BT /F1 9 Tf ${content} ET /Im1 Do`,
      "/Im2 Do",
      "/Im3 Do",
    ]);
    const [first] = await splitPages(objects);
    const organized = await deletePages(createPdf(objects), 3, [2]);

    expect(findPagesWithContent(first)).toEqual([1]);
    expect(findPagesWithContent(organized)).toEqual([1, 3]);
    // The text itself, or what looks like it, is part of the kept page.
    expect(readRawContent(first)).toContain(content);
  });

  it("are found when operators are not separated", async () => {
    // This is invalid, but some viewers accept it.
    const [first] = await splitPages(
      sharedResources(["q/Im1 DoQ", "/Im2 Do", "/Im3 Do"]),
    );

    expect(findPagesWithContent(first)).toEqual([1]);
  });

  it("are left out when a list or a drawing contains itself", async () => {
    const objects = sharedResources(
      ["/Fm1 Do", "/Im2 Do", "/Im3 Do"],
      "/Fm1 91 0 R",
      { 91: form("/Im1 Do /Fm1 Do", "/Resources 4 0 R") },
    );
    const outputs = await splitPages({
      ...objects,
      4: String(objects[4]).replace(/>>$/, "/ColorSpace 7 0 R /Self 4 0 R >>"),
      7: "<< /C1 [/Pattern /DeviceRGB] >>",
    });

    expect(outputs.map(findPagesWithContent)).toEqual([[1], [2], [3]]);
    expect(readRawContent(outputs[0])).toContain("/C1");
  });

  it.each([
    ["within a command", ["q /Im1", "Do Q"]],
    ["within a list", ["/Im1 Do [(a)", "(b)] TJ"]],
    ["within text", ["(C/Im2 ", "Do) Tj /Im1 Do"]],
    ["without spaces between them", ["q", "/Im1 Do", "Q q", "Q"]],
    ["with a comment that ends", ["% /Im2 Do", "\n/Im1 Do"]],
  ])(
    "are found when a page's content is in parts, %s",
    async (_, [content, ...parts]) => {
      const objects = inParts(content, ...parts);
      const [first] = await splitPages(objects);

      expect(findPagesWithContent(first)).toEqual([1]);
      expect(findPagesWithContent(await deletePage(objects, 2))).toEqual([
        1, 3,
      ]);
    },
  );

  it("are kept where only some viewers go on with a comment", async () => {
    // PDF.js takes the use as part of the text. The others show the picture.
    const objects = inParts("% page", "(a\n/Im1 Do % ) Tj");
    const [first] = await splitPages(objects);

    expect(findPagesWithContent(first)).toEqual([1]);
    expect(findPagesWithContent(await deletePage(objects, 2))).toEqual([1, 3]);
  });
});

describe("what a kept page draws indirectly", () => {
  /** Page 1 has only what `drawing` needs from the list that pages share. */
  async function expectPictureOfPage1(
    drawing: Drawing,
    objects: PdfObjects = {},
  ) {
    const [first] = await splitPages({
      ...sharedResources([drawing.draw, "/Im2 Do", "/Im3 Do"]),
      ...drawing.objects,
      ...objects,
      4: resourceList(
        drawing.entry,
        ["XObject", "/Im1 81 0 R /Im2 82 0 R /Im3 83 0 R"],
        ["Font", "/F1 3 0 R"],
      ),
    });

    expect(findContent(first)).toEqual(["picture-1"]);
    await load(first);
  }

  // What is missing here, viewers look up in the resources of the page.
  for (const [completeness, resources] of [
    ["no resources", ""],
    ["empty resources", "/Resources << >>"],
    ["incomplete resources", "/Resources << /Font << /F1 3 0 R >> >>"],
  ]) {
    for (const [kind, create] of Object.entries(drawings)) {
      it(`stays when ${kind} has ${completeness}`, async () => {
        await expectPictureOfPage1(create(91, "/Im1 Do", resources));
      });

      it(`stays when a form in ${kind} has ${completeness}`, async () => {
        await expectPictureOfPage1(
          create(91, "/Fm1 Do", "/Resources << /XObject << /Fm1 95 0 R >> >>"),
          { 95: form("/Im1 Do", resources) },
        );
      });
    }

    it(`stays when an annotation has ${completeness}`, async () => {
      const outputs = await splitPages(
        sharedResources(["", "", "/Im3 Do"], "", {
          11: "<< /Type /Page /Parent 2 0 R /Resources 4 0 R /Annots [31 0 R] >>",
          12: `<< /Type /Page /Parent 2 0 R /Resources 4 0 R
                  /Annots [${stamp("<< /On 92 0 R >>")}] >>`,
          31: stamp("91 0 R"),
          91: form("/Im1 Do", resources),
          92: form("/Im2 Do", resources),
        }),
      );

      expect(outputs.map(findPagesWithContent)).toEqual([[1], [2], [3]]);
    });
  }
});

describe("what a drawing looks up in the drawing around it", () => {
  // The font is in the list of the page, and its picture in that of a stamp.
  for (const [order, stamps] of [
    ["first", stamp("91 0 R")],
    ["later", `${stamp("91 0 R")} ${stamp("92 0 R")}`],
  ]) {
    it(`stays when it is found ${order}`, async () => {
      const [first] = await splitPages(
        threePages(
          { 1: `/Resources << /Font << /F2 5 0 R >> >> /Annots [${stamps}]` },
          {
            ...drawings["a font that draws its characters"](5, "/Im1 Do", "")
              .objects,
            21: ["", ""],
            81: picture(1),
            82: picture(2),
            91: form(
              "/F2 9 Tf (a) Tj",
              "/Resources << /XObject << /Im1 81 0 R /Im2 82 0 R >> >>",
            ),
            92: form("/F2 9 Tf (a) Tj"),
          },
        ),
      );

      expect(findContent(first)).toEqual(["picture-1"]);
    });
  }
});

describe("names that the list of a drawing lacks", () => {
  it("are found in a list around it that is followed later", async () => {
    // Only the last form has a list with the picture. It draws the second form,
    // which draws the first. Page 1 also draws those two by themselves.
    const [first] = await splitPages(
      threePages(
        {
          1: "/Resources << /XObject << /Fm1 91 0 R /Fm2 92 0 R /Fm3 93 0 R >> >>",
        },
        {
          21: ["", "/Fm1 Do /Fm2 Do /Fm3 Do"],
          81: picture(1),
          91: form("/Im1 Do"),
          92: form("/Fm1 Do"),
          93: form(
            "/Fm2 Do",
            "/Resources << /XObject << /Fm2 92 0 R /Im1 81 0 R >> >>",
          ),
        },
      ),
    );

    expect(findContent(first)).toEqual(["picture-1"]);
  });

  it("include those that it has without a value", async () => {
    // Object 80 is missing.
    const [first] = await splitPages(
      sharedResources(["/Fm1 Do", "/Im2 Do", "/Im3 Do"], "/Fm1 91 0 R", {
        91: form("/Im1 Do", "/Resources << /XObject << /Im1 80 0 R >> >>"),
      }),
    );

    expect(findContent(first)).toEqual(["picture-1"]);
  });
});

/** What page 1 sets before it paints a form, by its own list. */
const setBeforeForm = {
  "a pattern": {
    dictionary: tiling,
    entry: "/Pattern << /P1 92 0 R >>",
    set: "/Pattern cs /P1 scn",
  },
  "a mask": {
    dictionary: "/Type /XObject /Subtype /Form /BBox [0 0 100 50]",
    entry: "/ExtGState << /G1 << /SMask << /S /Alpha /G 92 0 R >> >> >>",
    set: "/G1 gs",
  },
};

for (const [kind, { dictionary, entry, set }] of Object.entries(
  setBeforeForm,
)) {
  describe(`${kind} that relies on the lists of the page`, () => {
    /** Page 1 paints a form with something whose list lacks the names it uses. */
    const paintedForm = (formPictures: string, page2 = "/Im3 Do") =>
      threePages(
        {
          1: `/Resources << ${entry} /XObject << /Fm1 91 0 R /Im4 84 0 R >> >>`,
          2: "/Resources 4 0 R",
        },
        {
          4: `<< /XObject << /Im3 83 0 R ${formPictures} >> >>`,
          21: ["", `${set} /Fm1 Do`],
          22: ["", page2],
          81: picture(1),
          82: picture(2),
          83: picture(3),
          84: picture(4),
          91: form("0 0 9 9 re f", "/Resources 4 0 R"),
          92: [`${dictionary} /Resources << >>`, "/Im4 Do /Im1 Do /Im2 Do"],
        },
      );

    it("keeps all it might show, wherever it is painted", async () => {
      const objects = paintedForm("/Im1 81 0 R /Im2 82 0 R");
      // The same, but it shows a form that uses the names.
      const objectsWithForm = {
        ...objects,
        92: [
          `${dictionary} /Resources << /XObject << /Fm3 93 0 R >> >>`,
          "/Fm3 Do",
        ] as const,
        93: form("/Im4 Do /Im1 Do /Im2 Do"),
      };

      for (const document of [objects, objectsWithForm]) {
        const [first] = await splitPages(document);

        expect(findContent(first)).toEqual([
          "picture-1",
          "picture-2",
          "picture-4",
        ]);
      }
    });

    it("is refused if a removed page has what it might show", async () => {
      const objects = paintedForm("/Im1 81 0 R /Im2 82 0 R", "/Im2 Do");

      await expect(deletePage(objects, 2)).rejects.toMatchObject({
        code: "inseparable-pages",
      });
    });

    it("is refused if it cannot be parsed and might show the same", async () => {
      const objects = {
        ...paintedForm("/Im1 81 0 R"),
        92: unparsed([dictionary, "/Im1 Do"]),
      };

      await expect(deletePage(objects, 2)).rejects.toMatchObject({
        code: "inseparable-pages",
      });
    });
  });
}

describe("patterns that pages share", () => {
  const paint = "0 0 9 9 re f";
  const colorless = tiling.replace("PaintType 1", "PaintType 2");
  const colorSpaces = `/ColorSpace << /C1 [/Pattern /DeviceRGB] /C2 [/Pattern /DeviceGray]
    /C3 [/Pattern /DeviceCMYK] /C4 [/Pattern] >>`;
  const patterns = "/P1 91 0 R /P2 92 0 R /P3 93 0 R /P4 94 0 R /P5 95 0 R";
  const list = `<< /Pattern << ${patterns} >> /Font << /F1 3 0 R /F2 5 0 R >> ${colorSpaces} >>`;
  const objects: PdfObjects = {
    4: list,
    // Page 2 shows all patterns, each in the usual way.
    22: [
      "",
      `/Pattern cs /P1 scn ${paint} /C1 cs 1 0 0 /P2 scn ${paint}
       /Pattern cs /P3 scn ${paint} /P4 scn ${paint} /P5 scn ${paint}`,
    ],
    91: [`${tiling} /Resources << >>`, "(value-1) Tj"],
    92: [`${colorless} /Resources << >>`, "(value-2) Tj"],
    93: `<< /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceGray
      /Coords [0 0 9 9] /Function << /FunctionType 2 /Domain [0 1] /N 1 >>
      /Title (value-3) >> >>`,
    // This one shows another pattern.
    94: [
      `${tiling} /Resources << /Pattern << /P1 91 0 R >> >>`,
      `/Pattern cs /P1 scn ${paint} (value-4) Tj`,
    ],
    95: [tiling.replace("/XStep 9", "/XStep 0"), "(value-5) Tj"],
    ...drawings["a font that draws its characters"](
      5,
      `9 0 0 0 9 9 d1 /Pattern cs /P1 scn ${paint}`,
      "/Resources 4 0 R",
    ).objects,
  };
  /** Page 1 has the given content, and the same list as page 2 or one of its own. */
  const sharing = (content: string, firstList = "4 0 R") =>
    threePages(
      { 1: `/Resources ${firstList}`, 2: "/Resources 4 0 R" },
      { ...objects, 21: ["", content], 23: ["", ""] },
    );
  const ownList = list.replace("/P1 91 0 R", "/Own 91 0 R");

  it.each([
    ["with colors", `/Pattern cs /P1 scn ${paint}`, ["value-1"]],
    [
      "with colors, for strokes",
      "/Pattern CS /P1 SCN 0 0 9 9 re S",
      ["value-1"],
    ],
    [
      "as Chrome does",
      `/Pattern CS/Pattern cs/P1 SCN/P1 scn ${paint}`,
      ["value-1"],
    ],
    [
      "one after another",
      `/Pattern cs /P1 scn ${paint} /P3 scn ${paint}`,
      ["value-1", "value-3"],
    ],
    ["in a named color space", `/C4 cs /P1 scn ${paint}`, ["value-1"]],
    ["without colors, in RGB", `/C1 cs 1 0 0 /P2 scn ${paint}`, ["value-2"]],
    ["without colors, in gray", `/C2 cs 0.5 /P2 scn ${paint}`, ["value-2"]],
    [
      "without colors, for strokes",
      "/C3 CS 0 1 1 0 /P2 SCN 0 0 9 9 re S",
      ["value-2"],
    ],
    ["that are shadings", `/Pattern cs /P3 scn ${paint}`, ["value-3"]],
    [
      "that show others",
      `/Pattern cs /P4 scn ${paint}`,
      ["value-1", "value-4"],
    ],
  ])("stay if a kept page shows them %s", async (_, content, expected) => {
    const document = sharing(content);
    const [first, , third] = await splitPages(document);

    expect(findContent(first)).toEqual(expected);
    expect(findContent(third)).toEqual([]);
    expect(findContent(await deletePage(document, 2))).toEqual(expected);
  });

  it.each([
    ["with a color that it does not take", `/Pattern cs 0 /P1 scn ${paint}`],
    ["with such a color, for strokes", "/Pattern CS 0 /P1 SCN 0 0 9 9 re S"],
    ["with many colors", `/Pattern cs ${"0 ".repeat(32)}/P1 scn ${paint}`],
    [
      "with many colors, in gray",
      `/DeviceGray cs ${"0 ".repeat(32)}/P1 scn ${paint}`,
    ],
    ["in gray", `/DeviceGray cs /P1 scn ${paint}`],
    ["in RGB", `/DeviceRGB cs 0 0 0 /P1 scn ${paint}`],
    ["without a color space", `/P1 scn ${paint}`],
    ["in an unknown color space", `/C9 cs /P1 scn ${paint}`],
    ["in the color space for strokes", `/Pattern CS /P1 scn ${paint}`],
    ["after another color", `/Pattern cs 0 g /P1 scn ${paint}`],
    ["after its color space ended", `q /Pattern cs Q /P1 scn ${paint}`],
    ["without the color that it takes", `/Pattern cs /P2 scn ${paint}`],
    ["with too few colors", `/C1 cs 1 0 /P2 scn ${paint}`],
    ["with too many colors", `/C1 cs 1 0 0 0 /P2 scn ${paint}`],
    ["with a color although it has its own", `/C1 cs 1 0 0 /P1 scn ${paint}`],
    ["with an operator for other colors", `/Pattern cs /P1 sc ${paint}`],
    ["although it has no width", `/Pattern cs /P5 scn ${paint}`],
    ["in a character without colors", "BT /F2 9 Tf (a) Tj ET"],
  ])("are refused if a kept page selects one %s", async (_, content) => {
    const refusal = { code: "inseparable-pages" };
    const document = sharing(content);
    // The pages have different lists, and refer to the same pattern by other names.
    const withOwnList = sharing(
      content.replaceAll("/P1", "/Own"),
      ownList.replace("/F2 5 0 R", ""),
    );

    await expect(splitPages(document)).rejects.toMatchObject(refusal);
    await expect(deletePage(document, 2)).rejects.toMatchObject(refusal);

    if (!content.includes("/F2")) {
      await expect(splitPages(withOwnList)).rejects.toMatchObject(refusal);
      await expect(deletePage(withOwnList, 2)).rejects.toMatchObject(refusal);
    }

    // Without a page that is removed, nothing has to be separated.
    expect(findContent(await deletePage(document, 3))).toContain("value-1");
  });

  it.each([
    `/Pattern cs 0 /P1 scn ${paint}`,
    `/DeviceGray cs /P1 scn ${paint}`,
    `/Pattern cs /P1 sc ${paint}`,
    "BT /F2 9 Tf (a) Tj ET",
  ])("stay if only a kept page might show them: %s", async (content) => {
    const document = { ...sharing(content), 22: ["", ""] as const };
    const [first, second] = await splitPages(document);

    expect(findContent(first)).toEqual(["value-1"]);
    expect(findContent(second)).toEqual([]);
    expect(findContent(await deletePage(document, 2))).toEqual(["value-1"]);
  });

  it.each(["DefaultRGB", "Pattern"])(
    "are refused if the list has another color space as %s",
    async (key) => {
      const document = sharing(
        `/Pattern cs /P1 scn ${paint} /C1 cs 1 0 0 /P2 scn ${paint}`,
        list.replace("/C1", `/${key} /DeviceGray /C1`),
      );

      await expect(deletePage(document, 2)).rejects.toMatchObject({
        code: "inseparable-pages",
      });
    },
  );

  it("are refused if they show what only the list of the page has", async () => {
    // PDFium and Poppler do not look there, so they do not show the picture.
    const document = sharedResources(
      [`/Pattern cs /P1 scn ${paint}`, "/Im2 Do", "/Im3 Do"],
      "",
      { 91: [tiling, "/Im2 Do"] },
    );
    const withPattern = {
      ...document,
      4: String(document[4]).replace(/>>$/, "/Pattern << /P1 91 0 R >> >>"),
    };

    await expect(deletePage(withPattern, 2)).rejects.toMatchObject({
      code: "inseparable-pages",
    });
  });
});

describe("a font that a graphics state sets", () => {
  it("keeps the pictures it draws, but not those of removed pages", async () => {
    const font = drawings["a font that draws its characters"](
      5,
      "/Im1 Do",
      "/Resources 4 0 R",
    );
    const mask = "/SMask << /S /Alpha /G 91 0 R >>";
    const outputs = await splitPages(
      threePages(
        Object.fromEntries([1, 2, 3].map((page) => [page, "/Resources 4 0 R"])),
        {
          ...font.objects,
          4: resourceList(
            ["ExtGState", `/G1 << /Font [5 0 R 9] ${mask} >>`],
            ["XObject", "/Im1 81 0 R /Im2 82 0 R /Im3 83 0 R"],
          ),
          21: ["", "/G1 gs (a) Tj"],
          22: ["", "/Im2 Do"],
          23: ["", "/Im3 Do"],
          81: picture(1),
          82: picture(2),
          83: picture(3),
          91: form("(value-1) Tj"),
        },
      ),
    );

    expect(outputs.map(findContent)).toEqual([
      ["picture-1", "value-1"],
      ["picture-2"],
      ["picture-3"],
    ]);
  });
});

describe("drawings outside the content of a kept page", () => {
  const drawPicture1 = form("/Im1 Do", "/Resources 4 0 R");

  it("keep only their own pictures as the icon of a button", async () => {
    const [first] = await splitPages(
      sharedResources(["", "/Im2 Do", "/Im3 Do"], "", {
        11: `<< /Type /Page /Parent 2 0 R /Contents 21 0 R /Resources 4 0 R
                /Annots [${widget(1, "/MK << /I 91 0 R >>")}] >>`,
        91: drawPicture1,
      }),
    );

    expect(findPagesWithContent(first)).toEqual([1]);
  });

  it("keep only their own pictures in the data of another program", async () => {
    const font = drawings["a font that draws its characters"](
      92,
      "/Im1 Do",
      "/Resources 4 0 R",
    );

    for (const objects of [{ 92: drawPicture1 }, font.objects]) {
      const [first] = await splitPages(
        sharedResources(["", "/Im2 Do", "/Im3 Do"], "", {
          11: `<< /Type /Page /Parent 2 0 R /Contents 21 0 R /Resources << >>
                  /PieceInfo << /App << /Private 92 0 R >> >> >>`,
          ...objects,
        }),
      );

      expect(findPagesWithContent(first)).toEqual([1]);
    }
  });
});

describe("form fields written inside a page", () => {
  it("keep their value, but not that of removed fields", async () => {
    const objects = threePages(
      {
        1: `/Annots [${widget(1, "/Parent 41 0 R")}]`,
        2: `/Annots [${widget(2, "/Parent 42 0 R")}]`,
      },
      {
        40: `<< /T (both) /Kids [41 0 R 42 0 R
                << /Parent 40 0 R /FT /Tx /T (c) /V (value-2) >>] >>`,
        41: "<< /Parent 40 0 R /FT /Tx /T (a) /V (value-1) >>",
        42: "<< /Parent 40 0 R /FT /Tx /T (b) /V (value-2) >>",
      },
      "/AcroForm << /Fields [40 0 R] >>",
    );
    const output = await deletePage(objects, 2);
    const [field] = getAnnotations(await load(output), 0);

    expect(findContent(output)).toEqual(["body-1", "body-3", "value-1"]);

    const parent = field.lookup(PDFName.of("Parent"), PDFDict);

    expect(String(parent)).toContain("(value-1)");
    expect(String(parent.lookup(PDFName.of("Parent")))).toContain("(both)");
  });
});

describe("content that cannot be parsed", () => {
  const refusal = { code: "inseparable-pages" };
  const ownList = (page: number) =>
    `/Resources << /XObject << /Im${page} 8${page} 0 R >> >>`;
  const pictures = { 81: picture(1), 82: picture(2), 83: picture(3) };

  it("keeps the picture of a kept page with its own list", async () => {
    const [first] = await splitPages(
      threePages(
        { 1: ownList(1), 2: ownList(2) },
        {
          ...pictures,
          21: unparsed(["", "/Im1 Do"]),
          22: ["", "/Im2 Do"],
        },
      ),
    );

    expect(findContent(first)).toEqual(["picture-1"]);
  });

  it("is refused on a kept page that shares its list", async () => {
    const objects = sharedResources(["", "/Im2 Do", "/Im3 Do"], "", {
      21: unparsed(["", "/Im1 Do"]),
    });

    await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
    await expect(splitPages(objects)).rejects.toMatchObject(refusal);
  });

  it("is refused on a removed page if a kept page is unreadable", async () => {
    const objects = sharedResources(["", "", "/Im3 Do"], "", {
      21: ["/Filter /Unknown", "/Im1 Do"],
      22: unparsed(["", "/Im2 Do"]),
    });

    await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
  });

  for (const [kind, create] of Object.entries(drawings)) {
    /** A drawing without a list of its own, which shows the picture of a page. */
    const createUnparsed = (page: number) => {
      const { draw, entry, objects } = create(91, `/Im${page} Do`, "");
      const contentNumber = 191 in objects ? 191 : 91;
      const content = objects[contentNumber];

      if (typeof content === "string") {
        throw new Error("The content of a drawing must be a stream.");
      }

      return {
        draw,
        entry,
        objects: { ...objects, [contentNumber]: unparsed(content) },
      };
    };

    it(`keeps the picture that ${kind} shows on a kept page`, async () => {
      const { draw, entry, objects } = createUnparsed(1);
      const [first] = await splitPages(
        threePages(
          {
            1: `/Resources ${resourceList(["XObject", "/Im1 81 0 R"], entry)}`,
          },
          { ...pictures, ...objects, 21: ["", draw] },
        ),
      );

      expect(findContent(first)).toContain("picture-1");
    });

    it(`is refused in ${kind} if the list of the page is shared`, async () => {
      const { draw, entry, objects } = createUnparsed(1);
      const list = resourceList(
        ["XObject", "/Im1 81 0 R /Im2 82 0 R /Im3 83 0 R"],
        entry,
      );

      await expect(
        deletePage(
          sharedResources([draw, "/Im2 Do", "/Im3 Do"], "", {
            ...objects,
            4: list,
          }),
          2,
        ),
      ).rejects.toMatchObject(refusal);
    });

    it(`is refused in ${kind} on a removed page if a kept page is unreadable`, async () => {
      const { draw, entry, objects } = createUnparsed(2);

      await expect(
        deletePage(
          sharedResources(["", draw, "/Im3 Do"], "", {
            ...objects,
            12: `<< /Type /Page /Parent 2 0 R /Contents 22 0 R
                    /Resources ${resourceList(["XObject", "/Im2 82 0 R"], entry)} >>`,
            21: ["/Filter /Unknown", "/Im1 Do"],
          }),
          2,
        ),
      ).rejects.toMatchObject(refusal);
    });
  }

  it("keeps the picture that an annotation shows on a kept page", async () => {
    const [first] = await splitPages(
      threePages(
        { 1: `${ownList(1)} /Annots [${stamp("91 0 R")}]`, 2: ownList(2) },
        { ...pictures, 21: ["", ""], 91: unparsed(form("/Im1 Do")) },
      ),
    );

    expect(findContent(first)).toEqual(["picture-1"]);
  });
});

/** Kept pages that name a picture of page 2 in a way that viewers differ on. */
const unclearContent: Record<string, string> = {
  "an operator that some viewers divide": "/Im2 DoQ",
  "an unknown word before an operator": "/Im2 foo Do",
  "a name that no operator takes": "/Im2 f Do",
  "too many names": "/Im2 /Im1 Do",
  "an inline image that seems to end twice":
    "BI /W 14 /H 1 /BPC 8 /CS /G ID a EI /Im2 Do b EI",
  "an inline image that seems to contain another":
    "BI /W 45 /H 1 /BPC 8 /CS /G ID a EI /Im2 Do BI /W 1 /H 1 /BPC 8 /CS /G ID bc\nEI /Im1 Do",
  "an inline image that is not as large as it should be":
    "BI /W 99 /H 1 /BPC 8 /CS /G ID a\nEI /Im2 Do",
  "a photo as an inline image":
    "BI /W 1 /H 1 /BPC 8 /CS /G /F /DCT ID a\nEI /Im2 Do",
  "an inline image without a size": "BI /BPC 8 /CS /G ID /Im2 Do EI",
  "text without an end": "(a /Im2 Do",
  "brackets that do not match": "[(a) /Im2 Do",
  "bytes that are no command": "\x80\x81 /Im1 Do",
  "a name with an invalid code": "/Im#2 Do",
};

describe("keeping uncertain shared resources after confirmation", () => {
  const document = createPdf(inParts("% page", " /Im2 Do\n/Im1 Do"));
  const ranges = [1, 2, 1, 3].map((page) => ({ start: page, end: page }));

  it("requires every affected output and still filters unrelated resources", async () => {
    await expect(adapter.split({ document, ranges })).rejects.toMatchObject({
      code: "inseparable-pages",
      outputIndexes: [0, 2],
    });
    await expect(
      adapter.split({
        document,
        ranges,
        keepUncertainResourcesFor: new Set([0]),
      }),
    ).rejects.toMatchObject({
      code: "inseparable-pages",
      outputIndexes: [2],
    });
    const outputs = await adapter.split({
      document,
      ranges,
      keepUncertainResourcesFor: new Set([0, 2]),
    });
    expect(outputs.map((bytes) => findContent(bytes))).toEqual([
      ["picture-1", "picture-2"],
      ["picture-2"],
      ["picture-1", "picture-2"],
      ["picture-3"],
    ]);
    for (const bytes of outputs)
      expect((await load(bytes)).getPageCount()).toBe(1);
    await expect(adapter.split({ document, ranges })).rejects.toMatchObject({
      outputIndexes: [0, 2],
    });
  });

  it("rejects the whole batch on an independent failure even with permission", async () => {
    for (const keepUncertainResourcesFor of [undefined, new Set([0, 2])]) {
      await expect(
        adapter.split({
          document,
          ranges: [...ranges, { start: 4, end: 4 }],
          keepUncertainResourcesFor,
        }),
      ).rejects.toMatchObject({ code: "invalid-page-range" });
    }
  });

  it("never offers a technical page copying failure for confirmation", async () => {
    const failure = new PdfProcessingError(
      "processing-failed",
      "Cannot add page",
    );
    const add = vi.spyOn(PDFDocument.prototype, "addPage");
    try {
      for (const keepUncertainResourcesFor of [undefined, new Set([0, 2])]) {
        add.mockImplementationOnce(() => {
          throw failure;
        });
        await expect(
          adapter.split({ document, ranges, keepUncertainResourcesFor }),
        ).rejects.toBe(failure);
      }
    } finally {
      add.mockRestore();
    }
  });

  it("exposes no partial result if serialization fails on the exact retry", async () => {
    await expect(adapter.split({ document, ranges })).rejects.toMatchObject({
      outputIndexes: [0, 2],
    });
    const failure = new Error("Unable to save one PDF");
    const save = vi
      .spyOn(PDFDocument.prototype, "save")
      .mockRejectedValueOnce(failure);
    try {
      await expect(
        adapter.split({
          document,
          ranges,
          keepUncertainResourcesFor: new Set([0, 2]),
        }),
      ).rejects.toBe(failure);
    } finally {
      save.mockRestore();
    }
  });

  it("keeps the requested order and rotation, and still checks the source count", async () => {
    const request = {
      document,
      pages: [
        { pageNumber: 3, turn: 90 },
        { pageNumber: 1, turn: 0 },
      ],
      sourcePageCount: 3,
      keepUncertainResources: true,
    } as const;
    const result = await organizePages(request);
    const pdf = await load(result.document);
    expect(pdf.getPages().map((page) => page.getRotation().angle)).toEqual([
      90, 0,
    ]);
    expect(findContent(result.document)).toEqual([
      "picture-1",
      "picture-2",
      "picture-3",
    ]);
    await expect(
      organizePages({ ...request, sourcePageCount: 4 }),
    ).rejects.toMatchObject({ code: "invalid-document" });
  });
});

describe("pages that cannot be separated safely", () => {
  const refusal = { code: "inseparable-pages", name: "PdfProcessingError" };
  /** Encodings that the content below does not have or that are not supported. */
  const unreadable = [
    "/Filter /Unknown",
    "/Filter /FlateDecode",
    "/DecodeParms << /Predictor 12 >>",
    "/DecodeParms [null << /Predictor 15 >>]",
  ];
  const splitFirstPage = (objects: PdfObjects) =>
    adapter.split({
      document: createPdf(objects),
      ranges: [{ end: 1, start: 1 }],
    });

  for (const [reason, content] of Object.entries(unclearContent)) {
    it(`are refused when a kept page has ${reason}`, async () => {
      const objects = sharedResources([content, "/Im2 Do", "/Im3 Do"]);

      await expect(splitPages(objects)).rejects.toMatchObject(refusal);
      await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
      // It does not matter once that page is removed.
      expect(findPagesWithContent(await deletePage(objects, 1))).toEqual([
        2, 3,
      ]);
    });
  }

  it.each([
    ["shows a picture in PDF.js only", ["% page", " /Im2 Do\n/Im1 Do"]],
    [
      "shows a picture except in PDF.js",
      ["% a", "(b\n/Im2 Do % ) Tj\n/Im1 Do"],
    ],
    ["escapes a parenthesis in Poppler only", ["(a\\", ") /Im2 Do (b) Tj"]],
    [
      "has an inline image",
      ["BI /W 9 /H 1 /BPC 8 /CS /G ID a", "/Im2 Do\nEI /Im1 Do"],
    ],
  ])(
    "are refused when the content of a kept page is in parts and %s",
    async (_, [content, ...parts]) => {
      const objects = inParts(content, ...parts);

      await expect(splitPages(objects)).rejects.toMatchObject(refusal);
      await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
    },
  );

  it("are refused when a form on a kept page has an unclear image", async () => {
    const objects = sharedResources(
      ["/Fm1 Do", "/Im2 Do", "/Im3 Do"],
      "/Fm1 91 0 R",
      {
        91: form(
          unclearContent["an inline image that seems to contain another"],
          "/Resources 4 0 R",
        ),
      },
    );

    await expect(splitPages(objects)).rejects.toMatchObject(refusal);
    await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
  });

  it("are refused when a kept page cannot be read", async () => {
    for (const encoding of unreadable) {
      const objects = sharedResources(["", "/Im2 Do", "/Im3 Do"], "", {
        21: [encoding, "/Im1 Do"],
      });

      await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
      await expect(splitPages(objects)).rejects.toMatchObject(refusal);
    }
  });

  it("are refused when a removed page cannot be read either", async () => {
    const objects = sharedResources(["", "", "/Im3 Do"], "", {
      21: ["/Filter /Unknown", "/Im1 Do"],
      22: ["/Filter /Unknown", "/Im2 Do"],
    });

    await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
  });

  it("are refused when each page has a copy of a font they share", async () => {
    const font = `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1]
      /FontMatrix [1 0 0 1 0 0] /CharProcs << /a 6 0 R >> >>`;
    const resources = `/Resources ${resourceList(["Font", `/F2 ${font}`])}`;

    await expect(
      splitFirstPage(
        threePages(
          { 1: resources, 2: resources },
          {
            6: ["", "(value-2) Tj"],
            21: ["/Filter /Unknown", "/F1 9 Tf (a) Tj"],
            22: ["", "/F2 9 Tf (a) Tj"],
          },
        ),
      ),
    ).rejects.toMatchObject(refusal);
  });

  for (const [kind, create] of Object.entries(drawings)) {
    it(`are refused when ${kind} on a kept page cannot be read`, async () => {
      const drawing = create(91, "/Im1 Do", "/Resources 4 0 R");
      const contentNumber =
        91 in drawing.objects && 191 in drawing.objects ? 191 : 91;
      const [dictionary, content] = drawing.objects[contentNumber];

      await expect(
        splitFirstPage(
          sharedResources(["", "/Im2 Do", "/Im3 Do"], "", {
            ...drawing.objects,
            11: `<< /Type /Page /Parent 2 0 R /Contents 21 0 R
                    /Resources ${resourceList(drawing.entry)} >>`,
            21: ["", drawing.draw],
            [contentNumber]: [`${dictionary} /Filter /Unknown`, content],
          }),
        ),
      ).rejects.toMatchObject(refusal);
    });
  }

  it("are refused when an annotation on a kept page cannot be read", async () => {
    await expect(
      splitFirstPage(
        sharedResources(["/Im1 Do", "/Im2 Do", "/Im3 Do"], "", {
          11: `<< /Type /Page /Parent 2 0 R /Contents 21 0 R /Resources 4 0 R
                  /Annots [${stamp("91 0 R")}] >>`,
          91: form("/Im1 Do", "/Filter /Unknown"),
        }),
      ),
    ).rejects.toMatchObject(refusal);
  });

  it("are refused when a page that cannot be read might draw a form", async () => {
    // No page is known to use the form, which shows the picture of page 2.
    const objects = sharedResources(["", "/Im2 Do", "/Im3 Do"], "/Fm1 91 0 R", {
      21: ["/Filter /Unknown", "/Im1 Do"],
      91: form("/Im2 Do", "/Resources 4 0 R"),
    });

    await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
  });

  it("are refused when a page that cannot be read might draw an annotation", async () => {
    const objects = threePages(
      {
        1: "/Resources << /XObject << /Fm1 91 0 R >> >>",
        2: `/Annots [${stamp("91 0 R")}]`,
      },
      { 21: ["/Filter /Unknown", "/F1 9 Tf"], 91: form("(value-2) Tj") },
    );

    await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
  });

  /**
   * Page 1 shows a form whose list has picture 1 as `Im0`. In the list of all
   * pages, `Im0` is picture 2. Below the form, viewers differ in which they show.
   */
  const ambiguousName = (
    content: string,
    resources: string,
    objects: PdfObjects,
    page1 = "/Fm1 Do",
  ) =>
    sharedResources([page1, "/Im0 Do", "/Im3 Do"], `/Im0 82 0 R /Fm1 91 0 R`, {
      91: form(
        content,
        `/Resources << /XObject << /Im0 81 0 R /Fm2 92 0 R >> ${resources} >>`,
      ),
      ...objects,
    });
  const mask = "<< /SMask << /S /Alpha /G 92 0 R >> >>";
  const pattern: readonly [string, string] = [tiling, "/Im0 Do"];
  const ambiguousNames: Record<string, PdfObjects> = {
    "a form in a form": ambiguousName("/Fm2 Do", "", {
      92: form("/Im0 Do", "/Resources << >>"),
    }),
    "a mask in a form": ambiguousName(
      "/G1 gs",
      `/ExtGState << /G1 ${mask} >>`,
      {
        92: form("/Im0 Do"),
      },
    ),
    "a pattern in a form": ambiguousName(
      "/Pattern cs /P1 scn",
      "/Pattern << /P1 92 0 R >>",
      { 92: pattern },
    ),
    "a font used in two places": ambiguousName(
      "/F2 9 Tf (a) Tj",
      "/Font << /F2 5 0 R >>",
      drawings["a font that draws its characters"](5, "/Im0 Do", "").objects,
      "/Fm1 Do /F2 9 Tf (a) Tj",
    ),
  };

  for (const [kind, objects] of Object.entries(ambiguousNames)) {
    it(`are refused when viewers differ in what ${kind} shows`, async () => {
      await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
    });
  }

  it("are refused when a pattern shows what a form around it has", async () => {
    // Some viewers look in the list of the form that is painted with the pattern.
    const list = "/Resources << /Pattern << /P1 92 0 R >> >>";
    const objects = threePages(
      {
        1: "/Resources << /Pattern << /P1 92 0 R >> /XObject << /Fm1 91 0 R /Im0 81 0 R >> >>",
        2: "/Resources 4 0 R",
        3: list,
      },
      {
        4: "<< /XObject << /Im0 82 0 R >> >>",
        21: ["", "/Pattern cs /P1 scn /Fm1 Do"],
        22: ["", "/Im0 Do"],
        81: picture(1),
        82: picture(2),
        91: form("0 0 9 9 re f", "/Resources 4 0 R"),
        92: pattern,
      },
    );

    await expect(deletePage(objects, 2)).rejects.toMatchObject(refusal);
  });

  /**
   * Page 1 shows text in a font that shows `Im0`. A form that cannot be read might
   * use the font as well, and its list has picture 1 as `Im0`.
   */
  const fontInUnreadableForm = (pagePictures: string, page2: string) =>
    threePages(
      {
        1: `/Resources << /Font << /F2 5 0 R >>
              /XObject << /Fm1 91 0 R ${pagePictures} >> >>`,
        2: "/Resources << /XObject << /Im1 81 0 R /Im2 82 0 R >> >>",
      },
      {
        ...drawings["a font that draws its characters"](5, "/Im0 Do", "")
          .objects,
        21: ["", "/Fm1 Do /F2 9 Tf (a) Tj"],
        22: ["", page2],
        81: picture(1),
        82: picture(2),
        91: form(
          "/F2 9 Tf (a) Tj",
          `/Filter /Unknown /Resources <<
             /Font << /F2 5 0 R >> /XObject << /Im0 81 0 R >> >>`,
        ),
      },
    );

  it("are refused when only a use that is uncertain defines a name", async () => {
    await expect(
      deletePage(fontInUnreadableForm("", "/Im1 Do"), 2),
    ).rejects.toMatchObject(refusal);
  });

  it("are refused when a use that is uncertain changes what a name shows", async () => {
    await expect(
      deletePage(fontInUnreadableForm("/Im0 82 0 R", "/Im2 Do"), 2),
    ).rejects.toMatchObject(refusal);
  });

  describe("are not refused", () => {
    it("when an ambiguous name is only on removed pages", async () => {
      const output = await deletePage(ambiguousNames["a form in a form"], 1);

      expect(findContent(output)).toEqual(["picture-2", "picture-3"]);
    });

    it("when kept pages use everything that a name can stand for", async () => {
      const objects = ambiguousName("/Im0 Do /Fm2 Do", "", {
        92: form("/Im0 Do", "/Resources << >>"),
      });

      expect(findContent(await deletePage(objects, 3))).toEqual([
        "picture-1",
        "picture-2",
      ]);
    });

    it("when a name stands for the same content in every list", async () => {
      const objects = ambiguousName("/Fm2 Do", "", {
        81: "null",
        91: form(
          "/Fm2 Do",
          "/Resources << /XObject << /Im0 82 0 R /Fm2 92 0 R >> >>",
        ),
        92: form("/Im0 Do", "/Resources << >>"),
      });

      expect(findContent(await deletePage(objects, 2))).toEqual([
        "picture-2",
        "picture-3",
      ]);
    });

    it("when a name can only stand for different settings", async () => {
      const states = (opacity: number) =>
        `/ExtGState << /G1 << /ca ${opacity} >> >>`;
      const objects = threePages(
        {
          1: `/Resources << ${states(0.5)} /XObject << /Fm1 91 0 R >> >>`,
        },
        {
          21: ["", "/Fm1 Do"],
          91: form(
            "/Fm2 Do",
            `/Resources << ${states(0.3)} /XObject << /Fm2 92 0 R >> >>`,
          ),
          92: form("/G1 gs (value-1) Tj"),
        },
      );

      expect(findContent(await deletePage(objects, 2))).toEqual([
        "body-3",
        "value-1",
      ]);
    });

    it("when only a drawing next to it has the name as well", async () => {
      // No viewer looks there, so the first form shows the picture of the page.
      const objects = sharedResources(
        ["/Fm1 Do /Fm2 Do", "/Fm2 Do /Im2 Do", "/Im3 Do"],
        "/Im0 81 0 R /Fm1 91 0 R /Fm2 92 0 R",
        {
          91: form("/Im0 Do"),
          92: form(
            "(value-1) Tj",
            "/Resources << /XObject << /Im0 82 0 R >> >>",
          ),
        },
      );

      expect(findContent(await deletePage(objects, 2))).toEqual([
        "picture-1",
        "picture-3",
        "value-1",
      ]);
    });

    it("when a name is unusual or written in different ways", async () => {
      // "#6b" is "k". The list of the form has the name, so no other list counts.
      const objects = sharedResources(
        ["/Fm1 Do", "/Imk Do", "/Im3 Do"],
        "/Imk 82 0 R /Fm1 91 0 R",
        {
          91: form(
            "/Im#6b Do /~!@ Do",
            "/Resources << /XObject << /Im#6b 81 0 R >> >>",
          ),
        },
      );

      expect(findContent(await deletePage(objects, 2))).toEqual([
        "picture-1",
        "picture-3",
      ]);
    });

    const unread: PdfObjects = { 21: ["/Filter /Unknown", "/Im1 Do"] };

    it("when the page that cannot be read is removed", async () => {
      const output = await deletePage(
        sharedResources(["", "/Im2 Do", "/Im3 Do"], "", unread),
        1,
      );

      expect(findPagesWithContent(output)).toEqual([2, 3]);
    });

    it("when every page is kept", async () => {
      const [output] = await adapter.split({
        document: createPdf(
          sharedResources(["", "/Im2 Do", "/Im3 Do"], "", unread),
        ),
        ranges: [{ end: 3, start: 1 }],
      });

      expect(findPagesWithContent(output)).toEqual([1, 2, 3]);
    });

    it("when only kept pages share content", async () => {
      const output = await deletePage(
        sharedResources(["", "/Im2 Do", "/Im3 Do"], "", {
          ...unread,
          12: "<< /Type /Page /Parent 2 0 R /Contents 22 0 R /Resources << >> >>",
        }),
        2,
      );

      expect(findPagesWithContent(output)).toEqual([1, 2, 3]);
    });

    it("when another kept page uses the content that it shares", async () => {
      const output = await deletePage(
        sharedResources(["", "/Im2 Do", "/Im1 Do /Im2 Do"], "", unread),
        2,
      );

      expect(findPagesWithContent(output)).toEqual([1, 2, 3]);
    });

    it("when what the page can draw has readable content", async () => {
      // Page 1 draws a form and a stamp, which draw pictures of the shared list.
      const output = await deletePage(
        sharedResources(["", "/Im2 Do", "/Im3 Do"], "", {
          11: `<< /Type /Page /Parent 2 0 R /Contents 21 0 R
                  /Resources << /XObject << /Fm1 91 0 R >> >>
                  /Annots [${stamp("92 0 R")}] >>`,
          21: ["/Filter /Unknown", "/Fm1 Do"],
          84: picture(4),
          91: form("/Im1 Do", "/Resources 4 0 R"),
          92: form(
            "/Im4 Do",
            "/Resources << /XObject << /Im4 84 0 R /Im2 82 0 R >> >>",
          ),
        }),
        2,
      );

      expect(findPagesWithContent(output)).toEqual([1, 3, 4]);
    });

    it("when pages share only fonts, settings, and layers", async () => {
      const objects = threePages(
        {},
        {
          ...unread,
          22: ["", "/F1 9 Tf /G1 gs /OC /L1 BDC EMC /OC /L2 BDC EMC"],
          2: `<< /Type /Pages /Count 3 /Kids [11 0 R 12 0 R 13 0 R]
                /MediaBox [0 0 300 300] /Resources << /Font << /F1 3 0 R >>
                /ExtGState << /G1 << /ca 0.5 /SMask /None >> >>
                /Properties << /L1 6 0 R /L2 << /Type /OCMD /OCGs 6 0 R >> >>
                /ColorSpace << /C1 [/Pattern /DeviceRGB] >> >> >>`,
          6: "<< /Type /OCG /Name (Layer) >>",
        },
      );
      const [output] = await splitFirstPage(objects);

      expect(readRawContent(output)).toContain("/Im1 Do");
      expect((await load(output)).getPageCount()).toBe(1);
    });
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
    const output = await deletePages(
      createPdf({
        ...objects,
        2: String(objects[2]).replace("13 0 R", "11 0 R"),
      }),
      3,
      [2],
    );
    const pdf = await load(output);

    expect(new Set(pdf.getPages().map(({ ref }) => ref)).size).toBe(2);
    expect(findPagesWithContent(output)).toEqual([1]);
  });
});
