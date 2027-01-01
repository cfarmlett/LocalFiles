import {
  PDFArray,
  PDFDict,
  PDFName,
  type PDFContext,
  type PDFObject,
  type PDFPageLeaf,
} from "pdf-lib";

import { getAnnotationDicts } from "./annotations";
import { readNameTree, toDict } from "./documentFeatures";

/** What has an action, in words that do not depend on how a PDF is built. */
export type PdfActionPlace =
  | "link"
  | "field"
  /** Anything else that is laid over a page. */
  | "annotation"
  | "page"
  | "bookmark"
  | "document";

/** On opening, on an event such as leaving a field, or on a click. */
export type PdfActionTrigger = "open" | "event" | "click";

/** One place from which the document starts an action. Several can share the action. */
export type ActionUse = Readonly<{
  action: PDFDict;
  place: PdfActionPlace;
  trigger: PdfActionTrigger;
  /** Undefined if it belongs to no page. */
  pageNumber?: number;
  /** The dictionary of the link, the bookmark, and so on. */
  owner: PDFDict;
}>;

/** An action can name others to follow it. More than these are not attributed. */
const maxFollowingActions = 20;

const name = (text: string) => PDFName.of(text);

/** Notes a page once. Pages come in their order. Says whether it is new. */
function addPage(
  places: Map<PDFDict, number[]>,
  object: PDFDict,
  pageNumber: number,
): boolean {
  const pageNumbers = places.get(object) ?? [];

  if (pageNumbers.at(-1) === pageNumber) {
    return false;
  }

  pageNumbers.push(pageNumber);
  places.set(object, pageNumbers);

  return true;
}

/**
 * Where the document has actions: first those on pages, in their order. An action that
 * is missing here exists, but its place cannot be told.
 */
export function findActionUses(
  context: PDFContext,
  catalog: PDFDict,
  pages: readonly PDFPageLeaf[],
  usedDicts: Iterable<PDFDict>,
  fieldPages: ReadonlyMap<PDFDict, readonly number[]>,
): readonly ActionUse[] {
  const uses: ActionUse[] = [];
  const onPages = new Set<PDFDict>();
  const add = (
    starts: readonly (PDFObject | undefined)[],
    use: Omit<ActionUse, "action">,
  ) => {
    const found = new Set<PDFDict>();
    const pending = [...starts].reverse();

    while (pending.length > 0 && found.size <= maxFollowingActions) {
      const action = context.lookup(pending.pop());

      if (action instanceof PDFArray) {
        // One by one, because a call cannot take a very long list.
        action
          .asArray()
          .slice(0, maxFollowingActions)
          .reverse()
          .forEach((item) => pending.push(item));
      } else if (action instanceof PDFDict && !found.has(action)) {
        found.add(action);
        uses.push({ ...use, action });
        pending.push(action.get(name("Next")));
      }
    }
  };
  const addEvents = (
    owner: PDFDict,
    place: PdfActionPlace,
    pageNumber?: number,
  ) =>
    add(toDict(context, owner.get(name("AA")))?.values() ?? [], {
      owner,
      pageNumber,
      place,
      trigger: "event",
    });

  pages.forEach((page, index) => {
    const pageNumber = index + 1;

    addEvents(page, "page", pageNumber);

    for (const owner of getAnnotationDicts(context, page)) {
      const type = context.lookup(owner.get(name("Subtype")));
      const place =
        type === name("Link")
          ? "link"
          : type === name("Widget")
            ? "field"
            : "annotation";

      onPages.add(owner);
      // "PA" is an address that the link had before some software changed it.
      add([owner.get(name("A")), owner.get(name("PA"))], {
        owner,
        pageNumber,
        place,
        trigger: "click",
      });
      addEvents(owner, place, pageNumber);
    }
  });

  const names = toDict(context, catalog.get(name("Names")));

  for (const start of [
    catalog.get(name("OpenAction")),
    ...readNameTree(context, names?.get(name("JavaScript"))).map(
      ({ value }) => value,
    ),
  ]) {
    add([start], { owner: catalog, place: "document", trigger: "open" });
  }

  addEvents(catalog, "document");

  for (const owner of usedDicts) {
    if (owner.has(name("Title")) && owner.has(name("Parent"))) {
      add([owner.get(name("A"))], {
        owner,
        place: "bookmark",
        trigger: "click",
      });
    } else if (owner.has(name("T")) && !onPages.has(owner)) {
      // A field of which the page only has the places where it is shown.
      (fieldPages.get(owner) ?? [undefined]).forEach((pageNumber) =>
        addEvents(owner, "field", pageNumber),
      );
    }
  }

  const getPage = ({ pageNumber = Infinity }: ActionUse) => pageNumber;

  return uses.sort((a, b) =>
    getPage(a) === getPage(b) ? 0 : getPage(a) - getPage(b),
  );
}

/** The pages that show each form field, and each group of fields. */
export function findFieldPages(
  context: PDFContext,
  pages: readonly PDFPageLeaf[],
): ReadonlyMap<PDFDict, readonly number[]> {
  const places = new Map<PDFDict, number[]>();

  pages.forEach((page, index) => {
    for (const annotation of getAnnotationDicts(context, page)) {
      if (context.lookup(annotation.get(name("Subtype"))) !== name("Widget")) {
        continue;
      }

      let field: PDFDict | undefined = annotation;

      // What already has this page, has given it to all those above.
      while (field !== undefined && addPage(places, field, index + 1)) {
        field = toDict(context, field.get(name("Parent")));
      }
    }
  });

  return places;
}

/** The pages to which each file is attached, by a comment or by the page itself. */
export function findFilePages(
  context: PDFContext,
  pages: readonly PDFPageLeaf[],
): ReadonlyMap<PDFDict, readonly number[]> {
  const places = new Map<PDFDict, number[]>();
  const add = (entry: PDFObject | undefined, pageNumber: number) => {
    const value = context.lookup(entry);

    for (const item of value instanceof PDFArray ? value.asArray() : [value]) {
      const file = toDict(context, item);

      if (file !== undefined) {
        addPage(places, file, pageNumber);
      }
    }
  };

  pages.forEach((page, index) => {
    add(page.get(name("AF")), index + 1);

    for (const annotation of getAnnotationDicts(context, page)) {
      add(annotation.get(name("AF")), index + 1);

      if (
        context.lookup(annotation.get(name("Subtype"))) ===
        name("FileAttachment")
      ) {
        add(annotation.get(name("FS")), index + 1);
      }
    }
  });

  return places;
}
