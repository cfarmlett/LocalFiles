import {
  PDFArray,
  PDFDict,
  PDFInvalidObject,
  PDFName,
  PDFStream,
  type PDFContext,
  type PDFObject,
  type PDFPageLeaf,
} from "pdf-lib";

import { getAnnotationDicts } from "./annotations";
import { toDict } from "./documentFeatures";

/** The object, in words that do not depend on how a PDF is built. */
export type PdfObjectType =
  | "page"
  | "picture"
  | "drawing"
  | "content"
  | "font"
  | "color-profile"
  | "file"
  | "unknown";

/** An object with XMP metadata of its own. */
export type XmpOwner = Readonly<{
  /** The metadata, or undefined if the object names some that is not there. */
  stream: PDFStream | undefined;
  objectType: PdfObjectType;
  /** Where the object is used. Empty if that cannot be told. */
  pageNumbers: readonly number[];
  isUnused: boolean;
}>;

const name = (text: string) => PDFName.of(text);
const fontFiles = new Set(
  ["CIDFontType0C", "OpenType", "Type1C"].map((type) => name(type)),
);

/** Finds every object with XMP metadata, other than the document itself. */
export function findXmpOwners(
  context: PDFContext,
  catalog: PDFDict,
  pages: readonly PDFPageLeaf[],
  dicts: ReadonlyMap<PDFDict, Readonly<{ isUnused: boolean }>>,
): readonly XmpOwner[] {
  const attached = new Set([context.lookup(catalog.get(name("Metadata")))]);
  const owners = new Map<PDFDict, PDFStream | undefined>();

  for (const dict of dicts.keys()) {
    const entry = dict.get(name("Metadata"));

    if (entry === undefined || dict === catalog) {
      continue;
    }

    const metadata = context.lookup(entry);

    // Anything else under this name is not XMP.
    if (
      metadata === undefined ||
      metadata instanceof PDFStream ||
      metadata instanceof PDFInvalidObject
    ) {
      attached.add(metadata);
      owners.set(dict, metadata instanceof PDFStream ? metadata : undefined);
    }
  }

  const places = findPages(context, pages, new Set(owners.keys()));
  const pageSet = new Set<PDFDict>(pages);
  const contentParts = findContentParts(context, dicts.keys());
  const lone = context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter(
      (object): object is PDFStream =>
        object instanceof PDFStream &&
        !attached.has(object) &&
        context.lookup(object.dict.get(name("Type"))) === name("Metadata") &&
        context.lookup(object.dict.get(name("Subtype"))) === name("XML"),
    );

  const firstPage = ({ pageNumbers: [first = Infinity] }: XmpOwner) => first;
  const found: XmpOwner[] = [
    ...[...owners].map(([dict, stream]) => ({
      isUnused: dicts.get(dict)?.isUnused ?? true,
      objectType: pageSet.has(dict)
        ? ("page" as const)
        : contentParts.has(dict)
          ? ("content" as const)
          : getObjectType(context, dict),
      pageNumbers: places.get(dict) ?? [],
      stream,
    })),
    ...lone.map((stream) => ({
      isUnused: true,
      objectType: "unknown" as const,
      pageNumbers: [],
      stream,
    })),
  ];

  // By page, and last those without one.
  return found.sort((a, b) =>
    firstPage(a) === firstPage(b) ? 0 : firstPage(a) - firstPage(b),
  );
}

function getObjectType(context: PDFContext, dict: PDFDict): PdfObjectType {
  const type = context.lookup(dict.get(name("Type")));
  const subtype = context.lookup(dict.get(name("Subtype")));

  if (subtype === name("Image")) {
    return "picture";
  }

  if (subtype === name("Form")) {
    return "drawing";
  }

  if (type === name("EmbeddedFile") || type === name("Filespec")) {
    return "file";
  }

  if (
    type === name("Font") ||
    type === name("FontDescriptor") ||
    fontFiles.has(subtype as PDFName) ||
    dict.has(name("Length1"))
  ) {
    return "font";
  }

  // Only a color profile states its number of colors like this.
  if (dict.has(name("N")) && type === undefined) {
    return "color-profile";
  }

  return "unknown";
}

/** The pages that show each of these objects, also within their drawings. */
function findPages(
  context: PDFContext,
  pages: readonly PDFPageLeaf[],
  owners: ReadonlySet<PDFDict>,
): ReadonlyMap<PDFDict, readonly number[]> {
  const places = new Map<PDFDict, number[]>();
  /** Many pages can share their resources, which are then searched once. */
  const searched = new Map<PDFObject, readonly PDFDict[]>();

  if (owners.size === 0) {
    return places;
  }

  const search = (start: PDFObject | undefined): readonly PDFDict[] => {
    const root = context.lookup(start);
    const known = root === undefined ? [] : searched.get(root);

    if (root === undefined || known !== undefined) {
      return known ?? [];
    }

    const found: PDFDict[] = [];
    const visited = new Set<PDFObject>();
    const pending: (PDFObject | undefined)[] = [root];

    while (pending.length > 0) {
      const object = context.lookup(pending.pop());

      if (object === undefined || visited.has(object)) {
        continue;
      }

      visited.add(object);

      if (object instanceof PDFArray) {
        object.asArray().forEach((item) => pending.push(item));
        continue;
      }

      const dict = object instanceof PDFStream ? object.dict : object;

      // Nothing that a page shows leads on through another page.
      if (
        !(dict instanceof PDFDict) ||
        dict.has(name("Kids")) ||
        context.lookup(dict.get(name("Type"))) === name("Page")
      ) {
        continue;
      }

      if (owners.has(dict)) {
        found.push(dict);
      }

      dict.values().forEach((value) => pending.push(value));
    }

    searched.set(root, found);

    return found;
  };

  pages.forEach((page, index) => {
    const found = new Set<PDFDict>([
      ...(owners.has(page) ? [page] : []),
      ...search(page.getInheritableAttribute(name("Resources"))),
      ...getAnnotationDicts(context, page).flatMap((annotation) =>
        search(annotation.get(name("AP"))),
      ),
    ]);

    for (const owner of found) {
      const pageNumbers = places.get(owner) ?? [];

      pageNumbers.push(index + 1);
      places.set(owner, pageNumbers);
    }
  });

  return places;
}

/** What page contents give a name to, such as a placed drawing. */
function findContentParts(
  context: PDFContext,
  dicts: Iterable<PDFDict>,
): ReadonlySet<PDFDict> {
  return new Set(
    [...dicts].flatMap((dict) =>
      (toDict(context, dict.get(name("Properties")))?.values() ?? [])
        .map((value) => toDict(context, value))
        .filter((part) => part !== undefined),
    ),
  );
}
