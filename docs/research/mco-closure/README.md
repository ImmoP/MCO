# MCO closure research archive (TK21–TK24)

Sanitized copy of the feasibility evidence for the TK21–TK24 NO-GO decisions, taken
from `/work/tmp/tk2*` on 2026-12-03. The programme is closed; these files are preserved
**as evidence, not as code to run**. Nothing here is imported by the packages or by
`scripts/verify.mjs`.

The authoritative narrative stays in
[`docs/development/mco-programme-closure-2026-12-03.md`](../../development/mco-programme-closure-2026-12-03.md).
This directory adds only the primary artifacts that document referenced but had left
outside version control.

## Contents

| Path | What it is |
| --- | --- |
| `tk21/TK21-REPORT.md` | TokenEconomizer / adaptive tool pruning study — **NO-GO** (3.06 % ceiling) |
| `tk21/{analysis,evidence,final,sessions}.json` | Aggregates: per-repo variant results, tool-schema ceiling, per-session token/cost fields |
| `tk21/*.mjs`, `tk21/catalog/*` | Extraction, scoring and host-probe scripts; catalog tool description dump |
| `tk22/TK22-REPORT.md` | Repository micro-skills study — **NO-GO** (3.12 % ceiling, 0.10–0.57 % holdout) |
| `tk22/*.mjs` | Canonicalization, per-repo carry, candidate-table scripts |
| `tk23/final.json`, `tk23/episodes.json` | Failure-loop episode aggregates (205 episodes / 874 calls) |
| `tk23/*.mjs` | Episode detection, spiral/holdout/gate scripts |
| `tk24/TK24-REPORT.md` | Cache-aware context lifecycle — **NO-GO** (2.4 % of paid tokens, +4.96 % bill at best) |
| `tk24/final.json` | Policy sweep results (P1/P2/P3) at four cache-read prices |
| `tk24/rows.json` | Per-call field ledger over the 440-transcript corpus (16.4 MB) |
| `tk24/*.mjs` | Extraction, ledger, policy, sensitivity and refetch scripts |
| `MCO_ARCH_REASSESSMENT.md` | Cross-stage architecture reassessment (call-count governing law) |

**TK23 has no report file.** The closure report cites `/work/tmp/tk23/final.json`; no
`TK23-REPORT.md` ever existed there. `final.json` plus `episodes.json` and the scripts
are the complete surviving TK23 record.

## Deliberately excluded

| Excluded | Reason |
| --- | --- |
| `tk22/corpus.json`, `tk22/corpus2.json` (107 / 105 MB), `tk23/corpus2–4.json`, `tk24/corpus5–7.json` (30–32 MB each) | Large runtime artifacts that embed raw tool-result text and absolute session paths under `C:\Users\researcher\…`. Derived, regenerable, and outside the "no private session content" boundary. |
| `tk24/rows.json` field `file`/`repo` | Kept — verified field-only (provider, model, token counts, cost, tool counters). No prompt or result text, no user path. |
| Nothing else | Every remaining file is aggregate JSON or script source; a scan for key/token/private-key patterns found no credential material. |

The excluded corpora stay at `/work/tmp/tk2*` on the authoring machine. Their extraction
scripts are here, so the corpora can be rebuilt from the session journals if needed;
`tk24/extract3.mjs` is the reference extractor (fields only, streaming).

## Reproducibility manifests

The scripts are the manifests: each reads a fixed set of inputs by relative name and
prints the table the report quotes. Rebuild order for TK24 is `extract3.mjs` →
`rows.json` → `core.mjs`/`ledger.mjs` → `policy*.mjs` → `final*.mjs` → `sens*.mjs` →
`table.mjs`. Scripts expect their corpora in the working directory; copy the excluded
corpora beside them to rerun. No script makes a provider call.

## Unit caveats that travel with these numbers

- TK24's "% of bill" column in the sensitivity table is a percentage of a **re-priced
  baseline**, not of the observed $14.56 bill (closure report §9, §12.1).
- The 21.0 % "provider tokens" row and the 2.4 % headline are **nested**, not
  comparable: paid subset vs all routes (§12.1).
- `cost: 0` on subscription routes is a structural non-report, not free usage (§12).
