import { describe, expect, it } from "vitest";

import {
  createSplitZipFilename,
  createZipArchive,
  ZipArchiveError,
} from "./splitZip";
import type { SplitOutput } from "./splitWorkflow";

const textDecoder = new TextDecoder();

describe("createSplitZipFilename", () => {
  it("adds the split suffix before the ZIP extension", () => {
    expect(createSplitZipFilename("contract.pdf")).toBe("contract-split.zip");
    expect(createSplitZipFilename("my.document.pdf")).toBe(
      "my.document-split.zip",
    );
  });
});

describe("createZipArchive", () => {
  it("stores split outputs in order with their original filenames and bytes", () => {
    const outputs: readonly SplitOutput[] = [
      {
        bytes: new Uint8Array([1, 2, 3]),
        filename: "page-01.pdf",
        range: { start: 1, end: 1 },
      },
      {
        bytes: new Uint8Array([0, 4, 255, 6, 0]).subarray(1, 4),
        filename: "page-02.pdf",
        range: { start: 2, end: 2 },
      },
    ];

    const archive = createZipArchive(outputs);
    const view = new DataView(archive.buffer);
    let offset = 0;

    for (const output of outputs) {
      expect(view.getUint32(offset, true)).toBe(0x04034b50);
      const size = view.getUint32(offset + 18, true);
      const nameStart = offset + 30;
      const nameEnd = nameStart + view.getUint16(offset + 26, true);
      const dataStart = nameEnd + view.getUint16(offset + 28, true);

      expect(textDecoder.decode(archive.subarray(nameStart, nameEnd))).toBe(
        output.filename,
      );
      offset = dataStart + size;
      expect(archive.subarray(dataStart, offset)).toEqual(output.bytes);
    }

    expect(view.getUint32(offset, true)).toBe(0x02014b50);
  });

  it("creates a local ZIP archive containing generated split PDFs", () => {
    const archive = createZipArchive([
      { filename: "page-1.pdf", bytes: new Uint8Array([1, 2, 3]) },
      { filename: "page-2.pdf", bytes: new Uint8Array([4, 5]) },
    ]);
    const contents = textDecoder.decode(archive);

    expect(archive[0]).toBe(0x50);
    expect(archive[1]).toBe(0x4b);
    expect(contents).toContain("page-1.pdf");
    expect(contents).toContain("page-2.pdf");
    expect(readEndOfCentralDirectory(archive)).toMatchObject({
      centralDirectoryEntries: 2,
    });
  });

  it("rejects empty archives", () => {
    expect(() => createZipArchive([])).toThrow(
      "Create split PDFs before downloading a ZIP.",
    );
  });

  it("rejects archives that exceed the ZIP32 entry count limit", () => {
    expect(() =>
      createZipArchive(
        [
          { filename: "page-1.pdf", bytes: new Uint8Array([1]) },
          { filename: "page-2.pdf", bytes: new Uint8Array([2]) },
        ],
        {
          maxEntryCount: 1,
          maxFieldLength: 0xffff,
          maxFieldValue: 0xffffffff,
        },
      ),
    ).toThrow(ZipArchiveError);
  });

  it("rejects entries that exceed ZIP32 field limits", () => {
    expect(() =>
      createZipArchive(
        [{ filename: "long-name.pdf", bytes: new Uint8Array([1]) }],
        {
          maxEntryCount: 0xffff,
          maxFieldLength: 4,
          maxFieldValue: 0xffffffff,
        },
      ),
    ).toThrow("ZIP export exceeds supported ZIP32 filename length limits.");

    expect(() =>
      createZipArchive(
        [{ filename: "page-1.pdf", bytes: new Uint8Array([1, 2]) }],
        {
          maxEntryCount: 0xffff,
          maxFieldLength: 0xffff,
          maxFieldValue: 1,
        },
      ),
    ).toThrow("ZIP export exceeds supported ZIP32 entry size limits.");
  });

  it("rejects central directory and archive offsets that exceed ZIP32 limits", () => {
    expect(() =>
      createZipArchive(
        [
          { filename: "a.pdf", bytes: new Uint8Array() },
          { filename: "b.pdf", bytes: new Uint8Array() },
        ],
        {
          maxEntryCount: 0xffff,
          maxFieldLength: 0xffff,
          maxFieldValue: 32,
        },
      ),
    ).toThrow("ZIP export exceeds supported ZIP32 archive offset limits.");

    expect(() =>
      createZipArchive(
        [
          { filename: "a.pdf", bytes: new Uint8Array() },
          { filename: "b.pdf", bytes: new Uint8Array() },
        ],
        {
          maxEntryCount: 0xffff,
          maxFieldLength: 0xffff,
          maxFieldValue: 90,
        },
      ),
    ).toThrow(
      "ZIP export exceeds supported ZIP32 central directory size limits.",
    );
  });
});

function readEndOfCentralDirectory(archive: Uint8Array) {
  const view = new DataView(archive.buffer);
  const offset = archive.byteLength - 22;

  expect(view.getUint32(offset, true)).toBe(0x06054b50);

  return {
    centralDirectoryEntries: view.getUint16(offset + 10, true),
  };
}
