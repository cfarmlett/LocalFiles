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
