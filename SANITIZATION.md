# Publication snapshot — sanitization record

This directory is a **sanitized publication snapshot** of the MCO research repository. It was
produced on 2026-12-03 from the consolidated `main` tree as a plain file export: **no Git
history, no branches, no remotes, no tags**. The private research repository it came from is
unmodified and remains the authoritative record.

Nothing was rewritten to change a result. Every number, every dataset grouping, every fixture
byte that carried no private identifier, and every research conclusion is exactly as it was in
the source tree. This document records the substitutions without repeating the values that were
removed.

## What was replaced

| Class | Occurrences | Replacement |
| --- | ---: | --- |
| Operator account slug, in repository URLs and paths | 165 | a neutral project/owner slug and `researcher` |
| Operator legal name and commit identity | 1 | `Example Researcher <researcher@example.invalid>` |
| Personal filesystem paths (user profile, scratch roots, results trees) | ~150 | `/work/…`, `/home/researcher`, `C:\Users\researcher` |
| Tailnet IPv4 addresses (4 distinct) | 174 | `100.64.0.10`–`100.64.0.30` (RFC 6598 range) |
| Tailnet MagicDNS suffix and node hostnames (4 distinct) | 58 | `example-tailnet.ts.net`, `node-alpha`, `workstation-a`, `laptop-b` |
| Tailnet node public key | 5 | 64 `1` characters |
| Public peer and relay IPv4 addresses | 15 | `198.51.100.61`, `198.51.100.112` (RFC 5737) |
| Tailnet account identifier (relay email) | 2 | `operator@example.invalid` |
| Provider API-key fragments (2 distinct, incl. trailing characters) | 5 | `mnfst_…SYN1`, `mnfst_…SYN2` |
| Plugin artifact digest fragment | 4 | `<redacted-digest>` |
| Private session identifiers (UUIDv7) | 254 distinct | stable `0f0f0f00-…` synthetics, one per original |
| Unrelated private repository names in the study corpus | 16 distinct | `study-repo-a` … `study-repo-j`, `study-mco-1` … `study-mco-6` (see *Pseudonym audit*) |

Session identifiers were mapped one-to-one and deterministically, so a session that appears in
two artifacts is still recognisably the same session after substitution. Corpus repository labels
were mapped one-for-one as well, so group membership, group sizes and every per-group aggregate
are preserved exactly.

Escaped forms were handled too: the same addresses appear as regex literals with each dot
backslash-escaped, and as Windows path literals. Those forms were substituted as well.

### Pseudonym audit

Every one of the 16 unrelated repositories has its own label: ten `study-repo-a` … `study-repo-j`
and six `study-mco-1` … `study-mco-6`. The stems are unique and one-to-one — `sessions.json`
holds 208 sessions, each file carries exactly one label, and no file appears under two labels. The
six `study-mco-*` stems denote this project's own working directories (their pre-sanitization
`--C--MCO…` forms survive in the TK21 report table below); the ten `study-repo-*` stems denote
other repositories.

Two properties of the *recorded* labels fall short of "one consistent spelling per repository",
and were left as recorded rather than normalised:

1. **The decoration around a stem varies with the path being encoded.** `study-repo-c` appears as
   `--C--study-repo-c--` (6) and `--study-repo-c--` (10); `study-repo-a` as `--study-repo-a--`
   (1) and `-study-repo-a` (20); `study-repo-j` as `--study-repo-j--` (1) and `-study-repo-j`
   (28). The prefixes are OMP's session-directory encoding of the drive letter (`--C--`, `--E--`)
   and the trailing `--` is part of that encoding, so the stem is the identity and the two forms
   are the same repository in a path context and in a data context.
2. **One report table still uses raw directory labels.** The repository table in
   `docs/research/mco-closure/tk21/TK21-REPORT.md` keeps five pre-sanitization names. Three map
   exactly onto a pseudonym by train/test sessions and removed tokens per call:
   `--C--MCO-tk12-windows--` = `study-mco-1` (45/30, 0), `--C--MCO--` = `study-mco-3` (30/20,
   179) and `--E--MCO-tk12-windows--` = `study-mco-2` (9/7, 935). The remaining two, `-tmp`
   (12/9) and `--C--WINDOWS-system32--` (3/2), **cannot** be matched one-to-one from the published
   aggregates: `repoHoldoutAll` has no 12/9 row, and its 3/2 rows (`study-repo-c` 527,
   `study-repo-d` 3612) do not both agree with the table. No identity is claimed for them. They
   are scratch and system paths rather than third-party repository names, but they are not
   pseudonyms. The table was not rewritten — it is a published report — so this note is the
   record.

`StudyRepoA`/`StudyRepoE`, which an earlier version of this table listed, do not occur anywhere in
the snapshot; that row was wrong and has been corrected above.

## What was removed

| Removed | Reason |
| --- | --- |
| All Git history, branches, tags, remotes, stashes | Requirement: no history in the publication snapshot. |
| `artifacts/` (31 MB) | Run output: rewritten by every run, contains raw wire bytes. |
| `.runtime/` (570 MB) | Pinned binaries and per-run harness state. |
| Checkout-local MCO configuration | Machine-specific operator switches. |
| A one-off probe directory incl. a private agent-session capture | Private session content. |
| `node_modules/` | Regenerable dependency cache (`npm ci`). |
| Three third-party host manual files | Not this project's own documentation; never tracked. |

No file that a report cites as evidence was removed.

## Reproducibility consequences

Three artifact classes are **no longer byte-identical** to the private tree. Their historical
digests must not be presented as valid.

1. **The recorded TK-14 original-content store** (`fixtures/tk14/e3-store/`). Substituting the
   session id forced the store's own derivation to move: the storage key is
   `sha256('mco:originals:session:v1\0' + sessionId + '\0' + contentId)`. Payload bytes are
   unchanged; each envelope was re-keyed and renamed, and the journal rewritten to match.
   `fixtures/tk14/e3-restore-reference.json` was re-derived from the rebuilt store, so the
   canonical and bare references it quotes are the **current** ones, not the historical ones.
   The four envelope filenames differ from the private tree. The restore tests pass against the
   rebuilt store (17/17).

2. **Two TK-07 log fixtures** (`fixtures/tk07/log-build/11-git-log.txt` and
   `fixtures/tk07/protected/05-commit-ids.txt`). The sample `git log` carried the operator's name
   as the author. Substituting it changed both files, so their `inputSha256` entries in
   `fixtures/tk07/manifest.json` were re-pinned. The manifest is internally consistent with the
   published bytes; the historical digests are gone. No document quoted those two hashes.

3. **The frozen R30 plan digest.** `R30_MODEL.route` and `.endpoint` in
   `scripts/tk14-r30-protocol.mjs` carry a substituted tailnet address, and both are fields of
   `canonicalPlan()`; the route is the only sanitized value inside the hashed plan. The digest in
   this tree is therefore `09e7120b…` where the frozen reference is `398e5bce…`.
   `scripts/tk14-r31-protocol.mjs` refuses to load (`MCO_R31_REFERENCE_DRIFT`), which fails
   `test/tk14-r31-canary.test.mjs`, `test/tk14-r31-a5.test.mjs`,
   `test/tk14-r35-beta-freeze.test.mjs` and `test/tk14-r37-live.test.mjs`. No script pins the
   SHA-256 of the R30 preparation report itself; that file changed only in its operator paths.
   This is an expected consequence of sanitization; the underlying research tables are unaffected.

The `fixtures/tk14/manifest.json` `fixtureHash` (`e3452eef…feaa`) and every per-file digest in
both fixture manifests were recomputed and **do** match the published bytes. Only the two
`git-log` fixture digests changed value.

## Excluded evidence that some tests still expect

The R26–R29 study evidence lived outside version control, in operator results, ledger, state and
workspace trees on the authoring machine. It is runtime evidence, not source, so it is **not** in
this snapshot. Tests that read it directly fail with `ENOENT`:
`test/tk14-r29-offline-compare.test.mjs`, three cases in `test/tk14-r27-readiness.test.mjs`, one
case in `packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs`, plus the R26 pilot
and R27-QF1 readiness proofs. The scripts that regenerate or verify that evidence are present and
unmodified apart from path substitution.

## Test status

The private `main` export reports **47** failing tests on this Windows host, almost all from
absent runtime evidence and absent Git metadata. The snapshot reports **54**. The difference is
exactly the eight cases named above: seven R29/S2-1 evidence reads and the R31 frozen-plan
digest. One R31 case fails only in the private tree, which is why the net delta is 7 on the
failure count but 8 on the set of failing test names.

This is a research archive, not a shipping product; a red suite is not a release signal here.
Every failure was checked against the same test on the unsanitized export, and no failure was
introduced that is not explained above.

## Verification performed

- Every published text file scanned for each identifier class above: **0 hits** outside this
  record.
- All published files scanned for credential shapes (cloud keys, GitHub tokens, AWS keys, PEM
  headers, provider keys, tailnet keys): only the test corpus's own intentional synthetic fakes
  remain.
- 36 relative Markdown links resolved: **0 broken**. All 15 README-cited artifacts exist.
- All JSON files parse. Both fixture manifests verify against their published bytes.
- Numerical aggregates compared with the source tree: the TK-23, TK-24, TK-07 and TK-14 JSON are
  byte-identical; the four TK-21 aggregate files differ **only** in the `repo` label strings.
  Group sizes, per-session token totals and the corpus cost totals are unchanged.

## Not claimed

- No historical digest validity is claimed for any file listed in *Reproducibility
  consequences*.
- The unmerged candidate branch, the draft security pull requests and the open security findings
  are described in the reports, but their branches are **not** part of this snapshot: it is the
  `main` tree only.
- Sanitization was pattern-based. A private identifier with a shape this record does not list
  would not have been caught.
