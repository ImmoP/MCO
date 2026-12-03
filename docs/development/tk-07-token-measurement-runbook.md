# TK-07 – Abschluss der Benchmark-Gates und echte Offline-Tokenmessung

**Branch:** `feat/tk-07-compressor-set-a` (Draft PR #42, stacked onto TK-06 PR #41)
**Review:** https://github.com/mco-research/mco/pull/42#pullrequestreview-5865352000
**Status:** executed on this branch. The three review findings are fixed in code
with dedicated regressions, and the `o200k_base` measurement ran over all 44
fixtures with `--repeat 5` against a tokenizer installed **outside** this
repository. Results: [`tk-07-token-benchmark.md`](tk-07-token-benchmark.md) /
[`.json`](tk-07-token-benchmark.json) and
[`tk-07-implementation.md § Benchmark`](tk-07-implementation.md). The cross-
platform CI gate stays open (billing block); nothing here is a merge, a ticket
closure or an E5 approval.

## 1. Fix the review findings before counting tokens

1. **Quality failure is a failed benchmark, not credited savings.** Any Q1/Q2/Q3 failure must keep its fixture in the denominator, report the **raw observed output** separately, credit exactly **zero accepted savings**, and set a nonzero process exit code. Preserve the `0 qualityFailed` current aggregate if and only if all gate checks pass. Explicit tests for each gate and both failure and success status. Be clear in labels whether output bytes are measured candidate bytes or quality-adjusted accepted bytes.
2. **Q1 must compare against the persisted text.** Use `protectedLinesOf(persistedText)` as the primary expected protected set and check every such line in the output. Do not make redacted protected lines disappear from the expected set merely because the raw original differs. Adversarial test: a protected line is changed by redaction and then omitted by a faulty candidate; gate must fail. Core's secret guard may bypass real unredacted secret text, so isolate the unit-level Q1 adversarial case rather than weakening the guard.
3. **An explicitly requested tokenizer must fail closed if unavailable.** With `MCO_BENCH_TOKENIZER` set to a path that is invalid, unimportable, wrong shape or returns non-token data: report `tokenizer.available:false`, reason without leaking file contents and exit nonzero. With no requested tokenizer: token fields remain `null` and a byte-only run may succeed. Pin tests for both cases.

Do not edit TK-06 or the existing frozen fixtures just to satisfy these gates. After changes run `npm test`, `node scripts/verify.mjs`, `npm run guard`; regenerate the benchmark reports on the **final code commit** (record code SHA and report-generation commit separately if committing the report changes the branch HEAD).


**Outcome, item by item.** (1) `aggregate()` now reports `measured*` (raw observed
candidate) beside `credited*` (quality-adjusted accepted, `0` on any Q-fail),
keeps the failing fixture in `n`, and identifies the rejection by gate code,
byte size and SHA-256, and `exitCodeFor()` returns nonzero; the regression tests live in
`packages/mco-core/test/tk07-benchmark-gates.test.mjs`. (2) `gateProtected()`
derives its expected set from `protectedLinesOf(persistedText)` and the
adversarial redaction case is pinned against the production `redactText()`. (3)
`loadTokenizer()` probes `encode()` and an explicitly requested but unusable
tokenizer aborts with a static reason, no payload and a nonzero exit, while
no-request keeps every token field `null`. `npm test` 551/551,
`verify.mjs` 26 files/551, `npm run guard` OK (0 external packages).

4. **A rejected candidate's payload stays out of standard reports** (review
   [`5865753004`](https://github.com/mco-research/mco/pull/42#pullrequestreview-5865753004)).
   The `.json`/`.md` reports are committed, and a Q1 failure can mean a secret
   survived redaction, so a rejection is published as `gateCodes` + byte size +
   SHA-256 + `payloadWithheld`, never as text. Raw text is opt-in through
   `--debug-payloads <dir>`, which refuses a target inside the repository unless
   a `.gitignore` rule already covers it. The negative regression plants a
   payload and a secret sentinel, forces a Q1 failure and asserts that neither
   stdout nor either report contains either sentinel, that credited saving is
   `0` and that the process exits nonzero. Current gates: `npm test` 551/551,
   `verify.mjs` 26 files/551, `npm run guard` OK (0 external packages).

## 2. Benchmark-only tokenizer, outside the MCO repository

A practical reproducible, model-representative encoding is **`o200k_base`**, supported by `js-tiktoken@1.0.21`. This is an **offline tokenizer comparison for the named encoding**, not a claim that GPT-6 or another provider charges exactly these numbers. It requires no provider credentials or API calls. Package/version sources:
- https://www.npmjs.com/package/js-tiktoken?activeTab=versions
- https://github.com/openai/tiktoken/blob/main/README.md

Keep its dependency in **a separate local directory**, **not** in any MCO `package.json`, workspace or lockfile. Get the project owner's authorization before installing a new package if not already authorized.

Example PowerShell, on a machine with Node and npm:

```powershell
$TokenizerDir = "C:\MCO-benchmark-tokenizer"
New-Item -ItemType Directory -Force -Path $TokenizerDir | Out-Null
Push-Location $TokenizerDir
npm init -y
npm install --save-exact js-tiktoken@1.0.21
@'
import { Tiktoken } from "js-tiktoken/lite";
import o200k_base from "js-tiktoken/ranks/o200k_base";
export const id = "js-tiktoken/o200k_base";
export const version = "1.0.21";
const tokenizer = new Tiktoken(o200k_base);
export function encode(text) { return tokenizer.encode(text); }
'@ | Set-Content -Path (Join-Path $TokenizerDir "tokenizer.mjs") -Encoding utf8
Pop-Location

Set-Location "C:\MCO-tk07"
$env:MCO_BENCH_TOKENIZER = Join-Path $TokenizerDir "tokenizer.mjs"
node scripts/bench-tk07.mjs --repeat 5 --json docs/development/tk-07-token-benchmark.json --markdown docs/development/tk-07-token-benchmark.md
Remove-Item Env:\MCO_BENCH_TOKENIZER
```

After installation, the benchmark must check actual `encode(text)` outputs on a known string and reject a claimed tokenizer that produces invalid token ids or a non-array result. Verify that `node scripts/bench-tk07.mjs` can resolve the external module in that isolated directory. Do not insert a synthetic whitespace splitter or byte/4 heuristic to represent model tokens.

## 3. Metric accuracy and randomness

- Count the **exact actual returned output string** including all `[mco-ref:…]` text, not placeholder-normalised text. Quality failures credit no savings, bypasses credit zero, but raw candidate metrics stay auditable.
- `storeRef.authority` is random per stored reference; different 64-hex authorities can tokenize to different numbers of tokens even at the same byte length. The previous `--repeat 5` stability rule normalises the authority **only for hash comparison**. Never claim token counts are perfectly deterministic on this basis. Show token totals **per repeat**, median/min/max over repeats, and input token totals; label the variance source.
- For each group: fixtures, successful compressions, bypasses, quality failures, byte before/after/credited savings, token before/after/credited savings and percent, negative or zero-token-effect cases, worst case. Include the full 44-fixture denominator.
- Preserve provenance (manifest SHA-256, commit SHA, Node version, tokenizer id/version/encoding, platform). Never call provider APIs. Re-run on a second machine if available.
- Do not infer *real model billing or task-level context efficiency* from offline BPE counts alone. Explicitly distinguish token counts in the tool-result body from tokens in a complete chat request including wrappers.

## 4. CI / dependency status

GitHub Actions is currently blocked by account billing, not by demonstrated test failures. Never state 8/8 green on TK-07's current head. TK-07 can continue in a separate stacked Draft PR, but a final cross-platform release merge needs Windows/Linux/macOS × both Node versions to execute and pass. TK-06 PR #41 remains independently gated.

**No E5**, no new production dependencies, no TK-09, no agent integrations, no automatic merge or ticket closure.
