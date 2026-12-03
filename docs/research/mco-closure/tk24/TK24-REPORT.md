# MCO — TK24: Cache-Aware Context Lifecycle Feasibility

Read-only. No implementation, no provider call, no subagent, no test suite. No journal text was loaded
into the model: every figure below comes from a streaming script over journal bytes
(`extract3.mjs` → `corpus7.json`, fields only).

**Evidence:** `~/.omp/agent/sessions/**` at 2026-12-03 (440 transcripts / 272 main + 168 sub /
49 235 model calls / 7 749 172 950 provider tokens / 80 compaction events), TK21–TK23 extraction and
analysis scripts (re-run, then corrected — see §9), `MCO_ARCH_REASSESSMENT.md`, live `omp config list`
on OMP 19.4.1, `ext.md:640-653`, `omp://compaction.md`.

**Decision: NO-GO.** The measured net is **2.4 % of total provider tokens** and **4.96 % of the bill**
under the most favourable defensible policy, and **4.58 %** once the measured re-fetch rate is charged.
Both gates miss. The one configuration that clears 5 % (a rolling mask of everything older than 10 calls)
is **−232 % of the bill** — it pays for itself only if the provider's cache-read price is ≥ 50 % of its
input price, which no measured route on this host is.

---

## 0. The arithmetic that decides this ticket

Two denominators govern, and they diverge by 7×:

| Denominator | Value | What it means |
|---|---:|---|
| Total provider tokens (all routes) | **7 713 M prompt + 36.6 M output = 7.75 B** | the gate's unit |
| Paid prompt tokens (2 priced routes) | **1 099 M** | the only tokens with a price |
| Paid bill | **$14.56** (5 891 priced calls) | the only money |
| Free/subscription routes | 6 578 M prompt = **85.3 % of all tokens, $0.00** | `manifest/auto` (42 609 calls) + `solheim` |

The gate says "≥ 5 % of total provider tokens". 85.3 % of those tokens are billed at zero on a
subscription route. Any policy's token saving on that route is real volume and zero money; any policy's
money saving can only come from the 14.3 % that carries a price. **A policy has to win on both
denominators simultaneously, and the free route dominates one of them.**

Cache regime, measured per non-first same-epoch call (`cacheRead / previous prompt`):

| Route | n | p10 | p50 | full reuse | uncached share of its prompt |
|---|---:|---:|---:|---:|---:|
| `ollama-cloud/deepseek-v4.1-flash` | 4 279 | 0.991 | 0.999 | 86.4 % | 0.63 % |
| `minimax/MiniMax-M3.1-Flash` | 1 564 | 0.998 | 1.000 | 94.4 % | 1.03 % |
| `manifest/auto` | 42 131 | 0.998 | 1.000 | 91.4 % | 4.76 % |
| `solheim/qwen3.8-27b` | 679 | 0.000 | 0.000 | 0.0 % | 98.1 % (no caching) |

Observed unit prices, derived from each call's own `usage.cost` (not assumed):

| Route | input $/Mtok | cacheRead $/Mtok | ratio | output $/Mtok |
|---|---:|---:|---:|---:|
| deepseek-v4.1-flash | 0.150 | 0.0030 | **50×** | 0.600 |
| MiniMax-M3.1-Flash | 0.150 | 0.0150 | **10×** | 0.600 |

`cacheWrite` is **0 tokens on all 49 235 calls**. There is no cache-write surcharge to pay, which makes
invalidation a pure re-bill of the invalidated suffix at input price.

---

## 1. Historical context composition

Token-weighted over every provider-visible call (each call's own `nonMessageTokens` subtracted, then the
remainder apportioned to the live messages by character share — no global bytes/token constant):

| Component | Tokens | Share of prompt |
|---|---:|---:|
| **Tool observations** | **4 846 M** | **62.8 %** |
| Assistant reasoning (`thinking`) | 2 155 M | 27.9 % |
| System + tool schemas (`nonMessageTokens`) | 463 M | 6.0 % |
| Assistant text | 167 M | 2.2 % |
| User messages | 78 M | 1.0 % |

Tool observations by class:

| Class | Tokens | Share of prompt |
|---|---:|---:|
| `read` results | 2 506 M | 32.5 % |
| `bash` other (arbitrary command output) | 1 430 M | 18.5 % |
| `edit` confirmations | 301 M | 3.9 % |
| `grep` | 177 M | 2.3 % |
| `bash` cat/head/tail | 125 M | 1.6 % |
| `todo` | 84 M | 1.1 % |
| everything else (probe/git/test/eval/wait/glob/write) | ~130 M | 1.7 % |

62 690 tool results over 49 235 calls = **1.27 results per call**; mean 77 k tool tokens in context at
calls above 100 k prompt tokens, spread over ~207 live results.

**Redundancy, exposure-weighted (what a perfect masker could delete from live context):**

| Category | Tokens | % of prompt |
|---|---:|---:|
| Exact duplicate observations (identical result hash already in context) | 21.5 M | **0.28 %** |
| Demonstrably superseded (same argument key, newer copy present) | 159.7 M | **2.07 %** |
| Union | 181 M | **2.35 %** |

That is the entire headroom of the "remove demonstrably redundant context" family on this corpus. It is
30× smaller than the 62.8 % tool share. The bulk of tool context is **not** redundant — it is one-shot
file content, command output and test logs that the agent read once and never re-read, and which no
non-lossy policy may remove.

**Paid routes are even more hostile to masking** than the corpus average: tool observations are 34.7 %
(deepseek) and 41.7 % (MiniMax) of prompt tokens there, and **assistant reasoning is 58.5 % / 52.9 %**.
On the two routes that carry the whole bill, more than half of the prompt is the model's own `thinking`,
which no observation masker may touch.

---

## 2. Native OMP compaction — measured

80 events in 34 transcripts (`snapcompact` 12, `handoff` 67, `soft` 1), all with
`fromExtension: false` — i.e. **every compaction observed was host-initiated, none by an extension.**

### Trigger conditions

| Property | Measured |
|---|---|
| `tokensBefore` p10 / p50 / p90 | 108 850 / **109 663** / 121 463 |
| Histogram | 66 of 80 land in 100–120 k; 2 at 60–80 k; 2 at 80–100 k; 1 at 280 k; 1 at 854 k |
| `tokensAfter` p50 / p90 | 43 630 / 49 902 |
| Retention ratio p50 | **0.392** |
| Live configuration | `compaction.thresholdPercent = -1`, `thresholdTokens = -1`, `reserveTokens` unset, `keepRecentTokens = 20000`, `midTurnEnabled = true`, `asyncEnabled = true`, `idleEnabled = false` |

The 100–120 k mode is the reserve-based threshold on a 128 k window: `-1` means "derive from
`contextWindow − reserve`", and the derived threshold is landing at ~109 k. So compaction fires at
**≈85 % of a 128 k window**, not at any MCO-configured point. Two outliers (280 k, 854 k) are the
1 M-window routes, which is why they compact late.

**Compaction-related model calls.** `model_usage` records purpose `compaction:handoff` (81) and
`compaction:soft` (2): 6.50 M input / 0.43 M output / 0.80 M cacheRead, **all on `manifest` at $0.00**.
Median duration 53 s. Zero compaction calls appear on either priced route, so on this corpus compaction
overhead costs **no money** — it costs a request and 53 s of wall clock. That is a material finding: the
"compaction overhead" term in the economic model is zero on the paid routes, because the free route is
doing the compacting.

### Cache behaviour around compaction

First post-compaction call:

| Metric | Measured |
|---|---|
| prompt p50 | 46 715 tokens |
| cacheRead p50 | 128 tokens |
| cold boundary (`cacheRead < 5 %` of prompt) | **52 of 80** |
| retained tool tokens p50 | 27 518 (52.8 % of that prompt) |
| retained tool results p50 | 34 |
| superseded + duplicate at the boundary | **1.15 %** of the post-compaction prompt |

So a compaction genuinely starts a fresh cache prefix, and the retained context is 27.5 k tool tokens of
which only 1.15 % is provably redundant. That kills the "synchronise with compaction" idea on its own
terms: the boundary is the one moment masking is free of invalidation cost, and there is almost nothing
to mask there.

### Remaining redundant observations after compaction

1.15 % of post-compaction context, i.e. **~0.4 M tokens across all 80 boundaries** — and only 1 of the
80 boundaries falls on a priced route (the 854 k snapcompact in the MiniMax session), where the retained
tail is 3 tool results / 3 474 chars. The opportunity is 0.00 % of the bill.

---

## 3. Three policies, quantified

All three simulated on the 440-transcript corpus at **event granularity**: live context is rebuilt per
epoch from `firstKeptEntryId`, each call's own `nonMessageTokens` is subtracted, and remaining
characters are apportioned per call. Masking floor 500 tokens (below that the placeholder is not smaller
than the result); placeholder 20 tokens.

- **P1 rolling observation masking** — mask any tool result older than *N* calls.
- **P2 superseded / duplicate removal** — mask only results whose argument key (path or command) has a
  newer copy in live context, or whose result hash already appears.
- **P3 compaction-synchronised** — mask at the first request after a compaction, where the cache is
  already cold by measurement (52/80 boundaries).

### P1 and P2 as implemented (per-call decisions, no batching)

| Policy | Events | Tokens cut | % of all prompt | Invalidated | inv/cut | Net USD | % of $14.56 |
|---|---:|---:|---:|---:|---:|---:|---:|
| P1 age ≥ 10 calls | 1 559 | 3 676 M | 47.7 % | 2 220 M | 0.60 | **−$33.81** | **−232 %** |
| P1 age ≥ 10 + host 8 k suffix guard | 1 | 2.0 M | 0.03 % | 0.1 M | 0.05 | −$0.001 | −0.01 % |
| P2 superseded | 70 | 99.6 M | 1.29 % | 57.3 M | 0.58 | −$0.36 | −2.47 % |
| P2 superseded + host 8 k guard | 24 | 15.0 M | 0.19 % | 0.6 M | 0.04 | −$0.003 | −0.02 % |

P1's 47.7 % token cut is the largest number in this report and it is a catastrophe: 1 559 mask actions
each invalidate a suffix averaging 89 k tokens, re-billed at input price against a saving that is only
realised at 1/50 (deepseek) and 1/10 (MiniMax) of that price. Every event is net-negative
(**0 of 1 559 profitable**). The host's own ≤8 k suffix guard — already shipped and on by default via
`compaction.supersedeReads` / `dropUseless` — reduces P1 to 1 event, which is the host telling you the
same thing the economics do.

P2 is the only policy whose *mechanism* is defensible (it removes information that is strictly less
current than what the model already has), and it is still **−$0.36**: 70 events, inv/cut 0.58, every
event net-negative at observed prices.

### P3: the one shape that can be profitable, and its size

Batching to **one mask action per epoch at a 100 k trigger, protecting the newest 8 k tokens** — a
single prefix break, then a frozen mask for the rest of the epoch:

| Metric | Value |
|---|---:|
| Events (paid routes) | 31 |
| Masked results | 711 |
| Token volume gained / lost | +185 M / −3 M = **net +183 M** |
| As % of paid prompt | **+16.6 %** |
| As % of all provider tokens | **+2.4 %** |
| Money gained (cut × remaining calls × cacheRead price) | +$1.122 |
| Money lost (suffix × (input − cacheRead)) | −$0.400 |
| **Net** | **+$0.722 = +4.96 % of the bill** |
| Net after measured re-fetch (see §5) | +$0.663 = **+4.58 %** |
| Mean remaining calls per event | 80 (p10 25, p90 237) |

Per-route:

| Route | Events | Masked | Tokens net (% of its prompt) | USD net | % of its bill |
|---|---:|---:|---:|---:|---:|
| deepseek-v4.1-flash | 21 | 464 | +138 M (**+17.8 %**) | +$0.140 | **1.83 %** |
| MiniMax-M3.1-Flash | 10 | 247 | +47 M (**+13.9 %**) | +$0.582 | **8.38 %** |

**Token volume and money have opposite signs relative to the gate.** The token gate needs 5 % of 7 713 M
= 386 M; P3 delivers 183 M on the paid routes and would deliver 1 621 M if the 282 free-route events
were included (21.0 %) — but those events are worth $0.00 and cannot be counted toward a monetary gate,
while the token gate cannot be satisfied by paid-route savings alone. Conversely the money concentrates
on MiniMax (+8.4 % of its bill) and is nearly absent on deepseek (+1.8 %) — because MiniMax prices cache
reads at 1/10 input and deepseek at 1/50.

Trigger and window sensitivity (paid routes, observed prices):

| Trigger / protected window | Events | % all tokens | % paid prompt | Net USD | % bill |
|---|---:|---:|---:|---:|---:|
| 100 k / 8 k | 31 | 21.0 % | 16.6 % | +$0.72 | **5.0 %** |
| 100 k / 20 k | 31 | 17.2 % | 12.8 % | +$0.46 | 3.2 % |
| 100 k / 40 k | 21 | 10.8 % | 7.0 % | +$0.20 | 1.4 % |
| 60 k / 8 k | 34 | 16.8 % | 12.9 % | +$0.59 | 4.0 % |
| 150 k / 8 k | 25 | 21.0 % | 11.7 % | +$0.40 | 2.8 % |

The 5.0 % peak is fragile in both directions: it needs the aggressive 8 k protection window, the 100 k
trigger, **zero** behavioural change, and it is exceeded only by configurations whose own re-fetch rate
is worst.

---

## 4. Cache-price sensitivity and break-even

Baseline recomputed at each cache-read price (all paid-route prompt tokens at that price + output as
observed), so the percentage is honest at every point:

| cacheRead as % of input | Baseline | Gain | Loss | Net | % of bill |
|---|---:|---:|---:|---:|---:|
| **2 % (= deepseek observed)** | $8.36 | +$0.556 | −$0.411 | +$0.145 | **+1.7 %** |
| **10 % (= MiniMax observed)** | $21.54 | +$2.780 | −$0.378 | +$2.402 | **+11.2 %** |
| 50 % | $87.49 | +$13.899 | −$0.210 | +$13.690 | +15.6 % |
| 100 % | $169.92 | +$27.799 | −$0.000 | +$27.799 | +16.4 % |

The policy's sign flips between 2 % and 10 %. **The corpus's two priced routes straddle the flip.**
deepseek at 50× discount is worth 1.8 % of its bill; MiniMax at 10× is worth 8.4 %. Any future route
with a cache discount worse than ~10× makes this mechanism attractive; any route at 50× does not.

**Break-even in remaining calls** — how many further calls a mask must survive to repay its own
invalidation: `(suffix × (input − cacheRead)) / (cut × cacheRead)`.

| Scope | p10 | p50 | p90 | Events whose actual remaining calls ≥ break-even |
|---|---:|---:|---:|---:|
| P3, all paid events | 15.2 | **78.0** | 357 | 18 of 31 |
| deepseek only | — | 143.9 | — | 9 of 21 (median remaining 183) |
| MiniMax only | — | 17.1 | — | 9 of 10 (median remaining 80) |
| P1 per-call (all events) | — | 2 150 | 15 666 | 0 of 1 559 |

The P3 medians sit right on the observed remaining-call medians — the mechanism is marginal *by
construction*, not by tuning. P1's 2 150-call break-even against a 49 235-call corpus cannot be reached.

---

## 5. Re-fetch risk (the term that decides the sign in practice)

Measured on the paid events: **711 masked results, 4 re-called by exact argument key (0.6 %), 22 touching
the same file path (3.1 %)**; 14 of 31 events contain at least one path re-touch.

At a mean marginal call cost of $1.77 m (deepseek) / $4.39 m (MiniMax):

- Exact-key re-touch: −$0.005
- Same-path re-touch, worst case one extra call each: −$0.059
- **P3 net after re-fetch: +$0.663 = 4.58 % of the bill**

This is the smallest term in the model and it is still 0.4 percentage points — enough to move the
headline from an already-marginal 4.96 % to a clear miss. And 3.1 % is a *lower* bound: it counts only
same-path re-reads, not an agent that cannot see a result it needs and reconstructs it another way.

The literature agrees with the sign and the magnitude. Yang et al. (arXiv 2611.22238) measure masking
saving 19–36 % **without** a cache discount and **increasing cost 38–116 %** at a 1/10 cache price — the
same inversion measured here, on 20 000+ runs. Lindenbauer et al. (2508.21433) get their ~50 % saving
from *halving* a raw trajectory on SWE-bench Verified, where sessions are short and the prefix is billed
at input price; that is the TK19/TK20 benchmark regime this programme already proved does not transfer.
Xiao et al. (2509.23586) report 39.9–59.7 % input-token and 21.1–35.9 % cost reduction with AgentDiet —
also on short, uncached SWE trajectories. **No published result shows a saving under a 50× cache
discount on long sessions**, which is the regime this corpus lives in.

---

## 6. Host integration feasibility

| Requirement | Verdict | Evidence |
|---|---|---|
| Per-request rewrite without touching history | **Supported.** `context` returns `{ messages }`; "replacements chain without rewriting persisted history" | `ext.md:643` |
| Tool-call/result pairing preserved | **Supported if you blank in place, unsafe if you drop.** Host itself only blanks (`[Output truncated - N tokens]`, `[Uneventful result elided]`) and never removes a pair; no document states what an unpaired `toolCall` does at the provider boundary | `omp://compaction.md`; `ext.md:491` |
| Persisted history untouched | **Yes** for `context`. `tool_result` persistence of the mutated content is documented in `docs/research/06-agent-hook-contracts.md` §1.3 — do not use it for masking | `ext.md:643`, `06-agent-hook-contracts.md` |
| Hook ordering documented | **No.** `context` sits in the prompt lifecycle (`ext.md:643`); `cache_warming_decision` fires "before each prompt-cache warming decision" (`ext.md:650`); **no document states which runs first** or whether a `context` rewrite invalidates a warming decision already taken. The TK24 model assumes the rewrite happens once, before the request; that ordering is unverified | `ext.md:643,650` |
| Cache-prefix invalidation risk | **Severe and fully quantified** — this is the whole result. One mask action = one suffix re-bill; 1 559 actions = −232 % of the bill | §3, §4 |
| Native equivalent already shipped | **Yes, with a better guard than MCO could write.** `compaction.supersedeReads = true`, `compaction.dropUseless = true`, `midTurnEnabled = true`; ≤ ~8 k suffix, lookback−6 positions, 40 k protected, 20 k minimum savings, 50-token floor | `omp config list`, `omp://compaction.md` *Pre-compaction pruning* / *Useless-result elision* |

**Host feasibility is not the blocker — the cache is.** A `context` handler implementing P3 is ~40 lines,
needs no store, no restore tool and no schema change. It would also duplicate, worse, what
`pruneSupersededToolResults` already does every turn with a cache-aware guard derived from the model
catalog's actual prompt-cache lookback.

**Host guard dominance (measured):** applying the host's ≤8 k suffix rule to P1 collapses 1 559 events to
**1**; to P2 it collapses 70 events to 24 (0.19 % of tokens, −$0.003). The host's guard is not a tuning
detail, it is the mechanism — and it is already on.

---

## 7. Decision gate

| Gate | Requirement | Measured | Verdict |
|---|---|---:|---|
| Token opportunity | ≥ 5 % of total provider tokens | **2.4 %** (P3, all routes: 183 M of 7 713 M). 21.0 % only if the $0.00 subscription route is counted, which cannot satisfy a monetary gate | **FAIL** |
| Monetary regression | none under current provider config | **+4.96 %** gross, **+4.58 %** after re-fetch — positive, but the whole margin is one route (MiniMax, +8.38 %); deepseek is +1.83 %, and the sign inverts at a 2 % cache-read price (deepseek measured) | **FAIL on robustness** |
| Additional mandatory model calls | none | P3 adds none by construction; but it needs ≥78 remaining calls median (p90 357) to repay, and 3.1 % of masks trigger a re-read | **PASS conditionally** |
| Host integration | supported mechanism | `context` / `{messages}`, blank-in-place, no history write | **PASS** |
| Correctness / information loss | acceptable | 2.07 % of prompt is provably superseded; the rest of any mask is a lossy bet whose cost is a full re-read turn | **FAIL for P1; PASS only for P2/P3's small slice** |
| No regression at observed prices | must not lose money | P1 **−232 %**, P2 **−2.47 %** | **FAIL** |

**NO-GO.** Three independent reasons, each sufficient:

1. **Token gate fails on the billable denominator.** 2.4 % of total tokens, 16.6 % of paid prompt — and
   the paid prompt is only 14.3 % of the total. No masking policy can reach 5 % of 7.75 B without
   touching the 85.3 % that costs $0.00, and touching it earns nothing.
2. **The only policy that clears the money gate is cache-price-dependent and route-dependent.** +4.96 %
   at observed prices rests entirely on MiniMax's 10× cache ratio; deepseek's 50× yields 1.8 %. Move the
   same workload to a 50× route and the mechanism is worth under 2 %. The 5.0 % figure is a peak of a
   narrow ridge, not a plateau.
3. **The mechanism that produces a large token cut is catastrophically net-negative.** P1's 47.7 % token
   reduction costs 232 % of the bill. This is not a tuning failure: it is the arithmetic of a 50× cache
   discount against a once-per-action prefix break. It is also exactly what arXiv 2611.22238 reports
   (+38–116 % at a 1/10 discount), independently.

---

## 8. Limitations and what was not measured

- **One operator, one workstation, two priced routes.** 30 deepseek sessions / 17 MiniMax sessions carry
  the entire $14.56. `manifest/auto` (42 609 calls) is a subscription route with $0.00 cost fields, so its
  85.3 % of tokens is volume without price; a subscription route with a hidden quota cost would change
  nothing in the token gate and everything in the money gate, and is unmeasurable here.
- **The 5.0 % P3 figure is a counterfactual, not an experiment.** It assumes (a) masking costs exactly the
  invalidated suffix at input price, once, (b) the agent's subsequent behaviour is unchanged, (c) no
  re-fetch beyond the 3.1 % measured, (d) `context` runs before `cache_warming_decision`. (a)–(d) are
  documented assumptions with the citations above; (d) is **unverified** and is the single largest
  structural risk to the number.
- **Token apportionment is by character share within each call.** The per-call total is observed
  (`promptTokens − nonMessageTokens`); only the split between messages is estimated. Large-call
  calibration gives 2.8–3.7 bytes/token, so per-result token figures inherit ±5–10 %. No aggregate in
  this report depends on that split except the tool-class breakdown (§1) and the per-event cut sizes.
- **Compaction cost is measured as zero on paid routes** because all 83 compaction calls ran on
  `manifest` at $0.00. A deployment that compacts with a priced model would add a real cost term that
  this corpus cannot quantify — and would make compaction-synchronised masking *more* attractive, not
  less.
- **Idle-compaction interaction unmeasured for this policy.** `idleEnabled = false` on this host; 43 of
  5 845 paid call gaps exceed 300 s (max 10 684 s), and only 8 of those land on a genuinely lapsed cache.
  The "free window" opportunity is ~8 events / 43 calls — too small to model further.
- **`before_provider_request` is the wrong hook for this** (`ext.md:489`: a replaced payload is not
  re-measured), so any size-gated transform must live in `context` and gate on its own estimate.

---

## 9. Correction to the inherited corpus

The TK23 extraction (`corpus4.json`) and the analyses built on it lose **all tool-output size** for the
`manifest/auto` route: its 42 609 calls carry `promptTokens`/`cacheRead` but the derived per-message
attribution collapses, and two of the TK21–TK23 headline framings ("98.7 % cached", "carry is 13.2 % of
prompt") are route-specific in ways the prior reports state as global. TK24 re-extracted from journals
(`extract3.mjs`, `firstKeptEntryId` resolved for all 80 compactions) and computed every figure from each
call's own `usage` and `contextSnapshot`. Where TK21/TK22/TK23 and this report disagree, this report's
numbers are the ones that reproduce from `corpus7.json`. No prior conclusion changes direction; the paid
corpus is smaller and more concentrated than the earlier reports imply (2 routes, 47 sessions, $14.56).

---

## 10. Recommendation

**NO-GO on cache-aware context lifecycle as a cloud optimisation. Archive the compression programme.**

The programme has now produced four NO-GOs on four distinct mechanisms (TK21 tool pruning, TK22
micro-skills, TK23 turn elimination, TK24 context lifecycle), and TK24's arithmetic explains why they all
failed identically: **the dominant term is already cached at 1/10–1/50 price, and every mechanism that
touches it pays a full-price prefix break to do so.** The mechanism is not weak; the pricing is hostile.

Specifically:

1. **Do not implement P1 or P2.** P1 is −232 % of the bill; P2 is −2.47 % and removes 2.07 % of prompt
   tokens. Both are already implemented upstream, better, by `compaction.supersedeReads` (default on) and
   `dropUseless` (default on).
2. **Do not implement P3.** It is +4.58 % net, fails both gates on their stated denominators, is
   concentrated in one route, and depends on an unverified hook-ordering assumption. A 40-line handler
   that clears one gate on one route is not worth a production surface that can silently cost 232 % of a
   bill when its guard is mis-set.
3. **Archive the compression architecture.** Remove `v1.offload.*`, the three transformers
   (testLog/buildLog/gitStatus: 0.48 % ceiling, 0 live hits) and the preview machinery from the shipped
   entry. Do not fund another masking, dedup or summarisation variant.
4. **Retain exactly one artefact: the measurement extension.** `mco.session-metrics/1` already reports
   `calls / input / cacheRead / output` per session and is the only component that paid rent in TK19–TK24.
   Keep it, drop the rest.
5. **Redirect, if anything, toward the two directions the evidence actually supports** — and treat both as
   *new* programmes, not MCO continuations:

   | Direction | Why the evidence supports it | First measurement |
   |---|---|---|
   | **Cache-price arbitrage / route selection** | The same masking policy is +1.7 % at 2 % cacheRead and +11.2 % at 10 %. The corpus has both routes live. Choosing the route whose cache economics fit the workload is worth more than any context policy, needs no hook, and no code | Re-price the 1 099 M paid prompt tokens per route at each route's observed rates; pick per work-shape |
   | **Local inference** | `solheim` (no cache, 98.1 % uncached) and `ollama` already serve 727 + 1 calls at $0.00. On a route with no cache discount, P2's 2.07 % becomes *worth* 2.07 % of input price instead of 1/50 of it, and P3's 16.6 % becomes a 16.6 % cut | One short local-model A/B on a 2–7-call task; measure whether the turn count holds |

   Neither is a cloud-token optimisation, and neither should be reported as one.

**The gate arithmetic, in one line:** 5 % of 7 713 M is 386 M tokens; the best defensible policy removes
183 M from the paid routes (2.4 % of the total) and earns $0.66 on a $14.56 bill (4.58 %) — short on both,
by a margin smaller than the error bar on any single assumption in §8.
