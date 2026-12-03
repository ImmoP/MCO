# TK-07 offline benchmark — measured result

- Fixture set: `tk07-setA-v1` (44 fixtures, SHA-256 per fixture below)
- Head: `c61ba7c1250de7df1cc5b2d926b115d023304598` (clean tree)
- Node v24.18.0 · win32/x64 · 10.0.26200
- Policy: `{"enabled":true,"mode":"apply","minBytes":0,"minimumConfidence":0.5,"allowedReversibility":["L","R"],"compressorIds":null,"protectedPatterns":[]}`
- Tokenizer: **unavailable** — no approved local tokenizer requested; installing one is a separate dependency decision; token fields are `null`, not estimated

## Byte result per group (all fixtures in the denominator)

`measured` = raw observed `result.text` bytes. `credited` = accepted saving: a fixture that
failed Q1/Q2/Q3 keeps its bytes in `n` but contributes `0` credited bytes.

| Group | N | compressed | bypass | Q-fail | input B | measured output B | measured Δ B | credited Δ B | credited Δ % | median Δ B | worst Δ B (compressed) | R placeholder B |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| log-build | 18 | 9 | 9 | 0 | 26867 | 19160 | 7707 | 7707 | 28.69 % | 97.5 | 195 | 1526 |
| json-array | 10 | 6 | 4 | 0 | 11525 | 8837 | 2688 | 2688 | 23.32 % | 34 | 19 | 0 |
| diff | 8 | 2 | 6 | 0 | 6879 | 4952 | 1927 | 1927 | 28.01 % | 0 | 718 | 340 |
| protected | 8 | 0 | 8 | 0 | 1949 | 1949 | 0 | 0 | 0.00 % | 0 | — | 0 |
| **total** | 44 | 17 | 27 | 0 | 47220 | 34898 | 12322 | 12322 | 26.09 % | 0 | 19 | 1866 |

## Token result

`tokenCount: null`, `tokenReduction: unavailable`. No local, versioned tokenizer was requested,
and installing one is a separate dependency decision. No character- or word-based estimate is
reported in its place, and no byte saving is presented as a token or cost saving.

## Per fixture

| Fixture | status | strategy | class | input B | output B | Δ B | credited Δ B | Q1 | Q2 | Q3 | placeholder B |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `log-build/01-jest-failures.txt` | compressed | log | R | 4962 | 4698 | 264 | 264 | pass | pass | pass | 170 |
| `log-build/02-vitest-stacktrace.txt` | original | log | — | 1686 | 1686 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/03-tsc-progress.txt` | original | log | — | 1685 | 1685 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/04-cargo-build.txt` | original | log | — | 771 | 771 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/05-go-test.txt` | original | log | — | 349 | 349 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/06-pytest.txt` | original | log | — | 1629 | 1629 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/07-python-traceback.txt` | original | log | — | 535 | 535 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/08-npm-install.txt` | compressed | log | R | 1178 | 378 | 800 | 800 | pass | pass | pass | 170 |
| `log-build/09-webpack-build.txt` | compressed | log | R | 1263 | 555 | 708 | 708 | pass | pass | pass | 170 |
| `log-build/10-dotnet-build.txt` | compressed | log | R | 890 | 559 | 331 | 331 | pass | pass | pass | 169 |
| `log-build/11-git-log.txt` | original | — | — | 528 | 528 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/12-gradle-build.txt` | compressed | log | R | 793 | 598 | 195 | 195 | pass | pass | pass | 169 |
| `log-build/13-crlf-mixed.txt` | original | log | — | 262 | 262 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/14-jest-long-run.txt` | compressed | log | R | 3922 | 1450 | 2472 | 2472 | pass | pass | pass | 170 |
| `log-build/15-webpack-devserver.txt` | compressed | log | R | 2473 | 546 | 1927 | 1927 | pass | pass | pass | 170 |
| `log-build/16-gradle-long.txt` | compressed | log | R | 988 | 458 | 530 | 530 | pass | pass | pass | 169 |
| `log-build/17-docker-build.txt` | original | log | — | 1994 | 1994 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/18-ci-pipeline.txt` | compressed | log | R | 959 | 479 | 480 | 480 | pass | pass | pass | 169 |
| `json-array/01-api-list.json` | compressed | json-array | L | 1226 | 889 | 337 | 337 | pass | pass | pass | 0 |
| `json-array/02-compact.json` | original | — | — | 102 | 102 | 0 | 0 | pass | pass | pass | 0 |
| `json-array/03-mixed-layout.json` | original | — | — | 58 | 58 | 0 | 0 | pass | pass | pass | 0 |
| `json-array/04-unicode.json` | compressed | json-array | L | 221 | 148 | 73 | 73 | pass | pass | pass | 0 |
| `json-array/05-escapes.json` | compressed | json-array | L | 165 | 116 | 49 | 49 | pass | pass | pass | 0 |
| `json-array/06-duplicate-keys.json` | compressed | json-array | L | 95 | 46 | 49 | 49 | pass | pass | pass | 0 |
| `json-array/07-empty-array.json` | original | — | — | 3 | 3 | 0 | 0 | pass | pass | pass | 0 |
| `json-array/08-nested.json` | original | — | — | 49 | 49 | 0 | 0 | pass | pass | pass | 0 |
| `json-array/09-single-element.json` | compressed | json-array | L | 44 | 25 | 19 | 19 | pass | pass | pass | 0 |
| `json-array/10-log-records.json` | compressed | json-array | L | 9562 | 7401 | 2161 | 2161 | pass | pass | pass | 0 |
| `diff/01-multi-file.diff` | compressed | diff | R | 2285 | 1567 | 718 | 718 | pass | pass | pass | 170 |
| `diff/02-single-hunk.diff` | original | diff | — | 163 | 163 | 0 | 0 | pass | pass | pass | 0 |
| `diff/03-crlf.diff` | original | diff | — | 180 | 180 | 0 | 0 | pass | pass | pass | 0 |
| `diff/04-rename.diff` | original | diff | — | 306 | 306 | 0 | 0 | pass | pass | pass | 0 |
| `diff/05-binary.diff` | original | diff | — | 360 | 360 | 0 | 0 | pass | pass | pass | 0 |
| `diff/06-new-file.diff` | original | diff | — | 186 | 186 | 0 | 0 | pass | pass | pass | 0 |
| `diff/07-no-context.diff` | original | diff | — | 129 | 129 | 0 | 0 | pass | pass | pass | 0 |
| `diff/08-large.diff` | compressed | diff | R | 3270 | 2061 | 1209 | 1209 | pass | pass | pass | 170 |
| `protected/01-prose.txt` | original | — | — | 448 | 448 | 0 | 0 | pass | pass | pass | 0 |
| `protected/02-too-small.txt` | original | — | — | 3 | 3 | 0 | 0 | pass | pass | pass | 0 |
| `protected/03-secret-in-log.txt` | original | — | — | 126 | 126 | 0 | 0 | pass | pass | pass | 0 |
| `protected/04-stacktrace-only.txt` | original | log | — | 535 | 535 | 0 | 0 | pass | pass | pass | 0 |
| `protected/05-commit-ids.txt` | original | — | — | 528 | 528 | 0 | 0 | pass | pass | pass | 0 |
| `protected/06-instructions.txt` | original | — | — | 77 | 77 | 0 | 0 | pass | pass | pass | 0 |
| `protected/07-repo-relative-paths.txt` | original | log | — | 138 | 138 | 0 | 0 | pass | pass | pass | 0 |
| `protected/08-call-ids.txt` | original | log | — | 94 | 94 | 0 | 0 | pass | pass | pass | 0 |

## Per fixture quality notes

Every fixture passed Q1, Q2 and Q3.

## Rejected candidates (evidence only, no payload)

A failed gate is never published as text: Q1 failing can mean a secret survived redaction,
so the candidate body stays out of every standard report. The table below is what remains.

None.

The raw body can be written locally with `--debug-payloads <dir>`, but only into a directory
already covered by a `.gitignore` rule; the run fails closed otherwise. Nothing is uploaded.

## Determinism

5 run(s): identical status, byte counts and placeholder-normalised output hash for every fixture (the real authority is random per store and its byte cost is reported as placeholderOverheadBytes)
