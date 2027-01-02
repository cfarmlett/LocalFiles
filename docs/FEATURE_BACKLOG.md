# LocalFiles Feature Backlog

This backlog preserves user-visible capabilities worth considering. Inclusion
does not imply approval, scheduling, or commitment.

A candidate belongs here only if completing it could reasonably produce a
release-note entry. The section on assurance and hardening is an exception that the owner
approved. Implementation sketches, architecture choices, release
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

### UX-011: Override a Protective Refusal

**Status:** Complete for Split and Organize in 1.7.2.
[Independent implementation and closure reviews passed](RELEASE_HISTORY.md#172).

Sometimes LocalFiles could create a file, but refuses because it cannot establish its usual
assurances about confidentiality or document integrity. For example, it may be unclear whether
a page that is kept uses content of a page that is left out. Only this refusal has
a one-time exception, after review and explicit confirmation.

- Safe behavior stays the default. Existing protections stay unless they are explicitly
  overridden.
- The warning explains the specific risk in understandable terms.
- The user confirms it explicitly for the current operation. Nothing turns the protections
  off for good or everywhere.
- Protective refusals are kept apart from operations that are technically impossible, which
  cannot be overridden.
- Split identifies affected positions in the exact batch and warns on those files
  and the ZIP. Organize retries from the bytes the worker read. A correct appearance
  cannot establish that excluded content is gone.

See the [refusal inventory and review criteria](investigations/protective-refusals.md).
Merge remains deferred. Check all intents and identify every loss of alternatives
before comparing default-only output across viewers and print. Keep refusing
conflicting intents.

### UX-012: Tell PDFs With the Same Name Apart

**Status:** Deferred. Found in the review of 1.7.0 (F7).

**Priority:** Medium

Where a tool offers the selected PDFs, two with the same name and number of pages look alike
and have the same accessible name, also on their buttons for removal. The tools use the PDF
that was chosen, but users cannot tell which one that is. Show further details, as Merge PDF
does, and something else that differs if size and date are the same too.

### UX-013: Consistent Focus After Creating a File

**Status:** Deferred. Found in the review of 1.7.0 (F10).

**Priority:** Low

When a file is created with the keyboard, Organize Pages and Merge PDF move the focus to
Download PDF. Split PDF and Remove Metadata do not. Use one convention that also suits several
files and a ZIP, and check it with a screen reader.

### UX-014: Aligned Page References in Summaries

**Status:** Deferred until later UI polish. The owner proposed it on 2026-12-31, when
accepting the Ask PDF prototype. It does not block anything.

**Priority:** Low

In a summary by Ask PDF, place the references to source pages at the beginning of each point
instead of at its end. Keep them in a consistent, aligned column, so that they are easy to
scan even when the text beside them wraps. Choosing a reference still leads to its page, as
it does now. Ask PDF is an experiment that is not part of LocalFiles; see the
[AI features investigation](investigations/ai-features.md).

### UX-015: Web Links and Page References in Inspect PDF

**Status:** Complete in 1.8.1. [The independent closure review
passed](RELEASE_HISTORY.md#independent-reviews-for-181).

**Priority:** Medium

- Links to web addresses has every web link, once for each place. Each one on a page leads to
  that page. For the others, it says whether a bookmark or the document itself has the link, if
  that is known.
- Comments and annotations counts these links, but only lists one again if it says more than its
  address, such as a description, an author, or a second action.
- Attached files, scripts, other actions, form fields, and signatures now lead to their pages too,
  wherever these can be determined.
- The address that a link had before it was changed is labeled as a former one, and not counted as
  a link. Only what the outline of the document has is called a bookmark.

The [PDF inspection investigation](investigations/pdf-inspection.md#page-references) says what has
no page reference, and why.

### UX-016: Form Fields Recognized by Their Entries Alone

**Status:** Deferred. Found while correcting UX-015 for 1.8.1.

**Priority:** Low

If a part of a PDF is on no page, and has a name and events like those of a form field (`/T` and
`/AA`), Inspect PDF says that a web link in its events is in a form field. It does not check
whether the form of the document has that field. The address itself is right, and the count of form
fields is not affected. Use the list of fields of the document instead, as for bookmarks.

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

## Assurance and Hardening

### PRIV-001: Keep Less in Memory After Clear Files

**Status:** Deferred. Found in the review of 1.7.0 (F6).

**Priority:** Medium

After Clear files, the browser's reference to a file chosen before a tool can stay for a while,
and names from inside a PDF stay in the PDF library until the page is closed or reloaded. The
review found no storage, no transmission, and no way for a user to get a cleared document back.
[PRIVACY.md](../PRIVACY.md) describes this since 1.7.1. Investigate both causes, and whether to
read documents in a worker that can be ended. Do not promise secure erasure.

### PRIV-002: Stricter Automated Privacy Checks

**Status:** Complete in 1.8.1. [The independent closure review
passed](RELEASE_HISTORY.md#independent-reviews-for-181).

**Priority:** Medium

[Tests of the production build](../tests/production/README.md) use all five tools, in
Chromium, Firefox, and WebKit. Until shortly after the page is left, they compare the requests that
pass their proxy, those of workers included, and the addresses that the browser reports for the
main frame with exact lists. They sample the storage of the browser while the page is open, after
it was left, and after going back to it. 31 deliberate violations show that the tests notice them,
where the browser has the feature in question.

This is not continuous monitoring. Something stored and removed between two samples can be missed,
and so can some blocked attempts while the page is left. See [what can be
missed](../tests/production/README.md).

### SEC-001: Content Security Policy

**Status:** Complete in 1.8.1. The checks on the Cloudflare preview passed. Open PDF in Safari on an
Apple device is not tested yet; the owner [deferred this check](RELEASE_HISTORY.md#deferred-checks).

**Priority:** Medium

The [content security policy](security/content-security-policy.md) permits only what LocalFiles
uses, and no other site can show it in a frame. The HSTS header is not part of this. It concerns
the whole domain and is hard to undo, so the owner decides about it separately.

### CI-001: WebKit Tests That Never End

**Status:** Deferred. The cause is outside of LocalFiles.

**Priority:** Low

About once in 200 runs, a browser test in WebKit passes all of its checks and then runs into its time
limit, because closing the browser never ends. See the
[findings](RELEASE_HISTORY.md#webkit-tests-that-never-end). Until it is corrected in Playwright
or WebKit, repeat a run that fails only in this way. Check this again when Playwright is updated.

## New Local Capabilities

### DOC-INSPECT-001: Document Inspection

**Status:** First version complete in 1.8.0 as Inspect PDF.
[The independent closure review passed](RELEASE_HISTORY.md#180). The
[PDF inspection investigation](investigations/pdf-inspection.md) says what it can and cannot
detect.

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
