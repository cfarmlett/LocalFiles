import type { PdfProperty } from "@localfiles/pdf/inspect";

/** Undefined if the metadata is not in a form that can be read. */
export type XmpProperties = readonly PdfProperty[] | undefined;

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const maxProperties = 200;

/**
 * The properties in XMP metadata, with their names as written, such as "dc:title". The
 * browser only parses the text. It loads nothing that the text refers to.
 */
export function readXmpProperties(text: string): XmpProperties {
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

    for (const { name, namespaceURI, value } of description.attributes) {
      if (namespaceURI !== rdf && !name.startsWith("xmlns")) {
        properties.push({ name, value });
      }
    }

    for (const element of description.children) {
      properties.push({
        name: element.tagName,
        value: readValue(element),
      });
    }
  }

  return properties
    .slice(0, maxProperties)
    .map(({ name, value }) => ({ name, value: value || undefined }));
}

/** The text of a property, or of the items of its list. */
function readValue(element: Element): string {
  const items = [...element.getElementsByTagNameNS(rdf, "li")];

  return (items.length > 0 ? items : [element])
    .map(({ textContent }) => textContent.replace(/\s+/g, " ").trim())
    .filter((value) => value !== "")
    .join(", ")
    .slice(0, 500);
}
