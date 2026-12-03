# TK-06 — implementation report

Ticket: [Issue #19](https://github.com/mco-research/mco/issues/19) · PR:
[#41](https://github.com/mco-research/mco/pull/41) · Branch: `feat/tk-06-core-dispatcher`

Base: `ceedff0` (INTEG-01) · prior branch commit `be60120` (handoff only).

## What landed

| Module | Responsibility |
| --- | --- |
| `packages/mco-core/src/compression/contracts.js` | classes `L`/`R`, tool hints, byte helpers, session-bound ref validation, closed diagnostic taxonomy |
| `.../registry.js` | immutable registry, strict strategy admission, duplicate-id refusal, `I` refused |
| `.../dispatcher.js` | confidence evaluation, explicit total order (confidence ↓, registration ↑), unclassified as a result |
| `.../orchestration.js` | guard → dispatch → persist-confirm → compress → verify, fail-safe result shaping |
| `.../index.js` | internal barrel; re-exported from `src/index.js` with the export pin updated |

No concrete compressor, no store backend write, no adapter, no dependency.
`package.json` is unchanged; the lockfile graph stays empty.

## Acceptance criteria — evidence

| Criterion | Status | Evidence |
| --- | --- | --- |
| Store-write error ⇒ original, never a compressed result | **met** | `order: a failed acknowledgement never reaches the compressor`; `integration: a real store write failure bypasses to the original` |
| One proven behaviour per fail-safe trigger, always the unchanged original | **met** | trigger → test: strategy throws `result: a thrown strategy is contained…`; class mismatch `result: class mismatch, malformed or impossible results…` + `policy: when only a forbidden class recognises…`; round-trip `L: a round trip that is not byte-identical…`; store write `order: a failed acknowledgement…`; unclassifiable `dispatch: unclassifiable input is a result…`; protected `guard: disabled, protected roles, protection flags…`; too small `guard: a payload below minBytes bypasses…` |
| `kind: "error"` ⇒ original, not empty text | **met** | `result: kind "error" yields the original, never empty text` |
| A throwing compressor produces no outward exception | **met** | `result: a thrown compressor never escapes as an exception` |
| "Unclassifiable" is a result, no catch-all compressor | **met** | `dispatch: unclassifiable input…`; `dispatch: an empty registry yields the original`; the registry has no default strategy |
| `detect` returns a 0..1 confidence; tool hint is optimisation | **met** | `dispatcher: selects the highest confidence…`; `dispatcher: the tool hint is an optimisation, never truth`; `contracts: confidence…` |
| Core holds no OMP/Pi/Manifest/provider/model knowledge | **met** | `core boundary: the compression module imports only core-internal modules` (import whitelist, identifier scan on comment-stripped code, no clock/random/env) |
| Same input ⇒ identical bytes over many runs | **met** | `determinism: 100 runs…` (unit), `integration: determinism holds across 100 runs…` (real seam), `dispatcher: determinism over 100 runs…` |
| Diagnostics reveal no payload | **met** | `diagnostics: the sink receives content-free objects…`; sentinel assertions in the throw, decode, store-write and output-secret tests |
| R restoration reference is session-bound, valid and resolvable | **met** | `R: a confirmed session-bound reference is accepted…`; `R: a bare hash, a foreign session, a foreign authority or a missing placeholder is refused`; `R: a bare content id as the placeholder is refused…`; `R: a non-canonical or duplicated reference token is refused`; `integration: a reference cannot be resolved from another session` |
| Protected content and §5.5/§6.6 hold without a policy opt-out | **met** | `guarantees: the two unconditional rules have no policy switch`; `…output-secret tolerance is not expressible…`; `guarantees: a missing persistedText is not a confirmation` |
| Analyse mode measures without mutating (§8.1) | **met** | `analyze mode: classifies and measures without mutating or persisting`; payload-free `classification` assertion |

## Ordering contract, as implemented

```
guard (disabled · analyze · protected · boundary · patterns · too small · secret)
  → detect/dispatch (confidence, registration tie-break, policy class+id filter)
  → persistence gate (injected; must answer { ok: true, ref, persistedText })
  → strategy.compress
  → verify (kind · class · text · sizes · output secret · L round trip | R ref)
  → result
```

The persistence gate is the **only** storage dependency. Without one, every
eligible call bypasses with `MCO_COMPRESS_PERSISTENCE_REQUIRED` — there is no
switch that waives the requirement. That is the seam TK-09 fills; TK-06 writes
nothing.

## Design decisions worth reviewing

1. **`storeRef` and `storeRefToken` are part of `CompressInput` for class R.**
   §5.1 sketches only `text`/`toolHint`/`byteLength`, but a strategy cannot
   invent the store-issued opaque authority, and §5.3 (V1) prescribes exactly
   what the placeholder must carry. The orchestration hands both in and
   re-validates the result, so a strategy can neither forge nor widen it.
2. **One canonical, resolvable placeholder.** `formatStoreRef` renders
   `[mco-ref:<id>:<kind>:<size>:<session>:<authority>]`; `countStoreRefTokens`
   accepts exactly one such token and rejects any other `[mco-ref:` opener. A
   bare content id is refused — `OriginalStore.get({ id })` proves it resolves
   nothing (loss L3), and §5.3 requires all five fields.
3. **Verification compares against the *persisted* text.** The gate must answer
   `persistedText`; the L round trip is measured against it and the confirmed
   `ref.sizeBytes` must describe exactly those bytes. That is the only reading
   consistent with §5.3 decision 8.4 (the store redacts before the write, so a
   restore returns the redacted form). An acknowledgement without
   `persistedText` is not a confirmation.
4. **`kind: 'error'` is a result.** It bypasses with `MCO_COMPRESS_RESULT_ERROR`;
   the strategy's `reason` string is **not** propagated, because a reason is
   unconstrained text and could quote the payload.
5. **`protectedHits` is a rule-token channel.** Only identifier-shaped entries
   survive; a strategy cannot smuggle content through a field the core echoes.
6. **Policy filters run before selection.** A class or id the policy forbids can
   neither win nor trigger a storage write; the next allowed candidate takes
   over, and if none remains the call bypasses with `MCO_COMPRESS_CLASS_MISMATCH`
   (a strategy *did* recognise the content) instead of `UNCLASSIFIED`.
7. **Two guarantees are not configurable.** §5.5 step 3 and §6.6 have **no**
   policy key: an unknown key is refused at construction, so
   `requirePersistence:false` or `failOnOutputSecret:false` cannot even be
   expressed. A flag that disables a safety invariant is a bypass with extra
   steps.
8. **Both class vocabularies are accepted.** §9.4 writes
   `["lossless","reversible-lossy"]`; the core normalises to `L`/`R` via
   `normalizeReversibility`, so a validated `@mco/config` policy can be handed
   in unchanged. `irreversible` is refused in either vocabulary.
9. **Analyse mode measures.** §8.1 is "Analyse und Messung": the result carries
   a `classification` (candidate ids, confidences, the selected id, the tool
   hint) with **no** payload, while the body stays byte-identical and nothing is
   persisted.
10. **A non-string body is the single typed refusal.** It is a wiring error, not
    content: it cannot be "returned verbatim" and guessing a representation
    would invent a third result.

## Spec ambiguity, documented not silently resolved

§5.5 requires the original to be persisted before compression; §5.3/NF-12 say
the store persists **redacted** content; TK-06 may not write (TK-09 owns the
write). The compatible reading implemented here:

- the orchestration requires a **confirmed acknowledgement** before any
  strategy runs, in every mode except `analyze`;
- "confirmed" means `{ ok: true, ref, persistedText }` — an absent value, a
  resolved promise, `ok: false`, a malformed ref or a missing/mismatched
  `persistedText` are all failures;
- the redaction is the store's duty (the TK-05 seam already enforces it before
  the write); TK-06 neither sees nor performs it, but it validates the ref and
  measures the round trip against the form the store reports.

The L-class persistence question is therefore **not** a switch: §5.5 step 3 has
no class exception.

## Honest limitations

- **No production persistence gate.** The integration test wires the TK-05
  in-memory seam. Nothing here proves a real backend, and NC-2 (store ack) beyond
  the contract shape is TK-09's.
- **No real compressor.** All strategies in the tests are fixtures (reversal,
  sort-lines, placeholder summary). They prove the contract, not compression
  quality or token savings — and no token/cost claim is made anywhere.
- **Static boundary check is a heuristic.** It strips comments and scans for
  whole identifiers plus an import whitelist; it is not a type system.
- **Diagnostics are counted, not timed.** No latency or throughput claim.
- **CI observed on `c831be6`.** Run
  [43079901579](https://github.com/mco-research/mco/actions/runs/43079901579): all 8
  required rows green (windows-x64, linux-x64, macos-arm64, macos-x64 × Node
  22.23.4/24.22.2). Nightly rows were not triggered; they are signal-only.
- **Protected-content *implementation* (parsing rule files, `tools[]`, thinking
  blocks) is out of scope.** The core honours caller-supplied protection signals
  and policy patterns; detecting those regions belongs to another ticket.

## Review rounds (self-conducted, before CI)

An independent standards pass found one blocking defect and several judgement
calls; an independent spec pass then found four more. All fixes are in this
head:

| Finding | Resolution |
| --- | --- |
| An **async** `onDiagnostic` rejection escaped the `try/catch` and killed the host | `report()` attaches a rejection handler to a thenable; test `diagnostics: an async sink that rejects…` |
| `storeRef.sizeBytes` was validated against the **input** length, disabling compression under any length-changing redaction rule | the ref is validated for session + shape, then its `sizeBytes` must equal the byte length of the persisted form; test `L: the round trip is measured against the persisted (redacted) form` |
| `bytesEqual` was not byte-exact for lone surrogates (both encode to U+FFFD) | comparison is code-unit exact and stricter than the encoder; test `contracts: a reference may be validated without a size expectation` |
| Dispatch diagnostics were swallowed on the success path and never counted | detect failures are reported **once** before selection; test `diagnostics: a skipped detector reaches the sink and the counter…` |
| `protectedHits` was an unconstrained payload channel | only rule-identifier-shaped tokens survive; test `protectedHits is a rule-token channel…` |
| Dead API (`isAllowedReversibility`, `REVERSIBILITY_CLASSES`) and unreachable class re-check | deleted; registry admission and the pre-selection policy filter are the class gates |
| **An R result with the bare content id as its placeholder was accepted** although §5.3 (V1) requires id + kind + size + session + authority, and a bare hash resolves nothing (L3) | canonical `[mco-ref:…]` token; exactly one accepted, any other `[mco-ref:` opener refused; tests `R: a bare content id…`, `R: a non-canonical or duplicated reference token…` |
| `requirePersistence:false` / `failOnOutputSecret:false` could disable §5.5/§6.6 | both keys **removed**: an unknown key is refused at construction; tests `guarantees: the two unconditional rules have no policy switch`, `…output-secret tolerance is not expressible…` |
| The gate's documented answer omitted `persistedText`, so the L round trip compared input and stored lengths | `persistedText` is now required and must match `ref.sizeBytes`; test `guarantees: a missing persistedText is not a confirmation` |
| The policy vocabulary rejected the spec's own `lossless`/`reversible-lossy` (§9.4) | `normalizeReversibility` accepts both vocabularies; test `policy: the config vocabulary (§9.4) is accepted…` |
| Analyse mode never classified, so §8.1's measurement mode measured nothing | analyse mode now returns a payload-free `classification` (candidate ids, confidences, selection, hint); tests `analyze mode: classifies and measures…`, `…a guard short-circuit still reports the observation` |

Deliberately **not** adopted: a "result must be smaller" rule. §5.6's trigger
list is closed and does not contain it; the size claim belongs to the concrete
strategies (TK-07/TK-10) and the benchmark gates. `verify` checks that
`compressedBytes` matches the measured length, not that it is a saving.

### Review round 2 (PR #41 review)

An independent review of PR #41 found four defects in this head; adversarial
probing afterwards found two more — an open `protectedHits` channel and its
unbounded volume. All six are fixed, each with a negative regression test:

| Finding | Fix | Test |
| --- | --- | --- |
| P1: `verify()` read the strategy's result object directly, so a throwing getter or a Proxy trap escaped the public `compress()` | the candidate's fields are snapshotted once inside `try/catch`; any throw maps to the static `MCO_COMPRESS_RESULT_INVALID` and the verbatim original | `failsafe: a throwing result getter cannot make compress() reject` |
| P1/P2: the persistence ack validated the reference's shape but not its binding, so an id for other content passed | `ref.id` must equal `deriveStoreId(persistedText)` (and `ref.sizeBytes` its byte length); mismatch is `MCO_COMPRESS_PERSISTENCE_INVALID`, no strategy call | `persistence: an ack whose id names different content is not a confirmation`; positive case `persistence: the confirmed id is the hash of the persisted text, also when redaction changed it` |
| P2: an R result could relabel `kind` while carrying the canonical token | all five fields (id, kind, sizeBytes, sessionId, authority) are compared and exactly the confirmed ref is published | `R: a relabelled kind is refused even with the canonical placeholder token`; `R: the published storeRef is the confirmed reference, not the strategy copy` |
| P2: class L received `storeRef`/`storeRefToken` although the design reserves them for R | the capability is spread only when `reversibility === 'R'` | `input: class L receives no restore capability, class R receives the reference` |
| `protectedHits` was gated only by an identifier pattern, so it carried payload words, real `sk-` credentials and chunked reconstructions into a result that the same secret in `text` would have blocked (§5.1, §6.6) | the gate is membership in the closed `PROTECTED_RULE_TOKENS` set (§6.1–§6.8; the pattern remains a pre-filter), and every survivor is re-checked against the secret detector; dropped hits are never echoed or diagnosed | `output: protectedHits cannot carry payload or secrets`; `output: protectedHits is a closed rule vocabulary, not a place to smuggle payload` |
| `protectedHits` was unbounded — a strategy could echo 10,000 / 100,000 / 1,000,000 legal tokens (1M → 13 MB result, ~7.6 s event-loop block) from a fixed input | the input work is capped by the frozen `MAX_PROTECTED_HITS = 64` contract, checked on `length` **before** any element access: an oversized array is a fail-safe `MCO_COMPRESS_RESULT_INVALID` with the byte-identical original, never traversed, copied or echoed. The closed vocabulary still bounds the **output** (dedupe with first-occurrence order, ≤ 14 entries) | `output: an oversized protectedHits array is rejected before any element is read` (zero index reads through a throwing Proxy, plain-array and `length === cap` / `cap + 1` boundaries) |

The content id is now the sha256 of the **confirmed** persisted text, computed
with the existing `deriveStoreId` from `src/store/ref.js` — one definition, no
second hashing implementation and no `node:crypto` import in the compression
module. Test fixtures derive ids from their persisted text instead of
fabricating `'a'.repeat(64)`.

Limitations, stated as limits rather than guarantees:

- The persistence binding covers the *acknowledged* reference: `ref.id` must
  equal the sha256 of the persisted text the gate reports. The physical restore
  guarantee (backend read returns those bytes) remains TK-09's
  `OriginalStore.get` contract.
- A strategy that never settles cannot be bounded here. `compress()` never
  *rejects*, but a non-terminating thenable or an `async` `compress` that never
  returns never settles either; a timer would be a clock dependency in a
  deterministic core, so execution timeouts belong to the caller/adapter.
- Protected-content **detection** (which lines are a stack trace, a test
  failure, a diff hunk) is caller and concrete-strategy territory (TK-07/TK-10).
  The core only enforces the closed vocabulary of the labels a strategy may
  report.

## Verification

Local, on the code head that carries the `protectedHits` input bound (the last
commit that touches code or tests; a docs-only commit after it changes no
count):

```
npm test        → 500 tests, 500 pass, 0 fail
npm run guard   → deps OK (0 external), toolchain OK (63 files), CI matrix in sync (8 required + 3 nightly)
node scripts/verify.mjs → 23 test files across 5 packages, 500 passed
```

TK-06 specific: 78 new tests in
`packages/mco-core/test/compression.test.mjs` (14),
`compression-failsafe.test.mjs` (56) and `compression-integration.test.mjs` (8).

**CI status.** Every run after `ce19ae7` failed before its first step with the
GitHub annotation *"The job was not started because recent account payments
have failed or your spending limit needs to be increased. Please check the
'Billing & plans' section in your settings"*. The same workflow was 8/8 green
on `ce19ae7` (run
[43081990940](https://github.com/mco-research/mco/actions/runs/43081990940)). No green
CI is claimed for any post-`ce19ae7` head.
