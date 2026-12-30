import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFPageLeaf,
  PDFPageTree,
  PDFCatalog,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFContext,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";

import { isPlainFont } from "./resourceUse";

/** The pages that are already in the new document, and how to add to them. */
export interface CopiedPages {
  /** Copies an object without other pages. `undefined`: must not be copied. */
  copy(object: PDFObject): PDFObject | undefined;
  hasPage(ref: PDFRef): boolean;
  hasCopied(ref: PDFRef): boolean;
}

type NameTreeEntry = Readonly<{ key: PDFObject; value: PDFObject }>;

type Bookmark = Readonly<{
  children: readonly Bookmark[];
  isOpen: boolean;
  source: PDFDict;
  target: BookmarkTarget;
}>;

/** "none" is a heading that was never meant to lead anywhere. */
type BookmarkTarget = "kept" | "removed" | "none";

const name = (text: string) => PDFName.of(text);

/** Settings and files of the document as a whole, which are copied as they are. */
const documentEntries = [
  "AA",
  "Collection",
  "Lang",
  "OutputIntents",
  "PageLayout",
  "PageMode",
  "URI",
  "ViewerPreferences",
].map(name);
const formEntries = ["DA", "NeedAppearances", "Q", "SigFlags"].map(name);

/**
 * Adds what the source has besides its pages, as far as it belongs to the copied
 * pages or to the document as a whole.
 *
 * Only what is named here is copied. Everything else is left out, because it can
 * repeat or describe content of the removed pages: accessibility tags, XMP
 * metadata, XFA forms, article threads, page labels, and data of other programs.
 */
export function copyDocumentFeatures(
  source: PDFDocument,
  output: PDFDocument,
  pages: CopiedPages,
): void {
  new FeatureCopier(source, output, pages).copyAll();
}

class FeatureCopier {
  private readonly context: PDFContext;
  private readonly catalog: PDFDict;
  private readonly pageRefs: readonly PDFRef[];
  /** The page that each named destination leads to, by name. */
  private readonly namedTargets = new Map<string, PDFRef | undefined>();
  private readonly layers: ReadonlySet<PDFObject>;
  private removedRefs: ReadonlySet<PDFRef> | undefined;

  constructor(
    private readonly source: PDFDocument,
    private readonly output: PDFDocument,
    private readonly pages: CopiedPages,
  ) {
    this.context = source.context;
    this.catalog = source.catalog;
    this.pageRefs = source.getPages().map(({ ref }) => ref);

    const layers = this.context.lookup(
      toDict(this.context, this.catalog.get(name("OCProperties")))?.get(
        name("OCGs"),
      ),
    );

    this.layers = new Set(layers instanceof PDFArray ? layers.asArray() : []);
  }

  copyAll(): void {
    const { Info } = this.context.trailerInfo;

    this.output.context.trailerInfo.Info =
      Info === undefined ? undefined : this.pages.copy(Info);

    documentEntries.forEach((key) =>
      this.setEntry(key, this.copyOptional(this.catalog.get(key))),
    );
    // Bookmarks and links need to know where names lead.
    this.copyNames();
    this.setEntry(
      name("OpenAction"),
      this.copyTarget(this.catalog.get(name("OpenAction"))),
    );
    this.setEntry(name("Outlines"), this.copyBookmarks());
    this.setEntry(name("AcroForm"), this.copyForm());
    this.setEntry(name("OCProperties"), this.copyLayerSettings());
  }

  private setEntry(key: PDFName, value: PDFObject | undefined): void {
    if (value !== undefined) {
      this.output.catalog.set(key, value);
    }
  }

  private copyOptional(value: PDFObject | undefined): PDFObject | undefined {
    return value === undefined ? undefined : this.pages.copy(value);
  }

  // Names

  private copyNames(): void {
    const names = toDict(this.context, this.catalog.get(name("Names")));
    // Before PDF 1.2, destinations had a list of their own.
    const oldDestinations = (
      toDict(this.context, this.catalog.get(name("Dests")))?.entries() ?? []
    ).map(([key, value]) => ({ key, value }));
    const destinations = readNameTree(this.context, names?.get(name("Dests")));

    for (const { key, value } of [...oldDestinations, ...destinations]) {
      this.namedTargets.set(toText(key), this.getDestinationPage(value));
    }

    const copyDestination = ({ key, value }: NameTreeEntry) =>
      this.isKeptPage(this.namedTargets.get(toText(key)))
        ? this.copyDestination(value)
        : undefined;
    const copyValue = ({ value }: NameTreeEntry) => this.pages.copy(value);
    const list = PDFDict.withContext(this.output.context);
    const trees = PDFDict.withContext(this.output.context);

    for (const entry of oldDestinations) {
      const copy = copyDestination(entry);

      if (copy !== undefined && entry.key instanceof PDFName) {
        list.set(entry.key, copy);
      }
    }

    for (const [key, tree] of [
      ["Dests", this.copyNameTree(destinations, copyDestination)],
      ["EmbeddedFiles", this.copyNameTree(this.getKeptFiles(names), copyValue)],
      [
        "JavaScript",
        this.copyNameTree(
          readNameTree(this.context, names?.get(name("JavaScript"))),
          copyValue,
        ),
      ],
    ] as const) {
      if (tree !== undefined) {
        trees.set(name(key), tree);
      }
    }

    this.setEntry(name("Dests"), list.keys().length > 0 ? list : undefined);
    this.setEntry(name("Names"), trees.keys().length > 0 ? trees : undefined);
    this.setEntry(name("AF"), this.copyAssociatedFiles());
  }

  private copyNameTree(
    entries: readonly NameTreeEntry[],
    copyValue: (entry: NameTreeEntry) => PDFObject | undefined,
  ): PDFRef | undefined {
    const names = PDFArray.withContext(this.output.context);
    const sorted = entries
      .map((entry) => ({ entry, text: toText(entry.key) }))
      .sort((left, right) => (left.text < right.text ? -1 : 1));

    for (const { entry } of sorted) {
      const value = copyValue(entry);

      if (value !== undefined) {
        names.push(entry.key);
        names.push(value);
      }
    }

    if (names.size() === 0) {
      return undefined;
    }

    const copy = PDFDict.withContext(this.output.context);

    copy.set(name("Names"), names);

    return this.output.context.register(copy);
  }

  // Attached files

  /**
   * Files attached to the document stay. A file that removed pages refer to, such
   * as one behind a paper clip on them, goes with these pages.
   */
  private getKeptFiles(names: PDFDict | undefined): readonly NameTreeEntry[] {
    const files = readNameTree(this.context, names?.get(name("EmbeddedFiles")));

    return files.filter(({ value }) => !this.belongsToRemovedPages(value));
  }

  private copyAssociatedFiles(): PDFObject | undefined {
    const files = this.context.lookup(this.catalog.get(name("AF")));
    const kept = PDFArray.withContext(this.context);

    (files instanceof PDFArray ? files.asArray() : [])
      .filter((file) => !this.belongsToRemovedPages(file))
      .forEach((file) => kept.push(file));

    return kept.size() > 0 ? this.pages.copy(kept) : undefined;
  }

  private belongsToRemovedPages(file: PDFObject): boolean {
    // The same data can be described twice, for the page and for the document.
    const embedded = toDict(this.context, file)?.get(name("EF"));
    const refs = [
      file,
      ...(toDict(this.context, embedded)?.values() ?? []),
    ].filter((object) => object instanceof PDFRef);

    return (
      refs.some((ref) => this.getRemovedRefs().has(ref)) &&
      !refs.some((ref) => this.pages.hasCopied(ref))
    );
  }

  /** Everything that removed pages refer to, directly or not. */
  private getRemovedRefs(): ReadonlySet<PDFRef> {
    this.removedRefs ??= findReferences(
      this.context,
      this.source
        .getPages()
        .filter(({ ref }) => !this.pages.hasPage(ref))
        .map(({ node }) => node),
    );

    return this.removedRefs;
  }

  // Destinations

  private isKeptPage(ref: PDFRef | undefined): boolean {
    return ref !== undefined && this.pages.hasPage(ref);
  }

  /** The page in the source that a destination of any kind leads to. */
  private getDestinationPage(
    destination: PDFObject | undefined,
  ): PDFRef | undefined {
    const value = this.context.lookup(destination);

    if (value instanceof PDFDict) {
      const explicit = this.context.lookup(value.get(name("D")));

      return explicit instanceof PDFArray
        ? this.getDestinationPage(explicit)
        : undefined;
    }

    if (value instanceof PDFArray) {
      const [target] = value.asArray();

      return target instanceof PDFNumber
        ? this.pageRefs[target.asNumber()]
        : target instanceof PDFRef
          ? target
          : undefined;
    }

    return isText(value) ? this.namedTargets.get(toText(value)) : undefined;
  }

  /** Copies a destination or an action, unless it leads to a removed page. */
  private copyTarget(target: PDFObject | undefined): PDFObject | undefined {
    const value = this.context.lookup(target);

    if (value === undefined) {
      return undefined;
    }

    if (value instanceof PDFDict && !isGoToAction(value)) {
      return this.pages.copy(value);
    }

    const destination = value instanceof PDFDict ? value.get(name("D")) : value;

    return this.isKeptPage(this.getDestinationPage(destination))
      ? this.copyDestination(value)
      : undefined;
  }

  /**
   * Copies a destination, or an object that contains one, that leads to a kept
   * page. If it gives the page by number, the copy refers to the page instead.
   */
  private copyDestination(destination: PDFObject): PDFObject | undefined {
    const value = this.context.lookup(destination);

    if (value instanceof PDFDict) {
      const copy = this.pages.copy(value);
      const explicit = this.context.lookup(value.get(name("D")));

      if (copy instanceof PDFDict && explicit instanceof PDFArray) {
        const copiedExplicit = this.copyDestination(explicit);

        if (copiedExplicit !== undefined) {
          copy.set(name("D"), copiedExplicit);
        }
      }

      return copy;
    }

    if (value instanceof PDFArray && value.asArray()[0] instanceof PDFNumber) {
      const page = this.getDestinationPage(value);
      const explicit = PDFArray.withContext(this.context);

      value.asArray().forEach((item, index) => {
        explicit.push(index === 0 && page !== undefined ? page : item);
      });

      return this.pages.copy(explicit);
    }

    return value === undefined ? undefined : this.pages.copy(value);
  }

  // Bookmarks

  /**
   * A bookmark can repeat a heading of the page it leads to. So it stays only if
   * it, or one below it, leads to a page that is kept or to no page at all.
   */
  private copyBookmarks(): PDFRef | undefined {
    const root = toDict(this.context, this.catalog.get(name("Outlines")));
    const bookmarks =
      root === undefined ? [] : this.readBookmarks(root, new Set([root]));

    if (bookmarks.length === 0) {
      return undefined;
    }

    const copy = PDFDict.withContext(this.output.context);
    const ref = this.output.context.register(copy);

    copy.set(name("Type"), name("Outlines"));
    copy.set(
      name("Count"),
      PDFNumber.of(this.addBookmarks(bookmarks, copy, ref)),
    );

    return ref;
  }

  private readBookmarks(parent: PDFDict, visited: Set<PDFDict>): Bookmark[] {
    const bookmarks: Bookmark[] = [];
    let source = toDict(this.context, parent.get(name("First")));

    while (source !== undefined && !visited.has(source)) {
      visited.add(source);

      const children = this.readBookmarks(source, visited);
      const target = this.getBookmarkTarget(source);
      const count = this.context.lookup(source.get(name("Count")));

      if (
        children.length > 0 ||
        target === "kept" ||
        (target === "none" && !source.has(name("First")))
      ) {
        bookmarks.push({
          children,
          isOpen: count instanceof PDFNumber && count.asNumber() > 0,
          source,
          target,
        });
      }

      source = toDict(this.context, source.get(name("Next")));
    }

    return bookmarks;
  }

  private getBookmarkTarget(bookmark: PDFDict): BookmarkTarget {
    const destination = bookmark.get(name("Dest"));
    const action = toDict(this.context, bookmark.get(name("A")));

    if (destination === undefined && action !== undefined) {
      return !isGoToAction(action) ||
        this.isKeptPage(this.getDestinationPage(action.get(name("D"))))
        ? "kept"
        : "removed";
    }

    if (destination === undefined && !bookmark.has(name("SE"))) {
      return "none";
    }

    return this.isKeptPage(this.getDestinationPage(destination))
      ? "kept"
      : "removed";
  }

  /** Returns how many bookmarks are in view while the parent is open. */
  private addBookmarks(
    bookmarks: readonly Bookmark[],
    parent: PDFDict,
    parentRef: PDFRef,
  ): number {
    const { context } = this.output;
    const refs = bookmarks.map(() => context.nextRef());
    let visibleCount = 0;

    bookmarks.forEach(({ children, isOpen, source, target }, index) => {
      const copy = PDFDict.withContext(context);
      const copyIfKept = (key: string) =>
        target === "kept" ? this.copyTarget(source.get(name(key))) : undefined;
      const entries = Object.entries({
        A: copyIfKept("A"),
        C: this.copyOptional(source.get(name("C"))),
        Dest: copyIfKept("Dest"),
        F: this.copyOptional(source.get(name("F"))),
        Next: refs[index + 1],
        Parent: parentRef,
        Prev: refs[index - 1],
        Title: this.copyOptional(source.get(name("Title"))),
      });

      for (const [key, value] of entries) {
        if (value !== undefined) {
          copy.set(name(key), value);
        }
      }

      visibleCount += 1;

      if (children.length > 0) {
        const count = this.addBookmarks(children, copy, refs[index]);

        copy.set(name("Count"), PDFNumber.of(isOpen ? count : -count));
        visibleCount += isOpen ? count : 0;
      }

      context.assign(refs[index], copy);
    });

    parent.set(name("First"), refs[0]);
    parent.set(name("Last"), refs[refs.length - 1]);

    return visibleCount;
  }

  // Forms

  private copyForm(): PDFObject | undefined {
    const form = toDict(this.context, this.catalog.get(name("AcroForm")));

    if (form === undefined) {
      return undefined;
    }

    // Fields of other pages are not copied, nor are fields that no page shows.
    const copyFields = (key: string) => {
      const fields = this.context.lookup(form.get(name(key)));
      const refs = PDFArray.withContext(this.context);

      (fields instanceof PDFArray ? fields.asArray() : [])
        .filter((field) => field instanceof PDFRef)
        .forEach((field) => refs.push(field));

      const copy = this.pages.copy(refs);

      return copy instanceof PDFArray && copy.size() > 0 ? copy : undefined;
    };
    const fields = copyFields("Fields");

    if (fields === undefined) {
      return undefined;
    }

    const copy = PDFDict.withContext(this.output.context);
    const calculationOrder = copyFields("CO");
    const resources = this.copyFormResources(form);

    copy.set(name("Fields"), fields);

    if (calculationOrder !== undefined) {
      copy.set(name("CO"), calculationOrder);
    }

    if (resources !== undefined) {
      copy.set(name("DR"), resources);
    }

    for (const key of formEntries) {
      const value = this.copyOptional(form.get(key));

      if (value !== undefined) {
        copy.set(key, value);
      }
    }

    return this.output.context.register(copy);
  }

  /**
   * The fonts that viewers use to show what is typed into a field. The list can
   * also be that of the pages, so it is not copied as a whole.
   */
  private copyFormResources(form: PDFDict): PDFObject | undefined {
    const resources = toDict(this.context, form.get(name("DR")));
    const fonts = toDict(this.context, resources?.get(PDFName.Font));
    const encodings = resources?.get(name("Encoding"));

    if (fonts === undefined) {
      return undefined;
    }

    const plainFonts = PDFDict.withContext(this.context);
    const formResources = PDFDict.withContext(this.context);

    for (const [key, font] of fonts.entries()) {
      if (isPlainFont(this.context, font)) {
        plainFonts.set(key, font);
      }
    }

    formResources.set(PDFName.Font, plainFonts);

    if (encodings !== undefined) {
      formResources.set(name("Encoding"), encodings);
    }

    return this.pages.copy(formResources);
  }

  // Layers

  /**
   * Which layers are hidden, for the layers that the copied pages use. Without
   * these settings, viewers would show content that the source hides.
   */
  private copyLayerSettings(): PDFObject | undefined {
    const settings = this.catalog.get(name("OCProperties"));

    if (settings === undefined || ![...this.layers].some(this.isKeptLayer)) {
      return undefined;
    }

    return this.copyOptional(this.withKeptLayers(settings, new Set()));
  }

  private readonly isKeptLayer = (layer: PDFObject): boolean =>
    layer instanceof PDFRef && this.pages.hasCopied(layer);

  /** Takes removed layers out of settings, which can be made of many objects. */
  private withKeptLayers(
    object: PDFObject,
    outer: ReadonlySet<PDFObject>,
  ): PDFObject | undefined {
    if (this.layers.has(object)) {
      return this.isKeptLayer(object) ? object : undefined;
    }

    const value = this.context.lookup(object);

    if (value === undefined || outer.has(value)) {
      return undefined;
    }

    const inner = new Set([...outer, value]);

    if (value instanceof PDFArray) {
      const copy = PDFArray.withContext(this.context);

      for (const item of value.asArray()) {
        const kept = this.withKeptLayers(item, inner);

        if (kept !== undefined) {
          copy.push(kept);
        }
      }

      return copy;
    }

    if (value instanceof PDFDict) {
      const copy = PDFDict.withContext(this.context);

      for (const [key, item] of value.entries()) {
        const kept =
          key === name("Order")
            ? this.withKeptLayersInOrder(item, inner)
            : this.withKeptLayers(item, inner);

        if (kept !== undefined) {
          copy.set(key, kept);
        }
      }

      return copy;
    }

    return value;
  }

  /**
   * The list of layers that viewers show. A list inside it holds the layers below
   * the one before it, or a group whose first item is its title.
   */
  private withKeptLayersInOrder(
    object: PDFObject,
    outer: ReadonlySet<PDFObject>,
  ): PDFArray {
    const copy = PDFArray.withContext(this.context);
    const value = this.context.lookup(object);

    if (!(value instanceof PDFArray) || outer.has(value)) {
      return copy;
    }

    const inner = new Set([...outer, value]);
    let isBelowRemoved = false;

    for (const item of value.asArray()) {
      const isList = this.context.lookup(item) instanceof PDFArray;

      if (!isList) {
        const isTitle = isText(this.context.lookup(item));

        isBelowRemoved = !isTitle && !this.isKeptLayer(item);

        if (!isBelowRemoved) {
          copy.push(item);
        }

        continue;
      }

      const list = this.withKeptLayersInOrder(item, inner);
      const hasTitle = isText(this.context.lookup(list.asArray()[0]));

      if (list.size() > 0 && isBelowRemoved && !hasTitle) {
        list.asArray().forEach((layer) => copy.push(layer));
      } else if (list.size() > 0) {
        copy.push(list);
      }
    }

    // A title on its own would only name layers that are gone.
    return copy.asArray().every((item) => isText(this.context.lookup(item)))
      ? PDFArray.withContext(this.context)
      : copy;
  }
}

function toDict(
  context: PDFContext,
  object: PDFObject | undefined,
): PDFDict | undefined {
  const dict = context.lookup(object);

  return dict instanceof PDFDict ? dict : undefined;
}

function isText(
  object: PDFObject | undefined,
): object is PDFName | PDFString | PDFHexString {
  return (
    object instanceof PDFName ||
    object instanceof PDFString ||
    object instanceof PDFHexString
  );
}

/** The bytes of a name or string, which can be written in different ways. */
function toText(object: PDFObject | undefined): string {
  return isText(object)
    ? Array.from(object.asBytes(), (byte) => String.fromCharCode(byte)).join("")
    : "";
}

function isGoToAction(action: PDFDict): boolean {
  return action.context.lookup(action.get(name("S"))) === name("GoTo");
}

/** The entries of a name tree, in any order. */
function readNameTree(
  context: PDFContext,
  root: PDFObject | undefined,
): NameTreeEntry[] {
  const entries: NameTreeEntry[] = [];
  const visited = new Set<PDFDict>();
  const pending = [root];

  while (pending.length > 0) {
    const node = toDict(context, pending.pop());

    if (node === undefined || visited.has(node)) {
      continue;
    }

    visited.add(node);

    const names = context.lookup(node.get(name("Names")));
    const kids = context.lookup(node.get(name("Kids")));

    if (names instanceof PDFArray) {
      for (let index = 0; index + 1 < names.size(); index += 2) {
        const key = context.lookup(names.get(index));

        if (isText(key)) {
          entries.push({ key, value: names.get(index + 1) });
        }
      }
    }

    if (kids instanceof PDFArray) {
      kids.asArray().forEach((kid) => pending.push(kid));
    }
  }

  return entries;
}

/** All references inside some pages, without going on to other pages. */
function findReferences(
  context: PDFContext,
  pages: readonly PDFPageLeaf[],
): Set<PDFRef> {
  const refs = new Set<PDFRef>();
  const pending: PDFObject[] = pages.flatMap((page) =>
    page
      .entries()
      .filter(([key]) => key !== PDFName.Parent)
      .map(([, value]) => value),
  );

  while (pending.length > 0) {
    const object = pending.pop();

    if (object instanceof PDFRef) {
      const value = context.lookup(object);

      if (
        !refs.has(object) &&
        value !== undefined &&
        !(value instanceof PDFPageLeaf) &&
        !(value instanceof PDFPageTree) &&
        !(value instanceof PDFCatalog)
      ) {
        refs.add(object);
        pending.push(value);
      }
    } else if (object instanceof PDFDict) {
      object.values().forEach((value) => pending.push(value));
    } else if (object instanceof PDFArray) {
      object.asArray().forEach((value) => pending.push(value));
    } else if (object instanceof PDFStream) {
      pending.push(object.dict);
    }
  }

  return refs;
}
