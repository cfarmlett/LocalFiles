import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFPageLeaf,
  PDFPageTree,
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

/** What the source has as a whole, and the new document deliberately not. */
export type DocumentLosses = Readonly<{
  /** Attached files, other than those behind a comment on a page. */
  hasLostFiles: boolean;
  /** Scripts, other than those of a page or of something on it. */
  hasLostScripts: boolean;
}>;

type NameTreeEntry = Readonly<{ key: PDFObject; value: PDFObject }>;

type DictEntries = Readonly<Record<string, PDFObject | undefined>>;

type Bookmark = Readonly<{
  children: readonly Bookmark[];
  isOpen: boolean;
  source: PDFDict;
}>;

const name = (text: string) => PDFName.of(text);

/** Settings of the document as a whole, which are copied as they are. */
const documentEntries = [
  "Lang",
  "OutputIntents",
  "PageLayout",
  "PageMode",
  "URI",
  "ViewerPreferences",
].map(name);
/** What describes a file elsewhere. The file itself can be in `EF` and `RF`. */
const fileEntries = [
  "Type",
  "FS",
  "F",
  "UF",
  "DOS",
  "Mac",
  "Unix",
  "ID",
  "V",
  "Desc",
];
const windowsLaunchEntries = ["F", "D", "O", "P"];
const formEntries = ["DA", "NeedAppearances", "Q", "SigFlags"].map(name);
/** What the settings of layers consist of, at any depth. */
const layerSettingEntries = new Set(
  [
    ...["OCGs", "D", "Configs"],
    ...["Name", "Creator", "BaseState", "ON", "OFF", "Intent", "AS", "Order"],
    ...["ListMode", "RBGroups", "Locked"],
    ...["Event", "Category"],
  ].map(name),
);

/**
 * Adds what the source has besides its pages, as far as it belongs to the copied
 * pages or to the document as a whole.
 *
 * Only what is named here is copied. Everything else is left out, because it can
 * repeat or describe content of the removed pages: accessibility tags, XMP
 * metadata, XFA forms, article threads, page labels, and data of other programs.
 *
 * Attached files and scripts of the document are left out as well. Nothing shows
 * which pages they are about. The same applies to most actions of bookmarks and of
 * the document, so only those that lead somewhere are copied. What belongs to
 * something on a copied page, such as a comment, a form field, or a link, is part of
 * that page and comes with it.
 */
export function copyDocumentFeatures(
  source: PDFDocument,
  output: PDFDocument,
  pages: CopiedPages,
): DocumentLosses {
  return new FeatureCopier(source, output, pages).copyAll();
}

/**
 * Copies only the settings of the layers that the copied pages use, for a document
 * that gets nothing else of the source as a whole. Content on a layer is part of a
 * page, but whether it is shown is not.
 */
export function copyLayerSettings(
  source: PDFDocument,
  output: PDFDocument,
  pages: CopiedPages,
): PDFObject | undefined {
  return new FeatureCopier(source, output, pages).copyLayerSettings();
}

class FeatureCopier {
  private readonly context: PDFContext;
  private readonly catalog: PDFDict;
  private readonly pageRefs: readonly PDFRef[];
  /** The page that each named destination leads to, by name. */
  private readonly namedTargets = new Map<string, PDFRef | undefined>();
  private readonly layers: ReadonlySet<PDFObject>;
  private hasLostFiles = false;
  private hasLostScripts = false;

  constructor(
    source: PDFDocument,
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

  copyAll(): DocumentLosses {
    const { Info } = this.context.trailerInfo;

    this.output.context.trailerInfo.Info =
      Info === undefined ? undefined : this.pages.copy(Info);

    documentEntries.forEach((key) =>
      this.setEntry(key, this.copyOptional(this.catalog.get(key))),
    );

    // Opening a list of attached files that is empty would not help.
    if (this.output.catalog.get(name("PageMode")) === name("UseAttachments")) {
      this.output.catalog.delete(name("PageMode"));
    }

    // Bookmarks and links need to know where names lead.
    this.copyNames();
    this.setEntry(
      name("OpenAction"),
      this.copyTarget(this.catalog.get(name("OpenAction"))),
    );
    this.setEntry(name("Outlines"), this.copyBookmarks());
    this.setEntry(name("AcroForm"), this.copyForm());
    this.setEntry(name("OCProperties"), this.copyLayerSettings());

    return {
      hasLostFiles: this.hasLostFiles || this.hasFiles(),
      hasLostScripts: this.hasLostScripts || this.hasScripts(),
    };
  }

  private hasFiles(): boolean {
    const files = this.context.lookup(this.catalog.get(name("AF")));

    return (
      this.readNames("EmbeddedFiles").length > 0 ||
      (files instanceof PDFArray && files.size() > 0)
    );
  }

  private hasScripts(): boolean {
    return (
      this.readNames("JavaScript").length > 0 ||
      toDict(this.context, this.catalog.get(name("AA"))) !== undefined
    );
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

  private readNames(key: string): NameTreeEntry[] {
    const names = toDict(this.context, this.catalog.get(name("Names")));

    return readNameTree(this.context, names?.get(name(key)));
  }

  private copyNames(): void {
    // Before PDF 1.2, destinations had a list of their own.
    const oldDestinations = (
      toDict(this.context, this.catalog.get(name("Dests")))?.entries() ?? []
    ).map(([key, value]) => ({ key, value }));
    const destinations = this.readNames("Dests");

    for (const { key, value } of [...oldDestinations, ...destinations]) {
      this.namedTargets.set(toText(key), this.getDestinationPage(value));
    }

    const copyDestination = ({ key, value }: NameTreeEntry) =>
      this.isKeptPage(this.namedTargets.get(toText(key)))
        ? this.copyDestination(value)
        : undefined;
    const list = PDFDict.withContext(this.output.context);
    const trees = PDFDict.withContext(this.output.context);

    for (const entry of oldDestinations) {
      const copy = copyDestination(entry);

      if (copy !== undefined && entry.key instanceof PDFName) {
        list.set(entry.key, copy);
      }
    }

    const tree = this.copyNameTree(destinations, copyDestination);

    if (tree !== undefined) {
      trees.set(name("Dests"), tree);
    }

    this.setEntry(name("Dests"), list.keys().length > 0 ? list : undefined);
    this.setEntry(name("Names"), trees.keys().length > 0 ? trees : undefined);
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

  /** Copies a destination or an action, unless it is one that has to go. */
  private copyTarget(target: PDFObject | undefined): PDFObject | undefined {
    const value = this.context.lookup(target);

    return value instanceof PDFDict
      ? this.copyAction(value)
      : this.copyKeptDestination(value);
  }

  private copyKeptDestination(
    destination: PDFObject | undefined,
  ): PDFObject | undefined {
    return this.isKeptPage(this.getDestinationPage(destination))
      ? this.copyDestination(destination)
      : undefined;
  }

  /**
   * Copies a destination that leads to a kept page, without anything else that it
   * refers to. If it gives the page by number, the copy refers to the page instead.
   */
  private copyDestination(
    destination: PDFObject | undefined,
  ): PDFObject | undefined {
    const value = this.context.lookup(destination);

    if (value instanceof PDFDict) {
      return this.createDict({ D: this.copyDestination(value.get(name("D"))) });
    }

    if (!(value instanceof PDFArray)) {
      return this.getSimpleValue(value);
    }

    const page = this.getDestinationPage(value);

    if (page === undefined) {
      return undefined;
    }

    const explicit = PDFArray.withContext(this.context);

    explicit.push(page);
    value
      .asArray()
      .slice(1)
      .forEach((item) => explicit.push(this.getSimpleValue(item) ?? PDFNull));

    return this.pages.copy(explicit);
  }

  // Actions

  /**
   * An action can be followed by others, which are copied in the same way. If it is
   * left out, so are they. Each is visited once, because a damaged document can
   * repeat them without end.
   */
  private copyAction(
    action: PDFDict,
    visited = new Set<PDFDict>(),
  ): PDFDict | undefined {
    if (visited.has(action)) {
      return undefined;
    }

    visited.add(action);

    const file = toDict(this.context, action.get(name("F")));

    this.hasLostFiles ||= file?.has(name("EF")) ?? false;
    this.hasLostScripts ||= isScript(action);

    const next = this.context.lookup(action.get(name("Next")));
    const following = PDFArray.withContext(this.output.context);

    for (const item of next instanceof PDFArray ? next.asArray() : [next]) {
      const dict = toDict(this.context, item);
      const copy =
        dict === undefined ? undefined : this.copyAction(dict, visited);

      if (copy !== undefined) {
        following.push(copy);
      }
    }

    const entries = this.copyActionEntries(action);

    return entries === undefined
      ? undefined
      : this.createDict({
          ...entries,
          Next: following.size() > 0 ? following : undefined,
        });
  }

  /**
   * The entries that belong to an action, or `undefined` if it has to go. Actions of
   * other types can contain or describe any part of the source.
   */
  private copyActionEntries(action: PDFDict): DictEntries | undefined {
    const S = this.context.lookup(action.get(name("S")));
    const get = (key: string) => action.get(name(key));
    const getSimple = (key: string) => this.getSimpleValue(get(key));

    switch (S) {
      case name("GoTo"): {
        const D = this.copyKeptDestination(get("D"));

        return D === undefined ? undefined : { D, S };
      }
      case name("GoToR"):
        return {
          D: this.getSimpleList(get("D")) ?? getSimple("D"),
          F: this.copyFileSpecification(get("F")),
          NewWindow: getSimple("NewWindow"),
          S,
        };
      case name("Launch"):
        return {
          F: this.copyFileSpecification(get("F")),
          NewWindow: getSimple("NewWindow"),
          S,
          Win: this.copySimpleEntries(get("Win"), windowsLaunchEntries),
        };
      case name("Named"):
        return { N: getSimple("N"), S };
      case name("URI"):
        return { IsMap: getSimple("IsMap"), S, URI: getSimple("URI") };
      default:
        return undefined;
    }
  }

  private copyFileSpecification(
    file: PDFObject | undefined,
  ): PDFObject | undefined {
    return (
      this.copySimpleEntries(file, fileEntries) ?? this.getSimpleValue(file)
    );
  }

  private copySimpleEntries(
    object: PDFObject | undefined,
    keys: readonly string[],
  ): PDFDict | undefined {
    const dict = toDict(this.context, object);

    return dict === undefined
      ? undefined
      : this.createDict(
          Object.fromEntries(
            keys.map((key) => {
              const value = dict.get(name(key));

              return [
                key,
                this.getSimpleList(value) ?? this.getSimpleValue(value),
              ];
            }),
          ),
        );
  }

  private getSimpleList(object: PDFObject | undefined): PDFArray | undefined {
    const value = this.context.lookup(object);

    if (!(value instanceof PDFArray)) {
      return undefined;
    }

    const list = PDFArray.withContext(this.output.context);

    value
      .asArray()
      .forEach((item) => list.push(this.getSimpleValue(item) ?? PDFNull));

    return list;
  }

  /** A value that cannot contain or refer to anything else. */
  private getSimpleValue(object: PDFObject | undefined): PDFObject | undefined {
    const value = this.context.lookup(object);

    return isText(value) ||
      value instanceof PDFNumber ||
      value instanceof PDFBool ||
      value === PDFNull
      ? value
      : undefined;
  }

  private createDict(entries: DictEntries): PDFDict {
    const dict = PDFDict.withContext(this.output.context);

    for (const [key, value] of Object.entries(entries)) {
      if (value !== undefined) {
        dict.set(name(key), value);
      }
    }

    return dict;
  }

  // Bookmarks

  /**
   * A bookmark can repeat a heading of the page it leads to, so it goes with that
   * page. If its action has to go, it goes too, because nothing shows which page it
   * is about. Those below it that stay move up to its place.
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
      const count = this.context.lookup(source.get(name("Count")));

      if (this.isKeptBookmark(source, children)) {
        bookmarks.push({
          children,
          isOpen: count instanceof PDFNumber && count.asNumber() > 0,
          source,
        });
      } else {
        bookmarks.push(...children);
      }

      source = toDict(this.context, source.get(name("Next")));
    }

    return bookmarks;
  }

  private isKeptBookmark(
    bookmark: PDFDict,
    keptChildren: readonly Bookmark[],
  ): boolean {
    const destination = bookmark.get(name("Dest"));
    const action = toDict(this.context, bookmark.get(name("A")));

    if (destination === undefined && action !== undefined) {
      return this.copyAction(action) !== undefined;
    }

    // A heading that leads nowhere is only as useful as what is below it.
    if (destination === undefined && !bookmark.has(name("SE"))) {
      return keptChildren.length > 0 || !bookmark.has(name("First"));
    }

    return this.isKeptPage(this.getDestinationPage(destination));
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

    bookmarks.forEach(({ children, isOpen, source }, index) => {
      const copy = this.createDict({
        A: this.copyTarget(source.get(name("A"))),
        C: this.copyOptional(source.get(name("C"))),
        Dest: this.copyTarget(source.get(name("Dest"))),
        F: this.copyOptional(source.get(name("F"))),
        Next: refs[index + 1],
        Parent: parentRef,
        Prev: refs[index - 1],
        Title: this.copyOptional(source.get(name("Title"))),
      });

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
  copyLayerSettings(): PDFObject | undefined {
    const settings = this.catalog.get(name("OCProperties"));

    if (settings === undefined || ![...this.layers].some(this.isKeptLayer)) {
      return undefined;
    }

    return this.copyOptional(this.withKeptLayers(settings, new Set()));
  }

  private readonly isKeptLayer = (layer: PDFObject): boolean =>
    layer instanceof PDFRef && this.pages.hasCopied(layer);

  /**
   * Takes removed layers out of settings, which can be made of many objects. The copy
   * is one object, so it must not take in anything else that a setting refers to: a
   * stream inside it is invalid, and a page can be one that was removed.
   */
  private withKeptLayers(
    object: PDFObject,
    outer: ReadonlySet<PDFObject>,
  ): PDFObject | undefined {
    if (this.layers.has(object)) {
      return this.isKeptLayer(object) ? object : undefined;
    }

    const value = this.context.lookup(object);

    if (
      value === undefined ||
      value instanceof PDFStream ||
      value instanceof PDFPageLeaf ||
      value instanceof PDFPageTree ||
      outer.has(value)
    ) {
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
        if (!layerSettingEntries.has(key)) {
          continue;
        }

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

export function toDict(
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

function isScript(action: PDFDict): boolean {
  // Actions that play media can have a script instead.
  return (
    action.context.lookup(action.get(name("S"))) === name("JavaScript") ||
    action.has(name("JS"))
  );
}

/** The entries of a name tree, in any order. */
export function readNameTree(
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
