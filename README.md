# LocalFiles

Privacy-first PDF tools that run locally in the browser.

LocalFiles currently focuses on common PDF workflows for people who do not want
to upload sensitive files to unknown servers. The browser app has no backend,
accounts, analytics, telemetry, ads, trackers, or server upload path for the
implemented V1 workflows.

For the implemented workflows, documents remain in browser memory and are not
uploaded to a LocalFiles document-processing server. See the
[privacy and processing model](PRIVACY.md) for the exact current behavior and
limits.

## Project Status

LocalFiles is public at [localfiles.org](https://localfiles.org), which serves
`main`. This checkout declares version `1.8.1`.

## Implemented Features

- Organize Pages: reorder, rotate, and delete pages on thumbnails
- Split PDF: choose on the pages where each new file starts, or enter page ranges
- Merge PDF: order PDFs by their first pages
- Metadata Removal
- Inspect PDF: see what a PDF contains beside its pages, and the text of each page

Files can be chosen before a tool and stay selected while moving between tools.
Split PDF also supports local ZIP export for multi-output jobs. See the
[release history](docs/RELEASE_HISTORY.md) for completed workflow polish and
milestones.

Split and Organize stop by default if they cannot safely separate shared content.
**Review risk** offers a one-time choice to keep uncertain content. Someone may
recover text or pictures from excluded pages even when the result looks right.
Cancel if those pages must stay private.

Inspect PDF never changes a PDF. It finds signatures but does not verify them, does not read
text in pictures (OCR), and is not a comprehensive forensic analysis. If it notices that a
part cannot be read, it says that the result may be incomplete.

Browser redaction is intentionally excluded from V1. The current browser-only
architecture does not meet the project's definition of successful redaction, and
offering partial redaction would create false confidence. The current assessment
is documented in the [redaction investigation](docs/investigations/redaction.md).

## Project Documentation

- [Privacy and processing](PRIVACY.md)
- [Roadmap](ROADMAP.md)
- [Feature backlog](docs/FEATURE_BACKLOG.md)
- [Release history](docs/RELEASE_HISTORY.md)
- [Project structure guide](docs/PROJECT_STRUCTURE_GUIDE.md)
- [Product vision](docs/architecture/vision.md)

## Requirements

- Node.js 24
- pnpm 11.6.0

## Development

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox webkit
pnpm format:check
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
pnpm build
pnpm test:production
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch, review, testing, privacy,
and dependency expectations. Reproducible setup details are in the
[developer setup guide](docs/setup/developer-setup.md).

## Security

Report potential vulnerabilities privately to
[security@localfiles.org](mailto:security@localfiles.org) and read
[SECURITY.md](SECURITY.md) for scope and reporting guidance. Do not place
exploit details or sensitive information in public issues.

## Versioning and Releases

LocalFiles follows semantic versioning. The root `package.json` version is the
authoritative product version; private workspace packages may remain at
`0.0.0` because they are not published independently.

Release tags use the root version prefixed with `v`. For example, product
version `1.5.0-rc1` is tagged `v1.5.0-rc1`, and the final release is tagged
`v1.5.0`. Release candidates must point to a commit that passes the same CI
checks required for `main`.

The existing `v1.5.0-rc2` tag was created during the pre-public LocalFiles
rename, but its tagged commit still declares version `1.5.0-rc1`. It is
retained as historical tag metadata, not treated as a separate release. Version
`1.5.0` follows `1.5.0-rc1` directly.

Cloudflare Pages is connected to this repository. It builds every commit on
`main` with `pnpm build` and publishes `apps/web/dist` at
[localfiles.org](https://localfiles.org), so the public site is always the latest
`main`, not the latest tag. Cloudflare does not wait for CI. Instead, the GitHub
ruleset described in [CONTRIBUTING.md](CONTRIBUTING.md) keeps changes that fail
CI out of `main`. Pushing another branch creates a public preview under
`localfiles.pages.dev`.

Notable release changes are recorded in [CHANGELOG.md](CHANGELOG.md); major
milestones are summarized in the [release history](docs/RELEASE_HISTORY.md).

## License

LocalFiles is licensed under the [Apache License 2.0](LICENSE).
