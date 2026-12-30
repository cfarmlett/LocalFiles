# tests/e2e

Playwright end-to-end tests for the LocalFiles browser workflows.

The current suite exercises the app shell and implemented PDF workflows,
including export result behavior, stale-output invalidation, clear/reset flows,
Split ZIP export, Reorder drag-and-drop, and Metadata Removal. It also covers
choosing files before a tool, files that open slowly or fail, changes made while
a tool is running, whether files still contain pages that were removed, and PDFs
whose pages cannot be separated safely.

These tests are part of release validation alongside format, typecheck, lint,
and unit tests. They should preserve LocalFiles' local-first assumptions and keep
the no-external-request guarantee: no backend services, cloud uploads,
analytics, telemetry, accounts, or payments.
