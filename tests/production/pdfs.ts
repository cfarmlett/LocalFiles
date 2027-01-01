/** PDF source text by object number. A stream is its dictionary and content. */
type PdfObjects = Record<number, string | readonly [string, string]>;

/** In everything that a request must not contain: names, text, and metadata. */
export const marker = "confidential";

function createPdf(objects: PdfObjects, trailer = ""): Buffer {
  const body = Object.entries(objects).map(([number, object]) => {
    const text =
      typeof object === "string"
        ? object
        : `<< ${object[0]} /Length ${object[1].length} >>\nstream\n${object[1]}\nendstream`;

    return `${number} 0 obj\n${text}\nendobj\n`;
  });

  return Buffer.from(
    `%PDF-1.7\n${body.join("")}trailer\n<< /Root 1 0 R ${trailer} >>\n%%EOF\n`,
    "latin1",
  );
}

const toFile = (name: string, objects: PdfObjects, trailer?: string) => ({
  buffer: createPdf(objects, trailer),
  mimeType: "application/pdf",
  name,
});

export type TestFile = ReturnType<typeof toFile>;

const helvetica = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

/**
 * Pages with the given commands, as objects 11, 13, and so on. They share their
 * resources, as in many PDFs.
 */
function pages(
  commands: readonly string[],
  {
    catalog = "",
    font = helvetica,
    objects = {},
    resources = "",
  }: Readonly<{
    catalog?: string;
    font?: string;
    objects?: PdfObjects;
    resources?: string;
  }> = {},
): PdfObjects {
  const refs = commands.map((_, index) => 11 + index * 2);

  return {
    1: `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    2: `<< /Type /Pages /Count ${commands.length} /Kids [${refs.map((ref) => `${ref} 0 R`).join(" ")}]
      /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> ${resources} >> >>`,
    3: font,
    ...Object.fromEntries(
      commands.flatMap((command, index) => [
        [
          refs[index],
          `<< /Type /Page /Parent 2 0 R /Contents ${refs[index] + 1} 0 R >>`,
        ],
        [refs[index] + 1, ["", command]],
      ]),
    ),
    ...objects,
  };
}

const write = (text: string) => `BT /F1 14 Tf 30 350 Td ${text} Tj ET`;

export const textPdf = (name: string, ...lines: readonly string[]) =>
  toFile(name, pages(lines.map((line) => write(`(${line})`))));

/** Has something of every kind, and a marker in each part that could be sent. */
export const richPdf = toFile(
  `${marker}-report.pdf`,
  pages(
    ["one", "two", "three"].map((text) => write(`(${marker} page ${text})`)),
    {
      catalog: `/Metadata 71 0 R /Lang (en-GB) /OCProperties << /OCGs [91 0 R] /D << /OFF [91 0 R] >> >>
        /OpenAction << /S /JavaScript /JS (window.hasRun = true;) /Next << /S /URI /URI (https://${marker}.example/open) >> >>
        /AF [<< /Type /Filespec /F (${marker}.txt) /EF << /F 90 0 R >> >>]`,
      objects: {
        11: `<< /Type /Page /Parent 2 0 R /Contents 12 0 R /Annots [
          << /Type /Annot /Subtype /Link /Rect [0 0 99 99] /A << /S /URI /URI (https://${marker}.example/link) >> >>
          << /Type /Annot /Subtype /Text /Rect [0 0 9 9] /T (${marker} author) /Contents (${marker} comment) >>
          << /Type /Annot /Subtype /Widget /FT /Tx /T (${marker} field) /V (${marker} value) /Rect [0 0 9 9]
             /AA << /K << /S /SubmitForm /F (https://${marker}.example/form) >> >> >>] >>`,
        70: `<< /Title (${marker} title) /Author (${marker} author) >>`,
        71: [
          "/Type /Metadata /Subtype /XML",
          `<!DOCTYPE x [<!ENTITY a SYSTEM "https://${marker}.example/entity">]><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${marker}</dc:title></rdf:Description></rdf:RDF></x:xmpmeta>`,
        ],
        90: ["/Type /EmbeddedFile", `${marker} attachment`],
        91: `<< /Type /OCG /Name (${marker} layer) >>`,
      },
    },
  ),
  "/Info 70 0 R",
);

/**
 * Page 1 perhaps uses the pattern of page 2, so Split PDF and Organize Pages refuse to
 * separate them until the user confirms the risk.
 */
export const inseparablePdf = toFile(
  `${marker}-plans.pdf`,
  pages(
    [
      `q /Pattern cs 0 /P1 scn 20 20 90 50 re f Q ${write(`(${marker} page one)`)}`,
      `q /Pattern cs /P1 scn 20 20 90 50 re f Q ${write(`(${marker} page two)`)}`,
      write(`(${marker} page three)`),
    ],
    {
      objects: {
        80: [
          "/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 9 9] /XStep 9 /YStep 9 /Resources << >>",
          `1 0 0 rg 0 0 5 9 re f % ${marker} pattern`,
        ],
      },
      resources: "/Pattern << /P1 80 0 R >>",
    },
  ),
);

/** A red page, which is easy to tell from everything around it. */
export const redPdf = toFile("red.pdf", pages(["1 0 0 rg 0 0 300 400 re f"]));

const bytes = (...values: readonly number[]) => String.fromCharCode(...values);

/** JBIG2, as in many scans. It only says that the page is black, 8 by 8 pixels. */
const blackJbig2 = bytes(
  ...[0, 0, 0, 0, 0x30, 0, 1, 0, 0, 0, 19],
  ...[0, 0, 0, 8, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0],
);
/** JPEG 2000, 8 by 8 pixels. Its only packet is empty, which makes it medium gray. */
const grayJpeg2000 = bytes(
  ...[0xff, 0x4f],
  // Size, one component with 8 bits.
  ...[0xff, 0x51, 0, 41, 0, 0, 0, 0, 0, 8, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0],
  ...[0, 0, 0, 8, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 7, 1, 1],
  // One layer, no levels, blocks of 64 by 64, reversible.
  ...[0xff, 0x52, 0, 12, 0, 0, 0, 1, 0, 0, 4, 4, 0, 1],
  ...[0xff, 0x5c, 0, 4, 0x40, 0x40],
  ...[0xff, 0x90, 0, 10, 0, 0, 0, 0, 0, 15, 0, 1, 0xff, 0x93],
  ...[0, 0xff, 0xd9],
);

/**
 * Needs what PDF.js can only do with WebAssembly and with a font of its own. From top to
 * bottom, the page has a black picture, a gray one, and a black square as a character.
 */
export const decoderPdf = toFile(
  "decoders.pdf",
  pages(
    [
      `q 300 0 0 100 0 300 cm /Black Do Q q 300 0 0 100 0 200 cm /Gray Do Q
       BT /F1 300 Tf 40 0 Td (n) Tj ET`,
    ],
    {
      font: "<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>",
      objects: {
        80: [
          "/Type /XObject /Subtype /Image /Width 8 /Height 8 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /JBIG2Decode",
          blackJbig2,
        ],
        81: [
          "/Type /XObject /Subtype /Image /Width 8 /Height 8 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /JPXDecode",
          grayJpeg2000,
        ],
      },
      resources: "/XObject << /Black 80 0 R /Gray 81 0 R >>",
    },
  ),
);

/**
 * Text whose codes mean nothing without the named character map. The font is not in the
 * PDF and does not say either which characters it has, so there is no other way.
 */
function mappedPdf(
  name: string,
  encoding: string,
  ordering: string,
  codes: string,
): TestFile {
  return toFile(
    name,
    pages([write(`<${codes}>`)], {
      font: `<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /${encoding}
        /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Test
          /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 0 >>
          /FontDescriptor << /Type /FontDescriptor /FontName /Test /Flags 4
            /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200
            /CapHeight 700 /StemV 80 >> >>] >>`,
    }),
  );
}

export const mappedPdfs = [
  {
    file: mappedPdf("a.pdf", "90ms-RKSJ-H", "Japan1", "93FA967B8CEA"),
    language: "Japanese",
    text: "日本語",
  },
  {
    file: mappedPdf("b.pdf", "GBK-EUC-H", "GB1", "D6D0CEC4"),
    language: "simplified Chinese",
    text: "中文",
  },
  {
    file: mappedPdf("c.pdf", "ETen-B5-H", "CNS1", "A4A4A4E5"),
    language: "traditional Chinese",
    text: "中文",
  },
  {
    file: mappedPdf("d.pdf", "KSCms-UHC-H", "Korea1", "C7D1B1B9BEEE"),
    language: "Korean",
    text: "한국어",
  },
] as const;
