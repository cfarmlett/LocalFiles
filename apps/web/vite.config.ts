import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { defineConfig, type Plugin } from "vite";

const licenseFile = "third-party-licenses.txt";

/** Parts of PDF.js in the app that have licenses of their own. */
const pdfJsLicenses = [
  "standard_fonts/LICENSE_FOXIT",
  "wasm/LICENSE_JBIG2",
  "wasm/LICENSE_OPENJPEG",
  "wasm/LICENSE_PDFJS_JBIG2",
  "wasm/LICENSE_PDFJS_OPENJPEG",
];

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
          ...pdfJsLicenses.map(
            (path) =>
              `\n## pdfjs-dist: ${path}\n\n${readFileSync(join(pdfJs, path), "utf8").trim()}\n`,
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
