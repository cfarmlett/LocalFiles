import { describe, expect, it } from "vitest";

import {
  getFilesToHold,
  hasReplacedFiles,
  isReplacedFile,
  type CarriedFiles,
} from "./carriedFiles";

const first = new File([], "first.pdf");
const second = new File([], "second.pdf");

function carried(overrides: Partial<CarriedFiles>): CarriedFiles {
  return {
    available: [first, second],
    files: [first],
    isOpen: true,
    isOpening: false,
    ...overrides,
  };
}

describe("getFilesToHold", () => {
  it("gives an open tool the files meant for it", () => {
    expect(getFilesToHold([], carried({}))).toEqual([first]);
    expect(getFilesToHold([second], carried({}))).toEqual([first]);
  });

  it("does not load files into a tool the user has not opened", () => {
    expect(getFilesToHold([], carried({ isOpen: false }))).toEqual([]);
  });

  it("lets a tool keep its files while another tool is open", () => {
    expect(
      getFilesToHold([second], carried({ files: [first], isOpen: false })),
    ).toEqual([second]);
  });

  it("releases files that were removed or cleared", () => {
    expect(
      getFilesToHold([second], carried({ available: [first], isOpen: false })),
    ).toEqual([]);
    expect(getFilesToHold([first], undefined)).toEqual([]);
  });
});

describe("isReplacedFile", () => {
  it("compares the file itself, not its name", () => {
    expect(isReplacedFile(first, carried({}))).toBe(false);
    expect(isReplacedFile(new File([], first.name), carried({}))).toBe(true);
  });

  it("is only about an open tool that has another file to work on", () => {
    expect(isReplacedFile(undefined, carried({}))).toBe(false);
    expect(isReplacedFile(second, carried({ isOpen: false }))).toBe(false);
    expect(isReplacedFile(second, carried({ files: [] }))).toBe(false);
    expect(isReplacedFile(second, undefined)).toBe(false);
  });
});

describe("hasReplacedFiles", () => {
  const both = carried({ files: [first, second] });
  const held = (...files: File[]) => files.map((file) => ({ file }));

  it("notices files that were added or are no longer chosen", () => {
    expect(hasReplacedFiles(held(first), [first], both)).toBe(true);
    expect(
      hasReplacedFiles(held(first, second), [first, second], carried({})),
    ).toBe(true);
  });

  it("accepts the same files in any order", () => {
    expect(hasReplacedFiles(held(second, first), [second, first], both)).toBe(
      false,
    );
  });

  it("does not wait for a file that could not be opened", () => {
    expect(hasReplacedFiles(held(first), [first, second], both)).toBe(false);
    expect(hasReplacedFiles(held(first), [first, second], carried({}))).toBe(
      false,
    );
  });

  it("does not matter while the tool is closed or has files of its own", () => {
    expect(
      hasReplacedFiles(held(second), [second], carried({ isOpen: false })),
    ).toBe(false);
    expect(hasReplacedFiles(held(first), [first], undefined)).toBe(false);
  });
});
