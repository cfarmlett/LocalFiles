import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFHexString,
  PDFInvalidObject,
  PDFName,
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

import { readNameTree, toDict } from "./documentFeatures";
import { readDocumentInfo, type PdfDocumentInfo } from "./documentInfo";
import { assertDocumentBytes, loadPdfDocument } from "./index";
import { countEarlierVersions, readHeaderVersion } from "./savedVersions";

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

export type PdfPageFacts = Readonly<{
  pageNumber: number;
  /** As shown, in points. Undefined if the document does not say it properly. */
  size?: Readonly<{ width: number; height: number }>;
  /** Clockwise, in degrees. Undefined if it is not a quarter turn. */
  rotation?: number;
  /** Whether the commands that draw the page can be read. */
  content: "readable" | "unreadable" | "none";
  /** A picture is among the resources of the page, which a scan always has. */
  hasPicture: boolean;
  /** A font that does not say which characters its codes stand for. */
  hasUnmappedFont: boolean;
}>;

export type PdfAttachedFile = Leftover &
  Readonly<{ name: string; description?: string; size?: number }>;

export type PdfLayer = Readonly<{ name: string; isShown: boolean }>;

export type PdfFieldType =
  | "text"
  | "button"
  | "choice"
  | "signature"
  | "unknown";

export type PdfFieldGroup = Readonly<{
  type: PdfFieldType;
  count: number;
  filledCount: number;
}>;

export type PdfAnnotationGroup = Readonly<{
  /** The name in the document, such as "Highlight" or "FileAttachment". */
  type: string;
  count: number;
  hiddenCount: number;
  pageNumbers: readonly number[];
}>;

/** That there is a signature. Whether it is valid is not checked. */
export type PdfSignature = Leftover &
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
  Readonly<{
    /** The name in the document, such as "JavaScript", "Launch", or "URI". */
    type: string;
    /** On opening, on an event such as leaving a field, or on a click. */
    trigger: "open" | "event" | "click";
    /** An address, a file, or the beginning of a script. */
    detail?: string;
  }>;

export type PdfProperty = Readonly<{ name: string; value?: string }>;

/** What may be changed in a certified document without breaking its signature. */
export type PdfChangeLimit = "nothing" | "forms" | "forms-and-comments";

export type PdfInspection = Readonly<{
  pageCount: number;
  pages: readonly PdfPageFacts[];
  version?: string;
  language?: string;
  isTagged: boolean;
  info: PdfDocumentInfo;
  /** Entries beside the eight standard ones. */
  otherProperties: readonly PdfProperty[];
  /** The XMP metadata of the document as a whole. */
  xmp:
    | Readonly<{ status: "none" | "unreadable" }>
    | Readonly<{ status: "found"; text: string; isShortened: boolean }>;
  /** XMP metadata of pages, pictures, and other parts. */
  otherXmpCount: number;
  files: Finding<PdfAttachedFile>;
  layers: Finding<PdfLayer>;
  fields: Finding<PdfFieldGroup>;
  /** A second form in another format, which is not examined. */
  hasXfaForm: boolean;
  annotations: Finding<PdfAnnotationGroup>;
  signatures: Finding<PdfSignature>;
  changeLimit?: PdfChangeLimit;
  scripts: Finding<PdfActionItem>;
  webAddresses: Finding<PdfActionItem>;
  /** Actions that reach beyond the pages, other than scripts and web addresses. */
  actions: Finding<PdfActionItem>;
  /** Undefined if the structure of the file does not show it. */
  earlierVersionCount?: number;
  /** Parts of the file that cannot be read, so they can contain anything. */
  unreadableObjectCount: number;
}>;

const maxItems = 200;
const maxTextLength = 500;
const maxXmpLength = 200_000;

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

  return new Inspector(
    await loadPdfDocument(document, ParseSpeeds.Fastest),
    document,
  ).inspect();
}

class Inspector {
  private readonly context: PDFContext;
  private readonly catalog: PDFDict;
  private readonly pages: readonly PDFPageLeaf[];
  /** Every dictionary of the file, and whether it is still in use. */
  private readonly dicts = new Map<PDFDict, Leftover>();
  private readonly unreadableObjectCount: number;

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
  }

  inspect(): PdfInspection {
    const form = toDict(this.context, this.catalog.get(name("AcroForm")));
    const hasXfaForm = form?.has(name("XFA")) ?? false;
    const actions = this.readActions();
    const isScript = ({ type }: PdfActionItem) => type === "JavaScript";
    const isAddress = ({ type }: PdfActionItem) => type === "URI";
    const scripts = this.toFinding(actions.filter(isScript));

    return {
      actions: this.toFinding(
        actions.filter((action) => !isScript(action) && !isAddress(action)),
      ),
      annotations: this.readAnnotations(),
      changeLimit: this.readChangeLimit(),
      earlierVersionCount: countEarlierVersions(this.bytes),
      fields: this.readFields(form),
      files: this.readFiles(),
      hasXfaForm,
      info: readDocumentInfo(this.document),
      isTagged: this.catalog.has(name("StructTreeRoot")),
      language: this.readText(this.catalog.get(name("Lang"))) || undefined,
      layers: this.readLayers(),
      otherProperties: this.readOtherProperties(),
      otherXmpCount: this.countOtherXmp(),
      pageCount: this.pages.length,
      pages: this.pages.map((page, index) => this.readPage(page, index + 1)),
      // Forms in the other format can have scripts of their own.
      scripts: { ...scripts, isComplete: scripts.isComplete && !hasXfaForm },
      signatures: this.readSignatures(),
      unreadableObjectCount: this.unreadableObjectCount,
      version:
        this.readText(this.catalog.get(name("Version"))) ||
        readHeaderVersion(this.bytes),
      webAddresses: this.toFinding(actions.filter(isAddress)),
      xmp: this.readXmp(),
    };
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
  ): Finding<Item> {
    return {
      count,
      isComplete: this.unreadableObjectCount === 0,
      items: items.slice(0, maxItems),
    };
  }

  /**
   * Text of the document, to be shown. It is cut off, and without characters that
   * could make it look like something else, such as another file type.
   */
  private readText(object: PDFObject | undefined): string {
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

    const shown = text.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim();

    return shown.length > maxTextLength
      ? `${shown.slice(0, maxTextLength)}…`
      : shown;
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

    return {
      content: this.readContentState(page.get(name("Contents"))),
      pageNumber,
      rotation: turn,
      size: this.readPageSize(page, turn ?? 0),
      ...this.readPageResources(page),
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
    let isEmpty = true;

    for (const part of parts) {
      const stream = this.context.lookup(part);

      if (!(stream instanceof PDFStream)) {
        return "unreadable";
      }

      try {
        isEmpty &&= decodeStream(stream).every((byte) => byte <= 0x20);
      } catch {
        return "unreadable";
      }
    }

    return isEmpty ? "none" : "readable";
  }

  /** What a page draws with, also inside its drawings. */
  private readPageResources(
    page: PDFPageLeaf,
  ): Pick<PdfPageFacts, "hasPicture" | "hasUnmappedFont"> {
    const visited = new Set<PDFDict>();
    const pending = [page.getInheritableAttribute(name("Resources"))];
    let hasPicture = false;
    let hasUnmappedFont = false;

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

          hasPicture ||=
            this.context.lookup(dict.get(name("Subtype"))) === name("Image");
          pending.push(dict.get(name("Resources")));
        }
      }
    }

    return { hasPicture, hasUnmappedFont };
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

  private readOtherProperties(): readonly PdfProperty[] {
    const info = toDict(this.context, this.context.trailerInfo.Info);

    return (info?.entries() ?? [])
      .filter(([key]) => !standardInfoKeys.has(key))
      .slice(0, maxItems)
      .map(([key, value]) => ({
        name: this.readText(key),
        value: this.readText(value) || undefined,
      }));
  }

  private readXmp(): PdfInspection["xmp"] {
    const entry = this.catalog.get(name("Metadata"));

    if (entry === undefined) {
      return { status: "none" };
    }

    const stream = this.context.lookup(entry);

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

  private countOtherXmp(): number {
    const main = this.context.lookup(this.catalog.get(name("Metadata")));
    const mainDict = main instanceof PDFStream ? main.dict : undefined;

    return [...this.dicts.keys()].filter(
      (dict) =>
        dict !== mainDict &&
        this.context.lookup(dict.get(name("Type"))) === name("Metadata") &&
        this.context.lookup(dict.get(name("Subtype"))) === name("XML"),
    ).length;
  }

  // Files

  /** Wherever they are: in the list of the document, behind a comment, and so on. */
  private readFiles(): Finding<PdfAttachedFile> {
    const files: PdfAttachedFile[] = [];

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

  private readPageAnnotations(page: PDFPageLeaf): readonly PDFDict[] {
    return this.readArray(page.get(name("Annots")))
      .map((annotation) => toDict(this.context, annotation))
      .filter((annotation) => annotation !== undefined);
  }

  private readFields(form: PDFDict | undefined): Finding<PdfFieldGroup> {
    // Viewers also show fields that are missing in the list of the form.
    const widgets = this.pages
      .flatMap((page) => this.readPageAnnotations(page))
      .filter((annotation) => this.getSubtype(annotation) === "Widget");
    const roots = new Set(
      [...this.readArray(form?.get(name("Fields"))), ...widgets]
        .map((field) => this.getTopField(toDict(this.context, field)))
        .filter((field) => field !== undefined),
    );
    const groups = new Map<PdfFieldType, { count: number; filled: number }>();
    const visited = new Set<PDFDict>();
    const pending = [...roots].map((field) => ({
      field,
      type: undefined as PDFObject | undefined,
      value: undefined as PDFObject | undefined,
    }));
    let count = 0;

    while (pending.length > 0) {
      const { field, ...inherited } = pending.pop()!;

      if (visited.has(field)) {
        continue;
      }

      visited.add(field);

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
      const group = groups.get(key) ?? { count: 0, filled: 0 };
      const isFilled =
        value !== undefined &&
        value !== name("Off") &&
        !(
          (value instanceof PDFString || value instanceof PDFHexString) &&
          value.asBytes().length === 0
        );

      count += 1;
      groups.set(key, {
        count: group.count + 1,
        filled: group.filled + (isFilled ? 1 : 0),
      });
    }

    return this.toFinding(
      [...groups].map(([type, group]) => ({
        count: group.count,
        filledCount: group.filled,
        type,
      })),
      count,
    );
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

  private getSubtype(annotation: PDFDict): string {
    return this.readText(annotation.get(name("Subtype"))) || "Unknown";
  }

  private readAnnotations(): Finding<PdfAnnotationGroup> {
    const groups = new Map<
      string,
      { count: number; hiddenCount: number; pages: Set<number> }
    >();
    let count = 0;

    this.pages.forEach((page, index) => {
      for (const annotation of this.readPageAnnotations(page)) {
        const type = this.getSubtype(annotation);

        // Form fields are counted apart, and a window belongs to its comment.
        if (type === "Widget" || type === "Popup") {
          continue;
        }

        const group = groups.get(type) ?? {
          count: 0,
          hiddenCount: 0,
          pages: new Set(),
        };
        const flags = this.context.lookup(annotation.get(name("F")));
        // "Hidden" and "NoView" (ISO 32000-2, table 167).
        const isHidden =
          flags instanceof PDFNumber && (flags.asNumber() & 0b100010) !== 0;

        count += 1;
        group.count += 1;
        group.hiddenCount += isHidden ? 1 : 0;
        group.pages.add(index + 1);
        groups.set(type, group);
      }
    });

    return this.toFinding(
      [...groups].map(([type, group]) => ({
        count: group.count,
        hiddenCount: group.hiddenCount,
        pageNumbers: [...group.pages].slice(0, maxItems),
        type,
      })),
      count,
    );
  }

  // Signatures

  private readSignatures(): Finding<PdfSignature> {
    const signatures: PdfSignature[] = [];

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

  private readActions(): readonly PdfActionItem[] {
    const triggers = this.readTriggers();
    const actions: PdfActionItem[] = [];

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

      actions.push({
        ...use,
        detail:
          this.readText(script) ||
          this.readOptionalText(dict, "URI", "F") ||
          this.readOptionalText(
            toDict(this.context, dict.get(name("F"))),
            "UF",
            "F",
          ),
        trigger: triggers.get(dict) ?? "click",
        type,
      });
    }

    return actions;
  }

  /** The actions that do not wait for a click, and those that follow them. */
  private readTriggers(): ReadonlyMap<PDFDict, PdfActionItem["trigger"]> {
    const triggers = new Map<PDFDict, PdfActionItem["trigger"]>();
    const mark = (
      action: PDFObject | undefined,
      trigger: PdfActionItem["trigger"],
    ) => {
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

function decodeStream(stream: PDFStream): Uint8Array {
  return stream instanceof PDFRawStream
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
