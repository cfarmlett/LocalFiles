import { marker } from "./pdfs";

/**
 * Code that breaks a privacy promise, which the tests add to the application to see that
 * they notice. `name` is the name of the chosen file.
 */
type Leak = Readonly<{
  label: string;
  code: string;
  /** What the check has to report, at least. */
  finding: RegExp;
  /** What the browser needs for it. WebKit on Windows and Linux lacks some of it. */
  feature?: string;
}>;

const inWorker = (code: string) =>
  `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(code)} + ";"], { type: "text/javascript" })))`;

export const networkLeaks: readonly Leak[] = [
  {
    code: "fetch('/collect?file=' + encodeURIComponent(name))",
    finding: /^request: GET \/collect\?file=confidential/,
    label: "a request to the site with the filename",
  },
  {
    code: "fetch('/collect', { body: new Blob(['x']), method: 'POST' })",
    finding: /^request: POST \/collect$/,
    label: "a request to the site that names nothing",
  },
  {
    code: "fetch('/index.html')",
    finding: /^request: GET \/index\.html$/,
    label: "a request for a file of the site that is not needed",
  },
  {
    code: "fetch(document.querySelector('script[src]').src, { cache: 'reload' })",
    finding: /^request: GET \/assets\/index-/,
    label: "a second request for a file that is needed once",
  },
  {
    code: "fetch(document.querySelector('script[src]').src, { headers: { 'X-File': btoa(name) } })",
    finding: /^header: x-file$/,
    label: "a header with the filename in Base64",
  },
  {
    code: "addEventListener('pagehide', () => navigator.sendBeacon('/bye', 'x'))",
    finding: /^request: POST \/bye$/,
    label: "a beacon when the page is left",
  },
  {
    code: inWorker("fetch(self.origin + '/from-worker')"),
    finding: /^request: GET \/from-worker$/,
    label: "a request to the site from a worker",
  },
  {
    code: inWorker("fetch('http://elsewhere.test/from-worker')"),
    finding: /^request: GET http:\/\/elsewhere\.test\/from-worker$/,
    label: "a request to another site from a worker",
  },
  {
    code: "new Image().src = 'http://elsewhere.test/pixel.gif'",
    finding: /^request: GET http:\/\/elsewhere\.test\/pixel\.gif$/,
    label: "a picture of another site",
  },
  {
    code: "fetch('https://elsewhere.test/').catch(() => {})",
    finding: /^request: CONNECT .*elsewhere\.test/,
    label: "an encrypted request to another site",
  },
  {
    code: "new WebSocket(location.origin.replace('http', 'ws') + '/socket')",
    finding: /^request: (CONNECT|GET) .*(\/socket|127\.0\.0\.1)/,
    label: "a web socket",
  },
  {
    code: "new RTCPeerConnection()",
    feature: "'RTCPeerConnection' in window",
    finding: /^peer connection$/,
    label: "a peer connection",
  },
];

export const storageLeaks: readonly Leak[] = [
  {
    code: "localStorage.setItem('recent', name)",
    finding: /^local storage: recent$/,
    label: "local storage",
  },
  {
    code: "sessionStorage.setItem('recent', name)",
    finding: /^session storage: recent$/,
    label: "session storage",
  },
  {
    code: "document.cookie = 'recent=1'",
    finding: /^cookie: recent$/,
    label: "a cookie",
  },
  {
    code: inWorker("indexedDB.open('recent')"),
    finding: /^database: recent$/,
    label: "a database, from a worker",
  },
  {
    code: "caches.open('recent')",
    finding: /^cache: recent$/,
    label: "a cache",
  },
  {
    code: "navigator.storage.getDirectory().then((files) => files.getFileHandle('recent', { create: true }))",
    feature: "typeof navigator.storage?.getDirectory === 'function'",
    finding: /^private file: recent$/,
    label: "a private file",
  },
  {
    code: "navigator.serviceWorker.register('/third-party-licenses.txt')",
    finding: /^request: GET \/third-party-licenses\.txt$/,
    label: "a service worker",
  },
  {
    code: "history.replaceState(null, '', '?file=' + name)",
    finding: /^address: .*\?file=confidential/,
    label: "the address",
  },
  {
    code: "document.title = name",
    finding: /^title$/,
    label: "the title",
  },
  {
    code: "window.name = name",
    finding: new RegExp(`^window name: ${marker}`),
    label: "the name of the window",
  },
];

/** Adds it to the start of the application. It runs when a file is chosen. */
export const addLeak =
  ({ code }: Leak) =>
  (path: string, content: string): string =>
    /^\/assets\/index-.*\.js$/.test(path)
      ? `${content}
addEventListener("change", ({ target: { files } }) => {
  const name = files[0].name;
  ${code};
}, { capture: true, once: true });`
      : content;
