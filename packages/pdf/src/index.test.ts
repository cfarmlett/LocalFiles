import { describe, expect, it } from "vitest";
import { PDFDocument, degrees } from "pdf-lib";

import {
  LocalPdfAdapter,
  PdfProcessingError,
  StubLocalPdfAdapter,
  type PdfAdapter,
  type PdfDocumentMetadata,
} from "./index";
import {
  createPdf as createPdfFromObjects,
  readRawContent,
  threePages,
  type PdfObjects,
} from "./testing/markedPdf";

async function createPdf(pageCount: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();

  for (let index = 0; index < pageCount; index += 1) {
    document.addPage();
  }

  return document.save();
}

async function createPdfWithMetadata(): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
  document.addPage([200, 300]);
  document.addPage([400, 500]).setRotation(degrees(90));
  document.setTitle("Private Title");
  document.setAuthor("Private Author");
  document.setSubject("Private Subject");
  document.setKeywords(["private", "local"]);
  document.setCreator("Private Creator");
  document.setProducer("Private Producer");
  document.setCreationDate(new Date("2025-01-02T03:04:05.000Z"));
  document.setModificationDate(new Date("2025-02-03T04:05:06.000Z"));

  return document.save();
}

async function readPageSizes(
  documentBytes: Uint8Array,
): Promise<readonly (readonly [number, number])[]> {
  const document = await PDFDocument.load(documentBytes);

  return document.getPages().map((page) => {
    const size = page.getSize();

    return [size.width, size.height] as const;
  });
}

/** A document with these fields, as text or as references to the other objects. */
const createPdfWithInfo = (
  info: string,
  objects: PdfObjects = {},
  catalogEntries = "",
) => {
  const pdf = createPdfFromObjects({
    ...threePages({}, {}, catalogEntries),
    30: `<< ${info} >>`,
    ...objects,
  });

  return new Uint8Array(
    Buffer.from(
      Buffer.from(pdf)
        .toString("latin1")
        .replace("/Root 1 0 R", "/Root 1 0 R /Info 30 0 R"),
      "latin1",
    ),
  );
};

const invalidPdfBytes = new Uint8Array([37, 80, 68, 70, 45]);

describe("LocalPdfAdapter", () => {
  it("reads page count metadata locally", async () => {
    const adapter = new LocalPdfAdapter();
    const metadata = await adapter.readMetadata(await createPdf(2));

    expect(metadata.pageCount).toBe(2);
  });

  it("does not add metadata while reading documents without metadata", async () => {
    const document = await PDFDocument.create({ updateMetadata: false });
    document.addPage();

    const adapter = new LocalPdfAdapter();
    const metadata = await adapter.readMetadata(await document.save());

    expect(metadata).toMatchObject({
      pageCount: 1,
    });
    expect(metadata.title).toBeUndefined();
    expect(metadata.author).toBeUndefined();
    expect(metadata.subject).toBeUndefined();
    expect(metadata.keywords).toBeUndefined();
    expect(metadata.creator).toBeUndefined();
    expect(metadata.producer).toBeUndefined();
    expect(metadata.createdAt).toBeUndefined();
    expect(metadata.modifiedAt).toBeUndefined();
  });

  it("merges PDFs in request order", async () => {
    const adapter = new LocalPdfAdapter();
    const first = await createPdf(1);
    const second = await createPdf(2);
    const merged = await adapter.merge({ documents: [second, first] });
    const metadata = await adapter.readMetadata(merged);

    expect(metadata.pageCount).toBe(3);
  });

  it("splits PDFs into one output per requested range", async () => {
    const adapter = new LocalPdfAdapter();
    const outputs = await adapter.split({
      document: await createPdf(4),
      ranges: [
        { start: 1, end: 1 },
        { start: 2, end: 4 },
      ],
    });

    await expect(adapter.readMetadata(outputs[0])).resolves.toMatchObject({
      pageCount: 1,
    });
    await expect(adapter.readMetadata(outputs[1])).resolves.toMatchObject({
      pageCount: 3,
    });
  });

  it("removes standard PDF metadata while preserving pages", async () => {
    const adapter = new LocalPdfAdapter();
    const output = await adapter.removeMetadata({
      document: await createPdfWithMetadata(),
    });
    const metadata = await adapter.readMetadata(output);

    expect(metadata).toMatchObject({
      pageCount: 2,
    });
    expect(metadata.title).toBeUndefined();
    expect(metadata.author).toBeUndefined();
    expect(metadata.subject).toBeUndefined();
    expect(metadata.keywords).toBeUndefined();
    expect(metadata.creator).toBeUndefined();
    expect(metadata.producer).toBeUndefined();
    expect(metadata.createdAt).toBeUndefined();
    expect(metadata.modifiedAt).toBeUndefined();
    await expect(readPageSizes(output)).resolves.toEqual([
      [200, 300],
      [400, 500],
    ]);
  });

  describe("removes metadata that is in objects of its own", () => {
    const adapter = new LocalPdfAdapter();
    /** Everything in the new file, with all of its objects decompressed. */
    const removeAndRead = async (document: Uint8Array) =>
      readRawContent(await adapter.removeMetadata({ document }));

    it("also when fields share them", async () => {
      const content = await removeAndRead(
        createPdfWithInfo(
          "/Author 31 0 R /Creator 31 0 R /Title 32 0 R /CreationDate 33 0 R /Company 34 0 R",
          {
            31: "(value-1)",
            32: "<76616C75652D32>",
            33: "(D:20250102030405Z)",
            34: "(custom)",
          },
        ),
      );

      expect(content).not.toMatch(/value-1|76616C75652D32|D:2025/i);
      // Only the common fields are removed, and the pages stay.
      expect(content).toContain("(custom)");
      expect(content).toContain("(body-3)");
    });

    it("but not what the rest of the document uses as well", async () => {
      const content = await removeAndRead(
        createPdfWithInfo(
          "/Author 31 0 R /Title 32 0 R /Subject 11 0 R /Keywords 35 0 R",
          {
            31: "(value-1)",
            32: "(value-2)",
            33: "<< /Type /Outlines /First 34 0 R /Last 34 0 R /Count 1 >>",
            34: "<< /Title 32 0 R /Parent 33 0 R /Dest [11 0 R /Fit] >>",
            // Refers to itself, and to an object that pdf-lib cannot parse.
            35: "[35 0 R 36 0 R (value-3)]",
            36: "(value-4)",
            37: "<< /Broken 36 0 R",
          },
          "/Outlines 33 0 R",
        ),
      );

      expect(content).not.toMatch(/value-[13]/);
      expect(content).toContain("(value-2)");
      expect(content).toContain("(value-4)");
      expect(content).toContain("(body-1)");
    });

    it("and fields whose name is written with codes", async () => {
      const content = await removeAndRead(
        createPdfWithInfo("/Auth#6fr (value-1) /#54itle 31 0 R", {
          31: "(value-2)",
        }),
      );

      expect(content).not.toMatch(/value-/);
    });
  });

  describe("reads metadata field by field", () => {
    const adapter = new LocalPdfAdapter();

    it.each([
      ["a date with month 0", "(D:20260000000000)"],
      ["February 30", "(D:20260230)"],
      ["February 29 in a year without it", "(D:20260229120000Z)"],
      ["February 29 in 1900", "(D:19000229)"],
      ["April 31", "(D:20260431120000Z)"],
      ["a date with day 0", "(D:20260100)"],
      ["a date with day 32", "(D:20260132)"],
      ["a date with month 13", "(D:202613)"],
      ["a time with hour 24", "(D:20260101240000Z)"],
      ["a time with minute 60", "(D:202601012360)"],
      ["a time with second 60", "(D:20260101235960Z)"],
      ["an offset of 24 hours", "(D:20260101000000+24'00')"],
      ["an offset with minute 60", "(D:20260101000000-07'60')"],
      ["February 30 as codes", "<443A3230323630323330>"],
      [
        "February 30 as Unicode",
        "<FEFF0044003A00320030003200360030003200330030>",
      ],
      ["a date in words", "(yesterday)"],
      ["an empty date", "()"],
      ["a number", "42"],
      ["a name", "/Today"],
      ["a list", "[(D:20260102030405Z)]"],
    ])("and says that one cannot be read: %s", async (_, date) => {
      const metadata = await adapter.readMetadata(
        createPdfWithInfo(
          `/Title (Plan) /CreationDate ${date} /ModDate (D:20260102030405Z)`,
        ),
      );

      expect(metadata).toMatchObject({
        modifiedAt: new Date("2026-01-02T03:04:05Z"),
        pageCount: 3,
        title: "Plan",
        unreadableFields: ["createdAt"],
      });
      expect(metadata.createdAt).toBeUndefined();
    });

    it.each([
      ["D:2026", "2026-01-01T00:00:00Z"],
      ["D:202602", "2026-02-01T00:00:00Z"],
      ["D:20260228", "2026-02-28T00:00:00Z"],
      ["D:20240229", "2024-02-29T00:00:00Z"],
      ["D:20000229", "2000-02-29T00:00:00Z"],
      ["D:00040229", "0004-02-29T00:00:00Z"],
      ["D:2026123123", "2026-12-31T23:00:00Z"],
      ["D:202612312359", "2026-12-31T23:59:00Z"],
      ["D:20261231235959", "2026-12-31T23:59:59Z"],
      ["D:20261231235959Z", "2026-12-31T23:59:59Z"],
      ["D:20261231235959Z00'00'", "2026-12-31T23:59:59Z"],
      ["D:20260430120000+05'30'", "2026-04-30T06:30:00Z"],
      ["D:20260430120000-07'00", "2026-04-30T19:00:00Z"],
      ["D:20260430120000-07", "2026-04-30T19:00:00Z"],
      ["D:2026+01'00'", "2025-12-31T23:00:00Z"],
    ])("and reads the date %s", async (date, expected) => {
      const metadata = await adapter.readMetadata(
        createPdfWithInfo(`/CreationDate (${date}) /ModDate (${date})`),
      );

      expect(metadata.createdAt).toEqual(new Date(expected));
      expect(metadata.modifiedAt).toEqual(new Date(expected));
      expect(metadata.unreadableFields).toBeUndefined();
    });

    it("and does not refuse a document whose title is not text", async () => {
      await expect(
        adapter.readMetadata(createPdfWithInfo("/Title 42 /Author (A)")),
      ).resolves.toMatchObject({ author: "A", unreadableFields: ["title"] });
    });

    it("and does not mention unreadable fields if there are none", async () => {
      await expect(
        adapter.readMetadata(createPdfWithInfo("/Title null")),
      ).resolves.not.toHaveProperty("unreadableFields");
    });
  });

  it("handles metadata removal for documents without removable metadata", async () => {
    const document = await PDFDocument.create({ updateMetadata: false });
    document.addPage([200, 300]);

    const adapter = new LocalPdfAdapter();
    const output = await adapter.removeMetadata({
      document: await document.save(),
    });
    const metadata = await adapter.readMetadata(output);

    expect(metadata).toMatchObject({
      pageCount: 1,
    });
    expect(metadata.title).toBeUndefined();
    expect(metadata.author).toBeUndefined();
    expect(metadata.subject).toBeUndefined();
    expect(metadata.keywords).toBeUndefined();
    expect(metadata.creator).toBeUndefined();
    expect(metadata.producer).toBeUndefined();
    expect(metadata.createdAt).toBeUndefined();
    expect(metadata.modifiedAt).toBeUndefined();
    await expect(readPageSizes(output)).resolves.toEqual([[200, 300]]);
  });

  it("rejects split ranges outside the document bounds", async () => {
    const adapter = new LocalPdfAdapter();

    await expect(
      adapter.split({
        document: await createPdf(2),
        ranges: [{ start: 1, end: 3 }],
      }),
    ).rejects.toMatchObject({
      code: "invalid-page-range",
      message: "Page range end must be less than or equal to page count (2).",
    });
  });

  it("rejects non-PDF bytes before parsing", async () => {
    const adapter = new LocalPdfAdapter();

    await expect(
      adapter.readMetadata(new Uint8Array([1, 2, 3])),
    ).rejects.toMatchObject({
      code: "invalid-document",
      message: "Only PDF files can be processed.",
    });
  });

  it("maps corrupted PDFs to a stable processing error", async () => {
    const adapter = new LocalPdfAdapter();

    await expect(adapter.readMetadata(invalidPdfBytes)).rejects.toMatchObject({
      code: "invalid-document",
      message: "The PDF could not be read. It may be corrupted or unsupported.",
    });
  });
});

describe("StubLocalPdfAdapter", () => {
  it("can be used through the PdfAdapter interface", () => {
    const adapter: PdfAdapter = new StubLocalPdfAdapter();

    expect(adapter.name).toBe("stub-local-pdf-adapter");
    expect(typeof adapter.readMetadata).toBe("function");
    expect(typeof adapter.split).toBe("function");
    expect(typeof adapter.merge).toBe("function");
    expect(typeof adapter.removeMetadata).toBe("function");
  });

  it("exposes a metadata shape for future adapters", () => {
    const metadata: PdfDocumentMetadata = {
      pageCount: 3,
      title: "Local sample",
    };

    expect(metadata).toEqual({
      pageCount: 3,
      title: "Local sample",
    });
  });

  it("rejects empty documents before attempting metadata processing", async () => {
    const adapter = new StubLocalPdfAdapter();

    await expect(adapter.readMetadata(new Uint8Array())).rejects.toMatchObject({
      name: "PdfProcessingError",
      code: "invalid-document",
      message: "PDF document bytes must be a non-empty Uint8Array.",
    });
  });

  it("reports metadata as an unsupported operation for valid bytes", async () => {
    const adapter = new StubLocalPdfAdapter();

    await expect(
      adapter.readMetadata(await createPdf(1)),
    ).rejects.toMatchObject({
      code: "unsupported-operation",
      message: "Reading PDF metadata is not implemented yet.",
    });
  });

  it("validates split ranges before reporting unsupported processing", async () => {
    const adapter = new StubLocalPdfAdapter();
    const samplePdfBytes = await createPdf(1);

    await expect(
      adapter.split(null as unknown as Parameters<PdfAdapter["split"]>[0]),
    ).rejects.toMatchObject({
      code: "invalid-document",
      message: "PDF split request must be an object.",
    });

    await expect(
      adapter.split({
        document: samplePdfBytes,
        ranges: [{ start: 2, end: 1 }],
      }),
    ).rejects.toMatchObject({
      code: "invalid-page-range",
      message: "Page ranges must use positive one-based start and end values.",
    });

    await expect(
      adapter.split({
        document: samplePdfBytes,
        ranges: [{ start: 1, end: 2 }],
      }),
    ).rejects.toMatchObject({
      code: "unsupported-operation",
      message: "Splitting PDFs is not implemented yet.",
    });
  });

  it("validates merge inputs before reporting unsupported processing", async () => {
    const adapter = new StubLocalPdfAdapter();

    await expect(
      adapter.merge(null as unknown as Parameters<PdfAdapter["merge"]>[0]),
    ).rejects.toMatchObject({
      code: "invalid-document",
      message: "PDF merge request must be an object.",
    });

    await expect(adapter.merge({ documents: [] })).rejects.toMatchObject({
      code: "invalid-document",
      message: "At least one PDF document is required.",
    });

    await expect(
      adapter.merge({ documents: [await createPdf(1), await createPdf(1)] }),
    ).rejects.toMatchObject({
      code: "unsupported-operation",
      message: "Merging PDFs is not implemented yet.",
    });
  });

  it("validates remove metadata inputs before reporting unsupported processing", async () => {
    const adapter = new StubLocalPdfAdapter();

    await expect(
      adapter.removeMetadata(
        null as unknown as Parameters<PdfAdapter["removeMetadata"]>[0],
      ),
    ).rejects.toMatchObject({
      code: "invalid-document",
      message: "PDF remove metadata request must be an object.",
    });

    await expect(
      adapter.removeMetadata({
        document: await createPdf(1),
      }),
    ).rejects.toMatchObject({
      code: "unsupported-operation",
      message: "Removing PDF metadata is not implemented yet.",
    });
  });
});

describe("PdfProcessingError", () => {
  it("carries a stable processing error code", () => {
    const error = new PdfProcessingError(
      "processing-failed",
      "Processing failed.",
    );

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("PdfProcessingError");
    expect(error.code).toBe("processing-failed");
    expect(error.message).toBe("Processing failed.");
  });
});
