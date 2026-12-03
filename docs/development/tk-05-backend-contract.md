# TK-05 backend contract — the seam/backend binding

Status: integration contract for `feat/tk-05-store-redaction` (PR #34) stacked on
`feat/tk-03-store-backends` (PR #32). Test branch: `test/tk-05-tk-03-integration`.
Sources: `docs/spec/mco-mvp-spec.md §5.7` ("all three backends must pass the same contract
test set", backend-neutral interface), `§5.8` (store contents, fail-closed deletion), `§13`
NF-13; `docs/planning/draft-05-laufzeit-storage-ci.md §4.3` (seam), `§4.5` (backend/IO traps),
`§4.6` (store contents).

Code: `packages/mco-core/src/store/contract.js` (the contract),
`packages/mco-core/src/store/backends/tk03.js` (adapter over the TK-03 vocabulary),
`packages/mco-core/test/store-contract.test.mjs` (the conformance suite).

---

## 1. Two vocabularies that must not be conflated

| Layer | API | Who implements it | Who calls it |
| --- | --- | --- | --- |
| **Seam** (`OriginalStore`) | `put(content, meta)`, `get(ref)`, `delete(ref)` — plus `start`, `purge`, `expire`, `stats` | `createOriginalStore` (`src/store/seam.js`) | the adapters, the director, the integration layer |
| **Backend** | `write({ id, bytes, meta })`, `read(id)`, `remove(id)`, `close()` | a backend object (`src/store/backends/*`, injected) | the seam |

**The seam's public API stays `put` / `get` / `delete`.** The **backend** API is `write` /
`read` / `remove`. This contract governs the backend vocabulary only. `assertStoreBackend`
validates a backend; it never inspects the seam, and it is never applied to one. Issue #18,
criterion 1 is preserved: the seam surface names no storage type — no database, no driver,
no file format, no on-disk layout. A reader of `src/store/seam.js`, `src/store/ref.js`,
`src/store/loss.js`, `src/store/contract.js` cannot tell where the bytes end up. The only
file that knows a concrete backend exists is the adapter
(`src/store/backends/tk03.js`), and even that one imports no storage module: it is handed a
backend object.

`STORE_BACKEND_METHODS`, `STORE_BACKEND_OPTIONAL_METHODS`,
`BACKEND_CONTRACT_REQUIREMENTS`, `STORE_CONTRACT_CODES`, `StoreContractError`,
`assertStoreBackend`, `JOURNAL_CONTRACT` and `STORE_JOURNAL_ID` all live in `src/store/contract.js`
and are re-exported by the **internal** store barrel `src/store/index.js`, next to the seam, the
reference types and the loss codes. They are deliberately **not** added to the **package** barrel
`packages/mco-core/src/index.js`: that export list is pinned by
`packages/mco-core/test/core.test.mjs`, and widening the published surface is a decision that
belongs to the ticket that starts consuming the contract (the seam end-to-end over the adapters,
section 8). Until then the contract is importable inside the package and by relative path from
the adapter and the suite.

## 2. Required versus optional methods

| Method | Required | Shape | Absence / failure semantics |
| `write` | **yes** | `(entry: { id: string, bytes: Uint8Array, meta: object }) => Promise<void>` | a throw is a failed write; the entry does not exist |
| `read` | **yes** | `(id: string) => Promise<Uint8Array \| undefined>` | `undefined` = absent; a throw = unreadable (the entry may exist) |
| `remove` | **yes** | `(id: string) => Promise<void>` | a throw = **not** deleted (the seam retries it on the next start); removing an absent id is a no-op |
| `has` | no | `(id: string) => Promise<boolean>` | absent method = the seam falls back to its own knowledge |
| `list` | no | `() => Promise<Array<{ id: string, meta: object }>>` | absent method = the seam enumerates only what it knows itself |
| `close` | not part of the contract; the adapter provides it | `() => Promise<void>` | idempotent, forwarded once |

`write` is given the id; the backend does not derive one. The id is lowercase-hex
`sha256` of the content (`deriveStoreId` in `src/store/ref.js`), so an entry is addressable
by the hash of what it holds.

Arity is **not** checked. A function's `length` is not observable at construction time and a
length check would reject legitimate rest-argument implementations; the suite tests behaviour
instead.

## 3. Error semantics

1. **A throw is a failure.** Every `write` / `read` / `remove` rejection reaches the caller
   unchanged — no adapter, wrapper or seam swallows it. That is what keeps the seam
   fail-closed: a failed deletion must stay visible so the id lands on the pending-deletion
   list and is retried (spec §5.8).
2. **`read` returns `undefined` for absence, and nothing else counts as absent.** Not `null`,
   not `''`, not an empty `Uint8Array`, not `false`, not a missing key. An empty buffer is
   **content** — a zero-byte original is a legal entry — so a falsy check would silently
   conflate "the entry is gone" with "the entry is empty". The suite pins both sides of that
   distinction.
3. **Contract violations are typed and content-free.** `assertStoreBackend` throws
   `StoreContractError` with a stable `code`:

   | Situation | `code` | extra property |
   | --- | --- | --- |
   | candidate is not an object | `MCO_STORE_CONTRACT_BACKEND_OBJECT` | — |
   | a required method is absent | `MCO_STORE_CONTRACT_METHOD_MISSING` | `method` |
   | a required method is not a function | `MCO_STORE_CONTRACT_METHOD_NOT_FUNCTION` | `method` |
   | an optional method is present but not a function | `MCO_STORE_CONTRACT_OPTIONAL_NOT_FUNCTION` | `method` |

   The message is a fixed sentence. No id, token, payload or file name is interpolated into
   it, so an error can be logged without leaking content. The machine-readable part is the
   `code`.

## 4. The journal is an ordinary entry

The rule: **the seam persists its own index/journal as a reserved ordinary entry** through
`write` / `read` / `remove` — never through a bespoke backend method (`writeJournal`,
`readJournal`, `sync`, …).

Reserved id derivation:

```
domain = "mco:originals:journal:v1"            // fixed forever
STORE_JOURNAL_ID = sha256(utf8(domain))        // lowercase hex
                 = 2d61ca945ef6abfb3bdf248de8717a364c395e55a589eb570ca80daaace1dca5
```

The domain-separation string makes the reserved id a *derived* constant rather than a typed
one, and puts it in the same id space as content ids without being derivable from content: a
collision would require breaking SHA-256 or a content payload that hashes to exactly the
domain hash.

**Why this rule.** Every backend that can store bytes can store the journal, so durability
does not depend on backend-specific extensions. A bespoke journal method would fork the
contract into "backends that persist the index" and "backends that do not" — the exact split
a binding contract exists to prevent — and each new backend would have to re-implement
crash-safe index writes instead of reusing its own atomic write path. The TK-03 backends
(`FileOriginalStore`, `SqliteOriginalStore`) need **no new methods** for a journal.

A backend sees nothing special about the journal: that the id is reserved is a property of
the **seam**, not of the backend. `JOURNAL_CONTRACT` in `src/store/contract.js` is the
machine-readable form of this section, and the suite asserts the reserved-id derivation.

### 4.1 Current state of the seam, stated precisely

`createOriginalStore` today keeps its entry table and its pending-deletion list **in
process memory**, and uses two optional backend methods (`setPendingDeletion`,
`listPendingDeletion`) to hand the pending-deletion list to a backend that offers them. So no
code writes a journal yet. The journal rule above is the direction that supersedes those two
ad-hoc methods: it is the mechanism by which the seam's index becomes durable across restarts
with three backend methods and no extension. The two optional methods are **outside** this
contract and not listed in `STORE_BACKEND_OPTIONAL_METHODS`, because a conforming backend has
no reason to grow them once the journal is in place.

## 5. The original finding: TK-03 could not store an entry under a caller-chosen id

**Status: resolved on this branch by the change in §5a.** Kept here because the reasoning
explains why §5a has the shape it has, and because the strict behaviour is still what a
backend *without* the explicit-id capability must deliver.

As merged, TK-03 derived the id from the content and offered no way to store under another
one:

```text
packages/mco-core/src/store-backends.js  (before §5a)
  const id = createHash('sha256').update(bytes).digest('hex');   // always content-derived
```

`put(content, meta)` returned that id; there was no parameter for the id and no path that
stored under another one. Both backends were therefore **content-addressed by construction**:

- `FileOriginalStore`: the destination was `pathFor(ref)` = `directory/<sha256(bytes)>.json`;
- `SqliteOriginalStore`: the row key was `id` = `sha256(bytes)` with `INSERT OR REPLACE`.

A second, independent consequence: neither backend implements `list`, so even a
content-addressed journal could not be *found* again after a restart. A journal needs a
stable address; TK-03 offered content addresses only plus no enumeration.

The seam's journal id is, by definition, not the hash of the journal bytes, so a TK-03-backed
store could write originals but had nowhere to keep its index — no durability across a
restart. That was the blocker, and it was a TK-03 surface question, not a TK-05 seam question.

**What the adapter does when the capability is absent.** It still refuses **before** calling
the backend whenever the requested id is not `sha256(bytes)`:

```
StoreContractError: the legacy store backend is content-addressed and cannot store this id
  code: MCO_STORE_ADAPTER_ID_MISMATCH
  method: 'write'
  field: 'id'
```

Refusing before the write matters: writing first and rejecting afterwards would leave an
orphan entry under the content-derived id that the caller never learns about — the
silent-wrong-id failure the check exists to prevent. Nothing is written, `read(STORE_JOURNAL_ID)`
stays `undefined`, and a subsequent `read` of the content-derived id is `undefined` as well.
`store-contract.test.mjs` → *a backend without the explicit-id capability refuses the reserved
entry* pins exactly this, on a real `FileOriginalStore`.

## 5a. Change requested of TK-03 (PR #32)

**What changed.** `packages/mco-core/src/store-backends.js` gained an **optional, additive**
explicit-id form:

```js
put(content, meta, options = {})
// options.id           — the id to store under
// options.contentId    — sha256(content); required for a namespace key
// options.isReservedId — (id) => boolean, caller-declared reserved namespace
```

and both backends gained a constructor option `isReservedId` (`(id) => boolean`, default
"none") that describes the namespace for reads in a fresh process.

The rules (superseded for namespace keys by §10.1 — **both** declarations are required there):

1. **No `id`: unchanged.** The id is `sha256(bytes)` exactly as before, and every pre-existing
   TK-03 test passes untouched. Content addressing is still the default.
2. **`id` equals `sha256(bytes)`:** accepted; it is a caller restating the content address.
3. **`id` differs, `isReservedId(id)` returns `true`, and `contentId` equals `sha256(bytes)`:**
   accepted under the explicit id, and the envelope records `contentId` so a later read can still
   verify the payload.
4. **Any other `id`:** `TypeError` with a static message — *"OriginalStore explicit id must match
   the content hash or be declared"* — thrown **before** anything touches the disk, so no partial
   or orphan entry exists. A malformed id (`../evil`, a short string) is rejected earlier still,
   with *"OriginalStore explicit id must be a SHA-256 hex id"*.

The returned ref is still `{ id, kind, sizeBytes }` and carries the **explicit** id.

**Why the predicate is handed in.** `store-backends.js` must not import `src/store/`: the
dependency direction is seam → backend, never backend → seam, and the file's own header says
so. A hard-wired `STORE_JOURNAL_ID` would also make every future reserved id a change to the
storage module. The predicate is the seam's statement of its own namespace; the backend only
asks.

**Why the contract cannot be satisfied without it.** `JOURNAL_CONTRACT` (§4) requires the
journal to be an ordinary entry under a reserved id, so that durability needs no bespoke
backend method. A backend that can only derive ids cannot store such an entry at all: the
journal would have to live outside the contract or in a second, parallel mechanism. With the
explicit-id form, the journal is one `write` / `read` / `remove` away and TK-03 needs **no new
methods**.

**Additive and back-compatible.** Both new parameters are optional, both defaults preserve
today's behaviour exactly (`no id`; `isReservedId = () => false`), no envelope field was added
or changed, and every other TK-03 behaviour is identical: atomic write with `fsync` + `rename`,
the Windows `EPERM`/`EBUSY`/`EACCES` retries, WAL detection, envelope and content integrity,
the `format` flag and the metadata allowlist. The change is one helper plus an optional
argument threaded through `put`/`get` on the two classes.

**Content addressing stays the invariant.** §5.3's "the id is derived from the content" holds
for **every content entry** — the default path never consults the predicate, and a caller
cannot use the explicit form to store content under an id of its choosing. The reserved
namespace is a single id wide by the time it reaches the backend: the adapter passes
`(candidate) => candidate === STORE_JOURNAL_ID` and nothing else (§6.1).

**PR #32 must carry this change before the stack can merge.** The change lives on
`test/tk-05-tk-03-integration` in its own commit. If #32 lands without it, `put` keeps a
two-argument signature and the stack's journal entry has nowhere to go — the adapter would
keep failing closed, which is safe but not durable. If #32 gains the change independently, the
same diff must be reconciled there so the two branches do not diverge in `store-backends.js`.

**Read-side consequence (superseded by §10.1).** The envelope now records `contentId`
(`version: 2`), so a namespace key — the journal and every session copy — is verified against the
content address its bytes belong to. A **fresh process needs no predicate and no per-instance
memory**: `get` reads `contentId`, hashes the payload and compares. Tampering is still detected
(`OriginalStore content integrity failure`), failing closed rather than handing out bytes it cannot
verify. `store-backends.test.mjs` → *a reserved entry is readable after a restart because its
content id is persisted* pins it, including the tamper case.

The earlier design ("the writer remembers the reserved id; a new instance must be told the
predicate again") is gone. A session copy has no reserved flag either, and it no longer needs one.

## 6. The adapter, precisely

`createTk03BackendAdapter(legacy, options)` wraps the TK-03 vocabulary in the contract:

| Contract method | Adapter behaviour |
| --- | --- |
| `write({ id, bytes, meta })` | accepts three id classes: the content address, a session key `deriveStorageId(contentId, meta.sessionId)`, and — with `supportsExplicitId` — the reserved journal id; anything else is refused before any write. Then `legacy.put(bytes, allowlistedMeta(meta)[, { contentId, id, isReservedId }])` and rejects unless the returned ref id equals `id`. `list`/`has` and `acquireLock`/`releaseLock` are forwarded when the backend offers them |
| `read(id)` | `legacy.get({ id })`; `undefined` → `undefined`; `string` → UTF-8 encoded `Uint8Array`; `Uint8Array`/`Buffer` → copy as `Uint8Array`; anything else → `MCO_STORE_ADAPTER_READ_RESULT_TYPE` |
| `remove(id)` | `legacy.delete({ id })`; errors propagate unchanged (TK-03 already treats a missing entry as a no-op) |
| `close()` | forwards to `legacy.close()` at most once; later calls return the same promise; `options.close` overrides the finaliser |

* **Mis-derived id.** `MCO_STORE_ADAPTER_ID_MISMATCH`, fixed message, plus
  `returnedIdWellFormed` (whether the value the legacy backend returned is shaped like
  `^[0-9a-f]{64}$`). Neither id and no content appears in the error, because an id *is* a hash
  of the content. The two checkpoints are deliberate: the pre-write check catches a request the
  backend cannot honour, the post-write check catches a backend that canonicalises or salts its
  ids.
* **Text versus bytes.** TK-03 stores a `format` flag: a value written as a `string` comes back
  as a `string`, a value written as bytes comes back as a `Uint8Array`. Re-encoding a string
  as UTF-8 restores exactly the bytes that were stored, so a UTF-8 text payload and the
  byte-identical blob decode to the same bytes and `read` stays byte-oriented. The suite
  checks both paths.
* **Allowlist.** `META_ALLOWLIST` (`kind`, `toolName`, `toolCallId`, `sessionId`, `createdAt`,
  `sizeBytes`) is re-applied here. The seam already restricts what it hands over; the adapter
  repeats it so a direct caller cannot smuggle provider, model or cost metadata past the seam
  (spec §5.8).
* **Fail-fast construction.** `assertStoreBackend` runs on the adapter before it is returned,
  and the legacy shape (`put` / `get` / `delete`, `close` when present) is validated first, so
  a malformed backend is rejected at construction rather than as a lost original later.
* **No storage type, no redaction.** The adapter imports neither `src/redaction/` nor any
  file/database module — only the object it was given.

### 6.1 The explicit-id capability

`options.supportsExplicitId` is a **declared** capability, defaulting to `false`. It is never
sniffed — `put.length` is unreliable (optional parameters, rest arguments, transpilation) and
a probe would issue a real write.

| | `supportsExplicitId: false` (default) | `supportsExplicitId: true` |
| --- | --- | --- |
| content id (`sha256(bytes)`) | written | written |
| `STORE_JOURNAL_ID` | refused, `MCO_STORE_ADAPTER_ID_MISMATCH`, nothing written | written through `legacy.put(..., { id, isReservedId })` |
| any other non-content id | refused | refused |
| `legacy.put` arguments | `(bytes, meta)` | `(bytes, meta, { id, isReservedId })` |

The predicate the adapter passes is `(candidate) => candidate === STORE_JOURNAL_ID`: the
adapter's reserved namespace is exactly one id wide, so no caller can talk the backend into
accepting an arbitrary id through the adapter. A backend may of course be given a wider
predicate by whoever constructs it — that is the constructor's decision, not the adapter's.

Content entries are unaffected either way: the content address is still required for every id
that is not the reserved one, and the default path never calls the predicate at all.

## 7. The conformance suite

`packages/mco-core/test/store-contract.test.mjs` runs one table-driven suite over

1. `createMemoryBackend()` (the seam's test double),
2. `FileOriginalStore` wrapped by the adapter,
3. `SqliteOriginalStore` wrapped by the adapter — `t.skip` when `node:sqlite` is unavailable,
   the same pattern as `store-backends.test.mjs`.

Cases: UTF-8 round-trip; all 256 byte values; content that is not valid UTF-8; absent-id
`read` → `undefined` including the zero-byte-versus-absent distinction; `remove` of an absent
id; `remove` then `read`; repeated `remove`; mis-derived id rejected; a throwing legacy backend
surfacing through the adapter; text-versus-bytes byte identity; allowlisted metadata; the
journal case; `assertStoreBackend` for each malformed shape and code; `close` idempotency; and
a `no-storage-type` scan of the contract's own runtime surface.

**Requirement coverage cannot drift.** `contractTest(name, requirementIds, body)` registers
each id in a `Set`, rejecting unknown ids at registration time, and the last test asserts that
the registered set equals `Object.keys(BACKEND_CONTRACT_REQUIREMENTS)`. Adding a requirement
without a test fails the suite; deleting a test without deleting its requirement fails it too.

**Behaviour only.** No test reads a backend's internals, an on-disk envelope or a database
row, and no test asserts on wording a backend happens to use. The assertions are the bytes
that come back, the absence signal, whether an error is visible, and which id an entry is
addressable under. `store-integration.test.mjs` is the one exception to "no on-disk
inspection", and deliberately so: it must read the stored file to prove a secret never reached
it, and to prove a tampered envelope is caught.

The three backends are joined by a fourth, separately labelled branch: a `FileOriginalStore` +
adapter **without** the capability, so the fail-closed path is exercised against a real
backend rather than a double.

### 7.1 The seam end to end (`store-integration.test.mjs`)

`packages/mco-core/test/store-integration.test.mjs` drives `createOriginalStore` and
`createRedactedStore` over a real directory through the adapter. Since the review round the
seam defaults to **analyze** and an apply store requires an injected `redactor` and
`sanitizeMeta`, so this suite opens its fixtures through `createRedactedStore` with
`mode: 'apply'`; the two tests that are about the bare seam pass the hooks explicitly.

| Test | Asserts |
| --- | --- |
| seam round-trip | `put` → `get` over the adapter; the directory holds exactly the session-bound content entry (`deriveStorageId`) and the reserved journal entry |
| binary payload | a 256-byte buffer comes back as bytes, not text, byte-identical |
| metadata on disk | the envelope's metadata keys are exactly the allowlist |
| L1 | written, deleted, then reported `missing`; `pending: false`; `originals_lost` increments |
| L3 | an id the store never wrote is `unknown_ref` |
| L3 reserved id | the journal id read as an original is `unknown_ref`, never the journal's bytes |
| L2 | a tampered envelope makes the backend throw; the seam reports `unreadable` and hands out no content |
| L4 | a backend returning different bytes for a *content* id is a `mismatch`; the content is withheld |
| purge | a session purge deletes exactly that session's entry on disk and leaves the other session's file |
| expire | an injected clock; only the passed TTL is deleted, and the full result shape is asserted |
| fail-closed delete | a throwing `remove` leaves the entry and puts the storage id on `pendingDeletions`; `code: MCO_STORE_DELETE_FAILED`; the backend's message never appears |
| journal on disk | the journal is its own entry under `STORE_JOURNAL_ID`, `kind: 'store-journal'`, `version: 2`, and holds ids — not content |
| **real restart** | a new backend + adapter + seam over the same directory restores the reference from the journal; `stats().durable === true` |
| pending deletion across a restart | the marker survives, `start()` retries it in a new store, the file is gone, `get` answers L1 from the tombstone |
| TTL across a restart | the deadline was persisted: a new store expires an entry it never wrote |
| corrupt journal | version 999 fails closed with `MCO_STORE_JOURNAL_READ_FAILED`; `start()` reports `durable: false` and `get` reports the failure instead of inventing an L3 |
| **redaction end to end** | a real `Bearer` secret appears neither in the content file's bytes (base64-decoded or otherwise) nor in the journal entry; the restore returns the marker; the id is the hash of the **redacted** bytes |
| secret in metadata | a secret in `toolCallId` is refused with `MCO_STORE_META_SECRET`, the field name only, and **nothing** is written — no content entry and no journal |
| binary + redaction | a payload of all 256 byte values with no secret survives the redactor and the real backend byte-identically |
| surface | the redacted store still exposes `put`/`get`/`delete` and no backend vocabulary |
| **orphan sweep** | the adapter forwards `list`, so `start()` deletes an unreferenced entry; purge/expire/restart still work off the journal |
| seam validation | a malformed adapted backend is refused at construction with `StoreContractError` |

One layering detail the L2 test pins: TK-03 verifies the content hash itself before returning
bytes, so a **tampered envelope** surfaces as a backend throw and therefore as L2
(`unreadable`), not L4. L4 is what the seam reports when a backend hands over bytes that
differ from what was written — it detects that from the reference alone, because the id is the
content hash. Both paths are tested separately rather than asserted to be the same. The L4
fixture lies only about *content* ids: the journal must still round-trip, or the test would
prove a corrupt journal instead of a mismatched restore.

## 8. What remains open

Everything §8 listed before the stack has landed: the seam writes its journal, the two ad-hoc
optional backend methods are gone (the pending list travels in the journal), the barrel is
widened (§9), and the reserved-id constant is single-sourced. What is still **not** done, and is
deliberately left to the owning workstreams:

1. **`createBackendSelector` is not wired into a composition root.** It exists in
   `src/store-backends.js` and its own suite covers it, but no product code calls it yet — the
   composition root is TK-02/TK-06 work.
2. **Multi-process writers are now supported through the backend lock** (decision T6, §10.3). A
   backend without `acquireLock`/`releaseLock` is protected only within one process, and
   `stats().writerScope` reports which case applies.
3. **`start()`'s orphan sweep needs `list`.** The TK-03 adapter forwards it, so both real backends
   sweep; a backend without enumeration reports `orphans: []`, asserted by a test.

## 9. Stack integration (final)

This section records what the merge actually produced: which refs exist, which decisions were
taken to make the two lines coherent, and the evidence.

### 9.1 The refs

| Ref | PR | Base | Head | Contents |
| --- | --- | --- | --- | --- |
| `feat/tk-03-explicit-id` | #35 | `c13e77a` (`origin/feat/tk-03-store-backends`, i.e. PR #32) | `f84e3d2` | **One** additive commit: `src/store-backends.js` + its test file. Nothing else. PR #32 is not rewritten. |
| `feat/tk-05-store-redaction` | #34 | `main` (`9434304`) | see the PR | The executable contract, the unified `StoreContractError`, the single reserved-id derivation, seam-level backend validation, the contract suite over the memory double, the barrel widening. **No TK-03 import.** |
| `feat/tk-05-tk-03-stack` | #36 | `feat/tk-03-explicit-id` (#35 → #32) | see the PR | The adapter, the conformance suite over `FileOriginalStore`/`SqliteOriginalStore`, the joined end-to-end suite, this section. |
| `feat/tk-05-session-isolation` | #37 | `feat/tk-05-tk-03-stack` (#36) | this branch | The T1/T2/T5/T6 decision: session-bound `StoreRef` and storage keys, journal `version: 2`, backend and seam writer locks, `store-session-isolation.test.mjs`. |

Only #35's head is pinned, because it is the one head this workstream's documentation does not
itself change. #34, #36 and #37 all carry documents that describe their own head, so an embedded
SHA would be falsified by the next documentation commit; their PR pages are the authority.

The stack PR's base is `feat/tk-03-explicit-id` (**PR #35**), not `feat/tk-03-store-backends`
directly, because the adapter needs the explicit-id capability — so the chain a reviewer follows
is #36 → #35 → #32. The isolation PR (#37) sits on top of #36, so the full reviewer chain is
#37 → #36 → #35 → #32. `feat/tk-05-review-fixes`, quoted elsewhere in this workstream's history,
was the local build branch for PR #34 and was fast-forwarded into `feat/tk-05-store-redaction`; it
is not a published ref of its own.

The isolation PR **does** change `store-backends.js` — the version-2 envelope, the session key
derivation and the lock primitives — so the "empty diff" claim that held for #36 no longer applies
to it. Its TK-03 changes are additive: every pre-existing TK-03 test passes untouched, and a
content-addressed `put(content, meta)` behaves exactly as before.

### 9.2 The unified error class

Both lines had defined `StoreContractError`. `src/store/errors.js` now owns **the only** class of
that name and it extends `StoreError`; `src/store/contract.js` imports and re-exports it and
declares no class. The constructor keeps the properties the adapter and the suite rely on —
`code`, `method`, `field`, `returnedIdWellFormed` — and defaults `code` to the taxonomy value
`MCO_STORE_CONTRACT` while keeping the message a fixed, content-free sentence. A test asserts
binding identity across `contract.js`, `store/index.js`, the package barrel and `errors.js`,
plus `instanceof StoreError`.

Why one hierarchy rather than two: a contract violation is a programming error, so a caller that
catches `StoreError` today must not have to learn a second parallel tree, and `instanceof` must
not depend on which module the caller imported.

### 9.3 The single reserved-id constant

`STORE_JOURNAL_ID` is defined **once**, in `src/store/contract.js`:
`sha256('mco:originals:journal:v1')` =
`2d61ca945ef6abfb3bdf248de8717a364c395e55a589eb570ca80daaace1dca5`. `src/store/journal.js`
re-exports it as `JOURNAL_ID` (and `STORE_JOURNAL_DOMAIN` as `JOURNAL_DOMAIN`) for the seam and
its existing tests. The direction keeps `contract.js` free of the seam's internals — the
reserved id is a fact about the **backend contract**, which is why an adapter can name it
without importing the journal. Two tests pin the exact value and the identity of the bindings.

### 9.4 Seam-level backend validation

`createOriginalStore` calls `assertStoreBackend` at construction, in **both** modes, and only
the *default* backend may be absent (`options.backend === undefined`). `null` is validated, not
silently replaced: `??` used to substitute the in-memory double, turning a wiring mistake into a
store that looks healthy and loses everything on exit. A bad backend in apply mode therefore
fails at construction with a typed, content-free `StoreContractError` (with `method` naming the
missing contract method). `src/store/seam.js` imports `assertStoreBackend` from `./contract.js`
— never a storage module.

### 9.5 Journal writes go through the adapter

The seam writes the journal with `backend.write({ id: JOURNAL_ID, bytes, meta })`, exactly like
content. TK-03 derives ids from content, so the adapter declares `supportsExplicitId: true` and
hands the backend `{ contentId, id, isReservedId: (candidate) => candidate === id }`. The predicate
is exactly one id wide per call; `contentId` is what lets a later read verify the journal bytes
even though the entry is named by the reserved id. Without the capability the adapter refuses
before writing anything.

Session copies use the same mechanism one level down: `deriveStorageId(contentId, sessionId)` is
the id, `contentId` the declared content address, and the predicate authorises only that one id
(§10.1). A fresh backend instance therefore needs no predicate to read them.

Proven end to end in `store-integration.test.mjs`: the journal file exists on disk under the
reserved id; a brand-new `FileOriginalStore` + adapter + seam over the same directory restores
the reference and the content; a pending deletion is retried by `start()`; a TTL deadline set by
the previous instance expires.

### 9.6 Test evidence

| Ref (PR) | Head | `npm test` | `node scripts/verify.mjs` | `npm run guard` | CI |
| --- | --- | --- | --- | --- | --- |
| `feat/tk-03-explicit-id` (#35) | `f84e3d2` | 90 pass / 0 fail | 10 files, 90 tests, 0 failed | pass (24 files scanned) | 8/8 required green |
| `feat/tk-05-store-redaction` (#34) | see the PR | 205 pass / 0 fail | 13 files, 205 tests, 0 failed | pass (43 files scanned) | 8/8 required green |
| `feat/tk-05-tk-03-stack` (#36) | see the PR | 274 pass / 0 fail | 15 files, 274 tests, 0 failed | pass (47 files scanned) | 8/8 required green |
| `feat/tk-05-session-isolation` (#37) | `5822d8f` (round 2) | 354 pass / 0 fail | 17 files, 354 tests, 0 failed | pass (50 files scanned) | 8/8 required green ([run 43044280324](https://github.com/mco-research/mco/actions/runs/43044280324)) |

New files on the stack: `packages/mco-core/src/store/backends/tk03.js`,
`packages/mco-core/test/store-integration.test.mjs` (23 tests). The contract suite grows from 16
(memory double only, TK-05 branch) to 48 (memory double + two real backends + the adapter's
refusal path + the integration invariants).

The isolation branch adds `packages/mco-core/src/store/lock.js` and
`packages/mco-core/test/store-session-isolation.test.mjs` (39 tests, both real backends). The
round-2 fixes add `packages/mco-core/test/store-security-round2.test.mjs` (40 tests: 11 negative
regressions, each executed on both real backends), so the isolation head counts 354 tests.

The round-2 head and its run are named because they were the last verified state at the time of
writing; a further commit makes them stale, and the PR page takes over as the authority.

### 9.7 Reconciliation decisions, restated

1. **One error class** — `errors.js`, re-exported by `contract.js` (§9.2).
2. **One reserved id** — `contract.js`, re-exported by `journal.js` (§9.3).
3. **Validation at construction** — both modes; `null` validated (§9.4).
4. **Journal through the adapter** — declared capability + one-id predicate (§9.5).
5. **B's tests follow A's semantics** — `createRedactedStore` where redaction is not the subject;
   explicit hooks where the bare seam is under test; no assertion weakened, and the reviewed
   `pending` defect keeps a dedicated regression test.
6. **`store-backends.js` stays additive in behaviour.** At #36 the diff against
   `origin/feat/tk-03-store-backends` was **77 insertions, 10 deletions**; the isolation branch
   brings it to **239 insertions, 24 deletions** (`git diff --stat c13e77a --
   packages/mco-core/src/store-backends.js`). None of the deletions removes capability: the `put`
   signatures and the constructors gained trailing parameters, the hash derivation gained
   `contentId`/`entryId(...)`, the envelope gained `version`/`contentId`, the integrity checks now
   compare against the recorded content id, and the selectors open the SQLite lock table. No
   export was removed, no behaviour changed for a caller that omits the new arguments, and the
   module still imports nothing from `src/store/`. Content addressing remains the default.
7. **Barrel** — the contract surface and the adapter are exported deliberately; `core.test.mjs`'s
   pinned list is updated in the same commit.
8. **Redaction unbypassable** — the end-to-end test proves the secret is absent from the content
   file *and* from the journal entry, and a secret in a metadata field is refused with nothing
   written.
9. **No `list`** — explicit, tested limitation: the orphan sweep reports `[]` and leaves the
   entry; purge/expire/restart work off the journal alone.

## 10. Session isolation (decision T1/T2/T5/T6, 2026-11-11)

This section supersedes §5a's account of the explicit-id rules **only where it differs**; §5a is
kept because it explains why the capability exists.

### 10.1 Three id classes, two declarations

The backend no longer accepts a non-content id merely because a predicate claims it. A namespace
key needs **both**:

1. `options.isReservedId(id) === true` for this exact id, and
2. `options.contentId === sha256(bytes)` — the content address the bytes belong to.

```js
put(content, meta, { id, contentId, isReservedId })
```

The second declaration is what preserves the integrity check: the envelope records `contentId`
(`version: 2`), so a later `get` verifies the payload against its content address even though the
file or row is named by a session-bound key. Without it a well-formed id would have been a way to
write bytes that nothing can verify.

The adapter passes exactly the id it already validated:

```js
{ contentId, id, isReservedId: (candidate) => candidate === id }
```

so the backend's predicate is one id wide per call, and the seam's journal id and its session keys
are the only non-content ids that ever reach storage.

### 10.2 Session-bound storage keys

```
storageId = sha256("mco:originals:session:v1\0" + sessionId + "\0" + contentId)
```

Two sessions that redacted to identical bytes therefore hold two independent entries. That is the
whole point of the decision: ending session A deletes A's entry and leaves B's untouched, which a
shared entry could not do without relying on a journal reference as the only access control.

The journal (`version: 2`) records `{ id, storageId, authority, sessionId, kind, sizeBytes,
createdAt, expiresAt }` per copy. `authority` is 32 random bytes generated once per record and
persisted; `get`/`delete` require `(id, sessionId, authority)` to match before they touch
`storageId`. A bare content hash matches no record, so it resolves nothing and deletes nothing.

### 10.3 Single writer

Every journal mutation (`put`, `delete`, `purge`, `expire`, `start`) runs under a writer lock:

- backend-level when the backend offers `acquireLock(owner)` / `releaseLock(owner)` —
  `FileOriginalStore`: exclusive `.mco.lock`; `SqliteOriginalStore`: the single-row `store_lock`
  table;
- otherwise a process-wide `WeakMap` that **refuses** a second writer with `StoreLockError`
  (`MCO_STORE_LOCKED`).

The journal cache is invalidated inside the lock, so each mutation starts from a fresh read. The
previous read-modify-write-without-coordination window is closed; `stats().writerScope` reports
which level is in force so the remaining single-process case is visible rather than assumed.

**The lock is attributable, and age alone never revokes it (round 2, finding P1a).** The record
carries `owner`, a random `token` unique per acquisition, `host` and `pid`. A contender takes the
lock over only when the holder runs on the same host and its process is provably gone, or when the
record names no holder at all and is older than `lockTtlMs`. A holder on another host cannot be
probed and is never reaped. `releaseLock(owner)` deletes only the acquisition whose `token` this
instance holds; a late release from an earlier acquisition under the same owner name leaves the
current holder's lock untouched. The file lock is written to a sibling temporary file and `link`ed
into place, so a contender never reads a half-written record, and a reap/release unlinks only while
the exact judged bytes are still present. The SQLite table gained `token`/`host`/`pid` columns with
an in-place migration; a row from an older build has no attributable holder and can only be reaped
as debris past the TTL.

### 10.3a Round-2 conformance additions

`packages/mco-core/test/store-security-round2.test.mjs` adds one negative regression per finding of
the second review, over the same two real backends:

| Case | Assertion |
| --- | --- |
| live writer, same process | a five-millisecond TTL does not let a contender take the lock |
| live writer, foreign process | a real child holds the lock; still `MCO_STORE_LOCKED` past the TTL, reaped only after it is killed |
| foreign host | an ancient record from another hostname is never reaped |
| former holder | a late release with the same owner name cannot drop the new holder's lock |
| short TTL under load | the loser is refused explicitly and no journal reference is lost |
| stale authority | purge + re-put under a new authority, then the old `delete(ref)` → `MCO_STORE_UNKNOWN_REF`, new copy intact |
| re-put before the lock | the delete predicate sees the fresh journal, not the caller's snapshot |
| malformed purge scope | `{}`, `{sessionId:''}`, an invalid id, `null`, a string → `MCO_STORE_PURGE_SCOPE`, nothing deleted |
| TTL in the read path | an expired ref is refused (L1) without any prior `expire()`, the copy is gone, the tombstone proves it |
| TTL deletion failure | the read stays refused and `pending: true`, retried by `start()` |
| apply without a backend | `StoreBackendRequiredError` at construction, before any backend call |

### 10.4 What the conformance suites now cover

`packages/mco-core/test/store-session-isolation.test.mjs` runs every case against
`FileOriginalStore` and `SqliteOriginalStore` through the adapter — no in-memory double:

| Case | Assertion |
| --- | --- |
| identical content A/B | same `id`, different `authority`, different `storageId`, three backend entries |
| end of A | A's id deleted, `get(a)` → L1, `get(b)` unchanged, two entries left |
| bare hash | `get` → L3, `delete` → `MCO_STORE_UNKNOWN_REF`, bound copy untouched |
| independent TTLs | only the expired session's copy goes; both insertion orders |
| restart | new seam over the same backend restores the binding; a pending deletion is retried |
| journal-write failure | `ok: false`, `pending: false`, `MCO_STORE_JOURNAL_WRITE_FAILED`, content intact |
| physical-delete failure | `pending: true`, durable obligation, backend text absent, retried after recovery |
| two writers | every fulfilled put survives; the loser gets `MCO_STORE_LOCKED`; the lock does not leak |
| purge(all) | every copy deleted, only the journal remains, the store stays usable |
| secrets | raw bytes absent from every persisted entry, every file on disk, the result, `stats()` and `pendingDeletions` |
| journal | `version: 2`, ids and administration only, `parseJournal` rejects an unknown version |

### 10.5 Residual limits

- A backend **without** `acquireLock` is protected only inside one process; `writerScope` says so.
- Duplication is linear in the number of sessions holding the same content — the accepted cost of
  verifiable session-end deletion.
- A `StoreRef` kept past its session end is a dead reference and answers L1; that is accurate, not
  a loss.
- The writer lock is scoped to one backend location; two hosts over a network filesystem are outside
  the tested envelope.
