# MCO — TK21: Adaptive Tool Pruning Feasibility

Read-only study. No provider call, no compression experiment, no production change.
Evidence: `~/.omp/agent/sessions/*` (208 journals, 36 462 model calls, $12.00 billed; journals
written by this study are excluded so the corpus stays frozen),
live OMP 19.4.1 measurements against a loopback mock (`/work/tmp/tk21/catalog/*`),
TokenEconomizer `master` (`/work/tmp/te`), MCO @ `c76a27c` + the uncommitted R49 patch.

**Decision: NO-GO.** The realistic ceiling is 2.2–3.1 % of prompt tokens (1.5–2.1 % of spend),
below the 5 % gate. The holdout removes a subsequently-needed tool in up to 66.7 % of test
sessions exactly in the repositories where any saving exists.

---

## 1. What TokenEconomizer actually does

Tool pruning is *evidence pruning*, not adaptive per-request selection.

- `tokeneconomizer/toolprune/stage.py` — `ToolingStage` keeps `used_tools`,
  `tool_unused_streaks`, `catalog_tools`. `build_tools()` excludes a tool when it is in the
  catalog, **not** in `PROTECTED_TOOLS`, **not** in `used_tools` (ever), and its unused streak
  ≥ `evidence`.
- `tokeneconomizer/toolprune/tools.py` — `PROTECTED_TOOLS` is the work surface
  (`bash, view, grep, glob, edit, create, read_file, shell, apply_patch, Bash, Edit, Write, Read,
  Grep, Glob, …`). A tool ever seen in use is never proposed.
- Plugin thresholds (`docs/PLUGIN.md` §1, `plugin/fold.py`): unused over `p = 10` prompts across
  `m = 2` sessions, or `s = 5` sessions; 3× longer for `NotebookEdit`.
- **Granularity is the host's settings file, not the request.** `plugin/denylist.py` writes a
  Claude `permissions.deny` rule, a Codex capability toggle, or a Copilot `disabledMcpServers`
  entry, and the change lands **in the next session**, after an idle wait
  (`toolprune_quiet_minutes`) precisely because a resumed conversation would re-write its cached
  prefix.
- **Pi does not get pruning at all.** `denylist.supports(host)` is
  `{claude, codex, copilot}`; `hosts.Pi` has no denylist writer; `docs/PLUGIN.md:328` says
  "Tool pruning does not apply: Pi declares four tools by default." The Pi extension
  (`plugin/pi/tokeneconomizer.ts`) translates `session_start / before_agent_start / tool_result /
  agent_end / session_shutdown` and applies a system-prompt section, a steer message and a UI
  notice — no tool-list lever.

So the mechanism is: **one decision per session, from history, written to config, effective next
session.** Not a mid-session adaptive controller, and not a per-request selector.

### OMP 19.4.1 equivalents (all measured live)

| Lever | Result | Verdict |
|---|---|---|
| `--tools=a,b,c` launch flag | `read` alone → 2 095 B tools; `read,bash` → 5 630 B | Supported, per session |
| Per-tool settings (`todo/glob/grep/find/web_search/debug/astEdit/lsp .enabled`) | `todo,glob,grep,find,web_search` off: 21 136 → 16 976 B, 12 → 8 tools | Supported, persistent |
| Project `.omp/config.yml` with the same keys | identical: 8 tools, 16 976 B | Supported, per repo — the TE-equivalent writer target |
| `pi.setActiveTools([...])` in `session_start` | first and second request both `read,bash` = 5 630 B (system 13 933 → 10 185 B) | Supported; **no extra call, no cache to invalidate** (set before request 1) |
| `pi.setActiveTools` mid-session (after a tool result) | request 2 drops to 5 630 B — the cached prefix is rewritten | Works, but costs a full prefix re-bill (see §4) |
| `tools.commands` + `loadMode: discoverable` | turning `tools.commands` off changed nothing (12 tools, 21 136 B) — the default 12 are `essential` and stay top-level | Not a saving on default palettes |
| `inlineToolDescriptors: on` | tools 3 894 B but system 32 438 B — **net +1 263 B** vs 35 069 B | Anti-optimisation |

The host therefore has every mechanism TE uses, plus a session-start runtime lever TE's Pi
integration does not use. Compatibility is not the blocker.

## 2. Tool usage and schema overhead

Corpus: 208 journals (85 on 19.x), 36 462 model calls, 25 journals with cost fields ($12.00).
Fixed schema measured live on 19.4.1: **21 557 B = 6 039 tokens** (3.57 B/token; the host's own
`contextSnapshot.toolSchemaTokens` agrees at 6 039).

| Tool | Schema B | Tokens | Sessions used | Calls | Repos | Mandatory |
|---|---:|---:|---:|---:|---:|:--:|
| bash | 3 821 | 1 070 | 178 | 22 342 | 14 | yes |
| read | 1 806 | 506 | 182 | 9 316 | 14 | yes |
| edit | 2 177 | 610 | 154 | 6 411 | 13 | yes |
| write | 427 | 120 | 141 | 1 179 | 14 | yes |
| todo | 2 164 | 606 | 142 | 1 907 | 13 | — |
| eval | 3 684 | 1 032 | 75 | 560 | 10 | — |
| wait | 1 306 | 366 | 78 | 496 | 10 | — |
| grep | 803 | 225 | 84 | 904 | 9 | — |
| find | 1 079 | 302 | 45 | 108 | 5 | — |
| task | 2 697 | 756 | 44 | 98 | 9 | — |
| glob | 521 | 146 | 43 | 86 | 9 | — |
| web_search | 638 | 179 | 12 | 37 | 6 | — |
| report_issue | 421 | 118 | 0 | 0 | 0 | built-in, always sent |

Facts that decide the question:

- **Every optional tool is used somewhere.** No built-in optional tool is unused across the
  corpus; the smallest reach is `web_search` (6 of 14 repositories, 12 sessions). "Persistently
  irrelevant tools" do not exist in this corpus — only per-repository irrelevance. (The corpus
  also contains a second extension's tools, `hub` and `vibe_*`, which are not part of OMP's
  default palette and not reachable through the per-tool settings measured below.)
- Median distinct tools per session: 6 (range 0–14). The palette the host sends is 12.
- Schema is **3.06 % of prompt tokens** on 19.x priced sessions (6 039 of 197 065 per call) and
  **2.11 % of spend** — because 98.7 % of prompt tokens are cache reads billed at 1/50 the input
  price (`$0.003/M` vs `$0.15/M`). Bytes are cheap where the sessions are long.
- The whole-schema ceiling (remove *all* tools) is 6 039 tokens/call = 3.06 % of prompt tokens.
  A 7-tool palette (`todo/glob/grep/find/web_search/debug/astEdit` off) removes 1 777 tokens/call
  = 0.90 % of prompt tokens; a 6-tool work palette removes 4 233 = 2.15 %.

## 3. Chronological holdout (policy from earlier sessions, evaluated on later ones)

Per repository, sessions sorted by start time, 60/40 split, minimum 3 training sessions.
Policy (TE's rule, applied to OMP names): remove an optional tool never used in that
repository's training sessions; `read/bash/edit/write` never removed.

| Repository | Train / test sessions | Policy removes (tok/call) | Test sessions hitting a removed tool | Est. saving |
|---|---:|---:|---:|---:|
| `--C--MCO-tk12-windows--` | 45 / 30 | 0 | 0 % | $0 |
| `--C--MCO--` | 30 / 20 | 179 | 0 % | $0 |
| `-tmp` | 12 / 9 | 3 612 | **66.7 %** (6 of 9) | $0.026 |
| `--E--MCO-tk12-windows--` | 9 / 7 | 935 | **14.3 %** (`web_search`) | $0 |
| `-study-repo-a` | 8 / 6 | 302 | 0 % | $0.002 |
| `-study-repo-b` | 6 / 5 | 668 | 0 % | $0 |
| `--C--WINDOWS-system32--` | 3 / 2 | 3 612 | 0 % | $0 |
| `--C--study-repo-c--` | 3 / 2 | 527 | **50 %** (`grep`) | $0.001 |

Aggregate: **8 of 81 test sessions (9.9 %) would have called a tool the policy removed**; total
hypothetical saving **≈ $0.029**, of which `-tmp` alone is $0.026 (90 %). `-study-repo-a` is the only repository whose policy fires without a single hit.

Robustness of the result:

- **Global policy (one policy for all repositories): 0 candidates.** Every optional tool is used
  in the first 60 % of the corpus, so a corpus-wide "never used" rule prunes nothing at all.
- **Approximating TE's gate** — `≥2 training sessions and ≥10 training prompts` (TE's
  `10 prompts across ≥2 sessions`) — yields 5 eligible repositories, 7 hits in 77 test sessions,
  $0.028. Raising it to `≥5 sessions and ≥50 prompts` leaves **one** eligible repository, with
  **0 tokens to remove**. The stricter the evidence rule, the closer the saving gets to zero.
- **Ever-used-anywhere protection** (TE's `used_tools` semantics, corpus-wide) yields 0 candidates
  in every repository — i.e. the strictest reading of TE's rule is a no-op on this corpus.
- Restricting to 19.x sessions (the version whose schema was measured) leaves three eligible
  repositories, two with hits (20 % and 14.3 %), one with nothing to remove.

## 4. Realistic savings ceiling

Cost-weighted on the 25 journals that carry `usage.cost` (effective prompt rate
$0.0076/Mtok over all of them, $0.0108/Mtok on 19.x; 98.7 % cache reads):

| Scenario | Removed tok/call | % of prompt tokens | % of spend |
|---|---:|---:|---:|
| Prune `eval` | 1 032 | 0.52 % | 0.36 % |
| Prune `eval+task+find+web_search` | 2 269 | 1.15 % | 0.79 % |
| 7-tool palette (8 optional tools off, 12→7) | 1 777 | 0.90 % | 0.62 % |
| 6-tool palette (`read,bash,edit,write,grep,glob`) | 4 233 | 2.15 % | 1.48 % |
| 4-tool work surface (`read,bash,edit,write`) | 4 582 | 2.33 % | 1.59 % |
| `read,bash` only (largest measured) | 5 394 | 2.74 % | 1.88 % |
| **All schema, theoretical** | 6 039 | 3.06 % | 2.11 % |

(Percentages on 19.x priced journals: 197 065 prompt tokens and $0.0108/Mtok effective prompt
rate. Removing the non-work-surface tools also shrinks the system-prompt catalog, which is why the
palette rows exceed the sum of their tool schemas.) On the priced corpus's prompt tokens
(984 M, 98.7 % of them cache reads) the schema is 2.39 %; on its $12.00 bill the schema is
$0.18 = **1.5 %**.

**Every route is below 5 %.** The gate is missed by a factor of 1.6–2.3. The 5 % gate cannot be met by tool-schema pruning on this route,
because the dominant term is the 98.7 %-cached transcript, not the fixed prefix. TE's 18.4–30.9 %
comes from three mechanisms together on short SWE-Bench sessions; its own ablation arm for tool
pruning alone (`untool-only`) is not published as a number in the repository, so no part of that
range can be attributed to pruning here.

## 5. Can the palette stay stable for the whole session?

**Yes, if it is set before the first request.** Measured on 19.4.1 against a loopback mock with a
real tool round-trip:

- `setActiveTools(['read','bash'])` inside `session_start`: request 1 **and** request 2 both carry
  exactly 2 tools (5 630 B tools / 10 185 B system). No additional model call; nothing was cached
  before request 1, so no invalidation.
- The same call after a `tool_result` also lands on request 2 (5 630 B), but by rewriting an
  already-cached prefix. Break-even: a 12 618-token prefix re-billed once at `$0.15/M` =
  $0.0019, against $0.0000127 saved per subsequent call at the cache-read price → **149 calls to
  repay**. The corpus median is 137 calls and 97 of 208 sessions reach 149, so a mid-session
  change loses money on the typical session. A session-start decision is the only sound shape.

This is strictly better than TE's model, which waits for the repository to go idle and applies
from the *next* session. OMP can decide once, at start, from the same history.

## 6. Risks and uncertainties

1. **A miss is expensive relative to the margin, not to the bill.** One added turn is ~11 900
   prompt tokens; the maximal palette saving is 4 233 tokens/call, so a single extra turn erases
   the saving of roughly three calls. The holdout's 8 misses erase ~24 of ~36 000 calls' worth:
   the net stays a few cents positive, which is the problem — there is no headroom to absorb a
   single behaviour change, and no money to justify the code.
2. **Two regimes, opposite signs.** Short sessions (the TK19/TK20 benchmark, 2–7 calls) pay full
   input price for the prefix and would show a real 20–60 % schema share; production sessions
   (24–314 calls) cache 98.7 % of the prompt and do not. Any experiment run on benchmark-shaped
   tasks will overstate this mechanism by an order of magnitude — the same trap documented in
   `MCO_ARCH_REASSESSMENT.md §0`.
3. **The corpus is not representative.** 208 journals, 14 repositories, one operator, one route
   (`ollama-cloud/deepseek-v4.1-flash`), and 16 journals predate the schema snapshot. The
   per-repository risk rates rest on 2–30 test sessions; `-tmp` at 66.7 % is 6 of 9.
4. **Bytes-per-token is an estimate.** 3.57 B/token from 19.4.1's own
   `toolSchemaTokens = 6039` against a measured 21 557 B payload; ±5 % on every per-tool token
   figure.
5. **Pi parity is unverified for OMP.** `getActiveTools/setActiveTools` are documented in
   `ext.md:132` and worked in the live test, but the interaction with skills, subagents and
   `task`-spawned sessions was not exercised. TE explicitly declines pruning on Pi for a different
   reason (four tools), which does not transfer to OMP's 12.
6. **`inlineToolDescriptors` and mounted commands are dead ends**, measured: `on` costs +1 263 B
   net, and `tools.commands: false` changes nothing because the default palette is `essential`.
   Do not re-open either as a saving lane.

## 7. R49 patch — preservation review

The working tree holds the R49 compatibility fixes as **9 uncommitted files**
(+255/−40): `tk11-safe-mode.js`, `tk12-reference-adapter.js`, `tk14-local-beta-entry.js`,
`tk14-task-aggregate.js`, `tk14-aggregate-diagnostic.js`, three test files, one preflight script.
Nothing was committed, merged or deployed.

The widened acceptance is `CALL_RE = /^[\x21-\x7e]{1,256}$/` in
`tk12-reference-adapter.js:72` and `tk14-local-beta-entry.js:139`. Checked against the authority
boundaries:

- **Internal reference serialization — unaffected.** `REF_RE` (id : kind : size : session :
  authority) never contains a call id; `parseOmpStoreRef` still requires the five-field token and
  a `formatStoreRef()` round-trip.
- **Storage — no new authority.** `toolCallId` reaches `OriginalStore` only as metadata, and
  `packages/mco-core/src/store/meta.js:39` re-validates it (`maxLength: 128`,
  `/^[A-Za-z0-9._:-]+$/`) before any write. A call id that passes the widened `CALL_RE` but fails
  that rule (e.g. 129–256 chars, or a `/` or `+`) throws `StoreMetaError`, which the adapter's
  outer `catch` converts to `undefined` — the host's result is untouched. Fail-open, no
  corruption, but a silent no-op band. **Recommendation:** narrow `CALL_RE` to the store's own
  shape (or 128 chars) so the adapter refuses at its own boundary instead of depending on the
  seam's rejection.
- **Session identity — unaffected.** `SESSION_RE` is unchanged in both files, and
  `callId` is not a path, not a reference, and not a lookup key.
- `ollama:1:bash` passes both layers. Verification: `node --test` on the three touched test files
  — 89 tests, 0 failures, including `R49/1` (provider-shaped call id publishes) and `R49/2`
  (an enabled gate that never executes names its rejection).

The patch is reviewable as one change. It does not compromise internal references, storage paths
or authority boundaries; it does admit call ids the store will later reject.

---

## 8. Recommendation

**NO-GO — do not implement adaptive tool pruning.** The gate fails on two independent counts:

- **Savings:** the ceiling is 3.06 % of prompt tokens / 2.11 % of spend even if every tool were
  removed, and 2.15–2.33 % / 1.48–1.59 % for a defensible palette. That is below 5 %, and the short-session
  regime that inflates it is not where users live.
- **Risk:** the chronological holdout removes a subsequently-needed tool in 8 of 81 test sessions
  (9.9 %), concentrated in the two repositories that carry 90 % of the saving, at 14–67 %. That is
  not "sufficiently low": a policy that is wrong in one session out of ten, in exactly the
  repositories where it fires, is a behaviour change users will notice. The same 9.9 % is what
  makes the $0.029 unreachable in practice — each miss spends about three calls' worth of saving.

If a cheaper configuration is still wanted, the *whole* proposal is one project file — no code:

```yaml
# <repo>/.omp/config.yml — disables tools this repository has never used
todo:   { enabled: false }
find:   { enabled: off }
web_search: { enabled: false }
```

Measured effect: 21 136 → 16 976 B tools (−19.3 % of schema, −0.6 % of prompt tokens), ≈ $0.03
across 2 512 priced 19.x calls, with a 14–67 % miss rate in the repositories where it fires. On
this evidence it is not worth shipping, and it is exactly what the existing settings file already
does without any new code.

Do not reinvest in: mounted-command palettes (`loadMode`), `inlineToolDescriptors`, per-request
tool selection, or a model-judged "which tools does this task need" call — the last one adds a
model call whose cost exceeds the schema it can remove.
