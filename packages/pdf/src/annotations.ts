import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFString,
  type PDFContext,
  type PDFObject,
  type PDFPageLeaf,
} from "pdf-lib";

import { readNameTree, toDict } from "./documentFeatures";

/** Where a link leads. It is only read, and never followed. */
export type PdfLinkTarget =
  | Readonly<{ kind: "page"; pageNumber: number }>
  | Readonly<{ kind: "web"; address?: string }>
  | Readonly<{ kind: "file"; name?: string }>
  /** The name in the document, such as "JavaScript". */
  | Readonly<{ kind: "action"; type: string }>
  | Readonly<{ kind: "unknown" }>;

/** Anything that is laid over a page: a link as well as a comment or a highlight. */
export type PdfAnnotation = Readonly<{
  pageNumber: number;
  /** The name in the document, such as "Highlight" or "FileAttachment". */
  type: string;
  isHidden: boolean;
  /** An answer to another comment. */
  isReply: boolean;
  /** What someone wrote in it. Most links and many highlights have nothing. */
  text?: string;
  /** It has an entry for its words, which cannot be read. */
  isTextUnreadable: boolean;
  /** As the document states it. */
  author?: string;
  /** The name of its file, or the words of a stamp. */
  name?: string;
  /** Only links have one. */
  target?: PdfLinkTarget;
  /** A link that starts more than the action that its target is about. */
  hasFurtherActions: boolean;
}>;

export type AnnotationSource = Readonly<{
  catalog: PDFDict;
  context: PDFContext;
  pages: readonly PDFPageLeaf[];
  /** Cleaned text to be shown, or nothing. */
  readText: (
    object: PDFObject | undefined,
    options?: Readonly<{ keepsLines?: boolean; maxLength?: number }>,
  ) => string;
  /** The actions that each annotation starts. */
  actions: ReadonlyMap<PDFDict, ReadonlySet<PDFDict>>;
  /** Those of them that are listed by their web address. */
  webActions: ReadonlySet<PDFDict>;
}>;

/** An annotation, unless it says nothing but a web address that is listed anyway. */
export type ReadAnnotation = PdfAnnotation | "web-link";

/** Long enough for every comment that someone typed. */
const maxCommentLength = 20_000;

const name = (text: string) => PDFName.of(text);

export function getAnnotationDicts(
  context: PDFContext,
  page: PDFPageLeaf,
): readonly PDFDict[] {
  const annotations = context.lookup(page.get(name("Annots")));

  return annotations instanceof PDFArray
    ? annotations
        .asArray()
        .map((annotation) => toDict(context, annotation))
        .filter((annotation) => annotation !== undefined)
    : [];
}

/**
 * Whether the page has no annotations, or a list in which each one can be read and says
 * what it is. Otherwise, it can have more than `getAnnotationDicts` finds.
 */
export function hasReadableAnnotations(
  context: PDFContext,
  page: PDFPageLeaf,
): boolean {
  const entry = page.get(name("Annots"));
  const annotations = context.lookup(entry);

  return annotations instanceof PDFArray
    ? annotations
        .asArray()
        .every(
          (annotation) =>
            context.lookup(
              toDict(context, annotation)?.get(name("Subtype")),
            ) instanceof PDFName,
        )
    : entry === undefined || annotations === PDFNull;
}

/** In the order of the pages. Form fields, which are listed apart, are left out. */
export function readAnnotations(
  source: AnnotationSource,
): readonly ReadAnnotation[] {
  const { actions, context, pages, readText, webActions } = source;
  const readDestination = createDestinationReader(source);

  return pages.flatMap((page, index) =>
    getAnnotationDicts(context, page).flatMap((annotation) => {
      const type = readText(annotation.get(name("Subtype"))) || "Unknown";

      // A popup is the window of a comment, which is there by itself.
      if (type === "Widget" || type === "Popup") {
        return [];
      }

      const pageNumber = index + 1;
      const text = readComment(source, annotation);
      const flags = context.lookup(annotation.get(name("F")));

      const own = actions.get(annotation);
      const read: PdfAnnotation = {
        author: readText(annotation.get(name("T"))) || undefined,
        hasFurtherActions: type === "Link" && own !== undefined && own.size > 1,
        // "Hidden" and "NoView" (ISO 32000-2, table 167).
        isHidden:
          flags instanceof PDFNumber && (flags.asNumber() & 0b100010) !== 0,
        isReply:
          annotation.has(name("IRT")) &&
          context.lookup(annotation.get(name("RT"))) !== name("Group"),
        isTextUnreadable:
          text === undefined && hasUnreadableComment(context, annotation),
        name: readName(source, annotation, type),
        pageNumber,
        target:
          type === "Link"
            ? readTarget(source, annotation, pageNumber, readDestination)
            : undefined,
        text,
        type,
      };
      const action = toDict(context, annotation.get(name("A")));
      const isOnlyWebLink =
        read.target?.kind === "web" &&
        action !== undefined &&
        webActions.has(action) &&
        // Anything else that it says would be lost.
        !read.hasFurtherActions &&
        !read.isHidden &&
        !read.isReply &&
        !read.isTextUnreadable &&
        read.author === undefined &&
        read.text === undefined;

      return [isOnlyWebLink ? "web-link" : read];
    }),
  );
}

function readComment(
  { readText }: AnnotationSource,
  annotation: PDFDict,
): string | undefined {
  const options = { keepsLines: true, maxLength: maxCommentLength };

  return (
    readText(annotation.get(name("Contents")), options) ||
    toPlainText(readText(annotation.get(name("RC")), options)) ||
    undefined
  );
}

/** Nothing was read, although there is an entry that is not just an empty text. */
function hasUnreadableComment(
  context: PDFContext,
  annotation: PDFDict,
): boolean {
  return ["Contents", "RC"].some((key) => {
    const entry = annotation.get(name(key));
    const value = context.lookup(entry);

    return (
      entry !== undefined &&
      value !== PDFNull &&
      !(value instanceof PDFString || value instanceof PDFHexString)
    );
  });
}

/** Formatted comments are written as a small part of HTML. Only the words are used. */
function toPlainText(text: string): string {
  const entities: Readonly<Record<string, string>> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    quot: '"',
  };

  return text
    .replace(/<\?[^>]*\?>/g, "")
    .replace(/<br[^>]*>|<\/(?:p|div|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|apos|gt|lt|quot);/g, (_, entity) => entities[entity])
    .trim();
}

function readName(
  { context, readText }: AnnotationSource,
  annotation: PDFDict,
  type: string,
): string | undefined {
  if (type === "FileAttachment") {
    const file = toDict(context, annotation.get(name("FS")));

    return (
      readText(file?.get(name("UF"))) ||
      readText(file?.get(name("F"))) ||
      undefined
    );
  }

  return type === "Stamp"
    ? readText(annotation.get(name("Name"))) || undefined
    : undefined;
}

type ReadDestination = (object: PDFObject | undefined) => number | undefined;

function readTarget(
  { context, pages, readText }: AnnotationSource,
  annotation: PDFDict,
  pageNumber: number,
  readDestination: ReadDestination,
): PdfLinkTarget {
  const toPage = (target: number | undefined): PdfLinkTarget =>
    target !== undefined && target >= 1 && target <= pages.length
      ? { kind: "page", pageNumber: target }
      : { kind: "unknown" };

  if (annotation.has(name("Dest"))) {
    return toPage(readDestination(annotation.get(name("Dest"))));
  }

  const action = toDict(context, annotation.get(name("A")));
  const type = readText(action?.get(name("S")));

  switch (type) {
    case "":
      return { kind: "unknown" };
    case "GoTo":
      return toPage(readDestination(action?.get(name("D"))));
    case "Named":
      return toPage(
        {
          FirstPage: 1,
          LastPage: pages.length,
          NextPage: pageNumber + 1,
          PrevPage: pageNumber - 1,
        }[readText(action?.get(name("N")))],
      );
    case "URI":
      return {
        address: readText(action?.get(name("URI"))) || undefined,
        kind: "web",
      };
    case "GoToE":
    case "GoToR":
    case "Launch": {
      const file = action?.get(name("F"));
      const details = toDict(context, file);

      return {
        kind: "file",
        name:
          readText(details?.get(name("UF"))) ||
          readText(details?.get(name("F"))) ||
          readText(file) ||
          undefined,
      };
    }
    default:
      return { kind: "action", type };
  }
}

/** Finds the page that a destination names, be it by its name or directly. */
function createDestinationReader({
  catalog,
  context,
  pages,
}: AnnotationSource): ReadDestination {
  const pageNumbers = new Map<PDFObject, number>(
    pages.map((page, index) => [page, index + 1]),
  );
  let named: ReadonlyMap<string, PDFObject> | undefined;

  const readNamed = () => {
    const names = toDict(context, catalog.get(name("Names")));
    const older = toDict(context, catalog.get(name("Dests")));

    return new Map<string, PDFObject>([
      ...(older?.entries() ?? []).map(
        ([key, value]) => [key.decodeText(), value] as const,
      ),
      ...readNameTree(context, names?.get(name("Dests"))).flatMap(
        ({ key, value }) =>
          isText(key) ? [[key.decodeText(), value] as const] : [],
      ),
    ]);
  };

  return (object) => {
    let target = context.lookup(object);

    if (isText(target)) {
      named ??= readNamed();
      target = context.lookup(named.get(target.decodeText()));
    }

    if (target instanceof PDFDict) {
      target = context.lookup(target.get(name("D")));
    }

    if (!(target instanceof PDFArray) || target.size() === 0) {
      return undefined;
    }

    const page = context.lookup(target.get(0));

    return page instanceof PDFNumber
      ? page.asNumber() + 1
      : page === undefined
        ? undefined
        : pageNumbers.get(page);
  };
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
