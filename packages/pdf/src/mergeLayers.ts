import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFString,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";

import { IncompatibleLayersError } from "./errors";

/** The layer settings of one merged document, already copied with its pages. */
export type CopiedLayerSettings = Readonly<{
  /** The place of the document among those that are merged. */
  documentIndex: number;
  settings: PDFObject;
}>;

/** One document's own layers, and the settings it opens with. */
type SourceLayers = Readonly<{
  documentIndex: number;
  layers: readonly PDFObject[];
  configuration: PDFDict | undefined;
  /** Other configurations of the same layers, besides the default one. */
  alternatives: readonly PDFObject[];
}>;

const name = (text: string) => PDFName.of(text);

/** Lists that only name the document's own layers, so they can be put together. */
const listEntries = ["RBGroups", "Locked", "AS"].map(name);

/**
 * The layer settings of a merged document. Without them, viewers would show content
 * that the sources hide.
 *
 * If only one source has layers, its settings stay as they are. Otherwise, one
 * configuration has to give every layer the state it has in its own document. If that
 * is not possible for certain, merging fails.
 */
export function mergeLayerSettings(
  context: PDFContext,
  sources: readonly CopiedLayerSettings[],
): PDFObject | undefined {
  if (sources.length < 2) {
    return sources[0]?.settings;
  }

  const layered = sources.map(({ documentIndex, settings }): SourceLayers => {
    const dict = toDict(context, settings);

    return {
      alternatives: getItems(context, dict, name("Configs")),
      configuration: toDict(context, dict?.get(name("D"))),
      documentIndex,
      layers: getItems(context, dict, name("OCGs")),
    };
  });

  assertNoAlternatives(layered);
  assertSameIntent(context, layered);

  const layers = layered.flatMap((source) => source.layers);
  const configuration = PDFDict.withContext(context);
  const intent = layered[0].configuration?.get(name("Intent"));
  const setList = (key: PDFName, items: readonly PDFObject[]) => {
    if (items.length > 0) {
      configuration.set(key, createArray(context, items));
    }
  };

  if (intent !== undefined) {
    configuration.set(name("Intent"), intent);
  }

  setList(
    name("OFF"),
    layered.flatMap((source) => getHiddenLayers(context, source)),
  );
  setList(name("Order"), mergeOrder(context, layered));
  listEntries.forEach((key) =>
    setList(
      key,
      layered.flatMap((source) => getItems(context, source.configuration, key)),
    ),
  );

  const merged = PDFDict.withContext(context);

  merged.set(name("OCGs"), createArray(context, layers));
  merged.set(name("D"), configuration);

  return merged;
}

/**
 * An alternative is about the layers of one source only, so it cannot stay. Leaving it
 * out is not safe: some viewers, such as Chrome, can use it instead of the default, and
 * would then show content that they hide in the source.
 */
function assertNoAlternatives(layered: readonly SourceLayers[]): void {
  const source = layered.find(({ alternatives }) => alternatives.length > 0);
  const other = layered.find((item) => item !== source);

  if (source !== undefined && other !== undefined) {
    throw new IncompatibleLayersError("alternatives", [
      source.documentIndex,
      other.documentIndex,
    ]);
  }
}

/**
 * The intent says which layers a document takes into account at all. A merged
 * document has only one, so with another intent a layer could stop hiding content.
 */
function assertSameIntent(
  context: PDFContext,
  [first, ...others]: readonly SourceLayers[],
): void {
  const intent = getIntent(context, first);
  const different = others.find(
    (source) => getIntent(context, source) !== intent,
  );

  if (different !== undefined) {
    throw new IncompatibleLayersError("intent", [
      first.documentIndex,
      different.documentIndex,
    ]);
  }
}

function getIntent(
  context: PDFContext,
  { configuration }: SourceLayers,
): string {
  const value = context.lookup(configuration?.get(name("Intent")));
  const intents = (value instanceof PDFArray ? value.asArray() : [value])
    .map((item) => context.lookup(item))
    .filter((item) => item !== undefined)
    .map(String);

  return [...new Set(value === undefined ? ["/View"] : intents)]
    .sort()
    .join(" ");
}

/**
 * The layers that are off when the document is opened. The merged document starts
 * with all layers on, so those that are off by default have to be named as well.
 */
function getHiddenLayers(
  context: PDFContext,
  { configuration, layers }: SourceLayers,
): readonly PDFObject[] {
  const hidden = new Set(getItems(context, configuration, name("OFF")));

  if (context.lookup(configuration?.get(name("BaseState"))) === name("OFF")) {
    const shown = new Set(getItems(context, configuration, name("ON")));

    layers
      .filter((layer) => !shown.has(layer))
      .forEach((layer) => hidden.add(layer));
  }

  return [...hidden];
}

/** The lists of layers that viewers show, one after another. */
function mergeOrder(
  context: PDFContext,
  sources: readonly SourceLayers[],
): readonly PDFObject[] {
  return sources.reduce<readonly PDFObject[]>((order, { configuration }) => {
    const items = getItems(context, configuration, name("Order"));
    const first = context.lookup(items[0]);

    // A list without a title belongs to the layer before it. At the start there is
    // none, and it must not become part of another document's layer.
    return order.length > 0 &&
      first instanceof PDFArray &&
      !isTitle(context.lookup(first.asArray()[0]))
      ? [...order, ...first.asArray(), ...items.slice(1)]
      : [...order, ...items];
  }, []);
}

function isTitle(object: PDFObject | undefined): boolean {
  return object instanceof PDFString || object instanceof PDFHexString;
}

function createArray(
  context: PDFContext,
  items: readonly PDFObject[],
): PDFArray {
  const array = PDFArray.withContext(context);

  items.forEach((item) => array.push(item));

  return array;
}

function getItems(
  context: PDFContext,
  dict: PDFDict | undefined,
  key: PDFName,
): readonly PDFObject[] {
  const array = context.lookup(dict?.get(key));

  return array instanceof PDFArray ? array.asArray() : [];
}

function toDict(
  context: PDFContext,
  object: PDFObject | undefined,
): PDFDict | undefined {
  const dict = context.lookup(object);

  return dict instanceof PDFDict ? dict : undefined;
}
