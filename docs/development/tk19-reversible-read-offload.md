# TK-19 / E2E-01 — Reversible read-result offloading in the production entry

Issue: [#56](https://github.com/mco-research/mco/issues/56) · Branch: `feat/tk19-reversible-read-offload` ·
Baseline: `1ffc5de` (installed bundle `0.0.0-1ffc5de`, OMP 19.4.1, Windows)

## Objective

One production-ready optimization path through the existing unified extension
(`packages/mco-adapter-omp/src/mco-extension.js`): large `read` tool results are
persisted in the existing `OriginalStore`, a deterministic head preview with a
verified store reference is published instead, and the original is returned
byte-identically by `mco_restore_original` — whole or by line range.

No second adapter, no second store, no second reference format.

## Why the old path compressed nothing

The unified entry reached zero successful compressions on the Windows corpus
(784 tool results, 1 174 289 bytes). The cause was structural, not a threshold:
the TK-11 patch boundary accepted only the exact OMP 18.18.6 `details` key set

```text
wallTimeNoticeEmitted, timeoutSeconds, wallTimeMs, trace
```

and replaced `details` wholesale with a redacted trace marker. OMP 19.4.1 sends
other shapes. Measured per tool in the corpus:

| Tool | Measured `details` keys (abridged) | Count |
| --- | --- | --- |
| `read` (file) | `displayContent, fileSize, meta, rowPrefixes, totalLines` | 21 |
| `read` (file, +) | adds `truncation`, `raw`, `summary` | 8 |
| `read` (url) | `kind, url, finalUrl, contentType, method, notes, truncated, meta` | 13 |
| `bash` | `cwd`, `access`, `timeoutSeconds, wallTimeMs, wallTimeNoticeEmitted, trace`, optional `exitCode`, `meta` | 567 |

The exact-key gate therefore rejected every event, and a wholesale `details`
replacement would have destroyed host metadata this code does not model
(`details.trace` alone carries the script/history, up to ~87 KB in the corpus).

## The host-compatible patch boundary

`patchOffloadResult()` in `packages/mco-adapter-omp/src/tk19-offload.js`:

1. validates the event is a single `text` block with a non-empty `toolCallId`;
2. requires this strategy's marker **and** a canonical bracketed reference;
3. refuses a candidate that carries a secret outside a redaction marker, or
   that the redactor would change (idempotence check);
4. refuses a candidate that is not strictly smaller in UTF-8 bytes;
5. walks `details` to a bounded depth (3) and replaces **only** a string value
   byte-identical to the replaced text — in practice
   `details.displayContent.text` — carrying every other key, array and object
   through by identity;
6. omits `details` from the patch entirely when nothing in it needs changing,
   so the host keeps its own object (OMP merges partial results: omitted fields
   preserve the current value).

Anything that cannot be walked safely — an accessor, a non-plain prototype, a
non-object — is not patched field by field. An accessor-backed or exotic
`details` yields a content-only patch or a refusal, never a rebuilt object.

Unknown or unsupported event shapes pass through unchanged.

## Execution path

```text
tool_result
  → eligibility + safety validation      inspectReadResult()
  → original persistence                 createCoreE2E(...).persistOriginal()
  → verified store reference             core re-reads its own write; formatStoreRef()
  → compact head preview                 buildOffloadPreview()
  → advantage + patch validation         hasOffloadAdvantage(), patchOffloadResult()
  → provider-visible reduced output      returned patch (OMP replaces content)
  → restore / bounded retrieval          mco_restore_original + resolveV1Slice()
```

The original is persisted **before** any content replacement, and the
reference is only published after the core's write path re-reads the bytes
under the same session-bound reference. A copy that no published frame names
is removed again, so the store never accumulates orphans.

### Eligibility (deterministic, no model in the loop)

| Rejection | Code |
| --- | --- |
| not the `read` tool | `MCO_OFFLOAD_TOOL_NOT_READ` |
| error result | `MCO_OFFLOAD_ERROR_RESULT` |
| no single text block / no text | `MCO_OFFLOAD_NO_TEXT` |
| below `v1.offload.minBytes` | `MCO_OFFLOAD_BELOW_MINIMUM_SIZE` |
| host already truncated the result | `MCO_OFFLOAD_HOST_TRUNCATED` |
| path is editable source code | `MCO_OFFLOAD_SOURCE_CODE` |
| prompt asks for full/verbatim content | `MCO_OFFLOAD_FULL_CONTENT_REQUESTED` |
| preview not worth a restore turn | `MCO_OFFLOAD_NO_ADVANTAGE` |
| secret refused at persist | `MCO_OFFLOAD_SECRET_REFUSED` |
| store write failed | `MCO_OFFLOAD_PERSIST_FAILED` |
| reference could not be formatted | `MCO_OFFLOAD_REFERENCE_UNVERIFIED` |
| patch boundary refused | `MCO_OFFLOAD_PATCH_REJECTED` |
| session not bound to a main agent | `MCO_OFFLOAD_SESSION_UNBOUND` |
| switch off | `MCO_OFFLOAD_DISABLED` |

Source files are excluded on purpose: a truncated preview of code that is about
to be edited is the one case where the loss plausibly causes a wrong edit. A
host-truncated result is excluded because storing the cut form and calling the
remainder restorable would be a false promise.

### The published preview

```text
<byte-exact head of the stored original, cut at a line boundary>
[mco-offload:v1 lines=1-<n>/<total> omitted=<k> bytes=<head>/<total> store=verified]
[mco-offload-info:v1 The remainder is stored and can be read with the
`mco_restore_original` tool using this reference and optional startLine/endLine.
Retrieve it before relying on content you cannot see here.]
[mco-offload-ref:v1 [mco-ref:<id>:<kind>:<size>:<session>:<authority>]]
```

The head is a verbatim prefix, so a reader can tell the preview is the original
and not a summary. `lines=1-n/total` and `omitted=k` keep line numbers
meaningful. The footer names the omitted range and the one way to get it.

## Restore

`mco_restore_original` is registered at **factory** time — OMP validates the
tool catalogue before any session event, so a tool registered later is never
advertised. Without the tool the strategy does not activate at all, so a
reversible marker can never name a reference that cannot resolve.

| Call | Returns |
| --- | --- |
| `{ reference }` | the whole stored original |
| `{ reference, startLine, endLine }` | exactly those stored lines (1-based) |
| `{ reference, offset, limit }` | exactly those stored bytes |
| `{ reference, chunkId }` | the stored chunk (`c<n>`) |

The token is decoded with the host's own strict decoder
(`parseOmpStoreRef`): the bare transcription shape is normalised, and a token
of another session, with a manipulated field, or out of range is refused before
the store is touched. Session isolation and the opaque authority live in the
existing store seam, not here.

## Configuration

`v1.offload.enabled` is the switch of **this strategy**:

```jsonc
{
  "v1": {
    "offload": { "enabled": true, "minBytes": 4096 }
  }
}
```

Environment: `MCO_V1_OFFLOAD_ENABLED`, `MCO_V1_OFFLOAD_MIN_BYTES`.

**`v1.enabled` is unchanged and inert for this entry.** The unified extension
has never consulted it, and turning it into a master switch here would silently
change every existing installation. The metrics record carries both
`config.enabled` and `config.legacyEnabled` so the effective state cannot be
read two ways; a documented migration would have to be a separate decision.

A disabled path registers no tool and returns `undefined` for every event:
the host's own result reaches the model byte for byte.

## Metrics

One `mco.offload-metrics/1` entry per session, written on `session_shutdown`
only when at least one event was observed. Counters only — no content, no path,
no prompt, no marker.

| Field | Meaning |
| --- | --- |
| `observed.events` | `tool_result` hook invocations seen by this strategy |
| `observed.unique` | distinct `toolCallId` values (per-strategy, not session-wide) |
| `eligible.results`, `eligible.bytes` | results that passed eligibility, and their UTF-8 bytes |
| `candidates` | previews built and worth publishing |
| `patches` | patches the host accepted |
| `bytes.original` | original bytes, summed over accepted patches |
| `bytes.transmitted` | preview bytes, summed over accepted patches (includes footer + reference) |
| `bytes.retrieved` | bytes returned by restore/retrieval |
| `restore.calls`, `restore.failures` | restore invocations and refusals |
| `failures.store`, `failures.patch` | store and patch failures |
| `rejections` | exclusive rejection code → count |
| `config` | `{ enabled, minBytes, legacyEnabled }` |

Per-strategy observations are **not** unique tool results: `mco.session-metrics/1`
keeps reporting its own per-strategy `observed`, and this record reports both
numbers side by side.

## Verification

### Targeted integration tests

`packages/mco-adapter-omp/test/tk19-offload.test.mjs` (16) and
`packages/mco-adapter-omp/test/tk19-host-shapes.test.mjs` (9):

- measured 19.4.1 read/url shapes, successful persist → preview → patch
- byte-identical whole restore and exact line-range restore
- disabled configuration registers nothing and alters nothing
- `v1.enabled` alone neither enables nor disables the path
- source file, host-truncated, error, tiny, non-`read` pass through with the
  measured code
- unknown host metadata carried through; accessor/exotic/cyclic `details`
  refused or left to the host
- secret refused; cross-session reference refused; malformed reference refused
- a result whose **stored** bytes differ from the inspected bytes is never
  published as reversible (the persist-path gate, not the preview)
- store-unavailable and write-failure paths fail open
- metrics reconcile original/transmitted/retrieved bytes
- session switch drops the previous session counters and store

### Offline corpus replay (byte-based)

`node scripts/tk19-offload-corpus-replay.mjs` against the 784-result corpus.
The replay drives the **real** persistence path — `createCoreE2E` over
`createRedactedStore`, `persistOriginal`, then a `restore` round-trip asserting
the reference returns the inspected bytes — so the reversibility refusal below
is measured where the live path decides it, and the footer sizes use the
store's own reference tokens. **Byte-based only; causal provider-cost savings
cannot be claimed from a replay.**

| Measure | Value |
| --- | --- |
| observed | 784 results / 1 174 289 B |
| eligible | 18 results / 249 292 B (21.2 % of tool bytes) |
| **reversibility refusals** | **1 result** — `redactTextForStore` changed it, so it is not republishable as reversible |
| published candidates | **17 results / 232 773 B** (from 18 eligible; the changed result is dropped) |
| gross saving | 192 104 B (82.5 % of published original bytes, 16.4 % of all tool bytes) |
| footer + reference overhead | 8 954 B total, 527 B mean per candidate |
| net, full retrieval 0 % / 25 % / 50 % / 100 % | +192 104 / +137 334 / +68 871 / −40 669 B |
| net, line-range retrieval 25 % / 50 % / 100 % | +185 901 / +178 148 / +165 742 B |

**Break-even, two units that must not be conflated:**

- *byte-weighted* (the meaningful one for a byte-reduction claim): full
  retrieval of **82.5 %** of the published original bytes
  (192 104 B saved ÷ 232 773 B published) is where the path goes net-zero.
  **This is an upper bound.** Each retrieval costs more than the bytes it
  returns — an extra provider request, the tool-call frame, and the assistant
  turn that asks for it — so additional retrieval request overhead **lowers**
  the break-even threshold: less of the original has to be retrieved before
  the extra requests have eaten the 192 104 B saving. The 82.5 % figure is
  therefore the best case, and the real threshold is below it.
- *by candidate count*: the scenario rows retrieve a share of **candidates**,
  and those candidates differ in size, so a count share is not a byte share.
  At 50 % of candidates (9/17) the retrieved bytes are 52.9 % of published
  bytes; the row prints both so neither is read as the other.
- *line-range retrieval*: at the measured 1 551 B per ranged retrieval, the
  gross saving would fund **123.9 retrievals** of the 17 published candidates
  (728.7 % by count), so a ranged-retrieval workload cannot consume the saving
  within this corpus. The 728.7 % is a ratio, not a share: it says the budget
  exceeds the candidate set, which is why every scenario row stays positive.

Rejections: 712 `TOOL_NOT_READ`, 32 `BELOW_MINIMUM_SIZE`, 11 `NO_TEXT`, 7
`FULL_CONTENT_REQUESTED`, 3 `HOST_TRUNCATED`, 1 `SECRET_REFUSED`, 1
`SOURCE_CODE`. None of the 17 published results was a source file,
host-truncated, or `raw:true`.

The 10 % gross target is met on eligible results (82.5 %) and on the whole
corpus only under the realistic line-range retrieval scenario (71.2 % even at
100 % retrieval). Under a worst-case assumption — every preview later retrieved
in full — the path is net-negative, which is the honest bound, not a defect:
a model that always ignores the reference pays for the preview.

### Native OMP 19.4.1 proof

`node scripts/tk19-offload-native-proof.mjs` builds the real bundle and drives
an isolated OMP 19.4.1 process against a loopback-only mock. The reference arm
runs the same prompt with **no** extension, so the "before" bytes are the host's
own read result, not the file on disk (OMP's `read` drops the trailing newline:
23 058 B file → 23 057 B tool result).

| Criterion | Result |
| --- | --- |
| provider-visible tool message smaller than the host original | **PASS** — 23 057 B → 2 544 B |
| preview carries the marker and a canonical reference on the wire | **PASS** |
| reference arm publishes no offload marker | **PASS** |
| restore returns the host original byte-identically | **PASS** — sha256 equal |
| metrics persisted and reconciling original / transmitted / retrieved | **PASS** — 23 057 / 2 544 / 23 057 B |
| no store or patch failures | **PASS** |

`RESULT: PASS` (19 checks, exit 0).

## Limitations and risks

- Only the `read` tool is offloaded. Arbitrary `bash`, semantic summarisation,
  context pruning and aggregation are deliberately out of scope.
- Editable source files are never offloaded — a correctness choice, not a
  tuning knob.
- A host-truncated result is never offloaded.
- Byte accounting, not tokens; no local tokenizer was applied.
- The store is purged at session shutdown; a reference used after purge is
  refused (correctly) and the model must re-read the file.
- The strategy is opt-in until the native proof passes on the target host.
- `details` is walked to depth 3. Duplicated originals buried deeper than that
  stay in `details`; they do not reach the model's context as tool text, but
  they do stay in the session record.
