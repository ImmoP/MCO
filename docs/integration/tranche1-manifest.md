# INTEG-01 — Integration Manifest

Machine-readable companion to `docs/integration/tranche1.md`. Every line here was
produced by a command on the integration worktree; nothing is asserted from memory.

Issue: <https://github.com/mco-research/mco/issues/38> · Draft PR: <https://github.com/mco-research/mco/pull/39>

## Refs

| Role | Ref | SHA |
| --- | --- | --- |
| Base | `main` | `9434304a07a0618321ca4db0585ffb830b5c2f3b` |
| Integration branch (pre-existing) | `origin/integration/mco-tranche1` | `3ea2643c4a710eb30e3306e9716f575ca790a411` |
| Integration head (pushed) | `integration/mco-tranche1` | `480852de7a85ac175397189e7d0232141cb6b414` |
| Source 1 | `feat/tk-02-config` (PR #31) | `545255c9e990baa21d02732bed8579c64bf3c570` |
| Source 2 | `feat/tk-05-session-isolation` (PR #37) | `b24e27794327f8f36cfb2d20ee600b508c710505` |
| Source 3 | `test/tk-04-contract-suite` (PR #33) | `7beeb07e89710f086cd3ed82cab00a371e742da8` |

### Stack ancestry carried inside `b24e277` (each verified with `git merge-base --is-ancestor`)

| PR | Ref | SHA | Status |
| --- | --- | --- | --- |
| #32 | `feat/tk-03-store-backends` | `c13e77a3fb749db21a211b4066531e8ffeb2d907` | ancestor of `b24e277` |
| #35 | `feat/tk-03-explicit-id` | `f84e3d2c903e22781fb3a7ceea6fb87412bd2d52` | ancestor of `b24e277` |
| #34 | `feat/tk-05-review-fixes` | `aca6973df733b8ed1a0dd80c1752996cff8da84a` | ancestor of `b24e277` |
| #36 | `feat/tk-05-tk-03-stack` | `8bbf3cc` | ancestor of `b24e277` |

**Not cherry-picked.** All four enter through one merge of `b24e277`.

## Commits introduced by the integration (and nothing else)

`git rev-list HEAD` minus `git rev-list main feat/tk-02-config feat/tk-05-session-isolation test/tk-04-contract-suite`
leaves exactly these five, all first-parent:

| Merge | Subject | Source |
| --- | --- | --- |
| `ea46190` | merge `feat/tk-02-config` (#31) | 2 commits, 2 files, `packages/mco-config/**` |
| `10dc0e3` | merge `feat/tk-05-session-isolation` (#37) once | 23 non-merge commits + 3 internal stack merges, 36 files |
| `9fc80fa` | merge `test/tk-04-contract-suite` (#33) | 5 commits, 3 files, `packages/mco-benchmarks/**` |
| `3f13b9c` | integration-authored joint regression suite | `test/integration/tranche1-stack.test.mjs` |
| `480852d` | integration log | `docs/integration/tranche1.md` |

`git cherry origin/main HEAD` reports `+` for every line — no patch is already upstream, therefore no duplicated commit.
The two commits that share the subject *"docs(tk-05): describe feat/tk-05-review-fixes as the leftover remote ref it is"*
(`5772d30`, `a7da932`) have different trees and different parents; both are historical members of the #37 ancestry.

## Conflicts and resolution

**None.** `git merge --no-ff` used `ort` three times with zero conflicts. The sources own disjoint trees:

| Source | Owned paths |
| --- | --- |
| #31 | `packages/mco-config/src/index.js`, `packages/mco-config/test/config.test.mjs` |
| #37 | `packages/mco-core/**`, `docs/development/tk-05-*.md`, `docs/spec/mco-mvp-spec.md`, `README.md` |
| #33 | `packages/mco-benchmarks/src/{agent-contracts,loopback-mock}.js`, `packages/mco-benchmarks/test/agent-contracts.test.mjs` |

No file was resolved by hand; no function was removed to make a test pass.

## Local gate result (Windows x64, Node v24.18.0, npm 12.0.2)

| Gate | Command | Result |
| --- | --- | --- |
| Install | `npm ci` | 5 packages, 0 external lockfile packages |
| Tests | `npm test` | **422 pass / 0 fail**, 20 files |
| Discovery proof | `node scripts/verify.mjs` | 20 files, 5 packages, aggregate == per-file sum |
| Dependency graph | `node tools/guards/dependency-graph.mjs` | OK, 5 packages, 0 external |
| Node-22 floor | `node tools/guards/toolchain.mjs` | OK, 55 files, no API above 22.23.4 (incl. `node:sqlite`) |
| CI matrix sync | `node tools/ci/generate-matrix.mjs --check` | 8 required + 3 nightly in sync |
| E5 | `npm ls better-sqlite3`, lockfile scan | empty / absent |

### Test file inventory

| File | Tests |
| --- | --- |
| `packages/mco-core/test/store.test.mjs` | 73 |
| `packages/mco-core/test/store-contract.test.mjs` | 48 |
| `packages/mco-core/test/store-security-round2.test.mjs` | 40 |
| `packages/mco-core/test/store-session-isolation.test.mjs` | 39 |
| `test/integration/tranche1-stack.test.mjs` (new) | 33 |
| `packages/mco-core/test/store-integration.test.mjs` | 23 |
| `packages/mco-core/test/integration.test.mjs` | 21 |
| `test/ci/ci-matrix.test.mjs` | 20 |
| `packages/mco-config/test/config.test.mjs` | 19 |
| `test/guards/toolchain-guard.test.mjs` | 18 |
| `packages/mco-core/test/redaction.test.mjs` | 17 |
| `test/guards/dependency-guard.test.mjs` | 16 |
| `packages/mco-core/test/store-backends.test.mjs` | 14 |
| `test/ci/runner-selftest.test.mjs` | 10 |
| `packages/mco-core/test/store-security-round3.test.mjs` | 9 |
| `packages/mco-benchmarks/test/agent-contracts.test.mjs` | 9 |
| `packages/mco-core/test/core.test.mjs` | 5 |
| `packages/mco-adapter-omp/test/adapter-omp.test.mjs` | 3 |
| `packages/mco-adapter-pi/test/adapter-pi.test.mjs` | 3 |
| `packages/mco-benchmarks/test/benchmarks.test.mjs` | 2 |

## Security invariants and their evidence

| Invariant | Evidence in the merged tree |
| --- | --- |
| No unredacted secret in content, journal, metadata or preview | `redaction.test.mjs` (FN/FP fixtures, restore output, preview), `store-integration.test.mjs` (on-disk bytes), `store-session-isolation.test.mjs` (persisted-bytes scan), new suite (both real backends) |
| `analyze` performs no writes | `store.test.mjs` bypass cases, `store-security-round2.test.mjs` P2b, new suite |
| `apply` only with redactor + meta sanitiser + explicit backend | `store.test.mjs`, round-2 P2b, new suite (`StoreBackendRequiredError`) |
| Session isolation (session-bound key, opaque authority) | `store-session-isolation.test.mjs`, new suite |
| Old authority cannot delete a newer copy | round-2 P1b (3 cases), round-3 P1 (3 cases) |
| TTL / expiry, earlier-of-two wins | round-2 P2a (3 cases), isolation matrix |
| Durable pending deletion, retried after restart | round-2 P1c, isolation matrix, new suite |
| Journal corruption fails closed | `store-integration.test.mjs`, new suite |
| Byte-wise restore | `store-integration.test.mjs`, `store-contract.test.mjs`, `store-backends.test.mjs` |
| Single writer across processes | round-2 P1a (5 cases) |
| Windows/macOS/Linux path rules | `config.test.mjs`, `store-backends.test.mjs`, `toolchain.mjs` |
| No provider/model/gateway access | `agent-contracts.js` is pure; the only listener is the `127.0.0.1` loopback mock |

## CI matrix on the integration head

Run: <https://github.com/mco-research/mco/actions/runs/43055572010> (`pull_request`, head `480852d`)

| Row | Result |
| --- | --- |
| windows-x64 / node 22.23.4 | success |
| windows-x64 / node 24.22.2 | success |
| linux-x64 / node 22.23.4 | success |
| linux-x64 / node 24.22.2 | success |
| macos-arm64 / node 22.23.4 | success |
| macos-arm64 / node 24.22.2 | success |
| macos-x64 / node 22.23.4 | success |
| macos-x64 / node 24.22.2 | success |

**8/8 required jobs green.** The ninth check-run (`${{ matrix.id }} / node ${{ matrix.node }}`) is the
schedule-only nightly aggregate; it is `skipped` on a pull request and is *not* counted as passing.

## Version / dependency boundaries

- No runtime dependency added anywhere; `package-lock.json` still resolves zero external packages.
- No `better-sqlite3`, no native add-on, no post-install build → **E5 not used**.
- `node:sqlite` is used only through `import('node:' + 'sqlite')`, inside the Node-22 floor, and only
  when the running runtime provides it; both local and CI Node 22.23.4 rows exercise that path.
- Adapters (`packages/mco-adapter-omp`, `-pi`) remain TK-01 placeholders — dual-publish shape only.

## Open release gates

1. **No real OMP/Pi session-end hook.** Nothing in `packages/mco-adapter-*` calls
   `purge({ sessionId })`. The purge path is proven at the seam over both real backends, not at a real
   agent lifecycle boundary. A separate issue/nachweis is required before end-to-end release.
2. **File backend is single-writer.** The compare/unlink window in `FileOriginalStore` remains open;
   concurrent multi-process file-store use must not be approved. `stats().writerScope` reports the
   level actually in force.
3. **Multi-host unsupported.**
4. **Redaction is a best-effort heuristic**, not universal secret prevention.
5. **TK-06 not implemented, not claimed.** Issues #15/#16/#17/#18 stay open.
6. **PRs #31/#33/#34/#35/#36/#37 remain open and untouched**; #39 does not supersede their review.

## Recommendation

Integration is correct and locally plus CI green. **Merge recommendation: hold, then merge as one
integration PR once the adapter-lifecycle gate is tracked.** Concretely:

- Merge #39 (not a rebase of the chain) when #38's reviewers accept the open adapter gate as a
  documented release blocker. This preserves all 39 commits and the stack topology.
- Do **not** merge #31/#33/#37 individually first and then this branch; that would duplicate history.
- No merge to `main`, no ticket closure, no TK-06 start from this worktree.
