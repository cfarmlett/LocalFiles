import {
  PDFArray,
  PDFCatalog,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFPage,
  PDFPageLeaf,
  PDFPageTree,
  PDFRawStream,
  PDFRef,
  PDFStream,
  arrayAsString,
  decodePDFRawStream,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";

/** Creates a document from the pages at the given indexes. */
export type PageExtractor = (
  pageIndexes: readonly number[],
) => Promise<PDFDocument>;

/** What the whole source document contributes to every extraction. */
type Source = Readonly<{
  context: PDFContext;
  pages: readonly PDFPage[];
  /** The annotations and form fields of all pages. */
  annotationRefs: ReadonlySet<PDFRef>;
  resourceUse: ReadonlyMap<PDFObject, number>;
}>;

const name = (text: string) => PDFName.of(text);

const inheritableEntries = PDFPageLeaf.InheritableEntries.map(name);
/**
 * Entries that tie a page to its place in the source document: the page tree,
 * articles, and document parts. The new document has none of these.
 */
const omittedPageEntries = new Set(["Parent", "B", "DPart"].map(name));
/** Resources that can hold text or pictures. Fonts are always kept. */
const contentResources = ["XObject", "Pattern", "ExtGState", "Properties"].map(
  name,
);

/**
 * Prepares to copy pages into new documents without the content of other pages.
 *
 * `PDFDocument.copyPages` copies whatever a page refers to. If that is another
 * page, such as the target of a link, its content ends up in the new file: not
 * shown, but recoverable. Here, references lead only to pages that are copied.
 */
export function createPageExtractor(document: PDFDocument): PageExtractor {
  const { catalog, context } = document;
  const pages = document.getPages();
  const form = context.lookup(catalog.get(name("AcroForm")));

  const source: Source = {
    annotationRefs: withDescendants(
      context,
      withAncestors(context, pages.flatMap(getAnnotationRefs)),
      form instanceof PDFDict ? getRefs(context, form.get(name("Fields"))) : [],
    ),
    context,
    pages,
    resourceUse: countResourceUse(context, pages),
  };

  return async (pageIndexes) => {
    const output = await PDFDocument.create();

    new PageCopier(
      source,
      pageIndexes.map((index) => pages[index]),
      output,
    ).copyPages();

    return output;
  };
}

/** Copies one set of pages. `undefined` stands for what must not be copied. */
class PageCopier {
  private readonly copiedRefs = new Map<PDFRef, PDFRef | undefined>();
  private readonly pageRefs = new Map<PDFRef, PDFRef>();
  private readonly keptAnnotationRefs: ReadonlySet<PDFRef>;
  private readonly keptResourceUse: ReadonlyMap<PDFObject, number>;

  constructor(
    private readonly source: Source,
    private readonly pages: readonly PDFPage[],
    private readonly output: PDFDocument,
  ) {
    this.keptAnnotationRefs = withAncestors(
      source.context,
      pages.flatMap(getAnnotationRefs),
    );
    this.keptResourceUse = countResourceUse(source.context, pages);
  }

  copyPages(): void {
    const { context } = this.output;
    // Known in advance, so that links between the pages can be copied.
    const outputRefs = this.pages.map(({ ref }) => {
      const outputRef = context.nextRef();

      this.pageRefs.set(ref, outputRef);

      return outputRef;
    });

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
        : key === PDFName.Resources
          ? this.copyResources(
              value,
              getStreams(this.source.context, page.get(PDFName.Contents)),
            )
          : this.copy(value);

      if (copiedValue !== undefined) {
        copy.set(key, copiedValue);
      }
    }

    return copy;
  }

  private copy(object: PDFObject): PDFObject | undefined {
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
    const glyphs = dict.get(name("CharProcs"));

    for (const [key, value] of dict.entries()) {
      const copiedValue =
        key === PDFName.Resources && glyphs !== undefined
          ? this.copyResources(value, getStreams(this.source.context, glyphs))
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

    for (const [key, value] of stream.dict.entries()) {
      const copiedValue =
        key === PDFName.Resources
          ? this.copyResources(value, [stream])
          : this.copy(value);

      if (copiedValue !== undefined) {
        dict.set(key, copiedValue);
      }
    }

    return PDFRawStream.of(dict, stream.getContents());
  }

  /**
   * Some software gives all pages one list of resources. A page then refers to
   * the pictures of every other page, so those that only other pages use are left
   * out. If that cannot be determined, the list is copied whole: a kept page must
   * never lose content.
   */
  private copyResources(
    value: PDFObject,
    streams: readonly PDFStream[],
  ): PDFObject | undefined {
    const { context } = this.source;
    const resources = context.lookup(value);

    if (!(resources instanceof PDFDict)) {
      return this.copy(value);
    }

    const shared = contentResources.flatMap((category) => {
      const entries = context.lookup(resources.get(category));

      return entries instanceof PDFDict
        ? entries
            .entries()
            .filter(([, resource]) => this.isUsedElsewhere(resource))
            .map(([key]) => ({ category, entries, key }))
        : [];
    });
    const usedNames =
      shared.length > 0
        ? findUsedNames(context, streams, resources)
        : undefined;
    const unused = shared.filter(({ key }) => usedNames?.has(key) === false);

    if (unused.length === 0) {
      return this.copy(value);
    }

    const keptResources = resources.clone();

    for (const { category, entries, key } of unused) {
      if (keptResources.get(category) === resources.get(category)) {
        keptResources.set(category, entries.clone());
      }

      keptResources.lookup(category, PDFDict).delete(key);
    }

    return this.copy(keptResources);
  }

  private isUsedElsewhere(resource: PDFObject): boolean {
    return (
      (this.source.resourceUse.get(resource) ?? 0) >
      (this.keptResourceUse.get(resource) ?? 0)
    );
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

function getAnnotationRefs({ node }: PDFPage): PDFRef[] {
  return getRefs(node.context, node.get(PDFName.Annots));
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

/** On how many of the pages each resource is listed. */
function countResourceUse(
  context: PDFContext,
  pages: readonly PDFPage[],
): Map<PDFObject, number> {
  // Counted by list first, because long documents may share one long list.
  const lists = new Map<PDFDict, number>();
  const resourceUse = new Map<PDFObject, number>();

  for (const { node } of pages) {
    const resources = context.lookup(
      node.getInheritableAttribute(PDFName.Resources),
    );

    for (const category of contentResources) {
      const list =
        resources instanceof PDFDict
          ? context.lookup(resources.get(category))
          : undefined;

      if (list instanceof PDFDict) {
        lists.set(list, (lists.get(list) ?? 0) + 1);
      }
    }
  }

  for (const [list, count] of lists) {
    for (const resource of list.values()) {
      resourceUse.set(resource, (resourceUse.get(resource) ?? 0) + count);
    }
  }

  return resourceUse;
}

/** The streams in a page's contents or among the characters of a font. */
function getStreams(
  context: PDFContext,
  value: PDFObject | undefined,
): PDFStream[] {
  const object = context.lookup(value);
  const items =
    object instanceof PDFArray
      ? object.asArray()
      : object instanceof PDFDict
        ? object.values()
        : [object];

  return items
    .map((item) => context.lookup(item))
    .filter((item) => item instanceof PDFStream);
}

/**
 * Every name that appears in the streams. That is more than the resources they
 * use, but never less. The result is `undefined` if a stream cannot be read.
 */
function findUsedNames(
  context: PDFContext,
  streams: readonly PDFStream[],
  resources: PDFDict,
): ReadonlySet<PDFName> | undefined {
  const names = new Set<PDFName>();
  const pending = new Set(streams);
  const lists = [PDFName.XObject, PDFName.Font].map((category) =>
    context.lookup(resources.get(category)),
  );

  for (const stream of pending) {
    const content = decodeContent(stream);

    if (content === undefined) {
      return undefined;
    }

    for (const key of readNames(content)) {
      if (names.has(key)) {
        continue;
      }

      names.add(key);

      for (const list of lists) {
        const resource =
          list instanceof PDFDict ? context.lookup(list.get(key)) : undefined;

        getDependentStreams(context, resource).forEach((dependent) =>
          pending.add(dependent),
        );
      }
    }
  }

  return names;
}

function readNames(content: string): PDFName[] {
  // A name ends at one of the characters excluded here.
  const names = content.matchAll(/\/([^\0\t\n\f\r ()<>[\]{}/%]+)/g);

  return [...names].flatMap(([, text]) => [
    PDFName.of(text),
    // pdf-lib does not recognize characters written in lower case, as in "#6a".
    PDFName.of(text.replace(/#[\da-f]{2}/gi, (code) => code.toUpperCase())),
  ]);
}

/** Forms and Type 3 fonts without resources use those of the page. */
function getDependentStreams(
  context: PDFContext,
  resource: PDFObject | undefined,
): PDFStream[] {
  if (resource instanceof PDFStream) {
    return resource.dict.lookup(name("Subtype")) === name("Form") &&
      !resource.dict.has(PDFName.Resources)
      ? [resource]
      : [];
  }

  return resource instanceof PDFDict && !resource.has(PDFName.Resources)
    ? getStreams(context, resource.get(name("CharProcs")))
    : [];
}

function decodeContent(stream: PDFStream): string | undefined {
  if (!(stream instanceof PDFRawStream) || usesPredictor(stream.dict)) {
    return undefined;
  }

  // pdf-lib cannot decompress nothing, which is how some software writes it.
  if (stream.getContentsSize() === 0) {
    return "";
  }

  try {
    return arrayAsString(decodePDFRawStream(stream).decode());
  } catch {
    return undefined;
  }
}

/** pdf-lib decodes such content without undoing the prediction. */
function usesPredictor(dict: PDFDict): boolean {
  const { context } = dict;
  const parameters = context.lookup(dict.get(name("DecodeParms")));

  return (
    parameters instanceof PDFArray ? parameters.asArray() : [parameters]
  ).some((item) => {
    const entries = context.lookup(item);
    const predictor =
      entries instanceof PDFDict
        ? entries.lookup(name("Predictor"))
        : undefined;

    return predictor instanceof PDFNumber && predictor.asNumber() > 1;
  });
}
