import type { Locator, Page } from "playwright/test";

import { decoderPdf, redPdf } from "./pdfs";
import { otherSite, readBuild, readHeaders, startServer } from "./server";
import { expect, openTool, readNotes, test } from "./visit";

/** Without it, the same attempts have to succeed. Otherwise they would prove nothing. */
const withoutPolicy = { headers: {} };

// That every tool works under the policy, and breaks no rule of it, is part of the
// privacy tests, which run all of them with the headers of the build.
test("the build allows no more than the application needs", () => {
  const policy = readHeaders(readBuild())["Content-Security-Policy"] ?? "";

  // Whoever changes this also has to change the reasons for it, in
  // docs/security/content-security-policy.md.
  expect(
    Object.fromEntries(
      policy.split(";").map((directive) => {
        const [name, ...sources] = directive.trim().split(/\s+/);

        return [name, sources];
      }),
    ),
  ).toEqual({
    "base-uri": ["'none'"],
    "default-src": ["'none'"],
    "form-action": ["'none'"],
    "frame-ancestors": ["'none'"],
    "script-src": ["'self'", "'wasm-unsafe-eval'"],
    "style-src": ["'self'"],
    "worker-src": ["blob:"],
  });
});

type Attempt = Readonly<{
  label: string;
  /** Uses `url`, an address of the site itself, or `other`, one of another site. */
  code: string;
  /** What is in the page if it worked. Without it, the server has to get a request. */
  effect?: string;
}>;

const add = (tag: string, entries: string) =>
  `document.body.append(Object.assign(document.createElement("${tag}"), { ${entries} }))`;
const inWorker = (code: string) =>
  `new Worker(URL.createObjectURL(new Blob([${code}], { type: "text/javascript" })))`;

const attempts: readonly Attempt[] = [
  { code: "fetch(url)", label: "a request to the site itself" },
  { code: "fetch(other)", label: "a request to another site" },
  {
    code: inWorker("`fetch(${JSON.stringify(url)})`"),
    label: "a request to the site itself from a worker",
  },
  {
    code: inWorker("`fetch(${JSON.stringify(other)})`"),
    label: "a request to another site from a worker",
  },
  {
    code: inWorker("`importScripts(${JSON.stringify(other)})`"),
    label: "a script of another site in a worker",
  },
  { code: "navigator.sendBeacon(url, 'x')", label: "a beacon" },
  {
    code: "new WebSocket(url.replace('http', 'ws'))",
    label: "a web socket",
  },
  { code: "new EventSource(url)", label: "an event stream" },
  { code: "new Image().src = url", label: "a picture of the site" },
  { code: "new Image().src = other", label: "a picture of another site" },
  { code: "new Audio(url).load()", label: "a sound" },
  {
    code: "new FontFace('test', `url(${url})`).load()",
    label: "a font",
  },
  { code: add("script", "src: other"), label: "a script of another site" },
  {
    code: add("link", "href: other, rel: 'stylesheet'"),
    label: "a style sheet of another site",
  },
  { code: add("iframe", "src: url"), label: "a frame with the site itself" },
  { code: add("iframe", "src: other"), label: "a frame with another site" },
  {
    code: add("object", "data: other, type: 'text/html'"),
    label: "an embedded object",
  },
  { code: "new Worker(url)", label: "a worker that is a file" },
  {
    code: `${add("form", "action: url, method: 'post'")}; document.forms[0].submit()`,
    label: "a form",
  },
  {
    code: add("script", "text: 'window.worked = true'"),
    effect: "window.worked === true",
    label: "a script in the page",
  },
  {
    code: "setTimeout('window.worked = true')",
    effect: "window.worked === true",
    label: "text as a script",
  },
  {
    code: add("style", "textContent: 'body { min-width: 1234px }'"),
    effect: "getComputedStyle(document.body).minWidth === '1234px'",
    label: "a style in the page",
  },
  {
    code: "document.head.append(Object.assign(document.createElement('base'), { href: other }))",
    effect: "document.baseURI.includes('elsewhere')",
    label: "another base for addresses",
  },
];

for (const policy of ["with", "without"] as const) {
  test(`${policy} the policy, what the application does not need is ${policy === "with" ? "blocked" : "possible"}`, async ({
    visit,
  }) => {
    test.slow();

    const { context, server } = await visit(
      policy === "with" ? undefined : withoutPolicy,
    );
    const results: Record<string, boolean> = {};

    for (const [index, { code, effect, label }] of attempts.entries()) {
      const page = await context.newPage();
      const path = `/attempt-${index}`;
      const hasWorked = async () =>
        effect === undefined
          ? server.requests.some(({ url }) => url.includes(path)) ||
            // Of a web socket, a proxy can see only the host.
            (label === "a web socket" &&
              server.requests.some(({ method }) => method === "CONNECT"))
          : page.evaluate<boolean>(effect);

      await page.goto(`${server.origin}/`);
      // As a part of the page, and not as a tool of the developer, which may do more.
      await page.evaluate(
        ({ code, otherSite, path }) => {
          const run = new Function("url", "other", code);

          setTimeout(() =>
            run(window.location.origin + path, otherSite + path),
          );
        },
        { code, otherSite, path },
      );

      if (policy === "with") {
        await page.waitForTimeout(250);
      } else {
        await expect.poll(hasWorked, { message: label }).toBe(true);
      }

      results[label] = await hasWorked();
      await page.close();
    }

    expect(results).toEqual(
      Object.fromEntries(
        attempts.map(({ label }) => [label, policy === "without"]),
      ),
    );
  });
}

for (const policy of ["with", "without"] as const) {
  test(`${policy} the policy, another site can${policy === "with" ? "not" : ""} show the application in a frame`, async ({
    visit,
  }) => {
    const { page, server } = await visit({
      ...(policy === "with" ? undefined : withoutPolicy),
      otherPage: '<iframe src="{origin}/"></iframe>',
    });
    const application = page
      .frameLocator("iframe")
      .getByRole("link", { name: "LocalFiles.org" });

    await page.goto(`${otherSite}/`);
    // The browser has to ask for it to see whether it may show it.
    await expect
      .poll(() =>
        server.requests.some(({ url }) => url === `${server.origin}/`),
      )
      .toBe(true);

    if (policy === "with") {
      await page.waitForTimeout(500);
      await expect(application).toHaveCount(0);
    } else {
      await expect(application).toBeVisible();
    }
  });
}

/** The colors in the middle of the upper, middle, and lower part of a page picture. */
const readColors = (canvas: Locator) =>
  canvas.evaluate((element) => {
    const { height, width } = element as HTMLCanvasElement;
    const context = (element as HTMLCanvasElement).getContext("2d")!;

    return [1 / 8, 3 / 8, 0.72].map(
      (part) => context.getImageData(width / 2, height * part, 1, 1).data[0],
    );
  });

test("scanned pages need WebAssembly, and only that", async ({ visit }) => {
  const show = async (policy?: string) => {
    const { page, server } = await visit(
      policy === undefined
        ? undefined
        : { headers: { "Content-Security-Policy": policy } },
    );

    await page.goto(`${server.origin}/`);

    const canvas = (await openTool(page, "Inspect PDF", decoderPdf)).locator(
      "canvas",
    );

    await expect(canvas).toHaveCount(1);

    return { colors: await readColors(canvas), notes: await readNotes(page) };
  };
  const policy = readHeaders(readBuild())["Content-Security-Policy"];

  // JBIG2, JPEG 2000, and a character of a font that comes with the application.
  expect(await show()).toEqual({ colors: [0, 128, 0], notes: [] });
  // Without it, both pictures are missing, and nothing says so.
  expect(
    (await show(policy.replace(" 'wasm-unsafe-eval'", ""))).colors,
  ).toEqual([255, 255, 0]);
});

/** The color in the middle of what the browser shows. */
async function readCenter(page: Page, reader: Page) {
  const picture = (await page.screenshot()).toString("base64");

  return reader.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(1, 1).getContext("2d")!;

    context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);

    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).join();
  }, picture);
}

test("a new PDF opens in the viewer of the browser", async ({
  browserName,
  playwright,
}) => {
  test.skip(
    browserName === "webkit",
    "Only Safari itself has a viewer. It has to be checked by hand.",
  );

  const server = await startServer();
  // The usual browsers for tests only download a PDF.
  const browser = await (browserName === "firefox"
    ? playwright.firefox.launch({
        firefoxUserPrefs: { "pdfjs.disabled": false },
      })
    : playwright.chromium.launch({ channel: "chromium" }));

  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto(`${server.origin}/`);

    const tool = await openTool(page, "Remove Metadata", redPdf);

    await tool.getByRole("button", { name: "Remove Metadata" }).click();

    const opened = context.waitForEvent("page");

    await tool.getByRole("link", { name: /^Open PDF/ }).click();

    const viewer = await opened;
    const reader = await context.newPage();

    await expect.poll(() => readCenter(viewer, reader)).toBe("255,0,0");
    expect(viewer.url()).toMatch(/^blob:/);
  } finally {
    await browser.close();
    await server.close();
  }
});
