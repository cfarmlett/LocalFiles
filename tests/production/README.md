# tests/production

Tests of the files that `pnpm build` wrote, in Chromium, Firefox, and WebKit:

```bash
pnpm build
pnpm test:production
```

The browser tests in `tests/e2e` use the development server. They would not notice if the build
lacks something, sends something else, or does not work under the policy of the site.

[`server.ts`](server.ts) serves the build with the headers in its `_headers` file, and is also the
proxy of the browser. So it sees the requests that pages, workers, and the browser on behalf of the
page send through it, to any address, until shortly after the page is left. Nothing leaves the
computer.

- **`privacy.spec.ts`** uses every tool, including overridden refusals, with a PDF whose words,
  name, properties, and links all contain the same marker. Afterwards, only an exact list of files
  may have been requested, each once, with `GET`, and without anything of the PDF. Nothing may be
  in cookies, storage, caches, or databases, and no service worker may be registered. Every tool
  also has to work without a network once it is loaded.
  - **Storage is sampled**, not watched: while the page is open, after it was left, and after going
    back to it. What is written on leaving and stays is found.
  - **The addresses of the main frame** that the browser reports are compared with a list, including
    their path: the start page, alone or with the name of a section. If the application gets a new
    section, add it to `sections` in [`privacy.ts`](privacy.ts).
  - **What can be missed:** something that is stored and removed again between two samples, and
    anything after the last one. Also some attempts while the page is left, if they are blocked:
    peer connections, and violations of the policy, which only the page itself notes. A request
    that reaches the proxy in that time is found.
- **`security-policy.spec.ts`** checks the
  [content security policy](../../docs/security/content-security-policy.md).
- **`character-maps.spec.ts`** reads Japanese, Chinese, and Korean text that needs the character
  maps of PDF.js. It compares the text, not the picture, so the fonts of the computer do not
  matter.

Each file also shows that it can fail. [`leaks.ts`](leaks.ts) adds one violation at a time to the
build, and every one has to be found. What is written on leaving, and the service worker, are also
looked up without the code that has to find them, to show that they really happen. The policy is
taken away, and the character maps are emptied. If a new kind of request or storage becomes
possible, add a leak for it first.

If a tool gets a new file to load, add it to its list in [`visit.ts`](visit.ts) on purpose.

A browser that lacks the feature of a leak skips it: Playwright's WebKit for Windows has no peer
connections and no private files. Open PDF is not checked in WebKit, which has no PDF viewer
there.

All documents are synthetic and made in [`pdfs.ts`](pdfs.ts).
