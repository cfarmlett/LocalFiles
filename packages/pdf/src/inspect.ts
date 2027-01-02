import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFHexString,
  PDFInvalidObject,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFStream,
  PDFString,
  ParseSpeeds,
  decodePDFRawStream,
  type PDFContext,
  type PDFDocument,
  type PDFPageLeaf,
} from "pdf-lib";

import { hasReadableActions } from "./actionReferences";
import {
  getAnnotationDicts,
  hasReadableAnnotations,
  readAnnotations,
  type PdfAnnotation,
} from "./annotations";
import { readNameTree, toDict } from "./documentFeatures";
import { readDocumentInfo, type PdfDocumentInfo } from "./documentInfo";
import { PdfProcessingError } from "./errors";
import { assertDocumentBytes, loadPdfDocument } from "./index";
import { findXmpOwners, type PdfObjectType } from "./objectXmp";
import {
  findActionUses,
  findFieldPages,
  findFilePages,
  type ActionUse,
  type PdfActionPlace,
  type PdfActionTrigger,
} from "./places";
import { countEarlierVersions, readHeaderVersion } from "./savedVersions";

export type { PdfAnnotation, PdfLinkTarget } from "./annotations";
export type { PdfObjectType } from "./objectXmp";
export type { PdfActionPlace, PdfActionTrigger } from "./places";

/**
 * What was looked for. Without items, it is absent only if the search was complete:
 * otherwise a part of the document that cannot be read might contain it.
 */
export type Finding<Item> = Readonly<{
  /** How many there are, which can be more than the items. */
  count: number;
  isComplete: boolean;
  items: readonly Item[];
}>;

/** Found in the file, although nothing in the document leads to it any more. */
type Leftover = Readonly<{ isUnused: boolean }>;

/** Where it is, in order. Empty if it is on no page, or if that cannot be told. */
type OnPages = Readonly<{ pageNumbers: readonly number[] }>;

export type PdfPageFacts = Readonly<{
  pageNumber: number;
  /** As shown, in points. Undefined if the document does not say it properly. */
  size?: Readonly<{ width: number; height: number }>;
  /** Clockwise, in degrees. Undefined if it is not a quarter turn. */
  rotation?: number;
  /**
   * Whether the commands that draw the page can be read. If any of them cannot, also
   * within its drawings, it is unreadable: the page can have more than was found.
   */
  content: "readable" | "unreadable" | "none";
  /** A picture is among the resources of the page, which a scan always has. */
  hasPicture: boolean;
  /** A font that does not say which characters its codes stand for. */
  hasUnmappedFont: boolean;
}>;

/**
 * Actions, or the places that start them. The count includes the former ones, which
 * nothing starts any more. They have the trigger "former".
 */
type ActionFinding<Item> = Finding<Item> & Readonly<{ formerCount: number }>;

export type PdfAttachedFile = Leftover &
  OnPages &
  Readonly<{ name: string; description?: string; size?: number }>;

export type PdfLayer = Readonly<{ name: string; isShown: boolean }>;

export type PdfFieldType =
  | "text"
  | "button"
  | "choice"
  | "signature"
  | "unknown";

export type PdfFieldGroup = OnPages &
  Readonly<{
    type: PdfFieldType;
    count: number;
    filledCount: number;
  }>;

/** XMP metadata as text. Without any, it is undefined where this is used. */
export type PdfXmp =
  | Readonly<{ status: "unreadable" }>
  | Readonly<{ status: "found"; text: string; isShortened: boolean }>;

/** The XMP metadata of one part of the document, such as a picture. */
export type PdfObjectXmp = Leftover &
  OnPages &
  Readonly<{
    objectType: PdfObjectType;
    xmp: PdfXmp;
  }>;

/** That there is a signature. Whether it is valid is not checked. */
export type PdfSignature = Leftover &
  OnPages &
  Readonly<{
    kind: "signature" | "timestamp";
    /** As the document states it, which anyone could have written. */
    statedName?: string;
    statedReason?: string;
    statedDate?: string;
    format?: string;
    /** Whether the signature is about everything in the file. */
    coverage: "whole-file" | "part" | "unknown";
  }>;

export type PdfActionItem = Leftover &
  OnPages &
  Readonly<{
    /** The name in the document, such as "JavaScript" or "Launch". */
    type: string;
    trigger: PdfActionTrigger;
    /** A file, an address for form data, or the beginning of a script. */
    detail?: string;
    /** It has an entry for that, which cannot be read. */
    isDetailUnreadable: boolean;
  }>;

/**
 * One link to a web address. The same address, or even the same action, can be in several
 * places, and each of them counts.
 */
export type PdfWebAddress = Leftover &
  Readonly<{
    /** Undefined if it cannot be read. */
    address?: string;
    trigger: PdfActionTrigger;
    /** Undefined if it cannot be told what leads there. */
    place?: PdfActionPlace;
    /** Undefined if it is on no page. */
    pageNumber?: number;
    /** The words of the bookmark, if it is one. */
    bookmark?: string;
  }>;

export type PdfProperty = Readonly<{ name: string; value?: string }>;

/**
 * What a certified document says may be changed in it. Like the rest of a signature, it
 * is only read, and nothing is known about who set it or whether it was kept to.
 */
export type PdfChangeLimit = "nothing" | "forms" | "forms-and-comments";

export type PdfInspection = Readonly<{
  pageCount: number;
  pages: readonly PdfPageFacts[];
  version?: string;
  language?: string;
  isTagged: boolean;
  info: PdfDocumentInfo;
  /** Entries beside the eight standard ones. */
  otherProperties: Pick<Finding<PdfProperty>, "count" | "items">;
  /** The XMP metadata of the document as a whole. */
  xmp: PdfXmp | Readonly<{ status: "none" }>;
  /** XMP metadata of pages, pictures, and other parts. */
  objectXmp: Finding<PdfObjectXmp>;
  files: Finding<PdfAttachedFile>;
  layers: Finding<PdfLayer>;
  fields: Finding<PdfFieldGroup>;
  /** A second form in another format, which is not examined. */
  hasXfaForm: boolean;
  /**
   * The count includes `webLinkCount`: links that say nothing but their web address. They
   * are not among the items, because `webAddresses` has each of them.
   */
  annotations: Finding<PdfAnnotation> & Readonly<{ webLinkCount: number }>;
  signatures: Finding<PdfSignature>;
  changeLimit?: PdfChangeLimit;
  scripts: ActionFinding<PdfActionItem>;
  webAddresses: ActionFinding<PdfWebAddress>;
  /** Actions that reach beyond the pages, other than scripts and web addresses. */
  actions: ActionFinding<PdfActionItem>;
  /** Undefined if the structure of the file does not show it. */
  earlierVersionCount?: number;
  /** Parts of the file that cannot be read, so they can contain anything. */
  unreadableObjectCount: number;
}>;

const maxItems = 200;
/** A book can have thousands of links. */
const maxPageItems = 5_000;
const maxTextLength = 500;
const maxXmpLength = 500_000;

const name = (text: string) => PDFName.of(text);

/** Actions that only move around in the document say nothing of interest. */
const actionTypes = new Set(
  [
    ...["GoToE", "GoToR", "Hide", "ImportData", "JavaScript", "Launch"],
    ...["Movie", "Rendition", "ResetForm", "RichMediaExecute", "SetOCGState"],
    ...["Sound", "SubmitForm", "URI"],
  ].map(name),
);
const standardInfoKeys = new Set(
  [
    ...["Title", "Author", "Subject", "Keywords", "Creator", "Producer"],
    ...["CreationDate", "ModDate"],
  ].map(name),
);
const fieldTypes: ReadonlyMap<PDFObject | undefined, PdfFieldType> = new Map([
  [name("Tx"), "text"],
  [name("Btn"), "button"],
  [name("Ch"), "choice"],
  [name("Sig"), "signature"],
]);
const changeLimits: Readonly<Record<number, PdfChangeLimit>> = {
  1: "nothing",
  2: "forms",
  3: "forms-and-comments",
};

/**
 * Looks at what a PDF contains. Nothing in it is executed or changed.
 *
 * It uses pdf-lib, which keeps every object of the file, so that it also finds what
 * a viewer does not show.
 */
export async function inspectPdf(document: Uint8Array): Promise<PdfInspection> {
  assertDocumentBytes(document);

  const pdf = await loadPdfDocument(document, ParseSpeeds.Fastest);

  // The format does not allow it, and PDF.js refuses it in the same words.
  if (!hasPages(pdf)) {
    throw new PdfProcessingError(
      "invalid-document",
      "The PDF could not be read. It may be corrupted or unsupported.",
    );
  }

  return new Inspector(pdf, document).inspect();
}

/** Without a list of pages, pdf-lib fails. */
function hasPages(document: PDFDocument): boolean {
  try {
    return document.getPages().length > 0;
  } catch {
    return false;
  }
}

class Inspector {
  private readonly context: PDFContext;
  private readonly catalog: PDFDict;
  private readonly pages: readonly PDFPageLeaf[];
  /** Every dictionary of the file, and whether it is still in use. */
  private readonly dicts = new Map<PDFDict, Leftover>();
  private readonly unreadableObjectCount: number;
  /** Whether the lists of the pages lead to all of their annotations and form fields. */
  private readonly hasReadableAnnotations: boolean;
  /** Whether all that the document names as an action can be read, other than details. */
  private readonly hasReadableActions: boolean;
  /** Where actions are, in the order of the pages. */
  private readonly actionUses: readonly ActionUse[];
  private readonly fieldPages: ReadonlyMap<PDFDict, readonly number[]>;
  /** Pages can share their commands and drawings, which are then read once. */
  private readonly contentStates = new Map<
    PDFStream,
    PdfPageFacts["content"]
  >();

  constructor(
    private readonly document: PDFDocument,
    private readonly bytes: Uint8Array,
  ) {
    this.context = document.context;
    this.catalog = document.catalog;
    this.pages = document.getPages().map(({ node }) => node);

    const objects = this.context
      .enumerateIndirectObjects()
      .map(([, object]) => object);
    const visited = new Set<PDFObject>();
    const { Info, Root } = this.context.trailerInfo;

    this.collectDicts([Root, Info], visited, false);
    this.collectDicts(objects, visited, true);
    this.unreadableObjectCount = objects.filter(
      (object) => object instanceof PDFInvalidObject,
    ).length;
    this.hasReadableAnnotations = this.pages.every((page) =>
      hasReadableAnnotations(this.context, page),
    );
    // What nothing leads to cannot start an action either.
    const usedDicts = [...this.dicts].flatMap(([dict, { isUnused }]) =>
      isUnused ? [] : [dict],
    );

    this.hasReadableActions = hasReadableActions(
      this.context,
      this.catalog,
      this.pages,
      usedDicts,
    );
    this.fieldPages = findFieldPages(this.context, this.pages);
    this.actionUses = findActionUses(
      this.context,
      this.catalog,
      this.pages,
      usedDicts,
      this.fieldPages,
    );
  }

  inspect(): PdfInspection {
    const form = toDict(this.context, this.catalog.get(name("AcroForm")));
    const hasXfaForm = form?.has(name("XFA")) ?? false;
    const allActions = this.readActions();
    const webActions = new Map(
      [...allActions].filter(([, { type }]) => type === "URI"),
    );
    const actions = [...allActions.values()].filter(
      ({ type }) => type !== "URI",
    );
    const isScript = ({ type }: PdfActionItem) => type === "JavaScript";
    // One that cannot be read can be of any kind.
    const toActionFinding = <
      Item extends Readonly<{ trigger: PdfActionTrigger }>,
    >(
      items: readonly Item[],
      limit?: number,
    ): ActionFinding<Item> => {
      const finding = this.toFinding(items, items.length, limit);

      return {
        ...finding,
        formerCount: items.filter(({ trigger }) => trigger === "former").length,
        isComplete: finding.isComplete && this.hasReadableActions,
      };
    };
    const scripts = toActionFinding(actions.filter(isScript));
    // Without the form, it is not known whether there is one in the other format.
    const isFormLost =
      form === undefined && this.isPresent(this.catalog.get(name("AcroForm")));

    const found: Omit<PdfInspection, "info"> = {
      actions: toActionFinding(actions.filter((action) => !isScript(action))),
      annotations: this.readAnnotations(new Set(webActions.keys())),
      changeLimit: this.readChangeLimit(),
      earlierVersionCount: countEarlierVersions(this.bytes),
      fields: this.readFields(form, isFormLost),
      files: this.readFiles(),
      hasXfaForm,
      isTagged: this.catalog.has(name("StructTreeRoot")),
      language: this.readText(this.catalog.get(name("Lang"))) || undefined,
      layers: this.readLayers(),
      otherProperties: this.readOtherProperties(),
      objectXmp: this.readObjectXmp(),
      pageCount: this.pages.length,
      pages: this.pages.map((page, index) => this.readPage(page, index + 1)),
      // Forms in the other format can have scripts of their own.
      scripts: {
        ...scripts,
        isComplete: scripts.isComplete && !hasXfaForm && !isFormLost,
      },
      signatures: this.readSignatures(),
      unreadableObjectCount: this.unreadableObjectCount,
      version:
        this.readText(this.catalog.get(name("Version"))) ||
        readHeaderVersion(this.bytes),
      webAddresses: toActionFinding(
        this.readWebAddresses(webActions),
        maxPageItems,
      ),
      xmp: this.readXmp(),
    };

    // Last, because pdf-lib adds an object if the document has no properties. Its number
    // can be one that something in the document refers to in vain.
    return { ...found, info: readDocumentInfo(this.document) };
  }

  private collectDicts(
    roots: readonly (PDFObject | undefined)[],
    visited: Set<PDFObject>,
    isUnused: boolean,
  ): void {
    const pending = [...roots];

    while (pending.length > 0) {
      const object = this.context.lookup(pending.pop());

      if (object === undefined || visited.has(object)) {
        continue;
      }

      const dict = object instanceof PDFStream ? object.dict : object;

      if (object instanceof PDFArray) {
        visited.add(object);
        // One by one, because a call cannot take a very long list.
        object.asArray().forEach((item) => pending.push(item));
      } else if (dict instanceof PDFDict) {
        visited.add(object);
        this.dicts.set(dict, { isUnused });
        dict.values().forEach((value) => pending.push(value));
      }
    }
  }

  private toFinding<Item>(
    items: readonly Item[],
    count = items.length,
    limit = maxItems,
  ): Finding<Item> {
    return {
      count,
      isComplete: this.unreadableObjectCount === 0,
      items: items.slice(0, limit),
    };
  }

  /** For what is only found through the annotations of the pages. */
  private toPageFinding<Item>(
    ...options: Parameters<typeof this.toFinding<Item>>
  ): Finding<Item> {
    const finding = this.toFinding(...options);

    return {
      ...finding,
      isComplete: finding.isComplete && this.hasReadableAnnotations,
    };
  }

  /**
   * Text of the document, to be shown. It is cut off, and without characters that
   * could make it look like something else, such as another file type.
   */
  private readText(
    object: PDFObject | undefined,
    { keepsLines = false, maxLength = maxTextLength } = {},
  ): string {
    const value = this.context.lookup(object);
    let text = "";

    try {
      text =
        value instanceof PDFName ||
        value instanceof PDFString ||
        value instanceof PDFHexString
          ? value.decodeText()
          : value instanceof PDFStream
            ? decodeStreamText(value)
            : value instanceof PDFNumber || value instanceof PDFBool
              ? String(value)
              : "";
    } catch {
      // Without a readable text, it is as if there was none.
    }

    const shown = (
      keepsLines
        ? text.replace(/\r\n?/g, "\n").replace(/(?:[^\P{Cc}\n]|\p{Cf})+/gu, " ")
        : text.replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    ).trim();

    return shown.length > maxLength ? `${shown.slice(0, maxLength)}…` : shown;
  }

  /** Whether it is text, which can be empty. */
  private isReadableText(object: PDFObject | undefined): boolean {
    const value = this.context.lookup(object);

    return value instanceof PDFStream
      ? this.readStreamState(value) !== "unreadable"
      : value instanceof PDFString || value instanceof PDFHexString;
  }

  private readOptionalText(
    dict: PDFDict | undefined,
    ...keys: readonly string[]
  ): string | undefined {
    for (const key of keys) {
      const text = this.readText(dict?.get(name(key)));

      if (text !== "") {
        return text;
      }
    }

    return undefined;
  }

  private readNumbers(object: PDFObject | undefined): number[] | undefined {
    const value = this.context.lookup(object);
    const numbers =
      value instanceof PDFArray
        ? value.asArray().map((item) => {
            const number = this.context.lookup(item);

            return number instanceof PDFNumber ? number.asNumber() : NaN;
          })
        : [];

    return numbers.length === 4 && numbers.every(Number.isFinite)
      ? numbers
      : undefined;
  }

  /** Whether an entry has a value, be it one that can be read or not. */
  private isPresent(entry: PDFObject | undefined): boolean {
    return entry !== undefined && this.context.lookup(entry) !== PDFNull;
  }

  /** Whether an entry has a list that leads to an object each time, or has no value. */
  private isReadableList(entry: PDFObject | undefined): boolean {
    const list = this.context.lookup(entry);

    return list instanceof PDFArray
      ? list.asArray().every((item) => toDict(this.context, item) !== undefined)
      : !this.isPresent(entry);
  }

  private readArray(object: PDFObject | undefined): readonly PDFObject[] {
    const value = this.context.lookup(object);

    return value instanceof PDFArray ? value.asArray() : [];
  }

  // Pages

  private readPage(page: PDFPageLeaf, pageNumber: number): PdfPageFacts {
    const rotation = this.context.lookup(
      page.getInheritableAttribute(name("Rotate")),
    );
    const turn =
      rotation === undefined
        ? 0
        : rotation instanceof PDFNumber && rotation.asNumber() % 90 === 0
          ? ((rotation.asNumber() % 360) + 360) % 360
          : undefined;

    const content = this.readContentState(page.get(name("Contents")));
    const { hasUnreadableDrawing, ...resources } = this.readPageResources(page);

    return {
      // Without commands, a page shows none of its drawings.
      content:
        content === "readable" && hasUnreadableDrawing ? "unreadable" : content,
      pageNumber,
      rotation: turn,
      size: this.readPageSize(page, turn ?? 0),
      ...resources,
    };
  }

  private readPageSize(page: PDFPageLeaf, turn: number): PdfPageFacts["size"] {
    const readBox = (key: string) => {
      const box = this.readNumbers(page.getInheritableAttribute(name(key)));

      return box === undefined
        ? undefined
        : {
            bottom: Math.min(box[1], box[3]),
            left: Math.min(box[0], box[2]),
            right: Math.max(box[0], box[2]),
            top: Math.max(box[1], box[3]),
          };
    };
    const media = readBox("MediaBox");

    if (media === undefined) {
      return undefined;
    }

    const crop = readBox("CropBox") ?? media;
    const userUnit = this.context.lookup(page.get(name("UserUnit")));
    const scale = userUnit instanceof PDFNumber ? userUnit.asNumber() : 1;
    const width =
      (Math.min(media.right, crop.right) - Math.max(media.left, crop.left)) *
      scale;
    const height =
      (Math.min(media.top, crop.top) - Math.max(media.bottom, crop.bottom)) *
      scale;

    if (width <= 0 || height <= 0) {
      return undefined;
    }

    return turn % 180 === 0
      ? { height, width }
      : { height: width, width: height };
  }

  private readContentState(
    contents: PDFObject | undefined,
  ): PdfPageFacts["content"] {
    if (contents === undefined) {
      return "none";
    }

    const value = this.context.lookup(contents);
    const parts = value instanceof PDFArray ? value.asArray() : [value];
    // All of them, because text that was found in one says nothing about the others.
    const states = parts.map((part) =>
      this.readStreamState(this.context.lookup(part)),
    );

    return (
      (["unreadable", "readable"] as const).find((state) =>
        states.includes(state),
      ) ?? "none"
    );
  }

  private readStreamState(
    stream: PDFObject | undefined,
  ): PdfPageFacts["content"] {
    if (!(stream instanceof PDFStream)) {
      return "unreadable";
    }

    let state = this.contentStates.get(stream);

    if (state === undefined) {
      try {
        state = decodeStream(stream).every((byte) => byte <= 0x20)
          ? "none"
          : "readable";
      } catch {
        state = "unreadable";
      }

      this.contentStates.set(stream, state);
    }

    return state;
  }

  /** What a page draws with, also inside its drawings. */
  private readPageResources(
    page: PDFPageLeaf,
  ): Pick<PdfPageFacts, "hasPicture" | "hasUnmappedFont"> &
    Readonly<{ hasUnreadableDrawing: boolean }> {
    const visited = new Set<PDFDict>();
    const pending = [page.getInheritableAttribute(name("Resources"))];
    let hasPicture = false;
    let hasUnmappedFont = false;
    let hasUnreadableDrawing = false;

    while (pending.length > 0) {
      const resources = toDict(this.context, pending.pop());

      if (resources === undefined || visited.has(resources)) {
        continue;
      }

      visited.add(resources);

      const fonts = toDict(this.context, resources.get(name("Font")));
      const drawings = toDict(this.context, resources.get(name("XObject")));

      hasUnmappedFont ||=
        fonts?.values().some((font) => this.isUnmappedFont(font)) ?? false;

      for (const value of drawings?.values() ?? []) {
        const drawing = this.context.lookup(value);

        if (drawing instanceof PDFStream) {
          const { dict } = drawing;

          const isPicture =
            this.context.lookup(dict.get(name("Subtype"))) === name("Image");

          hasPicture ||= isPicture;
          // A picture has no text that could be missing.
          hasUnreadableDrawing ||=
            !isPicture && this.readStreamState(drawing) === "unreadable";
          pending.push(dict.get(name("Resources")));
        } else {
          hasUnreadableDrawing ||= drawing !== PDFNull;
        }
      }
    }

    return { hasPicture, hasUnmappedFont, hasUnreadableDrawing };
  }

  private isUnmappedFont(object: PDFObject): boolean {
    const font = toDict(this.context, object);
    const encoding = this.context.lookup(font?.get(name("Encoding")));
    const [descendant] = this.readArray(font?.get(name("DescendantFonts")));
    const system = toDict(
      this.context,
      toDict(this.context, descendant)?.get(name("CIDSystemInfo")),
    );
    const ordering = this.readText(system?.get(name("Ordering")));

    return (
      font !== undefined &&
      !font.has(name("ToUnicode")) &&
      (encoding === name("Identity-H") || encoding === name("Identity-V")) &&
      (ordering === "" || ordering === "Identity")
    );
  }

  // Properties

  private readOtherProperties(): PdfInspection["otherProperties"] {
    const info = toDict(this.context, this.context.trailerInfo.Info);
    const entries = (info?.entries() ?? []).filter(
      ([key, value]) => !standardInfoKeys.has(key) && value !== PDFNull,
    );

    return {
      count: entries.length,
      items: entries.slice(0, maxItems).map(([key, value]) => ({
        name: this.readText(key),
        value: this.readText(value) || undefined,
      })),
    };
  }

  private readXmp(): PdfInspection["xmp"] {
    const entry = this.catalog.get(name("Metadata"));

    if (entry === undefined) {
      return { status: "none" };
    }

    return readXmpStream(this.context.lookup(entry));
  }

  private readObjectXmp(): Finding<PdfObjectXmp> {
    const owners = findXmpOwners(
      this.context,
      this.catalog,
      this.pages,
      this.dicts,
    );

    return this.toFinding(
      owners.slice(0, maxItems).map(({ stream, ...owner }) => ({
        ...owner,
        xmp: readXmpStream(stream),
      })),
      owners.length,
    );
  }

  // Files

  /** Wherever they are: in the list of the document, behind a comment, and so on. */
  private readFiles(): Finding<PdfAttachedFile> {
    const files: PdfAttachedFile[] = [];
    const filePages = findFilePages(this.context, this.pages);

    for (const [dict, use] of this.dicts) {
      const versions = toDict(this.context, dict.get(name("EF")));
      const stream = versions
        ?.values()
        .map((value) => this.context.lookup(value))
        .find((value) => value instanceof PDFStream);

      if (versions === undefined) {
        continue;
      }

      const size = this.context.lookup(
        toDict(this.context, stream?.dict.get(name("Params")))?.get(
          name("Size"),
        ),
      );

      files.push({
        ...use,
        description: this.readOptionalText(dict, "Desc"),
        name:
          this.readOptionalText(dict, "UF", "F", "DOS", "Mac", "Unix") ??
          "Unnamed file",
        pageNumbers: filePages.get(dict) ?? [],
        size: size instanceof PDFNumber ? size.asNumber() : undefined,
      });
    }

    return this.toFinding(files);
  }

  // Layers

  private readLayers(): Finding<PdfLayer> {
    const settings = toDict(
      this.context,
      this.catalog.get(name("OCProperties")),
    );
    const defaults = toDict(this.context, settings?.get(name("D")));
    const readLayers = (object: PDFObject | undefined) =>
      this.readArray(object)
        .map((layer) => toDict(this.context, layer))
        .filter((layer) => layer !== undefined);
    const layers = new Set(readLayers(settings?.get(name("OCGs"))));
    const shown = new Set(readLayers(defaults?.get(name("ON"))));
    const hidden = new Set(readLayers(defaults?.get(name("OFF"))));
    const isShownElse =
      this.context.lookup(defaults?.get(name("BaseState"))) !== name("OFF");

    // Some are only where the content refers to them.
    for (const [dict, { isUnused }] of this.dicts) {
      if (
        !isUnused &&
        this.context.lookup(dict.get(name("Type"))) === name("OCG")
      ) {
        layers.add(dict);
      }
    }

    return this.toFinding(
      [...layers].map((layer) => ({
        isShown: isShownElse ? !hidden.has(layer) : shown.has(layer),
        name: this.readOptionalText(layer, "Name") ?? "Unnamed layer",
      })),
    );
  }

  // Forms and annotations

  private readFields(
    form: PDFDict | undefined,
    isFormLost: boolean,
  ): Finding<PdfFieldGroup> {
    // Viewers also show fields that are missing in the list of the form.
    const widgets = this.pages
      .flatMap((page) => getAnnotationDicts(this.context, page))
      .filter(
        (annotation) =>
          this.context.lookup(annotation.get(name("Subtype"))) ===
          name("Widget"),
      );
    const roots = new Set(
      [...this.readArray(form?.get(name("Fields"))), ...widgets]
        .map((field) => this.getTopField(toDict(this.context, field)))
        .filter((field) => field !== undefined),
    );
    const groups = new Map<
      PdfFieldType,
      { count: number; filled: number; pageNumbers: Set<number> }
    >();
    const visited = new Set<PDFDict>();
    const pending = [...roots].map((field) => ({
      field,
      type: undefined as PDFObject | undefined,
      value: undefined as PDFObject | undefined,
    }));
    let count = 0;
    let isReadable =
      !isFormLost && this.isReadableList(form?.get(name("Fields")));

    while (pending.length > 0) {
      const { field, ...inherited } = pending.pop()!;

      if (visited.has(field)) {
        continue;
      }

      visited.add(field);
      isReadable &&= this.isReadableList(field.get(name("Kids")));

      const type = this.context.lookup(field.get(name("FT"))) ?? inherited.type;
      const value =
        this.context.lookup(field.get(name("V"))) ?? inherited.value;
      // What has no name of its own is only another place where the field is shown.
      const children = this.readArray(field.get(name("Kids")))
        .map((kid) => toDict(this.context, kid))
        .filter((kid) => kid?.has(name("T")))
        .filter((kid) => kid !== undefined);

      if (children.length > 0) {
        children.forEach((child) =>
          pending.push({ field: child, type, value }),
        );
        continue;
      }

      const key = fieldTypes.get(type) ?? "unknown";
      const group = groups.get(key) ?? {
        count: 0,
        filled: 0,
        pageNumbers: new Set<number>(),
      };
      const isFilled =
        value !== undefined &&
        value !== name("Off") &&
        !(
          (value instanceof PDFString || value instanceof PDFHexString) &&
          value.asBytes().length === 0
        );

      count += 1;
      group.count += 1;
      group.filled += isFilled ? 1 : 0;
      this.fieldPages
        .get(field)
        ?.forEach((pageNumber) => group.pageNumbers.add(pageNumber));
      groups.set(key, group);
    }

    const finding = this.toPageFinding(
      [...groups].map(([type, group]) => ({
        count: group.count,
        filledCount: group.filled,
        pageNumbers: toSorted(group.pageNumbers),
        type,
      })),
      count,
    );

    return { ...finding, isComplete: finding.isComplete && isReadable };
  }

  private getTopField(field: PDFDict | undefined): PDFDict | undefined {
    const visited = new Set<PDFDict>();
    let top = field;

    while (top !== undefined && !visited.has(top)) {
      visited.add(top);

      const parent = toDict(this.context, top.get(name("Parent")));

      if (parent === undefined) {
        return top;
      }

      top = parent;
    }

    return top;
  }

  private readAnnotations(
    webActions: ReadonlySet<PDFDict>,
  ): PdfInspection["annotations"] {
    const actions = new Map<PDFDict, Set<PDFDict>>();

    for (const { action, owner, trigger } of this.actionUses) {
      if (trigger === "former") {
        continue;
      }

      actions.set(owner, (actions.get(owner) ?? new Set()).add(action));
    }

    const annotations = readAnnotations({
      actions,
      catalog: this.catalog,
      context: this.context,
      pages: this.pages,
      readText: (...options) => this.readText(...options),
      webActions,
    });
    const items = annotations.filter((annotation) => annotation !== "web-link");

    return {
      ...this.toPageFinding(
        putLast(items, ({ type }) => type === "Link"),
        annotations.length,
        maxPageItems,
      ),
      webLinkCount: annotations.length - items.length,
    };
  }

  // Signatures

  private readSignatures(): Finding<PdfSignature> {
    const signatures: PdfSignature[] = [];
    const places = new Map<PDFDict, Set<number>>();

    for (const [field, pageNumbers] of this.fieldPages) {
      const value = toDict(this.context, field.get(name("V")));

      if (value !== undefined) {
        const known = places.get(value) ?? new Set();

        pageNumbers.forEach((pageNumber) => known.add(pageNumber));
        places.set(value, known);
      }
    }

    for (const [dict, use] of this.dicts) {
      const type = this.context.lookup(dict.get(name("Type")));
      const isTimestamp = type === name("DocTimeStamp");

      if (
        !dict.has(name("ByteRange")) &&
        !(isTimestamp || type === name("Sig"))
      ) {
        continue;
      }

      signatures.push({
        ...use,
        coverage: this.readCoverage(dict),
        format: this.readOptionalText(dict, "SubFilter"),
        kind: isTimestamp ? "timestamp" : "signature",
        pageNumbers: toSorted(places.get(dict) ?? []),
        statedDate: this.readOptionalText(dict, "M"),
        statedName: this.readOptionalText(dict, "Name"),
        statedReason: this.readOptionalText(dict, "Reason"),
      });
    }

    return this.toFinding(signatures);
  }

  /** The signed bytes are all but the signature itself, in two parts. */
  private readCoverage(signature: PDFDict): PdfSignature["coverage"] {
    const range = this.readNumbers(signature.get(name("ByteRange")));

    if (range === undefined) {
      return "unknown";
    }

    const [start, length, secondStart, secondLength] = range;
    const end = secondStart + secondLength;

    if (
      !range.every((part) => Number.isInteger(part) && part >= 0) ||
      secondStart < start + length ||
      end > this.bytes.length
    ) {
      return "unknown";
    }

    return start === 0 && this.bytes.subarray(end).every((byte) => byte <= 0x20)
      ? "whole-file"
      : "part";
  }

  private readChangeLimit(): PdfChangeLimit | undefined {
    const permissions = toDict(this.context, this.catalog.get(name("Perms")));
    const signature = toDict(this.context, permissions?.get(name("DocMDP")));

    for (const item of this.readArray(signature?.get(name("Reference")))) {
      const reference = toDict(this.context, item);

      if (
        this.context.lookup(reference?.get(name("TransformMethod"))) ===
        name("DocMDP")
      ) {
        const level = this.context.lookup(
          toDict(this.context, reference?.get(name("TransformParams")))?.get(
            name("P"),
          ),
        );

        return changeLimits[level instanceof PDFNumber ? level.asNumber() : 2];
      }
    }

    return undefined;
  }

  // Actions

  private readActions(): ReadonlyMap<PDFDict, PdfActionItem> {
    const triggers = this.readTriggers();
    const actions = new Map<PDFDict, PdfActionItem>();
    const places = new Map<PDFDict, Set<number>>();
    const isCurrent = ({ trigger }: ActionUse) => trigger !== "former";
    // Another link can still start what is only a former action of one link.
    const current = new Set(
      this.actionUses.filter(isCurrent).map(({ action }) => action),
    );
    const former = new Set(
      this.actionUses
        .map(({ action }) => action)
        .filter((action) => !current.has(action) && !triggers.has(action)),
    );

    for (const use of this.actionUses) {
      const { action, pageNumber } = use;

      if (pageNumber !== undefined && (isCurrent(use) || former.has(action))) {
        places.set(action, (places.get(action) ?? new Set()).add(pageNumber));
      }
    }

    for (const [dict, use] of this.dicts) {
      const script = dict.get(name("JS")) ?? dict.get(name("OnInstantiate"));
      const subtype = this.context.lookup(dict.get(name("S")));

      // Tags use the same entry for the kind of an element, such as "Sound".
      if (
        script === undefined &&
        (!actionTypes.has(subtype as PDFName) ||
          this.context.lookup(dict.get(name("Type"))) === name("StructElem"))
      ) {
        continue;
      }

      const type = script === undefined ? this.readText(subtype) : "JavaScript";
      const detail =
        this.readText(script) ||
        this.readOptionalText(dict, "URI", "F") ||
        this.readOptionalText(
          toDict(this.context, dict.get(name("F"))),
          "UF",
          "F",
        );

      actions.set(dict, {
        ...use,
        detail,
        isDetailUnreadable:
          detail === undefined &&
          [script, dict.get(name("URI")), dict.get(name("F"))].some(
            (entry) => this.isPresent(entry) && !this.isReadableText(entry),
          ),
        pageNumbers: toSorted(places.get(dict) ?? []),
        trigger: triggers.get(dict) ?? (former.has(dict) ? "former" : "click"),
        type,
      });
    }

    return actions;
  }

  /** By page, and last those without one. */
  private readWebAddresses(
    webActions: ReadonlyMap<PDFDict, PdfActionItem>,
  ): readonly PdfWebAddress[] {
    const placed = new Set<PDFDict>();
    const addresses: PdfWebAddress[] = [];

    for (const { action, owner, pageNumber, place, trigger } of this
      .actionUses) {
      const item = webActions.get(action);

      if (item !== undefined) {
        placed.add(action);
        addresses.push({
          address: item.detail,
          bookmark:
            place === "bookmark"
              ? this.readOptionalText(owner, "Title")
              : undefined,
          isUnused: item.isUnused,
          pageNumber,
          place,
          trigger,
        });
      }
    }

    for (const [action, { detail, isUnused, trigger }] of webActions) {
      if (!placed.has(action)) {
        addresses.push({ address: detail, isUnused, trigger });
      }
    }

    return putLast(addresses, ({ place }) => place === "link");
  }

  /** The actions that do not wait for a click, and those that follow them. */
  private readTriggers(): ReadonlyMap<PDFDict, PdfActionTrigger> {
    const triggers = new Map<PDFDict, PdfActionTrigger>();
    const mark = (action: PDFObject | undefined, trigger: PdfActionTrigger) => {
      const pending = [action];

      while (pending.length > 0) {
        const value = this.context.lookup(pending.pop());

        if (value instanceof PDFArray) {
          value.asArray().forEach((item) => pending.push(item));
        } else if (value instanceof PDFDict && !triggers.has(value)) {
          triggers.set(value, trigger);
          pending.push(value.get(name("Next")));
        }
      }
    };
    const openAction = toDict(
      this.context,
      this.catalog.get(name("OpenAction")),
    );
    const names = toDict(this.context, this.catalog.get(name("Names")));

    mark(openAction, "open");
    readNameTree(this.context, names?.get(name("JavaScript"))).forEach(
      ({ value }) => mark(value, "open"),
    );

    for (const dict of this.dicts.keys()) {
      toDict(this.context, dict.get(name("AA")))
        ?.values()
        .forEach((action) => mark(action, "event"));
    }

    return triggers;
  }
}

const toSorted = (pageNumbers: Iterable<number>) =>
  [...pageNumbers].sort((a, b) => a - b);

/**
 * What is less important goes to the end if there are too many to keep all of them, so
 * that it is left out first. Otherwise, the order stays.
 */
function putLast<Item>(
  items: readonly Item[],
  isLast: (item: Item) => boolean,
): readonly Item[] {
  return items.length <= maxPageItems
    ? items
    : [...items.filter((item) => !isLast(item)), ...items.filter(isLast)];
}

function decodeStream(stream: PDFStream): Uint8Array {
  // pdf-lib cannot decompress nothing, which is how some software writes it.
  return stream instanceof PDFRawStream && stream.getContentsSize() > 0
    ? decodePDFRawStream(stream).decode()
    : stream.getContents();
}

/** XMP and scripts are in UTF-8, unless they begin with the mark of another one. */
function decodeStreamText(stream: PDFStream): string {
  const bytes = decodeStream(stream);
  const encoding =
    bytes[0] === 0xfe && bytes[1] === 0xff
      ? "utf-16be"
      : bytes[0] === 0xff && bytes[1] === 0xfe
        ? "utf-16le"
        : "utf-8";

  return new TextDecoder(encoding).decode(bytes);
}

function readXmpStream(stream: PDFObject | undefined): PdfXmp {
  try {
    const text =
      stream instanceof PDFStream ? decodeStreamText(stream).trim() : "";

    return text === ""
      ? { status: "unreadable" }
      : {
          isShortened: text.length > maxXmpLength,
          status: "found",
          text: text.slice(0, maxXmpLength),
        };
  } catch {
    return { status: "unreadable" };
  }
}
