# SEC #49 / SEC #50 — Fix, Evidence and Handover

Status: **READY FOR INDEPENDENT REVIEW** (no merge, no release approval, no E5).

Scope: Draft PR #47 (`security/issue-46-escaped-json-keys`) and Draft PR #48
(`test/issue-46-stacked-security`). PR #42/#43, PR #45, the TK-07 branches, the
frozen cohorts (76 / 89 / 1.475 bodies), the Phase-3 manifest hash and the
Sample-B expectation (17/18) were not touched.

| Branch | Before | After | Commit |
|---|---|---|---|
| PR #47 | `dc92d9f` | `3fcfb9a` | `3fcfb9a` |
| PR #48 | `2de80a5` | `98ee222` | `04a5a44` (fix) + `98ee222` (test path) |

Both PRs are still **Draft**; both HEADs were pushed and match the remotes.

---

## 1. Reproduction of the original defects

Executed against `dc92d9f` before any change.

### SEC #49 — literal sensitive name with a container value

```text
input                                  containsSecret   detectMatches   redactText.redacted
{"password":{"nested":"12345678"}}     false            []              false
{"pass\u0077ord":{"nested":"12345678"}} true            [atom 17..18]   true
```

`redactText` returned the input byte-identically with `jsonValidity:"preserved"`,
and a real `createRedactedStore({mode:'apply', backend:createMemoryBackend()})`
`put` returned a **successful ref** while the backend held
`{"password":{"nested":"12345678"}}`. `createSafePreview` echoed the full secret,
`redactBytesForStore` passed it through, and `createMetaSanitizer` did not reject
the document. Confirmed P1: detection failure → persistence of the raw secret.

Baseline test that pinned this as a "known detection gap":
`escaped-json-json-integrity.test.mjs`, "container values are replaced wholesale
and stay valid".

### SEC #50 — typed refusal swallowed by the string store path

Deterministic fixture (valid JSON, forced refusal):

```js
input   = '{"a":"x","b":2}'
pattern = { id:'sec50-straddle', pattern:'x","b', group:0 }
redactText(input, [pattern]) -> { jsonValidity:'refused', text:'', redacted:true }
```

`createRedactedStore(...).put(input, meta)` **succeeded**, returned a ref, wrote a
content object with zero bytes (`e3b0c442…`) plus a journal entry. The refusal was
silently degraded into an empty write.

The old test used `if (result.jsonValidity === 'refused') … else PASS`, so it
proved nothing about the store.

## 2. Root cause and security impact

**SEC #49.** `buildStructuredPairPattern`'s opaque branch stops at `"` and `,`,
so a `{`/`[` value behind a literal name could not match. The `\uXXXX` rule had a
container branch, hence the spelling-dependent asymmetry. Detection, the
compressor guard (`containsSecret`), the preview and the metadata channel all
use the same catalogue, so one gap disabled every channel at once.

A second, related defect was found while reproducing: on inputs where the scanner
has no structural answer (prose, over-budget), the escaped container rule replaced
only the opening `{` and left the container body intact:

```text
log: {"pass\u0077ord":{"nested":"12345678"}} trailing
-> log: {"pass\u0077ord":[REDACTED:…]"nested":"12345678"}} trailing   (secret still present)
```

**SEC #50.** `integration.js` used `redaction.redact(content).text`. Reading
`.text` cannot distinguish "nothing to redact" from "refused"; both give an empty
string for the refusal case, and the seam accepts a zero-length value.

Impact: a credential in a container behind a literal JSON key reached durable
storage unredacted, and was echoed by the preview channel — a direct NF-12
violation. SEC #50 was an integrity/fail-closed violation, not a leak.

## 3. Implemented correction

### Files (both branches unless noted)

| File | Change |
|---|---|
| `packages/mco-core/src/redaction/patterns.js` | New `json-secret-container-pair` (literal names, `{`/`[` value, captures the opening delimiter only). Escaped atom rule split into `escaped-json-secret-name-container` and `-atom`. Container rules carry `requiresStructure: true`. |
| `packages/mco-core/src/redaction/detect.js` | `requiresStructure` is carried through `normalizePattern` into each `DetectionMatch`, so the detection result *states* that a hit is unsafe until widened. |
| `packages/mco-core/src/redaction/redact.js` | Refuses (`jsonValidity:'refused'`, `text:''`) when a `requiresStructure` hit could not be widened. Valid JSON the scanner declined to analyse is re-parsed before being returned; unproven ⇒ refused. |
| `packages/mco-core/src/integration.js` | String store path uses `redactTextForStore` — the byte path's existing contract — instead of `.text`. |
| `packages/mco-core/test/sec49-sec50-container-refusal.test.mjs` | New, 15 adversarial cases (PR #47, #48). |
| `packages/mco-core/test/escaped-json-json-integrity.test.mjs` | The "known detection gap" assertion now asserts the fixed contract. |
| `packages/mco-core/test/sec49-sec50-stacked-e2e.test.mjs` | New, 7 `core.compress()` E2E cases (PR #48 only). |
| `packages/mco-core/test/redaction-dependency-context.test.mjs` | Platform-independent module path (PR #48 only). |

### Design decisions

- **One JSON interpretation.** The catalogue only *detects*; where a container
  ends is decided by the existing bounded scanner (`json-structure.js`). No second
  parser, so detection and replacement cannot disagree.
- **Fail closed on no structural answer.** A container hit that cannot be widened
  refuses instead of deleting the lone `{`. This is what closes the prose leak
  above and keeps "valid JSON in ⇒ valid JSON out or typed refusal" true for
  over-budget documents (issue #49 acceptance item 4).
- **No policy relaxation.** No dependency-context exemption, no SemVer/numeric
  whitelist, no new dependency, no lockfile change. The retained
  `{"dependencies":{"cookie":"^0.7.1"}}` false positive is unchanged and pinned.

## 4. Negative tests fail before the fix, pass after

Verbatim pre-fix result of the new file at `dc92d9f` — `src/` checked out from
`dc92d9f`, tests from the fixed tree — 8 of 15 fail:

```text
✖ sec49: a literal sensitive name with a container value is detected like the escaped spelling
✖ sec49: the container value is replaced wholesale and the document stays valid JSON
✖ sec49: the bounded scanner still owns the replacement span (no second JSON interpretation)
✖ sec49: bytes, preview, reusable redactor and metadata channel agree with detection
✖ sec49: a real apply-mode store never persists the container secret
✖ sec49: oversized or too-deep JSON fails closed instead of redacting a fragment
✖ sec50: apply-mode put rejects a refused string without writing anything
✖ sec50: the refusal never degrades into an empty or original-content write
ℹ tests 15   pass 7   fail 8
```

The 7 pre-fix passes are the deliberate controls and the cases that were already
correct at `dc92d9f`:

```text
✔ sec49: key and value being identical keeps the exact capture offset
✔ sec49: harmless dependency metadata is still not redacted
✔ sec49: a numeric or boolean value stays valid JSON or is typed-refused
✔ sec50: the forced-refusal fixture really produces a typed refusal
✔ sec50: apply-mode put rejects a refused byte payload without writing anything
✔ sec50: a non-refused custom-pattern put still succeeds and redacts
✔ sec50: the store refusal and the direct store-redaction helper agree
```

And the pre-existing SEC #46 suite, with only the SEC #49 assertion updated:

```text
✖ json-integrity: container values are replaced wholesale and stay valid
ℹ tests 13   pass 12   fail 1
```

Two of the 8 are SEC #50 tests that fail on the *string* path only, which is
exactly the asymmetry issue #50 reports: the byte path already refused.

Post-fix: 15/15. `sec50: the forced-refusal fixture really produces a typed
refusal` asserts `jsonValidity === 'refused'` unconditionally — no conditional
pass path remains.

## 5. Real E2E results

**Store (apply mode, `createMemoryBackend`, backend bytes inspected):** for literal
and escaped names × object/array/duplicate/deep fixtures — one content object, no
entry (journal included) contains the synthetic secret, stored JSON parses, `get`
round-trips.

**Preview:** `redacted: true`, no secret in `preview` nor in `JSON.stringify(result)`.

**Bytes:** `redactBytesForStore` output parses and holds no secret.

**Metadata:** `createMetaSanitizer` rejects every container fixture.

**`core.compress()` (PR #48, real TK-07 set A):** every container secret yields

```js
result.status === 'original'
result.reason === 'MCO_COMPRESS_SECRET'   // explicitly not UNCLASSIFIED
result.text === originalInput
persistCalls.length === 0
backend.list() deep-equal []
```

Forced refusal: `status:'original'`, no persistence attempt, no content object.
Harmless 40-row JSON array still compresses via `json-array` with exactly one
persistence call. Q1 (no e-mail/token/PEM shape), Q2 (40/40 `"index"` rows kept),
Q3 (strictly smaller, declared strategy) are asserted on the produced result.

## 6. Test counts per branch and platform

| Platform | Node | PR #47 `npm test` | PR #48 `npm test` | verify | guard |
|---|---|---|---|---|---|
| Windows | 24.18.0 | 459/459 | 629/629 | OK | OK |
| Windows | 22.23.4 | 459/459 | 629/629 | OK | OK (both) |
| Linux (Ubuntu 24.04, native clone) | 24.18.0 | 459/459 | 629/629 | OK (both) | OK (both) |
| Linux (Ubuntu 24.04, native clone) | 22.23.4 | 459/459 | 629/629 | OK (both) | OK (both) |
| macOS | — | **BLOCKED** | **BLOCKED** | — | — |

PR #47 additionally: 54/54 across the SEC #46/#49/#50 focused files.
PR #48 additionally: 49/49 across the same focused files plus the stacked E2E suite.
PR #48's stacked suite (`sec49-sec50-stacked-e2e.test.mjs`) is 7/7.

Pinned baseline `2de80a5` on Linux/Node 24 in a native clone: 607 tests,
606 pass, **1 fail** (`issue-44: no detection module imports the analysis
helper`, ENOENT from a hardcoded `\`). Baseline errors are **not** counted as PASS.

## 7. Linux regressions — root causes

1. **`redaction-dependency-context.test.mjs:292`** — real test bug:
   `${root}${relative.replaceAll('/', '\\')}` produced
   `…/src/redaction\detect.js`. On Windows that resolves; on POSIX it is a
   literal backslash in a filename ⇒ ENOENT. This made the security gate
   *silently unusable* on Linux, and it also surfaced through `verify.mjs` as
   `not ok 188`. Fixed with `new URL(relative, root)`. Reproduced at `2de80a5`.
2. **`tk07-benchmark-gates.test.mjs:580`** — reported as a second Linux failure,
   but in a WSL-mounted worktree it is a **git-worktree artifact**, not a product
   or test bug: `payloadTargetProblem('.tk07-debug')` shells out to
   `git check-ignore`, which fails with
   `fatal: not a git repository: …/C:/MCO/.git/worktrees/MCO-sec46-48` because
   `/mnt/c` worktrees store an absolute Windows gitdir. In a native Linux clone
   the test passes unchanged. Not marked PASS on the WSL mount; verified PASS on
   the native clone.
3. **TK-07 log-build fixture "FAILED — 1 fixture(s) failed a quality gate"** that
   looked like a verifier failure is **expected output of a passing test**
   (`Q-fail: every gate failure makes the benchmark fail with a nonzero exit`
   deliberately forces a Q3 failure). It is log text from a green test, not a
   failing test, and not a product defect. `scripts/build-tk07-fixtures.mjs` was
   deliberately **not** run: it rewrites the frozen corpus and the Phase-3
   manifest.

No Q1/Q2/Q3 assertion was weakened; the only test edits are the path join and the
SEC #49 contract assertion that the fix invalidates by design.

## 8. False-positive check

- `{"name":"left-pad","version":"1.2.1","dependencies":{"left-pad":"1.2.1"}}`,
  `{"scripts":{…},"private":true}`, `{"author":…,"license":…}` — no detection, byte-identical output.
- The Issue #44 retained false positive `{"dependencies":{"cookie":"^0.7.1"}}` is
  **still** a hit (strict policy unchanged) and still redacts only the version string.
- The new literal container rule requires a quoted sensitive name, a `:` and an
  immediate `{`/`[`; prose mentions (`The authorization header is required…`) and
  `password: {"a":1}` (unquoted key) are untouched.
- `{"note":"{\"a\":1}"}` (a container *inside a string*) is not promoted.

Net effect: no new false positives observed; the previously-missed true positives
are now covered.

## 9. Open security risks

1. **Over-budget validity ceiling.** Documents larger than 8 MiB cannot be
   re-verified; a JSON-shaped one is refused rather than returned (`refused`,
   empty text). Deliberate, documented fail-closed, but a behavioural limit.
2. **Container detection is key-spelling-complete, not semantics-complete.** A
   sensitive value behind an *arbitrarily* obfuscated key (e.g. `"pass\u0077\u006frd"`
   with mixed escapes is covered, but a key split across JSON-escape and exotic
   Unicode normalisation is not). No claim of exhaustive detection.
3. **`json-dependency-context.js` still exists** as an analysis-only helper; a test
   pins that no detection module imports it.
4. **macOS unverified.** WSL-on-`/mnt/c` is not evidence; only the native Linux
   clone is.
5. **Independent human security review outstanding** — this report is the agent's
   evidence, not an approval.

## 10. Einstufung

**READY FOR INDEPENDENT REVIEW.**

Reasons: both defects reproduced, a failing-then-passing negative test exists for
each, the fix has no policy relaxation, real store/preview/byte/compression paths
are proven secret-free, and all executable gates are green on Windows Node 22/24
and Linux Node 22/24. Remaining blockers are non-code: macOS and independent
human review. PRs stay Draft; no merge, release, issue closure or E5 approval is
implied.
