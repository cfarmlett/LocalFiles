# LocalFiles Feature Backlog

This backlog preserves user-visible capabilities worth considering. Inclusion
does not imply approval, scheduling, or commitment.

A candidate belongs here only if completing it could reasonably produce a
release-note entry. Implementation sketches, architecture choices, release
chores, and completed work belong elsewhere.

Statuses:

- **Planned**: selected for the next suitable implementation window.
- **Candidate**: useful idea that has not been scheduled.
- **Investigating**: blocked on feasibility, trust, or product research.
- **Deferred**: intentionally postponed until the product or architecture
  matures.

## Workflow Improvements

### RP-002: Advanced Page Ordering Input

**Status:** Candidate

Allow users to describe a page order in Organize Pages with page and range syntax,
such as `5-10,11-20,1-4`.

### MP-001: Drag-and-Drop Merge Reordering

**Status:** Planned for 1.7.0. Implemented on a local branch, together with first pages, Undo
and Redo, removed PDFs that can be restored, and a view of all pages of a PDF.

Allow selected Merge PDF files to be reordered by dragging while retaining
keyboard-accessible controls.

### UX-001: Streamlined Export Flow

**Status:** Candidate. On a local branch for 1.7.0, Organize Pages, Split PDF, and
Merge PDF offer the same actions for a generated PDF.

Make processing, success feedback, and download actions consistent across tools
so users do not have to learn a different completion flow for each workflow.

### UX-008: Full Width After Turning a Phone

**Status:** Candidate

After a phone is turned from landscape back to portrait, let the page fill the width
of the screen at once. During the acceptance test of 1.6.0 in Chrome on Android, it
sometimes filled only part of the width until further swiping. The cause has not been
investigated.

### UX-009: Visual Design and Recognizable Actions

**Status:** Deferred until after 1.7.0. The owner proposed it on 2026-12-30.

Make actions easier to recognize and give LocalFiles a more distinctive, professional
look, without losing its calm:

- Consistent, recognizable icons for actions.
- A restrained but more distinctive color palette.
- A clearer hierarchy of primary, secondary, and potentially disruptive actions.
- A warmer, distinct treatment for Clear files.
- Refined typography, spacing, backgrounds, borders, and interaction states.

Explore design references and mockups first, then implement one cohesive refresh instead
of separate changes. The [UX design brief](UX_DESIGN_BRIEF.md) still applies.

### FN-001: Consistent Output Filenames

**Status:** Candidate

Make generated filenames predictable across workflows, avoid repeated
operation suffixes, and handle long or awkward source names cleanly.

### PDF-THUMB-001: Page Thumbnails in Other Tools

**Status:** Planned for 1.7.0. Implemented for Split PDF and Merge PDF on a local branch.

**Priority:** High

Show the page thumbnails of Organize Pages in Split PDF and in future page-based
tools. Keep documents local, give meaningful context for text-heavy pages, and
remain usable on mobile. Later inspection, preview, and visual-editing features
build on this.

The [Organize Pages investigation](investigations/organize-pages.md) describes the
current thumbnails.

### PDF-THUMB-002: Expanded Page Preview Viewer

**Status:** Candidate. On a local branch for 1.7.0, every thumbnail can be shown
large. Next, previous, and further zoom are not part of it.

**Priority:** Medium

Let users open a thumbnail in a larger, readable preview with next/previous
navigation and practical zoom controls. Reuse the viewer across page-based
workflows so users can inspect page contents without opening an external PDF
viewer.

**Depends on:** PDF-THUMB-001

### SPLIT-002: Visual Split Point Editor

**Status:** Planned for 1.7.0. Implemented on a local branch.

**Priority:** Medium-High

Show pages in order and let users click or tap between previews to add or
remove split points. Generate outputs from those boundaries so users do not
have to calculate ranges manually.

**Depends on:** PDF-THUMB-001; PDF-THUMB-002 may enhance the workflow.

### SPLIT-003: Thumbnail-Assisted Custom Ranges

**Status:** Candidate

**Priority:** Low

Keep visual selections and Custom Ranges synchronized in both directions so
users can switch between visual editing and precise range input without losing
context.

**Depends on:** PDF-THUMB-001

### PDF-LAYERS-001: Keep Hidden Layers Hidden

**Status:** Planned for 1.7.0. Implemented on a local branch, waiting for an independent
review.

A PDF can contain layers that viewers hide, such as notes or alternative versions.
Which layers are hidden is a setting of the document, not of its pages. Up to 1.6.0,
Split PDF and Merge PDF do not copy these settings, so content on a hidden layer can
become visible in the new file. Files made that way have to be made again from the
originals.

Now both keep them, in the same way as Organize Pages:

- Split PDF copies the settings of the layers that the pages of each file use, and no
  names of other layers.
- Only entries that layer settings are made of are copied. Private entries and metadata
  are not, nor is a page or a stream that a setting refers to by mistake. They could make
  the file unreadable or bring along content of removed pages.
- Merge PDF keeps the settings of a PDF that is the only one with layers. For several, it
  gives each layer the state it has in its own document, and joins the lists of layers,
  exclusive groups, locks, and rules for the screen and for print.
- Merge PDF refuses to combine several PDFs with layers if one of them has alternative
  layer configurations. They cannot be kept, and Chrome uses an alternative instead of
  the default if its intent is explicitly "View", so hidden content could become visible
  there. PDFs with different layer intents, the setting that says which layers count at
  all, are refused as well. The message names the PDFs and says what to do.

This is not redaction: hidden content stays in the file. Known limitations:

- The refusal covers every alternative configuration, also those that would change
  nothing. Joining alternatives of several PDFs is not planned without a real need.
- Actions and scripts of a document are not kept, so a layer that only they hide is
  shown. The page previews show it too.
- Viewers differ. For example, Chrome shows annotations on hidden layers, also in the
  original.

## New Local Capabilities

### DOC-INSPECT-001: Document Inspection

**Status:** Investigating

Investigate whether LocalFiles can reliably inventory sensitive or hidden PDF
features before modification, including standard metadata, XMP, attachments,
annotations and comments, forms, scripts and actions, optional content and
layers, OCR text layers, signatures, structure data, and suspicious residual
objects.

The result should help users understand what is present and establish evidence
for later sanitization or redaction decisions.

### PDF-SAN-001: Verifiable Sanitization

**Status:** Investigating

Investigate a sanitization workflow that reports what was found, what was
removed, what failed, what was not checked, and what residual risks remain.
The result should include a clear human-readable report and may also provide a
machine-readable verification receipt.

This would extend—not overstate—the current Metadata Removal tool.

**Depends on:** DOC-INSPECT-001 or an equivalent inspection model.

### File Conversion Tools

**Status:** Deferred

Evaluate focused local workflows such as PDF to images, images to PDF, text
extraction, and PDF compression. Each workflow should be considered separately
based on user value, output quality, browser cost, and fit with a complete
LocalFiles workflow. A broad conversion catalog is not a primary
differentiation strategy. See the [file conversion investigation](investigations/file-conversion.md).

### Batch Processing

**Status:** Deferred

Apply supported operations to multiple files in one local workflow. Batch work
should follow validation of the single-document experience and browser resource
limits.

### Local OCR

**Status:** Investigating

Make scanned documents searchable or extractable without uploading them.
Engine size, language support, accuracy, accessibility, and browser performance
need research before scheduling; see the [OCR investigation](investigations/ocr.md).
Standalone OCR is a lower priority than OCR that supports inspection,
accessibility, sanitization, or redaction assurance.

### PDF-REDACT-001: Redaction Assurance

**Status:** Investigating

Investigate what would be required to make an honest, explicit guarantee that
selected content is gone. The model must combine destructive redaction with
independent verification and adversarial fixtures covering text extraction,
object scanning, OCR and images, annotations, metadata, attachments, and other
hidden content.

The current browser stack does not meet this standard. Any future workflow must
define guarantee levels and explain what each level does and does not cover;
see the [redaction investigation](investigations/redaction.md).

Potential user-visible extensions include search-assisted and pattern-assisted
candidate selection, but user review and conservative claims remain mandatory.

### Desktop Application

**Status:** Deferred

Package local workflows in a desktop application when browser limits or demand
justify the additional distribution, signing, update, and platform burden. See
the [desktop application investigation](investigations/desktop-app.md).

### AI-Assisted Document Tools

**Status:** Deferred

Explore optional capabilities such as summaries, classification, extraction,
and question answering. Any proposal must define where models run, what data
leaves the device, what users are told, and whether a genuinely local option is
practical. These tools are a lower near-term priority than core workflow
quality and verifiable document-safety work.

See the [AI features investigation](investigations/ai-features.md).

## Where Other Information Goes

- Shipped features: `docs/RELEASE_HISTORY.md` and `CHANGELOG.md`
- Major direction: `ROADMAP.md`
- Technical decisions: `docs/decisions`
- Feasibility research: `docs/investigations`
- Implementation tasks: issue tracker or a short-lived task brief
