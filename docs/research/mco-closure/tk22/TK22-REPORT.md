# MCO — TK22: Repository Micro-Skills Feasibility

Read-only study. No provider call, no production change, no new benchmark, no subagents.
Evidence reused, not rebuilt: 208 journals / 36 462 model calls / $12.00 from
`~/.omp/agent/sessions/*` (the TK21 corpus, re-extracted at model-call granularity), 14 repositories,
TokenEconomizer `master` at `/work/tmp/te`, OMP 19.4.1 `ext.md` + the repository's own extension
(`packages/mco-adapter-omp/src/tk12-omp-extension.js`) for host capability.

**Decision: NO-GO.** Rediscovery is real but small: 4.6 % of tool calls, **3.1 % of spend** at best,
**0.24–0.57 %** in a chronological holdout. The 5 % gate needs 1 823 avoided calls; the holdout
produces 95. Learning overhead (a paid proposer) is 1.4 % of spend on its own, so every variant of
the mechanism is net-negative. All savings below are counterfactual: no experiment ran.

---

## 1. What TokenEconomizer's Micro-Skills actually are

Five working modules, 2 840 lines with the package init, Python, no host extension needed beyond a
session-start hook.

| Stage | File | What it does |
|---|---|---|
| Observe | `microskills/observe.py` | Splits every shell command into segments, classifies **intent** (run tests / run interpreter / build / package tool / fetch / VCS probe) and **form** (the spelling), reads the outcome off the output into an error class (`module_missing`, `command_missing`, `script_missing`, `usage_error`, `permission_denied`, network). `observe_task()` per transcript. |
| Propose (free) | `microskills/envfacts.py` | Six **LLM-free** families (TE's README says five; the docstring and `EnvFact.claim()` carry six): `form_repair` (form A fails, form B works), `boundary` (every fetch to a host refused), `empty_probe` (VCS probes always empty), `arg_repair` (test label loads only when rewritten), `env_value` (a variable must be set), `absent_tool` (a tool is absent and no form works). `opt_tokens = 0`. |
| Propose (paid) | `microskills/distiller.py` | A model reads recent transcripts every `k` sessions (`microskills_propose_every`, default 3) and authors facts with host-checked detectors. This is the only component that costs model calls, and it accrues on `Distiller.opt_tokens` so the caller can bill it. |
| Keep / retire | `microskills/lifecycle.py` | `CANDIDATE → ACTIVE` after `K_PROMOTE = 3` confirmations; for code facts the confirmations must come from **sessions editing different files** (`drift=True`); environment facts use `drift=False` because they do not change with the files a session touches. Score `Σ 0.8^(Δtask) − 5.0 · Σ 0.8^(Δtask)` over contradictions; `retire ACTIVE` when score < 0; `HARD_KILL` a high-stakes fact on one clean contradiction. |
| Inject | `microskills/stage.py` | `PrefixStage.render(task)` **before** a session, `after_task()` folds the finished session back in. `EnvFactsDistiller.render()` emits a header plus `- <claim>` lines. |

**Activation is a firing gate, not just a lifecycle state.** `EnvFact.injectable()` requires
`state == "ACTIVE"` **and** `fire_den >= FIRE_MIN_N = 4` **and** `fire_num/fire_den >= FIRE_GATE = 0.40`
— the waste the fact prevents must still occur (or keep being prevented) in ≥ 40 % of the tasks that
exercise it. A fact that stops paying for itself leaves the block without being retired.

**Injection is capped, deduplicated and linted.** `MAX_FACTS = 4`, `MAX_TOKENS = 150` (the whole
block, header included). FormRepair facts whose working forms share a root collapse into one line
(`_merged_lines`). `lint_ok()` refuses any fact matching
`skip|no need|don't|do not|stop|done|completed|finish|verify|verification|instead of (running|testing)`
— i.e. a fact may not read as permission to skip verification. That lint exists because the failure
mode of an injected fact is an agent that stops checking.

**Invalidation has two levers.** Automatic: contradiction-weighted retirement, plus the 40 % firing
gate. Manual: `stage.forget_facts()` moves a fact to `forgotten` with its claim and record, so it is
neither rendered nor re-learned under that id; `unforget` restores it. `drop_forgotten()` prevents a
fold from re-adding a hand-retired id.

**Two properties matter for this study.** (a) The free layer is genuinely free — no model call, so
its only cost is the injected tokens. (b) The paid layer is not: the proposer is a full model call
per `k` sessions, and TE says so itself ("`microskills` is off by default, because its proposer adds
model calls").

---

## 2. Quantified rediscovery in the OMP corpus

Corpus: 208 sessions, 36 462 model calls, $12.00. Decomposition from each call's own `usage.cost`:

| Component | $ | share | tokens | rate |
|---|---:|---:|---:|---:|
| input (uncached) | 1.97 | 16.4 % | 434 M | $0.006/M |
| cache read | 5.52 | 46.0 % | 6 526 M | $0.0009/M |
| output | 4.51 | 37.6 % | 39.2 M | $0.17/M |

**Cache reads are 94.7 % of prompt tokens.** Marginal price of one model call: **$0.329 m**
(position-dependent: $0.113 m for calls 0–2, $0.345 m from call 20 on). The 5 % gate is therefore
**$0.60 = 1 823 avoided calls = 8.8 per session**. That number is the whole question.

Rediscovery is measured on **keyed** work only — tools whose arguments name the rediscovered thing
(`read` path, `bash` command, `grep` pattern). `edit`/`write`/`todo`/`eval` repeats are work, not
rediscovery, and counting them inflates the ceiling 6× (that error produced a 28 % false positive in
a first pass).

| Lane | Calls | $ | % of spend |
|---|---:|---:|---:|
| Cross-session repeat of an identical keyed call | 1 670 (4.6 % of calls) | 0.37 | **3.12 %** |
| … of which stable (not test/VCS/ls churn) | 1 251 | 0.34 | 2.81 % |
| … of which file-content reads | 918 | 0.30 | 2.53 % |
| Add the payload those repeats re-inject | — | 0.32 | +2.67 % → 5.48 % combined |
| Environment-class bash failures, recovered within 4 calls | 106 failures / 48 recovered | 0.018 | 0.15 % |
| Identical bash re-run with no intervening edit | 136 | 0.034 | 0.29 % |
| Same-file re-read within one session | 211 | 0.062 | 0.52 % |
| Leading discovery probes before the first productive call | 156 | 0.025 | 0.21 % |
| First 3 calls of every session | — | 0.066 | 0.55 % |

By chronology, the learnable part is smaller than the aggregate: of the 1 251 stable repeats,
**64 (=$0.047, 0.39 %) are first-seen in the earlier 60 % and repeated in the later 40 %**; 354 are
repeat-then-repeat (memory learned and used inside the test window), 831 are inside the training
window.

**TE's fact families have almost no evidence here.** `empty_probe`: 399 VCS probes, **0 empty** (all
14 repositories have a remote and history). `boundary`: no refused fetch recurs. `form_repair`:
5 candidates at ≥ 2 sessions, 10 calls, $0.003 (0.02 %). `arg_repair`/`env_value`/`absent_tool`: no
recurring case in 36 462 calls. The families were designed for bare SWE-Bench containers (`pytest`
missing, no git remote), the opposite of a workstation with a full toolchain.

Test-command rediscovery, the canonical TE fact, is also absent: 128 sessions run tests and only
**5** have a first test invocation that fails (3.9 %). Test commands are not guessed wrong here;
they are re-typed per file (`node --test packages/.../test/x.test.mjs`): 781 distinct forms in 921
calls in the largest repository and 397 in 458 in the second, so a single "run tests with X" fact
matches almost nothing.

---

## 3. Avoidable vs necessary

The 3.12 % ceiling does not survive inspection; four independent reasons, each measured:

1. **Re-reading a file you are about to edit is required.** Of 211 same-file re-reads, 53 (25 %)
   are of a file that session then edits — content, not memory. The rest are a second look after an
   edit elsewhere, or after a compaction; a fact about the file's role does not replace its bytes.
2. **Churn must be re-inspected.** `git status`, `git log`, test runs, `ls` and package installs
   account for 419 of the 1 670 repeats. Repository state changes between sessions; a fact about it
   is stale by construction.
3. **One search feeds several reads.** 684 probes in the test half are followed by more than one
   read. Removing the probe does not remove the reads; the fact would have to carry all of them.
4. **Orientation is already cheap.** 110 of 208 sessions have **zero** leading probes; the median
   session starts working immediately. Total leading-probe spend is $0.025 — 0.21 %.

Necessary, therefore retained: all churn probes, all reads of files edited later, all verification
after an edit, and the first read of any file the session has not seen.

---

## 4. Candidate Micro-Skills (10 max, derived from earlier sessions only)

Facts were derived from the training half only (per-repository chronological 60/40, ≥ 3 training
sessions), ranked by training call volume alone; the test columns below are evaluation, never
ranking input. "Fires with a
leading probe" counts test sessions where the session actually spent a call discovering something
before doing work — the only case a pre-injected fact can preempt.

| # | Repo | Claim | Train sess/calls | Test fires | of those, leading probe | Est. $ (1 call each) |
|---|---|---|---:|---:|---:|---:|
| T1 | MCO-tk12-windows | tests: `node --test packages/.../tk12-durable-store.test.mjs` | 43 / 562 | 15/30 | 13 | $0.0043 |
| T3 | MCO-tk12-windows | design notes live under `docs/development/` | 41 / 284 | 21/30 | 17 | $0.0056 |
| T1 | MCO | tests: `npm test 2>&1` | 25 / 258 | 18/20 | 14 | $0.0046 |
| T3 | MCO | design notes live under `docs/development/` | 26 / 219 | 19/20 | 15 | $0.0049 |
| T2 | MCO | `npm run guard` is the check command | 24 / 105 | 19/20 | 15 | $0.0049 |
| T1 | E:MCO-tk12-windows | tests: `node --test --test-reporter=tap` | 5 / 58 | 3/7 | 2 | $0.0007 |
| T4 | MCO-tk12-windows | `package.json` is the manifest | 13 / 22 | 5/30 | 4 | $0.0013 |
| T4 | MCO | `package.json` is the manifest | 7 / 10 | 4/20 | 4 | $0.0013 |
| T5 | study-repo-a | `context.md` holds the operating rules | 5 / 6 | 3/6 | 3 | $0.0010 |

**Gross: $0.0286 = 0.24 % of corpus spend.** Three of the nine restate what one `read` of
`package.json` already says — `npm run guard` is a script entry, and two facts are `package.json`
itself — work §3 counts as necessary. The gross figure credits them anyway, so it is an overestimate.

---

## 5. Chronological holdout

Two splits, both chronological, both policy-from-past only; the third row is the capped variant of
the first.

| Split | Facts | Test sessions | Test spend | Repeats removed | Counterfactual saving | % of test spend |
|---|---:|---:|---:|---:|---:|---:|
| Global 60/40 (train to 2026-11-19) | 109 | 84 | $7.78 | 23 calls in 15 sessions | $0.008 | **0.10 %** |
| Per-repo 60/40 (≥ 3 train sessions) | 82 | 73 | $9.93 | 95 calls | $0.057 | **0.57 %** |
| Top-10 only, global split | 10 | 84 | $7.78 | 5 calls in 4 sessions | $0.002 | 0.02 % |

Per-repository detail (per-repo split): MCO-tk12-windows 42 facts / 23 hits / $0.043;
study-repo-a 10 / 9 / $0.013; MCO 18 / 46 / $0.000 (sessions unpriced); E:MCO-tk12-windows 12 / 17 / $0.000.

The gate in these terms: 5 % of the test spend is **1 509 avoided calls**; the holdout produces
**95**. Miss factor ≈ 16.

Every holdout number is counterfactual and generous: it assumes the fact removes the whole call and
that the agent would otherwise have made exactly that call. It does not credit the fact with any
cost of being wrong (§7).

---

## 6. Overlap with what the agent already has

| Existing surface | Size | Effect on the candidates |
|---|---|---|
| Global `RULES.md` (`~/.omp/agent/RULES.md`) | 5 337 B ≈ 1 495 tok | The configured global rules block; a 150-token fact block would be 10 % more of the same. Journals store only a digest, so its per-session presence is not independently confirmed here |
| 51 global skills | descriptions cached in `skill-descriptions.db` | `mco-efficient-execution` and `ponytail` already say "read the manifest once, reuse commands". The T1/T2/T4 facts restate them |
| `AGENTS.md` / `CONTEXT.md` | present in 2 of 14 repositories (study-repo-a, study-repo-e); none in the MCO repos | The obvious home for T1–T5 is a one-line `AGENTS.md`, which OMP reads as instructions — no code, no lifecycle, no proposer |
| Native OMP memory | `agent.db` (`command_usage`, `hint_usage`), `history.db` (FTS + recaps), OpenMemory MCP mounted | `command_usage` already records `name/count/last_used_at` per command — the same signal, already collected, currently unused for injection |
| Session journals | 208, with `tool_execution_start` per call | The training data is already on disk; the missing piece is the write path, not the read path |

The overlap is the decisive cost argument: the facts that survive the holdout (test command, guard
command, docs root, manifest) are exactly the facts that belong in a 5-line `AGENTS.md`. Micro-skills
adds a proposer, a lifecycle and a firing gate to rediscover what a human writes once.

---

## 7. Net savings arithmetic

Per-session costs, all measured against the corpus:

| Item | Cost | % of spend |
|---|---:|---:|
| 150-token block, all 208 sessions, once at input then cache | $0.0032 | 0.03 % |
| …per session | $0.015 m | — |
| Paid proposer, k=3 (15 k in / 800 out per call, 69 calls) | $0.165 | **1.38 %** |
| Memory retrieval as a tool call | $0.329 m per lookup | = one avoided read |
| One mid-session prefix rewrite (122 k-token warm prefix) | $18.3 m | = 56 marginal calls |
| One stale fact (failed call + its correction, early session) | $0.226 m | 0.69 of a marginal call |

Net, on the per-repo holdout (the most favourable measurement):

```
gross counterfactual saving        +0.57 % of spend
injected block (0.03 %)            -0.03 %
paid proposer, k=3 (1.38 %)        -1.38 %
net                                -0.84 %
```

Free-only variant (`microskills=envfacts`, no proposer): no model call, but the free families have
no evidence in this corpus (§2) — net ≈ the injection cost, i.e. zero.

Break-even needs the proposer to be free *and* the facts to fire ~4× more often than measured.
Both are structural, not tuning: the proposer is a model call by construction, and the firing rate
is bounded by how often a repository's first session per fact is followed by another session that
needs the same fact (64 call-repeats across 84 test sessions).

---

## 8. Can OMP inject at session start without rewriting a cached prefix?

**Yes, and it is strictly better than TE's own model.** Evidence:

- `session_start` runs before the first request; the extension's `before_agent_start` hook "applies
  from the first request" (`ext.md:585-589`). Nothing is cached before request 1, so a first-request
  injection costs one input-priced bill of the added tokens and no invalidation.
- `before_agent_start` may return `{ systemPrompt }` (or write `systemPromptOptions.sections`) — this
  is what context-mode does in production (`before_agent_start` → append payload, `deliver()` in
  `.runtime/context-mode-eval/package/package/pi/index.js`). The MCO extension in this repository
  already registers `before_agent_start` (`tk12-omp-extension.js:695`) but only reads the prompt; it
  returns `undefined`, so the hook is available and unused for injection.
- **The prefix stays put, as far as the journal records.** 193 sessions carry a
  `system-prompt-digest`; **185 (95.9 %) record one digest**, 8 record a second, different one. The
  digest is not written per turn, so this bounds mid-session changes rather than proving absence —
  but the 8 that do change show the host records a change when one happens.
- **The one hazard is per-run re-injection.** `before_agent_start` fires once per run, and 40 of 208
  sessions (19 %) have more than one user prompt. A block that differs per run rewrites a 122 k-token
  prefix: $18.3 m each, i.e. 56 marginal calls of saving. Therefore the block must be frozen per
  session (byte-identical), not recomputed per run — the same shape as TK21's `setActiveTools` in
  `session_start` versus mid-session.
- Injection is far cheaper than retrieval: a 150-token block costs $0.0225 m over its whole billed
  lifetime (input once, cache reads after), while one memory-search call costs $0.329 m — 15×. If the
  mechanism ever became viable, pre-injection is the right lever; retrieval-on-demand is a wash
  against simply reading the file.

Feasibility is **not** the blocker, exactly as in TK21. The economics are.

---

## 9. Risks

1. **The saving and the cost live on different scales.** Facts save calls worth $0.329 m; the
   proposer costs $2.39 m per call. No fact density makes a model-written manual pay on this corpus.
2. **A wrong fact is expensive relative to a right one.** Break-even is 0.69 firings per
   contradiction: a fact that fires once and misfires once is net zero, and the 40 % firing gate
   only measures *whether* the waste occurs, not whether the fact prevented it.
3. **The corpus is one operator, one route, 14 repositories.** 4 of them carry **95.7 %** of the
   spend (MCO-tk12-windows 37 %, study-repo-a 35 %, tmp 17 %, study-repo-c 6 %). 25 of 208 sessions carry
   cost fields totalling $12.00; the other 183 are unpriced, so every percentage rests on those 25.
4. **Long sessions dominate and dilute fixed savings.** Median 137 calls; 96 sessions exceed 151
   calls and hold $10.17 of the $12.00. A fixed per-session gain is a rounding error there — 1 avoided
   call per session is 0.57 % of total spend, 10 are 5.7 %.
5. **TE's 18.4–30.9 % does not transfer.** Its SWE-Bench sessions are short, one task per session,
   starting from nothing, with the prefix billed at input price; the paper's own arms bundle three
   mechanisms. This corpus caches 94.7 % of the prompt and its sessions average 175 calls (median
   137). The same trap is documented in TK21 §4.
6. **The corpus contains a non-OMP toolset** (`vibe_*`, `hub`) from a second extension; excluded from
   the candidate tables but present in the call counts.
7. **The lint exists for a reason.** A fact that reads as permission to skip verification is the
   failure mode TE guards against with a regex; any OMP implementation inherits that requirement, and
   the cheapest way to satisfy it is a human-written `AGENTS.md` line.

---

## 10. Recommendation

**NO-GO — do not implement repository micro-skills.**

- **Savings ceiling:** 3.12 % of spend if *every* cross-session keyed repeat were elided at call
  price — an unattainable bound, since 25 % of re-reads are of files edited later and all churn
  probes must be re-run. At the payload-inclusive bound, 5.48 %, which requires the fact to replace
  file content. In the chronological holdout the realistic figure is **0.10–0.57 %**.
- **Gate:** 5 % requires 1 823 avoided calls; the holdout finds 95.
- **Overheads:** injection is negligible (0.03 %), the paid proposer is not (1.38 %), and the free
  layer has no evidence in this corpus. Net is negative in every variant measured.
- **Host:** the mechanism is supported (`before_agent_start` → `systemPrompt`; 185 of 193 journals
  record one system-prompt digest for the whole session) and would be cheaper to run than TE's
  next-session model. Capability is not the blocker.

If the operational knowledge is still wanted, the whole proposal is one file per repository — no
code, no lifecycle, no proposer:

```markdown
<!-- AGENTS.md, MCO repositories -->
- Tests: `node --test packages/<pkg>/test/<file>.test.mjs`; full suite `npm test`.
- Check before claiming done: `npm run guard`.
- Design notes under `docs/development/`; plans under `docs/planning/`.
```

That is the same content as the surviving candidates (T1–T4), read by the host as instructions at
zero recurring cost, and maintained by a human who can see when it goes stale. Measured value of the
surviving candidates: $0.029 of counterfactual saving, i.e. a few cents — worth writing because it is
free, not because it is an optimisation.

Do not reinvest in: a paid fact proposer, per-run prefix re-injection, memory-as-tool retrieval
(one call to search equals one file read), or porting TE's `empty_probe`/`boundary` families — both
have **zero** recurring evidence in this corpus, and `form_repair` has 10 calls (0.02 %).
