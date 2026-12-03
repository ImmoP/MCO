# TK-14 offline benchmark — estimated

- Task suite: `1.0.0`
- Fixture hash: `e3452eef2a094acba2b0c92bed2d6c54f3d8c91aaebe410715df1c3c3562feaa`
- Evidence type: `estimated`
- H-15: `unverified_no_actual_source`
- Cost statement: **none** — No cost, saving or performance statement is made. The figures below are token consumption.

## Arms

| Arm | Label | What happens |
| --- | --- | --- |
| A | `baseline` | bypass: nothing persisted, no compressor, store empty |
| B | `compressed` | original persisted before compression, exactly one stored original |
| — | `baseline-no-mco` | C8 assert only; no arm statistic, no aggregation |

## Per task — absolute figures and the three quality gates

Metric: `bytes`. The columns are **absolute byte counts** of the tool-result text each arm produced; the delta is their difference.

| Task | Group | Compressor | A bytes | B bytes | Delta bytes | Weight | Q1 | Q2 | Q3 | Pass rate |
| --- | --- | --- | ---: | ---: | ---: | ---: | :---: | :---: | :---: | ---: |
| `dense/01-repeated-prose.txt` | dense-lines | `text-lines` | 1954 | 343 | 1611 | 12.60 % | ✓ | ✓ | ✓ | 100 % |
| `protected/00-secret.txt` | protected | — | 2195 | 2195 | 0 | 14.15 % | ✓ | ✓ | ✓ | 100 % |
| `protected/diff-hunks.txt` | protected | `diff` | 98 | 98 | 0 | 0.63 % | ✓ | ✓ | ✓ | 100 % |
| `protected/paths-file-line.txt` | protected | `search` | 65 | 65 | 0 | 0.42 % | ✓ | ✓ | ✓ | 100 % |
| `protected/stacktrace.txt` | protected | — | 152 | 152 | 0 | 0.98 % | ✓ | ✓ | ✓ | 100 % |
| `protected/system-developer.txt` | protected | — | 60 | 60 | 0 | 0.39 % | ✓ | ✓ | ✓ | 100 % |
| `protected/test-failure.txt` | protected | — | 108 | 108 | 0 | 0.70 % | ✓ | ✓ | ✓ | 100 % |
| `protected/tool-call-ids.txt` | protected | — | 86 | 86 | 0 | 0.55 % | ✓ | ✓ | ✓ | 100 % |
| `search/01-repeated-payload.txt` | search | `search` | 4120 | 2409 | 1711 | 26.57 % | ✓ | ✓ | ✓ | 100 % |
| `search/02-distinct-payload.txt` | search | `search` | 1701 | 1701 | 0 | 10.97 % | ✓ | ✓ | ✓ | 100 % |
| `tabular/01-padded-csv.txt` | tabular-config | `tabular-config` | 2868 | 1606 | 1262 | 18.49 % | ✓ | ✓ | ✓ | 100 % |
| `tabular/02-plain-csv.txt` | tabular-config | `tabular-config` | 1121 | 1121 | 0 | 7.23 % | ✓ | ✓ | ✓ | 100 % |
| `tabular/03-padded-ini.txt` | tabular-config | `tabular-config` | 979 | 590 | 389 | 6.31 % | ✓ | ✓ | ✓ | 100 % |

## Per compressor — absolute figures and the three quality gates

| Compressor | Group | Class | Tasks | A bytes | B bytes | Delta bytes | Reduction | Q1 | Q2 | Q3 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: | :---: |
| `search` | search | R | 1 | 4120 | 2409 | 1711 | 41.5 % | ✓ | ✓ | ✓ |
| `tabular-config` | tabular-config | R | 2 | 3847 | 2196 | 1651 | 42.9 % | ✓ | ✓ | ✓ |
| `text-lines` | dense-lines | R | 1 | 1954 | 343 | 1611 | 82.4 % | ✓ | ✓ | ✓ |
| `diff` | protected | — | 0 | n/a | n/a | n/a | n/a | ✓ | ✓ | ✓ |

## Weighting

- Scheme: byte-weighted over the arm-A input bytes of every task
- Rule: the weighted reduction ratio is a ratio of sums, so a task contributes in proportion to its absolute input size
- Total input bytes across all tasks: `15507`

## Aggregation

- Metric: `bytes` — no validated tokenizer was loaded, so bytes are the only measured metric
- Delta total (sum of the medians): `4973`
- Weighted reduction ratio: `0.3206938801831431`
- Quality pass rate: `1`
- Tasks with a negative median difference (B consumed more than A): `0`
- Sign rule: no task has a negative median difference and the quality half passes to 100 %
- Reportable: `true`

## Admissibility (Issue #23)

| Compressor | Group | Reduction | Decision | Reason |
| --- | --- | ---: | --- | --- |
| `search` | search | 41.5 % | **admitted** | every hard gate of this compressor passed and the reduction is demonstrable |
| `tabular-config` | tabular-config | 42.9 % | **admitted** | every hard gate of this compressor passed and the reduction is demonstrable |
| `text-lines` | dense-lines | 82.4 % | **admitted** | every hard gate of this compressor passed and the reduction is demonstrable |
| `diff` | protected | n/a | **not_admitted** | no run was compressed by this compressor: the reduction is not demonstrable |

## Error classes (§10.7)

- Invalid runs (class 1): `0`
- Product-quality failures (class 2): `0`
- Security-critical (class 3): `0`
- Arm aborted (> 20 % invalid): `false`

Every figure above is a **byte count** measured in the offline harness.
It is not a cost statement and not a performance statement.
It is also **not** a token-saving statement: a byte figure is not a token figure.
