# Organize Pages Investigation

**Status:** Accepted by the owner on 2026-12-29 and implemented for 1.6.0, where
Organize Pages replaces Reorder, Rotate, and Delete Pages. The prototype remains on
`prototype/organize-pages`. This document describes the production version.

The prototype tested one question: is it better to reorder, rotate, and delete
pages together, on real thumbnails, than in three separate tools?

## Interaction Model

- Pages come first. All controls are in one bar that stays at the bottom of the
  view. It shows actions for pages only while pages are selected.
- A click or tap selects a page; Shift+click selects a range. "Select all" and
  "Select by number" cover long documents.
- A mouse drags at once. A finger holds a page briefly and then drags, so that a
  swipe still scrolls. Dragging a selected page moves the whole selection.
- Without dragging: Earlier, Later, and Move to a position in the bar. The
  keyboard has arrow keys, Shift for ranges, Delete, and Undo.
- A deleted page leaves an outlined placeholder in its place, with a faint
  picture, its original number, and a Restore button. See
  [Deleted Pages](#deleted-pages).
- A moved page shows its original number, such as "3 was 9".
- Any change discards a finished or running result, so a download always matches
  the pages on screen.
- Clear files, Reset tool, and Other tools mean what they mean elsewhere. Reset
  discards the changes and keeps the PDF. Leaving the tool keeps the changes.

### Deleted Pages

The aim is that a page deleted by mistake can return on its own, without undoing
later work or restoring every other deleted page.

- Restore brings one page back between the neighbors it has now, turned as it
  was. "Restore all" brings back every page. Each is one step for Undo and Redo.
- Page numbers and the page count are those of the new PDF, so placeholders are
  not numbered. They show the original number instead: "Deleted, was 9".
- Placeholders cannot be selected or dragged. Select all, ranges, and bulk
  actions pass over them.
- Dragging can drop a page on either side of a placeholder. Earlier and Later
  move a page past placeholders, so that its number always changes. Move to
  position 1 means the very front, and the last position the very end.
- The keyboard focus stays on the page when it is deleted or restored, so Delete
  followed by Enter changes nothing.
- If every page is deleted, no PDF can be created until one is restored.

## Technical Approach

- **Page identity** is the original page number. A session is one sequence of all
  original pages, each with its added rotation and whether it is deleted. A
  deleted page keeps its place in that sequence through every other change, so
  restoring it does not depend on what happened since.
- **Thumbnails** are drawn by PDF.js in its own workers, two at a time, and only
  near the visible part of the grid. At most 160 are kept. The document and its
  thumbnails are released when the user leaves the tool.
- **The grid** creates only the tiles near the view: 49 at most with 3,836
  pages on a desktop screen.
- **The new PDF** is made by pdf-lib in a separate worker, which is stopped when
  its result is no longer wanted. If every page stays, a copy of the document is
  edited in place, so everything survives. If pages are deleted, the kept pages are
  copied into a new document with the code that 1.5.1 introduced for Split PDF.
  Bookmarks, form fields, and other features are added back from a fixed list, which
  by decision of the owner does not include attached files or scripts of the document.
  The prototype edited in place in both cases. That failed 47 of the 124 checks for
  content of deleted pages from 1.5.1, which is why production does not.

Alternatives considered: pdf-lib cannot draw pages. MuPDF and PDFium compiled to
WebAssembly can; MuPDF's AGPL license and PDFium's lack of an official browser
package made PDF.js the simpler first choice.

## New Dependency

`pdfjs-dist` 6.5.438 (Mozilla, Apache-2.0), pinned to an exact version. The
audit reports no known vulnerabilities.

- Its scripts, workers, fonts, and decoders are served with the application.
  Nothing comes from another host, and nothing is stored in the browser.
- By default PDF.js fetches some fonts and decoders only when a document needs
  them, which would tell the host something about the document. LocalFiles bundles
  the ones it uses, so requests are the same for every document.
- Its optional Node.js package `@napi-rs/canvas` is not installed.
- It adds a second, complex PDF parser that handles untrusted files. It runs in
  a worker, and scripts inside PDFs are not run, but it needs prompt updates.
- The code, workers, fonts, and decoders are one script of about 1 MB compressed. It
  loads when the tool first opens a PDF, and nothing is requested after that. A
  single script also avoids the `.mjs` files of PDF.js, which some hosts serve with
  the wrong type. Other tools do not load it.
- The licenses of all bundled software are in `third-party-licenses.txt`, which the
  build creates and the site links to. PDF.js contains core-js without its license, so
  that one is kept in `apps/web/licenses` and needs a check when PDF.js is updated.

## Checks

All documents were synthetic.

The checks were repeated for the production version, with these results:

- **Output matches the screen.** In Chromium, Firefox, and WebKit, the pages
  shown after moving, rotating, and deleting were compared with a rendering of
  the new PDF by MuPDF. Order, shape, and orientation matched on every page, with
  mixed sizes, existing and inherited rotation, and cropped pages.
- **Restoring.** One of several deleted pages was restored after rotating,
  moving, dragging, and deleting others. In all three browsers it returned to its
  place and rotation, and the new PDF contained text only from the pages that were
  kept. A test also repeats this for 200 random series of changes.
- **Structure.** Form values, annotations, and bookmarks survive, and bookmarks
  follow moved pages. qpdf and MuPDF report no errors in the results.
- **Deleted content.** The checks of 1.5.1 also run against Organize Pages. In
  addition, a ten-page document with 19 kinds of marked content on every page, from
  text to thumbnails and scripts, was organized in six ways and searched with qpdf and
  MuPDF. Nothing of the deleted pages was left.
- **The replaced tools.** Four documents were reordered, rotated, and partly deleted
  with 1.5.1 and with Organize Pages. Page order, size, rotation, text, and pictures
  were the same, except that Organize Pages keeps hidden layers hidden and link
  targets correct.
- **Interruptions.** Changing, resetting, replacing, or clearing while a PDF is
  opening or being created never brings back an old result.
- **Privacy.** Only the application's own files are requested. With the server shut
  down after a first PDF was opened, all three browsers could still create PDFs and
  open other ones, including JPEG 2000 and JBIG2 pictures, without any request.
  Cookies, storage, databases, and caches stay empty.
- **Refused files.** Password-protected and damaged PDFs get a clear message.

### Performance

One run each in headless Chromium on a desktop PC, in milliseconds from opening
the tool:

| Document                    | Grid | First page | Full view | Jump to end | Create PDF | Memory |
| --------------------------- | ---: | ---------: | --------: | ----------: | ---------: | -----: |
| 12 mixed pages              |  224 |        354 |       439 |          64 |         91 |  94 MB |
| 548 text pages, 1.2 MB      |  224 |        346 |       531 |         258 |        225 | 184 MB |
| 3,836 text pages, 8.3 MB    |  261 |        399 |       583 |         262 |       1111 | 242 MB |
| 200 scanned pages, 40 MB    |  276 |        388 |       839 |         573 |        246 | 172 MB |
| 1,500 scanned pages, 303 MB |  404 |        515 |       967 |         629 |       1093 | 525 MB |

One page was deleted before the PDF was created. Memory is what the browser tab used
after scrolling. While the new PDF of 3,836 pages was created, it reached 405 MB.
Scrolling stayed at about 60 frames per second. Before any tool opens, the existing
file check takes another 2 seconds for 3,836 pages.

The prototype was also measured in Firefox, which was similar, and in WebKit, which
was slower: 3.7 seconds to a full view of the scanned pages, and less smooth
scrolling. Real documents with complex pages will be slower than these files.

## Known Limitations

- Not tested on an iPhone, in Safari itself, or with a screen reader. Large files may
  exceed a phone's memory.
- A page can be dragged by touch only once the view is at rest. A touch that lands
  while it still glides after a swipe belongs to the scrolling, and the browser does
  not let the site block it. This was found in emulation, where hiding the overflow of
  the page during the drag did not help.
- Some Chinese, Japanese, and Korean text may be missing from thumbnails, because
  the character maps for fonts that are not embedded are not bundled. The new PDF
  is not affected.
- In 1.6.0, there is no larger view of a page, so pages of plain text can look alike.
  Version 1.7.0 adds one.
- Placeholders take as much room as pages. After deleting most of a long
  document, the remaining pages can be far apart.
- Password-protected PDFs are not supported, as in the other tools.

The [release history](../RELEASE_HISTORY.md#160) lists what new PDFs do not keep.

## Owner Evaluation

The owner evaluated the first version and asked for one change: deleted pages
that can be restored one by one. With that change included, the owner manually
tested complex sequences of reordering, deleting, reordering again, and restoring
single pages. Page identity, position, and restoration stayed accurate throughout,
and the owner found the interaction intuitive and satisfying.

The owner also tested the production version on a desktop computer and on a real
Android phone in Chrome, and approved it for release. One minor problem was found:
after the phone was turned from landscape back to portrait, the page sometimes filled
only part of the width until further swiping. It is recorded as UX-008 in the
[feature backlog](../FEATURE_BACKLOG.md).

## Open Questions

- Is a way to hide placeholders needed for long documents?
- How well does the tool work on an iPhone, in Safari, and with a screen reader?
- How do thumbnails of real Asian-language PDFs look?

Deferred by the owner: creating and downloading in one step.
