# tests/e2e

Playwright end-to-end tests for the LocalFiles browser workflows.

The current suite exercises the app shell and implemented PDF workflows,
including export result behavior, stale-output invalidation, clear/reset flows,
Split ZIP export, Organize Pages, and Metadata Removal. It also covers
choosing files before a tool, files that open slowly or fail, changes made while
a tool is running, whether files still contain pages that were removed, and PDFs
whose pages cannot be separated safely.

`removed-pages.spec.ts` covers both the default refusal and a one-time
confirmation. Check the downloaded objects as well as visible output. Some
test PDFs deliberately leave recoverable content in a confirmed file.
For the production build, block HTTP and HTTPS after preview and verify that
creation and downloads still work. WebKit's simulated offline mode can also
block local Blob workers.

Most tests run in Chromium. The metadata date cases in `file-first.spec.ts` run in
both Chromium and WebKit because browsers can interpret invalid dates differently.
`removed-pages.spec.ts` also checks WebKit's native Undo while the risk dialog
is open. `webkit-dragging.spec.ts` runs in WebKit, the engine of Safari, because only there
does a drag also select text.

These tests are part of release validation alongside format, typecheck, lint,
and unit tests. They should preserve LocalFiles' local-first assumptions and keep
the no-external-request guarantee: no backend services, cloud uploads,
analytics, telemetry, accounts, or payments.
