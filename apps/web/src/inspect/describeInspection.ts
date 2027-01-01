import type {
  Finding,
  PdfActionItem,
  PdfChangeLimit,
  PdfFieldType,
  PdfInspection,
  PdfPageFacts,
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

export type Fact = Readonly<{
  title: string;
  status: FactStatus;
  summary: string;
  details?: readonly Detail[];
  /** What the user has to know to judge it. */
  note?: string;
}>;

export type FactGroup = Readonly<{ title: string; facts: readonly Fact[] }>;

/** Puts what was found into words. It never turns "not found" into "not there". */
export function describeInspection(
  inspection: PdfInspection,
  xmpProperties: XmpProperties,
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
        describeXmp(inspection, xmpProperties),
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
      value: join(script.detail, unused(script)),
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
      value: join(action.detail, unused(action)),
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
          fields.count === 0
            ? "An XFA form"
            : `${fact.summary}, and an XFA form`,
      }
    : fact;
}

const annotationLabels: Readonly<Record<string, [string, string?]>> = {
  Caret: ["insertion mark"],
  Circle: ["circle"],
  FileAttachment: ["attached file"],
  FreeText: ["text box", "text boxes"],
  Highlight: ["highlight"],
  Ink: ["drawing"],
  Line: ["line"],
  Link: ["link"],
  PolyLine: ["line with corners", "lines with corners"],
  Polygon: ["polygon"],
  Redact: [
    "mark for redaction, not carried out",
    "marks for redaction, not carried out",
  ],
  Square: ["rectangle"],
  Squiggly: ["wavy underline"],
  Stamp: ["stamp"],
  StrikeOut: ["strikethrough"],
  Text: ["note"],
  Underline: ["underline"],
};

function describeAnnotations({ annotations }: PdfInspection): Fact {
  return describeFinding("Comments and annotations", annotations, {
    describe: ({ count, hiddenCount, pageNumbers, type }) => ({
      label: formatCount(count, ...(annotationLabels[type] ?? [`"${type}"`])),
      value: join(
        describePageNumbers(pageNumbers),
        hiddenCount > 0 ? `${hiddenCount} hidden` : undefined,
      ),
    }),
    found: formatCount(annotations.count, "item"),
  });
}

const limits: Readonly<Record<PdfChangeLimit, string>> = {
  forms: "only filling in forms and signing",
  "forms-and-comments": "only filling in forms, signing, and commenting",
  nothing: "no changes",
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
        : ` The PDF is certified, and its author allows ${limits[changeLimit]}.`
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
  otherProperties.forEach(({ name, value }) =>
    details.push({
      label: name,
      value: value ?? "There is a value that is not text",
    }),
  );

  return details.length === 0
    ? { status: "none", summary: "None found", title: "Standard properties" }
    : {
        details,
        status: "found",
        summary: formatCount(details.length, "property", "properties"),
        title: "Standard properties",
      };
}

function describeXmp(
  { otherXmpCount, xmp }: PdfInspection,
  properties: XmpProperties,
): Fact {
  const title = "XMP metadata";
  const note =
    otherXmpCount === 0
      ? undefined
      : `${formatCount(otherXmpCount, "other part")} of the PDF, such as a picture, ${
          otherXmpCount === 1 ? "has" : "have"
        } XMP metadata of ${otherXmpCount === 1 ? "its" : "their"} own, which is not listed.`;

  if (xmp.status === "none") {
    return note === undefined
      ? { status: "none", summary: "None found", title }
      : { note, status: "found", summary: "None for the whole PDF", title };
  }

  if (xmp.status === "unreadable" || properties === undefined) {
    return {
      details:
        xmp.status === "found"
          ? [{ label: "Beginning", value: xmp.text.slice(0, 500) }]
          : undefined,
      note,
      status: "unknown",
      summary: "The PDF has some, but it could not be read",
      title,
    };
  }

  return {
    details: properties.map(({ name, value }) => ({
      label: name,
      value: value ?? "Empty, or not text",
    })),
    note,
    status: "found",
    summary: formatCount(properties.length, "property", "properties"),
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
