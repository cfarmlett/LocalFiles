import { describe, expect, it } from "vitest";

import { findNamedUses } from "./contentStream";

/** Uses as "/Name operator", with a question mark if viewers differ. */
const describeUses = (...streams: readonly string[]) =>
  findNamedUses(streams)?.map(
    ({ isCertain, name, operator }) =>
      `/${name} ${operator}${isCertain ? "" : "?"}`,
  );

describe("findNamedUses", () => {
  it("finds the resources that each operator names", () => {
    expect(
      describeUses(
        `q /G1 gs /Im1 Do Q BT /F1 12.5 Tf (a) Tj ET /S1 sh
         /Pattern cs /P1 scn 0.1 0.2 -.3 /P2 SCN 0 0 0 RG 0.5 scn
         /OC /L1 BDC EMC /Tag /L2 DP /Span << /MCID 0 >> BDC EMC`,
      ),
    ).toEqual([
      "/G1 gs",
      "/Im1 Do",
      "/F1 Tf",
      "/S1 sh",
      "/P1 scn",
      "/P2 SCN",
      "/L1 BDC",
      "/L2 DP",
    ]);
  });

  it.each([
    "/A Do/B Do",
    "/A% (/C Do\nDo\r/B\0\t\f\r\nDo",
    "[]TJ/A Do<<>>pop/B Do",
    "(a)Tj/A Do(\\))'/B Do",
  ])("divides content by the rules of PDF: %j", (content) => {
    expect(describeUses(content)).toEqual(["/A Do", "/B Do"]);
  });

  it.each([
    String.raw`(/A Do (/A Do) \( /A Do \\) Tj`,
    String.raw`(\\\) /A Do) Tj`,
    "<2F4120446F> Tj",
    "% /A Do",
    "[(/A Do) -1 [/A]] TJ",
    "/T << /K [/A (/A Do)] /L << /A /Do >> >> BDC",
    "/DeviceRGB cs 1 0 0 sc",
    "",
  ])("finds none in what only looks like one: %j", (content) => {
    expect(describeUses(content)).toEqual([]);
  });

  it.each([
    // PDF.js divides such a word, and others ignore it.
    ["/A DoQ", ["/A Do?"]],
    ["/A 12Tf", ["/A Tf?"]],
    // PDF.js keeps what is left over for a later operator, and others do not.
    ["/A foo Do", ["/A Do?"]],
    ["/A n q 1 0 0 1 0 0 cm Do", ["/A Do?"]],
    ["/A /B Do", ["/A Do?", "/B Do?"]],
    ["/A 5 Do /B Do", ["/A Do?", "/B Do"]],
    ["/A foo /B Do", ["/B Do"]],
    ["(a) /A Do", ["/A Do?"]],
    ["/A 1e3 Tf", ["/A Tf?"]],
    // MuPDF takes the first name, and other viewers the last one.
    ["/A Do /B --5 /C Do /D Do", ["/A Do", "/B Do?", "/C Do?", "/D Do?"]],
    ["/A Do 1w /B Do", ["/A Do", "/B Do?"]],
    // Poppler stops at an operator that lacks an operand, and PDF.js at 34 of them.
    ["/A Do g /B Do", ["/A Do", "/B Do?"]],
    ["/A Do 0 0 0 rg 1 Do /B Do", ["/A Do", "/B Do"]],
    [`/A Do ${"1 ".repeat(34)}n /B Do`, ["/A Do", "/B Do?"]],
  ])("tells when viewers differ: %j", (content, uses) => {
    expect(describeUses(content)).toEqual(uses);
  });

  it.each([
    "(a",
    "(a\\)",
    "<41",
    "[/A Do]",
    "[(a)",
    "(a)] TJ",
    "<< /A (b) ] BDC",
    "a) /A Do",
    "{ /A Do }",
    "\x80\x81",
    "-\n-5 g",
    "/A Do -+5",
    "/A Do q-+5",
    "/A Do 0.0.5 g",
    // PDFium takes these as names.
    "(A) Do",
    "<41> 9 Tf",
    "EI",
  ])("does not guess what this means: %j", (content) => {
    expect(describeUses(`/A Do ${content}`)).toBeUndefined();
  });

  it("reads commands that are in several streams", () => {
    expect(
      describeUses("q", "/A", "", "Do", "/B Do", "Q [(a)", "(b)] TJ /C D", "o"),
    ).toEqual(["/A Do", "/B Do"]);
  });

  it.each([
    // The rest of the line is a comment in PDFium, Poppler, and MuPDF only.
    [
      ["/A Do % a", "/B Do"],
      ["/A Do", "/B Do?"],
    ],
    [
      ["% a", "/B Do\n/A Do"],
      ["/B Do?", "/A Do"],
    ],
    [
      ["% a", "( \n/A Do % ) Tj\n/B Do"],
      ["/B Do", "/A Do?"],
    ],
    [
      ["/A Do % a", "\r/B Do"],
      ["/A Do", "/B Do"],
    ],
    [
      ["/A Do % a\n", "/B Do"],
      ["/A Do", "/B Do"],
    ],
  ])("tells when viewers go on with a comment: %j", (streams, uses) => {
    const found = describeUses(...streams);

    expect([...new Set(found)].sort()).toEqual([...uses].sort());
  });

  it.each([
    // Poppler takes the parenthesis as escaped, and other viewers do not.
    ["(a\\", ") /A Do (b) Tj"],
    ["/", "A Do"],
    // Viewers differ in what these streams have between them.
    ["BI /W 9 /H 1 /BPC 8 /CS /G ID a", "/A Do\nEI Q"],
  ])("does not guess what goes on in the next stream: %j", (...streams) => {
    expect(describeUses(...streams)).toBeUndefined();
  });

  it("reads large content without delay", () => {
    const line = "BT /F1 9 Tf [(Some (more) text) -20.5 (here)] TJ ET\n";
    const uses = findNamedUses([line.repeat(50_000)]);

    expect(uses).toHaveLength(50_000);
  });
});
