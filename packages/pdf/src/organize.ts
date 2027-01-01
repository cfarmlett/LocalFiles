import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFPageTree,
  PDFRef,
  ParseSpeeds,
  type PDFContext,
  type PDFDocument,
  type PDFObject,
  type PDFPageLeaf,
} from "pdf-lib";

import type { DocumentLosses } from "./documentFeatures";
import { PdfProcessingError } from "./errors";
import { extractDocument } from "./extractPages";
import { assertDocumentBytes, loadPdfDocument } from "./index";

/** Clockwise, and relative to how the page is shown in the source document. */
export type PdfQuarterTurn = 0 | 90 | 180 | 270;

export type PdfOrganizedPage = Readonly<{
  /** The page's number in the source document, which never changes. */
  pageNumber: number;
  turn: PdfQuarterTurn;
}>;

export type PdfOrganizeRequest = Readonly<{
  document: Uint8Array;
  /** Only after confirmation for this exact deletion. */
  keepUncertainResources?: true;
  /**
   * How many pages the user was shown. Page numbers mean nothing if this library
   * sees different pages, so a mismatch is an error.
   */
  sourcePageCount: number;
  /** The pages of the new document, in order. Pages left out are deleted. */
  pages: readonly PdfOrganizedPage[];
}>;

export type PdfOrganizeResult = DocumentLosses &
  Readonly<{
    document: Uint8Array;
    /** The source is digitally signed. No signature is valid in a new document. */
    hasBrokenSignature: boolean;
    /** The source has tags for assistive technology, and the new document not. */
    hasLostTags: boolean;
  }>;

const inheritedPageEntries = ["Resources", "MediaBox", "CropBox", "Rotate"];

/**
 * Creates one document with the given pages, order, and rotation.
 *
 * If every page is kept, it edits a parsed copy of the source, so that nothing
 * else changes. If pages are deleted, it creates a new document in the same way as
 * splitting does, because an edited copy could still contain what they show.
 */
export async function organizePages(
  request: PdfOrganizeRequest,
): Promise<PdfOrganizeResult> {
  assertDocumentBytes(request.document);

  const source = await loadPdfDocument(request.document, ParseSpeeds.Fastest);
  const pageCount = source.getPageCount();

  if (pageCount !== request.sourcePageCount) {
    throw new PdfProcessingError(
      "invalid-document",
      "The pages of this PDF could not be identified reliably.",
    );
  }

  assertOrganizedPages(request.pages, pageCount);

  const pageIndexes = request.pages.map(({ pageNumber }) => pageNumber - 1);
  const hasBrokenSignature = isSigned(source);
  const isTagged = source.catalog.has(PDFName.of("StructTreeRoot"));
  let output = source;
  let losses: DocumentLosses = { hasLostFiles: false, hasLostScripts: false };
  let pages: readonly PDFPageLeaf[];

  if (pageIndexes.length < pageCount) {
    ({ output, ...losses } = await extractDocument(
      source,
      pageIndexes,
      request.keepUncertainResources,
    ));
    pages = output.getPages().map(({ node }) => node);
  } else {
    pages = arrangePages(source, pageIndexes);
  }

  pages.forEach((page, index) => turnPage(page, request.pages[index].turn));

  return {
    ...losses,
    document: await output.save({
      addDefaultPage: false,
      objectsPerTick: Infinity,
      updateFieldAppearances: false,
    }),
    hasBrokenSignature,
    hasLostTags: isTagged && !output.catalog.has(PDFName.of("StructTreeRoot")),
  };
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

/**
 * Puts all pages of a document in another order, without copying any. Returns the
 * pages in that order, because pdf-lib remembers the old one.
 */
function arrangePages(
  document: PDFDocument,
  pageIndexes: readonly number[],
): readonly PDFPageLeaf[] {
  const { catalog, context } = document;
  const pages = splitRepeatedPages(document);
  const isSameOrder = pageIndexes.every((page, index) => page === index);

  if (isSameOrder && pages.every(({ isCopy }) => !isCopy)) {
    return pages.map(({ node }) => node);
  }

  const pageTree = PDFPageTree.withContext(context);
  const pageTreeRef = context.register(pageTree);
  const sharedValues = new Map<PDFObject, PDFRef>();

  // Pages can inherit these from the tree nodes that are about to go.
  for (const { node } of pages) {
    for (const entry of inheritedPageEntries) {
      const name = PDFName.of(entry);
      const value = node.get(name) ?? node.getInheritableAttribute(name);

      if (value !== undefined && !node.has(name)) {
        node.set(name, shareValue(value, sharedValues, context));
      }
    }
  }

  deletePageTree(context, catalog.get(PDFName.of("Pages")));

  const arrangedPages = pageIndexes.map((index) => pages[index]);

  arrangedPages.forEach(({ node, ref }) => {
    node.set(PDFName.of("Parent"), pageTreeRef);
    pageTree.Kids().push(ref);
  });

  pageTree.set(PDFName.of("Count"), PDFNumber.of(arrangedPages.length));
  catalog.set(PDFName.of("Pages"), pageTreeRef);

  // Labels such as "iv" belong to positions, not pages, so they would be wrong.
  if (!isSameOrder) {
    catalog.delete(PDFName.of("PageLabels"));
  }

  return arrangedPages.map(({ node }) => node);
}

/**
 * A document may list one page twice. Each occurrence becomes a page of its own,
 * so that turning one leaves the other alone.
 */
function splitRepeatedPages(
  document: PDFDocument,
): readonly Readonly<{ isCopy: boolean; node: PDFPageLeaf; ref: PDFRef }>[] {
  const seen = new Set<PDFRef>();

  return document.getPages().map(({ node, ref }) => {
    if (!seen.has(ref)) {
      seen.add(ref);

      return { isCopy: false, node, ref };
    }

    const copy = node.clone(document.context) as PDFPageLeaf;

    return { isCopy: true, node: copy, ref: document.context.register(copy) };
  });
}

/** Deletes the nodes above the pages, but not the pages. */
function deletePageTree(
  context: PDFContext,
  node: PDFObject | undefined,
): void {
  const tree = context.lookup(node);

  if (node instanceof PDFRef && tree instanceof PDFPageTree) {
    // First, because a damaged tree can contain itself.
    context.delete(node);

    const kids = context.lookup(tree.get(PDFName.of("Kids")));

    if (kids instanceof PDFArray) {
      kids.asArray().forEach((kid) => deletePageTree(context, kid));
    }
  }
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

/** Whether a field of the form contains a digital signature. */
function isSigned({ catalog, context }: PDFDocument): boolean {
  const visited = new Set<PDFObject>();
  const hasSignature = (
    fields: PDFObject | undefined,
    inheritedType?: PDFObject,
  ): boolean => {
    const list = context.lookup(fields);

    if (!(list instanceof PDFArray) || visited.has(list)) {
      return false;
    }

    visited.add(list);

    return list.asArray().some((item) => {
      const field = context.lookup(item);

      if (!(field instanceof PDFDict)) {
        return false;
      }

      const type = context.lookup(field.get(PDFName.of("FT"))) ?? inheritedType;

      return (
        (type === PDFName.of("Sig") &&
          context.lookup(field.get(PDFName.of("V"))) instanceof PDFDict) ||
        hasSignature(field.get(PDFName.of("Kids")), type)
      );
    });
  };
  const form = context.lookup(catalog.get(PDFName.of("AcroForm")));

  return (
    form instanceof PDFDict && hasSignature(form.get(PDFName.of("Fields")))
  );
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
