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

import {
  findNamedUses,
  type NamingOperator,
  type PatternColor,
} from "./contentStream";

/** What a page uses from lists of resources: its own and those of its drawings. */
export type ResourceUse = Readonly<{
  /** The entries that it uses, or might use, by list. */
  lists: ReadonlyMap<PDFDict, ReadonlySet<PDFObject>>;
  /** The objects that hold the text and pictures it uses. */
  content: ReadonlySet<PDFObject>;
  /**
   * Those that it only might use, because some of it is unreadable, viewers differ in
   * how they read it, or a name can stand for several of them.
   */
  uncertainContent: ReadonlySet<PDFObject>;
}>;

/** The name of a resource, such as a picture or a font, and its kind. */
type ResourceName = Readonly<{
  category: PDFName;
  key: PDFName;
  /** Whether all viewers take it as a use of the resource. */
  isCertain: boolean;
  /** For a pattern, how it is selected. The use is certain only if this suits it. */
  color?: PatternColor;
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
const operatorCategories: Readonly<Record<NamingOperator, PDFName>> = {
  BDC: name("Properties"),
  DP: name("Properties"),
  Do: name("XObject"),
  SC: name("Pattern"),
  SCN: name("Pattern"),
  Tf: name("Font"),
  gs: name("ExtGState"),
  sc: name("Pattern"),
  scn: name("Pattern"),
  sh: name("Shading"),
};
/** The kinds of resources that can hold text or pictures. */
export const contentCategories: ReadonlySet<PDFName> = new Set(
  Object.values(operatorCategories),
);
const layerTypes = new Set<PDFObject | undefined>(["OCG", "OCMD"].map(name));
/** The color spaces in which a pattern without colors gets one, and their components. */
const deviceComponents: ReadonlyMap<PDFObject | undefined, number> = new Map([
  [name("DeviceGray"), 1],
  [name("DeviceRGB"), 3],
  [name("DeviceCMYK"), 4],
]);
/** Some viewers use these in place of the color spaces above. */
const defaultColorSpaces = ["DefaultGray", "DefaultRGB", "DefaultCMYK"].map(
  name,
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
      const streams = getStreams(this.context, content);
      // A page's content can be in parts that belong together, even in the middle
      // of a command. The characters of a font are each drawn on their own.
      const isFont = toDict(this.context, content) !== undefined;
      const contents = isFont ? streams.map((stream) => [stream]) : [streams];

      this.names.set(owner, findNames(contents));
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
  /**
   * An empty list. It is around all that might get its color from outside: patterns
   * without colors, and the characters of fonts, some of which have their own. Viewers
   * differ in whether something without colors shows a pattern.
   */
  private readonly colorlessList: PDFDict;

  constructor(
    private readonly context: PDFContext,
    private readonly reader: ResourceUseReader,
  ) {
    this.anyList = PDFDict.withContext(context);
    this.colorlessList = PDFDict.withContext(context);
  }

  follow(
    names: readonly ResourceName[] | undefined,
    pageList: PDFDict | undefined,
    drawings: readonly Drawing[],
  ): this {
    const pageLists = new Set(pageList === undefined ? [] : [pageList]);

    this.addPossibleUse(names, pageList, new Set());
    drawings.forEach((drawing) =>
      this.addPossibleDrawing(drawing, pageLists, false),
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
        this.addPossibleDrawing(
          drawing,
          innerLists,
          isPaintedElsewhere(category, drawing),
        ),
      );
    }
  }

  private addPossibleDrawing(
    drawing: Drawing,
    outerLists: ReadonlySet<PDFDict>,
    isPaintedElsewhere: boolean,
  ): void {
    const isColorless =
      drawing instanceof PDFDict ||
      (isPattern(drawing) && takesColor(this.context, drawing) !== false);

    this.possibleDrawings.add(
      drawing,
      new Set([
        ...outerLists,
        ...(isPaintedElsewhere ? [this.anyList] : []),
        ...(isColorless ? [this.colorlessList] : []),
      ]),
    );
  }

  /** Adds what some content uses, whichever entry a viewer finds for a name. */
  private addCertainUse(
    names: readonly ResourceName[] | undefined,
    ownList: PDFDict | undefined,
    outerLists: ReadonlySet<PDFDict>,
    possibleLists: ReadonlySet<PDFDict>,
  ): void {
    for (const item of names ?? []) {
      if (
        !item.isCertain ||
        this.findEntries(item, ownList, [...outerLists]).length === 0
      ) {
        continue;
      }

      const entries = this.findEntries(item, ownList, [...possibleLists]);

      if (
        item.color !== undefined &&
        !this.isPatternSuited(item.color, entries, ownList, possibleLists)
      ) {
        continue;
      }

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
        this.certainDrawings.add(
          drawing,
          // Some viewers do not look around a pattern for what its own list lacks.
          isPattern(drawing) ? new Set() : withList(outerLists, ownList),
        ),
      );
    }
  }

  /**
   * Whether all viewers show a pattern that is selected in this way, whichever entry they
   * find. This knows only the ways that software normally uses, and does not interpret
   * colors any further. In other ways, viewers often differ, or show nothing.
   */
  private isPatternSuited(
    { colorSpace, componentCount }: PatternColor,
    entries: readonly ResourceEntry[],
    ownList: PDFDict | undefined,
    possibleLists: ReadonlySet<PDFDict>,
  ): boolean {
    const patternSpace = {
      category: name("ColorSpace"),
      key: name("Pattern"),
    };
    const isBuiltIn =
      colorSpace === "Pattern" &&
      this.findEntries(patternSpace, ownList, [...possibleLists]).length === 0;
    const expectedCount = isBuiltIn
      ? 0
      : countPatternComponents(this.context, ownList, colorSpace);

    const hasComponents = componentCount > 0;

    return (
      componentCount === expectedCount &&
      !possibleLists.has(this.colorlessList) &&
      entries.every(
        ({ resource }) => takesColor(this.context, resource) === hasComponents,
      )
    );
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
    { category, key }: Pick<ResourceName, "category" | "key">,
    ownList: PDFDict | undefined,
    outerLists: readonly PDFDict[],
  ): ResourceEntry[] {
    const findIn = (list: PDFDict): ResourceEntry[] => {
      const resource = toDict(this.context, list.get(category))?.get(key);

      // An entry without a value counts as missing.
      return resource === undefined || isNull(this.context.lookup(resource))
        ? []
        : [{ category, list, resource }];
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
 * Whether a pattern has no colors, so that it needs one when it is selected. This is
 * `undefined` if it lacks something without which only some viewers show it, or none.
 */
function takesColor(
  context: PDFContext,
  pattern: PDFObject,
): boolean | undefined {
  const resource = context.lookup(pattern);
  const dict = resource instanceof PDFStream ? resource.dict : resource;
  const readNumber = (key: string) => {
    const value =
      dict instanceof PDFDict ? context.lookup(dict.get(name(key))) : undefined;

    return value instanceof PDFNumber ? value.asNumber() : 0;
  };
  const type = readNumber("PatternType");
  const paintType = readNumber("PaintType");

  // A shading, which always has colors.
  if (resource instanceof PDFDict && type === 2) {
    return false;
  }

  const isComplete =
    resource instanceof PDFStream &&
    type === 1 &&
    resource.dict.has(name("BBox")) &&
    ["TilingType", "XStep", "YStep"].every((key) => readNumber(key) !== 0);

  return isComplete && [1, 2].includes(paintType) ? paintType === 2 : undefined;
}

/**
 * How many components a color space takes in front of a pattern, if it is one for
 * patterns, and a simple one.
 */
function countPatternComponents(
  context: PDFContext,
  list: PDFDict | undefined,
  colorSpace: string,
): number | undefined {
  const colorSpaces = toDict(context, list?.get(name("ColorSpace")));
  const value = context.lookup(colorSpaces?.get(name(colorSpace)));
  const [family, base, ...others] =
    value instanceof PDFArray ? value.asArray() : [value];

  if (
    context.lookup(family) !== name("Pattern") ||
    others.length > 0 ||
    defaultColorSpaces.some((key) => colorSpaces?.has(key))
  ) {
    return undefined;
  }

  return base === undefined ? 0 : deviceComponents.get(context.lookup(base));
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

/**
 * The names that some contents use, each made of one or more streams, or `undefined`
 * if it cannot be told for one of them.
 */
function findNames(
  contents: readonly (readonly Content[])[],
): readonly ResourceName[] | undefined {
  const names = new Map<string, ResourceName>();

  for (const streams of contents) {
    const parts = streams.map(decodeContent);
    const uses = parts.every((part) => part !== undefined)
      ? findNamedUses(parts)
      : undefined;

    if (uses === undefined || uses.some(isMalformed)) {
      return undefined;
    }

    for (const { color, isCertain, name: text, operator } of uses) {
      const { colorSpace, componentCount } = color ?? {};
      const use = [operator, isCertain, text, colorSpace, componentCount];

      names.set(use.join(" "), {
        category: operatorCategories[operator],
        color,
        isCertain,
        key: name(text),
      });
    }
  }

  return [...names.values()];
}

/**
 * Viewers differ in how they read a "#" in a name that no code follows. For PDFium, the
 * bytes 80 and FF end a name.
 */
function isMalformed({ name }: Readonly<{ name: string }>): boolean {
  return /#(?![\da-f]{2})|[\x80\xff]/i.test(name);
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
