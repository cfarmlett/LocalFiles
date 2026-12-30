import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFPageLeaf,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
  degrees,
  type PDFObject,
} from "pdf-lib";
import { describe, expect, it } from "vitest";

import { organizePages, type PdfOrganizedPage } from "./organize";

const uprightPages = (pageNumbers: readonly number[]): PdfOrganizedPage[] =>
  pageNumbers.map((pageNumber) => ({ pageNumber, turn: 0 }));

/** Pages are told apart by their width: page 1 is 101 points wide, and so on. */
async function createPdf(pageCount: number): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    pdf
      .addPage([100 + pageNumber, 300])
      .drawText(`secret-${pageNumber}`, { size: 10, x: 10, y: 200 });
  }

  await pdf.flush();

  return pdf;
}

/** The text of a page as pdf-lib writes it in the page's content. */
function textOf(pageNumber: number): string {
  return Buffer.from(`secret-${pageNumber}`, "latin1")
    .toString("hex")
    .toUpperCase();
}

async function organize(
  source: PDFDocument,
  pages: readonly PdfOrganizedPage[],
) {
  const document = await source.save({ useObjectStreams: false });
  const original = document.slice();
  const result = await organizePages({
    document,
    pages,
    sourcePageCount: source.getPageCount(),
  });

  // The user's own bytes are never written to.
  expect(document).toEqual(original);

  const output = await PDFDocument.load(result.document, {
    updateMetadata: false,
  });
  const objects = new Map(output.context.enumerateIndirectObjects());

  for (const object of objects.values()) {
    expectNoMissingReferences(object, objects);
  }

  return { output, plain: await readEverything(output) };
}

function expectNoMissingReferences(
  object: PDFObject,
  objects: ReadonlyMap<PDFRef, PDFObject>,
): void {
  if (object instanceof PDFRef) {
    expect(objects.has(object)).toBe(true);
  } else if (object instanceof PDFArray) {
    object
      .asArray()
      .forEach((item) => expectNoMissingReferences(item, objects));
  } else if (object instanceof PDFDict || object instanceof PDFRawStream) {
    const dict = object instanceof PDFDict ? object : object.dict;

    dict.values().forEach((item) => expectNoMissingReferences(item, objects));
  }
}

/** All objects in a file and the decoded content of its streams. */
async function readEverything(pdf: PDFDocument): Promise<string> {
  const streams = pdf.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter((object) => object instanceof PDFRawStream)
    .map((stream) => decodePDFRawStream(stream).decode());
  const objects = await pdf.save({ useObjectStreams: false });

  return [objects, ...streams]
    .map((bytes) => Buffer.from(bytes).toString("latin1"))
    .join("\n");
}

function widths(pdf: PDFDocument): number[] {
  return pdf.getPages().map((page) => page.getWidth() - 100);
}

describe("organizePages", () => {
  it("combines order, rotation and deletion by source page number", async () => {
    const source = await createPdf(5);

    source.getPage(1).setRotation(degrees(90));
    source.getPage(3).setRotation(degrees(270));

    const { output } = await organize(source, [
      { pageNumber: 4, turn: 180 },
      { pageNumber: 2, turn: 0 },
      { pageNumber: 5, turn: 270 },
      { pageNumber: 1, turn: 90 },
    ]);

    expect(widths(output)).toEqual([4, 2, 5, 1]);
    expect(output.getPages().map((page) => page.getRotation().angle)).toEqual([
      90, 90, 270, 90,
    ]);
  });

  it("leaves no content of deleted pages behind, even when linked", async () => {
    const source = await createPdf(3);
    const { context } = source;
    const link = context.register(
      context.obj({
        Dest: [source.getPage(1).ref, "Fit"],
        Rect: [0, 0, 10, 10],
        Subtype: "Link",
        Type: "Annot",
      }),
    );

    const bookmark = context.register(
      context.obj({
        A: { D: [source.getPage(1).ref, "Fit"], S: "GoTo" },
        Title: "Bookmark",
      }),
    );

    source.getPage(0).node.set(PDFName.of("Annots"), context.obj([link]));
    source.catalog.set(
      PDFName.of("Outlines"),
      context.obj({ First: bookmark, Last: bookmark }),
    );

    const { output, plain } = await organize(source, uprightPages([1, 3]));

    expect(widths(output)).toEqual([1, 3]);
    expect(plain).toContain(textOf(1));
    expect(plain).toContain(textOf(3));
    expect(plain).not.toContain(textOf(2));
    expect(plain).not.toMatch(/\/Dest|\/GoTo/);
    expect(
      output.context
        .enumerateIndirectObjects()
        .filter(([, object]) => object instanceof PDFPageLeaf),
    ).toHaveLength(2);
  });

  it("keeps form fields, except those of deleted pages", async () => {
    const source = await createPdf(2);
    const form = source.getForm();

    for (const [index, name] of ["kept", "gone"].entries()) {
      const field = form.createTextField(name);

      field.setText(`${name}-value`);
      field.addToPage(source.getPage(index));
    }

    const both = form.createTextField("both");

    both.addToPage(source.getPage(0));
    both.addToPage(source.getPage(1));

    const { output, plain } = await organize(source, uprightPages([1]));
    const fields = output.getForm().getFields();

    expect(fields.map((field) => field.getName())).toEqual(["kept", "both"]);
    expect(output.getForm().getTextField("kept").getText()).toBe("kept-value");
    expect(fields[1].acroField.getWidgets()).toHaveLength(1);
    expect(plain).toContain(PDFHexString.fromText("kept-value").toString());
    expect(plain).not.toContain(PDFHexString.fromText("gone-value").toString());
  });

  it("keeps bookmarks, links and document properties when moving pages", async () => {
    const source = await createPdf(3);
    const { catalog, context } = source;
    const target = source.getPage(2).ref;

    source.setTitle("Report");

    const bookmark = context.register(
      context.obj({ Dest: [target, "Fit"], Title: "Bookmark" }),
    );

    catalog.set(
      PDFName.of("Outlines"),
      context.obj({ First: bookmark, Last: bookmark }),
    );
    catalog.set(
      PDFName.of("PageLabels"),
      context.obj({ Nums: [0, { S: "r" }] }),
    );

    const { output } = await organize(source, uprightPages([3, 1, 2]));
    const movedBookmark = output.catalog
      .lookup(PDFName.of("Outlines"), PDFDict)
      .lookup(PDFName.of("First"), PDFDict);

    expect(output.getTitle()).toBe("Report");
    expect(movedBookmark.lookup(PDFName.of("Dest"), PDFArray).get(0)).toBe(
      output.getPage(0).ref,
    );
    expect(output.catalog.has(PDFName.of("PageLabels"))).toBe(false);
  });

  it("keeps what pages inherit from a nested page tree", async () => {
    const source = await createPdf(4);
    const { context } = source;
    const pages = source.getPages();
    const root = source.catalog.Pages();
    const branches = [pages.slice(0, 2), pages.slice(2)].map((group, index) => {
      const branch = context.obj({
        Count: 2,
        Kids: group.map((page) => page.ref),
        MediaBox: [0, 0, 500 + index, 700],
        Parent: source.catalog.get(PDFName.of("Pages")) as PDFRef,
        Rotate: 90 * (index + 1),
        Type: "Pages",
      });
      const branchRef = context.register(branch);

      group.forEach(({ node }) => {
        node.delete(PDFName.of("MediaBox"));
        node.set(PDFName.of("Parent"), branchRef);
      });

      return branchRef;
    });

    root.set(PDFName.of("Kids"), context.obj(branches));

    const { output } = await organize(source, [
      { pageNumber: 3, turn: 0 },
      { pageNumber: 1, turn: 90 },
      { pageNumber: 4, turn: 0 },
    ]);
    const all = await organize(source, uprightPages([4, 1, 2, 3]));
    const describePages = (pdf: PDFDocument) =>
      pdf.getPages().map((page) => [page.getWidth(), page.getRotation().angle]);

    expect(describePages(output)).toEqual([
      [501, 180],
      [500, 180],
      [501, 180],
    ]);
    expect(describePages(all.output)).toEqual([
      [501, 180],
      [500, 90],
      [500, 90],
      [501, 180],
    ]);
  });

  it("treats a page listed twice as two pages", async () => {
    const source = await createPdf(2);
    const root = source.catalog.Pages();

    root.Kids().push(source.getPage(0).ref);
    root.set(PDFName.of("Count"), PDFNumber.of(3));

    const document = await source.save({ useObjectStreams: false });

    // Once with a page deleted, and once with all of them kept.
    for (const [pages, expectedWidths, rotations] of [
      [
        [3, 1],
        [1, 1],
        [90, 0],
      ],
      [
        [3, 1, 2],
        [1, 1, 2],
        [90, 0, 0],
      ],
    ]) {
      const result = await organizePages({
        document,
        pages: pages.map((pageNumber) => ({
          pageNumber,
          turn: pageNumber === 3 ? 90 : 0,
        })),
        sourcePageCount: 3,
      });
      const output = await PDFDocument.load(result.document);

      expect(widths(output)).toEqual(expectedWidths);
      expect(output.getPages().map((page) => page.getRotation().angle)).toEqual(
        rotations,
      );
    }
  });

  it("shows a page with an invalid rotation as viewers do", async () => {
    const source = await createPdf(2);

    source.getPages().forEach(({ node }) => {
      node.set(PDFName.of("Rotate"), PDFNumber.of(45));
    });

    const { output } = await organize(source, [
      { pageNumber: 1, turn: 90 },
      { pageNumber: 2, turn: 0 },
    ]);

    expect(
      output.getPages().map(({ node }) => node.Rotate()?.asNumber()),
    ).toEqual([90, 45]);
  });

  it("refuses page numbers it cannot trust", async () => {
    const document = await (await createPdf(3)).save();
    const run = (sourcePageCount: number, pages: PdfOrganizedPage[]) =>
      organizePages({ document, pages, sourcePageCount });

    await expect(run(4, uprightPages([1, 2, 3]))).rejects.toMatchObject({
      code: "invalid-document",
    });

    for (const pages of [
      [],
      uprightPages([0]),
      uprightPages([4]),
      uprightPages([1, 1]),
      [{ pageNumber: 1, turn: 45 as 90 }],
    ]) {
      await expect(run(3, pages)).rejects.toMatchObject({
        code: "invalid-page-range",
      });
    }
  });
});
