# TK-06 — Kompressor-Registry, Dispatcher, Orchestrierung, Fail-Safe

Source: [Issue #19](https://github.com/mco-research/mco/issues/19), based on **main** merge `ceedff0954a87977337dc8752cf964dfc9e2127b` (INTEG-01 / PR #39).

**Status: implemented, pending independent review.** The core landed as
`packages/mco-core/src/compression/` (contracts, registry, dispatcher,
orchestration) with three test files and an updated barrel pin. Local gates are
green; the PR stays Draft until CI on the code head and an independent review
exist. Details and honest limitations: `docs/development/tk-06-report.md`.

## What to build

Use `packages/mco-core/src/` with new, narrow modules for an immutable compressor registry, deterministic dispatcher and fail-safe orchestration. Preserve the existing store/redaction interfaces and pinned barrel-surface tests; update exported API and its pin together. ESM, zero new dependencies, native Windows/Linux/macOS, Node 22.23.4 floor.

The authority is `docs/spec/mco-mvp-spec.md` §§5.1–5.6, 5.10, 6, 8 and issue #19. Do not introduce a concrete JSON/log/diff/search compressor (TK-07/TK-10), actual store/backends writes (TK-09), OMP/Pi adapters or protected-content parsing that belongs to another ticket.

## Non-negotiable runtime contract

1. Registry validates each strategy with stable ID, declared class **L** or **R**, `detect(text)` returning numeric confidence **0..1**, and `compress(input)` contract. **I is forbidden.** Duplicate IDs, malformed strategy/unsafe class must be rejected with content-free errors.
2. Dispatcher is deterministic: test fixture order and tie-breaking must be explicitly fixed and stable; Tool hint (`read`/`bash`/`grep`/`find`/`glob`/`other`) is an optimisation only and cannot force a semantically incorrect strategy. No catch-all transform of unknown bytes. Detection exceptions/nonfinite/invalid confidences must not escape or produce corrupt output.
3. Guard **before** invoking any strategy or injected storage callback: disabled/analyze/bypass, `minBytes`, protected payload or origin, unknown/unclassifiable input; only the exact input may be returned. Respect protected System/Developer roles and message boundaries via caller-supplied role/protection signals rather than importing agent-specific metadata. Do not trust a strategy's `protectedHits` as an override of the guard.
4. On eligible data, enforce **persist-confirmed-before-compress** via an **injected abstract persistence gate**, not by importing a TK-03 backend or writing files. If no confirmed storage operation is available for a transform requiring persistence, return the original unchanged. A thrown/rejected/unsuccessful persistence operation is a bypass, never a partially compressed result.
5. Verify the result rigorously: `kind:'error'`, thrown compressor, missing/invalid `text`, declared vs returned class mismatch, impossible sizes, malformed store reference, unsafe/unresolvable R reference, missing decoder, failed byte-exact L round-trip => original **verbatim**. Validate that R is session-bound (`id`, `kind`, `sizeBytes`, `sessionId`, `authority`), and do not treat a bare hash as authority. No unsafe reconstruction.
6. **Payload-free error diagnostics** only: no raw content or secret substring in thrown errors, returned `reason`, log previews or diagnostic callbacks. No nondeterministic timestamp/reason in the byte-level output. No optimistic token/cost savings or result from unimplemented compressors.
7. Use deterministic readonly strategies and explicit injected dependencies. No network, environment lookups, OS-specific behaviour, vendor/model/Manifest/OMP/Pi references in the core module.

## Caution: current spec boundary

§5.5 says the original is persisted before compression; §5.3/NF-12 say the Store persists **redacted** content, and `TK-06` may not perform actual writes (TK-09). The orchestration's storage-acknowledgement capability must be an injected contract; its implementation is deferred to TK-09. Do **not** persist raw secrets or invent an in-memory success acknowledgment. Any ambiguity on the L-class persistence requirement vs current TK-09 scope must be documented with a proposed compatible interpretation, not silently changed.

Fallback to unchanged input is the algorithmic contract of TK-06; adapter/host safety gates are separate and cannot be claimed as passed until OMP/Pi real integration tests.

## Test plan (mandatory)

- Per-trigger failure injection: detect throw/NaN/out-of-range, compressor throw, `kind:'error'`, illegal class, no R ref, invalid R ref, missing original, store reject/throw/false ack, L decoder throw, L decoded-bytes mismatch, protected, too small, unclassifiable, analyze/disabled. Assert byte-for-byte original on **every** bypass; no exceptions to the agent path.
- Exact order trace: guard → detect/dispatch → **storage ack** → compressor → L verification / R-reference validation → response. Assert compressor is never called after a failed acknowledgement and no write occurs in analyze mode.
- L round-trip fixtures: CRLF/LF, trailing whitespace, Unicode and ordering; 100 repeated calls must yield identical bytes.
- R reference binding: raw ID alone cannot be accepted, no cross-session synthetic authority.
- Protected-content and secret sentinel in input, errors, result, and diagnostic callbacks; errors never contain the sentinel.
- ToolHint optimisation cannot misclassify input; deterministic tie-break in both strategy registration orders.
- Static boundaries: core module imports no adapters, Manifest, provider, model metadata, no new runtime deps.
- Existing 422-test suite remains green; `npm ci`, `npm test`, `node scripts/verify.mjs`, `npm run guard`. CI **8/8 required** on the final PR head (not just this planning-only commit). Nightly separately identified.

## Deliverables

Implement code and tests; update `packages/mco-core/src/index.js` and the exact-export contract test. Keep issue #19 and PR Draft until independent review. Record PR URL, head SHA, test count, CI run, each fail-safe case's test, unsolved decisions, and honest limitations. No automatic merge to `main`, no issue closure.

**Permissions:** E5 is NOT granted. No `better-sqlite3`, `typescript`, `esbuild` or other unapproved dependencies. No real-provider calls, agent extension deployment, credentials, gateway modifications, TK-07/TK-09/TK-10 implementation, or store API changes outside ticket scope.
