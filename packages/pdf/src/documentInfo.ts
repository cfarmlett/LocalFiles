import {
  PDFArray,
  PDFDict,
  PDFInvalidObject,
  PDFName,
  PDFRef,
  PDFStream,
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

/** Reads each field on its own, because the document is usable without them. */
export function readDocumentInfo(document: PDFDocument): PdfDocumentInfo {
  const unreadableFields: PdfInfoField[] = [];
  const read = <Value>(
    field: PdfInfoField,
    readValue: () => Value | undefined,
  ): Value | undefined => {
    try {
      const value = readValue();

      // A date such as month 0 has the right form, but means nothing.
      if (!(value instanceof Date && Number.isNaN(value.getTime()))) {
        return value;
      }
    } catch {
      // pdf-lib refuses values of another type and dates of another form.
    }

    unreadableFields.push(field);

    return undefined;
  };

  return {
    title: read("title", () => document.getTitle()),
    author: read("author", () => document.getAuthor()),
    subject: read("subject", () => document.getSubject()),
    keywords: read("keywords", () => document.getKeywords()),
    creator: read("creator", () => document.getCreator()),
    producer: read("producer", () => document.getProducer()),
    createdAt: read("createdAt", () => document.getCreationDate()),
    modifiedAt: read("modifiedAt", () => document.getModificationDate()),
    ...(unreadableFields.length > 0 ? { unreadableFields } : {}),
  };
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
