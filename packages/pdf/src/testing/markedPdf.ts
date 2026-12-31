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
  PDFStream,
  type PDFObject,
} from "pdf-lib";
import { expect } from "vitest";

/** PDF source text by object number. A stream is its dictionary and content. */
export type PdfObjects = Readonly<
  Record<number, string | readonly [dictionary: string, content: string]>
>;

export function createPdf(objects: PdfObjects): Uint8Array {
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
export function threePages(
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

export const link = (entries: string) =>
  `<< /Type /Annot /Subtype /Link /Rect [40 190 200 220] ${entries} >>`;
export const widget = (page: number, entries: string) =>
  `<< /Type /Annot /Subtype /Widget /Rect [40 90 200 120] /P ${10 + page} 0 R ${entries} >>`;
export const form = (
  content: string,
  entries = "",
): readonly [string, string] => [
  `/Type /XObject /Subtype /Form /BBox [0 0 100 50] ${entries}`,
  content,
];

export const picture = (page: number): readonly [string, string] => [
  "/Type /XObject /Subtype /Image /Width 9 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /DCTDecode",
  `picture-${page}`,
];
/** Viewers show a stream without "endstream", but pdf-lib cannot parse it. */
export const unparsed = ([dictionary, content]: readonly [string, string]) =>
  `<< ${dictionary} /Length ${content.length} >>\nstream\n${content}`;

/** Every page uses one resource dictionary, as some PDF software writes it. */
export const sharedResources = (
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

/**
 * The bytes of a file with every stream decompressed. It does not use pdf-lib,
 * so it also finds what pdf-lib or a viewer would not show.
 */
export function readRawContent(bytes: Uint8Array): string {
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

/** The marked content that is anywhere in the file, shown or not. */
export function findContent(bytes: Uint8Array): string[] {
  const markers = readRawContent(bytes).match(/(?:body|value|picture)-\d/g);

  return [...new Set(markers)].sort();
}

/** The pages whose content is anywhere in the file, shown or not. */
export function findPagesWithContent(bytes: Uint8Array): number[] {
  const pages = findContent(bytes).map((marker) => Number(marker.slice(-1)));

  return [...new Set(pages)].sort();
}

/** Loads a result and checks that it contains nothing unattached or missing. */
export async function load(bytes: Uint8Array): Promise<PDFDocument> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const objects = new Map(pdf.context.enumerateIndirectObjects());
  const pageRefs = pdf.getPages().map(({ ref }) => ref);
  const checkReferences = (object: PDFObject): void => {
    if (object instanceof PDFRef) {
      expect(objects.has(object)).toBe(true);
    } else if (object instanceof PDFArray) {
      object.asArray().forEach(checkPart);
    } else if (object instanceof PDFDict) {
      object.values().forEach(checkPart);
    } else if (object instanceof PDFRawStream) {
      checkReferences(object.dict);
    }
  };

  const checkPart = (object: PDFObject): void => {
    // pdf-lib and PDF.js accept a stream inside another object. Others do not.
    expect(object).not.toBeInstanceOf(PDFStream);
    checkReferences(object);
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
