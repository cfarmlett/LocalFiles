# apps/web

Browser application for LocalFiles.org.

This app is a Vite, React, and TypeScript browser app for local-first PDF tools.
The current workflows are Organize Pages, Split PDF, Merge PDF, Metadata
Removal, and Inspect PDF. The addresses of the former Reorder, Rotate, and Delete Pages tools open
Organize Pages.

The app has no backend, login, server upload path, analytics, telemetry, external fonts, trackers, or CDN assets. Page copy should continue to state plainly that files stay local in the browser.

Browser redaction remains intentionally unavailable. The app may show the
Redact PDF section only as a clear placeholder that makes no redaction claims.

## Result and ZIP lifecycle

Split PDF outputs are the canonical generated results. ZIP export is generated
lazily from the current results and must not rerun splitting. When inputs or
settings change, invalidate the ZIP export along with all stale outputs.

## Shared content in excluded pages

Split and Organize first refuse `inseparable-pages`. **Review risk** opens a
modal with Cancel focused. Acknowledging the consequence and choosing the
specific creation action authorizes one retry. Split retains the ordered plan,
source and affected positions. Organize transfers the refused bytes back to
the worker with the original arrangement. Neither rereads the file on retry.

The retry keeps uncertain shared content. Excluded text or pictures can be
recovered even when invisible. Keep the warning beside each affected result
and once beside Download ZIP. A new attempt starts safe. Dismissal, edits,
selection changes, intake, reset, clearing files and navigation discard a
pending review. An already confirmed job can finish while hidden. Keep its
warning and the usual stale-result checks. See [UX-011](../../docs/investigations/protective-refusals.md).
