# MCO — repository preservation record (2026-12-03)

Companion to [`mco-programme-closure-2026-12-03.md`](mco-programme-closure-2026-12-03.md).
That document records the research and the NO-GO. This one records what was **done to the
repository** to preserve it, what was deliberately left alone, and what remains unresolved.

Actions were limited to: three local commits, one new local branch, file copies into
`docs/research/mco-closure/`, and this document. No merge, no push, no rebase, no deletion,
no test rerun, no provider call, no deployment, no configuration change.

## 1. Commits

| Commit | Branch | Contents |
| --- | --- | --- |
| `32aff25edda45003ad4efac44bf62151b58fad0f` | `feat/tk20-query-aware-offload` | The closure report only (`docs/development/mco-programme-closure-2026-12-03.md`). Parent `c76a27c`. |
| `8e9e10304f0236fe216d59394284e398700c4ca9` | `feat/r49-omp194-compat` (new, no upstream) | The nine R49 files and nothing else. Parent `c76a27c`, so it does **not** contain the closure report and contains no unrelated work. |
| `bd621fb7f6be8f72343f1e2c38db9917f4f92b87` | `feat/tk20-query-aware-offload` | `docs/research/mco-closure/` (114 files): TK21–TK24 reports, aggregate JSONs, analysis scripts, the architecture reassessment and an index. Parent `32aff25`. |

The R49 branch is based on `c76a27c`, not on the closure commit, so its diff against that
parent is exactly the R49 change set (+255 / −40 over 9 files). Rebasing it onto the
closure line is a two-commit fast-forward away if someone later wants one line:

```
git switch feat/r49-omp194-compat
git rebase feat/tk20-query-aware-offload   # not performed; requires review
```

**The R49 patch is unvalidated.** No test run was executed against it — the programme is
closed and reruns were out of scope. The three test files in the commit were updated to
the new contracts but have not been run since. Treat the branch as a preserved candidate,
not as verified work. The store-side call-id gap (§2) is open.

## 2. Unresolved concerns

### Security

| # | Concern | Status |
| --- | --- | --- |
| S1 | **Draft PRs #47 and #48 await independent human security review** (`security/issue-46-escaped-json-keys`, `test/issue-46-stacked-security`). Recorded in `sec-49-50-handover.md`. | Open; no reviewer assigned. Both branches preserved. |
| S2 | **SEC findings #49 / #50** are referenced by the handover and the two draft PRs. | Open; unresolved at closure. |
| S3 | **Issue #46, escaped JSON keys** in the redaction path — the reason PR #47 exists. A redaction miss there means a secret can reach a journal or a provider. | Open by construction; the fix is unreviewed. |
| S4 | **Redaction is pattern-based, not cryptographic.** The safe-patch boundary vetoes a candidate the redactor would change, but a secret shape no pattern knows is not detected. Unchanged by preservation. | Accepted limitation. |
| S5 | **The `details.trace` field carries the raw command and output** on OMP 18.x; MCO replaces it with a typed marker. On 19.4.1 the whole `details` object is host-owned and now carried by identity (R49). If a host ever sends raw trace inside an unmodelled shape, MCO forwards it untouched. | Structural; documented, not fixable without per-version modelling. |
| S6 | **Archive sanitization is pattern-based.** The TK21–TK24 copies were scanned for key/token/private-key shapes; the excluded corpora were the files that embedded absolute user paths and raw tool text. A novel secret shape in the kept aggregate JSONs would not have been caught. | Residual risk; kept files are aggregate counters and script source. |

### Compatibility

| # | Concern | Status |
| --- | --- | --- |
| C1 | **The R49 call-id rule and the store's metadata rule disagree.** `CALL_RE` admits 1–256 printable ASCII; `packages/mco-core/src/store/meta.js` requires ≤128 chars of `[A-Za-z0-9._:-]`. Ids that pass the patch but fail the store are silently dropped (fail-open, no corruption). | **Open.** Narrow `CALL_RE` to the store shape before any adoption. |
| C2 | **`details` shapes are per-host-version.** Qualified against 18.18.6 (exact key set) and 19.4.1 (host-owned carry-through) only. 18.20.3 / 18.22.x were qualified for other properties, not for this boundary. | Open for any other version. |
| C3 | **Hook ordering between `context` and `cache_warming_decision` is undocumented** (`ext.md:643,650`). TK24 names it the largest structural risk; no experiment resolves it. | Open; research-only relevance. |
| C4 | **`before_provider_request` does not re-measure a replaced payload** (`ext.md:489`). | Structural; every size-gated transform must gate on its own estimate. |
| C5 | **Durable telemetry needs a transformation-capable component.** With only the two observers enabled, the extension writes no record at all. Enabling a transformer to get numbers is a capability trade, not a no-op (closure §14.4). | Open defect in the measurement component. |
| C6 | **The installed bundle predates the offload and aggregation work.** `mco-omp@0.0.0-1ffc5de` has no `mco_restore_original` and no offload; it is not the HEAD build. | By design; documented, not upgraded. |
| C7 | **The R49 patch widens an input boundary.** It admits bytes (`/`, `+`, `:`) the previous rule refused. It is validated by construction only — the id keys bookkeeping and metadata, never a path, never a reference. | Preserved unmerged; needs the full test run before adoption. |

## 3. Untracked files — classification

Nothing was deleted, and nothing below was committed except where stated. All entries were
still untracked at the end of preservation.

| Path | Class | Rationale / disposition |
| --- | --- | --- |
| `ext.md` (51 042 B) | **Foreign host documentation** | OMP extension-authoring guide for `packages/coding-agent`; not this repository's own docs. Referenced as an evidence source by the closure report and `06-agent-hook-contracts.md` (`ext.md:489,643,650`). Left untracked: it is a third-party snapshot, and committing it would imply ownership. |
| `task.md` (39 881 B) | **Foreign host documentation** | OMP task-subsystem behaviour. Same disposition. |
| `tasktool.md` (51 343 B) | **Foreign host documentation** | OMP `task` tool reference. Same disposition. |
| `.mco/config.jsonc` | **Local project configuration** | Enables optimizer, router, readGuard, testLog; build/git absent; aggregate `false`. Machine- and checkout-local by nature; the global config lives outside the repo. Left untracked to avoid pinning a local operator's switches for everyone. |
| `.probe-tk16/` (`mco-check.mjs`, `session11a.txt`) | **Throwaway probe / private session content** | A one-off script that compressed a test-log run, plus a 3 863-line capture of an agent session (contains the operator's skill paths and prompt text). Not evidence for a reported figure. Left untracked; **must not be archived** — it is exactly the private-session material the archive boundary excludes. |
| `artifacts/` (31 MB, ignored) | **Large runtime artifact** | R23 bundles and E3 live runs; rewritten by every run. Already ignored by `.gitignore`. Preserved on disk, not committed. |
| `.runtime/` (570 MB, ignored) | **Large runtime artifact + pinned binaries** | Pinned OMP 18.22.0, R48/R49 harness evidence. Already ignored. Preserved on disk, not committed. |
| `node_modules/` (ignored) | **Dependency cache** | Regenerable. |
| `docs/development/mco-programme-closure-2026-12-03.md` | **Preserved research** | Committed as `32aff25`. |
| `docs/research/mco-closure/**` | **Preserved research** | Committed as `bd621fb`. |

## 4. Disabling the globally installed legacy plugin

The plugin is installed at **user scope**, `enabled=true`, as
`mco-omp@0.0.0-1ffc5de` (`mco-extension.js`, 68 079 B, sha256 `<redacted-digest>`) in
`C:\Users\researcher\.omp\plugins\node_modules\mco-omp`. It is not the HEAD build and it is not
needed by any preservation artifact.

Exact command, run from any directory:

```
omp plugin disable mco-omp
```

Verify with `omp plugin list --json` (expect `"enabled": false` for `mco-omp`).

Notes:

- `disable` takes the **plugin name**, not a path or a version — confirmed by the CLI's own
  error for an unknown name (`Plugin __mco_nonexistent__ not found in runtime config`).
- `--dry-run` is not supported by `disable` (the CLI says so); it applies immediately.
- **This command was not run.** Preservation does not change installed state; disabling is
  the operator's call. `uninstall` would additionally remove the files
  (`omp plugin uninstall mco-omp`, dry-run verified as `Would uninstall mco-omp`); disable
  is the reversible option and the one to prefer.
- After disabling, `%APPDATA%\mco\config.jsonc` keeps its switches but nothing reads them.
  It can be left as is — it is inert without a loaded extension.

## 5. Branch and evidence preservation

- **30 local branches at start; 31 after adding `feat/r49-omp194-compat`.** None were
  deleted, renamed, reset or rebased. The 19 remote-only branches are untouched (no push
  occurred; `origin/*` refs are unchanged).
- No tags, no stashes existed before or after.
- `HEAD` on `feat/tk20-query-aware-offload` advanced `c76a27c` → `32aff25` → `bd621fb`.
  That branch still has **no upstream** and was not pushed.
- The R49 branch is checked out to nothing; it exists as a ref only
  (`8e9e10304f`), with the nine files committed on it.
- External originals (`/work/tmp/tk2*`, `/work/mco-Archive/`) were **copied from, not moved**;
  they remain in place. The large corpora still exist only there, by design.
