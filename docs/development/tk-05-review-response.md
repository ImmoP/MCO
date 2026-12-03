# TK-05 review response

Response to the security review that rejected PR #34 (`feat/tk-05-store-redaction`).
Per finding: **status** (confirmed / refuted), **root cause**, **implemented fix**, **tests that
prove it**, **remaining risk**. The architecture trade-offs that used to be open are **decided**:
the binding T1/T2/T5/T6 decision of 2026-11-11 is recorded in its own section below, and the
implementation lives on `feat/tk-05-session-isolation` (PR #37).

**Published state.** Four stacked pull requests, all pushed. Each PR's head SHA, run IDs and
check list live in that PR — deliberately not pinned here, because every further commit to a head
would make an embedded SHA and a run ID false. The structural facts:

| Ref | PR | Base | Content |
| --- | --- | --- | --- |
| `feat/tk-03-explicit-id` | #35 | `feat/tk-03-store-backends` (`c13e77a`, PR #32) | TK-03's optional explicit id as **one additive commit** — nothing else |
| `feat/tk-05-store-redaction` | #34 | `main` (`9434304`) | TK-05 plus the review fixes F1, F3, F4, F5, F6 and the executable backend contract (memory double only, **no TK-03 import**) |
| `feat/tk-05-tk-03-stack` | #36 | `feat/tk-03-explicit-id` (#35 → #32) | the adapter, the conformance suite over the real backends, the joined end-to-end evidence, and the doc sections |
| `feat/tk-05-session-isolation` | #37 | `feat/tk-05-tk-03-stack` (#36) | the binding T1/T2/T5/T6 decision: session-bound refs and storage keys, journal `version: 2`, enforced single writer, the real-backend isolation matrix |

`feat/tk-05-review-fixes` was the local build branch for the TK-05 line. It still exists on the
remote at `aca6973`, but it is **not referenced by any PR**: it is a duplicate of
`feat/tk-05-store-redaction` at the commit before the final documentation commit, and it should be
treated as a leftover, not as a fourth branch to review. PR #34's head is
`feat/tk-05-store-redaction`, which carries the security fixes and the contract.

Verification — **8/8 required CI jobs green on #34, #35, #36 and #37** (Windows x64, Linux x64,
macOS ARM64, macOS x64; Node 22.23.4 and 24.22.2; nightly rows gated and not counted). Most
recently: the round-2 head `4d6549a` in
[run 43044852753](https://github.com/mco-research/mco/actions/runs/43044852753), and the round-3 code head
`5bb6ec2` in [run 43049080467](https://github.com/mco-research/mco/actions/runs/43049080467). Locally, on
Node 24.18.0 / Windows x64:

| Command | Result |
| --- | --- |
| `npm test` | **pass** — 90 on #35, 205 on #34, 274 on #36, **363 on #37** (40 are the round-2 and 9 the round-3 security regressions) |
| `node scripts/verify.mjs` | **pass** — 10 / 13 / 15 / **18** test files, 0 failed, on #35 / #34 / #36 / #37 resp. |
| `npm run guard` | **pass** on all four — deps OK (5 packages, 0 external lockfile packages), toolchain OK (24 / 43 / 47 / **51** files scanned, no API above the Node v22.23.4 floor), CI matrix in sync (8 required + 3 nightly jobs) |

---

## F1 — Redaction must be enforced

**Status: confirmed.** The finding is accurate and the defect is worse than "a caller can forget":
the unsafe value was the *default path*.

**Root cause.** `createOriginalStore()` defaulted `mode` to `STORE_MODES.APPLY` and `redactor` to
`(content) => content`. The safety property was therefore opt-in: a caller who wrote
`createOriginalStore({ backend })` got a store that persisted raw secrets, and the test suite even
asserted that behaviour ("the default redactor is a pass-through"). `createRedactedStore` spread the
caller's options **before** `redactor`, so `{ redactor: x => x }` overrode the real redactor.

**Implemented fix.**

1. **The default mode is `STORE_MODES.ANALYZE`**, which persists nothing (`put` throws
   `StoreBypassError`, and `start`/`purge`/`expire`/`get` write no journal either).
2. **Apply mode requires both hooks.** `createOriginalStore({ mode: 'apply' })` without a
   `redactor` function, or without a `sanitizeMeta` function, throws
   `StoreRedactionRequiredError` (`code: 'MCO_STORE_REDACTION_REQUIRED'`) **at construction**,
   before any backend call. The message is static; `missing` names the absent options. A
   non-function is treated as absent.
3. `src/store/` still imports nothing from `src/redaction/` — the enforcement is injection-based,
   so decision A is intact. A test reads every file in `src/store/` and asserts it.
4. `createRedactedStore` installs its own `redactor` (a **strict** `createRedactor`) and its own
   `sanitizeMeta` **after** the spread, and throws a `TypeError` when the caller supplies either.
   Explicit refusal rather than silent ignoring: a wiring mistake must be visible.

**Tests.** `packages/mco-core/test/store.test.mjs`:
*F1a — an apply store without a redactor is refused at construction* (also covers a non-function and
a partially wired store), *F1b — no bytes reach the backend when the redactor is missing* (a
counting backend proves zero writes), *F1e — a raw secret passed to a properly wired store never
reaches the backend*, *the analyse mode is the default and writes nothing (F1)*, *there is no
pass-through default*, *src/store/ imports nothing from src/redaction/*.
`packages/mco-core/test/integration.test.mjs`: *F1c — createRedactedStore cannot be unwired by a
caller-supplied redactor*, *F1d — through createRedactedStore the analyse mode is still the default*.

**Remaining risk.** Enforcement is only as good as the factory a caller uses: nothing stops an
integrator from calling `createOriginalStore` directly with a deliberately wrong `redactor`. That is
now an explicit act with two required hooks, not a default — the seam cannot distinguish a correct
redactor from `x => x` without importing the redaction module (which decision A forbids). The
mitigation is that the product path is `createRedactedStore`, and it cannot be bypassed from the
outside.

---

## F2 — backend contract (now implemented, in a stacked change)

**Status: implemented.** The original response deferred F2 because the TK-05 line must not
re-implement TK-03's backends. That reasoning was right about *where* the code belongs and wrong
about *whether* the contract could stay prose: a backend contract that lives only in a typedef is
enforced by nothing, and the seam accepted any object with the three method names.

The contract is now executable **in TK-05** (`packages/mco-core/src/store/contract.js`) and the
adapters are added **on top of TK-03** in a stacked change. What lives where:

| Piece | Branch | Why there |
| --- | --- | --- |
| `STORE_BACKEND_METHODS`, `STORE_BACKEND_OPTIONAL_METHODS`, `BACKEND_CONTRACT_REQUIREMENTS`, `assertStoreBackend`, `STORE_JOURNAL_ID`, `JOURNAL_CONTRACT` | `feat/tk-05-store-redaction` (#34) | It is the seam's contract; it needs no concrete backend. |
| `StoreContractError` in `src/store/errors.js` | `feat/tk-05-store-redaction` (#34) | One error hierarchy, one class (see below). |
| Seam-level `assertStoreBackend(backend)` at construction | `feat/tk-05-store-redaction` (#34) | A malformed backend fails where it is wired, not on the first lost original. |
| `src/store/backends/tk03.js` (adapter over `put`/`get`/`delete`) | `feat/tk-05-tk-03-stack` (#36) | It translates a *specific* backend vocabulary; the seam must not import a storage module. |
| Conformance suite over `FileOriginalStore` / `SqliteOriginalStore` | `feat/tk-05-tk-03-stack` (#36) | It needs the real backends. |
| Explicit id in `put(content, meta, {id, isReservedId})` | `feat/tk-03-explicit-id` (#35) | It is TK-03's API, so it is a child of `c13e77a` — PR #32 keeps its history. |

See `docs/development/tk-05-backend-contract.md` (added by **PR #36**, which is where the
adapter and the real backends live) for the contract itself, the requirement map, and the
explicit-id rule; §9 there describes the final stack. This branch carries the contract and the
conformance suite over the in-memory double only.

### The two duplicated names (the actual integration hazard)

The two lines of work had each introduced a binding under the same name. That is not a merge
conflict `git` can see — both compile, both pass their own suites, and the failure only appears when
the two are loaded together (`SyntaxError: Duplicate export of 'StoreContractError'`) or when a
caller catches the wrong class.

1. **`StoreContractError`.** `src/store/errors.js` now owns **the only** class of that name, and it
   extends `StoreError`, so `instanceof StoreError` holds for a contract violation like for every
   other seam error. `src/store/contract.js` imports and re-exports it; it does not define one. The
   properties the adapter and the suite rely on (`code`, `method`, `field`,
   `returnedIdWellFormed`) are preserved by the unified constructor, and the taxonomy code
   `MCO_STORE_CONTRACT` is the default when a caller constructs one with no details.
2. **The reserved id.** There is exactly **one** derivation, in `contract.js`:
   `STORE_JOURNAL_ID = sha256('mco:originals:journal:v1')` =
   `2d61ca945ef6abfb3bdf248de8717a364c395e55a589eb570ca80daaace1dca5`. `journal.js` re-exports it as
   `JOURNAL_ID` (and `JOURNAL_DOMAIN` from `STORE_JOURNAL_DOMAIN`) for the seam and its existing
   tests. The direction is deliberate: the reserved id is a fact about the **contract** — the one id
   outside the content namespace, the one an adapter has to be told about — so `contract.js` must not
   depend on the journal's document shape. A test asserts the exact value and the identity of the
   two bindings.

### Seam-level validation

`createOriginalStore` calls `assertStoreBackend` on the injected backend **in both modes**. Analyse
mode writes nothing, so the check is not strictly required for it — but the check is synchronous,
content-free and side-effect free, and a caller who builds an analyse store today and an apply store
tomorrow would otherwise carry the same invalid object along. `null` is validated rather than
replaced by the default (previously `??` silently substituted the in-memory double, which turned a
wiring mistake into a store that looks healthy and loses everything on exit).

### Tests

`packages/mco-core/test/store-contract.test.mjs` (TK-05 branch, memory double only):
*the contract exposes three required methods and two optional ones*, *the contract surface names no
storage type*, *assertStoreBackend accepts a complete backend and returns it unchanged*,
*assertStoreBackend rejects every malformed shape with its documented code*, the three round-trip
tests, *read of an unknown id returns undefined and nothing else*, *remove of an unknown id is a
no-op*, *remove makes read return undefined*, *an error from write, read or remove reaches the caller
unchanged*, *write passes only allowlisted metadata to the backend*, *the journal round-trips as an
ordinary entry under its reserved id*, *the reserved id has exactly one definition, and its value is
fixed*, *there is exactly one StoreContractError class in the package*, *every documented contract
requirement is covered by a test or explicitly deferred*.

`packages/mco-core/test/store.test.mjs`: *F2 — a malformed backend is refused at construction, in
every mode* (six malformed shapes × both modes, then proves construction performs no backend call),
*F2 — one reserved id: journal.js re-exports the contract derivation*, *F2 — list is optional: a
backend without it still purges after a restart*.

The stacked branch adds the same requirement set over the real backends
(`store-contract.test.mjs` with the `FileOriginalStore`/`SqliteOriginalStore` specs) and the joined
path end to end (`store-integration.test.mjs`).

**Remaining risk.** `assertStoreBackend` checks shape, not behaviour: a backend whose `read`
returns the wrong type still passes construction. That is unavoidable without a live probe (which
would issue a real write), so the behavioural requirements stay in the conformance suite, and the
seam reduces a behavioural violation to the closed diagnostics taxonomy at run time (L2/L4) rather
than trusting it.

---

## F3 — Metadata and error channels

**Status: confirmed on both halves.** Confirmed for secrets *inside* allowlisted fields, and
confirmed for `describeError()` putting raw backend text into durable loss markings. Two further
instances of the same class were found and fixed while implementing it: the **unknown metadata key
names** were echoed in a `TypeError`, and a caller-supplied **`ref.kind` was echoed** into every
loss marking.

**Root cause.** The allowlist constrained *which* fields exist, not *what they contain*. Every
persisted string was a free-form passthrough. Separately, `describeError(error)` returned
`error.message`, and the seam copied that into `lost.detail`, a durable, caller-visible and
log-bound field — so a backend that included a value in its error text leaked it.

**Implemented fix.**

*Layer 1 — seam-side closed shapes (`src/store/meta.js`, no redaction import).* `META_FIELD_RULES`
bounds every persisted string:

| Field | Max length | Shape | Example accepted |
| --- | --- | --- | --- |
| `kind` | 64 | `[A-Za-z0-9._:-]+` | `tool-result`, `mco.restore:` |
| `toolName` | 64 | `[A-Za-z0-9._:-]+` | `bash`, `read_file` |
| `toolCallId` | 128 | `[A-Za-z0-9._:-]+` | `call_0:1` |
| `sessionId` | 128 | `[A-Za-z0-9._:-]+` | `session-tk05` |
| `createdAt` | 24 | `YYYY-MM-DDTHH:MM:SS.sssZ` **and** must re-serialise to itself | `2026-11-10T00:00:00.000Z` |

A violation throws `StoreMetaError` (`MCO_STORE_META_INVALID`) carrying `field` only — never the
value. No control character, newline, quote or non-ASCII byte can reach the backend through the
metadata channel.

*Layer 2 — injected detector (`sanitizeMeta`).* A shape cannot tell a 40-character `sessionId` from
a 40-character token, so apply mode also **requires** an injected hook. `createRedactedStore`
supplies one built from the same strict pattern catalogue, so `extraPatterns` protect metadata too.
A hit throws `StoreMetaSecretError` (`MCO_STORE_META_SECRET`) naming the field and **rejects the
whole `put`** — the metadata is never rewritten.

*Error channel — a closed taxonomy (`src/store/errors.js`).* `STORE_DIAGNOSTICS` is a frozen,
exported map of codes to static messages: `MCO_STORE_UNREADABLE`, `MCO_STORE_DELETE_FAILED`,
`MCO_STORE_WRITE_FAILED`, `MCO_STORE_JOURNAL_READ_FAILED`, `MCO_STORE_JOURNAL_WRITE_FAILED`,
`MCO_STORE_CONTRACT`, `MCO_STORE_SIZE`, `MCO_STORE_BYPASS`, `MCO_STORE_META_INVALID`,
`MCO_STORE_META_SECRET`, `MCO_STORE_REDACTION_REQUIRED`, `MCO_STORE_REDACTION_FAILED`,
`MCO_STORE_RESERVED_ID`, `MCO_STORE_MISSING`, `MCO_STORE_UNKNOWN_REF`, `MCO_STORE_MISMATCH`.
`describeError()` is gone. A caught backend error contributes at most `backendCode`, and only when
its `code`/`name` matches `^[A-Z][A-Z0-9_]{0,31}$` — the message and stack are discarded unread.
Loss markings carry `{ code, reason, lost, lostAt, diagnostic: { code, message }, detail }`, where
`detail` is the static message (kept for shape compatibility).

*Preview channel (`src/redaction/preview.js`).* The acceptance doc previously called criterion 12's
preview half "architectural, untested". It is now a tested surface: `createSafePreview(content,
{ maxLength = 200 })` → `{ preview, redacted, truncated, redactionCount, patternIds }`. **Redact
first, truncate second** — truncating first would cut a secret and hide the remainder from the
detector. Bounded by code points (never splits a surrogate pair), never throws, and returns a static
placeholder for non-content values rather than echoing `String(object)`.

*Caller-supplied strings.* A loss marking now carries the `kind` the store **recorded**, never
`ref.kind`. An unknown metadata key is reported by **count** (`error.fields`), not by name.

**Tests.** `store.test.mjs`: *F3 — a secret in any persisted metadata field is refused, and nothing
is written* (all three fields, plus the shape path, plus "backend still empty"),
*F3 — the persisted metadata shapes are closed and documented* (six malformed shapes rejected, five
real adapter shapes accepted), *F3 — a backend error message carrying a secret never reaches a
caller* (`read`, `remove`, `write`; asserts absence from the result, from `stats()`, from
`losses.markings` and from `error.stack`), *F3 — the diagnostic taxonomy is closed and enumerable*,
*F3 — a caller-supplied ref.kind is never echoed into a loss marking*.
`integration.test.mjs`: *F3 — createRedactedStore refuses metadata that still contains a secret*,
*F3 — a preview never contains a secret and is bounded*, *F3 — truncation happens after redaction,
never before*, *F3 — a preview of arbitrary bytes does not throw*, *F3 — the preview path and the
store path agree on what a secret is*. `redaction.test.mjs`: *redaction: the preview redacts before
it truncates and stays bounded*, *redaction: createMetaSanitizer rejects a field carrying a secret
and names it*.

**Remaining risk.** The closed shapes are narrow on purpose. A host whose tool names contain
characters outside `[A-Za-z0-9._:-]` will be refused; widening the alphabet is a one-line change in
`META_FIELD_RULES`, but it is a deliberate gate rather than an accident. Layer 2 detects only what
the catalogue detects — see "Grenzen der Erkennungsfähigkeit" in `src/redaction/redact.js`. A
`toolCallId` that is a *random opaque string* with no recognisable structure (not `sk-`, not a JWT,
not a structured pair) is shape-legal and undetectable; the mitigation is that adapters must
synthesise call ids rather than echo opaque provider values into metadata.

---

## F4 — Deletion must survive a process restart

**Status: confirmed.** `pendingDeletions` was an in-process `Set`. `start()` could read a backend
marker *if* the backend happened to implement the optional methods, and the failure was swallowed:
`remove()` returned `{ ok: false, pending: true }` even when the marker had never been persisted. A
new process over the same backend knew nothing. TTL deadlines lived only in the seam's `Map`, so
`expire()` in a new process did nothing.

**Implemented fix — the journal as ordinary content.** New module `src/store/journal.js`.

| Element | Value |
| --- | --- |
| Reserved id | `JOURNAL_ID` = sha256 of `'mco:originals:journal:v1'` = `2d61ca94…dca5`, 64 lowercase hex |
| Channel | the ordinary `backend.write({id, bytes, meta})` / `read(id)` / `remove(id)` — **no new backend methods** |
| Document | `{ version: 1, refs: [...], pendingDeletions: [...], deletedIds: [...] }`, deterministic JSON (sorted) |
| Ref record | `{ id, sessionId, kind, sizeBytes, createdAt, expiresAt }` |
| Tombstones | `deletedIds`, bounded by `MAX_TOMBSTONES` (256), so L1 stays distinguishable from L3 |
| Durability flag | `journal.durable` becomes true only after a real read or write; `stats().durable` and `store.durable` report it |

Seam methods on top of it: `loadJournal` (absent ⇒ empty; unreadable ⇒
`MCO_STORE_JOURNAL_READ_FAILED`, **never** empty), `saveJournal` (failure ⇒ the triggering
operation fails). `start()` retries `pendingDeletions` **and** sweeps content entries no ref and no
marker covers (an orphans list, best-effort, requires the optional `list`). `purge`/`expire` read
their targets from the journal, so a backend without `list` is fully supported — the typedef says
so explicitly and `list`/`has` stay optional.

**Fail-closed, honestly.** `deleteByPredicate` writes the pending marker **before** the delete
attempt. If that write fails, the operation returns `{ ok: false, pending: false, code:
'MCO_STORE_JOURNAL_WRITE_FAILED' }` — no protection is claimed. If the delete itself fails, the
marker is already durable and the result is a truthful `{ ok: false, pending: true,
code: 'MCO_STORE_DELETE_FAILED' }`. In `put`, a journal-write failure removes the just-written
content again (or, if even that fails, records it as pending) and re-throws: no orphan, no silent
success.

**Tests.** `store.test.mjs`: *F4 — a pending deletion survives a restart and is retried by start()*,
*F4 — a TTL deadline survives a restart and expires in a new process*, *F4 — purge(sessionId) works
after a restart, with no prior put in the process*, *F4 — a backend without journal support is
reported as non-durable, never as protected*, *F4 — a corrupted journal is an explicit failure,
never an empty journal* (asserted for `start`, `get`, `purge`, `expire`, `delete`), *F4 — a failed
journal write makes remove() fail instead of claiming pending*, *F4 — start() completes a deletion
the crash interrupted*, *F4 — the journal uses a reserved id and is never exposed as a StoreRef*,
*F4 — the journal round-trips deterministically and rejects garbage* (four malformed documents).

Every restart test uses **two separate `createOriginalStore` instances over one shared backend
object**; nothing but the bytes is shared.

**Remaining risk.**

- The journal doubles the write cost of `put` (content + journal). It is bounded (a ref is ~180
  bytes) but not free, and it turns two independent writes into a pair with a small crash window.
  That window is handled: content without a ref becomes a pending deletion on the next `start()`,
  and a ref without content is an L1 on read, not a false success.
- The journal is a **single** entry, so a read-modify-write without coordination would lose updates.
  Since the T6 decision that is enforced, not documented: every mutation runs under a writer lock —
  backend-level (`acquireLock`/`releaseLock`, file lock or SQLite `store_lock` row) or, for a backend
  without those methods, a process-wide `WeakMap` that refuses the second writer. The journal cache
  is invalidated inside the lock, so each write is based on a fresh read (§5.7). Residual limitation:
  a backend **without** `acquireLock` is protected only within one process, and
  `stats().writerScope` reports exactly that.
- The orphan sweep depends on the optional `list`; without it, a crash between content write and
  journal write leaves an unreachable entry that nothing enumerates. It is unreachable, not
  readable — but it is not deleted either. Stated as a limitation, not silently.

  The TK-03 adapter forwards `list`, so both real backends do perform the sweep; the limitation
  applies only to a backend that offers neither `list` nor `has`.

---

## F5 — Redaction failure path and binary round-trip

**Status: confirmed on both counts, and the binary defect was real and specific.**
`redactForStore` returned `content` unchanged for an unsupported type; `redactText` swallowed a
detector exception and returned the input; `createRedactor` silently skipped an uncompilable
pattern. And `decodeForRedaction` used `new TextDecoder('latin1')`, which per the Encoding Standard
is **windows-1252**: bytes 0x80–0x9F decode to `€`/`‚`/`ƒ`… and the `charCodeAt(i) & 0xff` encoder
then wrote **different** bytes (`0x80` → U+20AC → `0xAC`). Any binary payload containing such a
byte was corrupted by a store that was not supposed to touch it.

**Implemented fix.**

1. **Typed failure path.** `redactForStore` returns content of the **same kind** it was given or
   throws: `RedactionContentError` (`MCO_REDACTION_UNSUPPORTED_CONTENT`) for a non
   `string`/`Uint8Array`, and the seam maps any redactor throw/rejection/non-conforming return to
   `StoreRedactionError` (`MCO_STORE_REDACTION_FAILED`) with a **static** message, before any write.
2. **Strict pattern construction.** `buildStrictPatternList` normalises **and compiles** every
   entry and throws `RedactionPatternError` (`MCO_REDACTION_INVALID_PATTERN`) with the entry's
   **index** only — a pattern source may contain a secret. `createRedactor({ strict: true })` uses
   it; `createRedactedStore` always passes `strict: true`. The lenient path stays for existing
   callers (documented, tested) and is **not** reachable from the production factory.
3. **A true latin1 codec** (`src/redaction/bytes.js`): `decodeLatin1` via
   `String.fromCharCode` and `encodeLatin1` via `charCodeAt & 0xff` — a bijection over 0x00–0xFF.
   `decodeForRedaction` uses UTF-8 only when a byte-for-byte re-encode proves it lossless, and
   falls back to the byte-exact view otherwise (invalid sequences, lone continuation bytes, NUL,
   0xFF).
4. **The pattern set reaches both paths.** `createRedactedStore`'s byte branch uses the same
   catalogue as the text branch (`redactBytesForStore(content, redaction.patterns)`), and the same
   catalogue drives the metadata sanitiser.

**Tests.** `integration.test.mjs`: *F5 — a redactor that throws, rejects or returns garbage fails
the put and writes nothing* (five cases; asserts the code, the static message, no secret in the
stack, an empty backend and `stats().entries === 0`), *F5 — unsupported content types fail the put
in apply mode* (`42`, `{}`, `null`, `undefined`, `[]`), *F5 — a malformed pattern set is refused at
construction, not ignored* (lenient still works, strict throws, `createRedactedStore` throws, and
the message contains no pattern source), *F5 — every byte value round-trips byte-identically through
the wired store* (0x00–0xFF and three repetitions of it, restored byte for byte),
*F5 — a non-UTF-8 payload keeps every byte outside the redacted span* (payload contains
0x00/0x80/0x81/0x9F/0xFF/0xFE/0x9D/0x90 around a secret), *F5 — extraPatterns reach the byte path
and the metadata channel*. `redaction.test.mjs`: *redaction: the strict catalogue fails fast on a
malformed pattern*, *redaction: the byte codec round-trips all 256 values in both views* (asserts
`charCodeAt(0x80) === 0x80`, i.e. the windows-1252 trap), *redaction: a valid UTF-8 payload is not
mangled by the codec*.

**Remaining risk.** The UTF-8 fast path means a payload containing a **valid but non-text** UTF-8
sequence (e.g. a lone NUL-embedded string) is redacted in the UTF-8 view. That is still
byte-identical outside redacted spans, because the round trip is verified before the view is chosen.
The residual risk is detection quality, not fidelity: a secret split by a multi-byte sequence is
not detected — a documented limit.

---

## F6 — Identical redacted content

**Status: confirmed and superseded by the T1/T2/T5 decision.** The finding was accurate: because
the id is the hash of the *redacted* bytes, two different secrets of the same shape collapse onto
one id. The first fix (one shared entry, reference counting per session) kept session B's reference
alive at the cost of keeping A's bytes alive too. The architecture decision of 2026-11-11 rejects
that trade: **no de-duplication across sessions**, one physical copy per session.

**Implemented fix (current).**

- **Content identity stays the content hash** (spec §5.3): the public `StoreRef.id` is still
  `sha256(redactedBytes)`, frozen. It identifies the content; it no longer authorises access.
- **Storage identity is session-bound**: every copy is written under
  `storageId = sha256("mco:originals:session:v1\0" + sessionId + "\0" + id)`. Two sessions holding
  identical redacted bytes hold two independent entries.
- **The ref carries the authority**: `StoreRef` is `{ id, kind, sizeBytes, sessionId, authority }`,
  frozen. `get`/`delete` look the record up by `(id, sessionId, authority)` and address the physical
  copy by `storageId`. A bare hash resolves nothing and deletes nothing.
- `put` re-uses the journal record for an existing `(id, sessionId)`: it keeps the same authority and
  the same `storageId`, and the deadline becomes the **earlier** of the two (spec §5.8).
- `purge({ sessionId })` deletes that session's copies and cannot touch another session's copy.
  `expire()` deletes the copies whose own `expiresAt` passed. `purge({ all })` deletes every copy and
  leaves the journal.
- The deletion obligation is written to the journal **before** the physical `remove`; a failure keeps
  the obligation durable and is retried by `start()`. Nothing is reported as deleted before the
  backend confirmed it.

**Tests.** `store.test.mjs`: *identical redacted content in two sessions has the same content id but
isolated refs*, *ending A invalidates its old ref and leaves identical content in B unchanged*,
*delete(ref) is session-scoped and cannot delete another session*, *unbound hash-only references
never resolve or delete session content*, *independent TTLs invalidate only the expired session
reference*, *a repeated put in one session keeps the same bound ref and earliest deadline*.
`store-session-isolation.test.mjs` runs the whole matrix against the **real** file and
`node:sqlite` backends (see below). `integration.test.mjs`: *F6 — two different secrets collapse
onto one content id across two sessions* now asserts two isolated copies.

**Remaining risk.** Duplicating identical content across sessions costs disk space linearly; that is
the accepted price. A caller that keeps a `StoreRef` past its session end holds a dead reference and
gets L1 — accurate, not a loss. The `authority` is an unguessable capability persisted in the
journal, so the journal must be protected like the content it indexes; it already shares the
backend's access controls.

---

## F3 addendum — why a `sanitizeMeta` hook and not a redaction import

The seam could have imported `containsSecret` and validated metadata itself. It does not, because
`docs` and the ticket require `src/store/` and `src/redaction/` to stay independent (decision A),
and because the seam must stay usable with a fake detector in tests. The hook is the same injection
pattern as `redactor`, apply mode requires it, and `createRedactedStore` supplies one built from the
**same** strict catalogue — so a caller's `extraPatterns` protect content, bytes and metadata alike.
See the trade-off section for the residual gap this leaves.

---

## Entscheidung T1/T2/T5/T6 — verbindlich (2026-11-11)

Die Eskalation ist **entschieden**, nicht mehr offen. Für das MVP ist sessionübergreifende
Deduplizierung **verworfen**: die sichere, überprüfbare Löschung beim Session-Ende hat Vorrang vor
Einsparungen beim lokalen Speicherplatz. Die Umsetzung liegt auf `feat/tk-05-session-isolation`,
aufgesetzt auf den Stack aus PR #36.

### T1 — Inhalts-ID bleibt, Auflösung wird sessiongebunden

- **Entscheidung:** Die ID bleibt `sha256` der redigierten Bytes (Inhaltsidentität). Aufgelöst wird
  sie nur über einen `StoreRef`, der zusätzlich `sessionId` und eine opake, vom Store vergebene
  `authority` trägt. Ein bloß bekannter Hash löst nichts auf.
- **Umsetzung:** `deriveStorageId(contentId, sessionId)` bildet den physischen Speicherschlüssel;
  `createStoreRef` verlangt `sessionId` und `authority` und friert beides ein.
- **Verworfen:** (a) ID = `sha256(redacted + sessionId)` — dann wäre die ID nicht mehr die
  Inhaltsidentität, und der L1-vs-L3-Nachweis verlöre seine Grundlage; (b) eine rein journalseitige
  Zugriffskontrolle ohne eigenen Speicherbereich — genau der unzureichende Journalverweis.

### T2 — Löschung beim Session-Ende ist vollständig, nicht referenzzählend

- **Entscheidung:** Beim Session-Ende werden **alle** ausschließlich in dieser Session vorhandenen
  Originale gelöscht. Es gibt keinen gemeinsamen Inhalt, der übrig bleiben dürfte.
- **Umsetzung:** `deleteByPredicate` adressiert physische Speicherschlüssel. Ein Löschauftrag wird
  **vor** dem Versuch dauerhaft markiert; ein Fehlschlag bleibt `pending`, wird bei `start()`
  erneut versucht und niemals als Erfolg gemeldet.
- **Verworfen:** Referenzzählung über Sessions (die frühere F6-Lösung). Sie erhält fremden Inhalt
  über das Session-Ende hinaus und war der Auslöser der Eskalation.

### T3 — Journal bleibt ein reservierter, gewöhnlicher Eintrag

- **Entscheidung:** Der Index liegt weiterhin als **ein** Eintrag unter
  `sha256('mco:originals:journal:v1')`, geschrieben über `write`/`read`. Er enthält ausschließlich
  Verwaltungsdaten: Referenzen (Inhalts-ID, Speicherschlüssel, Session, Art, Größe, Zeitstempel,
  TTL), ausstehende Löschungen und eine begrenzte Löschbestätigungsliste. Kein Inhalt, kein Secret.
- **Dokumentversion:** `2`. Jede Referenz trägt `storageId` und `authority`; Version 1 ist ungültig
  und wird als `MCO_STORE_JOURNAL_READ_FAILED` gemeldet, niemals als leeres Journal.
- **Verworfen:** neue Backend-Methoden für das Journal (bricht die Backend-Neutralität) und eine
  separate Sidecar-Datei (nicht backend-agnostisch, für `node:sqlite` ohne Entsprechung).

### T4 — unverändert: Apply-Modus verlangt injizierte Redaktion

Entscheidung A bleibt: `src/store/` importiert nichts aus `src/redaction/`, Apply verlangt
`redactor` und `sanitizeMeta` bei der Konstruktion, `createRedactedStore` kann nicht ausgehebelt
werden. Neu ist nur die zusätzliche Pflicht zu einer `sessionId` im Apply-Modus
(`StoreSessionRequiredError`, `MCO_STORE_SESSION_REQUIRED`).

### T5 — `delete(ref)` ist sessiongebunden

- **Entscheidung:** `delete(ref)` löscht ausschließlich die Kopie, die zu `sessionId` und
  `authority` des Verweises gehört. Eine fremde Session kann damit nicht gelöscht werden; ein
  ungebundener Verweis wird mit `MCO_STORE_UNKNOWN_REF` abgelehnt.
- **Umsetzung:** Der `StoreRef` trägt beide Felder **verpflichtend**. Es gibt kein optionales
  Sicherheitsfeld, das ein Aufrufer versehentlich weglassen könnte.
- **Spezifikation:** §5.7 nennt die erweiterte Form; §5.3 (V1) und §5.8 nennen die Bindung und den
  Grund für die verworfene Deduplizierung.

### T6 — Single-Writer wird technisch durchgesetzt

- **Entscheidung:** Genau ein schreibender Prozess pro Backend. Ein zweiter Schreiber wird
  **abgelehnt** (`StoreLockError`, `MCO_STORE_LOCKED`) — nie stillschweigend zugelassen.
- **Umsetzung:** Datei-Backend: exklusive `.mco.lock` mit Owner, PID und Stale-Erkennung.
  `node:sqlite`: einzeilige `store_lock`-Tabelle. Backends ohne diese Methoden werden prozessintern
  über ein `WeakMap` gesperrt; `stats().writerScope` meldet `'backend'` oder `'process'`. Der
  gesamte Lese-Ändere-Schreibe-Vorgang am Journal läuft unter der Sperre, und der Journal-Cache
  wird dabei verworfen und neu gelesen — das Lost Update ist damit behoben, nicht nur dokumentiert.
- **Verworfen:** die bloße Dokumentation der Einschränkung; ein Generationstoken ohne atomaren
  Backend-Write.

### Folgen für den Stack

| Änderung | Betroffene PRs | Konsequenz |
| --- | --- | --- |
| `StoreRef` trägt `sessionId` + `authority` | #34, #35, #36 | additive Felder; ein von Hand gebauter Hash löst bewusst nichts mehr auf |
| Journalversion 2 | #34, #36 | Version 1 ist ungültig; keine Migration, weil kein Produktionsbestand existiert |
| `acquireLock`/`releaseLock` optional im Backend | #32, #35, #36 | additive optionale Methoden; `assertStoreBackend` akzeptiert sie unverändert |
| `contentId` im expliziten `put` | #32, #35 | das Backend verifiziert Nutzlasten auch unter Namespace-Schlüsseln |
| E5 / `better-sqlite3` | alle | unverändert: nicht erteilt, nicht installiert, nicht geladen |

---

## Stack integration

This section exists because the review findings were fixed on **two divergent lines** that had to
be combined. It states, finding by finding, which line closes it — so a reader of PR #34 does not
assume a property that only exists in the stack.

| Finding | Closed on `feat/tk-05-store-redaction` / PR #34 | Closed on the stack (`feat/tk-05-tk-03-stack`) |
| --- | --- | --- |
| **F1** redaction enforced | **yes** — analyse is the default, apply needs both hooks, `createRedactedStore` cannot be unwired | unchanged (re-asserted end to end over a real file backend) |
| **F2** backend contract | **partly** — the contract is executable (`contract.js`), `assertStoreBackend` runs at seam construction, the `StoreContractError`/reserved-id reconciliation is done, and the conformance suite covers the memory double. **Not** here: the adapter and the real backends | **yes, completely** — plus the adapter, the conformance suite over `FileOriginalStore`/`SqliteOriginalStore`, the explicit-id journal write, and the real-restart restore |
| **F3** metadata and error channels | **yes** — closed metadata shapes, injected `sanitizeMeta`, frozen `STORE_DIAGNOSTICS`, no raw backend text | extended — the adapter adds only whitelisted `backendCode` tokens and never an id or a payload; a secret in a metadata field is refused through the adapter too |
| **F4** durable deletion | **yes** — journal as a reserved ordinary entry, marker before the attempt, corrupt journal fails closed | **proven over a real backend** — the journal entry exists on disk under the reserved id and a new process/instance restores and retries |
| **F5** redaction failure path, binary round-trip | **yes** — typed failure before any write, 0x00–0xFF round-trip | unchanged; the round-trip is re-proven through the adapter |
| **F6** identical redacted content | **yes** — id is the redacted bytes' hash, refcounted deletion | unchanged; purge/expire proven across a restart over a real directory |
| **No pass-through default**, closed diagnostics, no raw backend messages, journal fail-closed, refcounted deletion | **yes** | re-asserted, no test weakened |

### What the merge had to reconcile (and why git could not)

`git merge` reported **no conflicts**: the two lines added disjoint files and the one shared file
(`src/store/index.js`) merged textually. The incoherence was semantic, and it would have shipped as
a broken package:

1. **A duplicate `SyntaxError: Duplicate export of 'StoreContractError'`** — both lines exported a
   class of that name from the package barrel. Fixed by giving `src/store/errors.js` the only class
   and having `contract.js` import and re-export it.
2. **Two derivations of the same reserved id** (`JOURNAL_ID` re-hashed a copy of the domain string
   that `contract.js` also owned). Fixed by one definition in `contract.js`, re-exported by
   `journal.js`.
3. **B's tests were written against the old seam** (apply by default, no required hooks), so they
   threw `StoreBypassError` on the merged code. Fixed by using `createRedactedStore` where redaction
   is not the subject and passing explicit `redactor`/`sanitizeMeta`/`mode: 'apply'` where the bare
   seam is — without weakening an assertion. The one assertion that no longer expressed the
   intended behaviour (`pending: true` for a marker that could not be written) was replaced with
   the correct `pending: false` **and** the reviewed defect keeps a dedicated regression test.

### Public-surface widening (explicit)

The barrel now exports the contract: `assertStoreBackend`, `BACKEND_CONTRACT_REQUIREMENTS`,
`JOURNAL_CONTRACT`, `STORE_BACKEND_METHODS`, `STORE_BACKEND_OPTIONAL_METHODS`,
`STORE_CONTRACT_CODES`, `STORE_JOURNAL_DOMAIN`, `STORE_JOURNAL_ID`. This is deliberate: a backend
author outside the package must be able to read the requirement list, validate with the same
checker, and know the one reserved id. `core.test.mjs`'s pinned expectation is updated in the same
commit, so the widening is a reviewable diff and not a silent drift. `StoreContractError` is not
re-exported twice; it appears once, from the error hierarchy.

---

## Abnahme-Status

Die vier offenen Punkte T1/T2/T5/T6 sind entschieden und umgesetzt; die Eskalation ist damit
geschlossen. Was bleibt, ist keine offene Architekturfrage, sondern eine benannte Grenze:

- **Duplizierung:** identischer Inhalt in mehreren Sessions belegt mehrfachen Speicherplatz. Das ist
  die gewählte Abwägung, nicht ein Defekt.
- **Backend ohne `acquireLock`:** Single-Writer gilt dort nur prozessweit; `stats().writerScope`
  macht das sichtbar.
- **Backend ohne `list`:** ein Absturz zwischen Inhalts-Write und Journal-Write hinterlässt einen
  unerreichbaren, nicht gelöschten Eintrag. Die realen Backends bieten `list` über den Adapter.

Die Regressionstest-Matrix liegt in `packages/mco-core/test/store-session-isolation.test.mjs` und
läuft gegen `FileOriginalStore` und `node:sqlite`, nicht gegen ein In-Memory-Double.

---

## Runde 2 — Befund für Befund (PR #37, Kommentar 6798402309)

Der zweite Sicherheitsreview bestätigte die Session-Bindung, die getrennten Speicherschlüssel,
Journal v2 und 8/8 Pflicht-CI-Jobs und erhob fünf Defekte. Jeder ist bestätigt, jeder hat eine
Negativ-Regression über **beide echten Backends**. Die Belege liegen in
`packages/mco-core/test/store-security-round2.test.mjs`; jede Zusicherung wurde gegen die
vorherige Implementierung ausgeführt und schlägt dort fehl (31 Backend-Fehler, 11 Fälle), bevor sie
gegen den Fix grün wurde.

### P1a — Writer-Lock konnte einem aktiven Writer gestohlen werden

**Status: bestätigt.** `FileOriginalStore.acquireLock` übernahm bei `expired || !processAlive`
auch das Lock eines lebenden Prozesses; `SqliteOriginalStore.acquireLock` genügte bereits
`Date.now() - acquired_at > lockTtlMs`. Zusätzlich war der Release nur am Owner-Namen geprüft, und
die Lock-Datei wurde erst nach dem exklusiven Create geschrieben — ein Konkurrent konnte ein
halb geschriebenes Dokument lesen.

**Ursache.** Die Zeit war die Autorisierung. Ein langsamer, aber arbeitender Writer verlor sein
Lock samt Read-Modify-Write-Fenster am Journal.

**Fix.**

1. Das Lock-Dokument trägt Owner, ein pro Erwerb einmaliges Zufallstoken (64 Hex), Host und PID;
   `node:sqlite` bekam die Spalten `token`, `host`, `pid` (Migration für Bestandsdatenbanken; eine
   Altzeile ohne Attribuierung gilt nur als Rückstand, nie als lebender Inhaber).
2. `lockVerdict` entzieht ein Lock nur bei **beweisbar beendetem** Inhaber auf demselben Host oder
   bei inhaberlosem Rückstand jenseits der TTL. Ein Inhaber auf einem anderen Host ist nicht
   prüfbar und wird **nie** übernommen.
3. Freigabe verlangt Owner **und** das Token dieses Erwerbs. Ein verspäteter Release eines früheren
   Erwerbs (gleicher Owner-Name) lässt das Lock des aktuellen Inhabers unangetastet.
4. Die Lock-Datei wird in eine temporäre Datei geschrieben und per `link` platziert; der Reap
   löscht nur, solange exakt die beurteilten Bytes vorliegen.
5. Ist das Lock frei und der Insert scheitert trotzdem, wird der Backend-Fehler durchgereicht statt
   als `MCO_STORE_LOCKED` deklariert.

**Tests.** *a live writer keeps its lock past the TTL*, *a live writer in another process keeps its
lock past the TTL* (echter Kindprozess), *a record from another host is never reaped, however old*,
*a former holder cannot release the lock of the writer that took over*, *a short TTL does not
corrupt the journal under real contention* — je Datei- und `node:sqlite`-Backend, mit
`lockTtlMs = 5 ms`.

**Restrisiko.** Der Datei-Reap hat ein Fenster zwischen Vergleich und `unlink`; es ist einen Syscall
breit und ohne `flock`/`LockFileEx` nicht vollständig zu schließen. Ein Inhaber auf einem anderen
Host wird nie übernommen, ein Multi-Host-Crash braucht daher Operator-Eingriff. Beides ist in
`tk-05-acceptance.md` als offene Grenze benannt.

### P1b — Alte Authority konnte über `delete(ref)` eine neue Kopie löschen (TOCTOU)

**Status: bestätigt.** `remove(ref)` las das Journal **vor** dem Writer-Lock, prüfte dort
`id + sessionId + authority` und übergab danach ein Prädikat, das nur noch `storageId` verglich.
Ein zwischenzeitlicher Purge plus Neu-Put derselben Bytes in derselben Session erzeugte denselben
`storageId` unter neuer Authority; der alte Verweis löschte die neue Kopie.

**Ursache.** Die Rechteentscheidung lief auf einem Schnappschuss, die Löschung auf dem aktuellen
Zustand — zwei verschiedene Zeitpunkte.

**Fix.** Das Prädikat **ist** jetzt die Autorisierung: `id + sessionId + authority` werden im
`deleteByPredicate`, das ausschließlich unter dem Writer-Lock gegen das frisch geladene Journal
läuft, erneut geprüft. Kein Treffer ⇒ `MCO_STORE_UNKNOWN_REF`, niemals `ok: true`. Ein Treffer, der
erst nach dem Lock entsteht, wird nicht gelöscht.

**Tests.** *an old authority cannot delete a newer copy of the same session entry* (die
Reproduktion des Reviews, beide Backends), *a re-put between the caller read and the writer lock is
not deleted*, *deleting the caller own bound ref still succeeds exactly once*.

**Restrisiko.** `get` liest weiterhin ohne Lock (Snapshot-Read). Das ist zulässig, weil ein
Journalstand nur vollständige Dokumente liefert und die Autorisierung keine Schreibwirkung hat;
eine Löschung wird daraus nie abgeleitet.

### P1c — Pflicht-Purge meldete Erfolg bei fehlender Session-ID

**Status: bestätigt.** `purge({})` und `purge({ sessionId: '' })` lieferten
`{ ok: true, deleted: [] }`. Ein Aufruffehler am Session-Ende wurde damit als bestätigte Löschung
lesbar.

**Fix.** Apply-Modus lehnt einen Scope ohne `all` und ohne gültige `sessionId` mit
`StorePurgeScopeError` (`MCO_STORE_PURGE_SCOPE`) ab, ebenso `null`, einen Nicht-Objekt-Scope und
eine formal ungültige `sessionId`. Einziger scope-loser Erfolg bleibt der Analyse-Modus, der
nichts persistiert.

**Tests.** *purge without a usable session id is refused, not a silent success* (fünf Scope-Formen,
beide Backends, Store bleibt unverändert), *a purge that cannot record its obligation is not a
success*.

### P2a — TTL wurde bei `get(ref)` nicht geprüft

**Status: bestätigt.** `get` autorisierte anhand der Journalreferenz und las die Bytes;
`expiresAt` blieb unberücksichtigt. Ohne vorherigen `expire()`-Aufruf war ein abgelaufenes Original
weiter abrufbar.

**Fix.** `get` prüft `expiresAt` gegen die injizierte Uhr und verweigert die Rückgabe. Zuerst wird
die dauerhafte Löschung über denselben fail-closed-Pfad vorgemerkt und ausgeführt (Marker vor dem
Versuch). Scheitert sie, bleibt die Rückgabe verweigert, `pending: true` und der Auftrag wird beim
nächsten `start()` wiederholt.

**Tests.** *get refuses an expired original without a prior expire() call* (injizierte Uhr, keine
`expire()`-Aufrufe; `ok:false`, L1, kein Inhalt, Kopie physisch weg, Tombstone-Beleg), *a failed TTL
deletion still refuses the read and stays pending*, *a TTL of null is still unlimited in the read
path*.

**Restrisiko.** Der Lesepfad mutiert jetzt das Journal; zwei parallele abgelaufene Reads werden
serialisiert und der zweite findet keinen Treffer. Das ist der gewünschte Ausgang (Refusal), kein
Fehler, und durch den Test mit zwei Instanzen abgedeckt.

### P2b — Apply-Modus konnte unbemerkt auf dem In-Memory-Double laufen

**Status: bestätigt.** `createOriginalStore({ mode: 'apply', … })` ohne `backend` nahm
`createMemoryBackend()`. Jede Write-Bestätigung war erfüllt, der Prozess verlor alle Originale.

**Fix.** Apply-Modus ohne explizit übergebenes `backend` wirft bei der Konstruktion
`StoreBackendRequiredError` (`MCO_STORE_BACKEND_REQUIRED`) — vor jedem Backend-Aufruf, nicht
abschaltbar. Analyse-Modus behält den Double, weil er nichts persistiert. Die Test-Fixtures
übergeben den Double jetzt sichtbar.

**Tests.** *apply mode without an explicit backend is refused at construction* (Seam **und**
`createRedactedStore`; Analyse-Modus bleibt konstruierbar), *the seam validates the injected backend
at construction* bleibt unverändert gültig.

### Nicht abgeschlossen (offene Risiken nach Runde 2)

- **Session-Ende-Hook der Adapter.** Der Store verweigert jetzt fehlerhafte Purge-Aufrufe, aber
  OMP/Pi rufen `purge({ sessionId })` noch nicht auf. Das bleibt ein Release-/Integrations-Gate und
  ist **nicht** durch dieses PR geschlossen.
- **Datei-Lock-Restfenster** zwischen Byte-Vergleich und `unlink` (siehe P1a). `node:sqlite` hat
  dieses Fenster nicht.
- **Multi-Host.** Ein Lock eines anderen Hosts wird nie übernommen; nach einem Crash dort ist
  Operator-Eingriff nötig. Der getestete Bereich bleibt ein Host pro Backend-Ort.
- **E5** bleibt **nicht erteilt**; `better-sqlite3` ist weder installiert noch geladen.

Kein Merge, keine Ticketschließung: PR #37 bleibt offen, bis diese Nachweise auf dem neuen HEAD in
CI bestätigt sind.

---

## Runde 3 — Befund für Befund (PR #37, Kommentar 6799529032)

Der dritte Review bestätigte die fünf Runde-2-Fixes und die 8/8-Pflichtjobs auf `4d6549a`. Er erhob
**einen neuen P1**: der abgelaufene Zweig von `get(ref)` löschte weiterhin nach `storageId` aus
einem Schnappschuss vor dem Lock. Purge plus Neu-Put derselben redigierten Bytes in derselben
Session erzeugt denselben `deriveStorageId`; der alte Leser löschte damit die **neue, gültige**
Kopie. Dazu kam im selben Audit ein zweiter Pfad derselben Klasse (siehe S1b).

### P1 (Runde 3) — abgelaufener `get`-Pfad löschte eine neuere Session-Kopie

**Status: bestätigt.** `get` prüfte `expiresAt` am `matched`-Record aus `journal.reload()` und rief
danach `deleteByPredicate(entry => entry.storageId === matched.storageId)`. Das Prädikat läuft
zwar unter dem Writer-Lock auf dem frisch geladenen Journal, verglich aber nur `storageId` — die
Reparatur aus `delete(ref)` (Runde 2, P1b) war hier nicht übernommen.

**Ursache.** Zwei verschiedene Zeitpunkte für dieselbe Entscheidung: der Schnappschuss entschied,
*was* gelöscht wird, der Lock nur, *wann*. `storageId` ist über Purge und Neu-Put hinweg stabil,
also identifiziert es keine Authority.

**Fix.** Das Prädikat **ist** jetzt Autorisierung und Fälligkeitsprüfung: `id + sessionId +
authority` werden im `deleteByPredicate` gegen das Journal unter dem Writer-Lock erneut geprüft,
und `expiresAt` wird am **gesperrten** Record erneut als fällig bestätigt. Kein Treffer ⇒ keine
Löschung; die Rückgabe bleibt verweigert, weil die Referenz des Aufrufers selbst abgelaufen ist.

**Tests.** In `packages/mco-core/test/store-security-round3.test.mjs`, je Datei- und
`node:sqlite`-Backend:

- *a purge and re-put cannot be deleted by a stale expired read*
- *an expire sweep and re-put cannot be deleted by a stale expired read*

Beide parken den Lesevorgang **deterministisch** zwischen Journal-Schnappschuss und Lock (ein
Gate auf dem Journal-`read` hält die folgende Lock-Akquisition an), lassen eine zweite
Store-Instanz purgen bzw. `expire()` ausführen und dieselben Bytes unter neuer Authority neu
schreiben, und setzen dann fort. Zusicherungen: die alte Referenz bleibt verweigert (L1), die neue
Authority löst weiter auf, ihre Kopie ist physisch vorhanden, und es bleibt keine Pending-Obligation
für sie zurück. Kein `sleep`, kein Scheduler-Wettlauf.

**Gegenprobe.** Mit dem Runde-2-Prädikat
(`entry.storageId === matched.storageId`) schlagen beide Fälle auf beiden Backends fehl
(*the newer authority still resolves*, 6 Fehler); mit dem Fix sind alle grün.

### S1b — lokale `unrecordedContent`-Beobachtung wurde zur Löschung einer lebenden Kopie

**Status: bestätigt (Audit, gleiche Klasse).** Scheitert bei `put` der Journal-Write, merkt sich die
Instanz den Storage-Key in `unrecordedContent`. Der nächste Journal-Write absorbierte diese Menge
**bedingungslos** als `pendingDeletions`. Schreibt eine zweite Instanz in der Zwischenzeit
dieselben redigierten Bytes in dieselbe Session, existiert der Key bereits, es entsteht nur eine
neue Journal-Referenz unter neuer Authority — und der absorbierende Write plus der folgende
`start()` löschten die lebende Kopie.

**Fix.** Der Absorb entscheidet gegen das Journal, das er gerade schreiben will: nur Keys **ohne**
Referenz werden zu Pending-Obligations; ein referenzierter Key wird verworfen, nicht retryt.
Gilt für `saveJournal` und `startLocked`.

**Test.** *an absorbed unrecorded write is not a live reference* — beide Backends, mit
fehlschlagendem Journal-Write und fehlschlagendem Kompensations-Delete in Instanz 1, Neu-Put in
Instanz 2, danach Journal-Write und `start()`. Gegenprobe ohne den Guard: 2 Fehler
(*the live storage key is not retried*).

### Audit der übrigen Store-Operationen

Gesucht wurde nach **Entscheidungen außerhalb des Locks, die später eine Löschung auslösen**. Jede
Journal-Mutation läuft bereits in `withWriter`, das den Cache invalidiert und neu liest.

| Operation | Entscheidungspunkt | Befund |
| --- | --- | --- |
| `put` | keine Löschung; Id, Session und Deadline stammen aus dem Wert des Aufrufers | kein Rennen |
| `delete(ref)` | `id + sessionId + authority` **ist** das Prädikat unter dem Lock (Runde 2) | kein Rennen |
| `purge` / `expire` | Prädikat auf dem frisch geladenen Journal; der Scope kommt vom Aufrufer | kein Rennen |
| `start`, Pending-Retry | liest `state.pendingDeletions` aus dem gesperrten Journal | kein Rennen |
| `start`, Orphan-Sweep | läuft unter dem Lock über `refs` und `pendingDeletions` des gesperrten Journals | kein Rennen |
| `get`, abgelaufener Zweig | behoben durch S1a | **war** das gemeldete Rennen |
| lokaler `unrecordedContent`-Absorb | Menge entsteht **vor** dem Lock, Absorb ignorierte den gesperrten Zustand | behoben durch S1b |

**Benannte Restgrenze.** `unrecordedContent` lebt nur im Prozess, dessen `put` scheiterte. Stirbt er
vor dem nächsten Write, bleibt der Eintrag unreferenziert und wird vom Orphan-Sweep beim nächsten
`start()` entfernt — das ist der gewünschte Ausgang, weil kein lebender Verweis existierte. Der Fix
verhindert nur, dass derselbe Prozess seine eigene Beobachtung in die Löschung einer **neueren,
referenzierten** Kopie verwandelt.

### Verifikation

| Kommando | Ergebnis |
| --- | --- |
| `npm test` | **363 pass / 0 fail** (davon 40 Runde-2- und 9 Runde-3-Regressionen), lokal Node 24.18.0 / Windows x64 |
| `node scripts/verify.mjs` | pass — 18 Testdateien, 5 Pakete, 363 Tests, 0 fehlgeschlagen |
| `npm run guard` | pass — Abhängigkeiten, Toolchain (51 Dateien), CI-Matrix synchron (8 + 3 Jobs) |
| CI auf dem Code-Head `5bb6ec2` | **8/8 Pflichtjobs grün**, [run 43049080467](https://github.com/mco-research/mco/actions/runs/43049080467) — Windows x64, Linux x64, macOS ARM64, macOS x64 auf Node 22.23.4 und 24.22.2; Nightly-Jobs gegated und nicht gezählt |

**Kein Merge, keine Ticketschließung, keine E5-Freigabe.** PR #37 bleibt Draft. Der Run ist auf dem
Code-Head belegt; der Dokumentations-Commit ist dessen Kind und ändert keine ausführbare Datei.
