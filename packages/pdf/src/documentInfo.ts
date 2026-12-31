import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFInvalidObject,
  PDFName,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFContext,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";

export type PdfDocumentInfo = Readonly<{
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  createdAt?: Date;
  modifiedAt?: Date;
  /** The fields that the document has, but not with a value that can be read. */
  unreadableFields?: readonly PdfInfoField[];
}>;

export type PdfInfoField =
  | "title"
  | "author"
  | "subject"
  | "keywords"
  | "creator"
  | "producer"
  | "createdAt"
  | "modifiedAt";

const infoKeys = [
  "Title",
  "Author",
  "Subject",
  "Keywords",
  "Creator",
  "Producer",
  "CreationDate",
  "ModDate",
].map((key) => PDFName.of(key));

/** For example, "D:20260131235959+05'30'" (ISO 32000-2, 7.9.4). */
const datePattern =
  /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?[-+Z]?(\d\d)?'?(\d\d)?'?$/;

/** Reads each field on its own, because the document is usable without them. */
export function readDocumentInfo(document: PDFDocument): PdfDocumentInfo {
  const unreadableFields: PdfInfoField[] = [];
  const read = <Value>(
    field: PdfInfoField,
    readValue: () => Value | undefined,
  ): Value | undefined => {
    try {
      return readValue();
    } catch {
      // Values of another type, and dates of another form or that do not exist.
      unreadableFields.push(field);

      return undefined;
    }
  };

  return {
    title: read("title", () => document.getTitle()),
    author: read("author", () => document.getAuthor()),
    subject: read("subject", () => document.getSubject()),
    keywords: read("keywords", () => document.getKeywords()),
    creator: read("creator", () => document.getCreator()),
    producer: read("producer", () => document.getProducer()),
    createdAt: read("createdAt", () => readDate(document, "CreationDate")),
    modifiedAt: read("modifiedAt", () => readDate(document, "ModDate")),
    ...(unreadableFields.length > 0 ? { unreadableFields } : {}),
  };
}

/**
 * pdf-lib only checks the form of a date. What the browser makes of February 30 or
 * month 0 differs: another date in Chrome, and an invalid one in Safari.
 */
function readDate(
  { context }: PDFDocument,
  key: "CreationDate" | "ModDate",
): Date | undefined {
  const info = context.lookup(context.trailerInfo.Info);
  const value =
    info instanceof PDFDict ? info.lookup(PDFName.of(key)) : undefined;

  if (value === undefined) {
    return undefined;
  }

  if (!(value instanceof PDFString || value instanceof PDFHexString)) {
    throw new TypeError("The date is not text.");
  }

  const date = value.decodeDate();

  if (!isPossibleDate(value.decodeText())) {
    throw new RangeError("The date does not exist.");
  }

  return date;
}

/** Whether each part of a date exists. All but the year can be missing. */
function isPossibleDate(text: string): boolean {
  const [
    year,
    month = 1,
    day = 1,
    hour = 0,
    minute = 0,
    second = 0,
    offsetHour = 0,
    offsetMinute = 0,
  ] = (datePattern.exec(text) ?? [])
    .slice(1)
    .map((part: string | undefined) =>
      part === undefined ? undefined : Number(part),
    );

  if (year === undefined || month < 1 || month > 12) {
    return false;
  }

  // Leap years repeat every 400 years. JavaScript takes years below 100 as 19xx.
  const lastDay = new Date(Date.UTC(2000 + (year % 400), month, 0));

  return (
    day >= 1 &&
    day <= lastDay.getUTCDate() &&
    Math.max(hour, offsetHour) <= 23 &&
    Math.max(minute, second, offsetMinute) <= 59
  );
}

/**
 * Removes the common fields. A value can be an object of its own, which stays in the
 * file even if nothing refers to it, so it is deleted as well. It is kept if anything
 * else uses it, such as a bookmark with the title of the document.
 */
export function removeDocumentInfo({ context }: PDFDocument): void {
  const info = context.lookup(context.trailerInfo.Info);

  if (!(info instanceof PDFDict)) {
    return;
  }

  const values = infoKeys
    .map((key) => info.get(key))
    .filter((value) => value !== undefined);

  infoKeys.forEach((key) => info.delete(key));

  const removed = findReferences(context, values);

  if (removed.size === 0) {
    return;
  }

  const used = findReferences(context, [
    ...Object.values(context.trailerInfo),
    ...context
      .enumerateIndirectObjects()
      .filter(([ref]) => !removed.has(ref))
      .map(([, object]) => object),
  ]);

  for (const ref of removed) {
    if (!used.has(ref)) {
      context.delete(ref);
    }
  }
}

/** Everything that some objects refer to, directly or by way of other objects. */
function findReferences(
  context: PDFContext,
  objects: readonly PDFObject[],
): ReadonlySet<PDFRef> {
  const refs = new Set<PDFRef>();
  const pending = [...objects];

  while (pending.length > 0) {
    const object = pending.pop();

    if (object instanceof PDFRef) {
      const target = context.lookup(object);

      if (!refs.has(object) && target !== undefined) {
        pending.push(target);
      }

      refs.add(object);
    } else if (object instanceof PDFArray) {
      object.asArray().forEach((item) => pending.push(item));
    } else if (object instanceof PDFDict) {
      object.values().forEach((value) => pending.push(value));
    } else if (object instanceof PDFStream) {
      pending.push(object.dict);
    } else if (object instanceof PDFInvalidObject) {
      readInvalidReferences(object).forEach((ref) => pending.push(ref));
    }
  }

  return refs;
}

/** pdf-lib cannot parse such an object, but others might, and follow its references. */
function readInvalidReferences(object: PDFInvalidObject): PDFRef[] {
  const bytes = new Uint8Array(object.sizeInBytes());

  object.copyBytesInto(bytes, 0);

  return [
    ...new TextDecoder("latin1")
      .decode(bytes)
      .matchAll(/(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+R/g),
  ].map(([, number, generation]) =>
    PDFRef.of(Number(number), Number(generation)),
  );
}
