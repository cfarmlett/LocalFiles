# Content Security Policy

[`apps/web/public/_headers`](../../apps/web/public/_headers) tells browsers what LocalFiles may
load, run, and contact. Cloudflare Pages sends it with every file of the site. If code of
LocalFiles or of a library ever tried to contact another address, the browser would refuse.

```text
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self';
worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

## What Each Part Is For

Everything that is not named is blocked, because `default-src` is `'none'`. That includes all
requests by scripts (`fetch`, beacons, sockets), pictures, fonts, media, and frames.

| Part                      | Why                                                                                                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `script-src 'self'`       | The application and the parts it loads later. No inline scripts and no `eval`                                                                                                       |
| `'wasm-unsafe-eval'`      | PDF.js decodes JBIG2 and JPEG 2000 pictures with WebAssembly. Both are common in scans. Without this, such a page is drawn blank, **without an error**. It does not permit `eval`   |
| `style-src 'self'`        | The style sheet of the site. Styles that React sets on an element are not affected                                                                                                  |
| `worker-src blob:`        | All workers are part of the application files, and are started from `blob:` addresses. A worker started this way has the same policy                                                |
| `base-uri`, `form-action` | Nothing in the page can change where its addresses lead, or send a form. `default-src` does not cover these                                                                         |
| `frame-ancestors 'none'`  | No other site can show LocalFiles in a frame, for example to mislead about what is clicked. This replaces `X-Frame-Options`, which all supported browsers ignore if this is present |

Not needed, and therefore blocked:

- **`connect-src`**: the decoders, fonts, and character maps of PDF.js are inside the application
  files, so nothing has to be fetched.
- **`img-src`**: pages are drawn on a canvas. Browsers ask for `/favicon.ico` by themselves, and
  the site has none. Firefox notes in its console that the policy blocks this, which is
  harmless. If the site ever gets an icon, it needs `img-src 'self'`.
- **`font-src`**: fonts of a PDF are handed to the browser as data, without an address.
- **Downloads and Open PDF** use `blob:` addresses that the user follows. No part of the policy
  covers following a link.

## Evidence

[`tests/production`](../../tests/production/README.md) checks the built files with this header in
Chromium, Firefox, and WebKit:

- The header is exactly the policy above, so that a change to it is deliberate.
- All five tools work, including protective refusals that are overridden, without a violation.
- 23 ways of loading, running, or sending something that LocalFiles does not use are blocked.
  Without the policy, the same attempts succeed, so the tests can tell the difference. The same
  holds for showing the application in a frame.
- A JBIG2 and a JPEG 2000 picture are drawn. If `'wasm-unsafe-eval'` is taken out, they are blank.
- A new PDF opens in the viewer of Chromium and Firefox.

Once, the other browser tests were also run against the built files, with and without the
policy. Of 292, 24 fail in both cases, because they need the development server. With the policy,
another six fail, because the test itself adds a style to the page. Nothing else differs.

## What It Does Not Do

- It does not stop a page from being left. Code could put data into the address of a new page.
  The tests for privacy look for this.
- It does not cover WebRTC, which the tests also look for.
- It does not cover what Cloudflare or a browser extension does outside of the page.
- It does not make it safe to run untrusted code. It is a further layer, not a replacement
  for review.
- HSTS is not part of it. Cloudflare sets that for the whole domain, and browsers remember it, so
  it is a separate decision of the owner.

## To Check on a Preview and on the Live Site

Only Cloudflare Pages reads `_headers`. The tests use a server that reads the same file, so these
points remain for every release that changes the policy, and for the first one that has it:

1. The header arrives exactly as above, once, with `/` and with the scripts and the style sheet.
2. Cloudflare adds no script or style to the page that the policy then blocks, and the console
   shows no violation other than the one for the icon in Firefox.
3. `/_headers` itself is not served. A comparison of the published files with the build has to
   leave this file out.
4. All five tools work in Chromium, Firefox, and WebKit with the network blocked after loading,
   with downloads of a PDF and a ZIP.
5. **Open PDF works in Safari**, on a Mac or an iPhone. WebKit on Windows has no PDF viewer, so
   no test covers this. Safari once blocked its own viewer under a policy without `object-src`.
   That was [corrected in 2021](https://bugs.webkit.org/show_bug.cgi?id=223576). If Open PDF fails
   there, downloads still work, and the policy has to be reconsidered. For 1.8.1, the owner
   [deferred this check](../RELEASE_HISTORY.md#deferred-checks) until an Apple device is available.

## If Local AI Is Integrated

Nothing was permitted in advance. An
[AI feature](../investigations/ai-features.md) would have to reconsider:

- **`connect-src`**, for the download of a model: `'self'`, or exactly the one host that serves it.
  This is the most important change, because it permits requests by scripts for the first time.
  The privacy checks would need an exact list of them.
- **`script-src` and `worker-src`**, if its runtime starts workers from files, or loads scripts
  from `blob:` addresses. Prefer a build that does not. `'wasm-unsafe-eval'` is already there, and
  `'unsafe-eval'` was not needed in the experiment.
- **Headers for cross-origin isolation**, if a runtime needs threads that share memory.
- Cloudflare does not apply `_headers` to responses of Pages Functions. If a function serves the
  models, it has to set its own headers.
