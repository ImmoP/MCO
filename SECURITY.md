# Security policy

## Status: experimental, non-production, unsupported

MCO is a **closed experimental research programme**, not a product. The programme ended on
2026-12-03 with a **NO-GO**: no mechanism produced a net provider-token reduction that survived
an independent holdout against the 5 % gate. This repository is a preserved research record.

- **Do not deploy it.** The extension, the durable store, the offload path and the R49 patch are
  lab-qualified only, against two host generations on one workstation.
- **No supported versions.** There are no releases, no maintenance branches and no security
  backports. Nothing here receives fixes.
- **The test suite fails** in this snapshot (54 failing tests, all explained in
  [`README.md`](README.md#test-status) and [`SANITIZATION.md`](SANITIZATION.md)). A green run is
  not a claim this snapshot can make.
- **No security contact exists.** No maintainer is assigned to this record; do not report
  vulnerabilities expecting a response or a fix.

## Known limitations that matter for security

Summarised from [`docs/development/mco-preservation-2026-12-03.md`](docs/development/mco-preservation-2026-12-03.md)
and the closure report; those documents are authoritative.

| # | Limitation |
| --- | --- |
| S1–S3 | The fix for escaped JSON keys in the redaction path (issue #46, draft PR #47) is **unreviewed**. PRs #47/#48 and findings #49/#50 were open at closure. A redaction miss there can put a secret in a journal or on the wire. |
| S4 | Redaction is **pattern-based, not cryptographic**. A secret shape no pattern knows is not detected. The safe-patch boundary vetoes any candidate the redactor would change, but never sees an unknown shape. |
| S5 | On OMP 18.x, `details.trace` carried the raw command and output. The patch replaces it with a marker, but an **unmodelled host shape is forwarded untouched**. |
| C1 | The preserved R49 call-id rule is wider than the store's metadata rule, so ids that pass the patch can be silently dropped (fail-open, no corruption). Unvalidated, unmerged. |
| C7 | R49 widens an input boundary by construction only; it was never run. |
| — | Archive sanitisation was pattern-based. Kept artifacts are counters and script source; a novel secret shape would not have been caught. |

## Scope of this document

This file documents the state of the preserved record. It is not an offer of support, a
vulnerability-disclosure programme, or a statement that the code is safe to run.
