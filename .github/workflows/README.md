# .github/workflows

[`ci.yml`](ci.yml) runs formatting, typechecking, linting, unit tests,
production builds, and Playwright E2E tests on pushes and pull requests without
product telemetry, analytics, cloud upload assumptions, account systems, or
payment behavior.

The Playwright job installs only Chromium because the current E2E configuration
targets desktop Chromium. The verification and E2E jobs are separate checks,
`verify` and `Playwright E2E`. The `Protect main` ruleset requires both by name,
so renaming a job also means updating the ruleset.
