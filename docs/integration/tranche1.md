# INTEG-01 — MCO Tranche 1 Integration

Tracking issue: https://github.com/mco-research/mco/issues/38

Status: **integrated locally, not merged.** PR #31, then PR #37 once (carrying #32/#34/#35/#36), then PR #33 are merged `--no-ff` into this branch; the joint regression suite is added and every local gate is green. **Do not merge into `main` without separate review and a green 8/8 CI run on the merged head.** See the integration log at the end of this document.

## Authoritative upstreams (verified 2026-11-11)

| Source | Head | Coverage |
| --- | --- | --- |
| `feat/tk-02-config` / PR #31 | `545255c` | JSONC config and policy |
| `feat/tk-05-session-isolation` / PR #37 | `b24e277` | Entire original-store stack: PR #32 → #35 → #36, with PR #34's seam/redaction commits already in its ancestry |
| `test/tk-04-contract-suite` / PR #33 | `7beeb07` | Synthetic OMP/Pi contracts and local mock, *not* real-agent lifecycle proof |

Do **not** independently cherry-pick PR #34 or individually re-apply #32/#35/#36 when merging the full #37 branch: that would risk duplication. Confirm ancestry with `git merge-base --is-ancestor` and `git log --graph` before merging.

## Worktree and integration procedure

Start OMP in `C:\MCO`, inspect `git status` and `git worktree list`, fetch all upstream refs and create/attach a **separate** worktree for `integration/mco-tranche1`. Never reset an existing worktree or use force-push.

The *intended* merge sequence, after checking for existing commits and changed heads:

1. Merge `origin/feat/tk-02-config`.
2. Merge `origin/feat/tk-05-session-isolation` **once**; preserves the complete store stack and its history.
3. Merge `origin/test/tk-04-contract-suite`.
4. Resolve any conflicts deliberately and record them below. All merge commits must remain on this integration branch.

The source PRs and branches remain intact, in Draft/review states as currently configured. Do not retarget or close them without a reviewed merge strategy.

## Validation (all are required)

- `npm ci` (do not add runtime dependencies).
- `npm test`
- `node scripts/verify.mjs`
- `npm run guard`
- A **new** integration-specific test covering configuration → redacted OriginalStore → file/`node:sqlite` backend → session-end purge/restart → restoration and deletion assertions.
- Explicit negative tests for redactor omission, unsafe metadata, stale authority, TTL/expiry, journal failures and confirmed physical deletes.
- Offline Contract C1–C11 (the current #33 fixtures are synthetic); do not mistake them for real OMP/Pi execution.
- A PR CI run on the **merged integration head** with 8/8 required jobs, Windows x64/Linux x64/macOS ARM64/macOS Intel × Node 22.23.4/24.22.2.
- Nightly runs are separate; do not count skipped jobs as passing.

## Safety and release gates

**No E5**: do not install or dynamically load `better-sqlite3`. No paid/provider/model or Manifest gateway access. Do not modify production agent settings. File backend has an unresolved compare/unlink lock window; **do not approve concurrent multi-process file-store use**. Multi-host is unsupported. The agent Session-End hook does not yet call `purge({sessionId})`; it must be verified with real isolated OMP/Pi adapters before end-to-end release. Redaction is best-effort heuristic, not universal secret prevention.

## Integration log (OMP to fill in)

- **Base `main` SHA:** `9434304a07a0618321ca4db0585ffb830b5c2f3b` (PR #30 merge, unchanged since fetch).
- **Integration worktree:** `/work/mco-integration` on `integration/mco-tranche1`; no other worktree was reset or modified.
- **Actual source head SHAs (re-verified at merge time, identical to the table above):**
  - `feat/tk-02-config` → `545255c9e990baa21d02732bed8579c64bf3c570` (PR #31)
  - `feat/tk-05-session-isolation` → `b24e27794327f8f36cfb2d20ee600b508c710505` (PR #37)
  - `test/tk-04-contract-suite` → `7beeb07e89710f086cd3ed82cab00a371e742da8` (PR #33)
  - Stack ancestors confirmed with `git merge-base --is-ancestor` before merging #37:
    `feat/tk-03-store-backends` `c13e77a` (PR #32), `feat/tk-03-explicit-id` `f84e3d2` (PR #35),
    `feat/tk-05-review-fixes` `aca6973` (PR #34), `feat/tk-05-tk-03-stack` `8bbf3cc` (PR #36) — all ancestors of `b24e277`.
- **Merge commit SHAs (all `--no-ff`, all first-parent on this branch):**
  - `ea46190` — merge `feat/tk-02-config` (#31) into `3ea2643`
  - `10dc0e3` — merge `feat/tk-05-session-isolation` (#37) once, carrying the whole #32/#35/#36 stack and #34 ancestry
  - `9fc80fa` — merge `test/tk-04-contract-suite` (#33)
  - `3f13b9c` — integration-authored joint regression suite (this branch only)
  - Integration head: `3f13b9c3aaf40d5b873dabeac3ec552da728360c`.
- **Merge conflicts and resolutions:** none. All three merges applied with the `ort` strategy without a conflict, because the source branches touch disjoint files (#31: `packages/mco-config`; #37: `packages/mco-core` + TK-05 docs + `README`; #33: `packages/mco-benchmarks`). No file was resolved by hand, so no function was traded away for a green run.
- **Duplicate-commit check:** `git rev-list HEAD` minus the union of the four source refs leaves exactly the five integration-authored commits above. No cherry-pick was used; `git cherry origin/main HEAD` shows only `+` markers (no `-`, i.e. no patch already upstream). The two commits named *"docs(tk-05): describe feat/tk-05-review-fixes as the leftover remote ref it is"* (`5772d30`, `a7da932`) are distinct commits with distinct trees that both live in the #37 ancestry — they are historical, not an integration duplicate.
- **Combined local test counts (Windows x64, Node v24.18.0):**
  - `npm test`: **422 tests, 422 pass, 0 fail** (20 test files).
  - `node scripts/verify.mjs`: 20 files across 5 packages, 422 passed, aggregate discovery matches the per-file sum.
  - `npm run guard`: dependency direction/format OK (5 packages, 0 lockfile packages), toolchain OK (55 files scanned, no API above the Node 22.23.4 floor), CI matrix in sync (8 required + 3 nightly).
  - Per file: core 292 (`store` 73, contract 48, round-2 40, isolation 39, integration 23, `integration.test` 21, redaction 17, round-3 9, backends 14, core 5), config 19, benchmarks 11, adapters 6, repo guards/CI 44, new joint suite 33.
- **New joint suite:** `test/integration/tranche1-stack.test.mjs` (33 tests, both real backends where applicable). It covers policy → selector → redacted seam with the configured TTL reaching the journal; redaction before the write with no raw key in any persisted entry, envelope or file name; secret-bearing metadata refused; analyse mode writing nothing; session-end purge plus restart plus durable retried deletion; corrupt journal failing closed; the preview channel never echoing a stored secret; C1–C11 over the bytes the store actually returns plus a negative leak case; and an E5 negative guard over every manifest and the lockfile.
- **Cross-platform CI URL and required jobs:** pending push; the eight required rows are Windows x64, Linux x64, macOS ARM64 and macOS Intel × Node 22.23.4/24.22.2, generated by `tools/ci/generate-matrix.mjs` and verified in sync locally. Nightly rows are separate and are not counted as passing.
- **Security negative test evidence:** redaction/catalogue 17 tests; metadata, error-channel and journal-channel closures in round-2 (40) and round-3 (9); session isolation over both real backends (39); stale-authority, TTL/expiry, durable pending deletion, journal corruption and byte-wise restore in `store.test.mjs`/`store-integration.test.mjs`. `npm ls better-sqlite3` is empty and the lockfile has no native add-on.
- **Open adapter lifecycle gates:** unchanged and still release-blocking. `packages/mco-adapter-omp/src/index.js` and `packages/mco-adapter-pi/src/index.js` are still TK-01 placeholders: **no real OMP/Pi Session-End hook calls `purge({ sessionId })`**. The purge path is proven at the seam over both real backends, not at a real agent lifecycle boundary. File backend remains single-writer (compare/unlink window open); multi-host unsupported; redaction is heuristic, not universal.
- **Draft PR URL:** pending push (next step of this run).
- **Recommendation:** **hold for merge; approve the integration itself.** The merged tree is locally green and ancestry-clean, but two gates are not dischargeable here: (1) the mandatory 8/8 CI run on the merged head has to be observed on GitHub, and (2) there is still no real OMP/Pi session-end hook, so end-to-end deletion at the agent boundary is unproven. Merge only after 8/8 is green and the adapter lifecycle issue is filed and accepted as a known release gate.

**Stop condition:** On any ungrounded conflict, failing mandatory CI, unapproved dependency, security regression, or uncertain branch ancestry, stop and report; do not bypass a gate. No automatic merge to `main`, no issue closure, no TK-06 implementation.
