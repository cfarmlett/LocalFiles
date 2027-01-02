# LocalFiles Threat Model

## Scope

This document covers realistic early risks for LocalFiles as a local-first browser PDF utility. It focuses on common users handling sensitive personal, legal, tax, medical, business, or administrative documents.

It does not assume protection against compromised devices, malicious browser extensions, targeted nation-state attackers, or users who intentionally share their own files.

## Assets To Protect

- Document contents
- Document filenames and metadata
- Page selections, redaction regions, and workflow choices
- Generated output files
- User privacy expectations
- LocalFiles source code, release artifacts, and dependency chain
- Future account, billing, support, or hosted-processing data if those features are added

## Trust Boundaries

- User device and browser
- LocalFiles application code loaded in the browser
- Third-party dependencies bundled into the app
- Browser APIs used for file selection, download, storage, or workers
- Future optional hosted services, if introduced
- Future payment, support, or account providers, if introduced

The current architecture should treat files selected by users as local browser data. No server-side trust boundary should be crossed unless a future feature makes that explicit before any upload occurs.

## Attack Surfaces

- Client-side PDF parsing and manipulation code
- Malformed or hostile PDF files
- Browser file handling and download flows
- Dependency vulnerabilities or malicious package updates
- Cross-site scripting through filenames, metadata, or generated document text
- Build and release pipeline compromise
- Documentation or UI copy that overstates privacy guarantees
- Future hosted processing endpoints
- Future account, payment, support, or analytics-like integrations

## Privacy Risks

- Accidental file upload caused by unclear UI or implementation mistakes
- Logging document names, metadata, page text, or workflow details
- Telemetry that reveals sensitive behavior even without file contents
- Third-party scripts, including any the hosting provider adds to the page,
  observing user activity
- Browser storage retaining documents or derived data unexpectedly
- Users misunderstanding whether a feature is local or server-side
- Content of removed pages staying in a generated file, where it is not shown but
  can be recovered
- Metadata values staying in a generated file after their fields were removed
- Users taking a result of Inspect PDF for proof that a PDF is safe or has no hidden content
- Content that a PDF hides on a layer becoming visible in a generated file, or users
  taking a hidden layer for removed content

## Dependency Risks

PDF tooling is a high-risk dependency area because parsers handle complex, attacker-controlled input. Risks include:

- Vulnerabilities in PDF libraries, WASM modules, or transitive packages
- Large dependency trees that are hard to audit
- Packages that add network behavior, tracking, or unexpected side effects
- Supply-chain compromise during install, build, or release

LocalFiles uses two PDF libraries. `pdf-lib` reads and writes documents in every
tool. PDF.js reads and draws pages in Organize Pages, Split PDF, Merge PDF, and Inspect
PDF, where it also reads their text. Merge
PDF uses it to draw the first pages of PDFs in or near the visible part of the list.
It draws up to two covers at a time and closes each preview after drawing it. Both
libraries handle untrusted files, so security updates for either need prompt attention.
PDF.js parses documents in a worker, does not run scripts from PDFs, and is served with
the application; its fonts and decoders are included, so that a document cannot cause a
request. The browser requests PDF.js itself once, as one file of the application, when
one of these tools first shows a PDF. Like any request for the site, the host sees it,
and it contains nothing about the document.

The project patches `pdf-lib` (`patches/pdf-lib@1.17.1.patch`), because it wrote some valid
names as different ones, which could show hidden layers. The patch is part of the
repository, the lockfile records its hash, and pnpm applies it on every install. Any
update of `pdf-lib` has to keep that correction.

Mitigations should include limiting dependencies, reviewing PDF-related packages carefully, pinning versions through the lockfile, keeping dependencies updated, and isolating PDF adapters behind internal interfaces.

## Future Server-Side Feature Risks

LocalFiles may later add premium hosted convenience, batch processing, support, or workflow features. Those features would create new risks:

- Files or metadata leaving the user's device
- Retention of uploaded or generated documents
- Access control mistakes
- Operational logging of sensitive data
- Payment or account data exposure
- Support workflows that request too much user information

Any server-side feature should be opt-in, clearly labeled before upload, technically separated from local-only workflows, and documented with retention and deletion behavior.

## Mitigations

- Prefer local browser processing whenever feasible.
- Do not add application-level analytics, telemetry, behavioral tracking,
  third-party analytics scripts, ads, trackers, or dark-pattern scripts.
- Do not transmit document contents or metadata for analytics.
- After each release, load the public site in a real browser and check for
  scripts or requests the application did not add. The host can add them only for
  browsers, so the source, the build, and command-line requests do not show them.
- Require explicit owner approval, and reconsider the affected privacy
  commitments, before any future application-level analytics.
- Do not upload files unless a feature clearly requires it and the user explicitly chooses it.
- Keep UI copy plain about what happens to files.
- Treat PDF redaction as high risk and avoid fake redaction.
- Do not ship browser redaction unless the implementation can satisfy the
  project's definition of successful redaction.
- When pages are left out of a file, do not follow references to them, and test
  what the file contains, not only what it shows.
- Decide what a kept page uses by reading its content by the rules of PDF, never by searching
  it for text. Treat a use as certain only if it is written in a way for which every viewer it
  was compared with is known to find it. That one of them does is not enough. Treat all else as
  unclear. By default create no file if a removed page may use that object and
  no kept page certainly uses it. This rests on tests with known kinds of content.
  It is not a proof that viewers agree on every PDF.
- Only for `inseparable-pages`, allow a single explicitly confirmed retry retaining
  uncertain resources. Recoverable excluded content can be invisible. Identify and
  warn on each affected Split output and once at ZIP download, or on the Organize
  result. Never loosen other filters or release part of a failed batch.
  Reuse the exact request and bytes, including those transferred back by the
  Organize worker. Discard pending consent and release the retry on dismissal,
  intake, changes, navigation or a new attempt. Never persist it. Consume it
  before starting work and reject stale results as usual. See
  [UX-011](../investigations/protective-refusals.md).
- Do not confuse this with a viewer that stops early on a damaged page, as PDF.js does at a
  pattern that does not exist. What the page uses after that is not unclear: other viewers
  show it, so it stays, even if the preview does not show it.
- When metadata is removed, delete the values too, but only those that nothing else in the
  document refers to. Say next to the tool and its result that values can stay elsewhere, and
  do not describe this as sanitization.
- Copy the settings that hide layers together with the pages that use them, and create
  no file if several merged documents have layer settings that cannot all be kept. Say
  plainly that hidden layers stay in the file.
- Show what Inspect PDF finds as plain text. Never run a script or an action, open an
  attached file, or make an address from a PDF a link. Say "none" only if every object
  could be read, and say that a result may be incomplete if a part of it could not. Never
  say that a signature is valid, and give a certification only as what the PDF says.
- Avoid rendering untrusted filenames or metadata as HTML.
- Keep PDF processing behind adapter interfaces.
- Keep dependencies small, reviewable, and documented.
- Avoid storing documents in browser storage unless the user explicitly asks for persistence.
- Add tests for privacy-sensitive assumptions, such as no upload path in local workflows.
  [`tests/production`](../../tests/production/README.md) uses every tool of the built application,
  permits only an exact list of requests, and samples the storage at several points, where it has to
  be empty. Show that each such test notices a
  violation.
- Let browsers refuse what the application does not need, with the
  [content security policy](content-security-policy.md). Never loosen it in advance for a
  feature that does not exist.
- Review future hosted features separately before implementation.

## Non-Goals

- Perfect confidentiality on compromised devices
- Protection from malicious browser extensions
- Enterprise compliance claims before the system is designed and reviewed for them
- Guarantees that all future workflows will be local-only

The goal is a technically honest, understandable privacy posture: local by default, explicit when not local, and conservative about claims.

## Current Processing Model

For implemented V1 workflows, the expected data flow is:

```text
User PDF -> Browser memory -> Local processing -> Download
```

There is no upload step, backend processing step, analytics pipeline, telemetry
pipeline, or cloud storage step in current local workflows.

This describes the application. The hosting infrastructure that serves it still
receives request information when the site is loaded. Privacy-conscious
hosting-level operational monitoring, such as aggregate traffic and availability
metrics, is permitted.

## Redaction Position

Browser redaction is intentionally unavailable in V1. The completed capability
assessment concluded that the current browser-only stack cannot confidently
remove targeted information from all recoverable PDF representations or verify
that removal afterward.

LocalFiles should not imply that drawing boxes, hiding content visually, or
removing only some PDF structures is successful redaction. Future desktop or
native research may revisit redaction, but any implementation must be reviewed
against the project's redaction definition before it becomes product work.
