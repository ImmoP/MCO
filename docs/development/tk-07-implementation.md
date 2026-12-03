# TK-07 — Kompressor-Satz A und erster Offline-Effizienzbenchmark

Issue: https://github.com/mco-research/mco/issues/20
Stacked development base: `feat/tk-06-core-dispatcher` @ `15a4d176df22350ff0b97c322784df68c1529d57` (PR #41, **unmerged**)
Development branch: `feat/tk-07-compressor-set-a`
Draft PR: [#42](https://github.com/mco-research/mco/pull/42)

**Status:** three compressors implemented, frozen fixture corpus, offline
benchmark, tests and local gates green. Cross-platform CI is **not** claimed —
see "Open limits".

## Scope and order

TK-07 is one indivisible ticket covering all three first-stage compressors.
Log/build was implemented first, as the ticket asks, so the earliest honest
byte measurement existed before the other two were added; JSON and Diff were
then completed on the same branch. No partial merge is intended (decision C).

## What landed

| Module | Responsibility |
| --- | --- |
| `packages/mco-core/src/compression/strategies/json-array.js` | class **L** — canonical pretty ⇄ minified JSON array of flat objects |
| `.../strategies/log-build.js` | class **R** — build/test log summary under a closed retention rule set |
| `.../strategies/diff.js` | class **R** — diff context thinning with verbatim hunk headers |
| `.../strategies/line-rules.js` | §6 classification: protected lines, routine classes, failure/stack regions |
| `.../strategies/lines.js` | lossless line records (CRLF vs LF per line) |
| `.../strategies/index.js` | `createCompressorSetA()`, registration order, frozen markers |
| `scripts/build-tk07-fixtures.mjs` | reproducible fixture + golden builder |
| `scripts/bench-tk07.mjs` | offline benchmark (no dependency, no network) |
| `fixtures/tk07/**` | 44 frozen fixtures + goldens + `manifest.json` |
| `docs/development/tk-07-benchmark-report.{md,json}` | measured report |

No runtime dependency was added. `@mco/core` remains dependency-free and the
lockfile graph stays empty (`npm run guard`).

## Strategy contract as implemented

| id | class | `detect` | invariants |
| --- | --- | --- | --- |
| `json-array` | **L** | 0.9 when the input is a canonical 2-space array of ≥2 flat objects with one schema and the minified form is smaller; 0.2 when recognised but unprofitable; 0 otherwise | `decode(compress(x)) === x` byte-exact, proven **inside** `compress` before returning; output stays parseable JSON (Q3) |
| `diff` | **R** | 0.95 for `diff --git`/`diff --cc` + a hunk header; 0.85 for two file headers + a hunk header; 0.75 for two git headers | hunk headers, paths, line numbers and `+`/`-`/space markers copied verbatim; only interior context elided; changed lines re-checked in order |
| `log` | **R** | 0.85 with ≥2 distinct tool-output signal families; 0.75 with one family plus a framework/CI banner | every stacktrace, failure, `file:line`, commit id and tool-call id retained; only closed routine classes elided; no line rewritten |

**Registration order** (`json-array`, `diff`, `log`) is the documented
dispatcher tie-break, not an artefact of an object literal. The three `detect`
functions are mutually exclusive by construction, so the order is a second line
of defence.

**Neither R strategy subtracts its own overhead.** Both build the complete
output first — header, omission markers and the canonical `[mco-ref:…]` token
(~170 B) — and return `kind: 'error'` when that complete output is not strictly
smaller than the input. The `~170 B` reference cost therefore *causes* a bypass
on small payloads instead of being netted out of a reported saving.

**The store reference is embedded exactly once** and re-counted by the strategy
before returning; the orchestration counts it again.

### Retention rules (§6), as code

`lineVerdict` decides *retention first*: a line is protected when it matches a
stack frame, a failure/error indicator, an anomaly word, a `file:line`
reference, a tool-call id, a hunk header or a commit id. Only an unprotected
line is offered to `routineClassOf`, which knows a **closed** set of noise
shapes:

`passing-tests` · `build-progress` · `install-chatter` · `progress` · `repeat` · `blank`

`annotateRecords` adds the region rule a single line cannot express: a region
opens at a failure or stacktrace marker and stays open across its diagnostic
body (code frames, `Expected:`/`Received:`, caret lines, indented
continuations, blanks). This is what §6.2 (no line deleted inside a stacktrace
region) and §6.3 (failure evidence stays readable) require of *multi-line*
blocks. Over-retention is the intended direction.

**The conservative dedup rule is met by not deduplicating.** `repeat` is byte
equality with the predecessor; nothing is normalised, so no `:`/`=` trailing
region can be over-normalised.

## Fixtures and goldens

- 44 fixtures, `origin: mco-authored`, in four groups: `log-build` (18),
  `json-array` (10), `diff` (8), `protected` (8).
- Every fixture's bytes and every golden's bytes are pinned by SHA-256 in
  `fixtures/tk07/manifest.json`.
- `fixtures/tk07/**` is marked `-text` in `.gitattributes`, so no EOL
  normalisation can rewrite a CRLF fixture and quietly invalidate the gate.
- Goldens are produced **through the real orchestration** by the builder, so the
  expected text is exactly what a caller receives.
- The gate's opaque authority is random, so the byte-parity test normalises the
  two content hashes in the reference token and compares every other byte plus
  the total size. Fixture, golden, marker, count and retained line are all under
  the gate.

**Builder reproducibility** was checked by running it twice and comparing the
manifest digest: identical.

## Benchmark: quality-adjusted bytes and real o200k tokens

`node scripts/bench-tk07.mjs [--json f] [--markdown f] [--repeat N] [--debug-payloads <dir>]` runs the
**actual** TK-06 orchestration over the **actual** TK-05 store seam (in-memory
backend, production redactor), so a reported output is the text an agent would
receive.

1. **Baseline:** exact UTF-8 input length and SHA-256 per fixture.
2. **Two byte numbers, never one ambiguous one.** `measured*` is the raw
   observed `result.text` for every fixture and stays auditable even when a gate
   failed; `credited*` is the accepted saving and is exactly `0` for any Q1/Q2/Q3
   failure. The failing fixture keeps its bytes in `n`. A quality failure sets
   `process.exitCode = 1`, so a regression cannot produce a positive saving and a
   green run at the same time.
3. **A failed gate never publishes its payload.** Q1 failing can mean a secret
   survived redaction; Q3 failing can mean the candidate dropped a protected
   line. The standard `.json`/`.md` reports are committed, so they carry no
   candidate text: a rejection is described by `gateCodes` (`Q1:PROTECTED_LINE_MISSING`,
   `Q3:FAILURE_LINE_ELIDED`, …), `observedOutputBytes`, `observedOutputSha256`
   and `payloadWithheld: true`. Raw text leaves the process only through the
  explicit `--debug-payloads <dir>` opt-in, whose target must be outside the
  repository or already covered by a `.gitignore` rule (the repo ships
  `.tk07-debug/`) — the run fails closed (exit 2, nothing measured) otherwise.
  The dump is local, never uploaded into a report, and carries a warning on stderr.
4. **Byte reduction:** exact measured delta per group and total, with median,
   worst case **and** the worst *compressed* delta so a losing transform is
   visible even inside a group that saves.
5. **Token reduction:** counted with an explicitly supplied, versioned encoder
   through `MCO_BENCH_TOKENIZER` (`{ id, version, encoding?, encode }`), resolved
   relative to the caller's cwd and applied to both arms on the **exact**
   returned strings, complete `[mco-ref:…]` text included. The encoder is probed
   on real text and rejected if `encode()` is not an array of non-negative
   integer ids, returns nothing for non-empty input, or throws. An **explicitly
   requested** but unusable tokenizer is fail-closed: static reason, no
   measurement payload, `NOT MEASURED` markdown and a nonzero exit. With no
   request, every token field is `null` and a byte-only run may succeed. No
   character/word heuristic is ever reported as a token count.
6. **Quality:** Q1 (protected lines present **against the persisted, redacted
   original**), Q2 (L decode / R store restore), Q3 (per-type behaviour) run per
   fixture; a gate failure is reported as a failure with zero credited saving,
   never filtered out.
7. **Determinism and token spread:** `--repeat N` compares status, byte counts
   and a placeholder-normalised output hash across runs. That normalisation is a
   **comparison aid only**: the store authority is random per store, so token
   totals are reported per repeat plus median/min/max (total and per group) and
   labelled with `storeRef.authority` as the variance source. Byte cost and
   token cost of the reference are reported as `placeholderOverhead*`
   (measured: 169–170 B and 80–95 `o200k_base` tokens for a full reference), not
   smoothed away.
8. The report records policy, fixture set version, head SHA **and whether the
   tree was dirty**, Node/OS and the tokenizer id/version/encoding.

### Measured result (local, single platform)

Both reports carry their **own** environment header: the head SHA they ran at
and `gitDirty`, so a run on an uncommitted tree is visibly flagged rather than
implying a SHA describes bytes it never named. Each committed report was
generated on a clean tree; the head in its header is the code head it measured,
and the commit that publishes the report changes no measured count.

**Code head vs report commit.** The measured **code** head is `c61ba7c`; the
report files themselves were committed in `82c2093`, which touches
`docs/development/**` only. Both reports record `gitHead: c61ba7c…` and
`gitDirty: false`, so the numbers belong to `c61ba7c` and the later commit is
provenance, not a re-measurement.

Byte-only report: [`tk-07-benchmark-report.md`](tk-07-benchmark-report.md) /
[`.json`](tk-07-benchmark-report.json).
Token report (`js-tiktoken/o200k_base@1.0.21`, encoding `o200k_base`,
`--repeat 5`): [`tk-07-token-benchmark.md`](tk-07-token-benchmark.md) /
[`.json`](tk-07-token-benchmark.json).

| Group | N | compressed | bypass | Q-fail | input B | measured output B | credited Δ B | credited Δ % | input tok | output tok | Δ tok | Δ tok % | median row Δ tok | worst compressed row Δ tok |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| log-build | 18 | 9 | 9 | 0 | 26867 | 19160 | 7707 | 28.69 % | 8675 | 6222 | 2453 | 28.28 % | 1 | 2 |
| json-array | 10 | 6 | 4 | 0 | 11525 | 8837 | 2688 | 23.32 % | 4437 | 3032 | 1405 | 31.67 % | 17 | 9 |
| diff | 8 | 2 | 6 | 0 | 6879 | 4952 | 1927 | 28.01 % | 2161 | 1712 | 449 | 20.78 % | 0 | 73 |
| protected | 8 | 0 | 8 | 0 | 1949 | 1949 | 0 | 0.00 % | 577 | 577 | 0 | 0.00 % | 0 | — |
| **total** | **44** | **17** | **27** | **0** | **47220** | **34898** | **12322** | **26.09 %** | **15850** | **11543** | **4307** | **27.17 %** | **0** | **2** |

Token spread over five repeats: input tokens are constant (15850); output
tokens vary **11533–11566** (median 11543), so the reduction varies
**4284–4317** tokens (median 4307). The spread comes from the random store
authority, not from compressor behaviour — the same corpus at the same bytes
produced a different total in every run.

Worst case: `log-build/01-jest-failures.txt` saves **264 B** and measured
**+2** tokens in this run; the same fixture has measured anywhere from −5 to +5
across repeats. Its 84-token reference is the same order as the saving, so the
byte gain barely survives tokenisation and its sign is drawn by the random
authority. Best case: `json-array/10-log-records.json` at **+1140** tokens.

These are **offline BPE counts for the named encoding** on a 44-fixture
MCO-authored corpus on one platform. They are not a provider's billed tokens,
not a complete chat request (no wrappers, tools or system prompt), and not cost
savings.

## Verification (local)

```
npm test                  → 551 tests, 551 pass, 0 fail
node scripts/verify.mjs   → 26 test files across 5 packages, 551 passed
npm run guard             → deps OK (0 external), toolchain OK (74 files), CI matrix in sync (8 + 3)
node scripts/bench-tk07.mjs --repeat 5 (with MCO_BENCH_TOKENIZER)
                          → 44 fixtures, 0 quality failures, determinism stable, exit 0
```

New tests: 29 in `packages/mco-core/test/tk07-compressors.test.mjs`, 4 in
`packages/mco-core/test/tk07-benchmark.test.mjs`, and 18 review regressions in
`packages/mco-core/test/tk07-benchmark-gates.test.mjs` (Q-fail accounting and
exit status, Q1 against the persisted text, tokenizer fail-closed, payload
withholding plus the guarded `--debug-payloads` path, and the seams that keep
those honest).

## Open limits (stated, not papered over)

1. **Cross-platform CI is not proven.** GitHub Actions is blocked by account
   billing on this repository. Run
   [43099057900](https://github.com/mco-research/mco/actions/runs/43099057900) (head
   `e279ca2`) did produce all eight required jobs, but **every job failed before
   its first step** with the annotation *"The job was not started because recent
   account payments have failed or your spending limit needs to be increased."*
   — verified on all eight job ids, not inferred. A local Windows run is not an
   8/8 result. The cross-platform gate (native Windows/Linux/macOS, CRLF
   sensitivity) remains open until jobs actually execute.
2. **The token number is an offline encoding comparison, not provider
   billing.** It is `js-tiktoken@1.0.21`, encoding `o200k_base`, installed in a
   **separate directory outside this repository** (`/work/mco-benchmark-tokenizer`)
   and loaded via `MCO_BENCH_TOKENIZER`; no workspace, lockfile or runtime
   dependency changed (`npm run guard` still reports 0 external packages). It
   counts the tool-result **body** only — no system prompt, tool schema,
   wrappers or cache behaviour — so it is not a complete-chat-request or cost
   figure. Counts are not perfectly deterministic: at identical bytes the
   committed report's five repeats span **11533–11566** output tokens
   (median 11543), and every run made during this work stayed inside 11525–11566.
3. **The JSON strategy is narrower than the ticket's ambition.** It only
   inverts the canonical 2-space layout of an array of *flat* objects. Nested
   values, non-uniform layouts, compact inputs, single-element arrays **and
   CRLF inputs** bypass. The CRLF case is the sharpest: the compressed form is a
   bare minified array, and JSON records no terminator, so a CRLF original could
   not be reconstructed — claiming L there would be false. A test pins the
   bypass. This is deliberate: a lossless claim that guessed at a layout would
   be false.
4. **The diff output is not patch-applicable**, and says so in its summary line
   (`patch-applicable=no`). Hunk headers keep their original counts, so a
   consumer must treat the result as a reading aid, not a patch.
5. **The public surface stays small.** The line-classification helpers
   (`lineVerdict`, `routineClassOf`, `annotateRecords`, `hasCommitId`, the JSON
   render helpers) are internal to the strategies: publishing them would be a
   compatibility promise the ticket did not ask for.
6. **Region retention over-retains.** A blank line after a failure block keeps
   the region open for the following indented lines; that costs bytes and is
   preferred over cutting evidence.
7. **Fixture provenance.** All 44 fixtures are `mco-authored`. No Headroom
   parity fixture is included, so the informational Headroom comparison is a
   structural note only, not a number.
8. **Small logs bypass on their own overhead.** The R header plus the ~170 B
   reference token exceeds a 3–4 line log, so `log` declines and the caller gets
   the original. That is why the corpus shows 9 of 18 log fixtures compressed:
   the small diagnostic-only ones are honest zero-saving entries, not filtered
   out of the denominator.
9. **Log detection is a closed signal list.** A real tool whose output matches
   none of the families bypasses (`unclassified`), including the docker-build
   fixture in this corpus. That is a measured miss, not a silent success.
10. **A byte saving does not guarantee a token saving.** The reference token
    costs 80–95 tokens in `o200k_base` on this corpus (169–170 B; a 64-hex
    content id plus a session id). `log-build/01-jest-failures.txt` is the sharp
    case: its **byte** saving is a stable 264 B, while its token delta measured
    over 10 repeats at identical bytes ranged **−5 … +5 tokens** (median +2)
    purely because the random authority encodes to a different number of BPE
    tokens. A single run would have reported whichever sign it happened to draw,
    so every per-fixture token delta is measured and the spread is published,
    never derived from the byte delta.
11. **Q1's protected set is a heuristic line-shape list, not the §6 rule engine.**
    The benchmark re-implements the shapes it checks (stack frames, failure
    markers, `file:line`, hunk headers, commit/tool-call ids) rather than
    importing the strategies' internal classifier, which stays private. It gates
    the persisted form and re-checks for secrets, but it is a second
    implementation and could lag the strategies' own rules.
