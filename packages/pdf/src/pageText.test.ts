import { createRequire } from "node:module";
import { dirname } from "node:path";

import {
  getDocument,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";

import { joinTextItems, readPageTexts, type TextPart } from "./pageText";
import { createPdf, threePages, type PdfObjects } from "./testing/markedPdf";

const pdfJs = dirname(
  createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
).replaceAll("\\", "/");
const helvetica =
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
const { signal } = new AbortController();

/** With the same data that `text.ts` brings along for the browser. */
async function open(objects: PdfObjects): Promise<PDFDocumentProxy> {
  return getDocument({
    cMapPacked: true,
    cMapUrl: `${pdfJs}/cmaps/`,
    data: createPdf(objects),
    standardFontDataUrl: `${pdfJs}/standard_fonts/`,
    verbosity: 0,
  }).promise;
}

const page = (content: string, font = helvetica): PdfObjects => ({
  ...threePages(),
  3: font,
  21: ["", content],
});

async function readFirst(objects: PdfObjects) {
  return (await readPageTexts(await open(objects), { signal }))[0];
}

describe("readPageTexts", () => {
  it("keeps each text with its page, in order, and reports it at once", async () => {
    const reported: number[] = [];
    const pages = await readPageTexts(await open(threePages()), {
      onPage: ({ pageNumber }) => reported.push(pageNumber),
      signal,
    });

    expect(reported).toEqual([1, 2, 3]);
    expect(pages).toEqual(
      [1, 2, 3].map((pageNumber) => ({
        hasRightToLeft: false,
        isGarbled: false,
        pageNumber,
        status: "text",
        text: `body-${pageNumber}`,
      })),
    );
  });

  it("tells pages without text from those that cannot be opened", async () => {
    const pdf = await open({ ...threePages(), 21: ["", "0 0 100 100 re f"] });
    const broken = new Proxy(pdf, {
      get: (target, key) =>
        key === "getPage"
          ? (pageNumber: number) =>
              pageNumber === 2
                ? Promise.reject(new Error("damaged"))
                : target.getPage(pageNumber)
          : Reflect.get(target, key, target),
    });

    expect(
      (await readPageTexts(broken, { signal })).map(({ status }) => status),
    ).toEqual(["none", "failed", "text"]);
  });

  it("stops between pages, and reports nothing more", async () => {
    const controller = new AbortController();
    const reported: number[] = [];

    await expect(
      readPageTexts(await open(threePages()), {
        onPage: ({ pageNumber }) => {
          reported.push(pageNumber);
          controller.abort();
        },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(reported).toEqual([1]);
  });

  it("reads ligatures as the letters they stand for", async () => {
    const { text } = await readFirst(
      page(
        "BT /F1 10 Tf 40 200 Td (o\\002ce \\001ne) Tj ET",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Differences [1 /fi /ffi] >> >>",
      ),
    );

    expect(text).toBe("office fine");
  });

  it.each([
    ["90ms-RKSJ-H", "Japan1", "93FA967B8CEA", "日本語"],
    ["UniGB-UCS2-H", "GB1", "4E2D6587", "中文"],
    ["Identity-H", "Japan1", "04D2", "碓"],
  ])(
    "reads text that depends on the character map %s",
    async (encoding, ordering, codes, text) => {
      const font = `<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /${encoding}
        /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Test
          /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 2 >>
          /FontDescriptor << /Type /FontDescriptor /FontName /Test /Flags 4 /FontBBox [0 0 1000 1000]
            /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >> >>] >>`;

      expect(
        await readFirst(page(`BT /F1 18 Tf 40 200 Td <${codes}> Tj ET`, font)),
      ).toMatchObject({ isGarbled: false, text });
    },
  );

  it("says when the characters mean nothing outside of the font", async () => {
    const font =
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 70 0 R >>";
    const map =
      "1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfrange <41> <5A> <E041> endbfrange";

    expect(
      await readFirst({
        ...page("BT /F1 18 Tf 40 200 Td (SECRET) Tj ET", font),
        70: ["", map],
      }),
    ).toMatchObject({ isGarbled: true, status: "text" });
  });

  it("says when there is text from right to left", async () => {
    const font =
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 70 0 R >>";
    const map =
      "1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfrange <41> <5A> <05D0> endbfrange";

    expect(
      await readFirst({
        ...page("BT /F1 18 Tf 40 200 Td (ABC) Tj ET", font),
        70: ["", map],
      }),
    ).toMatchObject({ hasRightToLeft: true, isGarbled: false });
  });

  it("keeps turned text together", async () => {
    const { text } = await readFirst(
      page(
        "BT /F1 10 Tf 0 1 -1 0 100 50 Tm (going up) Tj 0 1 -1 0 114 50 Tm (second line) Tj ET",
      ),
    );

    expect(text).toBe("going up\nsecond line");
  });

  // The order is that of the document. This shows what that means for columns.
  it.each([
    [
      "column by column",
      [
        [20, 200, "left one"],
        [20, 188, "left two"],
        [160, 200, "right one"],
        [160, 188, "right two"],
      ],
      "left one\nleft two\n\nright one\nright two",
    ],
    [
      "line by line",
      [
        [20, 200, "left one"],
        [160, 200, "right one"],
        [20, 188, "left two"],
        [160, 188, "right two"],
      ],
      "left one right one\nleft two right two",
    ],
  ] as const)("reads columns that were written %s", async (_, parts, text) => {
    const commands = parts.map(
      ([x, y, words]) => `1 0 0 1 ${x} ${y} Tm (${words}) Tj`,
    );

    expect(
      (await readFirst(page(`BT /F1 10 Tf ${commands.join(" ")} ET`))).text,
    ).toBe(text);
  });
});

describe("joinTextItems", () => {
  const line = (str: string, y: number, height = 10): TextPart => ({
    hasEOL: true,
    height,
    str,
    transform: [height, 0, 0, height, 20, y],
  });

  it("puts an empty line where the distance is larger", () => {
    expect(
      joinTextItems([
        line("Title", 300, 20),
        line("one", 260),
        line("two", 248),
        line("three", 220),
      ]),
    ).toBe("Title\n\none\ntwo\n\nthree");
  });

  it("keeps turned text apart, even without the end of a line before it", () => {
    expect(
      joinTextItems([
        { ...line("in the table", 200), hasEOL: false },
        { ...line("along the side", 200), transform: [0, 10, -10, 0, 90, 20] },
      ]),
    ).toBe("in the table\n\nalong the side");
  });

  it("drops control characters, repeated spaces, and empty lines of its own", () => {
    expect(
      joinTextItems([
        line("a\u0000b   c ", 200),
        line(" ", 194),
        line("d", 188),
      ]),
    ).toBe("a b c\nd");
  });
});
