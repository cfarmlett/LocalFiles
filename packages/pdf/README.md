# packages/pdf

Thin PDF abstraction layer for LocalFiles.

PDF implementation details stay in this package so app code does not depend directly on a specific PDF library.

## Current API

- `@localfiles/pdf`: `PdfAdapter`, `LocalPdfAdapter`,
  `PdfDocumentMetadata`, `PdfProcessingError`, `InseparableSplitError` and `IncompatibleLayersError`
- `@localfiles/pdf/organize`: `organizePages`
- `@localfiles/pdf/preview`: `openPdfPreview`
- `@localfiles/pdf/inspect`: `inspectPdf`
- `@localfiles/pdf/text`: `extractPdfText`

`LocalPdfAdapter` uses `pdf-lib` to read metadata, split PDFs, merge PDFs, and
remove standard document metadata in memory.

`organizePages` reorders, rotates, and deletes pages in one step. If every page
stays, it changes a copy of the document in place, so nothing gets lost. If pages are
deleted, it copies the kept pages into a new document, and `documentFeatures.ts` adds
back features of the kept pages, such as bookmarks and form fields, and the document
properties. That is a fixed list. Attached files and scripts of the document are not on
it, and anything unknown is left out, because it could hold content of deleted pages.
The same applies to the actions of bookmarks and of the document: only known ones that
lead somewhere are copied, each with its known entries and without files inside it.
The result says whether files, scripts, tags, or a valid signature were lost.

`openPdfPreview` draws pages with PDF.js. The PDF.js workers, fonts, and decoders are
part of the bundle, so a document cannot cause a request.

`inspectPdf` says what a PDF contains beside its visible pages. A count of zero means that
there is none only if `isComplete` is true. The `content` of a page is `unreadable` if any part
of it is, even if text was found. A PDF without pages is refused. A signature is found, never
verified.
`extractPdfText` reads the text of each page and can be cancelled. Both are for
Inspect PDF, and neither runs or changes anything in the PDF. The
[investigation](../../docs/investigations/pdf-inspection.md) says what they cannot detect.

Splitting and deleting pages use `extractPages.ts` instead of the page copying in
`pdf-lib`, which also copies the content of pages that a copied page refers to.
`resourceUse.ts` finds out which shared pictures, forms, patterns, and other
resources the kept pages use, so that the rest can be left out. If that cannot be
established, because a page is unreadable or viewers differ in what a name stands
for, a possible use shared only with excluded pages causes `inseparable-pages` by default.

`InseparableSplitError.outputIndexes` lists every affected zero-based position,
including repeated ranges. Only after review may the caller pass those positions
as `keepUncertainResourcesFor` on the identical batch, or `keepUncertainResources: true`
on an identical Organize deletion. The copier still traces uses and filters unrelated
resources. It keeps uncertain ones that might be needed. Excluded content can then
be recoverable even when invisible. Neither path sanitizes a document. Technical
errors still reject the entire operation.

Which layers are hidden is a setting of a document, so pages alone would show what the
source hides. `copyLayerSettings` in `documentFeatures.ts` copies it for the layers that
the copied pages use. Splitting, deleting pages, and merging all use it. If several merged
documents have layers, `mergeLayers.ts` combines their settings into one configuration
that gives each layer the state it has in its own document. That fails with the code
`incompatible-layers` if one of these documents has alternative configurations, which
cannot be kept, or if their intents differ. Hidden content stays in the file.
Only the entries that such settings consist of are copied, never a page, a stream, or a
private entry that they refer to.

The package does not upload files, call the network, use the filesystem, collect telemetry, or assume server-side processing.

Metadata Removal clears common Info dictionary fields supported by the adapter.
It is not a forensic sanitizer and does not claim to remove every possible PDF
artifact, XMP packet, attachment, hidden stream, or historical revision.

## Future Backends

Other PDF libraries can later replace the current ones inside this package. They should remain explicit, reviewable, and local-first.
