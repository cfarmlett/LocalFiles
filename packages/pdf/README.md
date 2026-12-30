# packages/pdf

Thin PDF abstraction layer for LocalFiles.

This package defines the PDF adapter contract that the rest of the app should depend on. PDF implementation details stay behind this boundary so app code does not depend directly on a specific PDF library.

## Current API

- `PdfDocumentMetadata`
- `PdfProcessingError`
- `PdfAdapter`
- `LocalPdfAdapter`
- `StubLocalPdfAdapter`

`LocalPdfAdapter` is the browser-local implementation used by the V1 PDF
workflows. It uses `pdf-lib` behind the adapter interface to read metadata,
split PDFs, merge PDFs, reorder pages, rotate pages, delete pages, and remove
standard document metadata in memory.

Splitting and deleting pages use `extractPages.ts` instead of the page copying in
`pdf-lib`, which also copies the content of pages that a copied page refers to.
`resourceUse.ts` finds out which shared pictures, forms, patterns, and other
resources the kept pages use, so that the rest can be left out. If that cannot be
established, because a page is unreadable or viewers differ in what a name stands
for, the operation fails with the code `inseparable-pages`. This leaves out other
pages; it does not sanitize the pages that are kept.

`StubLocalPdfAdapter` is a safe test and placeholder adapter. It validates obvious bad inputs and then reports unsupported operations.

The package does not upload files, call the network, use the filesystem, collect telemetry, or assume server-side processing.

Metadata Removal clears common Info dictionary fields supported by the adapter.
It is not a forensic sanitizer and does not claim to remove every possible PDF
artifact, XMP packet, attachment, hidden stream, or historical revision.

## Future Backends

Additional adapters can later be implemented behind `PdfAdapter` using tools such as:

- PDF.js
- WASM-based PDF tooling

Those implementations should remain explicit, reviewable, and local-first. The app should continue depending on the adapter interface instead of a specific PDF library.
