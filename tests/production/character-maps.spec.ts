import { readdirSync } from "node:fs";

import { mappedPdfs, textPdf } from "./pdfs";
import { readBuild } from "./server";
import { expect, openTool, test, type Visit } from "./visit";

// Without the character maps of PDF.js, the text of such PDFs is lost without an error.
// These tests only look at the text. The fonts are not in the PDFs, so whether the page
// pictures show anything depends on the computer.

const mapName = /cmaps\/([\w-]+\.bcmap)/g;

test("the build has every character map", () => {
  const content = [...readBuild().values()].map(String).join("\n");
  const maps = new URL(
    "../../packages/pdf/node_modules/pdfjs-dist/cmaps/",
    import.meta.url,
  );

  expect(
    [...new Set([...content.matchAll(mapName)].map(([, name]) => name))].sort(),
  ).toEqual(
    readdirSync(maps)
      .filter((name) => name.endsWith(".bcmap"))
      .sort(),
  );
});

/** What Inspect PDF finds in each PDF, with the network gone after the first one. */
async function readTexts({ page, server }: Visit) {
  const texts: Record<string, string> = {};

  await page.goto(`${server.origin}/`);

  for (const { file, language } of [
    { file: textPdf("first.pdf", "Words"), language: "English" },
    ...mappedPdfs,
  ]) {
    const tool = await openTool(page, "Inspect PDF", file);

    await expect(tool.getByText(/^1 page\. /)).toBeVisible();
    texts[language] = (await tool.locator("pre").allTextContents()).join();
    server.goOffline();
  }

  return texts;
}

test("Chinese, Japanese, and Korean text is read", async ({ visit }) => {
  expect(await readTexts(await visit())).toEqual({
    English: "Words",
    ...Object.fromEntries(
      mappedPdfs.map(({ language, text }) => [language, text]),
    ),
  });
});

test("the tests notice missing character maps", async ({ visit }) => {
  let count = 0;
  const texts = await readTexts(
    await visit({
      changeFile: (_, content) =>
        content.replace(mapName, () => {
          count += 1;

          return "cmaps/missing";
        }),
    }),
  );

  expect(count).toBeGreaterThan(0);
  expect(texts.English).toBe("Words");

  // Each of the PDFs needs one. Otherwise, it would not show whether they are there.
  for (const { language, text } of mappedPdfs) {
    expect(texts[language], language).not.toContain(text);
  }
});
