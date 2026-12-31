import { describe, expect, it } from "vitest";

import { findNamedUses } from "./contentStream";

/** Uses as "/Name operator", with a question mark if viewers differ. */
const describeUses = (content: string) =>
  findNamedUses(content)?.map(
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
    "BI /W 1 /H 1 /IM true /F [/A85] ID /A Do ~>EI",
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
    "BI /W 1 /H 1 ID abc",
    "BI /W 1 /H 1 /A Do",
    "BI /W 1 ID a EI",
    "BI /W 1 /H (1) ID a EI",
    "BI /W 1 /H 1 ID a EI b EI",
    "BI /W 1 /H 1 ID a EI (EI ) Tj",
    "qBI /W 1 /H 1 ID a EI",
    "EI",
  ])("does not guess what this means: %j", (content) => {
    expect(describeUses(`/A Do ${content}`)).toBeUndefined();
  });

  it("reads on after each of several inline images", () => {
    const image = "BI /W 1 /H 1 /BPC 8 /CS /G ID (/X Do\nEI";

    expect(describeUses(`${image} /A Do ${image}\n/B Do ${image}`)).toEqual([
      "/A Do",
      "/B Do",
    ]);
  });

  it("reads large content without delay", () => {
    const line = "BT /F1 9 Tf [(Some (more) text) -20.5 (here)] TJ ET\n";
    const uses = findNamedUses(line.repeat(50_000));

    expect(uses).toHaveLength(50_000);
  });
});
