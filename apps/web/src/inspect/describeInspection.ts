import type {
  Finding,
  PdfActionItem,
  PdfAnnotation,
  PdfChangeLimit,
  PdfFieldType,
  PdfInspection,
  PdfObjectType,
  PdfPageFacts,
  PdfXmp,
} from "@localfiles/pdf/inspect";

import { formatCount, formatSize } from "../fileWorkspace";
import type { XmpProperties } from "./xmp";

/**
 * - `found`: it is there.
 * - `none`: the whole document was searched, and it is not there.
 * - `unknown`: it was not found, or not fully read, but it can be there.
 * - `fact`: a plain statement, such as the number of pages.
 */
export type FactStatus = "found" | "none" | "unknown" | "fact";

export type Detail = Readonly<{ label: string; value?: string }>;

/** One of many things in the document, which can be looked up on its page. */
export type Entry = Readonly<{
  label: string;
  /** Where it is. */
  pageNumber?: number;
  /** Where it leads, if it is a link to another page. */
  targetPage?: number;
  /** Words from the document, however long. */
  text?: string;
  note?: string;
  /** More about it, which is only worked out when the user asks for it. */
  getDetails?: () => readonly Detail[];
}>;

export type EntryGroup = Readonly<{
  title?: string;
  entries: readonly Entry[];
}>;

export type Fact = Readonly<{
  title: string;
  status: FactStatus;
  summary: string;
  details?: readonly Detail[];
  entryGroups?: readonly EntryGroup[];
  /** What the user has to know to judge it. */
  note?: string;
}>;

export type FactGroup = Readonly<{ title: string; facts: readonly Fact[] }>;

export type ReadXmp = (text: string) => XmpProperties;

/** Puts what was found into words. It never turns "not found" into "not there". */
export function describeInspection(
  inspection: PdfInspection,
  readXmp: ReadXmp,
): readonly FactGroup[] {
  return [
    {
      facts: [
        describeFiles(inspection),
        describeScripts(inspection),
        describeActions(inspection),
        describeWebAddresses(inspection),
        describeLayers(inspection),
        describeFields(inspection),
        describeAnnotations(inspection),
        describeSignatures(inspection),
        ...describeEarlierVersions(inspection),
      ],
      title: "Beyond the visible pages",
    },
    {
      facts: [
        describeProperties(inspection),
        describeDocumentXmp(inspection, readXmp),
        describeObjectXmp(inspection, readXmp),
      ],
      title: "Properties",
    },
    {
      facts: [
        describePages(inspection.pages),
        {
          status: "fact",
          summary: inspection.version ?? "Not stated",
          title: "PDF version",
        },
        {
          status: "fact",
          summary: inspection.language ?? "Not stated",
          title: "Language",
        },
        {
          status: "fact",
          summary: inspection.isTagged
            ? "Yes. Whether they are good is not checked."
            : "No",
          title: "Tags for assistive technology",
        },
        {
          status: "fact",
          summary: "No. LocalFiles cannot open encrypted PDFs.",
          title: "Encrypted",
        },
      ],
      title: "Document",
    },
  ];
}

function describeFinding<Item>(
  title: string,
  { count, isComplete, items }: Finding<Item>,
  {
    describe,
    found,
    note,
  }: Readonly<{
    describe: (item: Item) => Detail;
    /** Such as "3 files". */
    found: string;
    note?: string;
  }>,
): Fact {
  if (count === 0) {
    return isComplete
      ? { status: "none", summary: "None found", title }
      : {
          status: "unknown",
          summary:
            "None found, but some of this PDF could not be read. It may contain some.",
          title,
        };
  }

  const details = items.map(describe);

  return {
    details:
      items.length > 0 && items.length < count && !isGrouped(items)
        ? [...details, { label: `And ${count - items.length} more` }]
        : details,
    note,
    status: "found",
    summary: isComplete ? found : `At least ${found}`,
    title,
  };
}

/** Items that stand for several have a count of their own. */
function isGrouped(items: readonly unknown[]): boolean {
  return (items as readonly object[]).every((item) => "count" in item);
}

const unused = (item: Readonly<{ isUnused: boolean }>) =>
  item.isUnused ? "left over, no longer used" : undefined;

const join = (...parts: readonly (string | undefined)[]) =>
  parts.filter(Boolean).join(". ") || undefined;

function describeFiles({ files }: PdfInspection): Fact {
  return describeFinding("Attached files", files, {
    describe: (file) => ({
      label: file.name,
      value: join(
        file.size === undefined ? undefined : formatSize(file.size),
        file.description,
        unused(file),
      ),
    }),
    found: formatCount(files.count, "file"),
    note: "Attached files are not opened or checked.",
  });
}

const triggers: Readonly<Record<PdfActionItem["trigger"], string>> = {
  click: "when something is clicked",
  event: "on its own, such as when a page is shown or a field is left",
  open: "when the PDF is opened",
};

function describeScripts({ hasXfaForm, scripts }: PdfInspection): Fact {
  const fact = describeFinding("Scripts", scripts, {
    describe: (script) => ({
      label: `Runs ${triggers[script.trigger]}`,
      value: join(
        script.isDetailUnreadable ? "It could not be read" : script.detail,
        unused(script),
      ),
    }),
    found: formatCount(scripts.count, "script"),
    note: "LocalFiles does not run them. Other PDF viewers may.",
  });

  return fact.status === "unknown" && hasXfaForm
    ? {
        ...fact,
        summary:
          "None found, but the PDF has an XFA form, which is not examined and may contain some.",
      }
    : fact;
}

const actionLabels: Readonly<Record<string, string>> = {
  GoToE: "Opens an attached PDF",
  GoToR: "Opens another file",
  Hide: "Hides or shows something",
  ImportData: "Imports data from a file",
  Launch: "Opens a file or starts a program",
  Movie: "Plays a video",
  Rendition: "Plays media",
  ResetForm: "Empties a form",
  RichMediaExecute: "Controls embedded media",
  SetOCGState: "Shows or hides layers",
  Sound: "Plays a sound",
  SubmitForm: "Sends form data",
};

function describeActions({ actions }: PdfInspection): Fact {
  return describeFinding("Other actions", actions, {
    describe: (action) => ({
      label: `${actionLabels[action.type] ?? action.type}, ${triggers[action.trigger]}`,
      value: join(
        action.isDetailUnreadable
          ? "Its details could not be read"
          : action.detail,
        unused(action),
      ),
    }),
    found: formatCount(actions.count, "action"),
    note: "LocalFiles does not carry them out. Other PDF viewers may.",
  });
}

function describeWebAddresses({ webAddresses }: PdfInspection): Fact {
  return describeFinding("Links to web addresses", webAddresses, {
    describe: (link) => ({
      label: link.detail ?? "Address cannot be read",
      value: join(
        link.trigger === "click"
          ? undefined
          : `Opened ${triggers[link.trigger]}`,
        unused(link),
      ),
    }),
    found: formatCount(webAddresses.count, "link"),
  });
}

function describeLayers({ layers }: PdfInspection): Fact {
  const hidden = layers.items.filter(({ isShown }) => !isShown).length;

  return describeFinding("Layers", layers, {
    describe: ({ isShown, name }) => ({
      label: name,
      value: isShown ? "Shown" : "Hidden at first",
    }),
    found: `${formatCount(layers.count, "layer")}${
      hidden > 0 ? `, ${hidden} hidden at first` : ""
    }`,
    note: "A hidden layer can have content that you do not see on the page.",
  });
}

const fieldLabels: Readonly<Record<PdfFieldType, [string, string?]>> = {
  button: ["button or checkbox", "buttons and checkboxes"],
  choice: ["list"],
  signature: ["signature field"],
  text: ["text field"],
  unknown: ["other field"],
};

function describeFields({ fields, hasXfaForm }: PdfInspection): Fact {
  const fact = describeFinding("Form fields", fields, {
    describe: ({ count, filledCount, type }) => ({
      label: formatCount(count, ...fieldLabels[type]),
      value:
        type === "signature"
          ? `${filledCount} signed`
          : `${filledCount} filled in`,
    }),
    found: formatCount(fields.count, "field"),
  });

  return hasXfaForm
    ? {
        ...fact,
        note: "The PDF also has an XFA form, which is not examined. Some viewers show it in place of the pages.",
        status: "found",
        summary:
          fields.count > 0
            ? `${fact.summary}, and an XFA form`
            : fields.isComplete
              ? "An XFA form"
              : "An XFA form. There may also be fields that could not be read.",
      }
    : fact;
}

/** What a person adds while reading, be it with words of their own or not. */
const markupLabels: Readonly<Record<string, string>> = {
  Caret: "Insertion mark",
  Circle: "Circle",
  Highlight: "Highlight",
  Ink: "Drawing",
  Line: "Line",
  PolyLine: "Line with corners",
  Polygon: "Polygon",
  Redact: "Mark for redaction, not carried out",
  Square: "Rectangle",
  Squiggly: "Wavy underline",
  Stamp: "Stamp",
  StrikeOut: "Strikethrough",
  Underline: "Underline",
};
const otherLabels: Readonly<Record<string, string>> = {
  "3D": "3D object",
  FileAttachment: "Attached file",
  Movie: "Video",
  PrinterMark: "Mark for printing",
  RichMedia: "Embedded media",
  Screen: "Area for media",
  Sound: "Sound",
  Watermark: "Watermark",
};

type AnnotationKind =
  | "comment"
  | "markup"
  | "web-link"
  | "page-link"
  | "other-link"
  | "other";

/** In the order in which they are shown: what people wrote comes first. */
const annotationKinds: readonly Readonly<{
  kind: AnnotationKind;
  title: string;
  /** For the summary, such as "2 notes and comments". */
  names: readonly [string, string];
}>[] = [
  {
    kind: "comment",
    names: ["note or comment", "notes and comments"],
    title: "Notes and comments",
  },
  {
    kind: "markup",
    names: ["highlight or other mark", "highlights and other marks"],
    title: "Highlights and other marks",
  },
  {
    kind: "web-link",
    names: ["link to a web address", "links to web addresses"],
    title: "Links to web addresses",
  },
  {
    kind: "page-link",
    names: ["link within this PDF", "links within this PDF"],
    title: "Links within this PDF",
  },
  {
    kind: "other-link",
    names: ["other link", "other links"],
    title: "Other links",
  },
  { kind: "other", names: ["other item", "other items"], title: "Other items" },
];

function getAnnotationKind({ target, type }: PdfAnnotation): AnnotationKind {
  if (type === "Link") {
    return target?.kind === "web"
      ? "web-link"
      : target?.kind === "page"
        ? "page-link"
        : "other-link";
  }

  return type === "Text" || type === "FreeText"
    ? "comment"
    : Object.hasOwn(markupLabels, type)
      ? "markup"
      : "other";
}

function describeAnnotation(annotation: PdfAnnotation): Entry {
  const { author, isHidden, isTextUnreadable, name, pageNumber, text, type } =
    annotation;
  const hidden = isHidden ? "Hidden on the page" : undefined;
  const unreadable = isTextUnreadable
    ? "Its text could not be read"
    : undefined;

  if (type === "Link") {
    return {
      ...describeLink(annotation),
      // Written for people who cannot see the page.
      note: join(text && `Described as “${text}”`, unreadable, hidden),
      pageNumber,
    };
  }

  const isComment = getAnnotationKind(annotation) === "comment";

  return {
    label: annotation.isReply
      ? "Reply"
      : type === "Text"
        ? "Note"
        : type === "FreeText"
          ? "Text box"
          : Object.hasOwn(markupLabels, type)
            ? markupLabels[type]
            : Object.hasOwn(otherLabels, type)
              ? otherLabels[type]
              : `Item of the type “${type}”`,
    note: join(
      name && (type === "Stamp" ? `Stamp “${name}”` : `File “${name}”`),
      unreadable ?? (text === undefined && isComment ? "No text" : undefined),
      author && `Author stated as ${author}`,
      hidden,
    ),
    pageNumber,
    text,
  };
}

function describeLink({
  target,
}: PdfAnnotation): Pick<Entry, "label" | "targetPage" | "text"> {
  switch (target?.kind) {
    case "page":
      return { label: "Link to", targetPage: target.pageNumber };
    case "web":
      return {
        label:
          target.address === undefined
            ? "Link to a web address that cannot be read"
            : "Web link",
        text: target.address,
      };
    case "file":
      return { label: "Link to another file", text: target.name };
    case "action":
      return {
        label:
          target.type === "JavaScript"
            ? "Link that runs a script"
            : `Link with an action: ${(actionLabels[target.type] ?? target.type).toLowerCase()}`,
      };
    default:
      return { label: "Link whose destination could not be determined" };
  }
}

function describeAnnotations({ annotations }: PdfInspection): Fact {
  const { count, isComplete, items } = annotations;
  const title = "Comments and annotations";

  if (count === 0) {
    return describeFinding(title, annotations, {
      describe: () => ({ label: "" }),
      found: "",
    });
  }

  const groups = annotationKinds.flatMap(({ kind, names, title }) => {
    const entries = items
      .filter((annotation) => getAnnotationKind(annotation) === kind)
      .map(describeAnnotation);

    return entries.length === 0 ? [] : [{ entries, names, title }];
  });
  const total = formatCount(count, "item");
  const parts = groups.map(({ entries, names }) =>
    formatCount(entries.length, ...names),
  );

  return {
    entryGroups: [
      ...groups,
      ...(items.length < count
        ? [{ entries: [], title: `And ${count - items.length} more` }]
        : []),
    ],
    note: `${
      isComplete
        ? ""
        : "Some of this PDF could not be read, so there may be more. "
    }Annotations are everything that is laid over a page, such as links, notes, and highlights. Only some of them have words that a person wrote.`,
    status: "found",
    summary: `${isComplete ? total : `At least ${total}`}${
      items.length < count ? ". Listed here" : ""
    }: ${parts.join(", ")}`,
    title,
  };
}

const limits: Readonly<Record<PdfChangeLimit, string>> = {
  forms: "only filling in forms and signing",
  "forms-and-comments": "only filling in forms, signing, and commenting",
  nothing: "no changes at all",
};

const coverages = {
  part: "Something was added to the file after this signature, or it covers only part of it",
  unknown: "What it covers could not be determined",
  "whole-file": "Covers the whole file",
};

function describeSignatures({ changeLimit, signatures }: PdfInspection): Fact {
  return describeFinding("Digital signatures", signatures, {
    describe: (signature) => ({
      label:
        signature.kind === "timestamp"
          ? "Timestamp"
          : signature.statedName === undefined
            ? "Signature, no name stated"
            : `Signature, name stated as ${signature.statedName}`,
      value: join(
        formatPdfDate(signature.statedDate),
        signature.statedReason,
        coverages[signature.coverage],
        unused(signature),
      ),
    }),
    found: formatCount(signatures.count, "signature"),
    note: `Not verified. LocalFiles does not check whether a signature is valid, who made it, or whether its name and date are true.${
      changeLimit === undefined
        ? ""
        : ` The PDF says that it is certified and that it permits ${limits[changeLimit]}. This is only what is written in the PDF. It does not show who certified it, or whether that is genuine.`
    }`,
  });
}

function describeEarlierVersions({
  earlierVersionCount,
}: PdfInspection): readonly Fact[] {
  const title = "Earlier versions";

  if (earlierVersionCount === undefined) {
    return [
      {
        status: "unknown",
        summary: "Could not be determined from the structure of this file",
        title,
      },
    ];
  }

  return [
    earlierVersionCount === 0
      ? { status: "none", summary: "No sign of any", title }
      : {
          note: "Changes were added to the end of the file. What was replaced or deleted can still be in it.",
          status: "found",
          summary: `Changed ${formatCount(earlierVersionCount, "time")} after it was first saved`,
          title,
        },
  ];
}

const infoLabels = {
  author: "Author",
  createdAt: "Created",
  creator: "Created with",
  keywords: "Keywords",
  modifiedAt: "Modified",
  producer: "PDF made by",
  subject: "Subject",
  title: "Title",
} as const;

function describeProperties({ info, otherProperties }: PdfInspection): Fact {
  const unreadable = info.unreadableFields ?? [];
  const details: Detail[] = (
    ["title", "author", "subject", "keywords", "creator", "producer"] as const
  ).flatMap((key) =>
    info[key] ? [{ label: infoLabels[key], value: info[key] }] : [],
  );

  for (const key of ["createdAt", "modifiedAt"] as const) {
    const date = info[key];

    if (date !== undefined) {
      details.push({ label: infoLabels[key], value: date.toLocaleString() });
    }
  }

  unreadable.forEach((key) =>
    details.push({
      label: infoLabels[key],
      value: "There is a value, but it cannot be read",
    }),
  );
  otherProperties.items.forEach(({ name, value }) =>
    details.push({
      label: name,
      value: value ?? "There is a value that is not text",
    }),
  );

  return details.length === 0
    ? { status: "none", summary: "None found", title: "Standard properties" }
    : {
        ...listProperties(
          details,
          details.length + otherProperties.count - otherProperties.items.length,
        ),
        status: "found",
        title: "Standard properties",
      };
}

/** How many properties there are, and how many of them are listed if that is not all. */
function listProperties(
  details: readonly Detail[],
  count: number,
): Readonly<{ details: readonly Detail[]; summary: string }> {
  const total = formatCount(count, "property", "properties");

  return details.length < count
    ? {
        details: [...details, { label: `And ${count - details.length} more` }],
        summary: `${total}. Listed here: ${details.length}`,
      }
    : { details, summary: total };
}

/** The properties in XMP metadata, or why they cannot be shown. */
function describeXmpProperties(
  xmp: PdfXmp,
  readXmp: ReadXmp,
): Readonly<{
  details?: readonly Detail[];
  problem?: string;
  /** How many there are. */
  summary?: string;
}> {
  if (xmp.status === "unreadable") {
    return { problem: "There is some, but it could not be read" };
  }

  // What is cut off in the middle cannot be taken apart.
  const properties = xmp.isShortened ? undefined : readXmp(xmp.text);

  if (properties === undefined) {
    return {
      details: [
        {
          label: "Beginning, as it is written",
          value: `${xmp.text.slice(0, 2000)}…`,
        },
      ],
      problem: xmp.isShortened
        ? "There is some, but it is too long to be listed"
        : "There is some, but it is not written as it should be",
    };
  }

  return listProperties(
    properties.items.map(({ name, value }) => ({
      label: name,
      value: value ?? "Empty",
    })),
    properties.count,
  );
}

function describeDocumentXmp({ xmp }: PdfInspection, readXmp: ReadXmp): Fact {
  const fact = {
    note: "XMP is additional descriptive information stored within a PDF, such as its title, its author, and the programs that made it.",
    title: "Document-level XMP metadata",
  };

  if (xmp.status === "none") {
    return { ...fact, status: "none", summary: "None found" };
  }

  const {
    details = [],
    problem,
    summary = "",
  } = describeXmpProperties(xmp, readXmp);

  return problem === undefined
    ? { ...fact, details, status: "found", summary }
    : { ...fact, details, status: "unknown", summary: problem };
}

const objectLabels: Readonly<Record<PdfObjectType, string>> = {
  "color-profile": "Color profile",
  content: "Part of the page content",
  drawing: "Drawing",
  file: "Attached file",
  font: "Font",
  page: "The page itself",
  picture: "Picture",
  unknown: "Object of an unknown kind",
};

function describeObjectXmp(
  { objectXmp }: PdfInspection,
  readXmp: ReadXmp,
): Fact {
  const title = "Object-level XMP metadata";
  const { count, isComplete, items } = objectXmp;

  if (count === 0) {
    return describeFinding(title, objectXmp, {
      describe: () => ({ label: "" }),
      found: "",
    });
  }

  const unreadable = items.filter(
    ({ xmp }) => xmp.status === "unreadable",
  ).length;

  return {
    entryGroups: [
      {
        entries: items.map(({ isUnused, objectType, pageNumbers, xmp }) => ({
          getDetails:
            xmp.status === "unreadable"
              ? undefined
              : () => {
                  const { details = [], problem } = describeXmpProperties(
                    xmp,
                    readXmp,
                  );

                  return problem === undefined
                    ? details
                    : [{ label: problem }, ...details];
                },
          label: objectLabels[objectType],
          note: join(
            pageNumbers.length > 1
              ? `On ${describePageNumbers(pageNumbers).toLowerCase()}`
              : undefined,
            pageNumbers.length === 0 && !isUnused
              ? "Its page could not be determined"
              : undefined,
            isUnused ? "Left over, no longer used" : undefined,
            xmp.status === "unreadable"
              ? "Its metadata could not be read"
              : undefined,
          ),
          pageNumber: pageNumbers[0],
        })),
      },
      ...(items.length < count
        ? [{ entries: [], title: `And ${count - items.length} more` }]
        : []),
    ],
    note: "Single parts of a PDF, such as a picture, can bring along information of their own, for example about the program or the camera that they come from.",
    status: "found",
    summary: `Found in ${isComplete ? "" : "at least "}${formatCount(count, "object")}${
      unreadable === 0 ? "" : `, ${unreadable} of them not readable`
    }`,
    title,
  };
}

/** In millimeters, upright. */
const paperSizes: readonly (readonly [string, number, number])[] = [
  ["A3", 297, 420],
  ["A4", 210, 297],
  ["A5", 148, 210],
  ["Letter", 215.9, 279.4],
  ["Legal", 215.9, 355.6],
];

export function describePageSize({ rotation, size }: PdfPageFacts): string {
  const turned =
    rotation === undefined
      ? ", with an invalid rotation"
      : rotation === 0
        ? ""
        : `, rotated by ${rotation}°`;

  if (size === undefined) {
    return `Size not stated${turned}`;
  }

  const [width, height] = [size.width, size.height].map(
    (points) => (points / 72) * 25.4,
  );
  const paper = paperSizes.find(
    ([, shorter, longer]) =>
      Math.abs(Math.min(width, height) - shorter) < 1.5 &&
      Math.abs(Math.max(width, height) - longer) < 1.5,
  );

  return `${Math.round(width)} × ${Math.round(height)} mm${
    paper === undefined
      ? ""
      : ` (${paper[0]}${width > height ? " landscape" : ""})`
  }${turned}`;
}

function describePages(pages: readonly PdfPageFacts[]): Fact {
  const sizes = new Map<string, number[]>();

  for (const page of pages) {
    const size = describePageSize(page);
    const pageNumbers = sizes.get(size) ?? [];

    pageNumbers.push(page.pageNumber);
    sizes.set(size, pageNumbers);
  }

  const [[first]] = sizes;
  const summary = formatCount(pages.length, "page");

  return sizes.size === 1
    ? { status: "fact", summary: `${summary}, ${first}`, title: "Pages" }
    : {
        details: [...sizes].map(([size, pageNumbers]) => ({
          label: size,
          value: describePageNumbers(pageNumbers),
        })),
        status: "fact",
        summary: `${summary} in ${sizes.size} sizes or rotations`,
        title: "Pages",
      };
}

/** Such as "Pages 1–3, 7". The numbers have to be in order. */
export function describePageNumbers(pageNumbers: readonly number[]): string {
  const ranges: [number, number][] = [];

  for (const pageNumber of pageNumbers) {
    const last = ranges.at(-1);

    if (last !== undefined && last[1] === pageNumber - 1) {
      last[1] = pageNumber;
    } else {
      ranges.push([pageNumber, pageNumber]);
    }
  }

  const shown = ranges
    .slice(0, 20)
    .map(([start, end]) => (start === end ? `${start}` : `${start}–${end}`));

  return `${pageNumbers.length === 1 ? "Page" : "Pages"} ${shown.join(", ")}${
    ranges.length > shown.length ? ", ..." : ""
  }`;
}

/** A date such as "D:20260131120000Z", as far as its day. The rest stays as it is. */
function formatPdfDate(date: string | undefined): string | undefined {
  const parts = /^D:(\d{4})(\d\d)(\d\d)/.exec(date ?? "");

  return parts === null || date === undefined
    ? date
    : `Dated ${parts.slice(1).join("-")}`;
}
