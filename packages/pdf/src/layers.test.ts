import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFObject,
} from "pdf-lib";
import {
  OPS,
  VerbosityLevel,
  getDocument,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IncompatibleLayersError, LocalPdfAdapter } from "./index";
import { organizePages } from "./organize";
import {
  createPdf,
  findPagesWithContent,
  load,
  readRawContent,
  type PdfObjects,
} from "./testing/markedPdf";

const adapter = new LocalPdfAdapter();

/** Draws a square. The letter is its color, so that it can be recognized. */
const draw = (letter: string) =>
  `${(letter.charCodeAt(0) / 255).toFixed(4)} 0 0 rg 0 0 9 9 re f`;
/** Draws a square on a layer, or on a rule about layers, that the page lists. */
const drawOn = (resource: string, letter: string) =>
  `/OC /${resource} BDC ${draw(letter)} EMC`;
const layer = (title: string, entries = "") =>
  `<< /Type /OCG /Name (${title}) ${entries} >>`;

type LayeredPage = Readonly<{ content: string; entries?: string }>;

/** Layers are objects 51 and up, by default "one", "two", and "three". */
function layeredPdf(
  pages: readonly LayeredPage[],
  settings: string | undefined,
  objects: PdfObjects = {},
): Uint8Array {
  return createPdf({
    1: `<< /Type /Catalog /Pages 2 0 R ${settings === undefined ? "" : `/OCProperties ${settings}`} >>`,
    2: `<< /Type /Pages /Count ${pages.length} /MediaBox [0 0 99 99]
           /Kids [${pages.map((_, index) => `${11 + index} 0 R`).join(" ")}] >>`,
    ...Object.fromEntries(
      pages.flatMap(({ content, entries = "" }, index) => [
        [
          11 + index,
          `<< /Type /Page /Parent 2 0 R /Contents ${21 + index} 0 R ${entries} >>`,
        ],
        [21 + index, ["", content]],
      ]),
    ),
    51: layer("one"),
    52: layer("two"),
    53: layer("three"),
    ...objects,
  });
}

const useLayers = (resources: string) =>
  `/Resources << /Properties << ${resources} >> >>`;

/** One page that draws A, B, and C, each on a layer of its own. */
const threeLayers = (configuration: string, objects?: PdfObjects) =>
  layeredPdf(
    [
      {
        content: [drawOn("L1", "A"), drawOn("L2", "B"), drawOn("L3", "C")].join(
          " ",
        ),
        entries: useLayers("/L1 51 0 R /L2 52 0 R /L3 53 0 R"),
      },
    ],
    `<< /OCGs [51 0 R 52 0 R 53 0 R] /D << ${configuration} >> >>`,
    objects,
  );

const plainPdf = layeredPdf([{ content: draw("x") }], undefined);

/** What PDF.js shows on each page, by the letters that were drawn. */
async function readVisible(
  bytes: Uint8Array,
  intent: "display" | "print" = "display",
): Promise<string[]> {
  const task = getDocument({
    data: bytes.slice(),
    verbosity: VerbosityLevel.ERRORS,
  });
  const document = await task.promise;
  const layers = await document.getOptionalContentConfig({ intent });
  const pages: string[] = [];

  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const { argsArray, fnArray } = await page.getOperatorList({ intent });
    const shown: boolean[] = [];
    let letters = "";

    fnArray.forEach((operator, index) => {
      const args = argsArray[index] as unknown[] | null;

      if (operator === OPS.beginMarkedContentProps) {
        shown.push(args?.[0] !== "OC" || layers.isVisible(args[1]));
      } else if (operator === OPS.beginMarkedContent) {
        shown.push(true);
      } else if (operator === OPS.endMarkedContent) {
        shown.pop();
      } else if (operator === OPS.setFillRGBColor && !shown.includes(false)) {
        letters += String.fromCharCode(
          parseInt(String(args?.[0]).slice(1, 3), 16),
        );
      }
    });
    pages.push(letters);
  }

  await task.destroy();

  return pages;
}

async function splitPages(
  document: Uint8Array,
  start: number,
  end = start,
): Promise<Uint8Array> {
  const [output] = await adapter.split({ document, ranges: [{ end, start }] });

  return output;
}

const merge = (...documents: readonly Uint8Array[]) =>
  adapter.merge({ documents });

/** The layer settings of a file, with the names of layers in place of them. */
async function readSettings(bytes: Uint8Array) {
  const { catalog, context } = await PDFDocument.load(bytes, {
    updateMetadata: false,
  });
  const describeObject = (object: PDFObject | undefined): unknown => {
    const value = context.lookup(object);

    if (value instanceof PDFArray) {
      return value.asArray().map(describeObject);
    }

    if (!(value instanceof PDFDict)) {
      return String(value);
    }

    return value.get(PDFName.of("Type")) === PDFName.of("OCG")
      ? String(value.get(PDFName.of("Name")))
      : Object.fromEntries(
          value
            .entries()
            .map(([key, item]) => [
              key.asString().slice(1),
              describeObject(item),
            ]),
        );
  };
  const settings = catalog.get(PDFName.of("OCProperties"));

  return settings === undefined
    ? undefined
    : (describeObject(settings) as {
        Configs?: unknown;
        D: Record<string, unknown>;
        OCGs: unknown[];
      });
}

/** Splitting and merging have to show exactly what the source shows. */
async function expectSameVisibility(
  source: Uint8Array,
  expected: readonly string[],
  intent?: "display" | "print",
) {
  expect(await readVisible(source, intent)).toEqual(expected);
  expect(
    await readVisible(await splitPages(source, 1, expected.length), intent),
  ).toEqual(expected);
  expect(await readVisible(await merge(source, plainPdf), intent)).toEqual([
    ...expected,
    "x",
  ]);
  expect(await readVisible(await merge(plainPdf, source), intent)).toEqual([
    "x",
    ...expected,
  ]);
}

describe("layers after splitting and merging", () => {
  it.each([
    ["the ones that are off", "/OFF [51 0 R 53 0 R]", "B"],
    ["all but the ones that are on", "/BaseState /OFF /ON [53 0 R]", "C"],
    [
      "one that is both on and off",
      "/BaseState /OFF /ON [51 0 R 52 0 R] /OFF [52 0 R]",
      "A",
    ],
    ["none", "/Order [51 0 R 52 0 R 53 0 R]", "ABC"],
  ])("stay hidden: %s", async (_, configuration, expected) => {
    await expectSameVisibility(threeLayers(configuration), [expected]);
  });

  it("stay hidden in forms and annotations", async () => {
    await expectSameVisibility(
      layeredPdf(
        [
          {
            content: "/Form Do /Shown Do",
            entries:
              "/Resources << /XObject << /Form 31 0 R /Shown 32 0 R >> >>",
          },
          { content: draw("c"), entries: "/Annots [33 0 R 34 0 R]" },
        ],
        "<< /OCGs [51 0 R 52 0 R 53 0 R] /D << /OFF [51 0 R 52 0 R] >> >>",
        {
          31: [
            "/Type /XObject /Subtype /Form /BBox [0 0 9 9] /OC 51 0 R",
            draw("A"),
          ],
          32: [
            "/Type /XObject /Subtype /Form /BBox [0 0 9 9] /OC 53 0 R",
            draw("B"),
          ],
          33: "<< /Type /Annot /Subtype /Stamp /F 4 /Rect [0 0 9 9] /OC 52 0 R /AP << /N 35 0 R >> >>",
          34: "<< /Type /Annot /Subtype /Stamp /F 4 /Rect [0 0 9 9] /OC 53 0 R /AP << /N 36 0 R >> >>",
          35: ["/Type /XObject /Subtype /Form /BBox [0 0 9 9]", draw("D")],
          36: ["/Type /XObject /Subtype /Form /BBox [0 0 9 9]", draw("E")],
        },
      ),
      ["B", "cE"],
    );
  });

  it.each([
    ["/P /AnyOn", true],
    ["/P /AllOn", false],
    ["/P /AnyOff", true],
    ["/P /AllOff", false],
    ["/VE [/And 51 0 R 52 0 R]", false],
    ["/VE [/Or 51 0 R 52 0 R]", true],
    ["/VE [/And 51 0 R [/Not 52 0 R]]", true],
    ["/VE [/Not 51 0 R]", false],
  ])("decide what is shown by a rule: %s", async (rule, isShown) => {
    // The page uses the layers only through the rule. The first one is on.
    await expectSameVisibility(
      layeredPdf(
        [{ content: drawOn("Rule", "A"), entries: useLayers("/Rule 54 0 R") }],
        "<< /OCGs [51 0 R 52 0 R] /D << /OFF [52 0 R] >> >>",
        { 54: `<< /Type /OCMD /OCGs [51 0 R 52 0 R] ${rule} >>` },
      ),
      [isShown ? "A" : ""],
    );
  });

  it("differ between the screen and paper as before", async () => {
    const usage = (view: string, print: string) =>
      `/Usage << /View << /ViewState /${view} >> /Print << /PrintState /${print} >> >>`;
    const source = threeLayers(
      `/AS [<< /Event /View /Category [/View] /OCGs [51 0 R 52 0 R] >>
            << /Event /Print /Category [/Print] /OCGs [51 0 R 52 0 R] >>]`,
      {
        51: layer("one", usage("OFF", "ON")),
        52: layer("two", usage("ON", "OFF")),
      },
    );
    const rules = [
      { Category: ["/View"], Event: "/View", OCGs: ["(one)", "(two)"] },
      { Category: ["/Print"], Event: "/Print", OCGs: ["(one)", "(two)"] },
    ];

    await expectSameVisibility(source, ["BC"], "display");
    await expectSameVisibility(source, ["AC"], "print");
    expect((await readSettings(await splitPages(source, 1)))?.D.AS).toEqual(
      rules,
    );
    expect((await readSettings(await merge(source, source)))?.D.AS).toEqual([
      ...rules,
      ...rules,
    ]);
  });
});

/** What every tool creates from a document of two pages. */
async function runTools(
  document: Uint8Array,
): Promise<Readonly<Record<string, Uint8Array>>> {
  const organize = async (...turns: readonly (0 | 90)[]) =>
    (
      await organizePages({
        document,
        pages: turns.map((turn, index) => ({ pageNumber: index + 1, turn })),
        sourcePageCount: 2,
      })
    ).document;

  return {
    "Merge PDF": await merge(document, plainPdf),
    "Organize Pages with a deleted page": await organize(0),
    "Organize Pages with a turned page": await organize(90, 0),
    "Remove Metadata": await adapter.removeMetadata({ document }),
    "Split PDF": await splitPages(document, 1),
  };
}

describe("names with codes for characters", () => {
  // "#6b" and "#6B" are "k". A list and the content can write a name differently.
  it.each([
    ["Ink", "Ink"],
    ["In#6B", "In#6B"],
    ["In#6b", "In#6b"],
    ["In#6b", "Ink"],
    ["Ink", "In#6b"],
    ["#49#6e#6B", "I#6ek"],
    ["Gr\xf6#dfe", "Gr#F6\xdfe"],
    ["A#23b", "A#23b"],
    ["A#20#2f#28b", "A#20#2F#28b"],
  ])(
    "keep a layer hidden: /%s in the list, /%s in the content",
    async (inList, inContent) => {
      const outputs = await runTools(
        layeredPdf(
          [
            {
              content: `${drawOn(inContent, "A")} ${draw("B")}`,
              entries: useLayers(`/${inList} 51 0 R`),
            },
            { content: draw("C") },
          ],
          "<< /OCGs [51 0 R] /D << /OFF [51 0 R] >> >>",
        ),
      );

      for (const [tool, output] of Object.entries(outputs)) {
        expect((await readVisible(output))[0], tool).toBe("B");
      }
    },
  );

  // Some viewers read "#zz" as it is, and others as a character. They agree on a
  // file only as long as its name is not written in another way.
  it.each(["A#zz", "A#", "A#6", "A#zz#6b", "#"])(
    "stay as they are if a code is invalid: /%s",
    async (name) => {
      const source = layeredPdf(
        [
          {
            content: drawOn(name, "A"),
            entries: useLayers(`/${name} 51 0 R`),
          },
          { content: draw("C") },
        ],
        "<< /OCGs [51 0 R] /D << /OFF [51 0 R] >> >>",
      );

      for (const [tool, output] of Object.entries(await runTools(source))) {
        expect((await readVisible(output))[0], tool).toBe("");
        expect(readRawContent(output), tool).toMatch(
          new RegExp(`/Properties <<\\s*/${name} \\d+ 0 R`),
        );
      }
    },
  );

  it("keep settings that hide layers, rules, and what is drawn", async () => {
    const outputs = await runTools(
      layeredPdf(
        [
          {
            content: `/F#6frm Do ${drawOn("Rul#65", "B")}`,
            entries:
              "/Resources << /XObject << /F#6frm 31 0 R >> /Properties << /Rul#65 54 0 R >> >>",
          },
          { content: draw("C") },
        ],
        "<< /OCGs [51 0 R] /D << /#4fFF [51 0 R] >> >>",
        {
          31: ["/Type /XObject /Subtype /F#6frm /BBox [0 0 9 9]", draw("A")],
          54: "<< /Type /OCMD /OCGs 51 0 R >>",
        },
      ),
    );

    for (const [tool, output] of Object.entries(outputs)) {
      expect((await readVisible(output))[0], tool).toBe("A");
    }
  });
});

describe("layers after splitting", () => {
  const source = layeredPdf(
    [
      {
        content: `${drawOn("L", "A")} ${draw("a")}`,
        entries: useLayers("/L 51 0 R"),
      },
      { content: drawOn("L", "B"), entries: useLayers("/L 52 0 R") },
      { content: draw("c") },
    ],
    `<< /OCGs [51 0 R 52 0 R 53 0 R]
        /D << /OFF [51 0 R 52 0 R] /Order [51 0 R [(group) 52 0 R] 53 0 R]
              /Locked [52 0 R 51 0 R] >> >>`,
  );

  it("are only those of the pages in each file", async () => {
    const [first, second, third] = await adapter.split({
      document: source,
      ranges: [1, 2, 3].map((page) => ({ end: page, start: page })),
    });

    expect(await readVisible(first)).toEqual(["a"]);
    expect(await readSettings(first)).toEqual({
      D: { Locked: ["(one)"], OFF: ["(one)"], Order: ["(one)"] },
      OCGs: ["(one)"],
    });
    expect(readRawContent(first)).not.toMatch(/\((two|three|group)\)/);

    expect(await readVisible(second)).toEqual([""]);
    expect(await readSettings(second)).toEqual({
      D: {
        Locked: ["(two)"],
        OFF: ["(two)"],
        Order: [["(group)", "(two)"]],
      },
      OCGs: ["(two)"],
    });
    expect(readRawContent(second)).not.toMatch(/\((one|three)\)/);

    expect(await readVisible(third)).toEqual(["c"]);
    expect(await readSettings(third)).toBeUndefined();
    expect(readRawContent(third)).not.toMatch(/\((one|two|three|group)\)/);
  });
});

describe("layers of several merged documents", () => {
  const off = threeLayers(
    `/OFF [51 0 R] /Order [51 0 R 52 0 R] /RBGroups [[51 0 R 52 0 R]]
     /Locked [51 0 R]`,
  );
  const baseOff = threeLayers(
    `/BaseState /OFF /ON [51 0 R] /Order [[53 0 R] [(more) 52 0 R]]
     /RBGroups [[52 0 R 53 0 R]] /Locked [52 0 R]`,
  );
  const allOn = threeLayers("");

  it("are each shown or hidden as in their own document", async () => {
    // All have the same layer names, and different layers are hidden in each.
    expect(await readVisible(await merge(off, plainPdf, baseOff))).toEqual([
      "BC",
      "x",
      "A",
    ]);
    expect(await readVisible(await merge(baseOff, allOn, off))).toEqual([
      "A",
      "ABC",
      "BC",
    ]);
  });

  it("keep their lists, groups, and locks", async () => {
    expect(await readSettings(await merge(off, baseOff))).toEqual({
      D: {
        Locked: ["(one)", "(two)"],
        OFF: ["(one)", "(two)", "(three)"],
        // The third layer is not below the second one, which is of another PDF.
        Order: ["(one)", "(two)", "(three)", ["(more)", "(two)"]],
        RBGroups: [
          ["(one)", "(two)"],
          ["(two)", "(three)"],
        ],
      },
      OCGs: ["(one)", "(two)", "(three)", "(one)", "(two)", "(three)"],
    });
  });

  it("stay separate if one document is merged twice", async () => {
    const bytes = await merge(off, off);
    const document = await PDFDocument.load(bytes);
    const layers = document.catalog
      .lookup(PDFName.of("OCProperties"), PDFDict)
      .lookup(PDFName.of("OCGs"), PDFArray)
      .asArray();
    const usedLayers = document
      .getPages()
      .flatMap(({ node }) =>
        node.Resources()?.lookup(PDFName.of("Properties"), PDFDict).values(),
      );

    // The settings are about the very layers that the pages use.
    expect(layers).toEqual(usedLayers);
    expect(new Set(layers).size).toBe(6);
    expect(await readVisible(bytes)).toEqual(["BC", "BC"]);
  });

  // With the intent "View", Chrome uses an alternative instead of the default. Without
  // it, content that Chrome hides in the source would become visible, or the reverse.
  it.each([
    ["shows more", "/D << /OFF [51 0 R] >>", "/Intent /View /ON [51 0 R]", ""],
    ["hides more", "/D << >>", "/Intent /View /OFF [51 0 R]", "A"],
    ["has no intent", "/D << /OFF [51 0 R] >>", "/ON [51 0 R]", ""],
  ])("are refused if an alternative configuration %s", async (...values) => {
    const [, defaults, alternative, expected] = values;
    const source = layeredPdf(
      [{ content: drawOn("L", "A"), entries: useLayers("/L 51 0 R") }],
      `<< /OCGs [51 0 R] ${defaults} /Configs [55 0 R] >>`,
      { 55: `<< /Name (alternative) ${alternative} >>` },
    );

    for (const [documents, documentIndexes] of [
      [
        [source, off],
        [0, 1],
      ],
      [
        [plainPdf, allOn, off, source],
        [3, 1],
      ],
      [
        [source, source],
        [0, 1],
      ],
    ] as const) {
      const refusal = merge(...documents);

      await expect(refusal).rejects.toBeInstanceOf(IncompatibleLayersError);
      await expect(refusal).rejects.toMatchObject({
        documentIndexes,
        reason: "alternatives",
      });
    }

    // With only one layered PDF, nothing about its layers changes.
    for (const [output, pages] of [
      [await merge(source, plainPdf), [expected, "x"]],
      [await merge(plainPdf, source), ["x", expected]],
      [await splitPages(source, 1), [expected]],
    ] as const) {
      expect(await readSettings(output)).toEqual(await readSettings(source));
      expect((await readSettings(output))?.Configs).toHaveLength(1);
      expect(await readVisible(output)).toEqual(pages);
    }
  });

  it("are merged if the list of alternatives is empty", async () => {
    const source = layeredPdf(
      [{ content: drawOn("L", "A"), entries: useLayers("/L 51 0 R") }],
      "<< /OCGs [51 0 R] /D << /OFF [51 0 R] >> /Configs [] >>",
    );

    expect(await readVisible(await merge(source, off))).toEqual(["", "BC"]);
  });

  it("are refused if the documents consider different layers", async () => {
    const all = threeLayers("/Intent /All /OFF [51 0 R]");
    const refusal = merge(plainPdf, off, baseOff, all);

    await expect(refusal).rejects.toBeInstanceOf(IncompatibleLayersError);
    await expect(refusal).rejects.toMatchObject({
      code: "incompatible-layers",
      documentIndexes: [1, 3],
      reason: "intent",
    });

    // The same intent can be written in several ways, and "View" is the default.
    const view = threeLayers("/Intent [/View] /OFF [52 0 R]");

    expect(await readVisible(await merge(off, view))).toEqual(["BC", "AC"]);

    const design = "/Intent [/Design /View] /OFF [52 0 R]";
    const reversed = "/Intent [/View /Design] /OFF [53 0 R]";
    const combined = await merge(threeLayers(design), threeLayers(reversed));

    expect((await readSettings(combined))?.D.Intent).toEqual([
      "/Design",
      "/View",
    ]);
    expect(await readVisible(combined)).toEqual(["AC", "AB"]);

    // Only documents with layers matter.
    expect(await readVisible(await merge(all, plainPdf))).toEqual(["BC", "x"]);
  });
});

/**
 * What these entries refer to is no part of the settings. Written into them, a stream
 * makes the file unreadable, and a page or a stream can bring along what was removed.
 */
describe("layer settings that refer to something else", () => {
  const createSource = (configuration: string) =>
    layeredPdf(
      [
        {
          content: `${drawOn("L", "A")} ${draw("a")}`,
          entries: useLayers("/L 51 0 R"),
        },
        { content: `${draw("b")} % body-2` },
        { content: draw("c") },
      ],
      `<< /OCGs [51 0 R 52 0 R] /D << ${configuration} >> >>`,
      {
        61: ["", "value-2"],
        62: ["/Type /Metadata /Subtype /XML", "<x:xmpmeta/>"],
        63: "<< /Type /Annot /Subtype /Text /P 12 0 R /Contents (value-2) >>",
      },
    );

  it.each([
    ["another page as a hidden layer", "/OFF [51 0 R 12 0 R]"],
    ["its own page as a hidden layer", "/OFF [51 0 R 11 0 R]"],
    ["a page in a private entry", "/OFF [51 0 R] /Private << /P 12 0 R >>"],
    ["all pages as a hidden layer", "/OFF [51 0 R 2 0 R]"],
    ["a comment in a private entry", "/OFF [51 0 R] /Private [63 0 R]"],
    ["a stream in a private entry", "/OFF [51 0 R] /Private 61 0 R"],
    ["a stream in a list", "/OFF [51 0 R] /AS [61 0 R]"],
    ["a metadata stream", "/OFF [51 0 R] /Metadata 62 0 R"],
  ])("still make readable files: %s", async (_, configuration) => {
    const source = createSource(configuration);
    const settings = { D: { OFF: ["(one)"] }, OCGs: ["(one)"] };

    expect(await readVisible(source)).toEqual(["a", "b", "c"]);

    const split = await splitPages(source, 1);
    const { document: organized } = await organizePages({
      document: source,
      pages: [
        { pageNumber: 1, turn: 0 },
        { pageNumber: 3, turn: 0 },
      ],
      sourcePageCount: 3,
    });

    for (const [bytes, visible] of [
      [split, ["a"]],
      [organized, ["a", "c"]],
    ] as const) {
      await load(bytes);
      expect(await readVisible(bytes)).toEqual(visible);
      expect(await readSettings(bytes)).toMatchObject(settings);
      // Neither page 2 nor the stream comes along.
      expect(findPagesWithContent(bytes)).toEqual([]);
    }

    for (const [bytes, visible] of [
      [await merge(source, plainPdf), ["a", "b", "c", "x"]],
      [await merge(plainPdf, source), ["x", "a", "b", "c"]],
      [
        await merge(source, threeLayers("/OFF [52 0 R]")),
        ["a", "b", "c", "AC"],
      ],
    ] as const) {
      await load(bytes);
      expect(await readVisible(bytes)).toEqual(visible);
      expect(readRawContent(bytes)).not.toContain("value-2");
    }
  });
});

describe("PDFs without layers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("are merged into the same bytes as by pdf-lib alone", async () => {
    vi.useFakeTimers({ now: 0, toFake: ["Date"] });

    const second = layeredPdf(
      [{ content: draw("y") }, { content: draw("z") }],
      undefined,
    );
    const expected = await PDFDocument.create();

    for (const bytes of [plainPdf, second]) {
      const source = await PDFDocument.load(bytes, { updateMetadata: false });
      const pages = await expected.copyPages(source, source.getPageIndices());

      pages.forEach((page) => expected.addPage(page));
    }

    expect(await merge(plainPdf, second)).toEqual(await expected.save());
  });

  it("get no layer settings", async () => {
    expect(await readSettings(await merge(plainPdf, plainPdf))).toBeUndefined();
    expect(await readSettings(await splitPages(plainPdf, 1))).toBeUndefined();
  });
});
