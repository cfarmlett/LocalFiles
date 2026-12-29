import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFPageTree,
  PDFRef,
  PDFStream,
  ParseSpeeds,
  type PDFContext,
  type PDFDocument,
  type PDFObject,
  type PDFPageLeaf,
} from "pdf-lib";

import {
  PdfProcessingError,
  assertDocumentBytes,
  loadPdfDocument,
} from "./index";

/** Clockwise, and relative to how the page is shown in the source document. */
export type PdfQuarterTurn = 0 | 90 | 180 | 270;

export type PdfOrganizedPage = Readonly<{
  /** The page's number in the source document, which never changes. */
  pageNumber: number;
  turn: PdfQuarterTurn;
}>;

export type PdfOrganizeRequest = Readonly<{
  document: Uint8Array;
  /**
   * How many pages the user was shown. Page numbers mean nothing if this library
   * sees different pages, so a mismatch is an error.
   */
  sourcePageCount: number;
  /** The pages of the new document, in order. Pages left out are deleted. */
  pages: readonly PdfOrganizedPage[];
}>;

type SourcePage = Readonly<{ ref: PDFRef; node: PDFPageLeaf }>;

/** Entries that say which page a bookmark, link, or document opens. */
const targetEntries = new Set(["A", "Dest", "OpenAction"]);
const inheritedPageEntries = ["Resources", "MediaBox", "CropBox", "Rotate"];

/**
 * Creates one document with the given pages, order, and rotation.
 *
 * It edits a parsed copy of the source instead of copying pages into an empty
 * document, so bookmarks, form fields, links, and document properties survive.
 * Content that only the deleted pages used is left out of the file.
 */
export async function organizePages(
  request: PdfOrganizeRequest,
): Promise<Uint8Array> {
  assertDocumentBytes(request.document);

  const pdf = await loadPdfDocument(request.document, ParseSpeeds.Fastest);
  const sourcePages = getSourcePages(pdf);

  if (sourcePages.length !== request.sourcePageCount) {
    throw new PdfProcessingError(
      "invalid-document",
      "The pages of this PDF could not be identified reliably.",
    );
  }

  assertOrganizedPages(request.pages, sourcePages.length);

  for (const { pageNumber, turn } of request.pages) {
    turnPage(sourcePages[pageNumber - 1].node, turn);
  }

  const isSameSequence =
    request.pages.length === sourcePages.length &&
    request.pages.every(({ pageNumber }, index) => pageNumber === index + 1);

  if (!isSameSequence) {
    const keptPages = request.pages.map(
      ({ pageNumber }) => sourcePages[pageNumber - 1],
    );
    const keptRefs = new Set(keptPages.map(({ ref }) => ref));
    const deletedPages = sourcePages.filter(({ ref }) => !keptRefs.has(ref));

    replacePageTree(pdf, keptPages);

    if (deletedPages.length > 0) {
      detachDeletedPages(pdf, deletedPages, keptPages);
    }

    removeUnusedObjects(pdf.context);
  }

  return pdf.save({
    addDefaultPage: false,
    objectsPerTick: Infinity,
    updateFieldAppearances: false,
  });
}

// A page tree may list one page object twice. Each occurrence becomes a page of
// its own, so that turning or deleting one leaves the other alone.
function getSourcePages(pdf: PDFDocument): SourcePage[] {
  const seen = new Set<PDFRef>();

  return pdf.getPages().map(({ node, ref }) => {
    if (!seen.has(ref)) {
      seen.add(ref);
      return { node, ref };
    }

    const repeatedNode = node.clone(pdf.context) as PDFPageLeaf;

    return { node: repeatedNode, ref: pdf.context.register(repeatedNode) };
  });
}

function turnPage(page: PDFPageLeaf, turn: PdfQuarterTurn): void {
  if (turn === 0) {
    return;
  }

  const rotation = page.Rotate()?.asNumber() ?? 0;
  // Viewers show a page with an invalid rotation upright.
  const shownRotation = rotation % 90 === 0 ? rotation : 0;

  page.set(
    PDFName.of("Rotate"),
    PDFNumber.of((((shownRotation + turn) % 360) + 360) % 360),
  );
}

function replacePageTree(
  { catalog, context }: PDFDocument,
  pages: readonly SourcePage[],
): void {
  const pageTree = PDFPageTree.withContext(context);
  const pageTreeRef = context.register(pageTree);
  const sharedValues = new Map<PDFObject, PDFRef>();

  for (const { node, ref } of pages) {
    // Pages can inherit these from the tree nodes that are about to go.
    for (const entry of inheritedPageEntries) {
      const name = PDFName.of(entry);
      const value = node.get(name) ?? node.getInheritableAttribute(name);

      if (value !== undefined && !node.has(name)) {
        node.set(name, shareValue(value, sharedValues, context));
      }
    }

    node.set(PDFName.of("Parent"), pageTreeRef);
    pageTree.Kids().push(ref);
  }

  pageTree.set(PDFName.of("Count"), PDFNumber.of(pages.length));
  catalog.set(PDFName.of("Pages"), pageTreeRef);
  // Labels such as "iv" belong to positions, not pages, so they would be wrong.
  catalog.delete(PDFName.of("PageLabels"));
}

/** Keeps a value inherited by many pages from being written once per page. */
function shareValue(
  value: PDFObject,
  sharedValues: Map<PDFObject, PDFRef>,
  context: PDFContext,
): PDFObject {
  if (!(value instanceof PDFDict || value instanceof PDFArray)) {
    return value;
  }

  const ref = sharedValues.get(value) ?? context.register(value);
  sharedValues.set(value, ref);

  return ref;
}

/**
 * Bookmarks, links, and form fields can still refer to a deleted page, which
 * would keep its content in the file. They stay, but no longer lead anywhere.
 */
function detachDeletedPages(
  { catalog, context }: PDFDocument,
  deletedPages: readonly SourcePage[],
  keptPages: readonly SourcePage[],
): void {
  const keptAnnotations = new Set(keptPages.flatMap(getAnnotationRefs));

  for (const page of deletedPages) {
    context.delete(page.ref);

    for (const annotation of getAnnotationRefs(page)) {
      if (!keptAnnotations.has(annotation)) {
        context.delete(annotation);
      }
    }
  }

  const form = catalog.lookup(PDFName.of("AcroForm"));

  if (form instanceof PDFDict) {
    for (const entry of ["Fields", "CO"]) {
      const fields = form.lookup(PDFName.of(entry));

      if (fields instanceof PDFArray) {
        removeDeletedFields(fields, context);
      }
    }
  }

  // The structure tree can repeat the text of any page. It is not pruned yet, so
  // it goes as a whole once pages are deleted.
  catalog.delete(PDFName.of("StructTreeRoot"));
  catalog.delete(PDFName.of("MarkInfo"));
}

function getAnnotationRefs({ node }: SourcePage): PDFRef[] {
  return (node.Annots()?.asArray() ?? []).filter(
    (annotation) => annotation instanceof PDFRef,
  );
}

function removeDeletedFields(fields: PDFArray, context: PDFContext): void {
  for (let index = fields.size() - 1; index >= 0; index -= 1) {
    const field = context.lookup(fields.get(index));

    if (field === undefined) {
      fields.remove(index);
      continue;
    }

    const kids =
      field instanceof PDFDict ? field.lookup(PDFName.of("Kids")) : undefined;

    if (kids instanceof PDFArray && kids.size() > 0) {
      removeDeletedFields(kids, context);

      if (kids.size() === 0) {
        fields.remove(index);
      }
    }
  }
}

/**
 * Keeps only what the document still uses. References to objects that are gone
 * mean "null" in a PDF, but some readers take a bookmark or link with such a
 * target to page 1, so they are taken out.
 */
function removeUnusedObjects(context: PDFContext): void {
  const isGone = (value: PDFObject | undefined) =>
    value instanceof PDFRef && context.lookup(value) === undefined;
  const isDeadTarget = (value: PDFObject | undefined): boolean => {
    const target = context.lookup(value);

    return target instanceof PDFDict
      ? target.get(PDFName.of("S")) === PDFName.of("GoTo") &&
          isDeadTarget(target.get(PDFName.of("D")))
      : target instanceof PDFArray &&
          target.size() > 0 &&
          isGone(target.get(0));
  };
  const { Encrypt, ID, Info, Root } = context.trailerInfo;
  const reachable = new Set<PDFRef>();
  const pending: (PDFObject | undefined)[] = [Root, Info, ID, Encrypt];

  while (pending.length > 0) {
    const object = pending.pop();

    if (object instanceof PDFRef) {
      if (!reachable.has(object)) {
        reachable.add(object);
        pending.push(context.lookup(object));
      }
    } else if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) {
        if (
          isGone(value) ||
          (targetEntries.has(key.decodeText()) && isDeadTarget(value))
        ) {
          object.delete(key);
        } else {
          pending.push(value);
        }
      }
    } else if (object instanceof PDFArray) {
      object.asArray().forEach((item, index) => {
        if (isGone(item)) {
          object.set(index, PDFNull);
        } else {
          pending.push(item);
        }
      });
    } else if (object instanceof PDFStream) {
      pending.push(object.dict);
    }
  }

  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref)) {
      context.delete(ref);
    }
  }
}

function assertOrganizedPages(
  pages: readonly PdfOrganizedPage[],
  pageCount: number,
): void {
  const seen = new Set<number>();

  for (const { pageNumber, turn } of pages) {
    if (
      !Number.isInteger(pageNumber) ||
      pageNumber < 1 ||
      pageNumber > pageCount ||
      seen.has(pageNumber) ||
      ![0, 90, 180, 270].includes(turn)
    ) {
      throw new PdfProcessingError(
        "invalid-page-range",
        "Pages must be unique valid page numbers with quarter turns.",
      );
    }

    seen.add(pageNumber);
  }

  if (seen.size === 0) {
    throw new PdfProcessingError(
      "invalid-page-range",
      "At least one page must remain in the output PDF.",
    );
  }
}
