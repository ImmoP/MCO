# TK-14 / R27-QF1 — Readiness-Nachweis für den korrigierten Tabellen-Qualitätsprüfer

**Datum:** 19.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Vorgänger:** `docs/development/tk14-r27-readiness-report.md` ·
`docs/development/tk14-r26-quality-audit-report.md`

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. In diesem
Auftrag wurde **kein** Provideraufruf gemacht, kein Neustart, kein Push, kein
Merge, keine GitHub Actions, kein Release. Die **historischen Rohdaten**,
das **ursprüngliche Qualitätsurteil** und die **Stop-Entscheidung** des
R27-Smoke-Laufs sind **unverändert**; der Lauf `/work/mco-R27-results/smoke.json`
wurde **nur gelesen**.

---

## 1. Das Ergebnis in einem Satz

**Der Tabellen-Qualitätsprüfer des R27 stufte eine fachlich korrekte
Agentenantwort als ungelöst ein; die Ursache lag im Parser, nicht in der
Antwort — nach der Korrektur ist dieselbe, unveränderte Antwort
`solved`, ohne dass ein einziges fachliches Qualitätskriterium gelockert
wurde.**

---

## 2. Die Fehleranalyse

### 2.1 Der Befund

Der Live-Smoke des R27 stoppte fail-closed an der Stop-Regel **S5**
(`MCO_R27_PILOT_QUALITY_FAILED`). Der Arm **A** der Aufgabe
`r27-s2-padded-table` meldete:

| Feld | Wert |
|---|---|
| Qualität | `unsolved` |
| Begründung | `the answer is missing 3 of 3 outliers` |
| Stop-Regel | `S5 — quality-failed` |

Die **originale, unveränderte** Agentenantwort des Arms A (SHA-256
`4620f4e0ee39cb4b66528671208cbd6badf26b095c9b45746b1d5337808c2e5b`)
enthält jedoch genau die drei geforderten Ausreißer mit ihren Raten:

```
Rows with ERROR_RATE above 2 percent:

```
svc-000 — 4.0000
svc-017 — 3.4991
svc-051 — 2.1129
```
```

### 2.2 Die beiden Ursachen

| # | Ursache | Beleg |
|---|---|---|
| **QF1-a** | `namesRow()` verlangte ein **explizites `%`** nach der Fehlerrate. Der eingefrorene Aufgabentext verlangt dieses Zeichen **nicht** | `scripts/tk14-r27-task-suite.mjs:205`: „Answer as a list, one line per row, in the form \`name — rate\`.“ — und `:201`: „The column \`ERROR_RATE\` states the error rate of the service **in percent**“ |
| **QF1-b** | `answer.indexOf(name)` prüfte **nur die erste** Erwähnung einer Service-ID. In der Originalantwort steht dort die Bereichsangabe `svc-000 through svc-119`; die korrekte Ergebniszeile folgt **später** | Originalantwort, Zeile „I've now seen every row (120 data rows, svc-000 through svc-119)“ vor dem Ergebnisblock |

**Der Schwellenwert ist nicht die Ursache.** Der eingefrorene Aufgabentext
verlangt `ERROR_RATE > 2 percent`; die Tabelle trägt eine **vorberechnete**
Spalte in Prozent. Der Prüfer hat den Wert nie selbst berechnet — er hat
ihn nur **zugeordnet**, und diese Zuordnung war defekt.

### 2.3 Warum die Antwort ohne `%` zulässig ist

Die Zuordnung der Rate zum Service ist eine **fachliche** Anforderung, das
**Formatzeichen** `%` ist es nicht:

| Beleg | Quelle |
|---|---|
| Ausgabeform verlangt `name — rate` | `scripts/tk14-r27-task-suite.mjs:205` |
| `ERROR_RATE` ist bereits in Prozent vorberechnet | `scripts/tk14-r27-task-suite.mjs:194-196`, `:201` |
| Die Spalte selbst führt die Rate **ohne** `%` | `scripts/tk14-r27-task-suite.mjs:446` — `rate.toFixed(4)` |
| Die Schwelle wird in **Prozent** genannt, nicht in Prozentzeichen | `scripts/tk14-r27-task-suite.mjs:202` |

Ein Antwortformat, das ein redundantes `%` verlangt, ist eine **Format-
auflage**, die die Aufgabenstellung nicht enthält. Sie war die Ursache
des False Negative — nicht zu lockern war der fachliche Schlüssel.

### 2.4 Unabhängige Prüfung des Schlüssels

`R27_TABLE_OUTLIERS` wurde **nicht** aus dem Prüfer abgeleitet, sondern
unabhängig aus der Tabelle `metrics.txt` der eingefrorenen Aufgabe
neu berechnet (`ERROR_RATE > 2`):

| Service | Requests | Errors | Rate (Tabelle) | Rate (Schlüssel) |
|---|---:|---:|---:|---:|
| `svc-000` | 1000 | 40 | 4.0000 | 4.0 |
| `svc-017` | 1629 | 57 | 3.4991 | 3.4990791896869244 |
| `svc-051` | 2887 | 61 | 2.1129 | 2.112919986144787 |

Es sind **exakt diese drei** Services — keine mehr, keine weniger. Der
Schlüssel ist unverändert; nur die **Zuordnung** wurde repariert.

---

## 3. Die Korrektur

Geändert wurde **ausschließlich** `scripts/tk14-r27-task-checkers.mjs`.

| Aspekt | vorher | nachher |
|---|---|---|
| `%` | **Pflicht** (`/(\d+(?:[.,]\d+)?)\s*%/g`) | **optional** (`%`, `percent` oder nichts) |
| Vorkommen | nur `indexOf(name)` — die **erste** Erwähnung | **alle** Erwähnungen werden geprüft |
| Zuordnung | Zahlen im **Fenster von 96 Zeichen** nach dem Namen | **explizite Zuordnung**: exakte Service-ID + Trenner (`—`, `–`, `-`) + unmittelbar folgende Zahl |
| Fremde IDs | `svc-000` traf auch `svc-0000` | `svc-0000` ist **nicht** `svc-000` (`(?![A-Za-z0-9_-])`) |
| Toleranz | `0.01` Prozentpunkte | **unverändert** `0.01` |
| Schlüssel | `R27_TABLE_OUTLIERS` | **unverändert** |
| Vollständigkeit | alle drei Ausreißer nötig | **unverändert** |
| Schwellenwert | `> 2 percent` | **unverändert** |

Die engere Zuordnung ist der eigentliche Grund, warum das offene `%` keine
Lockerung der Qualität ist: eine Zahl zählt **nur**, wenn sie unmittelbar
an eine **exakt genannte** Service-ID gebunden ist. Zufällig benachbarte
Zahlen werden dadurch **nicht** akzeptiert.

**Eingefrorene Version:** `R27_CHECKER_VERSION = 'r27-task-checkers-v2-qf1'`,
Quelltext-SHA-256 `94ee3da419da8a8f5784f9e2e5c216e71769f0a8685a6cb2d2dcaf5c3866c489`.

---

## 4. Das alte und das neue Urteil

Offline-Replay der **unveränderten** Originalantwort gegen den
korrigierten Prüfer (`scripts/tk14-r27-qf1-readiness.mjs`):

| | Qualität | Begründung | Stop-Regel |
|---|---|---|---|
| **alt** (aufgezeichnet) | `unsolved` | `the answer is missing 3 of 3 outliers` | `MCO_R27_PILOT_QUALITY_FAILED` |
| **neu** (offline) | `solved` | `the answer names every outlier with its rate` | — |

Der **aufgezeichnete** Lauf bleibt `unsolved`; er wird **nicht** neu
geschrieben. Das neue Urteil ist ein **eigenes** Artefakt:
`artifacts/tk14-r27/qf1-readiness.json`.

---

## 5. Die Regressionstests

`test/tk14-r27-readiness.test.mjs`, Abschnitt `QF1`:

| Test | Art | Was er beweist |
|---|---|---|
| `the corrected checker version is frozen` | positiv | die Version ist benannt und eingefroren |
| `the unchanged original R27 answer is solved` | **positiv** | die **unveränderte** Originalantwort (Fixture `fixtures/tk14-r27-qf1-original-answer.txt`, SHA-256 `4620f4e0…`) ist `solved` |
| `every service occurrence is considered` | positiv | eine frühere Prosa-Erwähnung verdeckt die spätere korrekte Zeile **nicht** |
| `an explicitly wrong rate remains unsolved` | **negativ** | eine falsche Rate scheitert weiterhin |
| `rates assigned to wrong service IDs remain unsolved` | **negativ** | die richtige Rate an der falschen ID scheitert |
| `missing assigned values remain unsolved` | **negativ** | ein fehlender Wert scheitert |
| `unrelated adjacent numbers are not rates` | **negativ** | zufällig benachbarte Zahlen (`120 rows mention …`, `expected rate nearby (…)`) zählen nicht |
| `a different exact service ID cannot borrow a rate` | **negativ** | `svc-0000` leiht sich nicht die Rate von `svc-000` |
| `the readiness proof preserves history and records the corrected verdict` | positiv | das alte Urteil **und** die Stop-Entscheidung bleiben im Artefakt erhalten |

---

## 6. Die Nachweisführung

`scripts/tk14-r27-qf1-readiness.mjs` ist ein **offline** Gate: es liest den
Originallauf, prüft ihn und schreibt **ein neues** Artefakt. Es macht
**keinen** Provideraufruf, keinen Neustart, keinen Push, keinen Merge, keine
GitHub Actions, kein Release.

```bash
node scripts/tk14-r27-qf1-readiness.mjs --output artifacts/tk14-r27/qf1-readiness.json
```

Sieben Prüfungen, alle grün:

| # | Prüfung | Ergebnis |
|---|---|---|
| 1 | `frozen-task-allows-rate-without-percent-sign` | ✅ |
| 2 | `original-answer-is-unchanged` | ✅ |
| 3 | `historical-verdict-is-preserved` | ✅ |
| 4 | `corrected-checker-source-is-frozen` | ✅ |
| 5 | `corrected-checker-solves-original-answer` | ✅ |
| 6 | `ground-truth-matches-table` | ✅ |
| 7 | `historical-archive-is-unchanged` | ✅ (19/19) |

---

## 7. Die Gates

| Gate | Umfang | Ergebnis |
|---|---|---|
| R27-Readiness-Suite | `test/tk14-r27-readiness.test.mjs` | **54/54 PASS** |
| R18/R24/R26/R27 | gemeinsamer Gate-Lauf | **107/107 PASS** |
| `npm run guard` | Abhängigkeitsgraph, Toolchain, CI-Matrix | **PASS** (5 Pakete, 291 Dateien) |

---

## 8. Die Freigabegrenze

QF1 liefert den **Readiness-Nachweis für einen möglichen R27-Folgeversuch** —
keinen Versuch selbst. Unverändert gilt:

* `RELEASE_TRUST_BASIS = null`.
* Kein Provideraufruf, kein automatischer Neustart, kein Push, kein Merge,
  keine GitHub Actions, kein Release.
* Ein erneuter Lauf braucht eine **neue menschliche E3-Freigabe**; der
  QF1-Nachweis ersetzt sie **nicht**.
* Die **historische** Stop-Entscheidung `MCO_R27_PILOT_QUALITY_FAILED` bleibt
  bestehen. Sie beschreibt das Urteil des **damaligen** Prüfers gegen die
  **damalige** Antwort — und wird **nicht** rückwirkend umgeschrieben.
