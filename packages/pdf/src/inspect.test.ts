import { deflateSync } from "node:zlib";

import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { inspectPdf, type PdfInspection } from "./inspect";
import {
  createPdf,
  form,
  link,
  picture,
  threePages,
  widget,
} from "./testing/markedPdf";

const encode = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));
const file = (stream: number, filename: string) =>
  `<< /Type /Filespec /F (${filename}) /EF << /F ${stream} 0 R >> >>`;
const attachment = {
  90: ["/Type /EmbeddedFile /Params << /Size 5 >>", "hello"] as const,
};
/** Cannot be parsed, and might be anything. */
const broken = { 99: "<< /S /JavaScript /JS (x) /Broken [ ( >>" };
/** Compressed commands for text, whole or damaged after the beginning. */
const compressed = Buffer.from(
  deflateSync("BT /F1 18 Tf 40 100 Td (more) Tj ET ".repeat(20)),
).toString("latin1");
const damaged = `${compressed.slice(0, 2)}\xff\xff\xff${compressed.slice(5)}`;
const flate = "/Filter /FlateDecode";
const xmp = (text: string) => ["/Type /Metadata /Subtype /XML", text] as const;
const inspect = (...parts: Parameters<typeof threePages>) =>
  inspectPdf(createPdf(threePages(...parts)));
const searches = [
  "actions",
  "annotations",
  "fields",
  "files",
  "layers",
  "objectXmp",
  "scripts",
  "signatures",
  "webAddresses",
] as const satisfies readonly (keyof PdfInspection)[];

describe("inspectPdf", () => {
  it("finds nothing in a plain document, and says that it looked everywhere", async () => {
    const result = await inspect();

    for (const search of searches) {
      expect(result[search], search).toMatchObject({
        count: 0,
        isComplete: true,
        items: [],
      });
    }

    expect(result.annotations.webLinkCount).toBe(0);
    expect(result).toMatchObject({
      hasXfaForm: false,
      isTagged: false,
      otherProperties: { count: 0, items: [] },
      pageCount: 3,
      unreadableObjectCount: 0,
      version: "1.7",
      xmp: { status: "none" },
    });
    expect(result.changeLimit).toBeUndefined();
  });

  it("does not claim that something is absent if a part cannot be read", async () => {
    const result = await inspect({}, broken);

    expect(result.unreadableObjectCount).toBe(1);

    for (const search of searches) {
      expect(result[search], search).toMatchObject({
        count: 0,
        isComplete: false,
      });
    }
  });

  it("does not change the bytes it is given", async () => {
    const bytes = createPdf(
      threePages({}, attachment, `/AF [${file(90, "a")}]`),
    );
    const before = bytes.slice();

    await inspectPdf(bytes);

    expect(bytes).toEqual(before);
  });

  it("refuses what is not a PDF, and what is encrypted", async () => {
    await expect(inspectPdf(encode("hello"))).rejects.toMatchObject({
      code: "invalid-document",
    });

    const pdf = Buffer.from(createPdf(threePages())).toString("latin1");

    await expect(
      inspectPdf(
        encode(
          pdf.replace(
            "/Root 1 0 R",
            "/Root 1 0 R /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O (o) /U (u) >>",
          ),
        ),
      ),
    ).rejects.toMatchObject({ code: "encrypted-document" });
  });
});

describe("documents without pages", () => {
  it.each([
    ["an empty list", "/Count 0 /Kids []"],
    ["no list", "/Count 0"],
    ["a wrong count", "/Count 1 /Kids []"],
  ])("are refused as unreadable, with %s", async (_, entries) => {
    await expect(
      inspectPdf(
        createPdf({
          1: "<< /Type /Catalog /Pages 2 0 R >>",
          2: `<< /Type /Pages ${entries} >>`,
        }),
      ),
    ).rejects.toMatchObject({
      code: "invalid-document",
      message: "The PDF could not be read. It may be corrupted or unsupported.",
    });
  });
});

describe("pages", () => {
  it("gives the size as shown, and the rotation", async () => {
    const { pages } = await inspect({
      1: "/MediaBox [0 0 200 100] /Rotate 90",
      2: "/CropBox [10 20 110 220] /Rotate -90 /UserUnit 2",
      3: "/Rotate 45",
    });

    expect(pages).toMatchObject([
      { rotation: 90, size: { height: 200, width: 100 } },
      { rotation: 270, size: { height: 200, width: 400 } },
      { size: { height: 300, width: 300 } },
    ]);
    expect(pages[2].rotation).toBeUndefined();
  });

  it("does not make up a size", async () => {
    const { pages } = await inspect({
      1: "/MediaBox [0 0 (wide) 100]",
      2: "/MediaBox [5 5 5 5]",
    });

    expect(pages.map(({ size }) => size)).toEqual([
      undefined,
      undefined,
      { height: 300, width: 300 },
    ]);
  });

  it("tells empty pages from those with commands that cannot be read", async () => {
    const { pages } = await inspect(
      {},
      {
        21: ["", " \n"],
        22: ["/Filter /FlateDecode", "not compressed"],
      },
    );

    expect(pages.map(({ content }) => content)).toEqual([
      "none",
      "unreadable",
      "readable",
    ]);
  });

  it.each([
    ["all can be read", "readable", ["", "q"], [flate, compressed]],
    ["the last one is damaged", "unreadable", ["", "q"], [flate, damaged]],
    ["the first one is damaged", "unreadable", [flate, damaged], ["", "q"]],
    [
      "one ends too early",
      "unreadable",
      ["", "q"],
      [flate, compressed.slice(0, 20)],
    ],
    ["one has nothing at all", "readable", ["", "q"], [flate, ""]],
    ["none has commands", "none", ["", " "], [flate, ""]],
  ] as const)(
    "checks each part of the commands of a page: %s",
    async (_, content, first, second) => {
      const { pages } = await inspect(
        {},
        { 21: "[30 0 R 31 0 R]", 30: first, 31: second },
      );

      expect(pages[0].content).toBe(content);
      expect(pages[1].content).toBe("readable");
    },
  );

  it.each([
    ["can be read", "readable", { 50: form("q") }],
    ["is damaged", "unreadable", { 50: form(damaged, flate) }],
    [
      "has a damaged one inside",
      "unreadable",
      {
        50: form("/B Do", "/Resources << /XObject << /B 51 0 R >> >>"),
        51: form(damaged, flate),
      },
    ],
    ["is missing", "unreadable", {}],
    // It has no text that could be missing.
    ["is a picture that is not decoded", "readable", { 50: picture(1) }],
  ] as const)(
    "checks the drawings of a page: one that %s",
    async (_, content, objects) => {
      const { pages } = await inspect(
        { 1: "/Resources << /XObject << /A 50 0 R >> >>" },
        objects,
      );

      expect(pages.map((page) => page.content)).toEqual([
        content,
        "readable",
        "readable",
      ]);
    },
  );

  it("notices when the commands of a page are missing", async () => {
    const objects = { ...threePages() } as Record<number, string>;

    delete objects[21];

    const { pages } = await inspectPdf(createPdf(objects));

    expect(pages[0].content).toBe("unreadable");
  });

  it("finds pictures, also inside drawings", async () => {
    const { pages } = await inspect(
      {
        1: "/Resources << /XObject << /A 81 0 R >> >>",
        2: "/Resources << /XObject << /A 82 0 R >> >>",
      },
      {
        81: picture(1),
        82: form("/B Do", "/Resources << /XObject << /B 81 0 R >> >>"),
      },
    );

    expect(pages.map(({ hasPicture }) => hasPicture)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("notices fonts that do not say what their characters are", async () => {
    const font = (ordering: string, entries = "") =>
      `/Resources << /Font << /F1 << /Type /Font /Subtype /Type0 /Encoding /Identity-H ${entries}
        /DescendantFonts [<< /Subtype /CIDFontType2 /CIDSystemInfo << /Ordering (${ordering}) >> >>] >> >> >>`;
    const { pages } = await inspect(
      {
        1: font("Identity"),
        2: font("Identity", "/ToUnicode 70 0 R"),
        3: font("Japan1"),
      },
      { 70: ["", "begincmap endcmap"] },
    );

    expect(pages.map(({ hasUnmappedFont }) => hasUnmappedFont)).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("properties", () => {
  it("reads standard and other properties, and says which are unreadable", async () => {
    const pdf = await PDFDocument.create();

    pdf.addPage();
    pdf.setTitle("Plan");
    pdf.setAuthor("A. Writer");

    const info = pdf.context.lookup(pdf.context.trailerInfo.Info);

    Object.entries({ CreationDate: "yesterday", Company: "Example" }).forEach(
      ([key, value]) =>
        (info as unknown as Map<PDFName, PDFString>).set(
          PDFName.of(key),
          PDFString.of(value),
        ),
    );

    expect(await inspectPdf(await pdf.save())).toMatchObject({
      info: {
        author: "A. Writer",
        title: "Plan",
        unreadableFields: ["createdAt"],
      },
      otherProperties: {
        count: 1,
        items: [{ name: "Company", value: "Example" }],
      },
    });
  });

  it.each([200, 237])(
    "counts all %i added properties, and gives the first 200",
    async (count) => {
      const entries = Array.from(
        { length: count },
        (_, index) => `/Key${index} (v)`,
      );
      const { info, otherProperties } = await inspectPdf(
        encode(
          Buffer.from(
            createPdf(
              threePages(
                {},
                // An empty value is the same as none.
                { 60: `<< /Title (T) /Empty null ${entries.join(" ")} >>` },
              ),
            ),
          )
            .toString("latin1")
            .replace("/Root 1 0 R", "/Root 1 0 R /Info 60 0 R"),
        ),
      );

      expect(info.title).toBe("T");
      expect(otherProperties.count).toBe(count);
      expect(otherProperties.items).toHaveLength(200);
      expect(otherProperties.items[199]).toEqual({
        name: "Key199",
        value: "v",
      });
    },
  );

  it("returns XMP metadata as text", async () => {
    expect(
      await inspect({}, { 70: xmp("<x>main</x>") }, "/Metadata 70 0 R"),
    ).toMatchObject({
      objectXmp: { count: 0, isComplete: true, items: [] },
      xmp: { isShortened: false, status: "found", text: "<x>main</x>" },
    });
  });

  it.each([
    ["a missing object", {}],
    [
      "data that is not compressed as it says",
      { 70: ["/Filter /FlateDecode", "x"] as const },
    ],
    ["nothing in it", { 70: ["", ""] as const }],
  ])(
    "does not say that there is no XMP metadata with %s",
    async (_, objects) => {
      expect(await inspect({}, objects, "/Metadata 70 0 R")).toMatchObject({
        xmp: { status: "unreadable" },
      });
    },
  );
});

describe("files", () => {
  it.each([
    [
      "the list of the document",
      {},
      `/Names << /EmbeddedFiles << /Names [(a) ${file(90, "a.txt")}] >> >>`,
      [],
    ],
    ["associated files", {}, `/AF [${file(90, "a.txt")}]`, []],
    ["associated files of a page", { 3: `/AF ${file(90, "a.txt")}` }, "", [3]],
    [
      "a comment",
      {
        1: `/Annots [<< /Type /Annot /Subtype /FileAttachment /Rect [0 0 9 9] /FS ${file(90, "a.txt")} >>]`,
      },
      "",
      [1],
    ],
  ])("finds one in %s", async (_, pages, catalog, pageNumbers) => {
    const { files } = await inspect(pages, attachment, catalog);

    expect(files).toEqual({
      count: 1,
      isComplete: true,
      items: [
        {
          description: undefined,
          isUnused: false,
          name: "a.txt",
          pageNumbers,
          size: 5,
        },
      ],
    });
  });

  it("finds one that nothing leads to any more", async () => {
    const { files } = await inspect(
      {},
      { ...attachment, 91: file(90, "old.txt") },
    );

    expect(files.items).toMatchObject([{ isUnused: true, name: "old.txt" }]);
  });

  it("does not let a name pose as another one", async () => {
    // Would be shown as "invoice exe.pdf".
    const name = Buffer.from("\ufeffinvoice\u202Efdp.exe", "utf16le")
      .swap16()
      .toString("hex");
    const { files } = await inspect(
      {},
      attachment,
      `/AF [<< /F (x) /UF <${name}> /EF << /F 90 0 R >> >>]`,
    );

    expect(files.items[0].name).toBe("invoice fdp.exe");
  });

  it("gives a long list in part, with the full count", async () => {
    const { files } = await inspect(
      {},
      attachment,
      `/AF [${Array.from({ length: 300 }, (_, index) => file(90, `${index}`)).join(" ")}]`,
    );

    expect(files.count).toBe(300);
    expect(files.items).toHaveLength(200);
  });
});

describe("layers", () => {
  const layers = {
    60: "<< /Type /OCG /Name (Plan) >>",
    61: "<< /Type /OCG /Name (Prices) >>",
  };
  const settings = (entries: string) =>
    `/OCProperties << /OCGs [60 0 R 61 0 R] /D << ${entries} >> >>`;

  it.each([
    ["hidden by name", "/OFF [61 0 R]", [true, false]],
    ["hidden unless named", "/BaseState /OFF /ON [60 0 R]", [true, false]],
    ["all shown", "", [true, true]],
  ])("says which are shown: %s", async (_, entries, shown) => {
    const result = await inspect({}, layers, settings(entries));

    expect(result.layers.items).toEqual([
      { isShown: shown[0], name: "Plan" },
      { isShown: shown[1], name: "Prices" },
    ]);
  });

  it("finds a layer that is missing in the list", async () => {
    const result = await inspect(
      { 1: "/Resources << /Properties << /L 60 0 R >> >>" },
      { 60: layers[60] },
    );

    expect(result.layers.items).toEqual([{ isShown: true, name: "Plan" }]);
  });
});

describe("forms and annotations", () => {
  it("counts each field once, also those missing in the list", async () => {
    const { fields, hasXfaForm } = await inspect(
      { 1: "/Annots [41 0 R 42 0 R 44 0 R]", 2: "/Annots [43 0 R]" },
      {
        // One field in two places, with the value above them.
        40: "<< /FT /Tx /T (name) /V (Ann) /Kids [41 0 R 43 0 R] >>",
        41: widget(1, "/Parent 40 0 R"),
        42: widget(1, "/FT /Btn /T (agree) /V /Off"),
        43: widget(2, "/Parent 40 0 R"),
        44: widget(1, "/FT /Sig /T (sign)"),
      },
      "/AcroForm << /Fields [40 0 R 42 0 R] >>",
    );

    expect(hasXfaForm).toBe(false);
    expect(fields.count).toBe(3);
    expect(
      [...fields.items].sort((a, b) => (a.type < b.type ? -1 : 1)),
    ).toEqual([
      { count: 1, filledCount: 0, pageNumbers: [1], type: "button" },
      { count: 1, filledCount: 0, pageNumbers: [1], type: "signature" },
      { count: 1, filledCount: 1, pageNumbers: [1, 2], type: "text" },
    ]);
  });

  const field = { 60: "<< /FT /Tx /T (a) >>" };

  it.each([
    ["a missing form", "98 0 R", {}, 0],
    ["a form that is something else", "(form)", {}, 0],
    ["a missing list", "<< /Fields 98 0 R >>", {}, 0],
    ["a list that is something else", "<< /Fields 7 >>", {}, 0],
    ["a missing entry", "<< /Fields [60 0 R 98 0 R] >>", field, 1],
    ["an entry that is something else", "<< /Fields [(a) 60 0 R] >>", field, 1],
    [
      "a missing list within a field",
      "<< /Fields [60 0 R] >>",
      { 60: "<< /FT /Tx /T (a) /Kids 98 0 R >>" },
      1,
    ],
    [
      "a missing entry within a field",
      "<< /Fields [60 0 R] >>",
      {
        60: "<< /FT /Tx /T (a) /Kids [61 0 R 98 0 R] >>",
        61: "<< /T (b) /Parent 60 0 R >>",
      },
      1,
    ],
  ])(
    "does not claim to have all fields with %s",
    async (_, acroForm, objects, count) => {
      const result = await inspect({}, objects, `/AcroForm ${acroForm}`);

      expect(result.fields).toMatchObject({ count, isComplete: false });
      expect(result.annotations.isComplete).toBe(true);
      // The form in the other format, which can have scripts, would be there.
      expect(result.scripts.isComplete).toBe(acroForm.startsWith("<<"));
      expect(result.actions.isComplete).toBe(true);
    },
  );

  it.each([
    ["an empty list", "<< /Fields [] >>", {}, 0],
    ["no list", "<< /DA (x) >>", {}, 0],
    ["an empty value", "98 0 R", { 98: "null" }, 0],
    [
      "fields that are all there",
      "<< /Fields [60 0 R] >>",
      {
        60: "<< /FT /Tx /T (a) /Kids [61 0 R] >>",
        61: "<< /T (b) /Parent 60 0 R >>",
      },
      1,
    ],
  ])(
    "is sure about the fields with %s",
    async (_, acroForm, objects, count) => {
      const result = await inspect({}, objects, `/AcroForm ${acroForm}`);

      expect(result.fields).toMatchObject({ count, isComplete: true });
      expect(result.scripts.isComplete).toBe(true);
    },
  );

  it("does not rule out scripts if there is a form in the other format", async () => {
    const result = await inspect({}, {}, "/AcroForm << /Fields [] /XFA (x) >>");

    expect(result.hasXfaForm).toBe(true);
    expect(result.scripts).toMatchObject({ count: 0, isComplete: false });
    expect(result.files.isComplete).toBe(true);
  });
});

describe("annotations", () => {
  const annotation = (type: string, entries = "") =>
    `<< /Type /Annot /Subtype /${type} /Rect [0 0 9 9] ${entries} >>`;
  const read = async (...parts: Parameters<typeof threePages>) =>
    (await inspect(...parts)).annotations;

  it("lists each one with its page and words, without popups and form fields", async () => {
    const { count, isComplete, items } = await read({
      1: `/Annots [${annotation("Text", "/Contents (First\\rSecond) /T (Ann)")} << /Subtype /Popup >>
           ${widget(1, "/FT /Tx /T (name)")}]`,
      3: `/Annots [${annotation("Highlight", "/F 2")}
           ${annotation("Text", '/IRT 11 0 R /RC (<?xml version="1.0"?><body><p>A &lt; <b>B</b></p><p>C</p></body>)')}
           ${annotation("Stamp", "/Name /Approved")}
           ${annotation("FileAttachment", "/FS << /F (plan.txt) >>")}]`,
    });

    expect({ count, isComplete }).toEqual({ count: 5, isComplete: true });
    expect(items).toMatchObject([
      {
        author: "Ann",
        isHidden: false,
        isReply: false,
        pageNumber: 1,
        text: "First\nSecond",
        type: "Text",
      },
      { isHidden: true, pageNumber: 3, type: "Highlight" },
      { isReply: true, pageNumber: 3, text: "A < B\nC" },
      { name: "Approved", type: "Stamp" },
      { name: "plan.txt", type: "FileAttachment" },
    ]);
    // Nothing is made up for a highlight without words.
    expect(items[1].text).toBeUndefined();
  });

  it.each([
    ["a page", "/Dest [13 0 R /Fit]", { kind: "page", pageNumber: 3 }],
    ["a name", "/Dest (third)", { kind: "page", pageNumber: 3 }],
    ["an older name", "/Dest /second", { kind: "page", pageNumber: 2 }],
    [
      "an action",
      "/A << /S /GoTo /D [12 0 R /Fit] >>",
      { kind: "page", pageNumber: 2 },
    ],
    [
      "the next page",
      "/A << /S /Named /N /NextPage >>",
      { kind: "page", pageNumber: 2 },
    ],
    ["the page before the first", "/A << /S /Named /N /PrevPage >>", "unknown"],
    ["a page that is gone", "/Dest [99 0 R /Fit]", "unknown"],
    ["a name that is not there", "/Dest (nowhere)", "unknown"],
    ["nothing", "", "unknown"],
    [
      "a web address",
      "/Contents (a) /A << /S /URI /URI (https://example.com/a) >>",
      { address: "https://example.com/a", kind: "web" },
    ],
    [
      "another file",
      "/A << /S /GoToR /F (other.pdf) /D [0 /Fit] >>",
      { kind: "file", name: "other.pdf" },
    ],
    [
      "a script",
      "/A << /S /JavaScript /JS (app.alert\\(1\\)) >>",
      { kind: "action", type: "JavaScript" },
    ],
  ])("says that a link leads to %s", async (_, entries, target) => {
    const { items } = await read(
      { 1: `/Annots [${link(entries)}]` },
      {},
      `/Dests << /second [12 0 R /Fit] >>
       /Names << /Dests << /Names [(third) << /D [13 0 R /Fit] >>] >> >>`,
    );

    expect(items[0].target).toEqual(
      target === "unknown" ? { kind: "unknown" } : target,
    );
  });

  it("lists hundreds, and long comments in full", async () => {
    const comment = "word ".repeat(1_000).trim();
    const { count, items } = await read({
      2: `/Annots [${annotation("Text", `/Contents (${comment})`)}
           ${link("/Dest [11 0 R /Fit]").repeat(900)}]`,
    });

    expect(count).toBe(901);
    expect(items).toHaveLength(901);
    expect(items[0].text).toBe(comment);
  });

  it("leaves out links first if there are too many", async () => {
    const { count, items } = await read({
      1: `/Annots [${link("").repeat(5_000)} ${annotation("Text")}]`,
    });

    expect(count).toBe(5_001);
    expect(items).toHaveLength(5_000);
    expect(items[0].type).toBe("Text");
  });

  it.each([
    ["a missing list", "98 0 R", 0],
    ["a list that is something else", "(words)", 0],
    ["a missing entry", "[98 0 R]", 0],
    ["an entry that is something else", `[${annotation("Text")} 42]`, 1],
    ["an entry that is null", `[null ${annotation("Text")}]`, 1],
    ["an entry without its kind", `[${annotation("Text")} << /F 4 >>]`, 2],
  ])("does not claim to have all with %s", async (_, list, count) => {
    const result = await inspect({ 2: `/Annots ${list}` });

    // What can be read is still there.
    expect(result.annotations).toMatchObject({ count, isComplete: false });
    expect(result.annotations.items).toHaveLength(count);
    // Viewers find form fields in the same lists.
    expect(result.fields).toMatchObject({ count: 0, isComplete: false });
    // Everything else is searched for in the whole file.
    expect(result.files.isComplete).toBe(true);
    expect(result.scripts.isComplete).toBe(true);
  });

  it.each(["[]", "null", "98 0 R"])(
    "is sure that there are none with the list %s",
    async (list) => {
      const result = await inspect({ 1: `/Annots ${list}` }, { 98: "null" });

      expect(result.annotations).toMatchObject({ count: 0, isComplete: true });
      expect(result.fields.isComplete).toBe(true);
    },
  );

  it("tells words that cannot be read from no words", async () => {
    const { items } = await read({
      1: `/Annots [${[
        "",
        "/Contents ()",
        "/Contents (a)",
        "/Contents 98 0 R",
        "/RC 98 0 R",
        "/Contents 98 0 R /RC (b)",
      ]
        .map((entries) => annotation("Text", entries))
        .join(" ")}]`,
    });

    expect(
      items.map(({ isTextUnreadable, text }) => [text, isTextUnreadable]),
    ).toEqual([
      [undefined, false],
      [undefined, false],
      ["a", false],
      [undefined, true],
      [undefined, true],
      ["b", false],
    ]);
  });

  it("does not claim to have all if a part cannot be read", async () => {
    expect(
      await read({ 1: `/Annots [${annotation("Text")} 99 0 R]` }, broken),
    ).toMatchObject({ count: 1, isComplete: false });
  });
});

describe("links to web addresses", () => {
  const uri = (address: string, entries = "") =>
    `<< /S /URI /URI (https://example.com/${address}) ${entries} >>`;
  const webLink = (address: string, entries = "") =>
    link(`/A ${uri(address)} ${entries}`);
  const read = async (...parts: Parameters<typeof threePages>) => {
    const { annotations, webAddresses } = await inspect(...parts);

    return {
      annotations,
      places: webAddresses.items.map(({ address, pageNumber, place }) => [
        address?.replace("https://example.com/", ""),
        place,
        pageNumber,
      ]),
      webAddresses,
    };
  };

  it("are listed once for each place, in the order of the pages", async () => {
    const { annotations, places, webAddresses } = await read(
      {
        1: `/Annots [${webLink("b")} ${webLink("a")} 60 0 R]`,
        // The same link, the same action, and the same address once more.
        3: `/Annots [60 0 R ${link("/A 61 0 R")} ${webLink("a")}]`,
      },
      { 60: link("/A 61 0 R"), 61: uri("shared") },
    );

    expect(places).toEqual([
      ["b", "link", 1],
      ["a", "link", 1],
      ["shared", "link", 1],
      ["shared", "link", 3],
      ["shared", "link", 3],
      ["a", "link", 3],
    ]);
    expect(webAddresses).toMatchObject({ count: 6, isComplete: true });
    expect(annotations).toMatchObject({ count: 6, items: [], webLinkCount: 6 });
  });

  it("say where they are if it is not a link on a page", async () => {
    const { annotations, places, webAddresses } = await read(
      {
        1: `/AA << /O ${uri("page")} >>`,
        2: `/Annots [${widget(2, `/FT /Btn /T (b) /A ${uri("button")}`)} 64 0 R
             << /Type /Annot /Subtype /Screen /Rect [0 0 9 9] /A ${uri("screen")} >>]`,
      },
      {
        60: "<< /First 61 0 R /Last 61 0 R >>",
        61: `<< /Title (Chapter) /Parent 60 0 R /A ${uri("bookmark")} >>`,
        62: uri("left over"),
        63: `<< /FT /Tx /T (c) /Kids [64 0 R] /AA << /K ${uri("field")} >> >>`,
        64: widget(2, "/Parent 63 0 R"),
        // Nothing says what this is for, but something leads to it.
        65: `<< /Something ${uri("elsewhere")} >>`,
      },
      `/OpenAction ${uri("document")} /Outlines 60 0 R /Private 65 0 R
       /AcroForm << /Fields [63 0 R] >>`,
    );

    expect(places).toEqual([
      ["page", "page", 1],
      ["button", "field", 2],
      ["screen", "annotation", 2],
      ["field", "field", 2],
      ["document", "document", undefined],
      ["bookmark", "bookmark", undefined],
      ["elsewhere", undefined, undefined],
      ["left over", undefined, undefined],
    ]);
    expect(
      webAddresses.items.map(({ bookmark, isUnused, trigger }) =>
        [trigger, bookmark, isUnused].join(),
      ),
    ).toEqual([
      "event,,false",
      "click,,false",
      "click,,false",
      "event,,false",
      "open,,false",
      "click,Chapter,false",
      "click,,false",
      "click,,true",
    ]);
    // Only the area for media. Form fields are listed apart.
    expect(annotations).toMatchObject({ count: 1, webLinkCount: 0 });
  });

  it.each([
    ["a description", "/Contents (Read this)", { text: "Read this" }],
    [
      "a description that cannot be read",
      "/Contents 98 0 R",
      { isTextUnreadable: true },
    ],
    ["an author", "/T (Ann)", { author: "Ann" }],
    ["a flag that hides it", "/F 2", { isHidden: true }],
    [
      "something that happens on its own",
      "/AA << /E << /S /JavaScript /JS (a) >> >>",
      { hasFurtherActions: true },
    ],
  ])("stay among the annotations with %s", async (_, entries, expected) => {
    const { annotations, places } = await read({
      2: `/Annots [${webLink("plain")} ${webLink("a", entries)}]`,
    });

    expect(annotations).toMatchObject({
      count: 2,
      items: [
        {
          pageNumber: 2,
          target: { address: "https://example.com/a", kind: "web" },
          type: "Link",
          ...expected,
        },
      ],
      webLinkCount: 1,
    });
    expect(places).toEqual([
      ["plain", "link", 2],
      ["a", "link", 2],
    ]);
  });

  it("stay among the annotations if another action follows", async () => {
    const { annotations, places } = await read(
      {
        1: `/Annots [${link(`/A ${uri("first", `/Next [${uri("second")} << /S /Launch /F (calc.exe) >>]`)}`)}
             ${link("/A 60 0 R")} ${link(`/A << /S /GoTo /D [12 0 R /Fit] /Next ${uri("third")} >>`)}]`,
      },
      // It is a script, and listed as such.
      { 60: uri("script", "/JS (app.alert\\(1\\))") },
    );

    expect(places).toEqual([
      ["first", "link", 1],
      ["second", "link", 1],
      ["third", "link", 1],
    ]);
    expect(annotations.webLinkCount).toBe(0);
    expect(annotations.items).toMatchObject([
      { hasFurtherActions: true, target: { kind: "web" } },
      { hasFurtherActions: false, target: { kind: "web" } },
      { hasFurtherActions: true, target: { kind: "page", pageNumber: 2 } },
    ]);
  });

  it("tell a former address of a link from where the link leads now", async () => {
    const { annotations, webAddresses } = await read({
      1: `/Annots [
        ${link(`/A << /S /GoTo /D [13 0 R /Fit] >> /PA ${uri("page before")}`)}
        ${link(`/Dest [12 0 R /Fit] /PA ${uri("place before")}`)}
        ${webLink("now", `/PA ${uri("address before", `/Next ${uri("after that")}`)}`)}
        ${webLink("current")}]`,
    });

    expect(
      webAddresses.items.map(({ address, pageNumber, place, trigger }) => [
        address?.replace("https://example.com/", ""),
        trigger,
        place,
        pageNumber,
      ]),
    ).toEqual([
      ["page before", "former", "link", 1],
      ["place before", "former", "link", 1],
      ["now", "click", "link", 1],
      ["address before", "former", "link", 1],
      ["after that", "former", "link", 1],
      ["current", "click", "link", 1],
    ]);
    expect(webAddresses).toMatchObject({ count: 6, formerCount: 4 });
    // Each link still has only one action.
    expect(annotations).toMatchObject({
      count: 4,
      items: [
        { hasFurtherActions: false, target: { kind: "page", pageNumber: 3 } },
        { hasFurtherActions: false, target: { kind: "page", pageNumber: 2 } },
      ],
      webLinkCount: 2,
    });
  });

  it("count a former address as a link only where one still leads there", async () => {
    const { webAddresses } = await read(
      {
        1: `/Annots [${link("/PA 60 0 R")} ${link("/A 61 0 R /PA 61 0 R")}]`,
        2: `/Annots [${link("/A 60 0 R")}
             ${widget(2, `/FT /Btn /T (b) /PA ${uri("not of a link")}`)}]`,
      },
      { 60: uri("shared"), 61: uri("same") },
    );

    expect(
      webAddresses.items.map(({ address, pageNumber, place, trigger }) => [
        address?.replace("https://example.com/", ""),
        trigger,
        place,
        pageNumber,
      ]),
    ).toEqual([
      ["shared", "former", "link", 1],
      ["same", "click", "link", 1],
      ["shared", "click", "link", 2],
      // Only links have former addresses. It cannot be told what this one is.
      ["not of a link", "click", undefined, undefined],
    ]);
    expect(webAddresses.formerCount).toBe(1);
  });

  it("take for a bookmark only what the outline of the document has", async () => {
    const bookmark = (title: string, entries: string) =>
      `<< /Title (${title}) /A ${uri(title)} ${entries} >>`;
    const lookalike = {
      70: bookmark("private", "/Parent 71 0 R"),
      71: "<< >>",
    };
    const readBookmarks = async (objects: object, catalog: string) => {
      const { webAddresses } = await read(
        {},
        { ...lookalike, ...objects },
        `${catalog} /Private 70 0 R`,
      );

      expect(webAddresses).toMatchObject({ isComplete: true });

      return webAddresses.items.map(({ address, bookmark, place }) =>
        [address?.replace("https://example.com/", ""), place, bookmark].join(),
      );
    };

    // The document has no bookmarks at all.
    expect(await readBookmarks({}, "")).toEqual(["private,,"]);

    const outline = {
      60: "<< /First 61 0 R /Last 64 0 R >>",
      61: bookmark("one", "/Parent 60 0 R /First 62 0 R /Next 64 0 R"),
      62: bookmark("one a", "/Parent 61 0 R /Next 63 0 R"),
      63: bookmark("one b", "/Parent 61 0 R /Prev 62 0 R"),
      // It leads back to the first one.
      64: bookmark("two", "/Parent 60 0 R /Prev 61 0 R /Next 61 0 R"),
    };

    expect(await readBookmarks(outline, "/Outlines 60 0 R")).toEqual([
      "one,bookmark,one",
      "one a,bookmark,one a",
      "one b,bookmark,one b",
      "two,bookmark,two",
      "private,,",
    ]);

    // Nothing leads to the last one in the way that viewers go. It is not left out.
    expect(
      (
        await readBookmarks(
          {
            ...outline,
            61: bookmark("one", "/Parent 60 0 R /First 62 0 R /Next 98 0 R"),
          },
          "/Outlines 60 0 R",
        )
      ).sort(),
    ).toEqual([
      "one a,bookmark,one a",
      "one b,bookmark,one b",
      "one,bookmark,one",
      "private,,",
      "two,,",
    ]);
  });

  it("are counted even if the address cannot be read", async () => {
    const { annotations, webAddresses } = await read({
      2: `/Annots [${link("/A << /S /URI /URI 98 0 R >>")} ${link("/A << /S /URI >>")}]`,
    });

    expect(annotations).toMatchObject({ count: 2, webLinkCount: 2 });
    expect(webAddresses).toMatchObject({
      count: 2,
      items: [{ pageNumber: 2 }, { pageNumber: 2 }],
    });
    expect(webAddresses.items[0].address).toBeUndefined();
  });

  it("keep what can be read of a damaged list", async () => {
    const { annotations, webAddresses } = await read(
      { 1: `/Annots [98 0 R ${webLink("a")} 99 0 R]` },
      broken,
    );

    expect(annotations).toMatchObject({
      count: 1,
      isComplete: false,
      webLinkCount: 1,
    });
    expect(webAddresses).toMatchObject({ count: 1, isComplete: false });
  });

  it("leave out ordinary links first if there are too many", async () => {
    const { annotations, webAddresses } = await read(
      {
        1: `/Annots [${link("/A 60 0 R").repeat(5_100)}]`,
      },
      { 60: uri("a") },
      `/OpenAction ${uri("open")}`,
    );

    expect(webAddresses.count).toBe(5_101);
    expect(webAddresses.items).toHaveLength(5_000);
    expect(webAddresses.items[0]).toMatchObject({
      address: "https://example.com/open",
      trigger: "open",
    });
    expect(annotations).toMatchObject({
      count: 5_100,
      items: [],
      webLinkCount: 5_100,
    });
  });

  it("do not multiply without limit if many links share many actions", async () => {
    const { webAddresses } = await read(
      { 1: `/Annots [${link("/A 1000 0 R").repeat(3_000)}]` },
      Object.fromEntries(
        Array.from({ length: 1_000 }, (_, index) => [
          1_000 + index,
          // The last one leads to the first one again.
          uri(`${index}`, `/Next ${1_000 + ((index + 1) % 1_000)} 0 R`),
        ]),
      ),
    );

    // Each of the actions is still there, if only without its place.
    expect(webAddresses.count).toBe(3_000 * 21 + 1_000 - 21);
    expect(webAddresses.items[0]).toMatchObject({
      address: "https://example.com/21",
    });
    expect(webAddresses.items[0].place).toBeUndefined();
  });
});

describe("pages of what was found", () => {
  it("names every page that starts a script or another action", async () => {
    const { actions, scripts } = await inspect(
      {
        1: `/Annots [${link("/A 60 0 R")}]`,
        3: `/Annots [${link("/A 60 0 R")} ${link("/A 60 0 R")}]
            /AA << /O << /S /Launch /F (a) >> >>`,
      },
      { 60: "<< /S /JavaScript /JS (shared) >>" },
      "/OpenAction << /S /JavaScript /JS (open) >>",
    );

    expect(
      scripts.items
        .map(({ detail, pageNumbers }) => `${detail}: ${pageNumbers}`)
        .sort(),
    ).toEqual(["open: ", "shared: 1,3"]);
    expect(actions.items).toMatchObject([{ pageNumbers: [3], type: "Launch" }]);
  });

  it("does not name a page for a field or signature that is on none", async () => {
    const { fields, signatures } = await inspect(
      {},
      {
        60: "<< /FT /Sig /T (a) /V 61 0 R >>",
        61: "<< /Type /Sig /ByteRange [0 1 2 3] /Contents <00> >>",
      },
      "/AcroForm << /Fields [60 0 R] >>",
    );

    expect(fields.items).toMatchObject([{ pageNumbers: [] }]);
    expect(signatures.items).toMatchObject([{ pageNumbers: [] }]);
  });

  it("finds the page of a signature through the field above its place", async () => {
    const { signatures } = await inspect(
      { 2: "/Annots [62 0 R]" },
      {
        60: "<< /FT /Sig /T (a) /V 61 0 R /Kids [62 0 R] >>",
        61: "<< /Type /Sig /ByteRange [0 1 2 3] /Contents <00> >>",
        // Leads in a circle, as damaged files can.
        62: widget(2, "/Parent 63 0 R"),
        63: "<< /Parent 60 0 R /Kids [62 0 R] >>",
      },
      "/AcroForm << /Fields [60 0 R] >>",
    );

    expect(signatures.items).toMatchObject([{ pageNumbers: [2] }]);
  });
});

describe("XMP metadata of objects", () => {
  it("names the object and every page that shows it", async () => {
    const { objectXmp, xmp: documentXmp } = await inspect(
      {
        1: "/Metadata 70 0 R",
        2: "/Resources << /XObject << /A 50 0 R >> /Properties << /MC0 60 0 R >> >>",
        3: "/Resources << /XObject << /B 51 0 R >> >>",
      },
      {
        50: form(
          "",
          "/Metadata 71 0 R /Resources << /XObject << /B 51 0 R >> >>",
        ),
        51: [`${picture(1)[0]} /Metadata 72 0 R`, "x"],
        60: "<< /Metadata 73 0 R >>",
        70: xmp("<page/>"),
        71: xmp("<drawing/>"),
        72: xmp("<picture/>"),
        73: xmp("<content/>"),
      },
    );

    expect(documentXmp).toEqual({ status: "none" });
    expect(objectXmp).toMatchObject({ count: 4, isComplete: true });
    expect(
      Object.fromEntries(
        objectXmp.items.map(({ isUnused, objectType, pageNumbers, xmp }) => [
          objectType,
          [pageNumbers, isUnused, xmp.status === "found" && xmp.text],
        ]),
      ),
    ).toEqual({
      content: [[2], false, "<content/>"],
      drawing: [[2], false, "<drawing/>"],
      page: [[1], false, "<page/>"],
      picture: [[2, 3], false, "<picture/>"],
    });
  });

  it("finds a reference to nothing that has the next free number", async () => {
    // pdf-lib would give this number to an object of its own.
    const { objectXmp } = await inspect({ 2: "/Metadata 24 0 R" });

    expect(objectXmp.items).toMatchObject([
      { objectType: "page", pageNumbers: [2], xmp: { status: "unreadable" } },
    ]);
  });

  it("does not hide what it cannot read or attribute", async () => {
    const { objectXmp } = await inspect(
      { 1: "/Metadata 98 0 R" },
      {
        60: "<< /Metadata 71 0 R >>",
        70: xmp("<alone/>"),
        71: ["/Type /Metadata /Subtype /XML /Filter /FlateDecode", "x"],
      },
    );

    expect(objectXmp.items).toMatchObject([
      { objectType: "page", pageNumbers: [1], xmp: { status: "unreadable" } },
      { isUnused: true, objectType: "unknown", xmp: { status: "unreadable" } },
      {
        isUnused: true,
        objectType: "unknown",
        pageNumbers: [],
        xmp: { status: "found", text: "<alone/>" },
      },
    ]);
  });
});

describe("signatures", () => {
  /** A file of the given length, with a signature about some of it. */
  function sign(getRange: (length: number) => string, end = ""): Uint8Array {
    const create = (range: string) =>
      Buffer.from(
        createPdf(
          threePages(
            { 1: "/Annots [80 0 R]" },
            {
              80: widget(1, "/FT /Sig /T (s) /V 85 0 R"),
              85: `<< /Type /Sig /Name (Ann) /SubFilter /adbe.pkcs7.detached /ByteRange ${range} /Contents <00> >>`,
            },
            "/AcroForm << /SigFlags 3 /Fields [80 0 R] >>",
          ),
        ),
      ).toString("latin1");
    const width = 40;
    const { length } = create(" ".repeat(width));

    return encode(create(getRange(length).padEnd(width)) + end);
  }

  it.each([
    [
      "everything",
      (length: number) => `[0 10 20 ${length - 20}]`,
      "",
      "whole-file",
    ],
    [
      "everything but line breaks",
      (length: number) => `[0 10 20 ${length - 20}]`,
      "\r\n",
      "whole-file",
    ],
    [
      "what was there before",
      (length: number) => `[0 10 20 ${length - 20}]`,
      "% more",
      "part",
    ],
    ["only the beginning", () => "[0 10 20 30]", "", "part"],
    ["more than there is", () => "[0 10 20 99999]", "", "unknown"],
    ["parts in the wrong order", () => "[0 50 20 30]", "", "unknown"],
    ["an odd number of values", () => "[0 10 20]", "", "unknown"],
  ])("finds one about %s", async (_, getRange, end, coverage) => {
    const { signatures } = await inspectPdf(sign(getRange, end));

    expect(signatures).toMatchObject({
      count: 1,
      items: [
        {
          coverage,
          format: "adbe.pkcs7.detached",
          isUnused: false,
          kind: "signature",
          pageNumbers: [1],
          statedName: "Ann",
        },
      ],
    });
  });

  it("does not count a field that nobody has signed", async () => {
    const result = await inspect(
      { 1: "/Annots [80 0 R]" },
      { 80: widget(1, "/FT /Sig /T (s)") },
      "/AcroForm << /Fields [80 0 R] >>",
    );

    expect(result.signatures.count).toBe(0);
    expect(result.fields.items).toEqual([
      { count: 1, filledCount: 0, pageNumbers: [1], type: "signature" },
    ]);
  });

  it.each([
    ["/P 1", "nothing"],
    ["/P 3", "forms-and-comments"],
    ["", "forms"],
  ])("reads what a certified document allows: %s", async (level, limit) => {
    const result = await inspect(
      {},
      {
        85: `<< /Type /Sig /ByteRange [0 1 2 3] /Contents <00> /Reference [
          << /TransformMethod /DocMDP /TransformParams << ${level} >> >>] >>`,
      },
      "/Perms << /DocMDP 85 0 R >>",
    );

    expect(result.changeLimit).toBe(limit);
  });
});

describe("actions", () => {
  const script = (code: string, entries = "") =>
    `<< /S /JavaScript /JS (${code}) ${entries} >>`;

  it("finds scripts wherever they are, and says what starts them", async () => {
    const { scripts } = await inspect(
      {
        1: `/AA << /O ${script("page")} >>`,
        2: `/Annots [${link(`/A << /S /GoTo /D [11 0 R /Fit] /Next ${script("after link")} >>`)}]`,
        3: `/Annots [${widget(3, `/FT /Tx /T (t) /AA << /K ${script("key")} >>`)}]`,
      },
      { 75: ["", "long script"], 76: script("unused") },
      `/OpenAction << /S /Named /N /NextPage /Next ${script("open")} >>
       /Names << /JavaScript << /Names [(a) << /S /JavaScript /JS 75 0 R >>] >> >>`,
    );

    expect(
      scripts.items
        .map(({ detail, isUnused, trigger }) =>
          [detail, trigger, isUnused ? "unused" : "used"].join(": "),
        )
        .sort(),
    ).toEqual([
      "after link: click: used",
      "key: event: used",
      "long script: open: used",
      "open: open: used",
      "page: event: used",
      "unused: click: unused",
    ]);
  });

  it("does not take a former script of a link for one that runs", async () => {
    const { annotations, scripts } = await inspect(
      {
        1: `/Annots [${link(`/A << /S /GoTo /D [12 0 R /Fit] >> /PA ${script("before")}`)}
             ${link("/PA 60 0 R")}]`,
        3: `/Annots [${link("/A 60 0 R")}]`,
      },
      { 60: script("both") },
    );

    expect(
      scripts.items
        .map(({ detail, pageNumbers, trigger }) => [
          detail,
          trigger,
          ...pageNumbers,
        ])
        .sort(),
    ).toEqual([
      ["before", "former", 1],
      // Only where it still runs.
      ["both", "click", 3],
    ]);
    expect(scripts).toMatchObject({ count: 2, formerCount: 1 });
    expect(annotations.items[0].hasFurtherActions).toBe(false);
  });

  it("gives web addresses and other actions apart, as text", async () => {
    const result = await inspect(
      {
        1: `/Annots [
          ${link("/A << /S /URI /URI (https://example.com/a) >>")}
          ${link("/A << /S /SubmitForm /F << /FS /URL /F (https://example.com/form) >> >>")}]`,
      },
      {},
      "/OpenAction << /S /Launch /F (calc.exe) >>",
    );

    expect(result.webAddresses.items).toMatchObject([
      {
        address: "https://example.com/a",
        pageNumber: 1,
        place: "link",
        trigger: "click",
      },
    ]);
    expect(
      result.actions.items
        .map(({ detail, trigger, type }) => [type, trigger, detail])
        .sort(),
    ).toEqual([
      ["Launch", "open", "calc.exe"],
      ["SubmitForm", "click", "https://example.com/form"],
    ]);
    expect(result.scripts.count).toBe(0);
  });

  const outlines = (entries: string) => ({
    60: "<< /First 61 0 R /Last 61 0 R >>",
    61: `<< /Title (a) /Parent 60 0 R ${entries} >>`,
  });
  const next = (item: string) =>
    `/OpenAction << /S /GoTo /D [11 0 R /Fit] /Next ${item} >>`;

  it.each([
    ["on opening", {}, {}, "/OpenAction 98 0 R"],
    ["on opening, as something else", {}, {}, "/OpenAction 7"],
    ["without its kind", {}, {}, "/OpenAction << /D [11 0 R /Fit] >>"],
    ["after another one", {}, {}, next("98 0 R")],
    ["in a list after another one", {}, {}, next("[98 0 R]")],
    ["of the document", {}, {}, "/AA << /WC 98 0 R >>"],
    ["of a page", { 1: "/AA << /O 98 0 R >>" }, {}, ""],
    ["in a missing list of a page", { 1: "/AA 98 0 R" }, {}, ""],
    ["of a link", { 2: `/Annots [${link("/A 98 0 R")}]` }, {}, ""],
    [
      "of a field that is on no page",
      {},
      { 60: "<< /FT /Tx /T (a) /AA << /K 98 0 R >> >>" },
      "/AcroForm << /Fields [60 0 R] >>",
    ],
    ["of a bookmark", {}, outlines("/A 98 0 R"), "/Outlines 60 0 R"],
    [
      "by its name",
      {},
      {},
      "/Names << /JavaScript << /Names [(a) 98 0 R] >> >>",
    ],
    ["in a missing list of names", {}, {}, "/Names << /JavaScript 98 0 R >>"],
    [
      "in a missing part of the names",
      {},
      {},
      "/Names << /JavaScript << /Kids [98 0 R] >> >>",
    ],
    ["in missing names", {}, {}, "/Names 98 0 R"],
  ])(
    "does not rule out any action if one cannot be read: %s",
    async (_, pageEntries, objects, catalog) => {
      const result = await inspect(pageEntries, objects, catalog);

      for (const search of ["actions", "scripts", "webAddresses"] as const) {
        expect(result[search], search).toMatchObject({
          count: 0,
          isComplete: false,
        });
      }

      // They are searched for in the whole file.
      expect(result.files.isComplete).toBe(true);
      expect(result.annotations.isComplete).toBe(true);
    },
  );

  it("keeps the actions that can be read next to one that cannot", async () => {
    const result = await inspect(
      { 1: `/Annots [${link("/A << /S /URI /URI (https://example.com) >>")}]` },
      {},
      `/OpenAction ${script("open", "/Next 98 0 R")}`,
    );

    expect(result.scripts).toMatchObject({ count: 1, isComplete: false });
    expect(result.webAddresses).toMatchObject({ count: 1, isComplete: false });
  });

  it.each([
    ["a place to open at", {}, {}, "/OpenAction [11 0 R /Fit]"],
    ["an empty value", {}, { 98: "null" }, "/OpenAction 98 0 R /AA 98 0 R"],
    [
      "actions that only move around",
      {},
      {},
      next("<< /S /Named /N /NextPage >>"),
    ],
    [
      "actions in a circle",
      {},
      { 60: "<< /S /GoTo /Next 60 0 R >>" },
      "/OpenAction 60 0 R",
    ],
    [
      "a bookmark to a page",
      {},
      outlines("/Dest [11 0 R /Fit]"),
      "/Outlines 60 0 R",
    ],
    [
      "names for other things",
      {},
      {},
      "/Names << /Dests << /Names [(a) 98 0 R] >> >>",
    ],
    [
      "a video, whose A is how to play it",
      { 1: "/Annots [<< /Subtype /Movie /Rect [0 0 9 9] /A true >>]" },
      {},
      "",
    ],
    [
      "a tag, whose A are its attributes",
      {},
      { 60: "<< /K 61 0 R >>", 61: "<< /S /P /P 60 0 R /T (a) /A 98 0 R >>" },
      "/StructTreeRoot 60 0 R",
    ],
    [
      "a resource with such a name",
      { 1: "/Resources << /XObject << /A 50 0 R /AA 50 0 R >> >>" },
      { 50: form("q") },
      "",
    ],
    [
      "one in a part that nothing leads to",
      {},
      { 60: "<< /Subtype /Link /Rect [0 0 9 9] /A 98 0 R >>" },
      "",
    ],
  ])(
    "is sure that there are no actions with %s",
    async (_, pageEntries, objects, catalog) => {
      const result = await inspect(pageEntries, objects, catalog);

      for (const search of ["actions", "scripts", "webAddresses"] as const) {
        expect(result[search], search).toMatchObject({
          count: 0,
          isComplete: true,
        });
      }
    },
  );

  it("says if what an action does cannot be read", async () => {
    const result = await inspect(
      {
        1: `/Annots [${[
          "/S /JavaScript /JS 98 0 R",
          "/S /JavaScript /JS 70 0 R",
          "/S /JavaScript /JS ()",
          "/S /JavaScript /JS (a)",
          "/S /Launch /F 98 0 R",
          "/S /Launch /F (b)",
          "/S /ResetForm",
        ]
          .map((entries) => link(`/A << ${entries} >>`))
          .join(" ")}]`,
      },
      { 70: [flate, damaged] },
    );
    const describeAll = (items: PdfInspection["actions"]["items"]) =>
      items
        .map(({ detail, isDetailUnreadable, type }) =>
          [type, detail, isDetailUnreadable].join(" "),
        )
        .sort();

    expect(describeAll(result.scripts.items)).toEqual([
      "JavaScript  false",
      "JavaScript  true",
      "JavaScript  true",
      "JavaScript a false",
    ]);
    expect(describeAll(result.actions.items)).toEqual([
      "Launch  true",
      "Launch b false",
      "ResetForm  false",
    ]);
    // Each one is known, so none is missing.
    expect(result.scripts.isComplete).toBe(true);
  });

  it("does not take tags for actions", async () => {
    const result = await inspect(
      {},
      {
        50: "<< /Type /StructElem /S /Sound /P 51 0 R >>",
        51: "<< /Type /StructTreeRoot /K 50 0 R >>",
      },
      "/StructTreeRoot 51 0 R /Lang (en-GB)",
    );

    expect(result.actions.count).toBe(0);
    expect(result).toMatchObject({ isTagged: true, language: "en-GB" });
  });
});

describe("earlier versions", () => {
  async function save(useObjectStreams: boolean): Promise<string> {
    const pdf = await PDFDocument.create();

    pdf.addPage();

    return Buffer.from(await pdf.save({ useObjectStreams })).toString("latin1");
  }
  const count = async (text: string) =>
    (await inspectPdf(encode(text))).earlierVersionCount;
  const update = (text: string) =>
    `${text}\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Root 2 0 R /Size 9 >>\nstartxref\n${text.length + 1}\n%%EOF\n`;

  it.each([true, false])(
    "counts each time that something was added",
    async (useObjectStreams) => {
      const original = await save(useObjectStreams);

      expect(await count(original)).toBe(0);
      expect(await count(update(original))).toBe(1);
      expect(await count(update(update(original)))).toBe(2);
    },
  );

  it("ignores the empty list that Word adds, and the first one of web files", async () => {
    const original = await save(false);

    expect(
      await count(
        `${original}\nxref\n0 0\ntrailer\n<< /Root 2 0 R >>\nstartxref\n${original.length + 1}\n%%EOF`,
      ),
    ).toBe(0);
    expect(await count(`${original}\nstartxref\n0\n%%EOF\n`)).toBe(0);
  });

  it("says nothing if the file has no usable list", async () => {
    expect(
      (await inspectPdf(createPdf(threePages()))).earlierVersionCount,
    ).toBeUndefined();
  });
});
