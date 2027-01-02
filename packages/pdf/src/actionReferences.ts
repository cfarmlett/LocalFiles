import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNull,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";

import { toDict } from "./documentFeatures";

const name = (text: string) => PDFName.of(text);

/** Annotations that have an action as "A". For a video, it is how to play it. */
const actingAnnotations = new Set<PDFObject | undefined>(
  ["Link", "Screen", "Widget"].map(name),
);

/**
 * Whether everything that the document names as an action is there, and says what it does.
 * If not, it has more actions than a search for them finds, of whatever kind.
 *
 * This looks only where the format has actions. The same short keys mean something else in
 * other places: a tag has attributes as "A", and a resource can have any name.
 */
export function hasReadableActions(
  context: PDFContext,
  catalog: PDFDict,
  pages: readonly PDFDict[],
  usedDicts: Iterable<PDFDict>,
): boolean {
  const pagesAndCatalog = new Set([catalog, ...pages]);
  const visited = new Set<PDFDict>();

  /** An action, or several, each with those that follow it. */
  const isReadable = (start: PDFObject | undefined): boolean => {
    const pending = [start];

    while (pending.length > 0) {
      const entry = pending.pop();
      const action = context.lookup(entry);

      // An empty value is the same as none.
      if (entry === undefined || action === PDFNull) {
        continue;
      }

      if (action instanceof PDFArray) {
        action.asArray().forEach((item) => pending.push(item));
      } else if (!(action instanceof PDFDict)) {
        return false;
      } else if (!visited.has(action)) {
        visited.add(action);

        if (
          !(context.lookup(action.get(name("S"))) instanceof PDFName) &&
          !action.has(name("JS"))
        ) {
          return false;
        }

        pending.push(action.get(name("Next")));
      }
    }

    return true;
  };
  const isEmpty = (entry: PDFObject | undefined) =>
    entry === undefined || context.lookup(entry) === PDFNull;
  const hasReadableEvents = (dict: PDFDict) => {
    const entry = dict.get(name("AA"));

    return (
      isEmpty(entry) ||
      (toDict(context, entry)?.values().every(isReadable) ?? false)
    );
  };
  const openAction = catalog.get(name("OpenAction"));
  const names = catalog.get(name("Names"));

  if (
    // It can also be a place in the document, which is a list.
    !(
      context.lookup(openAction) instanceof PDFArray || isReadable(openAction)
    ) ||
    !(
      isEmpty(names) ||
      (toDict(context, names) !== undefined &&
        hasReadableNames(
          context,
          toDict(context, names)?.get(name("JavaScript")),
          isReadable,
        ))
    )
  ) {
    return false;
  }

  for (const dict of usedDicts) {
    const isActing = actingAnnotations.has(
      context.lookup(dict.get(name("Subtype"))),
    );
    // What only looks like one counts too. It can belong to a damaged part of the outline.
    const isBookmark = dict.has(name("Title")) && dict.has(name("Parent"));
    const isField =
      dict.has(name("FT")) ||
      (dict.has(name("T")) &&
        (dict.has(name("Kids")) || dict.has(name("Parent"))));

    if (
      ((isActing || isBookmark) && !isReadable(dict.get(name("A")))) ||
      ((isActing ||
        isField ||
        dict.has(name("Rect")) ||
        pagesAndCatalog.has(dict)) &&
        !hasReadableEvents(dict))
    ) {
      return false;
    }
  }

  return true;
}

/** Whether a name tree leads to all of its values, and each of them can be read. */
function hasReadableNames(
  context: PDFContext,
  root: PDFObject | undefined,
  isReadable: (value: PDFObject | undefined) => boolean,
): boolean {
  const visited = new Set<PDFDict>();
  const pending = root === undefined ? [] : [root];

  while (pending.length > 0) {
    const object = context.lookup(pending.pop());

    if (object === PDFNull) {
      continue;
    }

    if (!(object instanceof PDFDict)) {
      return false;
    }

    if (visited.has(object)) {
      continue;
    }

    visited.add(object);

    for (const key of ["Kids", "Names"]) {
      const entry = object.get(name(key));
      const list = context.lookup(entry);

      if (entry === undefined || list === PDFNull) {
        continue;
      }

      if (!(list instanceof PDFArray)) {
        return false;
      }

      if (key === "Kids") {
        list.asArray().forEach((kid) => pending.push(kid));
      } else if (
        // Each name is followed by its value.
        !list
          .asArray()
          .every((item, index) => index % 2 === 0 || isReadable(item))
      ) {
        return false;
      }
    }
  }

  return true;
}
