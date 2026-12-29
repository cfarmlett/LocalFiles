import { describe, expect, it, vi } from "vitest";

import { getFilesToHold, type CarriedFiles } from "./carriedFiles";

const first = new File([], "first.pdf");
const second = new File([], "second.pdf");

function carried(overrides: Partial<CarriedFiles>): CarriedFiles {
  return {
    available: [first, second],
    files: [first],
    isOpen: true,
    isOpening: false,
    onRemoveFile: vi.fn(),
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
