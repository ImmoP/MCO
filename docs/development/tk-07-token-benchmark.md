# TK-07 offline benchmark — measured result

- Fixture set: `tk07-setA-v1` (44 fixtures, SHA-256 per fixture below)
- Head: `c61ba7c1250de7df1cc5b2d926b115d023304598` (clean tree)
- Node v24.18.0 · win32/x64 · 10.0.26200
- Policy: `{"enabled":true,"mode":"apply","minBytes":0,"minimumConfidence":0.5,"allowedReversibility":["L","R"],"compressorIds":null,"protectedPatterns":[]}`
- Tokenizer: `js-tiktoken/o200k_base@1.0.21` (encoding `o200k_base`)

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

Counted on the **exact** returned strings, complete `[mco-ref:…]` text included. Bypasses and
quality failures stay in the denominator; a quality failure credits zero token saving.

| Group | N | input tokens | output tokens | measured Δ tokens | measured Δ % | credited Δ tokens | median row Δ | worst row Δ | worst compressed row Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| log-build | 18 | 8675 | 6222 | 2453 | 28.28 % | 2453 | 1 | 0 | 2 |
| json-array | 10 | 4437 | 3032 | 1405 | 31.67 % | 1405 | 17 | 0 | 9 |
| diff | 8 | 2161 | 1712 | 449 | 20.78 % | 449 | 0 | 0 | 73 |
| protected | 8 | 577 | 577 | 0 | 0.00 % | 0 | 0 | 0 | — |
| **total** | 44 | 15850 | 11543 | 4307 | 27.17 % | 4307 | 0 | 0 | 2 |

### Worst and zero-effect cases (tokens)

- Worst row overall: `log-build/02-vitest-stacktrace.txt` at 0 tokens.
- Worst row among successful compressions: `log-build/01-jest-failures.txt` at 2 tokens.
- Every compressed fixture reduced its token count.
- Bypasses (delta 0 by definition, kept in the denominator): `log-build/02-vitest-stacktrace.txt`, `log-build/03-tsc-progress.txt`, `log-build/04-cargo-build.txt`, `log-build/05-go-test.txt`, `log-build/06-pytest.txt`, `log-build/07-python-traceback.txt`, `log-build/11-git-log.txt`, `log-build/13-crlf-mixed.txt`, `log-build/17-docker-build.txt`, `json-array/02-compact.json`, `json-array/03-mixed-layout.json`, `json-array/07-empty-array.json`, `json-array/08-nested.json`, `diff/02-single-hunk.diff`, `diff/03-crlf.diff`, `diff/04-rename.diff`, `diff/05-binary.diff`, `diff/06-new-file.diff`, `diff/07-no-context.diff`, `protected/01-prose.txt`, `protected/02-too-small.txt`, `protected/03-secret-in-log.txt`, `protected/04-stacktrace-only.txt`, `protected/05-commit-ids.txt`, `protected/06-instructions.txt`, `protected/07-repo-relative-paths.txt`, `protected/08-call-ids.txt`

### Token spread over repeats

5 run(s). Token counts are reported per repeat, not as a single deterministic number: `storeRef.authority` is random per stored reference, and two 64-hex authorities of equal byte length can encode to a different number of BPE tokens. The spread below therefore measures the store authority, not compressor behaviour; `--repeat 1` would hide it.

| Repeat | input tokens | output tokens | Δ tokens |
| --- | --- | --- | --- |
| 1 | 15850 | 11543 | 4307 |
| 2 | 15850 | 11537 | 4313 |
| 3 | 15850 | 11566 | 4284 |
| 4 | 15850 | 11554 | 4296 |
| 5 | 15850 | 11533 | 4317 |
| **median** | 15850 | 11543 | 4307 |
| **min** | 15850 | 11533 | 4284 |
| **max** | 15850 | 11566 | 4317 |

| Group | input tokens (median/min/max) | output tokens (median/min/max) | Δ tokens (median/min/max) |
| --- | --- | --- | --- |
| log-build | 8675 / 8675 / 8675 | 6222 / 6211 / 6235 | 2453 / 2440 / 2464 |
| json-array | 4437 / 4437 / 4437 | 3032 / 3032 / 3032 | 1405 / 1405 / 1405 |
| diff | 2161 / 2161 / 2161 | 1712 / 1710 / 1724 | 449 / 437 / 451 |
| protected | 577 / 577 / 577 | 577 / 577 / 577 | 0 / 0 / 0 |
| **total** | 15850 / 15850 / 15850 | 11543 / 11533 / 11566 | 4307 / 4284 / 4317 |

## Per fixture

| Fixture | status | strategy | class | input B | output B | Δ B | credited Δ B | input tok | output tok | Δ tok | ref tok | Q1 | Q2 | Q3 | placeholder B |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `log-build/01-jest-failures.txt` | compressed | log | R | 4962 | 4698 | 264 | 264 | 1312 | 1310 | 2 | 84 | pass | pass | pass | 170 |
| `log-build/02-vitest-stacktrace.txt` | original | log | — | 1686 | 1686 | 0 | 0 | 549 | 549 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/03-tsc-progress.txt` | original | log | — | 1685 | 1685 | 0 | 0 | 569 | 569 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/04-cargo-build.txt` | original | log | — | 771 | 771 | 0 | 0 | 225 | 225 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/05-go-test.txt` | original | log | — | 349 | 349 | 0 | 0 | 111 | 111 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/06-pytest.txt` | original | log | — | 1629 | 1629 | 0 | 0 | 387 | 387 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/07-python-traceback.txt` | original | log | — | 535 | 535 | 0 | 0 | 145 | 145 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/08-npm-install.txt` | compressed | log | R | 1178 | 378 | 800 | 800 | 347 | 166 | 181 | 91 | pass | pass | pass | 170 |
| `log-build/09-webpack-build.txt` | compressed | log | R | 1263 | 555 | 708 | 708 | 538 | 230 | 308 | 93 | pass | pass | pass | 170 |
| `log-build/10-dotnet-build.txt` | compressed | log | R | 890 | 559 | 331 | 331 | 310 | 192 | 118 | 81 | pass | pass | pass | 169 |
| `log-build/11-git-log.txt` | original | — | — | 528 | 528 | 0 | 0 | 198 | 198 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/12-gradle-build.txt` | compressed | log | R | 793 | 598 | 195 | 195 | 237 | 202 | 35 | 85 | pass | pass | pass | 169 |
| `log-build/13-crlf-mixed.txt` | original | log | — | 262 | 262 | 0 | 0 | 78 | 78 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/14-jest-long-run.txt` | compressed | log | R | 3922 | 1450 | 2472 | 2472 | 1087 | 533 | 554 | 86 | pass | pass | pass | 170 |
| `log-build/15-webpack-devserver.txt` | compressed | log | R | 2473 | 546 | 1927 | 1927 | 1097 | 210 | 887 | 82 | pass | pass | pass | 170 |
| `log-build/16-gradle-long.txt` | compressed | log | R | 988 | 458 | 530 | 530 | 301 | 176 | 125 | 95 | pass | pass | pass | 169 |
| `log-build/17-docker-build.txt` | original | log | — | 1994 | 1994 | 0 | 0 | 742 | 742 | 0 | 0 | pass | pass | pass | 0 |
| `log-build/18-ci-pipeline.txt` | compressed | log | R | 959 | 479 | 480 | 480 | 442 | 199 | 243 | 84 | pass | pass | pass | 169 |
| `json-array/01-api-list.json` | compressed | json-array | L | 1226 | 889 | 337 | 337 | 510 | 343 | 167 | 0 | pass | pass | pass | 0 |
| `json-array/02-compact.json` | original | — | — | 102 | 102 | 0 | 0 | 46 | 46 | 0 | 0 | pass | pass | pass | 0 |
| `json-array/03-mixed-layout.json` | original | — | — | 58 | 58 | 0 | 0 | 29 | 29 | 0 | 0 | pass | pass | pass | 0 |
| `json-array/04-unicode.json` | compressed | json-array | L | 221 | 148 | 73 | 73 | 85 | 47 | 38 | 0 | pass | pass | pass | 0 |
| `json-array/05-escapes.json` | compressed | json-array | L | 165 | 116 | 49 | 49 | 64 | 39 | 25 | 0 | pass | pass | pass | 0 |
| `json-array/06-duplicate-keys.json` | compressed | json-array | L | 95 | 46 | 49 | 49 | 52 | 26 | 26 | 0 | pass | pass | pass | 0 |
| `json-array/07-empty-array.json` | original | — | — | 3 | 3 | 0 | 0 | 1 | 1 | 0 | 0 | pass | pass | pass | 0 |
| `json-array/08-nested.json` | original | — | — | 49 | 49 | 0 | 0 | 22 | 22 | 0 | 0 | pass | pass | pass | 0 |
| `json-array/09-single-element.json` | compressed | json-array | L | 44 | 25 | 19 | 19 | 20 | 11 | 9 | 0 | pass | pass | pass | 0 |
| `json-array/10-log-records.json` | compressed | json-array | L | 9562 | 7401 | 2161 | 2161 | 3608 | 2468 | 1140 | 0 | pass | pass | pass | 0 |
| `diff/01-multi-file.diff` | compressed | diff | R | 2285 | 1567 | 718 | 718 | 563 | 490 | 73 | 80 | pass | pass | pass | 170 |
| `diff/02-single-hunk.diff` | original | diff | — | 163 | 163 | 0 | 0 | 61 | 61 | 0 | 0 | pass | pass | pass | 0 |
| `diff/03-crlf.diff` | original | diff | — | 180 | 180 | 0 | 0 | 68 | 68 | 0 | 0 | pass | pass | pass | 0 |
| `diff/04-rename.diff` | original | diff | — | 306 | 306 | 0 | 0 | 96 | 96 | 0 | 0 | pass | pass | pass | 0 |
| `diff/05-binary.diff` | original | diff | — | 360 | 360 | 0 | 0 | 130 | 130 | 0 | 0 | pass | pass | pass | 0 |
| `diff/06-new-file.diff` | original | diff | — | 186 | 186 | 0 | 0 | 64 | 64 | 0 | 0 | pass | pass | pass | 0 |
| `diff/07-no-context.diff` | original | diff | — | 129 | 129 | 0 | 0 | 54 | 54 | 0 | 0 | pass | pass | pass | 0 |
| `diff/08-large.diff` | compressed | diff | R | 3270 | 2061 | 1209 | 1209 | 1125 | 749 | 376 | 91 | pass | pass | pass | 170 |
| `protected/01-prose.txt` | original | — | — | 448 | 448 | 0 | 0 | 94 | 94 | 0 | 0 | pass | pass | pass | 0 |
| `protected/02-too-small.txt` | original | — | — | 3 | 3 | 0 | 0 | 2 | 2 | 0 | 0 | pass | pass | pass | 0 |
| `protected/03-secret-in-log.txt` | original | — | — | 126 | 126 | 0 | 0 | 38 | 38 | 0 | 0 | pass | pass | pass | 0 |
| `protected/04-stacktrace-only.txt` | original | log | — | 535 | 535 | 0 | 0 | 145 | 145 | 0 | 0 | pass | pass | pass | 0 |
| `protected/05-commit-ids.txt` | original | — | — | 528 | 528 | 0 | 0 | 198 | 198 | 0 | 0 | pass | pass | pass | 0 |
| `protected/06-instructions.txt` | original | — | — | 77 | 77 | 0 | 0 | 19 | 19 | 0 | 0 | pass | pass | pass | 0 |
| `protected/07-repo-relative-paths.txt` | original | log | — | 138 | 138 | 0 | 0 | 49 | 49 | 0 | 0 | pass | pass | pass | 0 |
| `protected/08-call-ids.txt` | original | log | — | 94 | 94 | 0 | 0 | 32 | 32 | 0 | 0 | pass | pass | pass | 0 |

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
