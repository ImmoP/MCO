# MCO — Programme Closure: Cloud Token Optimization (R43 → TK24)

> **Status: closed. TK24 NO-GO.** Consolidated research report plus repository status.
> No provider calls, no subagents, no test reruns, no architecture audit, no deployment,
> no merge, no further implementation, no deletion. Existing reports and evidence reused
> throughout; every figure carries its class (§0).

**Date:** 2026-12-03 · **Repository:** `/work/mco-tk12-windows` @ `c76a27c`
(linked worktree of `C:/MCO/.git`, branch `feat/tk20-query-aware-offload`)
**Decision:** the general-purpose cloud token optimization programme is **closed**.
The last feasibility study (TK24) is **NO-GO**; no further optimization strategy is
implemented, and no provider call was made to produce this report.

This document consolidates the existing reports and artifacts. It adds no experiment,
reruns no test, and changes no configuration. Where a figure could not be reconciled
from existing evidence, the uncertainty is stated rather than resolved by arithmetic
that no artifact supports.

## 0. Evidence labels

| Label | Meaning in this document |
| --- | --- |
| **[M]** measured | Observed in a recorded run: a provider journal, a tool-result byte count, a native host proof, or a byte-for-byte offline replay over recorded bytes. |
| **[E]** offline estimate | Computed from measured inputs by a model that is written down (prices, token apportionment, per-call arithmetic). The model's assumptions are named. |
| **[C]** counterfactual | What a policy *would* have done to past traffic if it had been installed. No experiment ran. |

A single number is never promoted from one label to another. Token counts, byte counts
and monetary amounts are kept in separate columns throughout, because in this programme
they repeatedly moved in different directions (§7, §9).

---

## 1. Scope of the closure, and the limit of the NO-GO

The NO-GO is **not** a statement that context compression is worthless. It applies to
exactly these tested conditions:

| Dimension | Tested range |
| --- | --- |
| Workloads | 180-row and 240-row synthetic tables; 2–7-call fact-retrieval tasks; 14 repositories of real agent journals (208 and 440 transcripts); one 784-result production corpus |
| Hosts | OMP 18.18.6, 18.20.3, 18.22.0, 18.22.1, 18.22.2, 19.1.1, 19.4.1 on Windows 11 x64 |
| Models | `ollama-cloud/deepseek-v4.1-flash` (priced), `minimax/MiniMax-M3` / `M3.1-Flash` (priced), `manifest/auto` (subscription, $0), `manifest/openai/gpt-5.6-terra-subscription` ($0), `solheim/qwen3.8-27b` (local, no cache) |
| Cache regime | Prefix caching with a measured cache-read discount of 10× (MiniMax) and 50× (deepseek); one route with no caching (`solheim`) |
| Task shape | Short benchmark sessions (2–7 calls) **and** long production sessions (24–314 calls) |

Outside these conditions the evidence says nothing. In particular it says nothing about
a metered route with a small or absent cache discount, about locally served models, or
about non-coding agent workloads. TK24 states the same limit in its own words: the
mechanism is not weak, the pricing is hostile.

---

## 2. Original objectives

From `docs/spec/mco-mvp-spec.md` §1, the decided MVP objective was:

1. A **provider-independent context optimization engine** for AI coding agents: compress
   tool output before it reaches the model, keep the original reconstructable, and do
   not measurably degrade task quality.
2. A **deterministic, local core** (no model in the compression path), an
   **original-content store**, **two adapters** (OMP, Pi), an **offline measurement
   substrate**, JSONC configuration and a native CI matrix.
3. Explicit **non-goals**: no HTTP proxy, no semantic/LLM summarization, no ML
   compression, no routing, no own long-lived process, and — for the MVP — **no cost or
   savings claim** at all. Live evidence was deliberately deferred (issue #11).

The programme later added an operational objective that the MVP spec did not contain:
**net provider-token reduction of at least 5 % per correctly completed task**, measured
per run rather than per tool result. That gate is the one TK21–TK24 were judged against;
it appears in those briefs, not in the MVP spec, and this report keeps the two separate.

The closure objective is narrower than either: **document what was learned, preserve the
artifacts, and stop.**

---

## 3. Implemented architecture and capabilities

### 3.1 The production entry point

OMP loads exactly one factory: `packages/mco-adapter-omp/src/mco-extension.js`. Handler
registration order is observer → router → guard → transformers → offload. Seven
components (two observers, one guard, three transformers, one reversible offload) are
independently switchable and **all default to `false`**
(`packages/mco-config/src/index.js`).

| Component | Module | Class | Effect on the model wire |
| --- | --- | --- | --- |
| `v1.optimizer` (TK16) | `tk16-tool-call-optimizer.js` | Observer | None. Counts identical/repeated `read`/`grep`/`glob`/`find` calls; always returns `undefined`. State bounded (256 reads, 128 searches, 512 sequences). |
| `v1.router` (TK17) | `tk17-tool-router.js` | Observer | None. Records whether a derivable alternative route existed. |
| `v1.readGuard` (TK18) | `tk18-read-argument-guard.js` | Active guard | Blocks a native `read` carrying `offset`/`limit` and points at `path:50-100`. |
| `v1.testLog` | `test-log-compression.js` | Lossy transformer | Complete, internally consistent, successful native Node Spec output → summary. |
| `v1.buildLog` | `phase8-output-compression.js` | Lossy transformer | Recognized successful build commands only, closed success banner, zero status, no warnings, no host truncation. |
| `v1.gitStatus` | `phase8-output-compression.js` | Lossy transformer | Removes only git's own `  (use "git …")` hint lines. |
| `v1.offload` (TK19/TK20) | `tk19-offload.js` | Reversible transformer | Large `read` results → stored original + preview + `mco_restore_original` tool. **Registers a tool**, so it is a different contract from the six non-offload components above. |

Two content-free telemetry records exist: `mco.session-metrics/1` (strategies, switches,
blocked reads) and `mco.offload-metrics/1` (byte ledger of the offload). Both are written
at `session_shutdown` via `appendEntry` and both are conditional — see §14.4.

### 3.2 Experimental entry points (not loaded by the unified bundle)

| Entry | Modules | Status |
| --- | --- | --- |
| Local beta / reference adapter | `tk14-local-beta-entry.js`, `tk14-mco-v1.js`, `tk12-reference-adapter.js`, `tk12-durable-store.js` | Lab-only; requires release authority and a store directory |
| Selective compression (R43) | `tk14-selective-compression.js` | Window `v1.selective.minBytes` = 4096 |
| Task-aware aggregation (R45) | `tk14-task-aggregate.js` | Opt-in `v1.aggregate.enabled`, default `false` |
| Aggregate diagnostics (R46/R47) | `tk14-aggregate-diagnostic.js` | Opt-in path, written before purge |
| Benchmark transport / replay | `tk15-benchmark-transport.js`, `scripts/tk14-*` | Harness, not product |
| Pi adapter | `packages/mco-adapter-pi` | Offline proof only |

The unified bundle deliberately does **not** load the store, the restore tool, the
aggregation gate or the release authority — one compression convention, one entry point.

### 3.3 The safe-patch boundary (the most reused piece)

`tk11-safe-mode.js` decides whether a transformed tool result may replace the host's
(`prepareOmpSafePatch`). It requires: exactly one content block with exactly two keys
(`type` and `text`, both as measured — `type` is `'text'`); a non-empty string `toolCallId`; a non-empty candidate that
**starts with a marker prefix the caller names** (default: `[mco-log-summary:v1`,
`[mco-diff-summary:v1`); no secret outside a redaction marker; a candidate the redactor
would not change (idempotence); a candidate **strictly shorter** than the original; and a
`details` value that is a plain object (absent → nothing to sanitise). Anything else
returns `undefined` — OMP's native pass-through. For a plain object, the patch sanitises
`details` only when its keys are **exactly** the OMP 18.18.6 set
(`wallTimeNoticeEmitted, timeoutSeconds, wallTimeMs, trace`); otherwise, after R49, it
**omits `details` from the patch** and the host keeps its own object. A non-plain
`details` (accessor-backed, exotic, a proxy, a non-object) refuses the patch in both
versions.

The separate **TK19 offload** patch (`patchOffloadResult` in `tk19-offload.js`) uses a
different, deeper rule: it walks `details` to depth 3 and replaces only a string value
byte-identical to the replaced text, carrying every other key, array and object through by
identity. Two boundaries, two contracts; do not read one as the other.

This boundary was exercised against the measured `details` shapes of 18.18.6 and 19.4.1
and is where the largest host-integration defect was found (§10). It is not proven against
every host version in the range; 18.20.3/18.22.x were qualified for other properties.

---

## 4. Material experiments, R43 → TK24

Sign convention: **−** means the treatment arm used fewer tokens/dollars than the
control; **+** means it used more. A pair is "better" when the treatment used fewer.

| Stage | Mechanism | Evidence class | Arms (control → treatment) | Result | Verdict |
| --- | --- | --- | --- | --- | --- |
| R43 | Selective compression, 4 KiB window, store + restore | Offline replay [M] + one live run [M] | 12 416 → 16 263 tok | **+31.0 %**, `comparable: false` | GO with conditions |
| R44 | Same, first live A/B on MiniMax M3 | Live [M] | A 6 336 in / 9 077 cacheRead; B 5 648 / 6 144 | `FAIL`, `MCO_R44_LIVE_BUDGET`, `NOT_COMPARABLE` | No valid comparison |
| R45 | Task-aware aggregation, offline preflight | Native host, loopback [M] | 5 986 → 233 B; transmitted 25 066 → 20 360 B (−18.8 %) | 45/45 checks, 2 requests both arms, 0 restores | Ready |
| R45 live | Aggregation on MiniMax, `R46-v1` pin | Live [M] | A 9 448 in; B 3 182 in; B published 233 B, `statesTheCounts: true` | `FAIL`, `MCO_R45_LIVE_BUDGET`, `NOT_COMPARABLE` | No valid comparison |
| R46 | Budget raised to 4/arm, re-run | Live [M] | A 12 044 in / 3 tool calls; B 4 729 in / 6 tool calls; B's 5th request refused (`MCO_R45_BUDGET_EXHAUSTED`) | `FAIL`; `aggregate.seen: false` for **both** arms; B published an **811-byte V1 excerpt frame** instead (the pre-R47 fallback) | No valid comparison |
| R47 | Bypass is a decision: aggregate on + no safe aggregate → byte-identical pass-through | Native host, offline [M] | `C-invalid-cell` 4 666 → 4 666; `C-row-level` 5 986 → 5 986; `C-no-task` and `C-grouped` likewise | Unusable reference frame removed | Adopted |
| R48 | Aggregation on a real subscription provider, paired | Live [M] | A 4 calls / 13 242 tok / **wrong answer (480)**; B 2 calls / 8 279 tok / correct (365) | `aggregateOnWire: false`, `BYPASS_UNSAFE_TEXT: 1`; B served raw bytes | Diagnostic only |
| R49 | R48 defect fixed (uncommitted) + 3 real-provider pairs on OMP 19.4.1 | Live [M] | Pair 1: 19 161 → 9 472; pair 2: 19 420 → 9 094; pair 3: 17 924 → 24 295 | 6/6 correct; Δ tokens per pair **−50.6 % / −53.2 % / +35.5 %** (median −50.6 %); aggregate **−24.2 %**; 2 of 3 better | Preliminary; **uncommitted** |
| TK19 / E2E-03 | Reversible read offload, head preview | Live, 30 sessions / 15 pairs [M] | 659 898 → 773 238 tok; $0.033273 → $0.031004 | **+17.18 % tokens**, **−6.8 % money**; 13 restores, 2 failures; 3/15 pairs better | Discontinued |
| TK20 / E2E-04 | Query-aware excerpt selection | Live, 8 sessions / 4 pairs [M] | 276 774 → 133 321 tok; $0.012760 → $0.006249 | **−51.8 %**, 4/4 better, 2 restores in T3 | Inconclusive |
| TK20 holdout | Same bundle on 6 tasks incl. broad analysis | Live, 12 sessions / 6 pairs [M] | 214 238 → 369 287 tok; 18 → 27 calls; 0 → 7 restores | **+72.37 % tokens**, **+49.0 % money**, 0/6 better, 12/12 correct | **Contradicts E2E-04** |
| TK21 | Adaptive tool pruning (TokenEconomizer) | Read-only corpus + live host probes [M]/[C] | — | Ceiling 3.06 % of prompt / 2.11 % of spend; 8 of 81 holdout sessions would have lost a needed tool | **NO-GO** |
| TK22 | Repository micro-skills | Read-only corpus [M]/[C] | — | 3.12 % ceiling; 0.10 % (global) / 0.57 % (per-repo) chronological holdout = 95 avoided calls, against the 1 509 the gate needs on that segment (1 823 on the whole corpus); the paid proposer alone costs 1.38 % | **NO-GO** |
| TK23 | Failure-loop intervention | Read-only corpus [M]/[C] | 205 episodes / 874 calls / 10.19 M tok ($0.281 of which $0.009 priced) | 0.74 % conservative, 2.36 % upper bound of total tokens | **NO-GO** |
| TK24 | Cache-aware context lifecycle | Read-only corpus + offline model [M]/[E]/[C] | — | 2.4 % of tokens; +4.96 % of bill (best policy), −232 % for the naive one | **NO-GO** |

### 4.1 R43–R49 in one paragraph

The store/restore machinery worked; the **economics did not**, and the reason was
identified early: a restore costs a whole provider request, and one extra request costs
more than a compressed preview saves. R43 measured MCO-attributable savings of −1 580
tokens against +5 186 tokens for the extra request the model chose to make. R44 and R45
never produced a comparable pair (tool schema differed, and one arm ended at the budget).
R46 re-ran with a larger budget and failed again — this time the aggregate never reached
the wire in either arm. R48, the first run on a subscription provider, revealed *why* the
aggregation had been invisible: the TK-11 safe-patch boundary accepted only the exact
OMP 18.18.6 `details` key set, and OMP 19.4.1 sends other shapes, so every aggregate
candidate was refused (`MCO_AGGREGATE_BYPASS_UNSAFE_TEXT`). R49 fixes that (widened
`details` handling, opaque provider call ids, a `rejected` counter that names an enabled
strategy which never ran) and then produced three real-provider pairs, of which two
improved and the third — an unseen table — regressed by 35.5 % because the model ran four
`bash` calls anyway.

### 4.2 TK19–TK20 in one paragraph

TK19 published a byte-exact **head** of a large `read` result. When the answer lay outside
that head, the model retrieved the original (or re-read the file), and each retrieval is a
full request that re-sends the conversation. Tool bytes fell 13.3 %; provider tokens rose
17.2 %. TK20 made the preview **query-aware** (deterministic lexical coverage, 1 024-byte
excerpt budget, pass-through when coverage < 50 %). On four curated tasks it cut tokens by
51.8 %; on an independent six-task holdout in the same bundle it **increased** tokens by
72.4 %, because the treatment arm made nine more calls and seven restores. The two runs
are both real; they differ in task mix, not in code. That is the single most important
dataset limitation in this report (§11).

### 4.3 TK21–TK24 in one paragraph

Four read-only feasibility studies on 208–440 real journals, all against the same 5 %
gate, all NO-GO. The common cause was found only in TK24: **85.3 % of all prompt tokens
in the corpus are already served by a subscription route at $0.00, and the paid remainder
is 94.4–99.9 % cache-read**. Any mechanism that removes context must break the cached
prefix to do it, paying input price once for the whole suffix to save cache-read price on
the removed part. At a 50× cache discount that trade is negative by construction; the only
policy that came closest reached 4.96 % of the bill, on one route, with an unverified hook
ordering.

---

## 5. Positive results

1. **The reversible mechanism is sound and adversarially tested.** Byte-identical restore,
   whole and by line range; cross-session, malformed, re-labelled and over-size references
   refused before the store is touched; 17/17 published corpus candidates restored
   byte-identically; the stored-bytes-equal-inspected-bytes gate refuses a preview whose
   store copy differs ([`tk19-reversible-read-offload.md`](tk19-reversible-read-offload.md)).
2. **The deterministic aggregator is exact and fail-closed.** `buildTaskAggregate` is a
   pure function: 180 rows / 365 errors, no clock, no randomness, no store. Eleven named
   `BYPASS_*` codes plus one publish code; every refusal leaves the original
   byte-identical; a second, different table (137/370, and 240 hosts / 692 retries) is
   compressed correctly
   ([`tk14-r45-task-aware-compression.md`](tk14-r45-task-aware-compression.md), R49 pair 3).
3. **The safe-patch boundary survives two host generations.** Unknown `details` shapes are
   carried through by identity or refused, never rebuilt; accessor-backed, exotic or
   cyclic objects are refused; secrets beside a redaction marker still veto a patch.
4. **The measurement harness is reusable and reproducible.** Loopback mock, isolated
   `PI_CODING_AGENT_DIR` / `USERPROFILE` / `APPDATA` / `LOCALAPPDATA`, counterbalanced
   arm order, pinned bundle digest, request-by-request byte ledger, journal-derived token
   reconciliation (`total = input + cacheRead + cacheWrite + output`), egress ledger with
   a pre-send request budget.
5. **The host's own mechanisms are as good or better.** `compaction.supersedeReads`,
   `dropUseless` and `midTurnEnabled` are on by default and implement observation masking
   with a cache-aware ≤8 k suffix guard. Applying that same guard to MCO's rolling-mask
   policy collapses 1 559 candidate actions to **1** (TK24 §3) — the host already tells
   you the economics.
6. **One component paid rent: the telemetry.** `mco.session-metrics/1` and
   `mco.offload-metrics/1` are the only parts of the programme that produced usable
   numbers across every stage, and the only ones TK24 recommends keeping.

---

## 6. Negative results

| Finding | Evidence |
| --- | --- |
| **One extra model call dominates any byte saving.** | R43: +5 186 tok for one extra request vs −1 580 attributable. TK19: mean +0.64 calls/pair ⇒ +7 326 tok. TK20 holdout: per added call, 11 396 / 7 751 / 8 066 / 30 920 tok. Pairs with Δcalls = 0 still moved +241 / +647 tok — pure tool-schema overhead. `MCO_ARCH_REASSESSMENT.md` §0 states the governing law: token change tracks call count, `r(Δcalls, Δtokens) = 0.871`. It cites 14 TK19 pairs; the E2E-03 artifact holds 15. The correlation is not re-derived here. |
| **Byte reduction is not token reduction.** | TK19: tool bytes −13.3 %, tokens +17.2 %. |
| **Token reduction is not money reduction, and vice versa.** | TK19: tokens +17.2 % but bill −6.8 % (cache reads at 1/50). TK24 P3: tokens −2.4 % of total but bill −4.96 % — and both figures are counterfactual. |
| **Reversible previews invite retrieval.** | TK19: 13 restores, 2 failures. TK20 holdout: 7 restores, 1 failure, 8 "unnecessary" retrievals of 17. |
| **The three installed transformers are inert on real traffic.** | 784-result production corpus: 38 detected (0.48 % of tool bytes), 5 664 B saved, **0 compressed** in production runs. TK18 blocked reads: 0 of 784. |
| **Observers detect real repetition but cannot act on it.** | TK16: 74 proven repeats in 176 sessions = 0.42/session. TK17's own honest rate: 99 of 127 reuse candidates came back **changed** (78 %), which is why it cannot be enforced. |
| **Every pruning/memory/loop/context policy misses the 5 % gate.** | TK21 3.06 % ceiling; TK22 3.12 % ceiling, 0.10–0.57 % holdout; TK23 0.74 % conservative / 2.36 % upper bound; TK24 2.4 % of tokens (paid routes). |
| **The naive policy is catastrophic, not merely weak.** | TK24 P1: 47.7 % token cut, but the bill **rises by 232 %**; 0 of 1 559 events profitable. |
| **The one profitable policy is fragile.** | TK24 P3: −4.96 % of the bill (4.52–4.55 % after re-fetch), all margin from MiniMax's 10× cache ratio; deepseek's 50× yields 1.8 %; the sign flips at a 2 % cache-read price. |

---

## 7. Technical effectiveness vs provider-token effectiveness vs money

Three different questions, answered differently by the same runs:

| Run | Tool-result bytes [M] | Provider tokens [M] | Provider-reported cost [M] | Comment |
| --- | --- | --- | --- | --- |
| TK19 E2E-03 (15 pairs) | −13.3 % | **+17.18 %** | **−6.8 %** ($0.033273 → $0.031004) | Cache reads at 1/50 make tokens and money move in opposite directions |
| TK20 E2E-04 (4 pairs) | −38.0 % | −51.83 % | −51.03 % ($0.012760 → $0.006249) | Short, uncached tasks: all three move together |
| TK20 holdout (6 pairs) | not recorded per arm | **+72.37 %** | **+49.03 %** ($0.010053 → $0.014982) | Same bundle, different task mix |
| R43 selective (1 live run) | 2 026 → 734 B per result | +31.0 % | not measured; the route reports cost structurally `0` (§12) | `comparable: false` |
| R49 aggregation (3 pairs) | 5 986 → 233 B per result | **−24.2 %** aggregate; median **−50.6 %** | not captured by the harness | 2 of 3 pairs better; the unseen table cost **+35.5 %** |
| TK24 P3 [E]/[C] | − (masking, not compression) | **−2.4 %** of all tokens, **−16.6 %** of paid prompt | **−4.96 %** of bill | Counterfactual over 31 paid events; the only policy with both signs negative |

The operative conclusion: **a byte-level win is a necessary but never a sufficient
condition.** Every mechanism in this programme produced a byte win. Two of them produced a
token win on a curated task set, and one of those reversed sign on an independent holdout.
None produced a token win on long production sessions, because there the removable
payload is small relative to the cached prefix.

---

## 8. Retrieval-induced model behaviour

This is the programme's most reproducible behavioural finding, and it is a property of
the **model's response to a preview**, not of MCO's arithmetic:

1. **A preview with an omission notice invites a retrieval even when the answer is
   visible.** TK20 T3: both gold facts were present in the two previews; the model
   restored both documents in full, then answered. TK20 holdout: 17 retrievals in the
   treatment arm, of which 8 were judged unnecessary.
2. **The cost of that behaviour is one whole request each, and it dwarfs the saving.**
   Measured marginal cost of one extra call in the benchmark regime: ≈ 11 900 prompt
   tokens; in the holdout, 7 751–30 920 depending on task. A 233-byte aggregate saves
   ≈ 5.7 kB once; a single restore turn costs several thousand tokens.
3. **The effect is not directional; it is stochastic per session.** R48: the control arm
   answered **wrong** (480 instead of 365) while the treatment arm answered correctly —
   with **no transformation on either wire** (the aggregate had been refused by the patch
   boundary). R49 pair 3: the aggregate was published and the model still ran four `bash`
   calls, producing a 35.5 % regression. The same bundle produced 50 % improvements on
   pairs 1 and 2.
4. **Instruction wording changes the rate.** TK19's imperative "retrieve it before relying
   on content you cannot see" was replaced in TK20 by a coverage statement
   (`lines=published/total omitted=n`) and the retrieval rate on the two targeted tasks
   fell to zero. That is a one-observation result on two tasks, and is recorded as such.
5. **Compaction resets the cache and is where masking would be free — and there is
   nothing to mask.** 52 of 80 boundaries are cold (`cacheRead < 5 %` of the prompt), but
   only 1.15 % of the retained post-compaction prompt is provably redundant (TK24 §2).

Consequence for any future programme: retrieval behaviour must be measured as a
first-class outcome, not as an incidental tool call. A preview design that is byte-exact
can still be economically negative because of what it makes the model do.

---

## 9. Cache-price sensitivity

Measured cache regime in the 440-transcript corpus (non-first same-epoch calls):

| Route | n | cacheRead/prompt p50 | full reuse | uncached share of its prompt | input $/Mtok | cacheRead $/Mtok | ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `ollama-cloud/deepseek-v4.1-flash` | 4 279 | 0.999 | 86.4 % | 0.63 % | 0.150 | 0.0030 | **50×** |
| `minimax/MiniMax-M3.1-Flash` | 1 564 | 1.000 | 94.4 % | 1.03 % | 0.150 | 0.0150 | **10×** |
| `manifest/auto` | 42 131 | 1.000 | 91.4 % | 4.76 % | 0 | 0 | subscription |
| `solheim/qwen3.8-27b` | 679 | 0.000 | 0.0 % | 98.1 % | 0 | 0 | no caching |

`cacheWrite` is **0 on all 49 235 calls**, so invalidation is a pure re-bill of the
invalidated suffix at input price, with no write surcharge to amortise.

TK24's sensitivity for its best policy (P3), recomputed at each cache-read price. The
baseline column is **re-priced** at that cache-read price (all paid prompt + observed
output), **not** the observed $14.56 bill. The arithmetic is honest at every point, but
**TK24 labels this column "% of bill" and it is not**: it is a percentage of the re-priced
baseline. Against the $14.56 bill the same four nets are 1.0 %, 16.5 %, 94.0 % and
190.9 %. The conclusion is unchanged, but the unit must travel with the number:

| cacheRead as % of input | Re-priced baseline | Gain | Loss | Net | % of that baseline |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2 % (deepseek observed) | $8.36 | +$0.556 | −$0.411 | +$0.145 | **+1.7 %** |
| 10 % (MiniMax observed) | $21.54 | +$2.780 | −$0.378 | +$2.402 | **+11.2 %** |
| 50 % | $87.49 | +$13.899 | −$0.210 | +$13.690 | +15.6 % |
| 100 % | $169.92 | +$27.799 | −$0.000 | +$27.799 | +16.4 % |

The sign flips between 2 % and 10 %, and the corpus's two priced routes straddle the flip.
Break-even in remaining calls: p50 **78**, p90 357; only 18 of 31 events actually survive
that long. For the naive per-call policy the break-even is p50 2 150 calls against a
49 235-call corpus — unreachable.

Independent literature agreement, recorded in TK24: masking saves 19–36 % **without** a
cache discount and **increases** cost by 38–116 % at a 1/10 cache price
(arXiv 2611.22238); the positive published results (arXiv 2508.21433, 2509.23586) are on
short, uncached SWE trajectories. No published result shows a saving under a 50× cache
discount on long sessions.

**This is the load-bearing result of the whole programme**: the mechanism is not the
bottleneck; the price ratio is, and the price ratio is a property of the provider route,
not of the agent.

---

## 10. Host integration problems

Every item below was hit in a real run and cost at least one experiment.

| # | Problem | Evidence | Resolution |
| --- | --- | --- | --- |
| 1 | **The `details` shape is version-specific.** TK-11 accepted only the exact OMP 18.18.6 key set `{wallTimeNoticeEmitted, timeoutSeconds, wallTimeMs, trace}`. OMP 19.4.1 sends `displayContent, fileSize, meta, rowPrefixes, totalLines` for `read`, `cwd, access, …trace, meta` for `bash`. | 784-result corpus, per-tool key census; R48 `BYPASS_UNSAFE_TEXT` | R49: unmodelled shapes carried through by identity, never rebuilt; `details` omitted from the patch when untouched |
| 2 | **Provider tool-call ids are not `[A-Za-z0-9._-]`.** OMP 19.4.1 relays `ollama:1:bash`. | R49 | `CALL_RE = /^[\x21-\x7e]{1,256}$/` — **but** the store's own metadata rule is 128 chars and `[A-Za-z0-9._:-]`, so 129–256-char or `/`/`+` ids are silently rejected downstream. Documented, not yet narrowed. |
| 3 | **The restore tool must be registered at factory time.** OMP validates the tool catalogue before any session event. | TK19 | A tool registered later is never advertised; without it the strategy does not activate |
| 4 | **The host appends a variable suffix** (`Wall time: N seconds`, `Command exited with code N`). Comparing raw bytes between arms therefore reports a difference that MCO did not cause. | R44 `arm-a-served-the-raw-bytes` (+70 B vs R45's +182 B) | Byte comparison must allow the host suffix; a strict equality check is wrong |
| 5 | **The host truncates tool results** at ≈ 34 880 B. | TK20 T4: 45 216 B file truncated | A truncated result is ineligible by design; the T4 token gap is **not** attributable to the offload |
| 6 | **`tool_result` persistence.** Mutating content in `tool_result` persists it; only the `context` hook rewrites without touching history. | `docs/research/06-agent-hook-contracts.md` §1.3, `ext.md:643` | Masking must live in `context`; the offload path is honest about replacing the persisted result |
| 7 | **Hook ordering is undocumented** between `context` and `cache_warming_decision`. | `ext.md:643,650` | TK24 records this as its single largest structural risk; no experiment resolves it |
| 8 | **`before_provider_request` does not re-measure a replaced payload.** | `ext.md:489` | Any size-gated transform must gate on its own estimate |
| 9 | **Version drift breaks frozen evidence.** 18.18.6 → 18.20.3 → 18.22.x → 19.1.1 → 19.4.1 changed `details` shapes, tool schemas and request behaviour. | R37 digest drift; R46 §2.6 corrects an R45 claim that the preflight ran on 19.1.1 when it ran on 18.22.0 | Every claim must name its host version; frozen digests are statements about past bytes |
| 10 | **A subscription route reports cost 0 and no cache-write field.** | R48 `cost: 0`; R45/R46 `cacheWrite: null` | Cost and one usage category are structurally unavailable, not zero (§12) |

---

## 11. Dataset and benchmark limitations

1. **The TK-07 benchmark used 44 MCO-authored fixtures, not an independent holdout**
   ([`tk-07-token-benchmark.md`](tk-07-token-benchmark.md),
   [`tk-07-independent-holdout-plan.md`](tk-07-independent-holdout-plan.md)). Its JSON,
   diff and log results describe selected samples.
2. **The R44/R45 fixture is one synthetic table** (180 rows, 5 986 B) with a second
   variant (137 rows) and an R49 unseen variant (240 rows, 6 034 B). Three tables, one
   shape, one question shape (count + sum). The aggregator refuses everything else by
   design, so the measured population is the accepted population.
3. **The TK19 corpus is 784 tool results from 5 sessions of one repository**
   (`--C--study-repo-c--`), of which 17 results were publishable. It is a byte corpus, not a
   token corpus.
4. **Task counts are small and unbalanced.** TK19: 15 pairs; TK20: 4 pairs and,
   separately, 6 pairs; R49: 3 pairs with n = 1 per scenario. No run has repeated
   measurements of the same task under the same conditions.
5. **The TK20 report and the TK20 holdout disagree in sign**, and both are real:
   −51.8 % on four curated tasks, +72.4 % on six tasks including broad document analysis.
   The curated set is not a sample of the holdout, and the report's own §6 limitation
   ("n = 4, one rep each") applies to it. **Do not quote either figure without the other.**
6. **TK21–TK24 rest on one operator, one workstation and two priced routes.** $14.56 of
   observed spend, carried by 30 deepseek and 17 MiniMax sessions (5 891 priced calls of
   49 235). 85.3 % of tokens are on routes that report $0.00, so their share of the
   *token* denominator is large and their share of the *money* denominator is zero.
7. **Token apportionment within a call is estimated.** Per-call totals are observed
   (`promptTokens − nonMessageTokens`); the split between messages is apportioned by
   character share. TK24 calibrates 2.8–3.7 B/token, so per-result token figures inherit
   ±5–10 %. The 440-transcript totals do not depend on the split; the tool-class
   breakdown, the per-event cut sizes and the TK24 P3 mask sizes do.
8. **Bytes-per-token is a measured constant in one place only** (3.57 B/token from the
   host's own `toolSchemaTokens` vs a measured payload). Any other conversion is an
   estimate and is labelled so; the R42 report deliberately leaves schema cost in bytes
   (`deltaTokens: null`) rather than invent a ratio.
9. **The TK21–TK23 reports live outside the repository** (`/work/tmp/tk21`, `tk22`, `tk23`,
   `tk24`). They are the evidence for four NO-GOs and are **not** version-controlled
   (§14.5).
10. **The corpus is not a random sample of work.** 4 repositories hold 95.7 % of the priced
    spend; 110 of 208 sessions begin with zero discovery probes; 25 % of re-reads are of
    files edited later. Every percentage is conditional on that.

---

## 12. Zero reported costs: free usage or missing billing data?

**Zero reported cost in this programme means "not billed per token on this route", never
"free".** Existing evidence, in three layers:

1. **Provider-side construction.** Manifest's `computeTokenCost` returns `0` *before* the
   token arithmetic when `isSubscription` is true, and its own comment distinguishes
   `0` (flat-fee plan with no such rate) from `null` ("not known, which is not the same as
   free"). Source: `cost-calculator.ts:164-169`, `:148-157`, recorded in
   `docs/research/05-cost-measurement.md` §2.3.
2. **Local observation.** 202 manifest calls in the OMP session history carry
   `cost: {input:0, output:0, cacheRead:0, cacheWrite:0, total:0}` while carrying real
   token counts (`input=310 268`, `output=141 554`, `cacheRead=4 302 598`). R48's
   `manifest/openai/gpt-5.6-terra-subscription` arm records `cost: 0` with 13 242 tokens.
   TK24: `manifest/auto` = 42 609 calls, **6 578 M prompt tokens, $0.00**.
3. **Counter-evidence that the pipeline can report money.** The same harness records
   non-zero cost on priced routes, and the numbers reproduce exactly from the rate card:
   TK20 T1 arm A, input 9 411 × $0.15/M + cacheRead 17 342 × $0.003/M + output 62 × $0.60/M
   = **$0.001500876**, the recorded value to the last digit (all four pairs reconcile;
   totals $0.012760 / $0.006249).

Therefore: **the priced routes' costs are provider-calculated from an observed rate card
(`calculated`, not `actual`); the subscription routes' zero is a structural non-report, and
no invoice-level reconciliation exists anywhere in this repository.** There is no local
billing artifact for any provider; the gateway's own cost API is behind a dashboard session
that the harness key cannot use (`05-cost-measurement.md` §1.2, §3). Any statement of the
form "MCO saved $X" on a subscription route is unsupported. The one place money is quoted
below (TK24) is labelled a model over observed rates.

### 12.1 Reconciliation of the TK24 "P3" monetary figures

"P3" in the closure brief is the **compaction-synchronised / epoch-batched masking policy**
of TK24 §3. It is not the "P3" precision finding of `docs/spec/spec-audit.md` nor the
Windows-env finding of `docs/planning/draft-05-laufzeit-storage-ci.md`; those are unrelated
labels. The TK24 policy is a **counterfactual over 31 paid events**: one mask action per
epoch at a 100 k trigger, newest 8 k tokens protected, frozen until the epoch ends. The
closure brief's "P3 monetary figures" are these three numbers and nothing else.

Its arithmetic was re-derived locally from the existing corpus (`/work/tmp/tk24/corpus7.json`,
440 transcripts) using the policy definition in TK24 §3 — no provider call, no new run, no
test rerun. The re-derivation reproduces 31 events, gain $1.1216, loss $0.4000,
net $0.7216; the table below uses TK24's rounded $1.122 / $0.400 / $0.722:

| Component | Value | Source / check |
| --- | ---: | --- |
| Gain = cut tokens × remaining calls × cacheRead price | **+$1.122** | TK24 §3 |
| Loss = invalidated suffix × (input − cacheRead) | **−$0.400** | TK24 §3 |
| Net (positive = bill lower) | **+$0.722** | 1.122 − 0.400 = 0.722 ✔ |
| Observed paid bill | **$14.5618** | 7.621319 (deepseek) + 6.940435 (MiniMax) ✔ |
| Net as share of bill | **4.96 % lower** | 0.722 / 14.5618 = 4.958 % ✔ |
| Per route: deepseek | +$0.140 = **1.84 %** lower | 0.140 / 7.6213 = 1.837 % (report: 1.83) |
| Per route: MiniMax | +$0.582 = **8.39 %** lower | 0.582 / 6.9404 = 8.386 % (report: 8.38) |
| Re-fetch, exact-key | −$0.005 | TK24 §5 |
| Re-fetch, same-path worst case | −$0.059 | TK24 §5 |
| Net after same-path term only | +$0.663 = **4.55 %** | 0.663 / 14.5618 = 4.553 % (report prints 4.58 %) |
| Net after **both** re-fetch terms | **+$0.658 = 4.52 %** | 0.722 − 0.064 = 0.658 |

**Reconciliation result.** The TK24 chain closes arithmetically, but three published
figures carry small inconsistencies that this report does not paper over:

1. **4.58 % vs 4.55 %.** The report's "after re-fetch" value of $0.663 over the $14.5618
   bill is **4.553 %**, not 4.58 %. The gap is 0.03 pp; it does not change the verdict.
2. **One term or two.** The "after re-fetch" figure deducts the same-path term ($0.059)
   but not the exact-key term ($0.005) listed beside it. Deducting both gives **$0.658 =
   4.52 %**. The report's own §5 says "the smallest term in the model", so the omission
   is immaterial — but the two figures are not the same quantity.
3. **Re-priced sensitivity.** The §9 sensitivity table rebuilds the baseline at each
   cache-read price ($8.36 … $169.92) rather than holding the $14.56 bill. Against the
   real bill the 2 % and 10 % cases are **+1.0 %** and **+16.5 %**, not +1.7 % and
   +11.2 %. Both are arithmetically right; they answer different questions.

Everything else closes: the two route nets (deepseek +$0.140 = 1.84 %, MiniMax +$0.582 =
8.39 %) sum to +$0.722, and 0.722 / 14.5618 = 4.958 %. Every input is an observed token
count or an observed per-route rate. **The verdict is unchanged at every variant: below
the 5 % gate.**

**One further unit caveat that must travel with these figures:** on the same 7 713 M
denominator, the 100 k / 8 k row reports **21.0 % of all provider tokens** while the
headline is **2.4 %**. These are **nested**, not comparable: 21.0 % is 1 621 M over paid
**and** the 282 free-route events; the 2.4 % (183 M) is the paid subset.
183 / 7 713 = 2.37 % and 1 621 / 7 713 = 21.02 % both check out. Quote the paid subset
when the gate is about billable volume, the 21.0 % only when explicitly counting the $0.00
route — and never present either as a substitute for the other. (The re-priced-baseline
caveat is item 3 above and is deliberately not repeated here.)

---

## 13. Reusable research infrastructure

Everything below is in the repository and works without a provider.

| Layer | Artifact | Reuse |
| --- | --- | --- |
| Patch boundary | `packages/mco-adapter-omp/src/tk11-safe-mode.js` | The only proven way to replace a tool result without destroying host metadata |
| Byte-exact store + refs | `tk12-durable-store.js`, `tk12-reference-adapter.js`, `packages/mco-core/src/store/**` | Session-bound refs, TTL, redaction, replay-verified writes, loss accounting L1–L4 |
| Deterministic transforms | `tk14-task-aggregate.js`, `tk14-selective-compression.js`, `test-log-compression.js`, `phase8-output-compression.js` | Fail-closed, byte-accounted, independently testable |
| Telemetry | `mco-extension.js` → `mco.session-metrics/1`, `mco.offload-metrics/1` | Per-session counters with no content, no path, no prompt |
| Journal extraction | `/work/tmp/tk21/analyze.mjs`, `tk22/extract2.mjs`, `tk23/extract4.mjs`, `tk24/extract3.mjs` | Streaming, field-only extraction of 440 transcripts; never loads journal text into a model |
| Economics models | `tk24/batch.mjs`, `three.mjs`, `sens.mjs`, `refetch.mjs`, `p3.mjs` | Event-granular masking model with per-route prices and cache-price sweeps |
| Harnesses | `scripts/tk14-r45-offline-preflight.mjs`, `tk19-offload-native-proof.mjs`, `tk19-offload-corpus-replay.mjs`, `tk20-offline-gate.mjs`, `scripts/tk14-e3-14-live.mjs`, `tk14-egress-budget.mjs` | Loopback mock, isolated home, counterbalanced arms, pre-send request budget, digest-pinned release |
| Corpora | `artifacts/e3-live-run-*`, `artifacts/tk14-r*`, `.runtime/r4*/`, `/work/mco-Archive/tk19-e2e-03`, `tk20-e2e-04`, `/work/tmp/tk2*` | Frozen evidence; do not rewrite |
| Guards | `tools/guards/dependency-graph.mjs`, `tools/guards/toolchain.mjs`, `scripts/verify.mjs` | Repository-level static gates |

The single most reusable **idea** is the one TK24's model encodes: account per epoch, per
event, in three units (bytes, tokens, dollars), with cache invalidation as an explicit
cost term and re-fetch as a separate one. Any future programme should start from that
ledger rather than from a compression ratio.

---

## 14. Repository preservation and status

Nothing in this section was changed. It records the state as inspected on 2026-12-03.

### 14.1 Working tree

| Item | State |
| --- | --- |
| HEAD | `c76a27c7cb901889cb21d58c79572bb48391a2f2` — `feat(tk20): query-aware selective offloading for large read results` |
| Branch | `feat/tk20-query-aware-offload` — **no upstream**, not pushed |
| Worktree | Linked worktree: `.git` is a file containing `gitdir: C:/MCO/.git/worktrees/MCO-tk12-windows` |
| Divergence | 257 commits ahead of `origin/main` (`ceedff0`); local `main` is 46 commits behind `origin/main` |
| Modified, uncommitted | 9 files, +255 / −40 — the R49 patch (§14.2) |
| Untracked | `ext.md`, `task.md`, `tasktool.md` (foreign host documentation), `.mco/config.jsonc`, `.probe-tk16/` |
| Ignored but present | `.runtime/` (pinned OMP 18.22.0, all run evidence, R48/R49 harnesses), `artifacts/` (R23 bundles, E3 live runs), `node_modules/` |
| Tags / stashes | none |

### 14.2 Outstanding R49 changes (inspected, **not committed**)

Nine files, `git diff` only, no commit, no merge, no install:

| File | Change |
| --- | --- |
| `src/tk11-safe-mode.js` | `patchDetails` returns `undefined` (host keeps its own `details`) for any shape this module does not model, instead of refusing the whole patch; `null` still means unsupported. Return type documents the optional field. |
| `src/tk12-reference-adapter.js` | `CALL_RE` widened to `/^[\x21-\x7e]{1,256}$/` for opaque provider ids (`ollama:1:bash`) |
| `src/tk14-local-beta-entry.js` | same `CALL_RE`; adds a `rejected` counter with nine `AGGREGATE_INACTIVE_*` reasons, so an enabled strategy that never executes is distinguishable from one with nothing to do |
| `src/tk14-task-aggregate.js` | new exported `AGGREGATE_INACTIVE_CODES` |
| `src/tk14-aggregate-diagnostic.js` | persists `rejected` in `mco-aggregate-diagnostic/v1` |
| `scripts/tk14-r45-offline-preflight.mjs` | new "Fall E": provider-shaped call id + optional `timeout`/`cwd`; `keepTemp` option |
| 3 test files (`tk11-safe-mode`, `tk12-reference-adapter`, `tk14-r45-task-aggregate`) | updated to the new contracts |

**Assessment (from TK21 §7, re-read against the diff):** internal references, session
identity and authority are unaffected; the call id reaches the store only as metadata,
where `packages/mco-core/src/store/meta.js` re-validates it at 128 chars and
`[A-Za-z0-9._:-]`. A call id that passes the widened `CALL_RE` but fails the store rule is
silently dropped (fail-open, no corruption) — a no-op band that should be narrowed to the
store's own shape before any adoption. **The patch is unvalidated against a fresh full
test run and must stay uncommitted and disabled.**

### 14.3 Installed state

| Item | State |
| --- | --- |
| OMP runtime | `omp/19.4.1` at `%LOCALAPPDATA%\omp\omp.exe`; `18.22.0` pinned at `.runtime/omp/18.22.0/omp.exe` |
| Registered plugin | `mco-omp@0.0.0-1ffc5de` (user scope) — `mco-extension.js` 68 079 B, sha256 `<redacted-digest>`; **no** `mco_restore_original`, **no** offload |
| Plugin health | `omp plugin doctor`: 3 ok, 1 warning (`package_manifest` not created), 0 errors |
| Built, not linked | `/work/mco-Installed/3a286a6` (66 188 B, `ef1d3aa6…743b`), `tk19-726a41a` (148 471 B, `a9158207…fbf1`), `tk20-c76a27c` and `tk20-tk20wip` (152 738 B, `6b48156c…d8a1`) |
| Global config | `%APPDATA%\mco\config.jsonc` enables optimizer, router, readGuard, testLog, buildLog, gitStatus; `v1.enabled`, `aggregate`, `offload` absent → **off** |
| Project config | `.mco/config.jsonc` (untracked) enables optimizer, router, readGuard, testLog; build/git absent → off; aggregate `false`; offload absent → off |

### 14.4 The stable telemetry-only configuration

**Finding:** with the installed bundle, a configuration that enables *only* the two
observers writes **no telemetry at all**. The `session_shutdown` handler early-returns
when `blockedReads === 0` and every one of `testLog`/`buildLog`/`gitStatus` reports
`observed === 0`; the optimizer's and router's snapshots are not part of that record. The
only persisted telemetry that exists today is `mco.session-metrics/1` (guarded strategies
plus blocked reads) and `mco.offload-metrics/1` (offload active only).

The closest stable, **no-transformation** configuration is therefore:

```jsonc
{
  "v1": {
    "enabled": false,            // inert for this entry point
    "mode": "laboratory",
    "aggregate": { "enabled": false },
    "selective": { "minBytes": 4096 },
    "offload": { "enabled": false, "minBytes": 4096, "queryAware": false },
    "optimizer": { "enabled": true },   // observer, no wire effect
    "router": { "enabled": true },      // observer, no wire effect
    "readGuard": { "enabled": false },  // guard blocks calls; off for pure observation
    "testLog": { "enabled": false },    // transformers: off
    "buildLog": { "enabled": false },
    "gitStatus": { "enabled": false }
  }
}
```

Its properties: no store, no restore tool, no transformed result, no provider-visible
change, and **no durable counters** (the known gap above). Two ways to obtain durable
counters exist, and both are trades:

- enable `readGuard` — it writes `mco.session-metrics/1` whenever it blocks a read, but it
  blocks calls and it blocked **0** of 784 corpus results, so in practice it writes
  nothing;
- enable one transformer (`testLog`, `buildLog` or `gitStatus`) and leave its gates
  fail-closed — the record is written once that strategy **observes** at least one event,
  whether or not anything is transformed (the guard is `observed === 0`, not
  `transformed === 0`). Per-strategy `observed` counts were never recorded separately on
  the corpus; what is recorded is the combined ceiling of the deterministic transforms
  (38 of 784 tool results detected, 5 664 B) and that production runs compressed **0 of
  784**. This route can emit, at the price of a transformation-capable component being
  loaded.

The honest statement is therefore: **the installed bundle emits durable telemetry only
when a transformation-capable component is enabled** (or the guard blocks a read, which it
never did on the measured corpus). Enabling a transformer with fail-closed gates is a
capability trade, not a no-op; a reader who wants numbers with zero transformation risk
gets none today. That is a defect in the measurement component, and it is recorded here
rather than worked around.

### 14.5 Branches, issues and unmerged work

| Item | State |
| --- | --- |
| Local branches | 30, listed by `git branch`; 16 have no upstream (`audit/tk07-security-audit`; `feat/tk-03-explicit-id`, `feat/tk-05-review-fixes`, `feat/tk-05-tk-03-stack`, `feat/tk12-durable-store-lifecycle`, `feat/tk12-host-integration`, `feat/tk12-omp-native-contracts`, `feat/tk19-reversible-read-offload`, `feat/tk20-query-aware-offload`; `fix/tk12-c5-redacted-pipeline`, `fix/tk12-omp-wire-diagnosis`; `security/issue-46-escaped-json-keys`; `test/issue-44-stacked-verification`, `test/issue-46-stacked-security`, `test/tk-05-tk-03-integration`, `test/tk12-runtime-platform-acceptance`) |
| Remote-only branches | 19, including `feat/tk09-windows-core-e2e`, `feat/tk11-omp-safe-mode`, `feat/tk12-omp-reference-adapter`, `test/tk-04-contract-suite` |
| `origin/main` | `ceedff0` — merge of the Tranche-1 foundation (#39); 257 commits behind HEAD's line |
| Draft PRs | #47 (`security/issue-46-escaped-json-keys`) and #48 (`test/issue-46-stacked-security`) — both **Draft**, both pushed, both awaiting independent human security review (`docs/development/sec-49-50-handover.md`) |
| Open issue references | #44 (dependency-context false positive), #46 (escaped JSON keys), #49/#50 (SEC findings), #56 (TK19/TK20 offload) |
| Not merged, by instruction | R24–R49 experimental implementations, the R49 patch, all TK19/TK20 commits, TK21–TK24 (no code) |
| Evidence outside the repo | `/work/tmp/tk21/TK21-REPORT.md`, `/work/tmp/tk22/TK22-REPORT.md`, `/work/tmp/tk23/final.json` (+ scripts), `/work/tmp/tk24/TK24-REPORT.md` (+ corpus7.json, 31 MB), `/work/tmp/MCO_ARCH_REASSESSMENT.md`, `/work/mco-Archive/tk19-e2e-03`, `tk20-e2e-04`, `/work/tmp/tk20-bench`, `tk20-holdout` |

**Preservation risk:** the four TK21–TK24 reports and their corpora are the only evidence
for the final NO-GO and live outside version control on one machine. They were **not**
copied or moved by this closure (no repository change was authorised beyond this document).

---

## 15. Future directions (documented, not implemented)

### 15.1 A reusable agent optimization benchmark framework

The programme has every part of one and no single artifact that is one:

- **Corpus ingestion** that streams journals and emits fields only (no journal text into
  the model), with per-epoch boundaries resolved from `firstKeptEntryId`, per-call
  `promptTokens/cacheRead/cacheWrite/output`, and per-result argument key + result hash.
- **A three-unit ledger** (bytes, tokens, dollars) per event, with cache invalidation and
  re-fetch as separate debit lines — the TK24 model generalised.
- **A paired harness** with isolated homes, counterbalanced order, digest-pinned bundle,
  request budget enforced before the socket, and `comparable:false` as a first-class
  outcome instead of a footnote.
- **A behaviour metric**, not just a byte metric: calls per completed task, retrievals per
  task, unnecessary retrievals, and correctness. Every reversal in this programme was a
  call-count change, and every run that omitted that metric produced a misleading headline.
- **A gate declared before the run**, in both units, with a stated denominator (all
  provider tokens vs paid prompt vs bill), because this programme repeatedly quoted the
  same number against three different denominators.

The first measurement it should enable is not a compression ratio but *"does this workload
sit in the short/uncached or the long/cached regime?"* — the two regimes that invalidated
the TK19/TK20 line as a deployment argument.

### 15.2 Provider-specific optimization policies

The evidence supports route selection as an **economic** policy, not a context policy.
The route-comparable numbers are the re-priced ones in §9: the same masking action is worth
**1.7 %** of a route's own bill at a 2 % cache-read price and **11.2 %** at 10 % — a 6.6×
swing from the price ratio alone, with no code needing to choose between them. (Against
today's mixed $14.56 bill the same nets are 1.0 % and 16.5 %; that column answers a
different question and is not the one to select a route with.) Concretely, the open questions are:
per-route cache ratio as a first-class workload property; per-route break-even in
remaining calls at the decision point; provider cache TTL / lookback and its effect on
prefix breaks; and whether a metered route with a small discount makes the already-built
machinery worth reviving. This is a pricing/measurement problem, and it is the one place
where an existing, unmodified component (the telemetry record) would be sufficient input.

### 15.3 Local inference optimization: KV-cache memory, VRAM and latency

The corpus already contains a local route with the opposite economics: `solheim/qwen3.8-27b`,
727 calls, 35.4 M prompt tokens, **no cache at all** (98.1 % uncached), $0.00. On a route
with no cache discount, a 2.07 % removable-context share is worth 2.07 % of input price
rather than 1/50 of it, and TK24's 16.6 % paid-prompt figure becomes a real cut. That is a
different problem with different constraints — KV-cache size, VRAM ceiling, prefill vs
decode latency, and a hard quality floor — and none of it was measured here. It is named
as a separate research direction, **not** as a continuation or a success of MCO.

---

## 16. What this NO-GO does and does not say

**Says:**

- Under the tested workloads and provider configurations, no implemented MCO mechanism
  produced a net provider-token reduction that survived an independent holdout.
- On long, heavily cached production sessions, the physics of a 10×–50× cache discount
  make context removal net-negative unless it is free at the moment it happens.
- The two mechanisms that did produce wins (query-aware preview, task aggregation) did so
  on small, curated task sets, and one of them reversed sign on a broader one.
- The host already ships the mechanisms MCO was building, with a better cache guard.

**Does not say:**

- That compression cannot help. It says it did not help *these* workloads at *these*
  price ratios.
- That the numbers generalize to metered routes, short sessions, local inference, or
  non-coding agents.
- That the store, the patch boundary or the harness are defective. They are the parts that
  worked and are worth keeping.
- That the $0 subscription routes were free. They were not billed per token; that is a
  different statement (§12).

---

## 17. Evidence index

| Topic | Document |
| --- | --- |
| MVP objective, non-goals | `docs/spec/mco-mvp-spec.md` §1–2 |
| Cost classes, billing, `null ≠ 0` | `docs/research/05-cost-measurement.md` §0–4 |
| Hook contracts, `details.trace` leak | `docs/research/06-agent-hook-contracts.md` |
| Unified entry, byte measurements | `docs/development/phase7b-unified-extension.md`, `README.md` |
| TK16 observer | `docs/development/tk16-tool-call-optimizer-phase1.md` |
| Safe patch / restore / refusals | `docs/development/tk11-omp-safe-mode.md`, `tk12-native-restore-acceptance.md` |
| R40 offline diagnosis, R42 net effect | `tk14-r40-offline-diagnosis-report.md`, `tk14-r42-v1-abgrenzungsbericht.md` |
| R43 selective, R44/R45 live prep | `tk14-r43-selective-compression-report.md`, `tk14-r44-live-benchmark-preparation.md`, `tk14-r45-live-benchmark-preparation.md` |
| R45 aggregation, R46/R47 | `tk14-r45-task-aware-compression.md`, `tk14-r46-diagnosis-and-preparation.md` |
| TK19 / TK20 | `tk19-reversible-read-offload.md`, `tk20-query-aware-offload.md` |
| TK21 / TK22 / TK23 / TK24 | `/work/tmp/tk21/TK21-REPORT.md`, `/work/tmp/tk22/TK22-REPORT.md`, `/work/tmp/tk23/final.json`, `/work/tmp/tk24/TK24-REPORT.md` |
| Architecture reassessment | `/work/tmp/MCO_ARCH_REASSESSMENT.md` |
| Security handover, draft PRs | `docs/development/sec-49-50-handover.md` |
| Raw evidence | `artifacts/`, `.runtime/r4*/`, `.runtime/r49/results/`, `/work/mco-Archive/`, `/work/tmp/tk20-bench`, `/work/tmp/tk20-holdout` |

---

**End of report.** The programme is closed. No implementation, no provider call, no
merge, no deployment, and no deletion was performed to produce it.
