import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { defineConfig, type Plugin } from "vite";

const licenseFile = "third-party-licenses.txt";

/** Parts of PDF.js in the app that have licenses of their own. */
const pdfJsLicenses = [
  "cmaps/LICENSE",
  "standard_fonts/LICENSE_FOXIT",
  "wasm/LICENSE_JBIG2",
  "wasm/LICENSE_OPENJPEG",
  "wasm/LICENSE_PDFJS_JBIG2",
  "wasm/LICENSE_PDFJS_OPENJPEG",
];

/**
 * PDF.js contains core-js, but not its license. This is the one of the version named
 * in `legacy/build/pdf.mjs`, and needs a check when PDF.js is updated.
 */
const coreJsLicense = {
  file: new URL("licenses/core-js.txt", import.meta.url),
  title: "core-js - 3.51.0 (MIT), part of pdfjs-dist",
};

/** Adds what Vite does not find, as it looks for one license per package. */
function includePdfJsLicenses(): Plugin {
  return {
    apply: "build",
    generateBundle: {
      handler(_, bundle) {
        const licenses = bundle[licenseFile];

        if (licenses?.type !== "asset") {
          this.error(`${licenseFile} was not created.`);
        }

        const pdfPackage = createRequire(
          new URL("../../packages/pdf/package.json", import.meta.url),
        );
        const pdfJs = dirname(pdfPackage.resolve("pdfjs-dist/package.json"));

        licenses.source = [
          licenses.source,
          ...[
            coreJsLicense,
            ...pdfJsLicenses.map((path) => ({
              file: join(pdfJs, path),
              title: `pdfjs-dist: ${path}`,
            })),
          ].map(
            ({ file, title }) =>
              `\n## ${title}\n\n${readFileSync(file, "utf8").trim()}\n`,
          ),
        ].join("");
      },
      order: "post",
    },
    name: "include-pdfjs-licenses",
  };
}

export default defineConfig({
  build: {
    license: { fileName: licenseFile },
  },
  plugins: [includePdfJsLicenses()],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
});
