import { randomUUID } from "node:crypto";

import type { Page } from "playwright/test";

import { marker } from "./pdfs";
import { readBuild, type SeenRequest } from "./server";
import { readNotes, type Visit } from "./visit";

/** Without the part of the name that changes with the content. */
const toStableName = (path: string) =>
  path.replace(/^\/assets\/([A-Za-z]+)-[\w-]{8}(\.\w+)$/, "$1$2");

/** Requested when the site is opened, before there is any document. */
const startFiles = ["/", "index.css", "index.js"];

/**
 * What can follow the path "/" in the address: the sections of the application, and those of
 * earlier tools, which still lead to a new one.
 */
export const sections = [
  ...["home", "organize", "split", "merge", "metadata", "inspect"],
  ...["redact", "privacy", "delete", "reorder", "rotate"],
];

/** The marker, as it is and in the usual ways to write it in an address or a header. */
const markerForms = [
  marker,
  Buffer.from(marker).toString("hex"),
  // Base64 depends on what comes before. Its first and last letters depend on neighbors.
  ...[0, 1, 2].map((offset) =>
    Buffer.from(`${" ".repeat(offset)}${marker}`)
      .toString("base64")
      .slice(offset === 0 ? 0 : offset + 1, -4),
  ),
].map((form) => form.toLowerCase());

const hasMarker = (text: string) =>
  markerForms.some((form) => text.toLowerCase().includes(form));

/** Time for what is sent after a delay, or only once nobody is waiting any more. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

/**
 * What the page sent, kept, or tried to do, other than loading the named files of the
 * build, each one once. The list of files is exact: a request to the site itself is as
 * much of a problem as one to another site.
 *
 * Much of what tracks people happens when they leave. So this leaves the page, and then
 * looks again at all that outlives it. At last, it goes back, because only the history of
 * the browser has an address that was changed on leaving.
 */
export async function findPrivacyProblems(
  { addresses, context, page, server }: Visit,
  engine: readonly string[],
): Promise<readonly string[]> {
  await settle();

  const problems = [
    ...(await readNotes(page)),
    // It goes into the history of the browser, as the address does.
    ...((await page.title()) === "LocalFiles.org" ? [] : ["title"]),
    ...(await readKept()),
  ];
  // A page of the same site has the same storage. This one has no code, and only this
  // test knows its address.
  const emptyPage = `${server.origin}/${randomUUID()}`;

  await page.goto(emptyPage);
  await settle();
  problems.push(...(await readKept()));

  // Going back loads the application again, which is not part of what is examined.
  const requests = server.requests.filter(({ url }) => url !== emptyPage);

  await page.goBack();
  problems.push(...(await readKept()));

  return [
    ...new Set([
      ...problems,
      ...addresses
        .filter(
          (address) =>
            address !== emptyPage && !isExpectedAddress(address, server.origin),
        )
        .map((address) => `address: ${address}`),
    ]),
    ...findUnexpectedRequests(requests, server.origin, [
      ...startFiles,
      ...engine,
    ]),
  ];

  async function readKept(): Promise<readonly string[]> {
    return [
      ...(await readStorage(page)),
      ...(await context.cookies()).map(({ name }) => `cookie: ${name}`),
    ];
  }
}

/** Only the start page, with nothing but the name of a section. */
const isExpectedAddress = (address: string, origin: string) =>
  ["", "#", ...sections.map((id) => `#${id}`)].some(
    (section) => address === `${origin}/${section}`,
  );

export function findUnexpectedRequests(
  requests: readonly SeenRequest[],
  origin: string,
  files: readonly string[],
): readonly string[] {
  const build = readBuild();
  const missing = new Set(files);
  const problems: string[] = [];

  for (const { body, headers, method, url } of requests) {
    const path = url.startsWith(`${origin}/`) ? url.slice(origin.length) : url;
    const file = toStableName(path);
    const isExpected =
      method === "GET" &&
      body.length === 0 &&
      (path === "/" || build.has(path)) &&
      // Each one once, as a repeated request can also say something.
      missing.delete(file);

    if (!isExpected) {
      problems.push(`request: ${method} ${path}`);
    }

    for (const [name, value] of Object.entries(headers)) {
      if (
        name === "cookie" ||
        hasMarker(`${name}: ${String(value)}`) ||
        (name === "referer" &&
          value !== `${origin}/` &&
          !isStyleOrScript(value))
      ) {
        problems.push(`header: ${name}`);
      }
    }
  }

  return [
    ...problems,
    ...[...missing].map((file) => `never requested: ${file}`),
  ];

  /** One file of the build can load another one. */
  function isStyleOrScript(referer: string | string[] | undefined): boolean {
    return build.has(String(referer).slice(origin.length));
  }
}

/** Names of everything that outlives the page. */
function readStorage(page: Page): Promise<readonly string[]> {
  return page.evaluate(async () => {
    const list = async (
      kind: string,
      read: () => Promise<readonly string[]> | readonly string[],
    ) => {
      try {
        return (await read()).map((name) => `${kind}: ${name}`);
      } catch (error) {
        // Without the feature, nothing can be stored in it.
        return error instanceof TypeError ||
          (error instanceof DOMException && error.name === "SecurityError")
          ? []
          : [`${kind}: cannot be read: ${String(error)}`];
      }
    };
    const readFiles = async () => {
      const names: string[] = [];
      const directory =
        (await navigator.storage.getDirectory()) as unknown as Readonly<{
          keys(): AsyncIterable<string>;
        }>;

      for await (const name of directory.keys()) {
        names.push(name);
      }

      return names;
    };

    return (
      await Promise.all([
        list("local storage", () => Object.keys(localStorage)),
        list("session storage", () => Object.keys(sessionStorage)),
        list("database", async () =>
          (await indexedDB.databases()).map(({ name }) => name ?? ""),
        ),
        list("cache", () => caches.keys()),
        list("private file", readFiles),
        list("service worker", async () =>
          (await navigator.serviceWorker.getRegistrations()).map(
            ({ scope }) => scope,
          ),
        ),
        list("window name", () => (window.name === "" ? [] : [window.name])),
        list("history state", () =>
          history.state === null ? [] : [JSON.stringify(history.state)],
        ),
      ])
    ).flat();
  });
}
