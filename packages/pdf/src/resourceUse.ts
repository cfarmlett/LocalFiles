import {
  PDFArray,
  PDFDict,
  PDFInvalidObject,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  arrayAsString,
  decodePDFRawStream,
  type PDFContext,
  type PDFObject,
  type PDFPageLeaf,
} from "pdf-lib";

/** What a page uses from lists of resources: its own and those of its drawings. */
export type ResourceUse = Readonly<{
  /** The entries that it uses, or might use, by list. */
  lists: ReadonlyMap<PDFDict, ReadonlySet<PDFObject>>;
  /** The objects that hold the text and pictures it uses. */
  content: ReadonlySet<PDFObject>;
  /**
   * Those that it only might use, because some of it is unreadable or a name can
   * stand for several of them.
   */
  uncertainContent: ReadonlySet<PDFObject>;
}>;

/** The name of a resource, such as a picture or a font, and its kind. */
type ResourceName = Readonly<{
  category: PDFName;
  /** All ways in which the name can be written in a list. */
  keys: ReadonlySet<PDFName>;
}>;

/** What a list of resources has under a name. */
type ResourceEntry = Readonly<{
  list: PDFDict;
  category: PDFName;
  resource: PDFObject;
}>;

/**
 * Text or drawing commands. pdf-lib keeps what it cannot parse as an invalid
 * object. Viewers may still show it, so it counts as unreadable content.
 */
type Content = PDFStream | PDFInvalidObject;

/** A form, a pattern, or a font that draws its characters like small pages. */
type Drawing = PDFDict | Content;

const name = (text: string) => PDFName.of(text);

/** The kind of resource that each operator in a content stream takes by name. */
const operatorCategories = new Map(
  Object.entries({
    BDC: "Properties",
    DP: "Properties",
    Do: "XObject",
    SCN: "Pattern",
    Tf: "Font",
    gs: "ExtGState",
    scn: "Pattern",
    sh: "Shading",
  }).map(([operator, category]) => [operator, name(category)]),
);
/** The kinds of resources that can hold text or pictures. */
export const contentCategories: ReadonlySet<PDFName> = new Set(
  operatorCategories.values(),
);
const layerTypes = new Set<PDFObject | undefined>(["OCG", "OCMD"].map(name));

const nameCharacter = String.raw`[^\0\t\n\f\r ()<>[\]{}/%]`;
/**
 * A name and the operator that takes it. Between them there may be spaces,
 * comments, and the size of a font.
 */
const usedName = new RegExp(
  String.raw`/(${nameCharacter}+)(?!${nameCharacter})` +
    String.raw`(?:[\0\t\n\f\r ]|%[^\n\r]*(?![^\n\r])|[\d.+-])*` +
    `(${[...operatorCategories.keys()].join("|")})`,
  "g",
);

/** Finds out which resources the pages of a document use, and remembers it. */
export class ResourceUseReader {
  /** By page or drawing. `undefined` means that the content is unreadable. */
  private readonly names = new Map<
    PDFObject,
    readonly ResourceName[] | undefined
  >();
  private readonly pageUses = new Map<PDFPageLeaf, ResourceUse>();

  constructor(private readonly context: PDFContext) {}

  readPage(page: PDFPageLeaf): ResourceUse {
    const use =
      this.pageUses.get(page) ??
      new ResourceTrace(this.context, this).follow(
        this.readNames(page, page.get(PDFName.Contents)),
        toDict(this.context, page.getInheritableAttribute(PDFName.Resources)),
        getAnnotationDrawings(this.context, page),
      );

    this.pageUses.set(page, use);

    return use;
  }

  /** Reads a drawing that is copied although no page shows it. */
  readDrawing(drawing: Drawing): ResourceUse {
    return new ResourceTrace(this.context, this).follow([], undefined, [
      drawing,
    ]);
  }

  /** The names that a page or drawing uses in its own content. */
  readNames(
    owner: PDFObject,
    content: PDFObject | undefined,
  ): readonly ResourceName[] | undefined {
    if (!this.names.has(owner)) {
      this.names.set(owner, findNames(getStreams(this.context, content)));
    }

    return this.names.get(owner);
  }
}

/** Drawings, each with the lists of what is around it. */
class DrawingMap {
  private readonly outerLists = new Map<Drawing, ReadonlySet<PDFDict>>();
  private hasGrown = false;

  add(drawing: Drawing, outerLists: ReadonlySet<PDFDict>): void {
    const knownLists = this.getOuterLists(drawing);
    const lists = new Set([...knownLists, ...outerLists]);

    if (!this.outerLists.has(drawing) || lists.size > knownLists.size) {
      this.outerLists.set(drawing, lists);
      this.hasGrown = true;
    }
  }

  getOuterLists(drawing: Drawing): ReadonlySet<PDFDict> {
    return this.outerLists.get(drawing) ?? new Set();
  }

  /**
   * Visits all drawings, also those added meanwhile. A list that is found late can
   * be around a drawing visited before, so this repeats until nothing is added.
   */
  visit(
    visitDrawing: (drawing: Drawing, outerLists: ReadonlySet<PDFDict>) => void,
  ): void {
    do {
      this.hasGrown = false;
      this.outerLists.forEach((lists, drawing) => visitDrawing(drawing, lists));
    } while (this.hasGrown);
  }
}

/** Follows everything that is drawn on one page, however deep. */
class ResourceTrace implements ResourceUse {
  readonly lists = new Map<PDFDict, Set<PDFObject>>();
  readonly content = new Set<PDFObject>();
  readonly uncertainContent = new Set<PDFObject>();
  private readonly possibleDrawings = new DrawingMap();
  private readonly certainDrawings = new DrawingMap();
  /**
   * Stands for all lists on the page. It is around patterns and masks, because
   * some viewers look up their names where they are painted, which can be in any
   * drawing.
   */
  private readonly anyList: PDFDict;

  constructor(
    private readonly context: PDFContext,
    private readonly reader: ResourceUseReader,
  ) {
    this.anyList = PDFDict.withContext(context);
  }

  follow(
    names: readonly ResourceName[] | undefined,
    pageList: PDFDict | undefined,
    drawings: readonly Drawing[],
  ): this {
    const pageLists = new Set(pageList === undefined ? [] : [pageList]);

    this.addPossibleUse(names, pageList, new Set());
    drawings.forEach((drawing) =>
      this.possibleDrawings.add(drawing, pageLists),
    );

    let listCount: number;

    // A pattern or mask might use a list that is found after it.
    do {
      listCount = this.lists.size;
      this.possibleDrawings.visit((drawing, outerLists) =>
        this.addPossibleUse(
          this.readNames(drawing),
          getResources(this.context, drawing),
          outerLists,
        ),
      );
    } while (this.lists.size > listCount);

    this.addCertainUse(names, pageList, new Set(), new Set());
    drawings.forEach((drawing) => this.certainDrawings.add(drawing, pageLists));
    this.certainDrawings.visit((drawing, outerLists) => {
      this.addContent(getDrawingStreams(this.context, drawing));
      this.addCertainUse(
        this.readNames(drawing),
        getResources(this.context, drawing),
        outerLists,
        this.possibleDrawings.getOuterLists(drawing),
      );
    });

    return this;
  }

  private readNames(drawing: Drawing): readonly ResourceName[] | undefined {
    return this.reader.readNames(
      drawing,
      drawing instanceof PDFDict ? drawing.get(name("CharProcs")) : drawing,
    );
  }

  /** Adds all that some content might use. If unreadable, that is everything. */
  private addPossibleUse(
    names: readonly ResourceName[] | undefined,
    ownList: PDFDict | undefined,
    outerLists: ReadonlySet<PDFDict>,
  ): void {
    if (ownList !== undefined) {
      this.addList(ownList);
    }

    const innerLists = withList(outerLists, ownList);
    const lists = innerLists.has(this.anyList)
      ? [...this.lists.keys()]
      : [...innerLists];
    const entries =
      names?.flatMap((item) => this.findEntries(item, ownList, lists)) ??
      lists.flatMap((list) => this.getEntries(list));

    for (const { category, list, resource } of entries) {
      this.lists.get(list)?.add(resource);
      getContent(this.context, category, resource).forEach((object) =>
        this.uncertainContent.add(object),
      );
      getDrawings(this.context, resource).forEach((drawing) =>
        this.possibleDrawings.add(
          drawing,
          isPaintedElsewhere(category, drawing)
            ? withList(innerLists, this.anyList)
            : innerLists,
        ),
      );
    }
  }

  /** Adds what some content uses, whichever entry a viewer finds for a name. */
  private addCertainUse(
    names: readonly ResourceName[] | undefined,
    ownList: PDFDict | undefined,
    outerLists: ReadonlySet<PDFDict>,
    possibleLists: ReadonlySet<PDFDict>,
  ): void {
    for (const item of names ?? []) {
      if (this.findEntries(item, ownList, [...outerLists]).length === 0) {
        continue;
      }

      const entries = this.findEntries(item, ownList, [...possibleLists]);

      this.addContent(
        getShared(
          entries.map(({ category, resource }) =>
            getContent(this.context, category, resource),
          ),
        ),
      );
      getShared(
        entries.map(({ resource }) => getDrawings(this.context, resource)),
      ).forEach((drawing) =>
        this.certainDrawings.add(drawing, withList(outerLists, ownList)),
      );
    }
  }

  private addContent(objects: readonly PDFObject[]): void {
    for (const object of objects) {
      this.uncertainContent.delete(object);
      this.content.add(object);
    }
  }

  private addList(list: PDFDict): void {
    if (this.lists.has(list)) {
      return;
    }

    const fonts = toDict(this.context, list.get(PDFName.Font))?.values() ?? [];

    this.lists.set(
      list,
      new Set(fonts.filter((font) => isPlainFont(this.context, font))),
    );
  }

  /**
   * What a name can stand for. If the list of a drawing lacks it, viewers look in
   * the lists around the drawing. They differ in which, so all of those count.
   */
  private findEntries(
    { category, keys }: ResourceName,
    ownList: PDFDict | undefined,
    outerLists: readonly PDFDict[],
  ): ResourceEntry[] {
    const findIn = (list: PDFDict): ResourceEntry[] => {
      const resources = toDict(this.context, list.get(category));

      return (
        [...keys]
          .map((key) => resources?.get(key))
          .filter((resource) => resource !== undefined)
          // An entry without a value counts as missing.
          .filter((resource) => !isNull(this.context.lookup(resource)))
          .map((resource) => ({ category, list, resource }))
      );
    };
    const ownEntries = ownList === undefined ? [] : findIn(ownList);

    return ownEntries.length > 0 ? ownEntries : outerLists.flatMap(findIn);
  }

  private getEntries(list: PDFDict): ResourceEntry[] {
    return [...contentCategories].flatMap((category) =>
      (toDict(this.context, list.get(category))?.values() ?? []).map(
        (resource) => ({ category, list, resource }),
      ),
    );
  }
}

function withList(
  lists: ReadonlySet<PDFDict>,
  list: PDFDict | undefined,
): ReadonlySet<PDFDict> {
  return list === undefined ? lists : new Set([...lists, list]);
}

/** The items that are in every group. */
function getShared<Item>(groups: readonly (readonly Item[])[]): Item[] {
  const [first = [], ...others] = groups;

  return first.filter((item) => others.every((group) => group.includes(item)));
}

/** Fonts that do not draw their characters are kept, whichever page uses them. */
export function isPlainFont(context: PDFContext, font: PDFObject): boolean {
  return getDrawings(context, font).length === 0;
}

function isNull(object: PDFObject | undefined): boolean {
  return object === undefined || object === PDFNull;
}

function toDict(
  context: PDFContext,
  object: PDFObject | undefined,
): PDFDict | undefined {
  const dict = context.lookup(object);

  return dict instanceof PDFDict ? dict : undefined;
}

/** The list of resources that belongs to a drawing itself. */
export function getResources(
  context: PDFContext,
  drawing: Drawing,
): PDFDict | undefined {
  if (drawing instanceof PDFInvalidObject) {
    return undefined;
  }

  const dict = drawing instanceof PDFStream ? drawing.dict : drawing;

  return toDict(context, dict.get(PDFName.Resources));
}

function isContent(object: PDFObject | undefined): object is Content {
  return object instanceof PDFStream || object instanceof PDFInvalidObject;
}

function isPattern(drawing: Drawing): boolean {
  return drawing instanceof PDFStream && drawing.dict.has(name("PatternType"));
}

/**
 * Whether a drawing is set at one place and painted at another. This applies to
 * patterns and masks, but not to a font, which a graphics state can have as well.
 */
function isPaintedElsewhere(category: PDFName, drawing: Drawing): boolean {
  return (
    category === name("Pattern") ||
    (category === name("ExtGState") && isContent(drawing))
  );
}

/** The parts of a resource that draw something, possibly with other resources. */
function getDrawings(
  context: PDFContext,
  object: PDFObject,
): readonly Drawing[] {
  const resource = context.lookup(object);

  if (resource instanceof PDFInvalidObject) {
    return [resource];
  }

  if (resource instanceof PDFStream) {
    return resource.dict.lookup(name("Subtype")) === name("Form") ||
      isPattern(resource)
      ? [resource]
      : [];
  }

  if (!(resource instanceof PDFDict)) {
    return [];
  }

  if (resource.has(name("CharProcs"))) {
    return [resource];
  }

  // A graphics state can set a mask and, with its size, a font.
  const mask = toDict(context, resource.get(name("SMask")));
  const group = context.lookup(mask?.get(name("G")));
  const fontAndSize = context.lookup(resource.get(PDFName.Font));
  const font =
    fontAndSize instanceof PDFArray
      ? toDict(context, fontAndSize.asArray()[0])
      : undefined;

  return [
    ...(isContent(group) ? [group] : []),
    ...(font?.has(name("CharProcs")) ? [font] : []),
  ];
}

function getDrawingStreams(
  context: PDFContext,
  drawing: Drawing,
): readonly Content[] {
  return drawing instanceof PDFDict
    ? getStreams(context, drawing.get(name("CharProcs")))
    : [drawing];
}

/** The objects of a resource that hold text or pictures, unlike settings. */
function getContent(
  context: PDFContext,
  category: PDFName,
  object: PDFObject,
): readonly PDFObject[] {
  if (category === PDFName.Font || category === name("ExtGState")) {
    return getDrawings(context, object).flatMap((drawing) =>
      getDrawingStreams(context, drawing),
    );
  }

  const resource = context.lookup(object);
  const isLayer =
    resource instanceof PDFDict &&
    layerTypes.has(resource.lookup(name("Type")));

  return resource === undefined || isLayer ? [] : [resource];
}

/** The forms that show the annotations of a page in all their states. */
function getAnnotationDrawings(
  context: PDFContext,
  page: PDFPageLeaf,
): Content[] {
  const annotations = context.lookup(page.get(PDFName.Annots));

  return (annotations instanceof PDFArray ? annotations.asArray() : [])
    .flatMap((annotation) => {
      const dict = toDict(context, annotation);

      return [dict?.get(name("AP")), dict?.get(name("MK"))];
    })
    .flatMap((appearance) => toDict(context, appearance)?.values() ?? [])
    .flatMap((state) => getStreams(context, state));
}

/** The streams of a page's content or of the characters of a font. */
function getStreams(
  context: PDFContext,
  value: PDFObject | undefined,
): Content[] {
  const object = context.lookup(value);
  const items =
    object instanceof PDFArray
      ? object.asArray()
      : object instanceof PDFDict
        ? object.values()
        : [object];

  return items.map((item) => context.lookup(item)).filter(isContent);
}

/** The names that content uses, or `undefined` if some of it is unreadable. */
function findNames(
  streams: readonly Content[],
): readonly ResourceName[] | undefined {
  const contents = streams.map(decodeContent);

  if (contents.includes(undefined)) {
    return undefined;
  }

  const names = new Map<string, ResourceName>();

  // A name and its operator may be in different parts of a page's content.
  for (const [, text, operator] of contents.join("\n").matchAll(usedName)) {
    const category = operatorCategories.get(operator);

    if (category !== undefined) {
      // pdf-lib does not recognize characters written in lower case, as in "#6a".
      const normalized = text.replace(/#[\da-f]{2}/gi, (code) =>
        code.toUpperCase(),
      );

      names.set(`${category.asString()}/${text}`, {
        category,
        keys: new Set([name(text), name(normalized)]),
      });
    }
  }

  return [...names.values()];
}

function decodeContent(stream: Content): string | undefined {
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
    const predictor = toDict(context, item)?.lookup(name("Predictor"));

    return predictor instanceof PDFNumber && predictor.asNumber() > 1;
  });
}
