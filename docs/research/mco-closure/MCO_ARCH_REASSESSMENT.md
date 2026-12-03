# MCO — Architecture Reassessment

Read-only. No code changed, no provider call made, no benchmark run, no test suite executed.
Sources: `/work/mco-tk12-windows` @ `c76a27c`, OMP 19.4.1 docs (`ext.md`, `omp://compaction.md`, `omp://settings.md`), journals in `C:/Users/researcher/.omp/agent/sessions/--C--study-repo-c--` (5 sessions / 641 calls / 784 tool results / 1 174 289 B), `/work/tmp/tk19-e2e-03` (30 sessions), `/work/tmp/tk20-holdout` (12), `/work/mco-Archive/tk20-e2e-04` (8).

---

## 0. The arithmetic that decides everything

Every journal reproduces `total = input + cacheRead + cacheWrite + output`. Derived unit prices, all TK19 calls **and** all five production sessions: `$0.15/M input`, `$0.003/M cacheRead` (ratio **50×** — the docs say 150×, see §8), `$0.60/M output`. `cacheWrite` was 0 in every call of every journal.

Two measured regimes exist and they behave oppositely:

| Regime | Where | cacheRead/ctx | Incremental ctx token that is cached |
|---|---|---|---|
| **Short sessions** (2–7 calls) | TK19/TK20 benchmark | median **0.48**; 27/32 non-first calls ≥90 % of the *previous* prompt | **0.325** — i.e. 2/3 of new context is billed full price |
| **Long sessions** (24–314 calls) | production `--C--study-repo-c--` | **98.8 %** cached (622/640 non-first calls) | new context is mostly cache-read |

Consequence: **in the benchmark regime, deleting carried bytes saves real money; in the production regime it does not, because the same bytes are re-read at 1/50 the input price.** Any mechanism evaluated only on TK19/TK20-style 2–7-call tasks will look profitable and be worthless where users actually live. This single split invalidates every savings number in the TK19/TK20 line as a deployment argument.

Second law, measured: token change tracks **call count**, not bytes. TK19, 14 pairs, `r(Δcalls, Δtokens) = 0.871`; mean Δcalls +0.64, mean Δtokens +7 326. TK20 holdout, all 6 pairs: Δcalls → Δtokens is 11 396 / 7 751 / 8 066 / 30 920 (T1/T2/T3/T4 per added call), and the two pairs with Δcalls = 0 moved **+241 / +647 tokens** (+1.1 % / +1.8 %), which is pure tool-schema overhead. A full prompt in the benchmark regime costs **≈ 8 800–13 700 tokens** (mean fixed prefix 8 801 A / 8 960 B; mean prompt/call 11 902 A / 13 677 B).

Third law, and it is the killer for the current approach: **carry cost is not where tokens are.** In TK19, 99.3 % of carried bytes are tool results (2 220 993 of 2 236 985 carried byte-calls), yet total carry after first use is only **418 641 token-calls ≈ 83 728 tokens = 13.2 % of arm A's 633 047 tokens**. Meanwhile the fixed prefix (system + tool schemas) is **64.4 % of arm A's prompt tokens** and **67.8 % of arm B's**. The optimisable payload is a sixth of the bill; the constant is two thirds of it.

---

## 1. Existing reusable capabilities

| Component | What it actually does | Measured value | Verdict |
|---|---|---|---|
`tk16-tool-call-optimizer.js` (645 L) | Detects identical `read`/search, overlapping ranges, 3-gram repeats. Answers `undefined` always. State bounded 203–244 KB/session. | 176 sessions: **28 proven identical reads, 46 proven identical searches** (36 214 B total), 2 219 overlapping-range candidates (3 759 560 B), 19 sessions with compaction. Explicitly **byte-only, not token, not request**. | **Reusable detector, wrong unit.** Proves 74 redundant calls in 176 sessions = 0.42/session. Cannot prevent turns. |
`tk17-tool-router.js` (551 L) | Five codes; every non-`pass_through` needs a fact measured this session. Tracks `lineCounts`, `structures`, `held` (request→result digest), `searches`. | No published measured table in the repo (no `tk17-*.md` exists). In-code admission: `reuse_candidate` is capped at *candidate* because 99/127 such calls came back changed. | **Keep as the anti-duplicate oracle.** Its own honest "changed" rate (78 %) is the reason it cannot be enforced. |
`tk18-read-argument-guard.js` | Blocks `read` with invalid `offset`/`limit`. | Production metrics: `blockedReads: 0` across 784 results. | Inert on this corpus. |
`tk11-safe-mode.js` + `tk19-offload.js` patch boundary | Content-only or `details`-deep patch; byte-identical restore; every host metadata key carried through. | 17/17 restores byte-identical (TK19); refusals fail open. | **Production-grade. Reuse wholesale for any masking.** |
`OriginalStore` + `tk12-reference-adapter.js` | Session-bound refs, TTL, redaction, replay-verified writes. | 8 954 B footer overhead over 17 candidates (527 B each). | Reuse for the placeholder's restore path. |
`tk14-task-aggregate.js`, `tk14-selective-compression.js`, `phase8-output-compression.js`, `test-log-compression.js` | Deterministic per-call transforms with fail-closed gates. | **Ceiling on the real corpus: 0.48 % of tool bytes** (38 detected of 784, 5 664 B saved), and **6.69 % of result bytes are patchable** at all (48.18 % eligible by shape). Production runs: 784 observed, **0 compressed**, 1 patch rejection. | **Proven inert. Stop investing here.** |
`mco-extension.js` metrics | `mco.session-metrics/1` + `mco.offload-metrics/1` per session. | Present in all 5 production journals. | **This is the instrumentation to keep. It is the only part paying rent.** |

**Corpus provenance — do not conflate the two datasets.** TK16's 28/46/2 219 figures come from **176 real sessions** (116 845 journal lines, 8 806 `read` calls, 19 sessions with compaction), not from the 784-result corpus. The 784-result corpus was measured *only* by TK19's offload replay. Two consequences: (a) TK16's repeat rate is **a lower bound** — 1 319 new 3-grams were refused at the 512-entry map limit; (b) nobody has ever run TK16/TK17 over the corpus the offload experiments used, so "0.42 redundant calls per session" is a property of long-lived real usage, while the benchmark tasks are short and single-shot. That is the same regime split as §0.

**New: the host already ships the mechanism.** `omp config list` on the live install:

```
compaction.supersedeReads = true   "Prune older read results when the same file is read
                                    again (cache-aware, runs every turn)"
compaction.dropUseless    = true   "Prune tool results flagged contextually useless
                                    (no matches, timed-out waits) once consumed (cache-aware)"
compaction.midTurnEnabled = true   "Check thresholds at safe mid-turn tool-loop boundaries"
```

`omp://compaction.md` → *Pre-compaction pruning* and *Useless-result elision* document it precisely: newest 40 000 tool tokens protected, ≥20 000 tokens of savings required, `MIN_PRUNE_TOKENS = 50`, superseded/unuseless results exempt from the recent window, blanked in place with `[Output truncated - N tokens]` / `[Uneventful result elided]` so **tool-call/result pairing survives** (the Bedrock/Anthropic adjacency constraint in `docs/research/03-integration-surfaces.md:120-131` is respected), and the cache guard: *"only when the suffix after the candidate is small (≤ ~8k tokens)"* and *"at most the lookback minus 6"* positions on models with a known lookback.

That is observation masking, deduplication of superseded results, and useless-result removal — implemented natively, cache-aware, every turn, without touching persisted history. **MCO's proposed core mechanisms already exist upstream and are on by default.**

---

## 2. Evidence-backed comparison of mechanisms

Metric: total provider tokens per correctly completed task, plus cache invalidation and correctness risk. `Δtok` = removable carried tokens; `invalid` = one-time tokens re-billed at a cache miss.

| # | Mechanism | Host support | Δtok on TK19 corpus | Δtok on production corpus | Cache cost | Correctness risk | Verdict |
|---|---|---|---|---|---|---|---|
| 1 | **Turn elimination** (don't call the tool at all) | `tool_call` can block; TK16 detects | 74 redundant calls / 176 sessions = **0.42 calls/session** → 0.42 × 11 900 ≈ **5 000 tok/session** where it fires (≈18 % of a T1 session) | 4 repeat-path reads per 784 (0.5 %) | **None** — one fewer request | Tool may have been needed for freshness (78 % of repeats changed) | **Best mechanism, tiny frequency.** Only enforcement-safe class is proven-identical-with-no-compaction. |
| 2 | **Post-hoc masking of consumed results** | `context` hook (`ext.md:643`, "replacements chain **without rewriting persisted history**") | eligible-after-guard 185/232 = **79.7 %**; Δtok **344 789** | guard blocks almost all: **0/784** eligible under the 8k-suffix rule | invalidated/saved = **2.78** on the full set (0 profitable events of 101); **0.32** saved/invalid under the guard — every event costs 3× what it saves in the benchmark regime | Dropping a result the model may still need costs a re-read turn (≈ +11 900 tok) — bigger than the 2 749 tok average saving | **Token-positive only where the host already does it.** MCO adds nothing. |
| 3 | **Superseded-read removal** | `compaction.supersedeReads`, default **true** | — | 10 superseded results / 784, **2.4 % of carry** | Native guard | None (host keeps pairing) | **Already shipped. Zero remaining headroom.** |
| 4 | **Useless-result elision** | `compaction.dropUseless`, default **true** | 0 zero-match results in TK19 | 0 in the 3 surveyed production sessions | Native guard | None | **Already shipped, nothing to elide.** |
| 5 | **Deduplication of history** | `context` + digest | 24 duplicate digests in production, 43 228 B carried (**0.03 % of carry**); 1 duplicate in TK19 | negligible | — | None | Not worth code. |
| 6 | **Cache-aware compaction** | `ctx.compact()`, `session_before_compact`, `session.compacting`, methods `remote/snapcompact/handoff/shake/soft` | production: **0 compactions in 5 sessions**, max ctx 251 453 tokens, `thresholdPercent: -1` (reserve-based, ~85 %) | 0 | Compaction itself is a full extra request; `shake` is local | Summary loss | **Real opportunity, but it is a settings/ops decision, not MCO code.** |
| 7 | **Task-aware aggregation** (`tk14-task-aggregate.js`) — derive count+sum so no restore is needed | loaded nowhere; `v1.aggregate.enabled` default false | fixture only: 5 986 → 233 B, 2 requests, **0 restores** (vs selective 3/1) | **not measured** | one fewer request than selective | Wrong aggregate is unrecoverable; 13 bypass codes fail closed | **The only turn-removing lane never token-tested.** Rank 2 in §4. |
| 8 | **Withhold at first read (TK19/TK20)** | `tool_result` | measured: **+17.2 % / +72.37 % aggregate** | — | 0 cache-write, but +2.9 calls/pair | 12/12 correct, 4 unnecessary restores | **Discontinued. Evidence is unambiguous and the brief forbids another variant.** |
| 9 | **Fixed-prefix reduction** (tool schemas) | not MCO's lane | 64–68 % of prompt tokens; B carries +129 tok/call for `mco_restore_original` | 8.8–14 k tok/call | none | — | Largest single bucket, **outside MCO's remit** and mostly host/provider config. |

Three independent provider-level runs now agree on the same decomposition, and only one of them was ever reported as a mechanism failure:

| Run | Mechanism delivered | Extra-turn cost | Net |
|---|---|---|---|
| R43 selective (live, non-comparable arms) | **−1 580** tok attributable | +5 186 | **+3 847 (+31.0 %)** |
| TK19 reversible offload (15 pairs) | bytes −13.3 % | +10 calls, ≈ 11 300 tok each | **+17.2 % aggregate** |
| TK20 query-aware holdout (6 pairs) | 4/4 fired, facts in preview | +9 calls, 7 751–30 920 tok each | **+72.37 % aggregate** |

The −1 580 figure is the most important number in the repo: it is the **measured upper bound on what MCO's compression itself contributes to a request**, and it is smaller than a single turn by a factor of 3.3. Every other result is that same ratio at different scales.

Cross-check on the masking row: TK20's four firing pairs each show `restoresB ≥ 1` and `unnecessary` restores on T1/T2/T3 despite the facts being in the preview. The marginal cost of one restore turn in that run is 7 751–30 920 tokens. No preview design can outrun an 8–30 k-token penalty per retrieval; only removing the turn can.

---

## 3. Host integration feasibility

| Requirement | Available | Evidence |
|---|---|---|
Per-request rewrite that leaves the journal intact | **Yes** — `context` returns `{ messages }` | `ext.md:643` verbatim |
Rewrite the whole wire payload | **Yes** — `before_provider_request` returns the replacement payload | `ext.md:642` |
Stable message identity for "processed once" bookkeeping | **Yes** — journals carry `toolCallId`, `id`, `parentId`, `timestamp`; `agent_end.messages` requires ID tracking (`ext.md:645-648`) | journal inspection |
Prevent a turn | **Yes** — `tool_call` returns a block | `ext.md` hook table, `docs/research/03-integration-surfaces.md:143` |
Defer/prune without breaking pairing | **Yes** — host blanks in place, keeping the pair | `omp://compaction.md`, *Useless-result elision* |
Drop a tool result entirely from a request | **Unverified — do not attempt.** No statement in `ext.md`, `task.md`, or `tasktool.md` documents what the host or a provider does with an unpaired `toolCall`; the only related note is `ext.md:491` (Bedrock Converse rejects tool opt-out when history still holds tool calls/results). The host itself never removes a pair — it blanks the result body in place. Any MCO masking must do the same: **replace the text, keep the `toolCallId`-keyed message.** | `ext.md:643, 491`; no pairing contract documented |
Post-processing **after the agent already read the original** | **Yes, and it is the correct shape.** `tool_result` fires at read time; `context` fires per later request. Masking at `context` means the model *did* see the full original on the turn that produced it, and later turns see the placeholder. This removes the TK19/TK20 failure mode (withholding before first read) entirely. | `ext.md:643` |
Cost of masking | **Cache invalidation.** The benchmark regime re-bills the invalidated suffix once; measured ratio 2.78 invalidated per 1 saved token. | §0, derived from journals |
No-write guarantee | `context` never rewrites persisted history — so a bad mask is a per-request bug, not data loss | `ext.md:643` |

**Verdict:** masking is implementable in one `context` handler with zero journal writes, zero new tools, zero restore surface. It is *feasible* and *already present natively with a better cache guard than MCO could write*.

---

## 4. Ranked opportunities (measured, then hypothetical)

| Rank | Opportunity | Magnitude | Status | Confidence |
|---|---|---|---|---|
| 1 | **Stop the offload line.** Remove `v1.offload.*` from the shipped entry. | Removes the +17.2 %/+72.37 % regression and the +129 tok/call tool-schema tax | **Measured** | High |
| 2 | **Task-aware aggregation (`tk14-task-aggregate.js`), never token-measured.** Derives the two numbers a "count+sum" question needs from a table result, so **no restore turn is required at all**. Measured on a fixture: 5 986 → 233 B (96.1 %), 4 691 B net after schema, 2 requests / **0 restores** vs the selective path's 3 requests / 1 restore. | The only MCO mechanism that removes a turn instead of moving bytes. `Token sind nicht gemessen` — explicitly. | **Measured bytes, zero token evidence, defaults off, not even loaded by `mco-extension.js`** | Medium |
| 3 | **Raise host compaction on long sessions.** Production hit 251 453 tokens with zero compactions; fixed prefix is 7–19 % there and the transcript grows unbounded. | Not quantified for tokens (would need a run), but 251 k → the reserve-based threshold (~85 %) is the only mechanism that actually caps per-call cost | **Measured gap, hypothetical saving** | Medium |
| 4 | **Exploit turn elimination where proven.** TK16's 28+46 proven repeats = 74 calls / 176 sessions. | ≈ 5 000 tok/session where it fires; ≈ 0.42/session overall | **Measured frequency, inferred tokens** | Medium |
| 5 | **Delete the three shipped transformers** (test/build/gitStatus) or leave them dormant. | Ceiling 0.48 % of tool bytes; 0 compressions in 784 production results | **Measured** | High |
| 6 | Post-hoc masking in `context` | +344 789 removable tok on TK19; **0 on production**; cache ratio 2.78:1 against | **Measured, and it loses** | High |
| 7 | Query-aware excerpt selection (TK20) | Worked offline (15/15) and in 4 pairs, then failed the independent holdout | **Measured failure** | High |

**Why rank 2 outranks rank 3 and 4 despite weaker evidence:** R43 and R45 together isolate the only variable that has ever flipped the sign. R43's live run decomposes its own result exactly:

```
effect window (the request the frame acts in)  −824 tok
next request (frame still in context)          −756 tok   → MCO-attributable: −1 580
extra request (restore cost one turn)          +5 186      ← model behaviour
net                                            +3 847  (+31.0 %, a loss)
```

The mechanism delivered exactly what it promised (−1 580 tokens attributable) and still lost, because one restore turn cost 3.3× the entire saving. R45's aggregation deletes that term by construction. It is the only lane whose design target is "0 restores", and it has never been measured in tokens. That makes it the single unresolved question in the whole programme.

---

## 5. Recommended next experiment (exactly one)

**Hypothesis:** the sign of the whole programme depends on one unmeasured variable — whether a mechanism that removes the restore turn wins. Aggregation (`tk14-task-aggregate.js`) is the only lane that removes it by construction, and it has byte evidence but **zero token evidence** (`R45 §4.4`: *"Token sind nicht gemessen"*).

**Design — re-measure the existing R45 fixture, tokens only, no code change, no preview/offload.**

- Arm A: stock OMP 19.4.1, MCO loaded inert (`v1.enabled=false`, all strategies false) — the honest baseline, because R45's original run used a mock `usage` and non-comparable arms.
- Arm B: same bundle, `v1.aggregate.enabled=true` only. Nothing else enabled.
- Fixture: the R45 table task verbatim (2 numbers over one table: row count + one integer column sum), sized so the table result is ~6 kB. 3 reps, counterbalanced.
- Task shape: 3 further variants where aggregation must **bypass** (needs rows, ambiguous sum, unsafe column) — the correctness side of the same gate.

**Falsifiable acceptance criteria:**

1. **Primary:** median paired `Δtotal` **≤ −10 %** (arm B must be at least 10 % cheaper). This is deliberately stricter than TK19/TK20's 5 % gate, because the mechanism's whole claim is that it removes a request; anything less than 10 % means it did not.
2. **Request count:** `callsB ≤ callsA` in **every** rep. This is the direct test of the hypothesis. A single rep where aggregation costs an extra request falsifies it, regardless of the token total.
3. **Correctness:** the derived pair is byte-identical to a local `Array.reduce` over the same fixture in **all** reps, and every bypass variant leaves the result byte-identical (fail-closed).
4. **Kill criterion:** if `callsB > callsA` in any rep, or the primary threshold misses, **discontinue the compression architecture entirely** including aggregation — the programme then has no lane that removes a turn, and §6 applies in full.

**Why this replaces the inert-MCO experiment:** that design tests whether an observer is free, which is a hygiene question worth one line in a release note, not a benchmark run. This one tests the only remaining claim that could justify continued investment, it needs no implementation, and its result is decisive either way. A cheaper supporting datum (host-pruning dominance) can be read off the same journals without a dedicated run.

---

## 6. Continue, pivot, or discontinue

**Discontinue the current approach — the preview/offload architecture and the lossy transformers. Do not fund another implementation milestone for them.**

Reasons, each measured:

1. **Three** independent provider-level A/B runs with deterministic, byte-identical mechanisms produced **+31.0 %** (R43, 1 pair), **+17.2 %** (TK19, 15 pairs) and **+72.37 %** (TK20 holdout, 6 pairs). R43 decomposes its own result: mechanism **−1 580** tokens attributable, one restore turn **+5 186**, net **+3 847**.
2. The break-even is structural, not a tuning problem: a 45.7 kB result must survive **1.49 further calls** to pay for one extra turn; the corpus median is **2.30 calls after** a result appears — a 1.5× margin, and only 4 results exceeded 16 kB. Any restore, retry, or re-read consumes it. Turn count dominates: `r(Δcalls, Δtokens) = 0.871`, ≈ 11 900 tokens per added turn.
3. The mechanisms the brief asks about are **already shipped by the host** with a stricter, better cache guard (`≤ ~8k` suffix, lookback−6 positions) than the corpus supports: under that guard only 11 of 101 TK19 results and **0 of 784** production results are eligible.
4. The remaining MCO transformers are **provably inert**: 0.48 % of tool bytes as a theoretical ceiling, 0 compressions in 784 live results, 6.69 % of bytes patchable at all.
5. Even a perfect masking implementation cannot move the dominant term: **64–68 % of prompt tokens are the fixed prefix**, and in production 98.8 % of context is already cache-read at 1/50 the price.

**One lane is not yet decided, and it is not a variant of what failed.** Task-aware aggregation does not preview, does not store, and does not restore — it derives the answer locally so the second request never happens. It has byte evidence (96.1 % on a 6 kB table) and **no token evidence at all**. §5 is the single experiment that settles it. If it fails its request-count criterion, the programme has no turn-removing lane left and the discontinue decision is total.

**If aggregation fails, pivot only to** the one thing the evidence supports: a *measurement* extension (the existing `mco.session-metrics/1` record) reporting per-session `calls / input / cacheRead / output` and flagging sessions where turn count, not bytes, drove cost. That is a diagnostics product, not a compression product, and it needs no restore tool, no store, and no patch boundary.

**Do not** pursue: another head/excerpt/footer preview variant, observation masking (host-owned, and 0/784 eligible), superseded-read removal (host-owned, 2.4 % of carry), history deduplication (0.03 % of carry), or any further work on testLog/buildLog/gitStatus (0.48 % ceiling, 0 live hits).

---

## 7. Explicit risks and open items

- **One route, one model.** Every number above is `ollama-cloud/deepseek-v4.1-flash`. A route that prices cache reads at parity with input flips §0's second regime and makes masking profitable in long sessions; this is unmeasured and must not be assumed either way.
- **Bytes-per-token 5.0** is calibrated from 32 large-context calls (4.86–5.11 B/tok where a single tool result dominates). Small-message calls are far denser; any per-result token figure inherits this ±5 %.
- **Production corpus is 5 sessions**, all one repository, all with MCO already installed in observer mode. It is evidence about *where tokens go*, not a representative sample.
- **`cacheWarmingDecision` and idle-compaction interactions were not measured.** `compaction.idleTimeoutSeconds = 300` with a 5-minute cache entry means an idle summary can pay a cold full-prefix read (`omp://compaction.md`, *Idle maintenance*). This is a real, unquantified cost of opportunity #2.
- **`context` vs. the cache warmer: ordering undocumented.** `ext.md:643` places `context` in the prompt lifecycle and `ext.md:650` places `cache_warming_decision` before the warmer, but no document states which runs first or whether a `context` rewrite invalidates a warming decision already taken. A masking implementation would need this measured before trusting the cache ratio in §2 row 2.
- **`before_provider_request` payload is not re-measured** after a hook replaces it (`ext.md:489`: *"a hook that replaces the payload is not re-measured"*). That makes it the wrong place for any size-gated transform: the gate would judge the pre-rewrite payload.
- **Docs vs. journals on the price ratio:** TK19 §5 states 150×; the journals' `cost` fields give 50× ($0.15 vs $0.003/M). The journals win here; the 150× figure should not be quoted again.
- **TK17 has no measurement document in the repo.** Its design is sound and its self-reported `reuseNotHeld` rate (99/127 changed) is the strongest correctness evidence in the tree, but its counters were never published as a table. Any turn-elimination proposal must measure them first.

---

## Appendix — numbers used above

| Figure | Value | Source |
|---|---|---|
TK19 aggregate tokens A/B | report: 659 898 / 773 238 = **+17.2 %**. Recount from the 29 surviving journals gives A = 633 047; the 26 851-token difference is exactly T1-A-r0, pruned from the run tree per REPORT §9. Recount therefore reproduces the report once that session is added back. | `tk19-e2e-03/REPORT.md` §5, §9 + journals |
TK20 holdout aggregate | 214 238 / 369 287 = **+72.37 %**, median **+34.35 %**, 0/6 improved | `tk20-holdout/final.json`, recomputed |
TK20 e2e-04 (superseded by holdout) | 276 774 / 133 321 = **−51.83 %**, 4/4 | `MCO-Archive/tk20-e2e-04/results.json` |
Fixed prefix share | 64.4 % (A) / 67.8 % (B) of prompt tokens; mean prefix 8 801 / 8 960 tok | TK19 journals |
Carry after first use | 418 641 byte-calls ≈ 83 728 tok = 13.2 % of arm A | TK19 journals |
Tool-result share of carry | 99.3 % (2 220 993 of 2 236 985) | TK19 journals |
Mean calls after a result | 2.30 (hist 1:33, 2:29, 3:25, 4:7, 5:4, 6:3) | TK19 journals |
Break-even calls for a 45 734 B result | 1.49 | computed at 5 B/tok, 13 660 tok/call |
Production cache regime | 622/640 non-first calls ≥90 % cached; cacheRead 78.2 M of 79.8 M prompt tokens = **98.8 %** | `--C--study-repo-c--`, 5 sessions |
Production carry | 163 012 690 byte-calls ≈ 32.6 M tok; superseded reads 3 959 875 = **2.4 %** | same |
Production compactions | 0 in 5 sessions; max ctx 251 453 tok | same |
Transformer ceiling | 38/784 detected, 5 664 B = **0.48 %** of tool bytes | `mco-audit/ceiling2.mjs` |
Patchability | 6.69 % of result bytes; 48.18 % shape-eligible | `mco-audit/byteshare.mjs` |
Live transformer activity | 364/189/34/159/37 observed, **0 compressed**, 1 patch rejected | `mco.session-metrics/1` in all 5 production sessions |
TK16 proven repeats | 28 identical reads + 46 identical searches in 176 sessions (36 214 B) | `docs/development/tk16-tool-call-optimizer-phase1.md:130-137` |
Host pruning guard | suffix ≤ ~8k tokens, lookback−6 positions, protect newest 40 000 tool tokens, ≥20 000 tok savings, floor 50 tok | `omp://compaction.md`, *Pre-compaction pruning* / *Useless-result elision* |
Cache-safe masking eligibility | TK19 11/101 results; production **0/784** | computed under the host guard |
R43 live decomposition | mechanism −1 580 tok; extra request +5 186; net **+3 847 (+31.0 %)** | `tk14-r43-selective-compression-report.md:140-151` |
R43 comparability caveat | arms non-comparable (531 B restore schema per request on B only; 3 vs 8 tool calls); "beweist **nicht**, dass MCO insgesamt Tokens spart" | same, §4.1 + §9 |
R45 aggregation, bytes | 5 986 → 233 B (96.1 %); 4 691 B net after schema; 4 820 B (17.6 %) across requests; **2 requests / 0 restores** vs selective 3 / 1 | `tk14-r45-task-aware-compression.md:159-201` |
R45 aggregation, tokens | **"Token sind nicht gemessen."** Mock reported fixed usage | same, §4.4 |
R45 default state | `v1.aggregate.enabled = false` (`mco-config:59` with rationale at `:47-49`); `tk14-task-aggregate.js` is **not imported** by `mco-extension.js` | `packages/mco-config/src/index.js:47-59`; `packages/mco-adapter-omp/src/mco-extension.js` imports |
TK16 corpus provenance | 176 sessions / 116 845 lines / 8 806 reads / 19 with compaction — **not** the 784-result corpus | `tk16-tool-call-optimizer-phase1.md:115-138` |
