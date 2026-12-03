# MCO — token optimization for LLM coding agents

**A completed experimental research project.** MCO investigated whether a coding agent's
tool-output context can be compressed in a way that reduces the tokens a provider bills. Eight
directions were implemented or modelled, measured against live traffic, and closed. The
programme ended on 2026-12-03 with a **NO-GO**: no implemented mechanism produced a net
provider-token reduction that survived an independent holdout against the 5 % gate. This
repository is a preserved research record, not a product: it is **not** a production-ready
token-saving plugin, and no release is recommended.

| | |
| --- | --- |
| Status | Closed 2026-12-03. TK24 NO-GO; no further implementation. |
| Criterion | ≥ 5 % net provider-token reduction per correctly completed task, per run — not met by any mechanism tested. |
| Primary report | [Programme closure](docs/development/mco-programme-closure-2026-12-03.md) |
| Artifacts | [Preserved research archive](docs/research/mco-closure/) |

## Motivation

Test runs, build logs, status output and file reads are carried into every later model request.
A short summary looks strictly better: the window holds more and the byte count falls. The MVP
spec ([`docs/spec/mco-mvp-spec.md`](docs/spec/mco-mvp-spec.md)) asked for a provider-independent,
deterministic, local core that compresses tool output before it reaches the model, keeps the
original reconstructable and does not measurably degrade task quality; it deferred any savings
claim. A later operational objective became the gate: **≥ 5 % fewer provider tokens per correctly
completed task**. The two are not equivalent, and that gap is the substance of the programme.

## Architecture

One OMP extension entry point loads seven independently switchable components, all disabled by
default: two passive observers, one argument guard, three lossy output transformers, and one
reversible offload with an original-content store and an `mco_restore_original` tool.
Registration order is observer → router → guard → transformers → offload.

```mermaid
flowchart LR
  A[OMP tool call] --> B{Guard / observer}
  B -->|refused| C[Correction, no provider effect]
  B -->|allowed| D[Native tool result]
  D --> E{Safe-patch boundary}
  E -->|a condition fails| F[Original bytes pass through]
  E -->|strictly shorter, marker-led| G[Transformed result]
  G --> H[Next model request]
  F --> H
  H --> I[Provider route: prefix cache or not]
```

The reusable core is the **safe-patch boundary** (`tk11-safe-mode.js`): a candidate may replace a
host result only if it has one text block of the measured shape, a non-empty call id, a marker
prefix the caller names, no secret the redactor would alter, a strictly shorter length, and an
absent, exactly-modelled or identity-carried `details` object; otherwise the host keeps its own
result. The offload path uses a second, deeper rule. Supporting infrastructure: a byte-exact
store, a fail-closed aggregator with named bypass codes, content-free telemetry, and a paired
harness with isolated homes, counterbalanced arms and a pinned bundle digest.

## Empirical scope

| Quantity | Value |
| --- | ---: |
| Transcripts / tool results | 440 (272 main, 168 sub-agent) / 62,690 |
| Model calls | 49,235 |
| Prompt / output tokens | 7,713 M / 36.6 M |
| Paid bill | $14.56 over 5,891 priced calls |
| Subscription routes | 85.3 % of tokens at $0.00; cache writes 0 on every call |

Hosts: OMP 18.18.6–19.4.1, Windows 11 x64; sessions of 2–314 calls. Models:
`deepseek-v4.1-flash` and `MiniMax-M3.1-Flash` (priced, 50× and 10× cache-read discounts),
`manifest/auto` and one subscription GPT route ($0.00 reported), `solheim/qwen3.8-27b` (local, no
caching). One operator, one workstation, the routes actually used.

## The eight directions

**−** means the treatment arm used fewer tokens than the control, **+** more. Arms are not
comparable wherever tool schema, request count or budget differed.

| # | Direction | Mechanism | Result |
| --- | --- | --- | --- |
| 1 | Deterministic format compression | Test/build/git-status transformers, fail-closed gates | Ceiling 0.48 % of tool bytes; **0 of 784 compressed** in production |
| 2 | Selective compression + store (R43/R44) | 4 KiB window, original stored, restore tool | 12,416 → 16,263 tok (**+31.0 %**), not comparable; −1,580 tok attributable, +5,186 for one extra request |
| 3 | Task-aware aggregation (R45–R49) | Derive count+sum locally, no restore turn | Median **−50.6 %**, aggregate **−24.2 %**, 2 of 3 pairs better; unseen table **+35.5 %** |
| 4 | Reversible read offload (TK19/TK20) | Head preview, then query-aware excerpts | TK19: bytes −13.3 %, tokens **+17.2 %**, money −6.8 %. TK20: **−51.8 %** curated, **+72.4 %** holdout |
| 5 | Adaptive tool pruning (TK21) | Drop unused tools per repository from history | **NO-GO**; 3.06 % ceiling; 8 of 81 holdout sessions would lose a needed tool |
| 6 | Repository micro-skills (TK22) | Learned environment facts injected pre-session | **NO-GO**; 3.12 % ceiling, 0.10–0.57 % chronological holdout; proposer costs 1.38 % |
| 7 | Failure-loop intervention (TK23) | Interrupt repeated failing calls | **NO-GO**; 0.74 % conservative, 2.36 % upper bound of total tokens |
| 8 | Cache-aware context lifecycle (TK24) | Mask at epoch boundaries, cache-aware | **NO-GO**; 2.4 % of tokens, best **+4.96 %** of bill, naive policy **+232 %** |

## Why tool-output compression does not reduce provider tokens

Structural, not a tuning failure. Five measured effects, largest first:

1. **One extra model call dominates any byte saving.** A restore, re-read or verification turn
   re-sends the conversation: ≈ 11,900 prompt tokens per added call in the benchmark regime,
   7,751–30,920 in the holdout. R43's whole MCO-attributable saving was 1,580 tokens, so one turn
   is 3.3× the benefit. Token change tracks call count, not bytes: `r(Δcalls, Δtokens) = 0.871`.
2. **Removing context breaks the cached prefix.** 98.8 % of context in long production sessions
   is cache-read at 1/10 to 1/50 of input price, and any cut re-bills the invalidated suffix at
   full input price once. Break-even is 78 remaining calls at the median; only 18 of 31 candidate
   events survive that long.
3. **The optimisable payload is small.** The removable share of a production prompt is 2.07 %,
   while the fixed prefix (system prompt plus tool schemas) is 64–68 % of prompt tokens — outside
   the compression path. A restore tool also costs ~129 tokens per call.
4. **Bytes, tokens and money move independently.** TK19 cut bytes 13.3 % while tokens rose 17.2 %
   and the bill fell 6.8 %. No byte ratio predicts a bill.
5. **Most of the corpus is not billed per token.** 85.3 % of tokens sit on subscription routes
   reporting $0.00, where a token saving has no monetary value.

Byte reduction is necessary but never sufficient: every mechanism produced a byte win, two
produced a token win on a curated set, one reversed sign on an independent holdout, and none won
on long production sessions.

**Model behaviour is part of the cost model.** A preview with an omission notice invites
retrieval even when the answer is visible: TK20's gold facts both sat in the previews and the
model restored both documents in full (17 retrievals in the holdout arm, 8 unnecessary). 52 of 80
compaction boundaries are cold, but only 1.15 % of the retained post-compaction prompt is provably
redundant. One R48 control arm answered incorrectly (480 instead of 365) with no transformation on
either wire, so run-to-run variance exists independently of the mechanism. Cost must be modelled
per event in bytes, tokens and money, with cache invalidation and re-fetch as separate debits.

## Measured results versus estimates

Every number carries its class and none is promoted between classes. **Measured** means a
recorded run, journal, byte count or offline replay over recorded bytes (TK19/TK20 arm totals, the
784-result census, R49 pairs). **Estimate** means arithmetic over measured inputs by a
written-down model (TK24 policy nets, bill apportionment, per-message token splits, ±5–10 %).
**Counterfactual** means what a policy *would* have done to past traffic with no run: the
TK21–TK24 ceilings, every TK22 saving, all TK24 nets.

TK24's 4.96 % and 2.4 % are counterfactual with different denominators (paid subset versus all
routes), and its sensitivity table reprices the baseline per cache-read price. Positive measured
results are R49's three pairs and TK20's four curated pairs — small samples, one repetition each.

## What worked, and what did not

**Sound, durable contributions.** A reversible store with byte-identical restore (17 of 17
publishable corpus candidates); an exact, fail-closed aggregator over tables (180 rows / 365
errors, and 137 rows) with eleven named bypass codes; a patch boundary that survived two host
generations and refuses accessor-backed or cyclic objects; a paired harness with isolated homes,
counterbalanced arms, pinned digest, pre-send request budget and `comparable: false` as a
first-class outcome; and a three-unit event ledger with invalidation and re-fetch terms. The two
content-free session records are the only components worth keeping.

**Failed or inert mechanisms.** No mechanism met the 5 % gate on an independent holdout. The
installed transformers are inert: 0.48 % of tool bytes as a ceiling, zero compressions in 784
production results, read guard blocked 0 of 784. Observers detect real repetition (0.42 per
session) but cannot act on it: 78 % of reuse candidates came back changed. The host already ships
observation masking, superseded-read removal and cache-aware suffix guards; under its own 8 k
guard, 1,559 candidate mask actions collapse to one. The naive masking policy is catastrophic:
47.7 % fewer tokens and a 232 % higher bill.

## Status and limitations

**Configuration-specific.** All findings are conditional on the tested workloads (14 repositories,
2–314-call sessions, short benchmark and long production tasks), the listed host versions, and
above all the provider price ratios. They say nothing about a metered route with a small or absent
cache discount, short uncached sessions, locally served models, or non-coding agents. On a route
with no caching, the same removable share is worth its full input price rather than one fiftieth.

**Methodological.** Four repositories carry 95.7 % of priced spend; task counts are small (3–15
pairs, one repetition each); the TK-07 benchmark used 44 MCO-authored fixtures, not an independent
holdout; the TK20 set and holdout disagree in sign; token splits are estimated.

**Unresolved security limitations.**

- Escaped JSON keys in the redaction path (issue #46) and the fix in draft PR #47 are unreviewed;
  PRs #47 and #48 await independent human security review, findings #49/#50 open.
- Redaction is pattern-based, not cryptographic; an unknown secret shape is not detected. On OMP
  18.x `details.trace` carried raw command and output; the patch replaces it with a marker, but an
  unmodelled host shape is forwarded untouched.
- The preserved R49 patch widens the accepted call-id range while the store's rule stays narrower,
  so some ids are silently dropped (fail-open). Unvalidated, unmerged.
- Archive sanitisation was pattern-based; kept artifacts are counters and script source, but a
  novel secret shape would not have been caught.

## Test status

The suite is **red by design** in this snapshot: 54 failing tests. No test was rerun to produce
these numbers; both counts come from the recorded runs described in
[`SANITIZATION.md`](SANITIZATION.md). (The last full run recorded before the final suites were
added reported 2 155 tests in 145 files, so the failing share is small and concentrated.)

| Quantity | Private `main` | This snapshot |
| --- | ---: | ---: |
| Failing tests | 47 | 54 |
| Cases failing only in this tree | — | 8 |
| Cases failing only in the private tree | 1 | — |

The net **+7** is eight changed test names minus one case that failed *only* in the private tree:
it pinned the historical SHA-256 of the R30 preparation report, and no published file pins that
digest any more. Every remaining failure has one of two causes, both artefacts of the export:

1. **Absent runtime evidence (7 cases).** The R26–R29 study results, ledger, state and workspace
   trees lived outside version control on the authoring machine. `test/tk14-r29-offline-compare.test.mjs`,
   three cases in `test/tk14-r27-readiness.test.mjs`, one case in
   `packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs`, and the R26/R27-QF1
   readiness proofs read `/work/…` paths that this snapshot does not contain, so they fail with
   `ENOENT`. The scripts that regenerate that evidence are present and unmodified apart from path
   substitution.
2. **Frozen-plan digest (1 case, plus four suites at import).** `canonicalPlan()` includes
   `R30_MODEL`, whose route sanitization replaced (`scripts/tk14-r30-protocol.mjs:164`). The plan
   digest recomputed in this tree is `09e7120b…`, not the frozen `398e5bce…`, so
   `scripts/tk14-r31-protocol.mjs` throws `MCO_R31_REFERENCE_DRIFT` on import. That fails
   `test/tk14-r31-canary.test.mjs`, `test/tk14-r31-a5.test.mjs`,
   `test/tk14-r35-beta-freeze.test.mjs` and `test/tk14-r37-live.test.mjs`. The research tables are
   unaffected; the plan constants are the same experiment with a substituted route string.

A red suite is not a release signal here — this repository is an archive, not a product.

## Licensing

MCO-owned contributions are released under the **MIT licence** ([`LICENSE`](LICENSE)). Every
workspace package declares `"license": "MIT"`; all five remain `"private": true`, because no npm
publication is planned or authorised.

The MIT grant covers **MCO-authored material only**. It does not relicense anything third-party,
and it is not an npm namespace claim. Two recorded decisions stay *not granted* and are narrowed
here to what they actually gate:

- **E6** — the legal confirmation of the deviating Apache-2.0 `LICENSE` text of the Headroom
  reference (`docs/planning/external-approvals.md`) — is `nicht erteilt`. It gates
  **redistribution of Headroom-derived code**. Nothing Headroom-derived is redistributed: no
  vendored or copied source is present, and the two fixture manifests record **57 of 57** fixtures
  as `origin: mco-authored` and none as `headroomlabs-ai/headroom`. No `LICENSE-Headroom`,
  `NOTICE-Headroom` or modified-file marking obligation is therefore triggered by published
  bytes. The three foreign host manuals (`ext.md`, `task.md`, `tasktool.md`) that the reports cite
  were never tracked and are not part of this snapshot.
- **E8** — verification of the right to use the `@mco` npm scope — is `nicht erteilt` and gates
  **npm publication only**. Publishing this repository's source on GitHub is not an npm publish,
  and the package names are not published under any scope. E8 stays open for any future publish.

Dependencies are ordinary external dependencies, not redistributed material: the lockfile's
external graph is empty (only `link: true` workspace entries), so no third-party licence,
attribution or NOTICE text accompanies the code.

## Publication snapshot

This tree is the **sanitized publication snapshot** of the research repository: the `main` tree
only, with no Git history, and with operator identities, tailnet addresses, personal paths,
session identifiers and unrelated private repository names replaced. Numerical results and
dataset groupings are unchanged. The 16 corpus labels are unique stems; inside the recorded
session data the surface form around a stem still varies with the path context it was substituted
in, while every published report table carries only pseudonyms or neutral placeholders — see the
*Pseudonym audit* in [`SANITIZATION.md`](SANITIZATION.md). Three
artifact classes are no longer byte-identical to the private tree — the recorded TK-14 store, two TK-07 log fixtures, and the R30 plan whose digest
the R31 guard pins. [`SANITIZATION.md`](SANITIZATION.md) lists every substitution, the files
whose historical digests are void, and which tests fail because their external evidence was
never in version control.

## Preservation

No merge, push, deployment or deletion was performed at closure. The record is the closure
report, this file, and a sanitized copy of the TK21–TK24 evidence (114 files) under
[`docs/research/mco-closure/`](docs/research/mco-closure/). The R49 change set is preserved
unmerged as a candidate, not as verified work; installed plugins were left untouched
(`omp plugin disable mco-omp` is reversible). The
[preservation record](docs/development/mco-preservation-2026-12-03.md) lists commit hashes and
open compatibility items.

## Further reading

- [Security policy](SECURITY.md) — experimental status, unsupported, known security limitations ·
  [citation metadata](CITATION.cff).
- [Programme closure report](docs/development/mco-programme-closure-2026-12-03.md) — full
  evidence, cache-price sensitivity, host integration problems, dataset limits.
- [Preservation record](docs/development/mco-preservation-2026-12-03.md) — repository state,
  unresolved security and compatibility concerns · [architecture
  reassessment](docs/research/mco-closure/MCO_ARCH_REASSESSMENT.md) · [archive
  index](docs/research/mco-closure/README.md).
- Studies: [TK21](docs/research/mco-closure/tk21/TK21-REPORT.md) ·
  [TK22](docs/research/mco-closure/tk22/TK22-REPORT.md) ·
  [TK24](docs/research/mco-closure/tk24/TK24-REPORT.md) ·
  [TK19](docs/development/tk19-reversible-read-offload.md) ·
  [TK20](docs/development/tk20-query-aware-offload.md) ·
  [aggregation](docs/development/tk14-r45-task-aware-compression.md) ·
  [selective compression](docs/development/tk14-r43-selective-compression-report.md) ·
  [extension](docs/development/phase7b-unified-extension.md) ·
  [security](docs/development/sec-49-50-handover.md).
