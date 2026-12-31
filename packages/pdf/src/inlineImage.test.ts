import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { findNamedUses } from "./contentStream";

/** Uses as "/Name operator", with a question mark if viewers differ. */
const describeUses = (content: string) =>
  findNamedUses([content])?.map(
    ({ isCertain, name, operator }) =>
      `/${name} ${operator}${isCertain ? "" : "?"}`,
  );

const compress = (data: string, level = 9) =>
  deflateSync(Buffer.from(data, "latin1"), { level }).toString("latin1");

/** ASCII85, for data without four zero bytes in a row. */
function encode(data: string): string {
  const groups = data.match(/[^]{1,4}/g) ?? [];

  return `${groups
    .map((group) => {
      const number = Buffer.from(
        group.padEnd(4, "\0"),
        "latin1",
      ).readUInt32BE();

      return [4, 3, 2, 1, 0]
        .map((power) =>
          String.fromCharCode(33 + (Math.floor(number / 85 ** power) % 85)),
        )
        .join("")
        .slice(0, group.length + 1);
    })
    .join("")}~>`;
}

/** Between a use of /A and one of /B. */
const image = (entries: string, data: string, end = "\nEI ") =>
  `/A Do BI ${entries} ID ${data}${end}Q /B Do`;
const gray = (width: number, filter = "") =>
  `/W ${width} /H 1 /BPC 8 /CS /G ${filter}`;

/** 19 bytes that some viewers could take for the end of an image and commands. */
const decoy = "xx EI /C Do BI ID z";

describe("inline images", () => {
  it.each([
    ["gray", gray(5), "/C Do"],
    ["color", "/W 1 /H 2 /BPC 8 /CS /RGB", "/C Do("],
    [
      "full names",
      "/Width 1 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceCMYK",
      "/C Do ((",
    ],
    ["a mask", "/W 9 /H 3 /IM true /D [1 0]", "/C Do("],
    ["few bits", "/W 11 /H 2 /BPC 2 /CS /G", "/C Do("],
    [
      "indexed colors",
      "/W 8 /H 5 /BPC 1 /CS [/I /RGB 1 <000000 ffffff>]",
      "/C Do",
    ],
    [
      "indexed colors as text",
      String.raw`/W 5 /H 1 /BPC 8 /CS [/Indexed/DeviceGray 1(\000\))]`,
      "/C Do",
    ],
    ["hexadecimal text", gray(3, "/F /AHx"), "2f43 20>"],
    ["text", gray(15, "/F /A85"), encode("/C Do (% /C Do ")],
    [
      "text that looks like its end",
      gray(20, "/F [/A85]"),
      `AAAAAEI/C Do BI /W 1 /H 1 ID AAAA~>`,
    ],
    ["compressed", gray(19, "/F /Fl"), compress(decoy)],
    [
      "compressed text",
      gray(19, "/Filter [/ASCII85Decode /FlateDecode]"),
      encode(compress(decoy)),
    ],
  ])("end where all viewers agree: %s", (_, entries, data) => {
    expect(describeUses(image(entries, data))).toEqual(["/A Do", "/B Do"]);
  });

  it("end directly after their data, too", () => {
    expect(describeUses(image(gray(5), "/C Do", "EI "))).toEqual([
      "/A Do",
      "/B Do",
    ]);
  });

  it("can be many", () => {
    const content = image(gray(5), "(/C D");

    expect(describeUses(`${content} ${content}`)).toEqual([
      "/A Do",
      "/B Do",
      "/A Do",
      "/B Do",
    ]);
  });

  it.each([
    [
      "data with an end and another image",
      gray(43),
      "xx EI /C Do BI /W 1 /H 1 /BPC 8 /CS /G ID z",
    ],
    [
      "compressed data with an end and another image",
      gray(43, "/F /Fl"),
      compress("xx EI /C Do BI /W 1 /H 1 /BPC 8 /CS /G ID z", 0),
    ],
  ])("make later uses uncertain: %s", (_, entries, data) => {
    expect(describeUses(image(entries, data))).toEqual([
      "/A Do",
      "/C Do?",
      "/B Do?",
    ]);
  });

  it.each([
    ["too little data", gray(9), "abc"],
    ["too much data", gray(1), "abc"],
    ["more data than there is content", gray(999), "abc"],
    ["other data than text", gray(3, "/F /A85"), "abc"],
    ["text of another size", gray(3, "/F /A85"), encode("abcdef")],
    ["damaged compression", gray(19, "/F /Fl"), compress(decoy).slice(0, -6)],
    ["no checksum", gray(19, "/F /Fl"), compress(decoy).slice(0, -4)],
    ["something after it", gray(19, "/F /Fl"), `${compress(decoy)}(`],
    ["prediction", gray(19, "/F /Fl /DP << /Predictor 2 >>"), compress(decoy)],
    ["a fax", "/W 8 /H 1 /IM true /F /CCF", "abc"],
    ["a photo", gray(3, "/F /DCT"), "abc"],
    ["a last letter that hides its end from PDF.js", gray(3), "abE"],
  ])("make later uses uncertain if they have %s", (_, entries, data) => {
    const end = data.endsWith("E") ? "EI " : "\nEI ";

    expect(describeUses(image(entries, data, end))).toEqual([
      "/A Do",
      "/B Do?",
    ]);
  });

  it("make uses uncertain up to a later one if PDF.js overlooks their end", () => {
    const first = image(gray(3), "abc", "\nEI\n(\x01) Tj ");

    expect(describeUses(first)).toEqual(["/A Do", "/B Do"]);
    expect(describeUses(`${first} ${image(gray(3), "abc")}`)).toEqual([
      "/A Do",
      "/B Do?",
      "/A Do?",
      "/B Do?",
    ]);
  });

  it.each([
    ["without a size", "/W 1 /BPC 8 /CS /G"],
    ["with an invalid size", "/W 1 /H (1) /BPC 8 /CS /G"],
    ["without a width", "/W 0 /H 1 /BPC 8 /CS /G"],
    ["that are too large", "/W 99999 /H 99999 /BPC 8 /CS /G"],
    ["without colors", "/W 1 /H 1 /BPC 8"],
    ["with unknown colors", "/W 1 /H 1 /BPC 8 /CS /Cs1"],
    ["with missing colors", "/W 1 /H 1 /BPC 8 /CS [/I /RGB 255 <00>]"],
    ["with two widths", "/W 1 /Width 2 /H 1 /BPC 8 /CS /G"],
    ["with an entry that has no value", "/W 1 /H 1 /BPC 8 /CS /G /F"],
    ["with an entry that has no name", "5 /W 1 /H 1 /BPC 8 /CS /G"],
  ])("are not read %s", (_, entries) => {
    // Some viewers then take the data for commands.
    expect(describeUses(image(entries, "a"))).toBeUndefined();
  });

  it.each([
    "/A Do BI /W 1 /H 1 /BPC 8 /CS /G ID abc",
    "/A Do BI /W 1 /H 1 /A Do",
    "/A Do qBI /W 1 /H 1 /BPC 8 /CS /G ID a EI",
    // What follows any "EI" would have to be read as commands.
    image(gray(6), "a EI b"),
    image(gray(3, "/F /DCT"), "aEIb"),
    `${image(gray(9), "a")} (EI ) Tj`,
  ])("are not read if they are incomplete: %j", (content) => {
    expect(describeUses(content)).toBeUndefined();
  });
});
