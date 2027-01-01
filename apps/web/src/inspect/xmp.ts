import type { PdfProperty } from "@localfiles/pdf/inspect";

/** Undefined if the metadata is not in a form that can be read. */
export type XmpProperties =
  | Readonly<{
      /** How many there are, which can be more than the items. */
      count: number;
      items: readonly PdfProperty[];
    }>
  | undefined;

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const maxProperties = 200;
const maxValueLength = 5_000;

/** What common properties mean, by their name as it is usually written. */
const labels: Readonly<Record<string, string>> = {
  "dc:creator": "Author",
  "dc:date": "Date",
  "dc:description": "Description",
  "dc:format": "Format",
  "dc:language": "Language",
  "dc:publisher": "Publisher",
  "dc:rights": "Copyright",
  "dc:subject": "Keywords",
  "dc:title": "Title",
  "exif:DateTimeOriginal": "Picture taken",
  "exif:GPSLatitude": "Place, latitude",
  "exif:GPSLongitude": "Place, longitude",
  "pdf:Keywords": "Keywords",
  "pdf:Producer": "PDF made by",
  "pdfaid:conformance": "PDF/A level",
  "pdfaid:part": "PDF/A version",
  "pdfuaid:part": "PDF/UA version",
  "photoshop:City": "City",
  "photoshop:Country": "Country",
  "photoshop:Credit": "Credit",
  "tiff:Make": "Camera maker",
  "tiff:Model": "Camera model",
  "xmp:CreateDate": "Created",
  "xmp:CreatorTool": "Created with",
  "xmp:MetadataDate": "Metadata changed",
  "xmp:ModifyDate": "Modified",
  "xmpMM:DerivedFrom": "Made from",
  "xmpMM:DocumentID": "Document ID",
  "xmpMM:History": "Editing history",
  "xmpMM:InstanceID": "Version ID",
  "xmpMM:OriginalDocumentID": "Original document ID",
  "xmpRights:UsageTerms": "Terms of use",
};

/**
 * The properties in XMP metadata, such as "Title (dc:title)". The browser only parses
 * the text. It loads nothing that the text refers to, and definitions of its own, which
 * XMP does not allow, are not read at all.
 */
export function readXmpProperties(text: string): XmpProperties {
  if (/<!(?:DOCTYPE|ENTITY)/i.test(text)) {
    return undefined;
  }

  const xml = new DOMParser().parseFromString(
    // Ends with a marker, which is not part of the XML if it is cut off.
    text.replace(/<\?xpacket[^>]*\?>/g, "").trim(),
    "application/xml",
  );

  if (xml.getElementsByTagName("parsererror").length > 0) {
    return undefined;
  }

  const properties: PdfProperty[] = [];

  for (const description of xml.getElementsByTagNameNS(rdf, "Description")) {
    // A description inside of a property belongs to that property.
    if (description.parentElement?.localName !== "RDF") {
      continue;
    }

    for (const attribute of getOwnAttributes(description)) {
      properties.push({ name: attribute.name, value: attribute.value });
    }

    for (const element of description.children) {
      properties.push({ name: element.tagName, value: readValue(element) });
    }
  }

  return {
    count: properties.length,
    items: properties.slice(0, maxProperties).map(({ name, value = "" }) => ({
      name: Object.hasOwn(labels, name) ? `${labels[name]} (${name})` : name,
      value:
        value.length > maxValueLength
          ? `${value.slice(0, maxValueLength)}…`
          : value || undefined,
    })),
  };
}

/** Without those that only say how the metadata is written. */
function getOwnAttributes(element: Element): readonly Attr[] {
  return [...element.attributes].filter(
    ({ name, namespaceURI }) =>
      namespaceURI !== rdf &&
      !name.startsWith("xmlns") &&
      !name.startsWith("xml:"),
  );
}

/** The text of a property, or of the items of its list. */
function readValue(element: Element): string {
  const items = [...element.getElementsByTagNameNS(rdf, "li")];

  return (items.length > 0 ? items : [element])
    .map(readItem)
    .filter((value) => value !== "")
    .join(items.length > 1 && items.some(hasParts) ? "; " : ", ");
}

const hasParts = (element: Element) =>
  element.childElementCount > 0 || getOwnAttributes(element).length > 0;

/** An item can have parts with names, such as the steps of an editing history. */
function readItem(element: Element): string {
  const clean = (text: string | null) =>
    (text ?? "").replace(/\s+/g, " ").trim();

  if (!hasParts(element)) {
    return (
      clean(element.textContent) ||
      (element.getAttributeNS(rdf, "resource") ?? "")
    );
  }

  const nested = [
    element,
    ...element.getElementsByTagNameNS(rdf, "Description"),
  ];

  return [
    ...nested.flatMap((part) =>
      getOwnAttributes(part).map(
        ({ localName, value }) => [localName, value] as const,
      ),
    ),
    ...nested.flatMap((part) =>
      [...part.children]
        .filter(({ namespaceURI }) => namespaceURI !== rdf)
        .map(({ localName, textContent }) => [localName, textContent] as const),
    ),
  ]
    .map(([name, value]) => `${name}: ${clean(value)}`)
    .join(", ");
}
