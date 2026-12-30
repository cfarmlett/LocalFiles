import {
  PDFArray,
  PDFDict,
  PDFName,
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
  /** Those that it only might use, because it could not be read completely. */
  uncertainContent: ReadonlySet<PDFObject>;
}>;

/** The name of a resource, such as a picture or a font, and its kind. */
type ResourceName = Readonly<{ category: PDFName; key: PDFName }>;

/** A form, a pattern, or a font that draws its characters like small pages. */
type Drawing = PDFDict | PDFStream;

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

/** Follows everything that is drawn on one page, however deep. */
class ResourceTrace implements ResourceUse {
  readonly lists = new Map<PDFDict, Set<PDFObject>>();
  readonly content = new Set<PDFObject>();
  readonly uncertainContent = new Set<PDFObject>();
  private readonly missingNames = new Map<string, ResourceName>();
  private readonly drawings = new Set<Drawing>();
  private readonly pendingDrawings: Drawing[] = [];
  private isDrawingUnreadable = false;

  constructor(
    private readonly context: PDFContext,
    private readonly reader: ResourceUseReader,
  ) {}

  follow(
    names: readonly ResourceName[] | undefined,
    pageList: PDFDict | undefined,
    drawings: readonly Drawing[],
  ): this {
    this.addNames(names ?? [], pageList);
    drawings.forEach((drawing) => this.addDrawing(drawing));
    this.followDrawings();

    // What cannot be read might use anything in the lists where it would look.
    // The list of the page comes first. A map also visits what is added to it.
    for (const list of this.lists.keys()) {
      if (
        this.isDrawingUnreadable ||
        (names === undefined && list === pageList)
      ) {
        this.addWholeList(list);
        this.followDrawings();
      }
    }

    return this;
  }

  private followDrawings(): void {
    for (
      let drawing = this.pendingDrawings.pop();
      drawing !== undefined;
      drawing = this.pendingDrawings.pop()
    ) {
      const names = this.reader.readNames(
        drawing,
        drawing instanceof PDFStream ? drawing : drawing.get(name("CharProcs")),
      );

      this.isDrawingUnreadable ||= names === undefined;
      this.addNames(names ?? [], getResources(this.context, drawing));
    }
  }

  /**
   * Adds the names that some content uses. Those that its own list lacks, viewers
   * look up in a list around it. They differ in which, so all lists count.
   */
  private addNames(
    names: readonly ResourceName[],
    ownList: PDFDict | undefined,
  ): void {
    if (ownList !== undefined) {
      this.addList(ownList);
    }

    for (const item of names) {
      const id = item.category.asString() + item.key.asString();

      if (
        (ownList === undefined || !this.useName(ownList, item)) &&
        !this.missingNames.has(id)
      ) {
        this.missingNames.set(id, item);
        [...this.lists.keys()].forEach((list) => this.useName(list, item));
      }
    }
  }

  private addList(list: PDFDict): void {
    if (this.lists.has(list)) {
      return;
    }

    // Fonts that do not draw their characters are always kept.
    const fonts = toDict(this.context, list.get(PDFName.Font))?.values() ?? [];

    this.lists.set(
      list,
      new Set(
        fonts.filter((font) => getDrawing(this.context, font) === undefined),
      ),
    );
    this.missingNames.forEach((item) => this.useName(list, item));
  }

  private addWholeList(list: PDFDict): void {
    for (const category of contentCategories) {
      const resources = toDict(this.context, list.get(category))?.values();

      for (const resource of resources ?? []) {
        if (this.lists.get(list)?.has(resource) === false) {
          this.useResource(list, category, resource, this.uncertainContent);
        }
      }
    }
  }

  private useName(list: PDFDict, { category, key }: ResourceName): boolean {
    const resource = toDict(this.context, list.get(category))?.get(key);

    if (resource !== undefined) {
      this.useResource(list, category, resource, this.content);
    }

    return resource !== undefined;
  }

  private useResource(
    list: PDFDict,
    category: PDFName,
    resource: PDFObject,
    content: Set<PDFObject>,
  ): void {
    const drawing = getDrawing(this.context, resource);

    this.lists.get(list)?.add(resource);
    getContent(this.context, category, resource).forEach((object) =>
      content.add(object),
    );

    if (drawing !== undefined) {
      this.addDrawing(drawing);
    }
  }

  private addDrawing(drawing: Drawing): void {
    if (!this.drawings.has(drawing)) {
      this.drawings.add(drawing);
      this.pendingDrawings.push(drawing);
    }
  }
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
  const dict = drawing instanceof PDFStream ? drawing.dict : drawing;

  return toDict(context, dict.get(PDFName.Resources));
}

/** The part of a resource that draws something, possibly with other resources. */
function getDrawing(
  context: PDFContext,
  object: PDFObject,
): Drawing | undefined {
  const resource = context.lookup(object);

  if (resource instanceof PDFStream) {
    return resource.dict.lookup(name("Subtype")) === name("Form") ||
      resource.dict.has(name("PatternType"))
      ? resource
      : undefined;
  }

  if (!(resource instanceof PDFDict)) {
    return undefined;
  }

  if (resource.has(name("CharProcs"))) {
    return resource;
  }

  const mask = toDict(context, resource.get(name("SMask")));
  const group = context.lookup(mask?.get(name("G")));

  return group instanceof PDFStream ? group : undefined;
}

/** The objects of a resource that hold text or pictures, unlike settings. */
function getContent(
  context: PDFContext,
  category: PDFName,
  object: PDFObject,
): readonly PDFObject[] {
  const resource = context.lookup(object);
  const drawing = getDrawing(context, object);

  if (drawing instanceof PDFDict) {
    return getStreams(context, drawing.get(name("CharProcs")));
  }

  const isSetting =
    category === PDFName.Font ||
    category === name("ExtGState") ||
    (resource instanceof PDFDict &&
      layerTypes.has(resource.lookup(name("Type"))));
  const content = isSetting ? drawing : resource;

  return content === undefined ? [] : [content];
}

/** The forms that show the annotations of a page in all their states. */
function getAnnotationDrawings(
  context: PDFContext,
  page: PDFPageLeaf,
): PDFStream[] {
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

/** The names that content uses, or `undefined` if some of it is unreadable. */
function findNames(
  streams: readonly PDFStream[],
): readonly ResourceName[] | undefined {
  const contents = streams.map(decodeContent);

  if (contents.includes(undefined)) {
    return undefined;
  }

  // A name and its operator may be in different parts of a page's content.
  return [...contents.join("\n").matchAll(usedName)].flatMap(
    ([, text, operator]) => {
      const category = operatorCategories.get(operator);
      // pdf-lib does not recognize characters written in lower case, as in "#6a".
      const normalized = text.replace(/#[\da-f]{2}/gi, (code) =>
        code.toUpperCase(),
      );

      return category === undefined
        ? []
        : [
            { category, key: name(text) },
            { category, key: name(normalized) },
          ];
    },
  );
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
    const predictor = toDict(context, item)?.lookup(name("Predictor"));

    return predictor instanceof PDFNumber && predictor.asNumber() > 1;
  });
}
