import {
  PDFArray,
  PDFCatalog,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNull,
  PDFPage,
  PDFPageLeaf,
  PDFPageTree,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";

import {
  copyDocumentFeatures,
  copyLayerSettings,
  type DocumentLosses,
} from "./documentFeatures";
import { PdfProcessingError } from "./errors";
import {
  ResourceUseReader,
  contentCategories,
  getResources,
  type ResourceUse,
} from "./resourceUse";

/** Creates a document from the pages at the given indexes. */
export type PageExtractor = (
  pageIndexes: readonly number[],
  keepUncertainResources?: boolean,
) => Promise<PDFDocument>;

/** What the whole source document contributes to every extraction. */
type Source = Readonly<{
  context: PDFContext;
  pages: readonly PDFPage[];
  /** The annotations and form fields of all pages. */
  annotationRefs: ReadonlySet<PDFRef>;
  resourceUse: ResourceUseReader;
}>;

const name = (text: string) => PDFName.of(text);

const inheritableEntries = PDFPageLeaf.InheritableEntries.map(name);
/**
 * Entries that tie a page to its place in the source document: the page tree,
 * articles, and document parts. The new document has none of these.
 */
const omittedPageEntries = new Set(["Parent", "B", "DPart"].map(name));

/**
 * Prepares to copy pages into new documents without the content of other pages.
 *
 * `PDFDocument.copyPages` copies whatever a page refers to. If that is another
 * page, such as the target of a link, its content ends up in the new file: not
 * shown, but recoverable. Here, references lead only to pages that are copied.
 *
 * Of the document as a whole, only the settings of the layers that the pages use are
 * copied, so that what they hide stays hidden.
 */
export function createPageExtractor(document: PDFDocument): PageExtractor {
  const source = readSource(document);

  return async (pageIndexes, keepUncertainResources) => {
    const output = await PDFDocument.create();
    const copier = new PageCopier(
      source,
      pageIndexes,
      output,
      keepUncertainResources,
    );

    copier.copyPages();

    const layerSettings = copyLayerSettings(document, output, copier);

    if (layerSettings !== undefined) {
      output.catalog.set(name("OCProperties"), layerSettings);
    }

    return output;
  };
}

/**
 * Creates a document without some of the pages. In contrast to
 * `createPageExtractor`, it keeps bookmarks, forms, and other features that belong
 * to the remaining pages, and says what else it could not keep.
 */
export async function extractDocument(
  document: PDFDocument,
  pageIndexes: readonly number[],
  keepUncertainResources?: boolean,
): Promise<DocumentLosses & Readonly<{ output: PDFDocument }>> {
  const output = await PDFDocument.create({ updateMetadata: false });
  const copier = new PageCopier(
    readSource(document),
    pageIndexes,
    output,
    keepUncertainResources,
  );

  copier.copyPages();

  return { ...copyDocumentFeatures(document, output, copier), output };
}

function readSource(document: PDFDocument): Source {
  const { catalog, context } = document;
  const pages = document.getPages();
  const form = context.lookup(catalog.get(name("AcroForm")));

  return {
    annotationRefs: withDescendants(
      context,
      withAncestors(context, pages.flatMap(getAnnotationRefs)),
      form instanceof PDFDict ? getRefs(context, form.get(name("Fields"))) : [],
    ),
    context,
    pages,
    resourceUse: new ResourceUseReader(context),
  };
}

/** Copies one set of pages. `undefined` stands for what must not be copied. */
class PageCopier {
  private readonly pages: readonly PDFPage[];
  private readonly copiedRefs = new Map<PDFRef, PDFRef | undefined>();
  private readonly pageRefs = new Map<PDFRef, PDFRef>();
  private readonly keptAnnotationRefs: ReadonlySet<PDFRef>;
  /** The entries that are copied from lists of resources. */
  private readonly usedResources = new Map<PDFDict, Set<PDFObject>>();

  constructor(
    private readonly source: Source,
    pageIndexes: readonly number[],
    private readonly output: PDFDocument,
    private readonly keepUncertainResources = false,
  ) {
    this.pages = pageIndexes.map((index) => source.pages[index]);
    this.keptAnnotationRefs = withAncestors(
      source.context,
      this.pages.flatMap(getAnnotationRefs),
    );
  }

  hasPage(ref: PDFRef): boolean {
    return this.pageRefs.has(ref);
  }

  /** Whether an object is in the new document, other than a page. */
  hasCopied(ref: PDFRef): boolean {
    return this.copiedRefs.get(ref) !== undefined;
  }

  copyPages(): void {
    const { context } = this.output;
    // Known in advance, so that links between the pages can be copied.
    const outputRefs = this.pages.map(({ ref }) => {
      const outputRef = context.nextRef();

      this.pageRefs.set(ref, outputRef);

      return outputRef;
    });

    this.pages.forEach(({ node }) =>
      this.addResourceUse(this.source.resourceUse.readPage(node)),
    );
    this.pages.forEach(({ node }, index) => {
      const copy = this.copyPage(node);

      context.assign(outputRefs[index], copy);
      this.output.addPage(PDFPage.of(copy, outputRefs[index], this.output));
    });
  }

  private copyPage(page: PDFPageLeaf): PDFPageLeaf {
    const copy = PDFPageLeaf.fromMapWithContext(new Map(), this.output.context);
    const entries = new Map(page.entries());

    for (const key of inheritableEntries) {
      const value = entries.get(key) ?? page.getInheritableAttribute(key);

      if (value !== undefined) {
        entries.set(key, value);
      }
    }

    for (const [key, value] of entries) {
      const copiedValue = omittedPageEntries.has(key)
        ? undefined
        : this.copy(value);

      if (copiedValue !== undefined) {
        copy.set(key, copiedValue);
      }
    }

    return copy;
  }

  copy(object: PDFObject): PDFObject | undefined {
    if (object instanceof PDFRef) {
      return this.copyRef(object);
    }

    if (object instanceof PDFDict) {
      return this.copyDict(object);
    }

    if (object instanceof PDFArray) {
      return this.copyArray(object);
    }

    if (object instanceof PDFStream) {
      return this.copyStream(object);
    }

    return object;
  }

  private copyRef(ref: PDFRef): PDFObject | undefined {
    const pageRef = this.pageRefs.get(ref);

    if (pageRef !== undefined || this.copiedRefs.has(ref)) {
      return pageRef ?? this.copiedRefs.get(ref);
    }

    const object = this.source.context.lookup(ref);

    if (object === undefined) {
      // In a PDF, a reference to a missing object means null.
      return PDFNull;
    }

    const outputRef = this.output.context.nextRef();

    // Set before copying, because the object may refer to itself.
    this.copiedRefs.set(ref, outputRef);

    const copy = this.belongsElsewhere(ref, object)
      ? undefined
      : this.copy(object);

    if (copy === undefined) {
      this.copiedRefs.set(ref, undefined);

      return undefined;
    }

    this.output.context.assign(outputRef, copy);

    return outputRef;
  }

  /** Whether an object is part of another page or of the source as a whole. */
  private belongsElsewhere(ref: PDFRef, object: PDFObject): boolean {
    return (
      object instanceof PDFCatalog ||
      object instanceof PDFPageTree ||
      object instanceof PDFPageLeaf ||
      (this.source.annotationRefs.has(ref) && !this.keptAnnotationRefs.has(ref))
    );
  }

  private copyDict(dict: PDFDict): PDFDict | undefined {
    const copy = PDFDict.withContext(this.output.context);
    const isGoToAction = dict.lookup(name("S")) === name("GoTo");
    const used = this.usedResources.get(dict);

    if (dict.has(name("CharProcs"))) {
      this.addDrawing(dict);
    }

    for (const [key, value] of dict.entries()) {
      const copiedValue =
        used !== undefined && contentCategories.has(key)
          ? this.copyUsedResources(value, used)
          : key === name("Kids")
            ? this.copyKids(value)
            : this.copy(value);

      if (copiedValue !== undefined) {
        copy.set(key, copiedValue);
      } else if (isGoToAction && key === name("D")) {
        // Without its destination, the action is invalid.
        return undefined;
      }
    }

    return copy;
  }

  /**
   * The parts of a form field are separate objects. A part written inside the
   * list is invalid, and nothing shows which page it belongs to.
   */
  private copyKids(value: PDFObject): PDFObject | undefined {
    const { context } = this.source;

    if (!(context.lookup(value) instanceof PDFArray)) {
      return this.copy(value);
    }

    const kids = PDFArray.withContext(context);

    getRefs(context, value).forEach((kid) => kids.push(kid));

    return this.copy(kids);
  }

  private copyArray(array: PDFArray): PDFArray | undefined {
    if (this.isDestinationElsewhere(array)) {
      return undefined;
    }

    const copy = PDFArray.withContext(this.output.context);

    for (const item of array.asArray()) {
      const copiedItem = this.copy(item);

      if (copiedItem !== undefined) {
        copy.push(copiedItem);
      }
    }

    return copy;
  }

  /**
   * A destination is a page, or an element of the document's structure, followed
   * by the name of a view, such as `[12 0 R /Fit]`.
   */
  private isDestinationElsewhere(array: PDFArray): boolean {
    const [target, view] = array.asArray();

    return (
      target instanceof PDFRef &&
      view instanceof PDFName &&
      /^\/(XYZ|Fit)/.test(view.asString()) &&
      !this.pageRefs.has(target) &&
      this.source.context.lookup(target) instanceof PDFDict
    );
  }

  private copyStream(stream: PDFStream): PDFStream {
    const dict = PDFDict.withContext(this.output.context);

    this.addDrawing(stream);

    for (const [key, value] of stream.dict.entries()) {
      const copiedValue = this.copy(value);

      if (copiedValue !== undefined) {
        dict.set(key, copiedValue);
      }
    }

    return PDFRawStream.of(dict, stream.getContents());
  }

  /**
   * Some software gives all pages, or the forms on them, one list of resources. A
   * page then refers to the pictures of every other page. Only what kept pages use
   * is copied.
   */
  private copyUsedResources(
    value: PDFObject,
    used: ReadonlySet<PDFObject>,
  ): PDFObject | undefined {
    const { context } = this.source;
    const resources = context.lookup(value);

    if (!(resources instanceof PDFDict)) {
      return this.copy(value);
    }

    const usedResources = PDFDict.withContext(context);

    for (const [key, resource] of resources.entries()) {
      if (used.has(resource)) {
        usedResources.set(key, resource);
      }
    }

    return this.copy(usedResources);
  }

  /** Prepares for a drawing that no page shows, such as another program's data. */
  private addDrawing(drawing: PDFDict | PDFStream): void {
    const resources = getResources(this.source.context, drawing);

    if (resources !== undefined && !this.usedResources.has(resources)) {
      this.addResourceUse(this.source.resourceUse.readDrawing(drawing));
    }
  }

  private addResourceUse({ lists, uncertainContent }: ResourceUse): void {
    if (uncertainContent.size > 0) {
      this.assertSeparable(uncertainContent);
    }

    for (const [list, resources] of lists) {
      const used = this.usedResources.get(list) ?? new Set();

      resources.forEach((resource) => used.add(resource));
      this.usedResources.set(list, used);
    }
  }

  /**
   * If a kept page cannot be read, or viewers differ in what a name stands for, it
   * might use what only removed pages are known to use. Then there is no safe
   * result: the file could keep content of removed pages, or the kept page could
   * lose some of its own.
   */
  private assertSeparable(uncertainContent: ReadonlySet<PDFObject>): void {
    const { pages, resourceUse } = this.source;
    const kept = new Set<PDFObject>();
    const removed = new Set<PDFObject>();

    for (const { node, ref } of pages) {
      const isKept = this.pageRefs.has(ref);
      const use = resourceUse.readPage(node);

      use.content.forEach((object) => (isKept ? kept : removed).add(object));

      if (!isKept) {
        use.uncertainContent.forEach((object) => removed.add(object));
      }
    }

    // Still trace all pages. Only a confirmed output may keep the possible-use
    // lists when some entries might belong exclusively to excluded pages.
    if (
      [...uncertainContent].some(
        (object) => removed.has(object) && !kept.has(object),
      ) &&
      this.keepUncertainResources !== true
    ) {
      throw new PdfProcessingError(
        "inseparable-pages",
        "It is unclear which content of removed pages the kept pages use.",
      );
    }
  }
}

function getRefs(
  context: PDFContext,
  arrayObject: PDFObject | undefined,
): PDFRef[] {
  const array = context.lookup(arrayObject);

  return array instanceof PDFArray
    ? array.asArray().filter((item) => item instanceof PDFRef)
    : [];
}

function getAnnotations(context: PDFContext, page: PDFPageLeaf): PDFDict[] {
  const annotations = context.lookup(page.get(PDFName.Annots));

  return (annotations instanceof PDFArray ? annotations.asArray() : [])
    .map((annotation) => context.lookup(annotation))
    .filter((annotation) => annotation instanceof PDFDict);
}

/** The annotations of a page and the form fields of those written inside it. */
function getAnnotationRefs({ node }: PDFPage): PDFRef[] {
  const { context } = node;

  return [
    ...getRefs(context, node.get(PDFName.Annots)),
    ...getAnnotations(context, node)
      .map((annotation) => annotation.get(PDFName.Parent))
      .filter((parent) => parent instanceof PDFRef),
  ];
}

/** Adds the form fields that annotations are part of. */
function withAncestors(
  context: PDFContext,
  annotationRefs: readonly PDFRef[],
): Set<PDFRef> {
  const refs = new Set(annotationRefs);

  // A set also visits what is added to it on the way.
  for (const ref of refs) {
    const object = context.lookup(ref);
    const parent =
      object instanceof PDFDict ? object.get(PDFName.Parent) : undefined;

    if (parent instanceof PDFRef) {
      refs.add(parent);
    }
  }

  return refs;
}

/** Adds the parts of form fields, down to the annotations that show them. */
function withDescendants(
  context: PDFContext,
  ...refGroups: readonly Iterable<PDFRef>[]
): Set<PDFRef> {
  const refs = new Set(refGroups.flatMap((group) => [...group]));

  for (const ref of refs) {
    const object = context.lookup(ref);

    if (object instanceof PDFDict) {
      getRefs(context, object.get(name("Kids"))).forEach((kid) =>
        refs.add(kid),
      );
    }
  }

  return refs;
}
