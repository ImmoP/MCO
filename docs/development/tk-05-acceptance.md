# TK-05 acceptance evidence

Evidence for issue #18 (*OriginalStore-Seam und Secret-Redaktionsmodul*). Every acceptance criterion is
listed with the check that proves it and how to re-run that check. Nothing here is a claim about
behaviour that was not executed.

Branch: `feat/tk-05-session-isolation`, based on **PR #36** (`feat/tk-05-tk-03-stack`), which is
stacked on **PR #35** (`feat/tk-03-explicit-id`) and **PR #34** (`feat/tk-05-store-redaction`) on
top of **PR #32** (TK-03). It implements the binding T1/T2/T5/T6 decision of 2026-11-11
(`docs/development/tk-05-review-response.md`, section “Entscheidung T1/T2/T5/T6”): the content id
stays `sha256(redacted bytes)`, but resolution and deletion are **session-bound**, no content is
shared across sessions, and the single-writer rule is enforced by the backend or explicitly by the
seam.

The earlier PRs keep their history and are not rewritten; their documents describe their own state.
This file describes the isolation branch in addition, not instead. E5 remains **not granted** and
`better-sqlite3` is neither installed nor loaded.
Specification: `docs/spec/mco-mvp-spec.md` — §5.3 (reversibility classes, L1–L4), §5.7
(`OriginalStore` interface), §5.8 (what is written to the store, TTL, fail-closed deletion), §6.6
(secrets), §8.1 (analyse mode), §13 (NF-12, NF-13, NF-20). Ticket: issue #18.

Two internal modules inside `@mco/core`, per decision A: `src/store/` (persistence + loss) and
`src/redaction/` (detection + replacement), plus one bridge onto TK-03
(`src/store/backends/tk03.js`) and the integration layer where they meet (`src/integration.js`).

## Local verification

Node 24.18.0 (host), Windows x64, session-isolation worktree. CI evidence for the round-3 code:
**8/8 required jobs green on the code head `5bb6ec2`**, run
[43049080467](https://github.com/mco-research/mco/actions/runs/43049080467) (Windows x64, Linux x64,
macOS ARM64 and macOS x64; Node 22.23.4 and 24.22.2; nightly rows gated and not counted). This
documentation commit is the child of that head and changes no executable file.

| Command | Result |
| --- | --- |
| `npm test` (`node --test`) | **363 pass / 0 fail** (40 are the round-2 and 9 the round-3 security regressions) |
| `node scripts/verify.mjs` | pass, 18 files / 5 packages, 363 tests, 0 failed |
| `node scripts/verify.mjs --json` | pass, per-file counts below, `problems: []` |
| `npm run guard` | pass — deps OK (5 packages, 0 external lockfile packages), toolchain OK (51 files scanned, no API above the Node v22.23.4 floor), CI matrix in sync (8 required + 3 nightly jobs) |

Per-file counts from `node scripts/verify.mjs --json` on this branch:

| File | pass | fail |
| --- | --- | --- |
| `packages/mco-core/test/core.test.mjs` | 5 | 0 |
| `packages/mco-core/test/integration.test.mjs` | 21 | 0 |
| `packages/mco-core/test/redaction.test.mjs` | 17 | 0 |
| `packages/mco-core/test/store-backends.test.mjs` | 14 | 0 |
| `packages/mco-core/test/store-contract.test.mjs` | 48 | 0 |
| `packages/mco-core/test/store-integration.test.mjs` | 23 | 0 |
| `packages/mco-core/test/store-security-round2.test.mjs` | 40 | 0 |
| `packages/mco-core/test/store-security-round3.test.mjs` | 9 | 0 |
| `packages/mco-core/test/store-session-isolation.test.mjs` | 39 | 0 |
| `packages/mco-core/test/store.test.mjs` | 73 | 0 |
| `packages/mco-config/test/config.test.mjs` | 2 | 0 |
| `packages/mco-benchmarks/test/benchmarks.test.mjs` | 2 | 0 |
| `packages/mco-adapter-omp/test/adapter-omp.test.mjs` | 3 | 0 |
| `packages/mco-adapter-pi/test/adapter-pi.test.mjs` | 3 | 0 |
| `test/ci/ci-matrix.test.mjs` | 20 | 0 |
| `test/ci/runner-selftest.test.mjs` | 10 | 0 |
| `test/guards/dependency-guard.test.mjs` | 16 | 0 |
| `test/guards/toolchain-guard.test.mjs` | 18 | 0 |
| **aggregate** | **363** | **0** |

The aggregate equals the sum of the per-file runs, which is what `scripts/verify.mjs` exists to
prove: the runner really executed the tests rather than exiting 0 on an empty discovery.
**Test discovery from the repository root was checked separately.** `node --test` from the repo root
discovers every package file, including the new `store-session-isolation.test.mjs`. The runner's
default discovery pattern picks up nested directories, so no runner configuration had to change.

**The isolation matrix runs against the real backends.** `store-session-isolation.test.mjs` opens
`FileOriginalStore` (temporary directory) and `SqliteOriginalStore` (`node:sqlite`, file database)
through the binding adapter and repeats every case on both. It covers: identical content in A and B,
session end of A with B still active, the old A ref no longer resolving, B readable and unchanged,
independent TTLs, a restart between storage and deletion, a failing journal write, a failing
physical delete, two racing writers with the single-writer rule, `purge(all)`, and a scan of store,
journal and error channel for unredacted secrets. No in-memory double is involved.

**A restart is also proven outside the test runner.** A one-off script opened a store over a
temporary directory, wrote one original, closed everything, then constructed **new** instances of
all three objects over the same directory and read the original back from the journal alone. The
script was deleted after the run; the same path is asserted permanently by *a real restart restores
the reference from the journal on disk* in `store-integration.test.mjs`.

Re-run:

```sh
npm test
node scripts/verify.mjs
npm run guard
```

## Acceptance criteria

14 criteria: 8 from the **Seam** block and 6 from the **Redaktion (Entscheidung A)** block of
issue #18.

| # | Criterion (issue #18) | Proof | Status |
| --- | --- | --- | --- |
| 1 | Seam: the `OriginalStore` interface (`put`/`get`/`delete`) contains **no** storage type (§5.7) | `store.test.mjs` → *the interface names no storage type* rejects `sqlite`, `DatabaseSync`, `StatementSync`, `better-sqlite3` on the public surface; *the seam exposes put, get and delete* asserts the three methods; `src/store/` imports no filesystem, database or driver module at all. | pass |
| 2 | Seam: `StoreRef` is lowercase-hex, carries kind and size; two different contents yield different IDs (§5.3) | `store.test.mjs` → *the reference id is lowercase-hex and carries kind and size* (also asserts the session-bound fields `sessionId` and `authority`), *two different contents yield two different ids*, *the same content yields the same id*, *the id does not depend on the timestamp*, *the id is short enough for a file name*, *the lookup is case-insensitive*. | pass |
| 3 | Seam: the behaviour on a **missing key** and on an **oversized value** is defined (draft-05 §4.3) | `store.test.mjs` → *a missing key is defined: the read fails with a loss marking* (returns `{ok:false, lost:{code:'L3'}}`, no invented content); *an oversized value is refused with a defined rejection, not truncated* (`StoreSizeError`, code `MCO_STORE_SIZE`, and nothing is persisted); *a value at exactly the limit is accepted*. | pass |
| 4 | Seam: TTL `null` (until session end); a `ttlSeconds > 0` acts **additionally**, the earlier one wins (§5.8) | `store.test.mjs` → *ttlSeconds null means unlimited until the session ends*, *a positive ttlSeconds expires the entry, and the earlier expiry wins*, *the session-end deletion wins over a longer ttl*, *the session purge only touches the named session*, *independent TTLs invalidate only the expired session reference*, *an invalid ttl is rejected*. `store-session-isolation.test.mjs` repeats the independent-TTL case over the real file and SQLite backends in both insertion orders. The clock is injected, so the behaviour is deterministic. | pass |
| 5 | Seam: deletion is **fail-closed** — a failed deletion counts as not deleted and is retried on the next start (§5.8) | `store.test.mjs` → *a failed delete counts as not deleted and is retried on the next start* (the marker reaches the journal **before** the attempt, the entry survives, `start()` retries it), *a deletion that keeps failing stays pending*, *a confirmed delete removes the entry*, and — the durability half — *F4 — a pending deletion survives a restart and is retried by start()* (a **second store instance** over the same backend, no shared in-process state), *F4 — a failed journal write makes remove() fail instead of claiming pending*, *F4 — a corrupted journal is an explicit failure, never an empty journal*, *F4 — a backend without journal support is reported as non-durable, never as protected*. | pass |
| 6 | Seam: analyse mode creates **no** store entry (§8.1) | `store.test.mjs` → *the analyse mode creates no store entry at all*: `put` rejects with `StoreBypassError` and the backend list stays empty; *the analyse mode is the default and writes nothing (F1)* — the default mode is `analyze`, and `start`/`purge`/`expire`/`get` write **no journal either**; *the apply mode persists*. | pass |
| 7 | Seam: the loss conditions **L1–L4** are each checked, each with a `lost` marking, a reason, a timestamp and an increased `originals_lost` counter (§5.3; the English identifiers `missing` / `unreadable` / `unknown_ref` / `mismatch` are carried as a comment on the L1–L4 lines, per `spec-audit.md §5` P1) | `store.test.mjs` → *the four loss conditions carry their reason codes*, *L1 — the store entry does not exist any more*, *L2 — the entry exists but cannot be read*, *L3 — the reference points to an id with no store entry*, *L4 — the restore does not return the persisted content*, *L4 — the reference announces a size the store does not hold*, *every loss increments the counter originals_lost and marks the entry lost* (asserts the four reason codes in order), *a loss marking carries a reason and a timestamp*, *the loss tracker counts and keeps the markings*. The L1–L4 lines carry their English identifiers as inline comments in `src/store/loss.js` (the `LOSS_REASONS` table: `L1: 'missing', // reason code: missing`, and so on), plus a comment block above it. | pass |
| 8 | Seam: on loss, **no** replacement original is created from the compressed form (§13 NF-13) | `store.test.mjs` → *a loss never yields a reconstructed original (NF-13)*: `content` is `undefined`, explicitly not `''`, and the marking carries `lost: true`. `src/store/loss.js` → `createLossMarking` never writes a content field. | pass |
| 9 | Redaction: detection is **deterministic** — the same input text yields identical output, byte-wise, over many runs | `redaction.test.mjs` → *redaction: deterministic across many runs* (100 repetitions compared on text, count and pattern ids). The implementation sorts matches by offset and pattern order, uses no timestamp and no randomness, and breaks ties between equal spans by plain **codepoint comparison** — not `localeCompare` — so the ordering is locale-independent by construction (spec §5.2 rule 1: no locale or timezone dependence). | pass |
| 10 | Redaction: the detection patterns are **configurable** (the list can be extended without a core change) | `redaction.test.mjs` → *redaction: custom patterns are extensible without core changes* (`createRedactor({ extraPatterns })`), *redaction: composePatterns merges custom and default patterns*, *redaction: the strict catalogue fails fast on a malformed pattern*. `integration.test.mjs` → *F5 — extraPatterns reach the byte path and the metadata channel*. The catalogue is a plain data list of `{id, name, pattern, flags, group}`; no pattern is hard-wired into the matching logic, and a caller-supplied rule protects content, bytes **and** metadata. | pass |
| 11 | Redaction: known credential formats and **structured secret/value pairs** are protected; the minimum set of sensitive names is `authorization`, `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key` (§6.6) | `redaction.test.mjs` → *redaction: FN fixtures — real secrets are absent from the redacted output* (9 fixtures: bearer token, `sk-` key, AWS key id, JWT, PEM private key, JSON structured pair, `Set-Cookie`, `Cookie`, `Proxy-Authorization`, GitHub token). All five required names are in `SENSITIVE_NAMES` in `src/redaction/patterns.js` (23 names in total). | pass |
| 12 | Redaction: **no** unredacted secrets in the store, in metadata or in log previews (§5.8, §6.6; NF-12) | `store.test.mjs` → *the redactor runs before the write, and only the redacted bytes are stored* (the backend holds `token=[REDACTED] value`, the raw value is absent, and the restore returns the redacted content). `redaction.test.mjs` → *redaction: FN fixtures* additionally asserts the raw value is absent from the whole result object, not only from the text, and *redaction: result is traceable without leaking the secret*. Metadata is restricted to an allowlist (*the metadata that reaches the backend holds nothing but the allowlist*), and — since the review — every persisted string is additionally shape-checked **and** run through the detector (*F3 — a secret in any persisted metadata field is refused, and nothing is written*, *F3 — createRedactedStore refuses metadata that still contains a secret*). The preview channel is now tested: `redaction.test.mjs` → *redaction: the preview redacts before it truncates and stays bounded*, `integration.test.mjs` → *F3 — a preview never contains a secret and is bounded*, *F3 — truncation happens after redaction, never before*, *F3 — a preview of arbitrary bytes does not throw*. | pass |
| 13 | Redaction: the restore returns the **redacted** content; **no** path recovers the raw value (§5.8) | `redaction.test.mjs` → *redaction: restore output (redacted text) never contains the raw secret*. `store.test.mjs` → *the redactor runs before the write, and only the redacted bytes are stored* (the restore path returns the redacted bytes). The redaction module exports no API that returns the raw value: `redactText` / `redact` / `createRedactor` return the redacted text, the marker and the pattern ids only. | pass |
| 14 | Redaction: a section **„Grenzen der Erkennungsfähigkeit"** exists as documentation in the module and names at least obfuscated/wrapped secrets, nested formats and unknown formats; **no security guarantee** is derived from the heuristic alone (§6.6) | `src/redaction/redact.js`, module header: the section *Grenzen der Erkennungsfähigkeit* names all three required limits (obfuscated/line-wrapped secrets, nested formats, unknown formats) plus the minimum-length and non-ASCII limits, and states explicitly that the heuristic is a damage limitation and **keine Sicherheitsgarantie**. | pass |

### Session-isolation criteria (architecture decision T1/T2/T5/T6)

The decision adds twelve obligations beyond issue #18's list. Each is proven against the real file
and `node:sqlite` backends in `store-session-isolation.test.mjs` unless stated otherwise.

| # | Obligation | Proof | Status |
| --- | --- | --- | --- |
| I1 | Identical content in session A and B | *identical content, session end, old ref, survivor*: same `id`, different `authority`, different `deriveStorageId`, three backend entries (two copies + journal) | pass |
| I2 | End of A while B stays active | same test: `purge({ sessionId: 'session-a' })` returns exactly A's id, leaves two entries | pass |
| I3 | The old A reference no longer resolves | same test: `get(a)` → `ok: false`, `lost.code === 'L1'`, no content | pass |
| I4 | B's content is still readable and unchanged | same test: `get(b)` → `ok: true`, text matches `^token \[REDACTED:[^\]]+\] end$` | pass |
| I5 | Independent TTLs | *independent TTLs invalidate only their own session*, both insertion orders, short and long deadline in the same backend | pass |
| I6 | Restart between storage and deletion | *a restart keeps the binding, and deletion still works* plus *a pending deletion survives a real restart and is retried* | pass |
| I7 | Failure of the journal write | *a failed journal write is never reported as success*: `ok: false`, `pending: false`, `MCO_STORE_JOURNAL_WRITE_FAILED`, content intact, retry succeeds | pass |
| I8 | Failure of the physical delete | *a failed physical delete stays pending and is retried*: `pending: true`, durable obligation, no backend text in the result, retry after recovery | pass |
| I9 | Parallel store instances and single-writer protection | *concurrent writers never lose an update* (every fulfilled put is present) and *a second writer is refused explicitly* (`MCO_STORE_LOCKED`, never admitted) | pass |
| I10 | Complete purge of all sessions | *purge(all) removes every session copy and keeps the store usable*: every ref L1, only the journal remains, a later put succeeds | pass |
| I11 | No unredacted secret in store, journal or error channel | *no unredacted secret in the store, the journal or an error*: raw secret bytes absent from every persisted entry and every file on disk, absent from the result, `stats()` and `pendingDeletions`; *the persisted journal holds administration only* | pass |
| I12 | A bare hash resolves and deletes nothing | *a bare content hash resolves and deletes nothing*: `get` → L3, `delete` → `MCO_STORE_UNKNOWN_REF`, the bound copy untouched | pass |

### Round-2 security criteria (PR #37 review comment 6798402309)

Each row is a confirmed finding from the second review. The proof column names the negative
regression test in `store-security-round2.test.mjs`; every case runs over the **real** file
backend and the **real** `node:sqlite` backend, and each was verified to fail against the
pre-fix implementation (11 cases, 31 backend-level failures) before the fix was accepted.

| # | Obligation | Proof | Status |
| --- | --- | --- | --- |
| R1a | A live writer is never deprived of its lock by age alone, on both backends | *a live writer keeps its lock past the TTL* (in-process, `lockTtlMs = 5 ms`), *a live writer in another process keeps its lock past the TTL* (a real child holds the lock; still refused after the TTL), *a record from another host is never reaped, however old*, *a former holder cannot release the lock of the writer that took over*, *a short TTL does not corrupt the journal under real contention* | pass |
| R1b | `delete(ref)` decides `id + sessionId + authority` inside the writer lock, against the fresh journal | *an old authority cannot delete a newer copy of the same session entry* (the review's reproduction: purge, re-put under a new authority, then the stale delete → `MCO_STORE_UNKNOWN_REF`, the new copy intact), *a re-put between the caller read and the writer lock is not deleted*, *deleting the caller own bound ref still succeeds exactly once* | pass |
| R1c | A malformed purge scope is refused, never confirmed as success | *purge without a usable session id is refused, not a silent success* (`{}`, `{sessionId:''}`, `{sessionId:'not a valid id!'}`, `null`, a string → `MCO_STORE_PURGE_SCOPE`, zero deletions), *a purge that cannot record its obligation is not a success* | pass |
| R2a | The TTL bound is enforced by the read path | *get refuses an expired original without a prior expire() call* (injected clock; `ok:false`, `L1`, content absent, copy physically gone, tombstone proof), *a failed TTL deletion still refuses the read and stays pending* (`pending:true`, retried by `start()`), *a TTL of null is still unlimited in the read path* | pass |
| R2b | Apply mode cannot silently use a non-persistent in-memory backend | *apply mode without an explicit backend is refused at construction* (`StoreBackendRequiredError` `MCO_STORE_BACKEND_REQUIRED`, both through the seam and `createRedactedStore`) | pass |

**Pre-fix falsification.** The same file, run against the pre-fix `seam.js` and
`store-backends.js` from the previous head, fails every P1/P2 case (31 failures across the two
backends). That is the evidence that the assertions are regression tests and not restatements of
the new code.

### Round-3 security criteria (PR #37 review comment 6799529032)

The third review confirmed the round-2 fixes and raised one new P1: the **expired branch of
`get(ref)`** still deleted by `storageId` from a pre-lock snapshot, so a purge plus re-put of the
same redacted bytes into the same session could lose the **newer** copy. Both cases run over the
real file backend and the real `node:sqlite` backend.

| # | Obligation | Proof | Status |
| --- | --- | --- | --- |
| S1a | The expired read decides *what to delete* under the writer lock on `id + sessionId + authority`, and re-confirms that the **locked** record is still due | *a purge and re-put cannot be deleted by a stale expired read*, *an expire sweep and re-put cannot be deleted by a stale expired read*. Both park the read between its journal snapshot and its lock with a gate on the journal read, then let a second instance purge/expire and re-put the identical bytes under a new authority. The caller's ref stays refused (L1); the newer authority still resolves, its copy is physically present, and nothing is left pending for it | pass |
| S1b | A local `unrecordedContent` observation never becomes a pending deletion for a storage key that the fresh journal still references | *an absorbed unrecorded write is not a live reference*: a failed put's journal write leaves a local observation; a second instance then stores the identical bytes into the same session (same storage key, new authority); the next journal write and `start()` must not delete it | pass |

**Pre-fix falsification.** With the round-2 predicate (`entry.storageId === matched.storageId`)
restored, both S1a cases fail on both backends with *the newer authority still resolves*
(6 failures). With the unguarded absorb restored, S1b fails on both backends with *the live storage
key is not retried* (2 failures). Restoring the fix makes all 9 tests green.

### Audit: snapshot-to-lock races in the other store operations

The review asked whether the same class exists elsewhere. Every journal mutation already runs
inside `withWriter`, which invalidates the cache and re-reads before mutating. The audit therefore
looked for **decisions taken outside the lock that later drive a deletion**:

| Operation | Decision point | Verdict |
| --- | --- | --- |
| `put` | no deletion; the content id, session and deadline are computed from the caller's own value before the lock. A re-put of an existing storage key reuses its authority and collapses the deadline to the earlier one | no race |
| `delete(ref)` | `id + sessionId + authority` **is** the predicate, evaluated under the lock (round 2) | no race |
| `purge` / `expire` | the predicate is evaluated on the freshly loaded journal; the *scope* comes from the caller, not from a snapshot | no race |
| `start` pending retry | retries `state.pendingDeletions` from the locked journal; markers only ever name a storage key that was unreferenced when they were recorded | no race on the retry itself |
| `start` orphan sweep | runs under the lock over the locked journal's `refs` and `pendingDeletions` | no race |
| `get` expired branch | fixed by S1a | **was** the reported race |
| local `unrecordedContent` absorb (`saveJournal`, `startLocked`) | the set is filled **before** the lock; the absorb ran against the locked state but ignored it | fixed by S1b |

**Residual, named.** The local `unrecordedContent` set lives only in the process that failed the
put. If that process dies before it writes again, the content entry is unreferenced and is swept by
`start()`'s orphan pass on the next run — which is the intended outcome, because a killed process
had no live reference to protect. The fix above only stops the same process from turning its own
observation into a deletion of a *newer, referenced* copy.

### Criterion 12 — both halves now have tests

The review round closed the gap this section used to record. The *store* channel is proven by the
allowlist plus the shape check plus the injected detector. The *log-preview* channel is proven by
`createSafePreview`: it redacts **before** it truncates (so a secret straddling the cut is already
gone), bounds the result by code points, and never throws on arbitrary bytes.

**Still not proven:** that a production logger *calls* `createSafePreview`. No logging surface
exists yet, so the preview function is the only sanctioned path but not an enforced one. That is
an integration item for the adapter workstream, not something this package can prove.

### Not covered by this ticket

- The **loss conditions in the adapter** — the fallback to the original or the explicit error text
  (spec §5.3 (a)) is an adapter behaviour and belongs to the adapter tickets.
- The **real adapters' session-end hook.** The store supports `purge({ sessionId })` and enforces it,
  but the OMP and Pi adapters do not yet call it; that wiring belongs to the adapter tickets and is
  not claimed here.
- **Multi-host concurrency.** The writer lock is per backend location. Two hosts sharing one
  directory over a network filesystem are outside the tested envelope.

## Changed behaviour (review round)

The security review rejected the first version of this branch. These are the **behaviour changes**;
the per-finding evidence is in `docs/development/tk-05-review-response.md`.

| Area | Before | Now |
| --- | --- | --- |
| Default mode | `apply` | `analyze` — the mode that persists nothing (F1) |
| Apply-mode construction | any call, pass-through redactor | requires `redactor` **and** `sanitizeMeta`; otherwise `StoreRedactionRequiredError` `MCO_STORE_REDACTION_REQUIRED` at construction, zero backend calls (F1, F3) |
| `createRedactedStore` | spread caller options **before** `redactor`, so a caller could override it | installs its own `redactor` + `sanitizeMeta` **after** the spread and throws a `TypeError` if the caller supplies either (F1) |
| Persisted metadata strings | allowlist only | allowlist **+** closed shape per field (`META_FIELD_RULES`) **+** injected detector; a hit rejects the whole `put` (F3) |
| Loss-marking `detail` | raw backend error message | static message from the frozen `STORE_DIAGNOSTICS` map; at most a whitelisted `backendCode` token `[A-Z][A-Z0-9_]{0,31}` (F3) |
| Unknown metadata key names | echoed in the `TypeError` | count only (`error.fields`); a key is caller input and may carry a secret (F3) |
| `ref.kind` in a marking | echoed from the caller's ref | the kind the **store recorded**, or none (F3) |
| Bookkeeping | in-process `Map`/`Set` | one reserved backend entry (`JOURNAL_ID`), written through `write`/`read`/`remove` (F4) |
| Pending deletion marker | in-process `Set`, best-effort backend method | persisted **before** the delete attempt; a failed journal write is a failed operation, never `pending: true` (F4) |
| TTL deadline | in-process only | `expiresAt` in the journal, so `expire()` works in a new process (F4) |
| `purge` / `expire` / `start` | needed backend `list` | journal is the source of truth; `list` is optional and used only for an unreferenced-content sweep (F4). The TK-03 adapter forwards `list`, so the sweep runs on both real backends. |
| Content id vs. session | second `put` overwrote the entry; one purge destroyed the other session's ref | **no de-duplication across sessions**. One physical copy per `(id, sessionId)` under `deriveStorageId`, one journal record per copy, `delete(ref)`/`purge` touch exactly that copy (T1/T2/T5) |
| `StoreRef` | `{ id, kind, sizeBytes }` | `{ id, kind, sizeBytes, sessionId, authority }`, frozen. A bare hash resolves nothing and deletes nothing — `get` → L3, `delete` → `MCO_STORE_UNKNOWN_REF` (T1/T5) |
| Apply-mode `put` without a session | stored content with no session binding | refused at the seam with `StoreSessionRequiredError` (`MCO_STORE_SESSION_REQUIRED`) (T1) |
| Journal document | `version: 1`, refs `{ id, sessionId, … }` | `version: 2`, refs `{ id, storageId, authority, sessionId, … }`; tombstones name storage ids |
| Concurrent writers | documented limitation; two instances could lose each other's refs | writer lock for every journal mutation — backend `acquireLock`/`releaseLock` (file lock, SQLite `store_lock`) or a process-wide `WeakMap`; the loser gets `StoreLockError` `MCO_STORE_LOCKED`, never a silent write (T6) |
| Redaction failure | pass-through / silent | `StoreRedactionError` `MCO_STORE_REDACTION_FAILED`, static message, nothing written (F5) |
| Invalid pattern set | ignored | `createRedactor({ strict: true })` (and `createRedactedStore`) throws `RedactionPatternError` at construction (F5) |
| `latin1` byte codec | `TextDecoder('latin1')`, which is windows-1252 — 0x80–0x9F were rewritten | `String.fromCharCode`/`charCodeAt` bijection over 0x00–0xFF (F5) |
| Log preview | none | `createSafePreview` — redact, then truncate, bounded by code points (F3) |

Round 2 — the second security review (PR #37, comment 6798402309):

| Area | Before | Now |
| --- | --- | --- |
| Writer lock, takeover | any record older than `lockTtlMs` was reaped, so a **live** writer could be displaced (file: `expired || !processAlive`; SQLite: `age > lockTtlMs`) | age alone never authorises a takeover. The record carries owner, a per-acquisition random token, host and PID; only a provably dead same-host holder (or ownerless debris older than the TTL) is reaped (P1a) |
| Writer lock, release | owner name was the only check, so a late release could drop a newer holder's lock; the file lock was create-then-write (a contender could read a partial record) | release requires owner **and** the acquisition token; the file lock is written to a temp file and `link`ed into place; a reap/release unlinks only while the exact judged bytes are still there (P1a) |
| `delete(ref)` | authority was checked against a possibly cached journal **before** the lock, then the predicate matched only `storageId` — an old authority could delete a newer copy | the `id + sessionId + authority` match **is** the deletion predicate, evaluated under the writer lock against the fresh journal; no match → `MCO_STORE_UNKNOWN_REF`, never `ok: true` (P1b) |
| `purge` without a session | `{ ok: true, deleted: [] }` | refused with `StorePurgeScopeError` `MCO_STORE_PURGE_SCOPE`; only analyse mode keeps a scope-less success, because it persists nothing (P1c) |
| `get(ref)` and the TTL | `expiresAt` ignored on the read path; an expired original stayed readable until `expire()` ran | the read refuses an expired reference (L1, no content) and queues the durable deletion first; a failed deletion keeps the read refused and reports `pending: true` (P2a) |
| Apply-mode backend | absent `backend` silently became `createMemoryBackend()` | `StoreBackendRequiredError` `MCO_STORE_BACKEND_REQUIRED` at construction, before any backend call; analyse mode keeps the double (P2b) |

Round 3 — the third security review (PR #37, comment 6799529032):

| Area | Before | Now |
| --- | --- | --- |
| `get(ref)`, expired branch | the read authorised on the pre-lock snapshot, then deleted by `storageId`. A purge plus re-put of the same redacted bytes reused `deriveStorageId`, so the stale read destroyed the **newer, valid** copy | the expired branch's deletion predicate re-matches `id + sessionId + authority` **and** re-confirms the deadline on the record in the freshly loaded journal, all under the writer lock. A replaced or purged record matches nothing; the read stays refused because the caller's own ref has expired (S1a) |
| `unrecordedContent` absorb | a put whose journal write failed remembered its storage key, and the next journal write queued it as a pending deletion unconditionally — a second instance may have stored the identical bytes into the same session in between | the absorb only queues keys the fresh journal does **not** reference; a storage key with a live reference is discharged, not deleted (S1b) |

### Reserved journal entry

The seam keeps its index in **one reserved backend entry**, addressed through the ordinary
`write`/`read`/`remove` contract:

| Property | Value |
| --- | --- |
| id | sha256 of `'mco:originals:journal:v1'` (`JOURNAL_ID`), 64 lowercase hex — a valid store id on every backend |
| content | UTF-8 JSON `{ version: 2, refs, pendingDeletions, deletedIds }` |
| `refs` element | `{ id, storageId, authority, sessionId, kind, sizeBytes, createdAt, expiresAt }` |
| `deletedIds` | bounded tombstone list (`MAX_TOMBSTONES` = 256) of **storage ids**, so L1 stays distinguishable from L3 per session |
| visibility | internal: never returned as a `StoreRef`; `get`/`delete` answer `MCO_STORE_UNKNOWN_REF`; content whose id hashes to it is refused (`MCO_STORE_RESERVED_ID`) |
| failure | absent ⇒ empty journal (first run); unreadable/unparseable **or version ≠ 2** ⇒ `MCO_STORE_JOURNAL_READ_FAILED`, **never** an empty journal; unwritable ⇒ `MCO_STORE_JOURNAL_WRITE_FAILED` on the triggering operation |
| concurrency | read-modify-write under a writer lock; the cache is invalidated inside the lock, so each write starts from a fresh read |

Because the journal rides on the ordinary contract, a backend needs **no** extra method to persist
it. The binding backend contract is `write({id, bytes, meta})`, `read(id)`, `remove(id)`, with
`has(id)` and `list()` strictly optional; `acquireLock(owner)`/`releaseLock(owner)` are optional and
make the single-writer rule cross-process. It also means the restart tests are a real
reconstruction: two store instances over one shared backend object, with nothing shared but the
bytes.

## Negative controls (the gates actually fail)

A gate that never fires proves nothing, so each was exercised against a deliberately broken input.
All of these are inside the test files and run in the normal suite.

| Control | Expected | Result |
| --- | --- | --- |
| `put` with a value above `maxBytes` | rejection, no partial write | `StoreSizeError` (`MCO_STORE_SIZE`); `stats().entries` stays 0 |
| `put` in analyse mode | no store entry at all | `StoreBypassError` (`MCO_STORE_BYPASS`); the backend list stays empty |
| `get` for an id that was never written (L3) | loss marking, no content | `ok:false`, `code:'L3'`, `reason:'unknown_ref'`, `content` undefined |
| `get` for an entry that was written and then deleted (L1) | loss marking, no content | `code:'L1'`, `reason:'missing'` |
| `get` on a backend whose `read` throws (L2) | loss marking, no raw error | `code:'L2'`, `reason:'unreadable'`, `detail` is the **static** taxonomy message; the backend text is discarded, only a whitelisted `backendCode` token may survive |
| `get` after the backend returned different bytes (L4) | loss marking, the wrong bytes are not handed out | `code:'L4'`, `reason:'mismatch'`, `content` undefined |
| `get` with a ref whose announced `sizeBytes` differs from the store | loss marking | `code:'L4'`, `reason:'mismatch'` |
| `delete` on a backend whose `remove` throws | fail-closed: not deleted, pending | `ok:false`, `pending:true`, id on `pendingDeletions`, the entry survives |
| `delete` that keeps failing on the next start | stays pending | `retried: []`, `stillPending: [id]` |
| `put` of an unknown metadata field | rejected, not silently dropped | `TypeError`; the rejected key **names** are not echoed (a key is caller input), the count is (`fields`) |
| `put` in apply mode without `redactor` / `sanitizeMeta` | refused at construction | `StoreRedactionRequiredError` (`MCO_STORE_REDACTION_REQUIRED`), `missing: ['redactor','sanitizeMeta']`, zero backend calls |
| a secret inside `toolName` / `toolCallId` / `sessionId` | whole `put` refused | `StoreMetaSecretError` (`MCO_STORE_META_SECRET`) naming the **field**; backend stays empty; absent from `JSON.stringify(error)` |
| a metadata value outside its documented shape | refused | `StoreMetaError` (`MCO_STORE_META_INVALID`) naming the field only |
| a backend `read`/`remove`/`write` message carrying a secret | never surfaced | result carries `code` + static `message`; the secret is absent from the result, from `stats()` and from the thrown error's stack |
| a caller-supplied `ref.kind` carrying a secret | never echoed into a marking | the marking carries the kind the **store recorded**, or none |
| a redactor that throws / rejects / returns a non-string non-bytes value | typed failure, nothing written | `StoreRedactionError` (`MCO_STORE_REDACTION_FAILED`), static message, no secret in the stack, backend empty |
| unsupported content type (`42`, `{}`, `null`, `undefined`, `[]`) in apply mode | typed failure, nothing written | `MCO_STORE_REDACTION_FAILED`, backend empty |
| a malformed pattern set on the **strict** path | refused at construction | `RedactionPatternError` (`MCO_REDACTION_INVALID_PATTERN`) carrying the **index** only |
| a journal write that throws | the triggering operation fails | `MCO_STORE_JOURNAL_WRITE_FAILED`, `pending:false` — no fail-closed protection is claimed |
| a journal that cannot be parsed | explicit failure, never "empty" | `MCO_STORE_JOURNAL_READ_FAILED` on `start`/`get`/`purge`/`expire`/`delete` |
| a backend that cannot persist the journal | non-durable, the put fails | `MCO_STORE_JOURNAL_WRITE_FAILED`; `stats().durable === false`; the unrecorded content is removed again |
| a content id equal to the reserved journal id | refused | `assertNotReservedId` throws `MCO_STORE_RESERVED_ID`; `get`/`delete` on it answer `MCO_STORE_UNKNOWN_REF` |
| `createStoreRef` with a non-hex id | rejected | `TypeError` |
| `normalizeTtl(0)` / `normalizeTtl(-5)` | rejected | `RangeError` |
| A redaction input that is not a string (`undefined`, `null`, `42`, `{}`, `[]`, `Symbol`) | no throw, safe result | a string result, `redactionCount: 0`, `redacted: false` |
| An invalid custom pattern (`([unclosed`, `null`, a string) on the **lenient** path | ignored, not fatal | the text passes through unchanged, `redactionCount: 0` — lenient stays opt-in and is not reachable from `createRedactedStore` |
| A **harmless look-alike** string (7 FP fixtures) | survives byte-identically | placeholder prose, a bare `authorization` mention, `const token = "abc";`, a git sha, `Cookie: <value>` documentation, a JWT without dots, a basic-auth URL placeholder — all unchanged, `redactionCount: 0` |
| A **real secret** in an unusual but supported form (9 FN fixtures) | removed | bearer token, `sk-` key, AWS key id, JWT, PEM block, JSON pair, `Set-Cookie`, `Cookie`, `Proxy-Authorization`, GitHub token — the raw value is absent from the text *and* from the whole result object |
| The `originals_lost` counter | increments once per loss | 0 → 1 (L1) → 2 (L2) → 3 (L3) → 4 (L4), four markings, each with a reason and a timestamp and **no** content |
| The dependency guard, on a new package with a runtime dependency | violation | `npm run guard` fails the PR |
| The toolchain guard, on an API that does not exist on Node 22 | violation | `npm run guard` fails the PR |

The two fixture groups the ticket names explicitly — false positives (harmless text that looks like
a secret) and false negatives (real secrets in unusual forms) — are separate fixture arrays in
`packages/mco-core/test/redaction.test.mjs` and are each asserted in their own test.

## Known limitations

- **The redaction heuristic is a heuristic.** Obfuscated, line-wrapped, nested and unknown secret
  formats are **documented limits**, not covered guarantees; the module says so in its own
  *Grenzen der Erkennungsfähigkeit* section. **No security guarantee is derived from it.** A
  secret that is split across two independent fields, wrapped in Base64, broken up by
  homoglyphs or encoded in a vendor-specific format is generally not detected. The FP and FN
  fixture groups bound the current behaviour; they do not prove completeness in either direction.
- **The store seam is backend-neutral; the concrete backends come from TK-03.** TK-03 (issue #16)
  owns `src/store-backends.js`. The adapter that joins them (`src/store/backends/tk03.js`) lives on
  the stack because it has to import TK-03 — importing it into the TK-05 line would reverse the
  dependency direction that line preserves. TK-03's `better-sqlite3` branch is **not** implemented
  because the external approval **E5** has not been granted; it is neither installed nor loaded.
- **`list` is optional.** The seam's index is the durable journal, so `purge`, `expire` and `start`
  work after a restart with `write`/`read`/`remove` alone. `start()`'s sweep of unreferenced content
  entries needs enumeration; a backend without `list` reports `start().orphans === []`. The TK-03
  adapter forwards `list`, so both real backends perform the sweep; only a backend offering neither
  `list` nor enumeration is limited, and a test asserts the empty-sweep behaviour for such a backend.
- **No de-duplication across sessions.** Identical redacted content in two sessions occupies two
  copies. That is the binding T1/T2 decision: verifiable session-end deletion wins over local disk
  savings.
- **The writer lock is per backend location.** File lock and SQLite row lock hold across processes on
  one host. A backend without `acquireLock` is protected only within one process, and
  `stats().writerScope` reports `'process'`. Two hosts sharing a directory over a network filesystem
  are outside the tested envelope.
- **The lock protocol leaves one narrow race on the file backend.** A reap or release re-reads
  the document and unlinks only if the bytes are unchanged. Between that read and the `unlink`
  another process could in principle replace and re-lock the file; POSIX rename/link semantics make
  the window one syscall wide and the new document can only be written by a competitor that
  already won an exclusive create, but it is not a compare-and-swap on every filesystem. The SQLite
  backend has no such window: its delete is a single conditional `DELETE … AND token = ?`. Closing
  the file-backend window needs an OS-level advisory lock (`flock`/`LockFileEx`), which is a platform
  dependency and therefore outside this ticket.
- **A writer that dies between write and release leaves a lock.** It is reaped once its process is
  provably gone (same host). A holder on another host is never reaped — deliberate, because liveness
  cannot be probed — so a multi-host deployment needs operator intervention after a crash. The
  tested envelope remains one host per backend location.
- **The session-end hook is still not wired into the adapters.** The store now *refuses* a malformed
  purge instead of confirming it, but OMP/Pi do not call `purge({ sessionId })` yet. That remains a
  release/integration gate and is **not** closed by this PR.
- **The authority is a capability, not a secret key.** It makes a `StoreRef` unguessable and binds it
  to one session; it is persisted in the journal and shares the backend's access controls.
- **Redaction is once and irreversible.** The store holds only the redacted content; the restore
  returns the **redacted** content; **no** path recovers the raw secret value. A secret that was
  redacted is gone — that is the intended behaviour, not a defect (spec §5.8, NF-12).
- **The redaction and the store are separate modules that do not know each other.** The seam takes
  the redactor **and** a metadata sanitiser as injected functions. There is **no pass-through
  default any more**: `createOriginalStore` defaults to `mode: 'analyze'` (which persists nothing)
  and **refuses to construct** an apply-mode store without both hooks
  (`StoreRedactionRequiredError`). `createRedactedStore` installs both and rejects a caller-supplied
  `redactor`/`sanitizeMeta` with a `TypeError`. Decision A therefore holds without a security hole:
  the seam imports nothing from `src/redaction/`, and the wiring is not optional.
- **The log-preview channel is now a tested surface, but not yet wired into a logger.**
  `createSafePreview(content, { maxLength })` redacts **first** and truncates **second** (truncating
  first would leave a partial secret and hide it from the detector), bounds the result by code
  points and never throws. That closes issue-#18 criterion 12's preview half as *behaviour*. What
  remains open is that no logging surface exists yet, so no production log path is proven to call
  it.
- **Windows client behaviour is not proven by CI.** `windows-latest` is Windows Server 2025, not a
  Windows 10/11 client; the client matrix is a manual release gate (spec §11.5).
- **macOS x64 is Node's experimental tier.** MCO deliberately makes it release-blocking (spec
  §11.4); it is a counted required job on every PR, not a tolerated one.
- **The CI matrix result is observed, not predicted.** All **8 required jobs** are green on each
  of PR #34, #35 and #36: Windows x64, Linux x64, macOS ARM64 and macOS x64, each on Node
  **22.23.4** (the floor) and Node **24.22.2**. The nightly rows are gated behind their schedule
  and are **not** counted in that 8. The exact run IDs and URLs are deliberately not embedded in
  this file: a further commit to any head would create new runs and make an embedded ID false.
  They are listed in the PR bodies instead, where they can be updated without touching the head
  (see the "CI" section of #34 and #36).
