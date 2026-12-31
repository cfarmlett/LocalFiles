# LocalFiles Roadmap

This roadmap records major product direction, not every possible feature. It
uses horizons instead of dates because LocalFiles is maintained by a solo
developer and priorities may change after feedback.

Ideas become commitments only when they are moved into a defined release.
User-visible candidates live in [the feature backlog](docs/FEATURE_BACKLOG.md),
and unresolved technical questions live in `docs/investigations`.

## Current: Learn From V1.7

Version `1.7.0` is public at [localfiles.org](https://localfiles.org).

- Fix trust, correctness, accessibility, and workflow issues found through
  feedback.
- Test the main workflows, above all those that show pages, with a screen reader, and
  check the site in Safari on an iPhone or another Apple device when one is available.
  Automated tests are not a substitute for either.
- Finish turning off Cloudflare's network error reporting. It was turned off in
  the dashboard, but the site still advertised it on 2026-12-29. Once the `NEL`
  response header is gone, update [PRIVACY.md](PRIVACY.md).

## Now: Release Version 1.7.1

Version `1.7.1` corrects what independent reviews of 1.7.0 found: files that kept content of
pages that were left out, hidden layers that became visible, and metadata that stayed. It is
prepared but not released. The [release history](docs/RELEASE_HISTORY.md) describes it. The
final independent review passed.

Before the release:

- Have CI pass on Linux.
- Check the Cloudflare preview of the release candidate, and have the owner accept it.
- Get the owner's authorization, because merging to `main` publishes the site.

## Next: Strengthen the Core PDF Toolkit

- Apply feedback-driven usability and visual polish.
- Make output naming and export behavior more predictable.
- Evaluate document inspection and verifiable sanitization without weakening
  the local-processing model or overstating guarantees.

## Later: Extend Page Preview and Visual Editing

Organize Pages introduced local page thumbnails in 1.6.0, and 1.7.0 brings them to
Split and Merge. Build on them so users can inspect pages without an external PDF
viewer. Treat previews as inspection infrastructure, not merely visual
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
