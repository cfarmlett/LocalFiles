# LocalFiles Roadmap

This roadmap records major product direction, not every possible feature. It
uses horizons instead of dates because LocalFiles is maintained by a solo
developer and priorities may change after feedback.

Ideas become commitments only when they are moved into a defined release.
User-visible candidates live in [the feature backlog](docs/FEATURE_BACKLOG.md),
and unresolved technical questions live in `docs/investigations`.

## Current: Learn From V1.6

Version `1.6.0` is public at [localfiles.org](https://localfiles.org).

- Fix trust, correctness, accessibility, and workflow issues found through
  feedback.
- Test the main workflows, above all Organize Pages, with a screen reader, and check
  the site in Safari on an iPhone or another Apple device when one is available.
  Automated tests are not a substitute for either.
- Finish turning off Cloudflare's network error reporting. It was turned off in
  the dashboard, but the site still advertised it on 2026-12-29. Once the `NEL`
  response header is gone, update [PRIVACY.md](PRIVACY.md).

## Next: Version 1.7.0, Visual Split and Visual Merge

The owner decided to release both together, so that Split PDF and Merge PDF show
pages in the same way as Organize Pages. Both are implemented on a local branch and
are not released.

On 2026-12-30, the owner completed acceptance of Split PDF, Merge PDF, and the
interface they share with Organize Pages, such as magnified pages and the actions for a
generated PDF. It covered a desktop computer and a real Android phone. The correction of
hidden layers below came after it.

Before the release:

- Update [PRIVACY.md](PRIVACY.md). It says that only Organize Pages draws pages and
  downloads the extra application file for it. Split PDF and Merge PDF do so too.
  Merge PDF does it as soon as PDFs are selected, for their first pages.
- Update the [threat model](docs/security/threat-model.md), which names Organize
  Pages as the only tool that reads documents with PDF.js.
- Have the correction for hidden layers, PDF-LAYERS-001 in the
  [backlog](docs/FEATURE_BACKLOG.md), reviewed independently, and check a split and a
  merged PDF in Adobe Acrobat.

## Next: Strengthen the Core PDF Toolkit

- Apply feedback-driven usability and visual polish.
- Make output naming and export behavior more predictable.
- Evaluate document inspection and verifiable sanitization without weakening
  the local-processing model or overstating guarantees.

## Later: Extend Page Preview and Visual Editing

Organize Pages introduced local page thumbnails in 1.6.0, and 1.7.0 is planned to
bring them to Split and Merge. Build on them so users can inspect pages without an
external PDF viewer. Treat previews as inspection infrastructure, not merely visual
polish.

## Later: Expand Local Workflows

Potential directions include focused file conversion, batch processing,
verifiable PDF sanitization, and local OCR where it supports a validated
workflow. Broad catalogs and standalone feature parity are lower priorities.
Scope and sequencing will depend on real usage, browser constraints, trust
requirements, explicit user control, accessibility, and maintenance cost.

## Explore: Capabilities That Need Research

Document inspection, verifiable sanitization, redaction, a desktop application,
and AI-assisted document features require separate trust and feasibility work
before they can enter a release plan. AI-assisted tools are a lower near-term
priority. Investigation does not imply commitment.

## Roadmap Rules

- Keep this file short and milestone-oriented.
- Record individual feature ideas in `docs/FEATURE_BACKLOG.md`.
- Record technical choices in `docs/decisions`.
- Record research and open questions in `docs/investigations`.
- Record completed work in `docs/RELEASE_HISTORY.md` and `CHANGELOG.md`.
