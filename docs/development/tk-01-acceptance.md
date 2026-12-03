# TK-01 acceptance evidence

Evidence for issue #14 (*Repo-Skelett, Workspace und CI-Grundgerüst*). Every acceptance criterion is
listed with the check that proves it and how to re-run that check. Nothing here is a claim about
behaviour that was not executed.

Branch: `feat/tk-01-workspace-ci`, stacked on `docs/planning-close` (PR #12 is not merged).
Specification: `docs/spec/mco-mvp-spec.md`. Ticket: `docs/planning/implementation-tickets.md` §TK-01.

## Local verification

Both pinned Node lines, Windows x64, clean `npm ci`:

| Command | Node 22.23.4 | Node 24.22.2 | Node 24.18.0 (host) |
| --- | --- | --- | --- |
| `npm ci` | pass, 5 workspace links, 0 external packages | pass | pass |
| `npm test` (`node --test`) | 76 pass / 0 fail | 76 pass / 0 fail | 76 pass / 0 fail |
| `node scripts/verify.mjs` | pass, 9 files / 5 packages | pass | pass |
| `npm run guard` | pass (3 guards) | pass | pass |

A **clean clone** of commit `3dd2d24` was validated too, so this is the reviewer's scenario and not a
warm worktree: `git clone` -> `npm ci` -> `npm test` -> `node scripts/verify.mjs` -> `npm run guard`,
76 tests green on both Node lines.

`npm ci` was additionally run with the **npm 10.9.9 that ships inside Node 22.23.4** against the
lockfile written by npm 12: install succeeds and the lockfile is not rewritten. The CI matrix
therefore does not depend on the newer npm.

Re-run:

```sh
npm ci
npm test
node scripts/verify.mjs
npm run guard
```

## Acceptance criteria

| # | Criterion (issue #14) | Proof | Status |
| --- | --- | --- | --- |
| 1 | `npm ci && npm test` on `windows-latest`, `ubuntu-24.04`, `macos-latest`, `macos-15-intel`, each Node 22.x and 24.x | `test/ci/ci-matrix.test.mjs` asserts 8 required jobs (4 runners × 2 pinned patches, 22.23.4 and 24.22.2) from the committed workflow; every job runs `npm ci` then `npm test`. CI result: see the PR checks. | local pass, CI pending |
| 2 | `fail-fast: false`; one failing row cannot hide the others | `test/ci/ci-matrix.test.mjs` requires exactly two occurrences and rejects `fail-fast: true`; `validateWorkflowText` fails on a flipped value. | pass |
| 3 | Nightly rows `ubuntu-22.04`, `ubuntu-24.04-arm`, `windows-11-arm` exist; ARM rows `continue-on-error: true` | `nightlyJobs()` must equal exactly those three; `validateMatrix` rejects a wrong `continue-on-error` or a promoted tier. | pass |
| 4 | `mco-core` and `mco-config` have zero runtime dependencies (machine-checked) | Dependency guard R2 rejects `dependencies`, `optionalDependencies` and `peerDependencies`; tests feed each field and require the rule to fire. Lockfile contains 0 external packages. | pass |
| 5 | No `engines` field in `mco-core`/`mco-config` (machine-checked) | Dependency guard R3; test proves it fires for both packages. (The workspace **root** declares `engines: {node: ">=22"}`, which is outside the rule and intentionally so.) | pass |
| 6 | No `dependencies` edge from core to adapters/benchmarks; none between adapters | Dependency guard R4 with positive and negative tests, including the allowed adapter→core edge. | pass |
| 7 | ESM for core/config/benchmarks; `exports` with `import`/`require` only in adapters | Dependency guard R5/R6 with negative tests for `type`, `main` and dual-condition exports. | pass |
| 8 | `macos-15-intel` runs in every PR | Row is `tier: required`; `validateWorkflowText` fails if it moves past the nightly job boundary; the required job has no `if:` guard. | pass |
| 9 | Toolchain guard reports every built-in API above Node 22 | `tools/guards/toolchain.mjs` against a baseline captured from real Node 22/24/26 binaries; 18 tests cover specifiers, named imports, namespace access, aliases, destructured require, globals, comments/strings, template substitutions and exemptions. | pass |
| 10 | One empty test file per package runs green on all four required rows | 5 package test files + 4 repository suites; `scripts/verify.mjs` runs each file individually and cross-checks the aggregate count. | pass |
| 11 | Lockfile graph empty or exclusively on the licence positive list | Dependency guard R7 (empty lockfile passes; GPL-3.0-only and missing-licence fixtures fail; every allow-list licence passes). | pass |

## Negative controls (the gates actually fail)

A guard that never fires proves nothing, so each was exercised against a deliberately broken input:

| Control | Expected | Result |
| --- | --- | --- |
| `node:sqlite` import | violation | exit 1, `sqlite` reported |
| `fsp.mkdtempDisposable(...)` | violation | exit 1, `mkdtempDisposable` |
| `Promise.try`, `RegExp.escape`, `Uint8Array.fromBase64` | 3 violations | reported |
| Same APIs in comments/strings | none | clean |
| `dependencies: {left-pad}` in `@mco/core` | R2 | fires |
| `engines` in `@mco/config` | R3 | fires |
| core → `@mco/adapter-omp` edge | R4 | fires |
| adapter → adapter edge | R4 | fires |
| `main` field in `@mco/core` | R5 | fires |
| adapter without `require` condition | R6 | fires |
| `GPL-3.0-only` in the lockfile | R7 | fires |
| Dropped `macos-15-intel` row | matrix invalid | fires |
| Required row set to `continue-on-error` | matrix invalid | fires |
| `fail-fast: true` | workflow invalid | fires |
| Deliberately failing test | suite exits non-zero | exit 1 |
| Directory with no tests | verifier rejects | rejected (node itself exits 0) |

## Known limitations

- **Windows client coverage.** `windows-latest` is Windows Server 2025 with UAC disabled; it is not a
  Windows 10/11 client proof (spec §11.5, M2 is a manual release gate).
- **macOS x64 is Node's experimental tier.** MCO makes it release-blocking on purpose (spec §11.4).
- **Computed member access** is not resolved by the toolchain guard; documented in
  `docs/development/toolchain-guard.md`.
- **Bun** is not exercised; the Node 22 row is the documented proxy (spec §11.3).
- **CI matrix result** is recorded in the pull request once the run completes; this file states the
  local result and the matrix definition, not an unobserved CI outcome.
