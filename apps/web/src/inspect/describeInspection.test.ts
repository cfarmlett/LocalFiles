import type { Finding, PdfInspection } from "@localfiles/pdf/inspect";
import { describe, expect, it } from "vitest";

import {
  describeInspection,
  describePageNumbers,
  describePageSize,
  type Fact,
} from "./describeInspection";
import type { XmpProperties } from "./xmp";

const nothing: Finding<never> = { count: 0, isComplete: true, items: [] };
const uncertain: Finding<never> = { count: 0, isComplete: false, items: [] };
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
  actions: nothing,
  annotations: nothing,
  earlierVersionCount: 0,
  fields: nothing,
  files: nothing,
  hasXfaForm: false,
  info: {},
  isTagged: false,
  layers: nothing,
  otherProperties: [],
  otherXmpCount: 0,
  pageCount: 1,
  pages: [page(1)],
  scripts: nothing,
  signatures: nothing,
  unreadableObjectCount: 0,
  webAddresses: nothing,
  xmp: { status: "none" },
};

function getFacts(
  changes: Partial<PdfInspection> = {},
  xmp?: XmpProperties,
): ReadonlyMap<string, Fact> {
  return new Map(
    describeInspection({ ...plain, ...changes }, xmp)
      .flatMap(({ facts }) => facts)
      .map((fact) => [fact.title, fact]),
  );
}

const searched = [
  ["Attached files", "files"],
  ["Scripts", "scripts"],
  ["Other actions", "actions"],
  ["Links to web addresses", "webAddresses"],
  ["Layers", "layers"],
  ["Form fields", "fields"],
  ["Comments and annotations", "annotations"],
  ["Digital signatures", "signatures"],
] as const;

describe("describeInspection", () => {
  it.each(searched)(
    "says that there are no %s only if all was searched",
    (title, key) => {
      expect(getFacts().get(title)).toMatchObject({
        status: "none",
        summary: "None found",
      });

      const fact = getFacts({ [key]: uncertain }).get(title);

      expect(fact?.status).toBe("unknown");
      expect(fact?.summary).toMatch(/may contain some/);
    },
  );

  it("says that there can be more if not all was searched", () => {
    const files = {
      count: 2,
      isComplete: false,
      items: [
        { isUnused: false, name: "a.txt", size: 5_000 },
        { isUnused: true, name: "b.txt" },
      ],
    };

    expect(getFacts({ files }).get("Attached files")).toMatchObject({
      details: [
        { label: "a.txt", value: "5 KB" },
        { label: "b.txt", value: "left over, no longer used" },
      ],
      status: "found",
      summary: "At least 2 files",
    });
  });

  it("says how many are not listed, but not for groups", () => {
    const item = { isUnused: false, name: "a.txt" };

    expect(
      getFacts({ files: { count: 300, isComplete: true, items: [item] } })
        .get("Attached files")
        ?.details?.at(-1),
    ).toEqual({ label: "And 299 more" });
    expect(
      getFacts({
        fields: {
          count: 300,
          isComplete: true,
          items: [{ count: 300, filledCount: 2, type: "text" }],
        },
      }).get("Form fields")?.details,
    ).toEqual([{ label: "300 text fields", value: "2 filled in" }]);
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
            statedDate: "D:20260301120000Z",
            statedName: "Ann",
          },
        ],
      },
    }).get("Digital signatures");

    expect(fact?.details).toEqual([
      {
        label: "Signature, name stated as Ann",
        value: "Dated 2026-03-01. Covers the whole file",
      },
    ]);
    expect(fact?.note).toMatch(/^Not verified\./);
    expect(fact?.note).toMatch(/only filling in forms and signing/);
  });

  it("tells of a form that is not examined", () => {
    const facts = getFacts({ hasXfaForm: true, scripts: uncertain });

    expect(facts.get("Form fields")).toMatchObject({
      status: "found",
      summary: "An XFA form",
    });
    expect(facts.get("Scripts")).toMatchObject({ status: "unknown" });
    expect(facts.get("Scripts")?.summary).toMatch(/XFA/);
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
        otherProperties: [{ name: "Company", value: "Example" }],
      }).get("Standard properties")?.details,
    ).toEqual([
      { label: "Title", value: "Plan" },
      { label: "Created", value: "There is a value, but it cannot be read" },
      { label: "Company", value: "Example" },
    ]);
  });

  it("does not hide XMP metadata that it cannot read", () => {
    expect(
      getFacts({ xmp: { status: "unreadable" } }).get("XMP metadata"),
    ).toMatchObject({ status: "unknown" });
    expect(
      getFacts({
        xmp: { isShortened: false, status: "found", text: "<broken" },
      }).get("XMP metadata"),
    ).toMatchObject({
      details: [{ label: "Beginning", value: "<broken" }],
      status: "unknown",
    });
    expect(getFacts({ otherXmpCount: 2 }).get("XMP metadata")).toMatchObject({
      status: "found",
    });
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
