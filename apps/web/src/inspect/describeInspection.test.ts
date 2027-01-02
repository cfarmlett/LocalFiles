import type { Finding, PdfInspection } from "@localfiles/pdf/inspect";
import { describe, expect, it } from "vitest";

import {
  describeInspection,
  describePageNumbers,
  describePageSize,
  type Fact,
} from "./describeInspection";
import type { XmpProperties } from "./xmp";

type Annotation = PdfInspection["annotations"]["items"][number];

const nothing: Finding<never> = { count: 0, isComplete: true, items: [] };
const uncertain: Finding<never> = { count: 0, isComplete: false, items: [] };
const noActions = { ...nothing, formerCount: 0 };
const page = (pageNumber: number) =>
  ({
    content: "readable",
    hasPicture: false,
    hasUnmappedFont: false,
    pageNumber,
    rotation: 0,
    size: { height: 842, width: 595 },
  }) as const;
const plain: PdfInspection = {
  actions: noActions,
  annotations: { ...nothing, webLinkCount: 0 },
  earlierVersionCount: 0,
  fields: nothing,
  files: nothing,
  hasXfaForm: false,
  info: {},
  isTagged: false,
  layers: nothing,
  otherProperties: { count: 0, items: [] },
  objectXmp: nothing,
  pageCount: 1,
  pages: [page(1)],
  scripts: noActions,
  signatures: nothing,
  unreadableObjectCount: 0,
  webAddresses: noActions,
  xmp: { status: "none" },
};

function getFacts(
  changes: Partial<PdfInspection> = {},
  xmp?: XmpProperties,
): ReadonlyMap<string, Fact> {
  return new Map(
    describeInspection({ ...plain, ...changes }, () => xmp)
      .flatMap(({ facts }) => facts)
      .map((fact) => [fact.title, fact]),
  );
}

/** What the lists of a fact contain. */
const getEntries = (fact: Fact | undefined) =>
  fact?.entryGroups?.flatMap(({ entries }) => entries);

const searched = [
  ["Attached files", "files"],
  ["Scripts", "scripts"],
  ["Other actions", "actions"],
  ["Links to web addresses", "webAddresses"],
  ["Layers", "layers"],
  ["Form fields", "fields"],
  ["Comments and annotations", "annotations"],
  ["Digital signatures", "signatures"],
  ["Object-level XMP metadata", "objectXmp"],
] as const;

describe("describeInspection", () => {
  it.each(searched)(
    "says that there are no %s only if all was searched",
    (title, key) => {
      expect(getFacts().get(title)).toMatchObject({
        status: "none",
        summary: "None found",
      });

      const fact = getFacts({
        [key]: { ...uncertain, formerCount: 0, webLinkCount: 0 },
      }).get(title);

      expect(fact?.status).toBe("unknown");
      expect(fact?.summary).toMatch(/may contain some/);
    },
  );

  it("says that there can be more if not all was searched", () => {
    const files = {
      count: 2,
      isComplete: false,
      items: [
        { isUnused: false, name: "a.txt", pageNumbers: [], size: 5_000 },
        {
          description: "Budget",
          isUnused: true,
          name: "b.txt",
          pageNumbers: [2, 3],
        },
      ],
    };

    expect(getFacts({ files }).get("Attached files")).toMatchObject({
      entryGroups: [
        {
          entries: [
            { label: "a.txt", note: "5 KB", pageNumber: undefined },
            {
              label: "b.txt",
              note: "On pages 2–3. Left over, no longer used",
              pageNumber: 2,
              text: "Budget",
            },
          ],
        },
      ],
      status: "found",
      summary: "At least 2 files",
    });
  });

  it("says how many are not listed, but not for groups", () => {
    const item = { isUnused: false, name: "a.txt", pageNumbers: [] };

    expect(
      getFacts({ files: { count: 300, isComplete: true, items: [item] } })
        .get("Attached files")
        ?.entryGroups?.slice(1),
    ).toEqual([{ entries: [], title: "And 299 more" }]);
    expect(
      getFacts({
        fields: {
          count: 300,
          isComplete: true,
          items: [
            { count: 300, filledCount: 2, pageNumbers: [1], type: "text" },
          ],
        },
      }).get("Form fields")?.entryGroups,
    ).toEqual([
      {
        entries: [
          { label: "300 text fields", note: "2 filled in", pageNumber: 1 },
        ],
      },
    ]);
  });

  it("never presents a signature as verified", () => {
    const fact = getFacts({
      changeLimit: "forms",
      signatures: {
        count: 1,
        isComplete: true,
        items: [
          {
            coverage: "whole-file",
            isUnused: false,
            kind: "signature",
            pageNumbers: [3],
            statedDate: "D:20260301120000Z",
            statedName: "Ann",
          },
        ],
      },
    }).get("Digital signatures");

    expect(getEntries(fact)).toEqual([
      {
        label: "Signature, name stated as Ann",
        note: "Dated 2026-03-01. Covers the whole file",
        pageNumber: 3,
      },
    ]);
    expect(fact?.note).toMatch(/^Not verified\./);
  });

  it.each([
    ["nothing", "no changes at all"],
    ["forms", "only filling in forms and signing"],
    ["forms-and-comments", "only filling in forms, signing, and commenting"],
  ] as const)(
    "gives the limit %j as a claim of the PDF, not as the will of its author",
    (changeLimit, limit) => {
      const note = getFacts({
        changeLimit,
        signatures: {
          count: 1,
          isComplete: true,
          items: [
            {
              coverage: "part",
              isUnused: false,
              kind: "signature",
              pageNumbers: [],
            },
          ],
        },
      }).get("Digital signatures")?.note;

      expect(note).toMatch(/^Not verified\./);
      expect(note).toContain(
        `The PDF says that it is certified and that it permits ${limit}.`,
      );
      expect(note).toContain("only what is written in the PDF");
      expect(note).not.toMatch(/is certified, and|author allows/);
    },
  );

  it("tells of a form that is not examined", () => {
    const facts = getFacts({
      hasXfaForm: true,
      scripts: { ...uncertain, formerCount: 0 },
    });

    expect(facts.get("Form fields")).toMatchObject({
      status: "found",
      summary: "An XFA form",
    });
    expect(facts.get("Scripts")).toMatchObject({ status: "unknown" });
    expect(facts.get("Scripts")?.summary).toMatch(/XFA/);
    expect(
      getFacts({ fields: uncertain, hasXfaForm: true }).get("Form fields")
        ?.summary,
    ).toBe("An XFA form. There may also be fields that could not be read.");
  });

  it.each([
    [undefined, "unknown"],
    [0, "none"],
    [2, "found"],
  ])("describes %s earlier versions as %s", (earlierVersionCount, status) => {
    expect(
      getFacts({ earlierVersionCount }).get("Earlier versions"),
    ).toMatchObject({ status });
  });

  it("names properties whose values cannot be read", () => {
    expect(
      getFacts({
        info: { title: "Plan", unreadableFields: ["createdAt"] },
        otherProperties: {
          count: 1,
          items: [{ name: "Company", value: "Example" }],
        },
      }).get("Standard properties")?.details,
    ).toEqual([
      { label: "Title", value: "Plan" },
      { label: "Created", value: "There is a value, but it cannot be read" },
      { label: "Company", value: "Example" },
    ]);
  });

  it("says how many standard and added properties are not listed", () => {
    const items = Array.from({ length: 200 }, (_, index) => ({
      name: `Key${index}`,
      value: "v",
    }));
    const describeAll = (count: number) =>
      getFacts({
        info: { title: "Plan" },
        otherProperties: { count, items },
      }).get("Standard properties");

    expect(describeAll(237)?.summary).toBe("238 properties. Listed here: 201");
    expect(describeAll(237)?.details).toHaveLength(202);
    expect(describeAll(237)?.details?.at(-1)).toEqual({ label: "And 37 more" });
    expect(describeAll(200)?.summary).toBe("201 properties");
    expect(describeAll(200)?.details).toHaveLength(201);
  });

  it("says if what an action does could not be read", () => {
    const action = {
      isDetailUnreadable: true,
      isUnused: false,
      pageNumbers: [],
      trigger: "open",
      type: "JavaScript",
    } as const;
    const find = (...items: PdfInspection["scripts"]["items"]) => ({
      count: items.length,
      formerCount: 0,
      isComplete: true,
      items,
    });
    const facts = getFacts({
      actions: find({ ...action, type: "Launch" }),
      scripts: find(action, { ...action, isDetailUnreadable: false }),
    });

    expect(getEntries(facts.get("Scripts"))).toMatchObject([
      { label: "Runs when the PDF is opened", note: "It could not be read" },
      { label: "Runs when the PDF is opened", note: undefined },
    ]);
    expect(getEntries(facts.get("Other actions"))?.[0].note).toBe(
      "Its details could not be read",
    );
  });

  it("keeps former actions of links apart from those in use", () => {
    const former = {
      detail: "calc.exe",
      isDetailUnreadable: false,
      isUnused: false,
      pageNumbers: [2],
      trigger: "former",
      type: "Launch",
    } as const;
    const link = {
      address: "https://example.com",
      isUnused: false,
      pageNumber: 2,
      place: "link",
    } as const;
    const note = "From before the link was changed. The link no longer uses it";
    const describe = (...items: PdfInspection["webAddresses"]["items"]) =>
      getFacts({
        webAddresses: {
          count: items.length,
          formerCount: items.filter(({ trigger }) => trigger === "former")
            .length,
          isComplete: true,
          items,
        },
      }).get("Links to web addresses");
    const mixed = describe(
      { ...link, trigger: "click" },
      { ...link, trigger: "former" },
      { ...link, trigger: "former" },
    );

    expect(mixed?.summary).toBe("1 link, and 2 former addresses");
    expect(getEntries(mixed)).toMatchObject([
      { label: "Link", note: undefined, pageNumber: 2 },
      { label: "Former address of a link", note, pageNumber: 2 },
      { label: "Former address of a link", note, pageNumber: 2 },
    ]);
    expect(describe({ ...link, trigger: "former" })).toMatchObject({
      status: "found",
      summary: "1 former address",
    });

    const facts = getFacts({
      actions: { count: 1, formerCount: 1, isComplete: false, items: [former] },
      scripts: {
        count: 1,
        formerCount: 1,
        isComplete: true,
        items: [{ ...former, type: "JavaScript" }],
      },
    });

    expect(facts.get("Other actions")?.summary).toBe(
      "At least 1 former action",
    );
    expect(getEntries(facts.get("Other actions"))).toMatchObject([
      {
        label: "Former action of a link: opens a file or starts a program",
        note,
      },
    ]);
    expect(facts.get("Scripts")?.summary).toBe("1 former script");
    expect(getEntries(facts.get("Scripts"))).toMatchObject([
      { label: "Former script of a link", note },
    ]);
  });

  it("says of a web address where it is, as far as that is known", () => {
    const address = "https://example.com";
    const use = { address, isUnused: false, trigger: "click" } as const;
    const fact = getFacts({
      webAddresses: {
        count: 9,
        formerCount: 0,
        isComplete: false,
        items: [
          { ...use, pageNumber: 1, place: "link" },
          { ...use, address: undefined, pageNumber: 1, place: "link" },
          { ...use, pageNumber: 2, place: "field" },
          { ...use, pageNumber: 2, place: "page", trigger: "event" },
          { ...use, pageNumber: 3, place: "annotation" },
          { ...use, place: "document", trigger: "open" },
          { ...use, bookmark: "Chapter 1", place: "bookmark" },
          use,
          { ...use, isUnused: true },
        ],
      },
    }).get("Links to web addresses");

    expect(fact?.summary).toBe("At least 9 links");
    expect(
      getEntries(fact)?.map(({ label, note, pageNumber, text }) => [
        pageNumber,
        label,
        text,
        note,
      ]),
    ).toEqual([
      [1, "Link", address, undefined],
      [1, "Link", undefined, "Its address cannot be read"],
      [2, "Form field", address, undefined],
      [
        2,
        "The page itself",
        address,
        "Opened on its own, such as when a page is shown or a field is left",
      ],
      [3, "Item on the page", address, undefined],
      [
        undefined,
        "The document itself",
        address,
        "Opened when the PDF is opened",
      ],
      [undefined, "Bookmark “Chapter 1”", address, undefined],
      [
        undefined,
        "Link",
        address,
        "Its place in the PDF could not be determined",
      ],
      [undefined, "Link", address, "Left over, no longer used"],
    ]);
  });

  it("tells the metadata of the document from that of objects", () => {
    const facts = getFacts(
      {
        objectXmp: {
          count: 2,
          isComplete: true,
          items: [
            {
              isUnused: false,
              objectType: "picture",
              pageNumbers: [4, 5],
              xmp: { isShortened: false, status: "found", text: "<x/>" },
            },
            {
              isUnused: false,
              objectType: "unknown",
              pageNumbers: [],
              xmp: { status: "unreadable" },
            },
          ],
        },
      },
      {
        count: 2,
        items: [
          { name: "Author (dc:creator)", value: "Ann" },
          { name: "dc:type" },
        ],
      },
    );
    const entries = facts.get("Object-level XMP metadata")?.entryGroups?.[0]
      .entries;

    expect(facts.get("Document-level XMP metadata")).toMatchObject({
      status: "none",
      summary: "None found",
    });
    expect(facts.get("Object-level XMP metadata")).toMatchObject({
      status: "found",
      summary: "Found in 2 objects, 1 of them not readable",
    });
    expect(entries).toMatchObject([
      { label: "Picture", note: "On pages 4–5", pageNumber: 4 },
      {
        label: "Object of an unknown kind",
        note: "Its page could not be determined. Its metadata could not be read",
      },
    ]);
    expect(entries?.[0].getDetails?.()).toEqual([
      { label: "Author (dc:creator)", value: "Ann" },
      { label: "dc:type", value: "Empty" },
    ]);
    expect(entries?.[1].getDetails).toBeUndefined();
  });

  it("does not pass off a list of XMP properties that was cut for all of them", () => {
    const xmp = { isShortened: false, status: "found", text: "<x/>" } as const;
    const items = Array.from({ length: 200 }, (_, index) => ({
      name: `a:p${index}`,
      value: "v",
    }));
    const facts = getFacts(
      {
        objectXmp: {
          count: 1,
          isComplete: true,
          items: [
            { isUnused: false, objectType: "page", pageNumbers: [1], xmp },
          ],
        },
        xmp,
      },
      { count: 237, items },
    );
    const fact = facts.get("Document-level XMP metadata");
    const entry = facts.get("Object-level XMP metadata")?.entryGroups?.[0]
      .entries[0];

    expect(fact?.summary).toBe("237 properties. Listed here: 200");
    expect(fact?.details).toHaveLength(201);
    expect(fact?.details?.at(-1)).toEqual({ label: "And 37 more" });
    expect(entry?.getDetails?.().at(-1)).toEqual({ label: "And 37 more" });

    const whole = getFacts({ xmp }, { count: 200, items }).get(
      "Document-level XMP metadata",
    );

    expect(whole?.summary).toBe("200 properties");
    expect(whole?.details).toHaveLength(200);
  });

  it.each([
    [{ status: "unreadable" } as const, /could not be read/, 0],
    [
      { isShortened: false, status: "found", text: "<broken" } as const,
      /not written as it should be/,
      1,
    ],
    [
      { isShortened: true, status: "found", text: "<x>" } as const,
      /too long/,
      1,
    ],
  ])("says why it cannot show XMP metadata: %j", (xmp, summary, count) => {
    const fact = getFacts({ xmp }).get("Document-level XMP metadata");

    expect(fact?.status).toBe("unknown");
    expect(fact?.summary).toMatch(summary);
    expect(fact?.details).toHaveLength(count);
  });
});

describe("annotations", () => {
  const annotation = (changes: Partial<Annotation>): Annotation => ({
    hasFurtherActions: false,
    isHidden: false,
    isReply: false,
    isTextUnreadable: false,
    pageNumber: 1,
    type: "Text",
    ...changes,
  });
  const describeAll = (...items: readonly Annotation[]) =>
    getFacts({
      annotations: {
        count: items.length,
        isComplete: true,
        items,
        webLinkCount: 0,
      },
    }).get("Comments and annotations");

  it("keeps comments, marks, and the kinds of links apart", () => {
    const fact = describeAll(
      annotation({ target: { kind: "page", pageNumber: 9 }, type: "Link" }),
      annotation({
        target: { address: "https://example.com", kind: "web" },
        type: "Link",
      }),
      annotation({
        target: { kind: "action", type: "JavaScript" },
        type: "Link",
      }),
      annotation({ target: { kind: "unknown" }, type: "Link" }),
      annotation({ type: "Highlight" }),
      annotation({ type: "constructor" }),
      annotation({ author: "Ann", text: "Why?" }),
    );

    expect(fact?.summary).toBe(
      "7 items: 1 note or comment, 1 highlight or other mark, 1 link to a web address, 1 link within this PDF, 2 other links, 1 other item",
    );
    expect(
      fact?.entryGroups?.map(({ entries, title }) => [
        title,
        entries.map(({ label }) => label),
      ]),
    ).toEqual([
      ["Notes and comments", ["Note"]],
      ["Highlights and other marks", ["Highlight"]],
      ["Links to web addresses", ["Web link"]],
      ["Links within this PDF", ["Link to"]],
      [
        "Other links",
        [
          "Link that runs a script",
          "Link whose destination could not be determined",
        ],
      ],
      ["Other items", ["Item of the type “constructor”"]],
    ]);
  });

  it("counts links that are only listed as web addresses, and says where they are", () => {
    const webLink = annotation({
      target: { address: "https://example.com", kind: "web" },
      text: "Read this",
      type: "Link",
    });
    const describeLinks = (
      webLinkCount: number,
      ...items: readonly Annotation[]
    ) =>
      getFacts({
        annotations: {
          count: items.length + webLinkCount,
          isComplete: true,
          items,
          webLinkCount,
        },
      }).get("Comments and annotations");

    expect(describeLinks(2)).toMatchObject({
      entryGroups: [],
      status: "found",
      summary:
        "2 items: 2 links to web addresses (see “Links to web addresses”)",
    });
    expect(describeLinks(2, webLink, annotation({}))).toMatchObject({
      entryGroups: [
        { title: "Notes and comments" },
        {
          entries: [
            {
              label: "Web link",
              note: "Described as “Read this”",
              text: "https://example.com",
            },
          ],
          title: "Links to web addresses",
        },
      ],
      summary:
        "4 items: 1 note or comment, 3 links to web addresses (2 only under “Links to web addresses”)",
    });
  });

  it("says all that a link has besides its destination", () => {
    const link = { target: { kind: "web" }, type: "Link" } as const;

    expect(
      getEntries(
        describeAll(
          annotation({
            ...link,
            author: "Ann",
            hasFurtherActions: true,
            isHidden: true,
            text: "Read this",
          }),
          annotation({ ...link, isTextUnreadable: true }),
        ),
      ),
    ).toMatchObject([
      {
        label: "Link to a web address that cannot be read",
        note: "Described as “Read this”. Author stated as Ann. Starts more than one action. Hidden on the page",
      },
      { note: "Its text could not be read" },
    ]);
  });

  it("only says that there are words if there are some", () => {
    const entries = describeAll(
      annotation({ author: "Ann", isHidden: true, text: "Why?" }),
      annotation({ isReply: true }),
      annotation({ type: "Underline" }),
      annotation({ isTextUnreadable: true }),
    )?.entryGroups?.flatMap((group) => group.entries);

    expect(entries).toMatchObject([
      { note: "Author stated as Ann. Hidden on the page", text: "Why?" },
      { label: "Reply", note: "No text", text: undefined },
      { label: "Note", note: "Its text could not be read", text: undefined },
      { label: "Underline", note: undefined, text: undefined },
    ]);
  });

  it("says that there may be more if not all could be read", () => {
    const items = [annotation({ text: "Why?" })];
    const describeNote = (isComplete: boolean) =>
      getFacts({
        annotations: { count: 1, isComplete, items, webLinkCount: 0 },
      }).get("Comments and annotations");

    expect(describeNote(false)).toMatchObject({
      note: expect.stringMatching(/could not be read, so there may be more/),
      summary: "At least 1 item: 1 note or comment",
    });
    expect(describeNote(true)).toMatchObject({
      note: expect.not.stringMatching(/could not be read/),
      summary: "1 item: 1 note or comment",
    });
  });

  it("says how many are not listed", () => {
    const fact = getFacts({
      annotations: {
        count: 7_000,
        isComplete: false,
        items: [annotation({ type: "Highlight" })],
        webLinkCount: 1_000,
      },
    }).get("Comments and annotations");

    expect(fact?.summary).toBe(
      "At least 7000 items. Listed: 1 highlight or other mark, 1000 links to web addresses (see “Links to web addresses”)",
    );
    expect(fact?.entryGroups?.at(-1)?.title).toBe("And 5999 more");
  });
});

describe("describePageSize", () => {
  it.each([
    [{}, "210 × 297 mm (A4)"],
    [
      { rotation: 90, size: { height: 612, width: 792 } },
      "279 × 216 mm (Letter landscape), rotated by 90°",
    ],
    [{ size: { height: 72, width: 72 } }, "25 × 25 mm"],
    [{ size: undefined }, "Size not stated"],
    [
      { rotation: undefined, size: undefined },
      "Size not stated, with an invalid rotation",
    ],
  ])("describes %j", (changes, text) => {
    expect(describePageSize({ ...page(1), ...changes })).toBe(text);
  });
});

describe("describePageNumbers", () => {
  it("joins neighbors, and cuts off a long list", () => {
    expect(describePageNumbers([4])).toBe("Page 4");
    expect(describePageNumbers([1, 2, 3, 7, 9, 10])).toBe("Pages 1–3, 7, 9–10");
    expect(
      describePageNumbers(Array.from({ length: 50 }, (_, index) => index * 2)),
    ).toMatch(/, 38, \.\.\.$/);
  });
});
