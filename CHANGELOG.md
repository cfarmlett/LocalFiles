# Changelog

This file records notable, verifiable changes to LocalFiles. It does not attempt
to reconstruct undocumented development history.

## Versioning Note

The root `package.json` is the authoritative source for the product version.
The existing `v1.5.0-rc2` tag was created during the pre-public LocalFiles
rename, but its tagged commit still declares version `1.5.0-rc1`. The tag is
retained as historical metadata, not treated as a separate release. Version
`1.5.0` follows `1.5.0-rc1` directly.

## Unreleased

No changes yet.

## 1.8.1 - 2027-01-01

Maintenance, with clearer lists in Inspect PDF. No tool creates other files than before.

- **Inspect PDF lists web links once.** Links to web addresses has all of them, with a reference
  to the page of each. Comments and annotations counts them, and only repeats those with more
  to say, such as a description. The same address on several pages stays several entries.
- **More findings lead to their pages:** attached files, scripts, other actions, form fields, and
  signatures, wherever the page is certain. If it is not, none is given.
- **Inspect PDF tells former addresses of links apart.** Some PDFs keep the address that a link had
  before it was changed. It is labeled as such, and not counted as a link.
- **The site tells browsers to refuse what LocalFiles does not need**, such as requests by its code
  to any address, and being shown inside another site.
- **Stricter tests.** Every tool is tested as it is built for the site, for unexpected requests,
  addresses, and stored data at several points, and for Japanese, Chinese, and Korean text.

Open PDF has not yet been tested in Safari on an Apple device with the new rules for browsers.

## 1.8.0 - 2027-01-01

Adds **Inspect PDF**, a read-only tool that shows what a PDF contains beside its pages. It
never changes the PDF, and nothing leaves your browser.

- **What the PDF contains:** document properties and XMP metadata, attached files, links,
  comments and other annotations, layers, form fields, scripts and other actions, signatures,
  and signs of earlier saved versions.
- **The text of each page**, next to its picture. Pages with a picture but no text, without
  any text, and pages that cannot be read are told apart.
- **Pages to browse and magnify.** Findings that belong to a page lead to it.
- **Incomplete results say so.** If LocalFiles notices that a part cannot be read, it does not
  claim that there is nothing. It says "Uncertain", "At least", or "Maybe incomplete", and
  long lists say how many entries they leave out.

Inspect PDF runs no scripts or actions, and opens no links or attached files.

### Limits

- **It finds signatures, but does not verify them.** Names, dates, and certification are what
  the PDF claims. Anyone can write these there.
- **It is not a comprehensive forensic analysis.** It does not prove that a PDF is safe or
  free of hidden content, and it cannot notice all damage.
- **It does not read text in pictures (OCR).** Scanned pages have no text here.
- Text can be out of order in columns, in tables, and in Arabic or Hebrew. Encrypted PDFs
  cannot be opened, as in all tools.
- The picture of a page can lack Chinese, Japanese, or Korean text whose font is not in the
  PDF. Inspect PDF still lists that text.

## 1.7.2 - 2027-01-01

Split PDF and Organize Pages still stop by default when they cannot safely
separate shared content. **Review risk** identifies the affected files.
After acknowledging the warning, you can explicitly confirm one retry that
keeps uncertain resources to protect the pages you keep.

**Cancel if the excluded pages must stay private.** Text or pictures from
them may be recoverable even when invisible. Neither tool redacts or sanitizes
documents. Processing stays in your browser.

- Warnings stay beside affected PDFs and Download ZIP. Unaffected Split files
  keep their usual protections. Nothing downloads automatically.
- The dialog opens at the beginning of the warning on short screens, with the
  actions in view. Long filenames wrap so creation buttons stay reachable.
  Organize Pages keeps selected-page controls and download actions in view
  on narrow screens, including with larger text.
- Split avoids allocating a second archive-sized buffer for ZIP downloads.
- The maintenance cleanup through `975d96b` passed independent review. Vitest
  runs each workspace test once, the production build checks types once and
  adapter validation tests now exercise
  the production implementation. Obsolete code and instructions were removed.
- Merge layer refusals and technical failures cannot be overridden.

## 1.7.1 - 2026-12-31

Corrects defects that could leave content of removed pages, or removed metadata, in new files,
or make hidden layers visible, and some smaller ones. Independent reviews found them.

**Files that you already made are not corrected. If one of these cases matters to you,
make the file again from the original PDF after the update:**

- **You left out pages with Split PDF, Organize Pages, or the former Delete Pages.** In
  some PDFs, content of those pages stayed in the new file. It is not shown, but can be
  recovered.
- **The PDF hides content on layers.** In some PDFs, any tool could make it visible.
- **You used Remove Metadata.** In some PDFs, a removed value, such as the author, stayed
  in the new file. It is not shown as a property, but can be recovered. Some values can
  still stay after the update, as described below.

Consider also who else has the old file.

### Security and Privacy

- Split PDF and Organize Pages no longer keep content of a page that was left out because its
  name appears in a text, a comment, or picture data on a page that was kept. They now read the
  content of pages by the rules of PDF. If it is not clear whether the kept pages use something
  that a page that is left out uses as well, they create no file. If at least one kept page
  certainly uses it, it stays. This was tested with many kinds of PDFs, but is not a guarantee
  for every PDF.
- All tools keep a layer hidden if the PDF writes internal names or settings of its layers
  with lower-case character codes, such as `/#4fFF` for `/OFF`.
- Remove Metadata also removes values that the PDF stores as separate objects, unless
  something else in the PDF uses them, and fields whose own names are written with
  character codes.
- Remove Metadata says, before and after, that values can still be in other places in the PDF:
  bookmarks, other properties, XMP metadata, or earlier saved versions. It is not a way to
  make information unrecoverable.

### Fixed

- Pictures and other content no longer disappear from new files if their names are written
  with lower-case character codes.
- A PDF with an invalid date no longer makes the whole page go blank in Remove Metadata, which
  lost the other files and results. A PDF whose date or title is not even text can now be
  opened in every tool, not only in Organize Pages. Remove Metadata says which fields it cannot
  read, and still removes them.
- Remove Metadata shows a date that does not exist, such as February 30, as one that cannot be
  read. Chrome showed another date.
- Merge PDF no longer offers the previous merged PDF while more PDFs are being opened, and
  keeps it if none of them can be used.

### Changed

- `PRIVACY.md` is more precise about what Clear files, Remove Metadata, and leaving out
  pages do not do.
- More PDFs are refused when pages are left out, because it is not certain what their pages
  use. This only happens if a kept page might use the same picture, drawing, or pattern as a
  page that is left out, and no kept page certainly uses it. Some of these PDFs are valid, for
  example, if such a page also has a photo written directly into its content, or selects a
  pattern in an unusual way. The release history lists the cases.

### Known Limitations

- A damaged PDF may display less content in the preview than in other PDF viewers. Content
  referenced by pages you keep can remain in the exported file even when the preview stops
  displaying it.
- This is not redaction or sanitization. What a kept page refers to stays in the new file,
  even if it cannot be seen. The release history lists all known limitations.

## 1.7.0 - 2026-12-31

Split PDF and Merge PDF now show the pages they work on, and keep hidden layers hidden.

**If a PDF hides content on layers and you split or merged it in an earlier version,
the hidden content may be visible in the new file. Make such files again from the
original PDFs.** Updating does not change files you already have.

**If you chose another PDF, or added one in Merge PDF, before you created a file in version
1.5.1 or 1.6.0, check that the file has the right pages.** In rare cases it may not,
in any of the tools, as described below. The filename does not always show it. Versions
before 1.5.1 were not checked.

### Added

- Split PDF shows every page as a thumbnail. Click or tap a page to start a new file
  there, and leave out groups of pages that are not needed. Splitting at an interval and
  by typed ranges still works, and the result is shown on the pages.
- Merge PDF shows the first page of every PDF. PDFs can be dragged into order, or moved
  with buttons or to a position, and all pages of a PDF can be looked at.
- A PDF removed in Merge PDF keeps its place and can be restored. It stays selected for
  the other tools.
- Split PDF and Merge PDF have undo and redo.
- Thumbnails in Organize Pages, Split PDF, and Merge PDF can be made larger or smaller,
  and each page can be magnified.

### Changed

- Split PDF starts with the whole PDF as one group instead of one file per page. For one
  file per page, choose Split every 1 page.
- Every tool offers Open PDF and Download PDF for a new PDF in the same way.
- Split PDF and Merge PDF now also download the part of the site that draws pages when
  they first show a PDF, as Organize Pages does. `PRIVACY.md` describes that request.
- The privacy section on every page now has two statements instead of three, and the
  top of the page says that LocalFiles is free to use, without ads or subscriptions.

### Fixed

- Split PDF and Merge PDF now keep the layer settings of the original PDFs. Content on
  a hidden layer stays hidden, layers meant only for the screen or only for print stay
  that way, and the list of layers is kept.
- Merge PDF creates no file if it cannot be sure to keep the layers of several PDFs as
  they are, and names the PDFs. This applies if one of them has alternative layer
  configurations, or if they take different kinds of layers into account. Merging such a
  PDF with PDFs that have no layers works.
- Organize Pages no longer creates a file from the wrong PDF. In 1.6.0, this could happen
  if another PDF was chosen, in Organize Pages or in another tool, just as the previous one
  finished opening, for the first time or again. The page showed the chosen PDF, but the new
  file was made from the previous one. In all cases that were reproduced, it also had the
  name of the previous one, which does not help if both PDFs have the same filename. If the
  PDFs had different numbers of pages, an error appeared instead, and the chosen PDF was
  not opened.
- No tool uses the previous choice of PDFs any more if the button that creates the file is
  pressed just after the choice changed, before the tool has taken it in. The gap is
  normally a few milliseconds. In 1.5.1 and 1.6.0, the new file could then be wrong, and it
  stayed available:
  - After another PDF was chosen, Split PDF, Remove Metadata, Organize Pages in 1.6.0, and
    Reorder Pages, Rotate Pages, and Delete Pages in 1.5.1 could make the file from the
    previous PDF. The page showed the name of the chosen PDF. The file itself was named
    after the previous one, or `page-1.pdf` and so on in Split PDF.
  - After a PDF was added, Merge PDF could make a merged PDF without it, although the page
    counted it. Merged PDFs always have the same filename.
  - Remove Metadata, and Reorder Pages, Rotate Pages, and Delete Pages in 1.5.1, could also
    go on saying that they were reading the PDF until they were reset.
- In the same gap, no tool offers a file any more that it made before the choice changed.
- Deleting pages in Organize Pages no longer creates an unreadable PDF, or keeps data that
  does not belong there, if the layer settings of a PDF refer to unexpected things such
  as a page.

### Security and Privacy

- Keeping a layer hidden is not redaction. Its content stays in the PDF, and anyone who
  has the file can make it visible. `PRIVACY.md` describes this.

### Known Limitations

- Split PDF and Merge PDF do not keep actions or scripts of the document. A layer that
  only such an action hides is shown.
- If the pages of a PDF cannot be shown, Split PDF works by page numbers only and has no
  undo. The release history lists all known limitations.

## 1.6.0 - 2026-12-30

Organize Pages replaces Reorder Pages, Rotate Pages, and Delete Pages.

### Added

- Organize Pages shows every page as a thumbnail, so pages can be moved, rotated, and
  deleted together before one new PDF is created. It works with a mouse, by touch, and
  with the keyboard.
- A deleted page leaves a placeholder in its place and can be restored on its own,
  whatever else changed since. Undo and redo cover every step.
- Organize Pages warns if a PDF is digitally signed, because the new PDF will not have
  a valid signature. If deleting pages removes accessibility tags, attached files, or
  scripts that the PDF has, it says so before and after creating the new one.
- The site now lists the licenses of the software it includes.

### Changed

- Reorder Pages, Rotate Pages, and Delete Pages are no longer separate tools. Links to
  them open Organize Pages.
- The new PDF is named `-organized` instead of `-reordered`, `-rotated`, or
  `-pages-deleted`.
- After pages are moved or deleted, the new PDF now keeps bookmarks, fillable form
  fields, layers that are hidden, and document properties such as the title and author.
  Bookmarks of deleted pages are removed. After a deletion, so are bookmarks that do
  something other than lead somewhere, such as running a script or sending a form.
- After pages are moved, the new PDF now also keeps accessibility tags, files attached
  to the document, and its scripts. If pages are deleted, these are left out, as
  before. Forms that rely on such scripts may then stop calculating or checking values.

### Fixed

- After pages are moved, links between them lead to the right page.

### Security and Privacy

- Deleting pages in Organize Pages has the protection introduced in 1.5.1: content
  that only deleted pages use is left out, and if that cannot be established, no file
  is created. It is not a redaction, metadata removal, or sanitization tool.
  `PRIVACY.md` describes what stays.
- Organize Pages uses PDF.js, a second PDF library, to draw pages in the browser. It is
  served with the site and downloaded when Organize Pages first opens a PDF.
  `PRIVACY.md` describes that request.

## 1.5.1 - 2026-12-29

A correction to Split PDF and Delete Pages.

**If you made files with these tools in an earlier version and the pages you left
out are sensitive, make those files again from the original PDF.** Updating does
not change files you already have, and the other tools do not correct them.

### Security and Privacy

- Files made with Split PDF or Delete Pages could still contain text, pictures,
  comments, or form entries of pages that were left out. This depended on how the
  original PDF was built. The content was not shown, but it could be recovered.
  These tools now leave out content that only those pages use. Files were always
  processed locally, and nothing was sent anywhere.
- If Split PDF or Delete Pages cannot tell which shared content belongs to the
  pages you leave out, it now stops with an explanation and creates no file. This
  can happen when part of a PDF is damaged or stored in an unusual way.
- `PRIVACY.md` now says what these tools do not remove. They are not redaction or
  sanitization tools.

### Fixed

- In files made with Split PDF or Delete Pages, links between pages that were kept
  lead to the right page again. A link to a page that was left out stays visible
  but does nothing.
- Split PDF and Delete Pages no longer fail on long documents whose pages link to
  each other.

### Changed

- Files made with Split PDF or Delete Pages no longer include article threads or
  document-part data, which describe the original document as a whole.
- Split PDF and Delete Pages need more time and memory for pages with very large
  amounts of drawing content.

## 1.5.0 - 2026-12-29

The first final release. It includes everything in `1.5.0-rc1` and the changes
below.

### Added

- Choose PDFs before choosing a tool: the home page suggests the tools that suit
  the selected files, and the selection follows the user between tools.
- A More Tools menu for opening any tool directly.
- Reset tool, in every tool: restores the original pages, order, and settings and
  keeps the selected files.

### Fixed

- Changing the PDF, its pages, or the file order while a tool is running now
  cancels that run. Previously this could show an outdated result or leave the
  tool stuck as busy.

### Changed

- Clear files replaces each tool's Clear button. It ends the whole session,
  including work in other tools, and returns to the home page. It is in the
  upper-right corner of the file view and of every tool.
- The Privacy link moves to the Privacy section and marks it, even when it is
  already in view.
- Renamed the project from LocalDocs to LocalFiles before public launch,
  including the `localfiles.org` domain, application branding, downloaded file
  naming, and private workspace package scope.
- Simplified Split PDF to a page interval (defaulting to one page) or custom
  ranges, while preserving existing split results and filenames.
- Zero-padded single-page Split PDF outputs and added padded `part-N-` prefixes
  to range-based outputs according to the result count, while preserving page
  ranges, PDF contents, individual downloads, and ZIP entries.
- Naturally sorted each newly added batch of Merge PDF files by filename while
  preserving the existing list and any manual reordering.
- Professionalized the application shell with a shared PDF file picker, more
  reliable hash navigation, clearer tool navigation hierarchy, compact hero
  spacing, and a centered content rail across major page regions.
- Made trust verification and unsupported Redact PDF limitations easier to find
  without changing the local-processing privacy model.

### Security and Privacy

- The Privacy section now separates what the app does from what Cloudflare, which
  hosts the site, receives. `PRIVACY.md` gives the details.
- Turned off the analytics script that Cloudflare had been adding to the public
  site. It was never part of the application.
- Updated Vite to fix vulnerabilities in the development server. The published
  application was not affected.

## 1.5.0-rc1 - Release Candidate

This is a prerelease for final validation and early feedback, not the final
`1.5.0` release.

### Added

- Local browser workflows for merging, splitting, reordering, rotating, and
  deleting PDF pages.
- Local removal of common PDF document metadata fields.
- ZIP export for multi-output Split PDF operations, including ZIP32 limit and
  stale-output safeguards.
- Persistent export results, clear/reset actions, collapsible workflow content,
  and drag-and-drop page reordering.
- Automated formatting, type checking, linting, unit testing, browser E2E
  testing, and production builds.

### Changed

- Improved Split PDF range validation and Metadata Removal filename handling.
- Aligned workflow labels, status announcements, and Delete Pages wording.

### Security and Privacy

- Document processing remains in browser memory with no document upload path.
- The application includes no analytics, telemetry, advertising, or tracking.
- Browser redaction remains intentionally unavailable because the current
  implementation cannot make a sufficiently strong redaction guarantee.
