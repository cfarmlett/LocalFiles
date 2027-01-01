# .github/workflows

[`ci.yml`](ci.yml) runs formatting, typechecking, linting, unit tests,
production builds, and Playwright E2E tests on pushes and pull requests without
product telemetry, analytics, cloud upload assumptions, account systems, or
payment behavior.

The Playwright job installs Chromium, Firefox, and WebKit for the
[browser tests](../../tests/e2e/README.md) and the
[tests of the production build](../../tests/production/README.md). Both run in the same job,
so that the required check covers them.
The verification and E2E jobs are separate checks,
`verify` and `Playwright E2E`. The `Protect main` ruleset requires both by name,
so renaming a job also means updating the ruleset.
