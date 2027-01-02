import { readFileSync, readdirSync } from "node:fs";
import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const buildDirectory = fileURLToPath(
  new URL("../../apps/web/dist/", import.meta.url),
);
const contentTypes: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

/** The file in which Cloudflare Pages finds the headers. It is not served itself. */
const headersFile = "_headers";

/** What the production build consists of, by its address, such as "/index.html". */
export function readBuild(): ReadonlyMap<string, Buffer> {
  let names: string[];

  try {
    names = readdirSync(buildDirectory, {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        join(entry.parentPath, entry.name)
          .slice(buildDirectory.length)
          .replaceAll("\\", "/"),
      );
  } catch {
    names = [];
  }

  if (!names.includes("index.html")) {
    throw new Error("There is no production build. Run `pnpm build` first.");
  }

  return new Map(
    names.map((name) => [`/${name}`, readFileSync(join(buildDirectory, name))]),
  );
}

/**
 * The headers for every file. Cloudflare Pages can do more with this file, but anything
 * that is not read here has to fail, so that the tests never use other headers.
 */
export function readHeaders(
  build: ReadonlyMap<string, Buffer>,
): Readonly<Record<string, string>> {
  const [path, ...lines] = (build.get(`/${headersFile}`)?.toString() ?? "")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "" && !line.startsWith("#"));
  const headers = lines.map((line) => /^ {2}([\w-]+): (.+)$/.exec(line));

  if (path !== "/*" || headers.length === 0 || headers.includes(null)) {
    throw new Error(`The build has no ${headersFile} that the tests can read.`);
  }

  return Object.fromEntries(headers.map((match) => [match![1], match![2]]));
}

export type SeenRequest = Readonly<{
  method: string;
  /** With its host. For an encrypted connection, only the host can be seen. */
  url: string;
  headers: IncomingHttpHeaders;
  body: readonly Buffer[];
}>;

export type ProductionServer = Readonly<{
  origin: string;
  /** Everything that the browser asked for, from this server or any other one. */
  requests: readonly SeenRequest[];
  /** From now on, every connection fails, as without a network. */
  goOffline(): void;
  close(): Promise<void>;
}>;

export type ServerOptions = Readonly<{
  /** Serves another build, such as one with a deliberate mistake. */
  changeFile?: (path: string, content: string) => string;
  /** Files that the build does not have, by their address. */
  extraFiles?: Readonly<Record<string, string>>;
  /** Instead of those of the build. */
  headers?: Readonly<Record<string, string>>;
  /**
   * What is at the address `otherSite`, where {origin} stands for the origin of the build.
   * Every other address of another host is refused.
   */
  otherPage?: string;
}>;

export const otherSite = "http://elsewhere.test";

/**
 * Serves the production build as Cloudflare Pages does, with its headers. It is also the
 * proxy of the browser, so that it sees each request, whoever makes it: the page, a
 * worker, or the browser on their behalf. Requests to other hosts are noted and refused.
 */
export async function startServer({
  changeFile = (_, content) => content,
  extraFiles = {},
  headers,
  otherPage,
}: ServerOptions = {}): Promise<ProductionServer> {
  const build = new Map([
    ...readBuild(),
    ...Object.entries(extraFiles).map(
      ([path, content]) => [path, Buffer.from(content)] as const,
    ),
  ]);
  const allHeaders = headers ?? readHeaders(build);
  const requests: SeenRequest[] = [];
  const sockets = new Set<Socket>();
  let isOffline = false;
  let origin = "";

  const serve = (path: string, response: ServerResponse) => {
    const name = path === "/" ? "/index.html" : path;
    const content = name === `/${headersFile}` ? undefined : build.get(name);

    response.writeHead(content === undefined ? 404 : 200, {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Content-Type":
        content === undefined
          ? contentTypes[".txt"]
          : (contentTypes[extname(name)] ?? "application/octet-stream"),
      ...allHeaders,
    });
    response.end(
      content === undefined
        ? // Without any text, a browser shows a page of its own, which has no storage.
          "Not found"
        : changeFile(name, content.toString("utf8")),
    );
  };
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    const body: Buffer[] = [];

    requests.push({
      body,
      headers: request.headers,
      method: request.method ?? "",
      url: url.href,
    });

    if (isOffline) {
      request.socket.destroy();
      return;
    }

    request.on("data", (chunk: Buffer) => body.push(chunk));
    request.on("end", () => {
      if (url.origin === origin) {
        serve(url.pathname, response);
      } else if (url.href === `${otherSite}/` && otherPage !== undefined) {
        response.writeHead(200, { "Content-Type": contentTypes[".html"] });
        response.end(otherPage.replaceAll("{origin}", origin));
      } else {
        response.writeHead(502).end();
      }
    });
  });

  // Encrypted connections and web sockets, which a proxy only passes on.
  const refuse = (
    url: string,
    headers: IncomingHttpHeaders,
    socket: Socket,
  ) => {
    requests.push({ body: [], headers, method: "CONNECT", url });
    socket.destroy();
  };

  server.on("connect", ({ headers, url = "" }, socket) =>
    refuse(url, headers, socket as Socket),
  );
  server.on("upgrade", ({ headers, url = "" }, socket) =>
    refuse(url, headers, socket as Socket),
  );
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
  });

  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));

      sockets.forEach((socket) => socket.destroy());
      await closed;
    },
    goOffline() {
      isOffline = true;
    },
    origin,
    requests,
  };
}
