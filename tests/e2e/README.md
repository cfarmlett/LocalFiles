# tests/e2e

Playwright end-to-end tests for the LocalFiles browser workflows.

The current suite exercises the app shell and implemented PDF workflows,
including export result behavior, stale-output invalidation, clear/reset flows,
Split ZIP export, Organize Pages, and Metadata Removal. It also covers
choosing files before a tool, files that open slowly or fail, changes made while
a tool is running, whether files still contain pages that were removed, and PDFs
whose pages cannot be separated safely.

Most tests run in Chromium. The metadata date cases in `file-first.spec.ts` run in
both Chromium and WebKit because browsers can interpret invalid dates differently.
`webkit-dragging.spec.ts` runs in WebKit, the engine of Safari, because only there
does a drag also select text.

These tests are part of release validation alongside format, typecheck, lint,
and unit tests. They should preserve LocalFiles' local-first assumptions and keep
the no-external-request guarantee: no backend services, cloud uploads,
analytics, telemetry, accounts, or payments.
