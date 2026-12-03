# TK-09 Windows core E2E — provisional implementation

Issue: #22. Stacked base: `feat/ansi-spec-safety` at
`db3b7cfce8103505f7261de155f050c562cc3477` (Draft PR #52).

**Status: Draft, NOT ACCEPTED.** The hardened head `46035931` was verified
natively on Windows Node 24.18.0 and Node 22.23.4: 19/19 targeted tests,
715/715 full-suite tests, guards and verification. The Node 22 run also
passed the 44-fixture TK-07 benchmark (5 repeats, 0 quality failures).
A later change at `79d6ce7` added `kind` to Store read authorization,
contradicting the established F3 Store contract; native Windows Node 24
correctly failed 1/716 tests, and Node 22 was not run for that commit.
This change has now been reverted in the latest branch source, with a
contract-aligned TK-09 regression test. **The latest head is not yet tested.**
GitHub Actions are blocked by account billing and are not used as evidence. No ticket closure, merge or
production activation is requested.

## Composition boundary

`createCoreE2E({ store, registry, policy })` receives a previously
constructed `createRedactedStore` instance and creates the TK-06 persistence
gate. Both the immediate post-write check and all later restoration use one
private `readOriginal(ref, sessionId)` function; there is no fallback reader
and no attempt to reconstruct from an R summary. The caller must authenticate
and supply the current session ID. A validated immutable snapshot of the
reference is passed to `OriginalStore.get` to prevent accessor-based
check/use drift.

A factory-private `WeakMap` certifies stores created by `createRedactedStore`;
structurally compatible, potentially unredacted objects are refused before
use. The bridge snapshots the factory's guarded `put/get/stats` operations
and does not trust subsequent replacement of public methods.

The Store's `kind` field is descriptive metadata, **not** part of read
authorization. Only `id + sessionId + authority` select a stored original,
and trusted `kind` for loss marking comes from the journal, never the caller
(F3). TK-09 verifies a relabelled `kind` does not block a legitimate read;
an incorrect authority still fails closed.

The gate confirms `put` by reading its session-bound ref and checking the
exact bytes and content ID before returning `{ok:true,ref,persistedText}`.
The core independently revalidates this receipt. Failed writes, redaction
refusals, invalid refs, unreadable originals and detector failures fail closed.

The default compression mode is `analyze` and the default registry is empty.
Explicit `mode:'apply'`, an apply-mode redacted store, a registered strategy
set and session binding are required for mutations.

This is a **core-only** layer. No OMP/Pi tool hooks, external provider,
Manifest integration, background process, credential store, E5 native add-on,
network fetch or npm publication are introduced. A later adapter must call
the same `restore(ref, currentSessionId)` entrypoint, not implement another
storage read.

## Windows acceptance command

From the root of an isolated checkout of
`feat/tk09-windows-core-e2e`:

```powershell
npm run guard
npm test
npm run verify
node --test packages/mco-core/test/tk09-core-e2e.test.mjs
node scripts/bench-tk07.mjs --repeat 5
```

Record the exact commit SHA, Node and npm versions, counts, fail/skip totals
and clean/dirty tree state. Test-only temporary directories are cleaned up.

## Acceptance scope of the new tests

- Apply R: three backends (in-memory double, file, node:sqlite);
  confirmed write-before-compress and exact subsequent restore.
- Apply L: three backends; persisted bytes, JSON validity and no R reference.
- Analyze: unchanged body and no store writes.
- Recognized secret bypass: no persistence; direct store path redacts.
- After purge: explicit L1 and `originals_lost` increment; no guessed original.
- Forged or cross-session reference: no unauthorized read; L3 on a
  syntactically valid but unknown authority.
- Simulated backend read failure: L2; modified stored bytes: L4.
- Failed writes and failed lossless inverse: safe original fallback.
- Irreversible class I: rejected at strategy registration.
- Accessor-backed reference: normalized snapshot, no check/use drift.
- Factory provenance: structural fake store rejected before persistence.
- F3 compatibility: relabelled caller `kind` is ignored for authorization,
  while forged `authority` is rejected and caller kind never appears in diagnostics.
- Replaced public store methods cannot bypass the guarded capabilities.
- Simulated missing post-write read confirmation: safe original fallback.
- UTF-8 BOM: byte-exact restore.

## TC-F5/F6 and incomplete-PEM security tranche (unverified latest head)

The independent core tests had already confirmed loss markings L1–L4,
`originals_lost`, no reconstruction, and refusal of a broken class-L
inverse. The new focused bridge adds **observable quality evidence**:

- `scripts/bench-tk07.mjs` now passes the actual bypass `reason` into
  `gateRoundTrip`. `MCO_COMPRESS_ROUNDTRIP_FAILED` must produce a **failed Q2**
  even though the core safely returns the original text.
- A class-R restore which returns a Store `lost.code` L1–L4 produces a
  **failed Q2** with a content-free `lostCode`.
- `scripts/tk09-q2-evidence.mjs` maps these actually observed failures to
  `TC-F5` / `TC-F6`, `error_class: K2`, `quality_qualified: false`,
  `quality_gates.Q2: fail`, and `originals_lost`. It **never** pretends a
  measurement is valid without TK-14: `measurement_validity: pending_TK14`.
- In the fixture benchmark a K2 observation remains a failed quality gate,
  keeps its row in the denominator and credits zero saving. The full TK-14
  A/B/validity/aggregation machinery is not claimed here.
- Tests `test/tk09-quality-evidence.test.mjs` exercise TC-F5 through a real
  store purge and TC-F6 through a deliberately broken decoder. They verify
  that failures cannot be hidden by a safe bypass or a missing counter.

**Incomplete PEM:** A valid private-key `BEGIN` with no following valid
`END` is suspicious even though H-4's scanner returns no *complete span*.
The new linear `hasUnterminatedPemPrivateKey` predicate triggers compression
bypass and a **typed refusal of any direct Store write**, including the byte,
metadata and preview channels. Tests are in
`packages/mco-core/test/pem-incomplete-security.test.mjs` and updated H-4
audit tests. Complete PEM blocks retain the prior redaction spans.

**Non-guarantee:** Core bypass returns the caller's original text, which may
contain a secret. That return is not an agent-wire redaction guarantee;
TK-12/TK-13 must explicitly enforce NF-5 before mutating tool-result content
or details. Generic secret formats remain heuristic, not provably exhaustive.

**Important:** All changes in this subsection were committed **after** the
passing 716/716 Windows Node-22/Node-24 evidence on `1b350a2`. The new
branch head has **not** been run natively on Windows and must remain Draft.

## Still blocking TK-09 acceptance

1. Re-run the entire suite and new tests on the latest F3-compatible head,
   first under native Windows Node 24.18.0 and then Node 22.23.4. Previous
   passing results are for `46035931`, and the failed 715/716 is for
   `79d6ce7`. Neither proves the new fix until rerun.
2. Independently review the new bridge, including ref/session authorization,
   error-channel content, redaction identity and read-after-write races.
3. Check TK-09 acceptance against the spec, including TC-F5/TC-F6,
   Q2/K2 reporting and the restore-tool's future adapter boundary.
4. Reverify the new incomplete-PEM conservative rule and the changed
   TK-07 H-4 contract tests under both Windows Node runtimes. The policy is
   implemented but not independently security-approved; no comprehensive
   secret-safety claim is made.
5. GitHub Actions, native Linux and both macOS architectures are deferred
   for the current Windows-first phase, **not waived for cross-platform release**.
6. Adapter lifecycle-driven `purge` is not part of this core ticket;
   it remains a TK-12/TK-13 release blocker.

The implementation and its tests are intentionally kept in a separate
stacked Draft PR until independent review and local evidence exist.
