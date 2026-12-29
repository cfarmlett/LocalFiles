# Organize Pages Investigation

**Status:** Accepted by the owner as successful on 2026-12-29. The functional
prototype is on `prototype/organize-pages`. Work is paused for the separate 1.5.1
correction. A production implementation has not been scheduled.

The prototype tests one question: is it better to reorder, rotate, and delete
pages together, on real thumbnails, than in three separate tools? The three
tools remain in place for comparison.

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
  its result is no longer wanted. It edits a copy of the document in place rather
  than copying pages into a new one, so bookmarks, links, and form fields
  survive. Whatever only deleted pages used is removed from the file.

Alternatives considered: pdf-lib cannot draw pages. MuPDF and PDFium compiled to
WebAssembly can; MuPDF's AGPL license and PDFium's lack of an official browser
package made PDF.js the simpler first choice.

## New Dependency

`pdfjs-dist` 6.5.438 (Mozilla, Apache-2.0), pinned to an exact version. The
audit reports no known vulnerabilities.

- Its scripts, workers, fonts, and decoders are served with the application.
  Nothing comes from another host, and nothing is stored in the browser.
- By default PDF.js fetches some fonts and decoders only when a document needs
  them, which would tell the host something about the document. The prototype
  bundles the ones it uses, so requests are the same for every document.
- Its optional Node.js package `@napi-rs/canvas` is not installed.
- It adds a second, complex PDF parser that handles untrusted files. It runs in
  a worker, and scripts inside PDFs are not run, but it needs prompt updates.
- The code loads when the tool is first opened, about 800 kB compressed, plus
  180 kB when a PDF is created. Other tools do not load it. The main script grows
  from 679 to 705 kB (253 to 262 kB compressed).

## Checks

All documents were synthetic.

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
- **Interruptions.** Changing, resetting, replacing, or clearing while a PDF is
  opening or being created never brings back an old result.
- **Privacy.** Only the application's own files are requested. Cookies, storage,
  databases, and caches stay empty.
- **Refused files.** Password-protected and damaged PDFs get a clear message.

### Performance

One run each in headless Chromium on a desktop PC, in milliseconds from opening
the tool:

| Document                    | Grid | First page | Full view | Jump to end | Create PDF | Memory |
| --------------------------- | ---: | ---------: | --------: | ----------: | ---------: | -----: |
| 12 mixed pages              |  192 |        300 |       384 |          64 |         75 |  84 MB |
| 548 text pages, 1.2 MB      |  220 |        329 |       515 |         245 |        158 | 175 MB |
| 3,836 text pages, 8.3 MB    |  245 |        392 |       575 |         261 |        569 | 232 MB |
| 200 scanned pages, 40 MB    |  190 |        298 |       800 |         537 |        197 | 165 MB |
| 1,500 scanned pages, 303 MB |  397 |        526 |       992 |         651 |       1155 | 493 MB |

Memory is the highest value seen for the browser tab while scrolling. Scrolling
stayed at about 60 frames per second, also over 3,000 placeholders. Deleting or
restoring all 3,836 pages took under 40 ms. Before any tool opens, the existing
file check takes another 2 seconds for 3,836 pages.

Firefox was similar, except that the 3,836-page PDF took 1.4 seconds to create.
WebKit was slower: 3.7 seconds to a full view of the scanned pages, and less
smooth scrolling. Real documents with complex pages will be slower than these
files.

## Known Limitations

- Not tested on a real phone, in Safari itself, or with a screen reader. Phones
  were emulated, and large files may exceed a phone's memory.
- Some Chinese, Japanese, and Korean text may be missing from thumbnails, because
  the character maps for fonts that are not embedded are not bundled. The new PDF
  is not affected.
- There is no larger view of a page, so pages of plain text can look alike.
- Placeholders take as much room as pages. After deleting most of a long
  document, the remaining pages can be far apart.
- Deleting pages removes accessibility tags. Moving or deleting pages removes
  custom page labels. A bookmark to a deleted page stays but leads nowhere.
- Any change invalidates a digital signature. The tool does not warn about it.
- Password-protected PDFs are not supported, as in the other tools.

## Finding in the Released Tools

In 1.5.0, Split PDF and Delete Pages can leave the content of a removed page
inside the new file. It happens when a page that is kept links to one that is
not. The page is not shown, but its text can be recovered. This was reproduced
with the released code and a three-page document. The prototype does not have
the problem. The released tools are not changed on this branch. The owner plans a
separate correction, 1.5.1, from `main`.

## Owner Evaluation

The owner evaluated the first version and asked for one change: deleted pages
that can be restored one by one. With that change included, the owner manually
tested complex sequences of reordering, deleting, reordering again, and restoring
single pages. Page identity, position, and restoration stayed accurate throughout,
and the owner found the interaction intuitive and satisfying.

Acceptance covers the interaction model and the prototype. The limitations above
and the steps below still apply to a production implementation.

## Open Questions

- Is a way to hide placeholders needed for long documents?
- Should Organize Pages replace Reorder, Rotate, and Delete Pages?

Deferred by the owner: a larger view of a page, and creating and downloading in
one step.

## Recommendation

Continue toward production after 1.5.1. The approach holds up at the sizes
tested, and no technical blocker was found. Before a release:

1. Test on real phones, in Safari, and with a screen reader.
2. Try a range of real-world document types, including Asian-language PDFs.
3. Decide on a signature warning and on the older tools.
4. Check worker file types on a preview deployment, update the privacy and
   security documents, and complete the independent review that policy requires.
