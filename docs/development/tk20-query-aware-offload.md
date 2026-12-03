# TK-20 / E2E-04 — Query-aware selective offloading

Issue: [#56](https://github.com/mco-research/mco/issues/56) · Branch: `feat/tk20-query-aware-offload` ·
Based on `8125ffd` (TK-19 verified) · Bundle `6b48156…`, OMP 19.4.1, Windows

## 1. Why TK-19 failed, restated in one line

TK-19 published a byte-exact **head** of a large `read` result. When the answer
was outside that head the model could not answer from what it saw, so it called
`mco_restore_original` (76.5 % of the original bytes came back) or re-read the
file, and each retrieval is a full provider request that re-sends the whole
conversation. Tool bytes fell 13.3 %; provider tokens rose 17.2 %.

The defect was not the reversible mechanism. It was that the preview was chosen
**without knowing the question**.

## 2. What TK-20 adds

One opt-in key on the existing offload strategy, and one deterministic selection
step inside the existing preview builder.

| Piece | Where |
| --- | --- |
| `v1.offload.queryAware` (default `false`), env `MCO_V1_OFFLOAD_QUERY_AWARE` | `packages/mco-config/src/index.js` |
| Excerpt selection, coverage statement | `packages/mco-adapter-omp/src/tk19-offload.js` → `chooseExcerpts()`, `buildOffloadPreview()` |
| Reference-label recovery for the restore tool | `packages/mco-adapter-omp/src/tk12-reference-adapter.js` |
| Tests | `packages/mco-adapter-omp/test/tk20-query-aware-offload.test.mjs` |
| Offline gate | `scripts/tk20-offline-gate.mjs` |

No new dependency, no model, no embedding, no network call. The excerpt is chosen
by `buildIntent`/`termsOf` from `mco-core`, over chunks from `chunkBytes`.

### 2.1 The rule

The head is unchanged: the first 2 048 bytes cut back to a line boundary. The
question is then **coverage**, not similarity:

1. Take the task's own terms (`termsOf(prompt)`) that literally occur in the
   document. The tool input is **not** part of the intention — a file name would
   look like relevance to a question the document does not answer.
2. Drop the terms the head already shows. What remains are the *gaps*.
3. Choose chunks of the **omitted** content greedily to close gaps, weighting a
   gap by its inverse document frequency, inside a 1 024-byte budget. Only whole,
   non-split chunks are candidates; salience is switched off for them, because a
   salient diagnostic elsewhere is not what the task asked for.
4. Publish `[]` when the head already carries every term, the chosen chunks when
   they close **≥ 50 %** of the gaps, and `null` (pass-through) otherwise.

A pass-through is a decision, not a failure: a request for the whole document
(`summarize`, `overview`, `list all …`, `zusammenfass…`) and a document that
cannot cover half of the question both keep the original byte for byte. That is
the fix for the TK-19 failure mode — no more publishing a head whose omitted
content was never looked at.

### 2.2 The published frame

```text
<head, byte-exact prefix of the stored original>
[mco-excerpt:v1 lines=122-126]
<excerpt, byte-exact copy of those stored lines>
[mco-offload:v1 head=1-8 excerpts=122-126 lines=13/126 omitted=113 bytes=1635/41413 store=verified]
[mco-offload-info:v1 The head and the marked excerpts are verbatim copies; the excerpts are
the passages matching this task. The complete original is stored and can be read with the
`mco_restore_original` tool using this reference and optional startLine/endLine, if
information you need is missing.]
[mco-offload-ref:v1]
[mco-ref:<id>:<kind>:<size>:<session>:<authority>]
```

- Every excerpt carries its **stored** line range, so an out-of-order passage
  keeps a truthful line number.
- `lines=<published>/<total> omitted=<n>` is arithmetic over the published
  ranges: it cannot overstate coverage.
- `bytes=<head+excerpts>/<total>` counts original bytes only; frame bytes are the
  frame's.
- Excerpts are disjoint and in document order by construction (chunks are
  disjoint, then sorted by byte offset).
- The imperative "retrieve it before relying on …" is replaced by a coverage
  statement; retrieval is named as the route to *missing* information only.

### 2.3 Reference token

The token now sits on its own line. Nested in `[mco-offload-ref:v1 …]` it was
mis-transcribed in the first experiment runs (an extra `]`, or only the id). The
restore decoder additionally accepts the two artefacts measured live — a dropped
`mco-ref:` label and an `mco://` label — by reconstructing the label and then
running the **same** field, session, TTL and authority checks. No field is
repaired, no hex case is folded, no reference is guessed.

## 3. Offline validation gate — `scripts/tk20-offline-gate.mjs`

15 cases, no hardcoded answer positions: the gate locates each gold fact by plain
string search and checks visibility, coverage arithmetic, byte budget, verbatim
copies, non-overlap and the pass-through decisions. Documents: the three E2E-03
fixtures plus unseen repository documents (`README.md`,
`docs/research/01-environment.md`, `docs/spec/spec-audit.md`,
`docs/development/tk-05-backend-contract.md`,
`docs/development/tk-05-acceptance.md`) and one German-language question.

| Requirement from the brief | Result |
| --- | --- |
| T1's answer remains visible | PASS — head carries `PLT-4417`, no excerpt needed |
| T2's fact appears in the initial preview | PASS — excerpt `134-138` carries `LAT-7731` |
| T3's facts appear (cross-document) | PASS — `122-126` carries `T1-4402` resp. `REG-8815` |
| Unseen naturalistic documents, independent gold | PASS — 8 further cases |
| Paraphrased query | PASS — "who to notify once the latency target is missed" → same excerpt |
| Ambiguous matches | PASS — `either` verdict, preview truthful, no overstatement |
| Broad document analysis | PASS — 2/2 pass through unchanged |
| No relevance signal | PASS — unrelated question passes through |
| Omission accounting, budgets | PASS — 0 mismatches over all published previews |
| Safe pass-through | PASS — 4/4 expected pass-throughs |
| Restoration | PASS — covered by `tk20-query-aware-offload.test.mjs` (byte-identical whole restore) |

`15/15 cases pass`.

## 4. Controlled provider experiment

Eight fresh sessions: 4 tasks × 2 arms, counterbalanced order (`T1 A/B`,
`T2 B/A`, `T3 A/B`, `T4 B/A`). Same pinned model `ollama-cloud/deepseek-v4.1-flash`,
`--thinking=low`, `--max-time=300`, one explicit `-e` bundle, fresh
`PI_CODING_AGENT_DIR` + fresh `USERPROFILE`/`APPDATA`/`LOCALAPPDATA` + fresh
workspace copy, `--no-extensions --no-title --no-skills --no-rules
--no-context-files --no-lsp --no-judge --no-spotlight --approval-mode=yolo`.

| Item | Value |
| --- | --- |
| Bundle (both arms) | `/work/mco-Installed/tk20-tk20wip/mco-extension.js`, 152 738 B, sha256 `6b48156c…d8a1` |
| Arm A | `MCO_V1_OFFLOAD_ENABLED=false` |
| Arm B | `MCO_V1_OFFLOAD_ENABLED=true` `MCO_V1_OFFLOAD_QUERY_AWARE=true` |
| Threshold | `MCO_V1_OFFLOAD_MIN_BYTES=4096` |
| Tasks | T1 head fact, T2 tail fact, T3 cross-document, T4 unseen holdout (`docs/development/tk-05-acceptance.md`, gold fact in its last paragraph) |

Effective policy was read from the bundle, not assumed: A `{enabled:false,
queryAware:false}`, B `{enabled:true, queryAware:true, excerptBudget:1024}`. No A
journal carries an offload record; every B journal does.

### 4.1 Results

| Task | Order | A tokens | B tokens | Δ% | A calls | B calls | A tools | B tools | B offloads | B restores | B re-reads | B searches | Fact in preview (B) | Correct A/B |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| T1 | A/B | 26 815 | 18 552 | **+30.81** | 2 | 2 | 1 | 1 | 1 | 0 | 0 | 0 | yes | yes/yes |
| T2 | B/A | 26 822 | 18 585 | **+30.71** | 2 | 2 | 1 | 1 | 1 | 0 | 0 | 0 | yes | yes/yes |
| T3 | A/B | 87 637 | 47 371 | **+45.95** | 5 | 3 | 5 | 4 | 2 | 2 | 0 | 0 | yes | yes/yes |
| T4 | B/A | 135 500 | 48 813 | **+63.98** | 7 | 3 | 8 | 3 | 0 | 0 | 1 | 1 | n/a (no offload) | yes/yes |

| Metric | Arm A | Arm B | Change |
| --- | ---: | ---: | ---: |
| Model calls | 16 | 10 | −37.5 % |
| Tool calls | 15 | 9 | −40.0 % |
| Retrievals (`mco_restore_original`) | 0 | 2 | +2 |
| Restore failures | — | 0 | — |
| Uncached input | 70 790 | 32 172 | −54.6 % |
| Cache read | 203 432 | 99 274 | −51.2 % |
| Cache write | 0 | 0 | — |
| Output | 2 552 | 1 875 | −26.5 % |
| Reasoning (separately reported) | 0 | 0 | — |
| **Total provider tokens** | **276 774** | **133 321** | **−51.8 %** |
| Provider-reported cost (USD) | 0.012760 | 0.006249 | −51.0 % |
| Tool-result bytes | 222 160 | 137 718 | −38.0 % |

Median paired reduction **+38.38 %**; mean **+42.86 %**; aggregate **+51.83 %**;
4/4 pairs improved. Every journal satisfies
`total = input + cacheRead + cacheWrite + output`; one model, one thinking level,
exit code 0 everywhere, nothing killed.

### 4.2 Targeted fact-finding hygiene

- T1, T2 (the two tail/head fact tasks that offloaded) needed **zero** restores,
  zero re-reads, zero searches. The answer was in the preview and the model used
  it.
- T3 is the one task with restores (2) although both facts were visible in the
  two previews: the model restored both documents in full, then answered. That is
  the unnecessary-retrieval case the brief asks about — and it still cost 40 266
  fewer tokens than arm A, because arm A took five calls and re-read instead.
- T4 never offloaded: the host truncated the 34 880-byte read of the 45 216-byte
  file, and a host-truncated result is ineligible by design. The TK-20 decision
  was correct offline (preview with 3 excerpts), but unreachable through the host
  at this file size. Its 86 687-token gap is therefore **not** attributable to
  the offload; both arms answered correctly, A with 8 tool calls, B with 3.

### 4.3 Superseded runs, stated not hidden

Three runs were made before this one. Run 1 (bundle `57a9bca`) lost three restore
calls to mis-transcribed references and scored −37.2 %; run 2 (bundle `5f76c0f`)
still lost them because the normaliser had not yet accepted a dropped label; run 3
above is the first with the corrected frame and decoder. All earlier artifacts are
kept under `run1-superseded/`, `run2-superseded/` in the artifact tree. Their
numbers are **not** pooled with run 3.

## 5. Acceptance

| Gate | Requirement | Measured | Verdict |
| --- | --- | --- | --- |
| Correctness | 4/4 pairs | 4/4 pairs, 8/8 sessions | PASS |
| Completion | 8/8 | 8/8 (exit 0, none killed) | PASS |
| Median paired reduction | ≥ 5 % | **+38.38 %** | PASS |
| Aggregate reduction | > 0 % | **+51.83 %** | PASS |
| Unnecessary restore/search in targeted fact-finding | none | T1, T2 clean; 1 case (T3) restored although both facts were in the preview | **FAIL** |
| Unresolved references | none | 0 failed restores in run 3 | PASS |
| Reversibility / security | no regression | restores byte-identical; TK-19 safety tests unchanged and green | PASS |
| Additional LLM for excerpt selection | none | deterministic, no network | PASS |

**Decision: PASS on the token gate, FAIL on the retrieval-hygiene gate, therefore
INCONCLUSIVE for deployment.** The economics moved decisively (median +38 %,
aggregate +52 %, cost −51 %), and the mechanism no longer invites a restore on the
two tasks it was designed for. It still does on the cross-document task, where the
model chose to read both files whole even though the codes were visible.

## 6. Limitations

- **n = 4 pairs, one rep each.** Preliminary evidence, not a statistical claim.
  The 30-session benchmark is explicitly out of scope.
- **One model, one route, one day.** `deepseek-v4.1-flash` at `low` on
  `ollama-cloud`. Cache behaviour is measured, never assumed; cache reads fell
  here, which is why tokens and cost moved together in this run.
- **T4 measured the host truncation cap, not TK-20.** The fixture is 45 216 B and
  the host truncated at 34 880 B. A holdout inside the cap is the honest design for
  a follow-up; the 86 687-token T4 gap must not be quoted as an offload effect.
- **T3's restores cost a turn each.** The pair still won because arm A's
  alternative was worse, not because the restores were free.
- **Excerpt selection is lexical.** A paraphrase that shares no term with the
  document passes through (correct, but a miss), and a long document whose answer
  words are all common terms may not reach 50 % coverage (also a pass-through).
  The gate measures exactly these two cases.
- **`mco-excerpt:` marker bytes are new frame overhead** (~35 B per excerpt);
  they are excluded from the `bytes=` numerator by design and included in the
  transmitted total.

## 7. What is not done

Not merged, not installed globally, not deployed to Linux, no 30-session
benchmark, no automatic continuation. `v1.offload.queryAware` defaults to `false`,
so an existing installation behaves exactly as it did under TK-19.
