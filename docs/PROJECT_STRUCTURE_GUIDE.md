# LocalFiles Project Structure Guide

This guide is the durable map of the repository. It explains where current
truth lives and where new information should go without cataloging every source
file.

## First Ten Minutes Back

Read these documents in order after time away:

1. [`README.md`](../README.md) — product purpose, current features, and setup.
2. [`PRIVACY.md`](../PRIVACY.md) — the user-facing processing and trust model.
3. [`RELEASE_HISTORY.md`](RELEASE_HISTORY.md) — what has already been built.
4. [`ROADMAP.md`](../ROADMAP.md) — current and later product direction.
5. [`FEATURE_BACKLOG.md`](FEATURE_BACKLOG.md) — unscheduled user-visible ideas.
6. [`setup/developer-setup.md`](setup/developer-setup.md) — local development.

## Repository Map

```text
/
|-- apps/web/                 Browser application
|-- packages/core/            Pure domain types and page-range rules
|-- packages/pdf/             PDF operations and thumbnails (pdf-lib, PDF.js)
|-- packages/ui/              Small shared React components
|-- packages/config/          Reserved shared-configuration package
|-- tests/                    Browser tests and fixtures
|-- docs/                     Planning, architecture, investigations, and history
|-- scripts/                  Repository-maintenance scripts
|-- README.md                 Product and contributor entry point
|-- PRIVACY.md                User-facing privacy and processing model
|-- ROADMAP.md                High-level product direction
|-- CHANGELOG.md              Verifiable release-by-release changes
|-- SECURITY.md               Vulnerability reporting and security scope
`-- package.json              Product version and workspace commands
```

Generated directories such as `node_modules`, `apps/web/dist`, `test-results`,
and `playwright-report` are not source and should not be documented as permanent
structure.

## Architecture at a Glance

LocalFiles is a static React/Vite application. Implemented document workflows
run in browser memory and do not use a document-processing backend.

```text
File selected by user
        -> workflow page and pure planning logic
        -> PdfAdapter
        -> LocalPdfAdapter / pdf-lib
        -> Uint8Array result
        -> user-chosen browser download
```

The main boundary is `packages/pdf`, which owns the PDF libraries. Split PDF, Merge
PDF, and Metadata Removal use its `PdfAdapter` interface. Separate entry points load
only when a tool needs them: `@localfiles/pdf/organize`, which Organize Pages
runs in a worker, `@localfiles/pdf/preview`, which draws the pages for Organize Pages,
Split PDF, Merge PDF, and Inspect PDF, and `@localfiles/pdf/inspect` and
`@localfiles/pdf/text`, which read what Inspect PDF shows.

pnpm applies `patches/pdf-lib@1.17.1.patch` to pdf-lib. `pnpm-workspace.yaml` says why. After
switching to a branch or version without it, run `pnpm install`.

## Where Relevant Code Lives

| Area                     | Location                                                                                    | Responsibility                                           |
| ------------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| App shell and navigation | `apps/web/src/App.tsx`                                                                      | Page composition, navigation, privacy copy               |
| PDF tool screens         | `apps/web/src/*Page.tsx`                                                                    | File input, browser state, validation feedback, actions  |
| Shared file selection    | `apps/web/src/fileWorkspace.ts`, `useFileWorkspace.ts`, `carriedFiles.ts`, `toolCatalog.ts` | Files chosen before a tool, and how they follow the user |
| Workflow planning        | `apps/web/src/*Workflow.ts`                                                                 | Mostly pure requests, plans, and output names            |
| Shared browser helpers   | `apps/web/src/exportResults.ts`, `pdfObjectUrl.ts`, `asyncOperationToken.ts`                | Object URLs of generated PDFs and other transient state  |
| Shared PDF output        | `apps/web/src/PdfOutputActions.tsx`, `ExportResultPanel.tsx`                                | Open and Download for each PDF, and the list of results  |
| Shared content risk      | `apps/web/src/PageRisk.tsx`                                                                 | Single-use review dialog for Split and Organize          |
| Shared tool controls     | `apps/web/src/BarButton.tsx`, `PositionForm.tsx`, `useBarNews.ts`, `icons.tsx`              | Bar buttons, Undo and Redo with their keys, and icons    |
| Dragging                 | `apps/web/src/useDrag.ts`                                                                   | Dragging pages or PDFs with a mouse or a finger          |
| Page thumbnail grids     | `apps/web/src/pageGrid`                                                                     | Page sizes, visible rows, thumbnails, and magnification  |
| Organize Pages           | `apps/web/src/organize`                                                                     | Page arrangement, its grid, bar, and worker              |
| Split points on pages    | `apps/web/src/split`                                                                        | Page groups, their grid, and the bar that lists files    |
| Order of merged PDFs     | `apps/web/src/merge`                                                                        | Order and its history, first pages, list, and bar        |
| Inspect PDF              | `apps/web/src/inspect`                                                                      | What a PDF contains, and the text of its pages           |
| Split ZIP generation     | `apps/web/src/splitZip.ts`                                                                  | Local ZIP32 creation and limits                          |
| Domain rules             | `packages/core/src/index.ts`                                                                | Shared types and page-range logic                        |
| PDF processing           | `packages/pdf/src`, apart from `preview.ts`                                                 | Adapter contracts and local PDF operations               |
| PDF thumbnails           | `packages/pdf/src/preview.ts`                                                               | Drawing pages with PDF.js                                |
| Shared UI                | `packages/ui/src/index.tsx`                                                                 | Small app-shell components                               |
| Tests                    | colocated `*.test.*`, `tests/e2e`                                                           | Unit, component, and browser coverage                    |
| Tests of the build       | `tests/production`                                                                          | Requests, storage, security policy, character maps       |
| Headers of the site      | `apps/web/public/_headers`                                                                  | Content security policy, as Cloudflare Pages sends it    |

`pageGrid` knows nothing about what a tool does with its pages. A tool keeps its own
tiles and actions, and takes from there:

- `usePageThumbnails` opens the PDF while the tool is in use, and frees it after.
- `usePageGrid` lays out the pages at the chosen size, names the ones to render, and
  keeps the user's place when the size changes.
- `PageGridFrame` adds the size controls around the grid.
- `usePageMagnifier` and `MagnifyButton` show one page large.
- `ThumbnailStore` draws only what is on screen, two pictures at a time.

An open preview holds the whole PDF and two workers. Merge PDF can have many PDFs, so
`merge/coverSource.ts` opens each one only while its first page is drawn, and the
pages of only one PDF are shown at a time. Previews never decide what is merged:
`mergeWorkflow.ts` gets the files of the list, in its order and without the removed
ones. Those stay selected, in Merge PDF and for all tools.

Split uses the preview plan for export and any confirmed retry. Preserve the
selected file, range order, duplicates and overlaps. Core's range normalizer
sorts and merges them.

Each application and package directory has a short README for its local
boundary. Use those before adding package-level prose here.

## Deferred maintenance questions

The post-1.7.1 investigation identified these opportunities for related work.
They are not prerequisites for new features.

- When a new tool needs previews, check whether it needs the four feature
  queries in `packages/pdf/src/preview.ts`. Only Organize currently uses the
  early warnings. Keep them there.
- When adding a file reader, compare the input and error handling in the three
  `*Workflow.ts` files. Share equivalent behavior only. Selection, cancellation
  and replacement have different timing across tools.
- If another grid or browser test needs them, check the repeated keyboard offsets
  and synthetic PDF cross-reference writers. Keep tool-specific focus behavior
  and deliberately malformed fixtures separate.
- Measure startup, preview transfer and memory with representative workloads
  before changing loading or retaining parsed documents. The inline Organize
  worker contributes to the shared download and permits offline export. Keep
  document lifetimes explicit. Revisit unused core APIs only with concrete
  consumers in mind.

## Documentation Map

| Question                              | Source of truth                                              |
| ------------------------------------- | ------------------------------------------------------------ |
| What is the product?                  | `README.md` and `docs/architecture/vision.md`                |
| How are decisions and work governed?  | `docs/PROJECT_AND_ENGINEERING_POLICY.md`                     |
| What may the site load?               | `docs/security/content-security-policy.md`                   |
| Why should users trust it?            | `PRIVACY.md`, `SECURITY.md`, `docs/security/threat-model.md` |
| What has shipped?                     | `docs/RELEASE_HISTORY.md` and `CHANGELOG.md`                 |
| What comes next?                      | `ROADMAP.md`                                                 |
| What features might be useful?        | `docs/FEATURE_BACKLOG.md`                                    |
| Why was a technical choice made?      | `docs/decisions`                                             |
| What future area has been researched? | `docs/investigations`                                        |
| How do I develop it?                  | `docs/setup/developer-setup.md` and `CONTRIBUTING.md`        |
| Where is historical project context?  | `docs/archive`                                               |

## Documentation Rules

- Keep the roadmap strategic; do not turn it into a task list.
- Keep the backlog user-facing. If a completed item could not appear in release
  notes, it probably does not belong there.
- Create an ADR only for a meaningful decision whose reasoning should survive
  the implementation.
- Create an investigation only when there is actual research or a set of open
  questions worth preserving. Investigation is not commitment.
- Move shipped outcomes into release history and the changelog.
- Archive superseded plans instead of keeping multiple files as current truth.
- Prefer updating an existing source of truth over adding a new document.

## Validation Commands

The normal repository checks are:

```bash
pnpm format:check
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
pnpm build
pnpm test:production
```

`pnpm test:production` tests the files that `pnpm build` wrote.

For documentation-only changes, at minimum check formatting, links, and the
diff. Run broader validation when documentation changes include executable
examples or when release policy requires it.
