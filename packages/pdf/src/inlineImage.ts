import {
  PDFContext,
  PDFHexString,
  PDFRawStream,
  PDFString,
  arrayAsString,
  decodePDFRawStream,
  typedArrayFor,
} from "pdf-lib";

/** What the entries of an inline image say about its data. */
export type InlineImage = Readonly<{
  /** How many bytes the data has when it is decoded. */
  size: number;
  /** In the order in which they are undone, or `undefined` if not supported here. */
  filters: readonly Filter[] | undefined;
}>;

type Filter = "ASCII85Decode" | "ASCIIHexDecode" | "FlateDecode";

const fullKeys: Readonly<Record<string, string>> = {
  BPC: "BitsPerComponent",
  CS: "ColorSpace",
  D: "Decode",
  DP: "DecodeParms",
  F: "Filter",
  H: "Height",
  I: "Interpolate",
  IM: "ImageMask",
  W: "Width",
};
const filterNames: Readonly<Record<string, Filter>> = {
  A85: "ASCII85Decode",
  AHx: "ASCIIHexDecode",
  ASCII85Decode: "ASCII85Decode",
  ASCIIHexDecode: "ASCIIHexDecode",
  Fl: "FlateDecode",
  FlateDecode: "FlateDecode",
};
const componentCounts: Readonly<Record<string, number>> = {
  "/CMYK": 4,
  "/DeviceCMYK": 4,
  "/DeviceGray": 1,
  "/DeviceRGB": 3,
  "/G": 1,
  "/RGB": 3,
};
/** The base colors, the last index, and the text with the color of each index. */
const indexedColors =
  /^\[[\0\t\n\f\r ]*\/(?:I|Indexed)[\0\t\n\f\r ]*(\/\w+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]*([(<])([^]*)[)>][\0\t\n\f\r ]*\]$/;
const filterList = /^(\/\w+|\[[\0\t\n\f\r ]*(\/\w+[\0\t\n\f\r ]*)*\])$/;
/** Far more than an inline image can have, but not too much for any viewer. */
const maxSize = 100_000_000;

/** Data that consists of characters has its own end. No viewer goes past it. */
const markedData: Partial<Readonly<Record<Filter, RegExp>>> = {
  ASCII85Decode: /[!-uz\t\n\r ]*~>/y,
  ASCIIHexDecode: /[\da-f\t\n\r ]*>/iy,
};
const apparentEnd = /EI(?=[\0\t\n\f\r ()<>[\]{}/%]|$)/g;
const end = /[\0\t\n\f\r ]*EI(?=[\n\r ]|$)/y;

const context = PDFContext.create();

/**
 * Reads the entries of an inline image, each as it is written. The result is
 * `undefined` if they do not say how large the image is. Some viewers then take its
 * data for commands.
 */
export function readInlineImage(
  entries: readonly string[],
): InlineImage | undefined {
  const values = new Map<string, string>();

  for (let index = 0; index < entries.length; index += 2) {
    const key = entries[index].slice(1);
    const fullKey = fullKeys[key] ?? key;

    if (
      !/^\/\w+$/.test(entries[index]) ||
      index + 1 === entries.length ||
      values.has(fullKey)
    ) {
      return undefined;
    }

    values.set(fullKey, entries[index + 1]);
  }

  const bitsPerPixel = readBitsPerPixel(values);
  const [width, height] = ["Width", "Height"].map((key) =>
    /^\d+$/.test(values.get(key) ?? "") ? Number(values.get(key)) : 0,
  );
  const size = Math.ceil((width * (bitsPerPixel ?? 0)) / 8) * height;

  return size > 0 && size <= maxSize
    ? { filters: readFilters(values), size }
    : undefined;
}

function readBitsPerPixel(
  values: ReadonlyMap<string, string>,
): number | undefined {
  const bits = values.get("BitsPerComponent");
  const colors = values.get("ColorSpace");

  // A mask has one bit per pixel and no colors.
  if (values.get("ImageMask") === "true") {
    return colors === undefined && (bits ?? "1") === "1" ? 1 : undefined;
  }

  if (colors === undefined || !/^[1248]$/.test(bits ?? "")) {
    return undefined;
  }

  const count = componentCounts[colors] ?? (hasColorTable(colors) ? 1 : 0);

  return count * Number(bits);
}

/** Some viewers do not read the image at all if colors are missing in its table. */
function hasColorTable(colors: string): boolean {
  const [, base = "", lastIndex = "", opening, text = ""] =
    indexedColors.exec(colors) ?? [];
  const table = opening === "(" ? PDFString.of(text) : PDFHexString.of(text);
  const size = (Number(lastIndex) + 1) * componentCounts[base];

  return Number(lastIndex) < 256 && table.asBytes().length >= size;
}

/** Supports what can be checked: text encodings, compression, or both in this order. */
function readFilters(
  values: ReadonlyMap<string, string>,
): readonly Filter[] | undefined {
  const value = values.get("Filter") ?? "[]";

  if (values.has("DecodeParms") || !filterList.test(value)) {
    return undefined;
  }

  const filters = [...value.matchAll(/\w+/g)].map(
    ([name]): Filter | undefined => filterNames[name],
  );
  const inner = filters[0] === "FlateDecode" ? filters : filters.slice(1);

  return filters.every((filter) => filter !== undefined) &&
    inner.length <= 1 &&
    inner.every((filter) => filter === "FlateDecode")
    ? filters
    : undefined;
}

/**
 * Finds the position after the `EI` of an inline image whose data starts at `start`,
 * after `ID`. Its data can be any bytes, also ones that look like its end and further
 * commands. Viewers find the end by the size of the image, by its encoding, or by what
 * looks like an end. The result is `undefined` unless all of these agree.
 */
export function findInlineImageEnd(
  content: string,
  start: number,
  { filters, size }: InlineImage,
): number | undefined {
  if (filters === undefined || !/[\0\t\n\f\r ]/.test(content.charAt(start))) {
    return undefined;
  }

  // One space belongs to "ID".
  const dataStart = start + 1;
  const [filter] = filters;
  const marked = filter === undefined ? undefined : markedData[filter];

  // Viewers differ in whether that includes both of these. In text, it is no matter.
  if (marked === undefined && content.startsWith("\r\n", start)) {
    return undefined;
  }

  apparentEnd.lastIndex = dataStart;

  const apparentEndIndex = apparentEnd.exec(content)?.index ?? -1;
  const dataEnd =
    filter === undefined
      ? dataStart + size
      : marked === undefined
        ? apparentEndIndex
        : findMarkedEnd(content, dataStart, marked);

  if (dataEnd === -1) {
    return undefined;
  }

  end.lastIndex = dataEnd;

  const imageEnd = dataEnd + (end.exec(content)?.[0].length ?? 0);

  if (
    imageEnd === dataEnd ||
    // PDF.js does not find "EI" directly after an "E".
    content.charAt(imageEnd - 3) === "E" ||
    (marked === undefined && imageEnd !== apparentEndIndex + 2)
  ) {
    return undefined;
  }

  return getDecodedSize(content.slice(dataStart, dataEnd), filters) === size
    ? imageEnd
    : undefined;
}

function findMarkedEnd(content: string, start: number, data: RegExp): number {
  data.lastIndex = start;

  return data.test(content) ? data.lastIndex : -1;
}

/** `undefined` if the data is damaged, or if viewers could stop before its end. */
function getDecodedSize(
  data: string,
  filters: readonly Filter[],
): number | undefined {
  // Once an image is complete, some viewers look for "EI" in what is left. That can
  // be the checksum of compressed data, which takes less than this as text.
  if (filters.length > 1 && data.slice(-16).includes("EI")) {
    return undefined;
  }

  let decoded: string | undefined = data;

  for (const filter of filters) {
    decoded = decode(decoded, filter);

    if (decoded === undefined) {
      return undefined;
    }
  }

  return decoded.length;
}

function decode(data: string, filter: Filter): string | undefined {
  const stream = PDFRawStream.of(
    context.obj({ Filter: filter }),
    typedArrayFor(data),
  );

  try {
    const bytes = decodePDFRawStream(stream).decode();

    return filter !== "FlateDecode" || endsWithChecksum(data, bytes)
      ? arrayAsString(bytes)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Compressed data ends with the Adler-32 checksum of what it contains (RFC 1950).
 * Without that, viewers go on reading in what follows. pdf-lib does not check it.
 */
function endsWithChecksum(data: string, decoded: Uint8Array): boolean {
  let low = 1;
  let high = 0;

  for (const byte of decoded) {
    low = (low + byte) % 65_521;
    high = (high + low) % 65_521;
  }

  const checksum = String.fromCharCode(
    high >> 8,
    high & 255,
    low >> 8,
    low & 255,
  );
  const index = data.lastIndexOf(checksum);

  return index !== -1 && /^[\0\t\n\f\r ]*$/.test(data.slice(index + 4));
}
