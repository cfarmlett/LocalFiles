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

### UX-001: Streamlined Export Flow

**Status:** Candidate. Since 1.7.0, every tool offers the same actions for a generated
PDF.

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

### UX-010: Blank Page Area After Choosing a PDF Again

**Status:** Deferred. Found in the review of 1.7.0. 1.6.0 does this as well.

If a short PDF finishes opening while the list of Use a different PDF is shown, choosing it
again can leave the area for its pages empty. Changing the size of the window brings the
pages back. No wrong file is created.

### METADATA-001: Remove Metadata Right After Choosing Another PDF

**Status:** Deferred. Found while the same gap was closed in Organize Pages and Split PDF.

If Remove Metadata is pressed after another PDF was chosen, but before the tool has taken it
in, the new file can be made from the previous PDF while the page names the chosen one. The
tool also goes on saying that it is reading the PDF until it is reset. The gap is normally
a few milliseconds. `isReplacedFile`, which the other two tools use, should close it here
as well.

### FN-001: Consistent Output Filenames

**Status:** Candidate

Make generated filenames predictable across workflows, avoid repeated
operation suffixes, and handle long or awkward source names cleanly.

### PDF-THUMB-002: Expanded Page Preview Viewer

**Status:** Candidate. Since 1.7.0, every page can be magnified. Next, previous, and
further zoom are not part of that.

**Priority:** Medium

Let users open a thumbnail in a larger, readable preview with next/previous
navigation and practical zoom controls. Reuse the viewer across page-based
workflows so users can inspect page contents without opening an external PDF
viewer.

### SPLIT-003: Thumbnail-Assisted Custom Ranges

**Status:** Candidate. Since 1.7.0, both stay in step, except for ranges that overlap or
are not in page order.

**Priority:** Low

Keep visual selections and Custom Ranges synchronized in both directions so
users can switch between visual editing and precise range input without losing
context.

### SPLIT-004: Shorter Ranges Without Page Previews

**Status:** Deferred. Found in the closure review of 1.7.0.

If the pages of a PDF cannot be shown, choosing Split every 5 pages and then Custom Ranges
fills in single pages, such as `1, 2, 3`, instead of `1-5, 6-10, 11-13`. The field then
keeps the ranges that Split PDF filled in itself, as if they had been typed. The summary
and the new files match the field, so no file is wrong. Keep only ranges that the user
typed.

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
