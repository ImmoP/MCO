# TK-07 independent holdout evaluation — pre-registered protocol

**Status: protocol only; no holdout corpus acquired or evaluated yet.**
This document is a validation plan, NOT a new savings claim, a release approval, or a new TK-07 ticket.

## Purpose

The first reported 26.09% UTF-8 byte reduction and ~27.17% offline `o200k_base` token reduction are from **44 MCO-authored fixtures**; they establish that the pipeline can reduce selected samples, not how it performs on unseen tool outputs. A holdout evaluation must be selected independently of the TK-07 compressor implementations and kept unchanged while testing.

## Collection (freeze before tuning)

**Target:** 80–120 independent tool-result bodies, collected from real build/test/CLI runs or license-compatible public examples **not written to demonstrate MCO**. Include log/build (at least 30), JSON arrays (at least 20), unified diffs (at least 20), and protected/negative/non-target outputs (at least 10). These are *sampling goals*, not a claim that data are already collected. If a group cannot meet the target, explicitly mark it small; do not fill with generated lookalikes.

Source requirements for each fixture: `origin` (e.g., user-owned run or specific public-source URL), project/tool/version, captured timestamp (if known), license or authorization for inclusion, `toolHint`, SHA-256 of the **evaluated sanitized bytes**, size, and sampling cohort. Link to original only if public and safe. Check whether each public artifact actually permits redistribution before committing its content.

Sample **before** asking whether MCO compresses it: every nth eligible record in a defined source window or another reproducible, stated sampling procedure. Never select by success or savings. No TK-07 MCO-authored fixtures or copies/near-duplicates. Max one quarter from any one project, with unique run IDs and hashes; record project-level clustering so bootstrap intervals do not pretend repeated lines are independent sources.

**Privacy and secrets:** only synthetic/authorized or **pre-sanitized** external data may enter the project. Strip real secrets, tokens, user emails and sensitive paths *before* any check-in; document the sanitizer's transformation without recording sensitive original values. If provenance does not permit distribution, retain input outside Git in a local restricted directory, publish only sanitized metadata and aggregate counts. Do not place raw sensitive lines into test diagnostics, stdout, or benchmark debug reports. `.gitignore` is not an access-control mechanism.

Freeze the manifest and SHA-256 values as a separate auditable preparation step **before** running the compressor. Then evaluate the frozen holdout without adjusting compressors. If tuning is needed, split the corpus by source project into development and **new untouched validation** cohorts; never relabel the same holdout as out-of-sample after tuning.

## Execution

Current `scripts/bench-tk07.mjs` accepts a custom `root` only through its programmatic API (`main(..., { root })`); there is not yet an independently reviewed public CLI option for an external corpus. Create a small **read-only evaluation runner** only after review, or use the existing module entrypoint with explicit `root`, and pass the frozen external manifest. Keep the external corpus outside the repository by default.

- Execute exactly the same TK-06 orchestration, policy, restore gate, redaction and TK-07 strategies as the first benchmark.
- `npm test`, verify and guard first; record commit SHA. For the external corpus, do not use the fixed MCO-authored expected goldens as a selection filter.
- Byte counts: exact UTF-8 input and returned `result.text`, including every `[mco-ref:…]` token. Fail-safe bypass/negative savings remain in the denominator. Credited savings are **zero on a Q1/Q2/Q3 failure**; any Q-failure is a failed evaluation.
- Offline tokenizer: explicitly versioned `js-tiktoken@1.0.21`/`o200k_base` stored **outside** the runtime dependency graph. Same encoder for both arms; no provider charge/cost claim. Token deltas may be negative even when bytes shrink.
- Repeat >=5 on the frozen manifest; report each repeat and min/median/max output token totals because random `storeRef.authority` can change BPE counts.
- Per group: `N`, aggregate input/output tokens/bytes, credited saved units and ratio, compressor vs bypass counts/reasons, Q1/Q2/Q3 count, tokens added (negative cases), median and worst case. Report corpus-weighted and group-macro rates separately; include `0`-saving records.
- Also measure wall-clock processing overhead and extra OriginalStore writes/reads separately from model-token counts. Do not claim end-to-end agent speed or cost without provider-level experiments.
- Treat **protected-content rules** as hard invariants. Any lost stack frame/test failure/error message/path/line/hunk header, unresolvable R ref, incorrect L inverse, or output secret is a failing gate rather than an acceptable mean improvement.

## Review / acceptance

1. Provenance + licensing + secret sanitization verified independently.
2. Holdout manifest frozen and count distribution audited.
3. 100% Q1/Q2/Q3 pass; individual quality failures stop evaluation.
4. Results reproducible across five runs with documented token variance.
5. Summaries include confidence intervals where feasible and explicit selection bias limitations; bootstrap at the project/source level if multiple fixtures originate from one project.
6. Contrast with the original 44 MCO-authored fixtures **without treating those as independent validation**. Do not silently pool the two corpora.
7. Report no claimed production token/cost savings without live OMP/Pi integration and workload-level telemetry.
8. Cross-platform CI on native Windows/Linux/macOS remains a separate merge/release gate. GitHub Actions billing is currently blocking it.

**Non-goals:** no merge, no live agent changes, no broader TK-10 scope, no new runtime dependency, no E5.
