# TK-14 / S2-1 — die Abrechnung paralleler Providerrequests in der Disposal-Phase

**Datum:** 19.11.2026
**Grundlage:** §7.5 aus `docs/development/tk14-r29-mco-v1-report.md` (verbindliche
Aufgabenabgrenzung), R28 §6.1 Bedingung **V1**, R25 §3.2 (die drei Klassen),
R27-QF1-Offline-Audit §B.
**Arbeitskopie:** `/work/mco-tk12-windows`, Branch `feat/tk13-pi-adapter`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**.

**Grenzen dieses Auftrags.** Kein Providerrequest. Kein Live-Test. Kein
Benchmarklauf. Kein Push, Merge oder Release. Keine Änderung an MCO-V1, an den
R27/R29-Historienartefakten, an den Providerbudget-Grenzen, an den
Sicherheits-Gates oder an den Stop-Regeln S1–S6 / QG1–QG5.

**Belegregel.** `[QUELLE]` = im Quelltext nachgelesen · `[MESS]` = in diesem
Auftrag gemessen · `[RECHNER]` = aus belegten Zahlen berechnet ·
`[INFERENZ]` = Schlussfolgerung, als solche markiert.

---

## 0. Das Ergebnis in einem Satz

**Die Ursache ist ein doppelt geschriebener Fakt: der Lebenszyklus eines
Requests wurde beim Disposal als `abandoned` festgeschrieben, obwohl die
Antwort — samt Usage — kurz danach eintraf; die Messung ging verloren, während
der In-Memory-Report sie behielt.** Die Korrektur schreibt den Lebenszyklus
weiterhin **genau einmal** und erlaubt danach **nur noch** das Nachtragen einer
**gemessenen** Usage; `close()` gibt offenen Requests dafür ein begrenztes
Fenster. Damit ist **V1 aus R28 §6.1 erfüllt** — und der historische Permit 14
bleibt trotzdem `abandoned`, weil seine Antwort **nie** kam.

---

## 1. Die Ursache — Anhand des Codes und der Traces verifiziert

### 1.1 Der historische Trace

`[QUELLE]` `/work/mco-R29-snapshot/r27-qf1/ledger/permits/0014.json`:

```json
{ "index": 14, "arm": "B1", "outcome": "abandoned", "status": null,
  "usage": null, "dispatched": true, "at": "2026-11-19T13:17:43.629Z",
  "settledAt": "2026-11-19T13:17:55.858Z" }
```

`[QUELLE]` `0015.json`: `outcome: "ok"`, `status: 200`,
`usage.reportedTotalTokens: 7376`, `settledAt: 13:17:55.839Z`.

Die beiden Permits wurden **7 ms** auseinander dispatcht und endeten **19 ms**
auseinander. Der R27-QF1-Audit (§B.1) hat die Reihenfolge bereits rekonstruiert:
Permit 15 antwortet, 5 ms später disposet der Host die Sitzung, **dann** wird
Permit 14 abgerechnet.

**Der entscheidende Punkt am historischen Datensatz:** Permit 14 trägt
`status: null`. Der Provider hat für diesen Request **nie** geantwortet — es
gibt keine Antwort, deren Usage verlorengegangen wäre. Der Fall ist die
R25-Klasse **`abandoned-before-response`**, nicht
`abandoned-after-response`. `[QUELLE]`
`docs/development/tk14-r25-measurement-repair-report.md:128-133`

### 1.2 Der Defekt im Code

Drei Stellen greifen ineinander:

| Stelle | Befund |
|---|---|
| `settlePermit(settlement, outcome)` | `[QUELLE]` `tk15-benchmark-transport.js:624-663` (vor der Korrektur): `if (settlement.settled === true …) return false;` — **jeder** spätere Aufruf wird verworfen, auch einer, der inzwischen eine **gemessene** Usage kennt |
| `watchAbort` / `settleAbandoned` / `close()` | sie rufen `settlePermit` genau dann, wenn der Host abbricht bzw. die Sitzung schließt — also **vor** der Antwort |
| die Antwort selbst | `[QUELLE]` `:1171-1172`: `recordAttempt(attempt); await settlePermit(settlement, attempt.outcome);` — sie läuft **nach** dem Disposal ins Leere |

Der Permit wird damit mit dem Zustand abgerechnet, der **zum Zeitpunkt des
Disposals** bekannt war. Die Usage, die Millisekunden später eintrifft, wird
zwar noch in `attempt.usageReported` geschrieben — aber der Permit ist
`settled`, und `settlePermit` antwortet `false`.

### 1.3 Der Beweis — der Reproduzierer

`[MESS]` Ein Loopback-Mock, der die Header sofort und den Body verzögert
sendet, und ein Host, der nach 120 ms disposet:

```
--- vor der Korrektur -------------------------------------------------
LEDGER  permit : {"outcome":"abandoned","status":200,"usage":null}
REPORT  attempt: {"outcome":"ok","status":200,"total":7376}
=> divergence: YES (report claims usage the ledger does not hold)
```

**Das ist der Defekt, exakt:** derselbe Request, zwei Wahrheiten. Der
In-Memory-Report kennt 7 376 Tokens; der Permit — die einzige Quelle, die einen
Prozessende überlebt und aus der die Auswertung liest — kennt `null`.

`[RECHNER]` Aus 7 376 bekannten Tokens wird im Permit `usage: null`, also
`withoutUsage: 1` (`measureArmOf`, `[QUELLE]` `scripts/tk14-r27-runner.mjs:267`),
also **S2** (`[QUELLE]` `scripts/tk14-r27-protocol.mjs:177`), also ein
Gesamttokenwert von `null` statt einer Zahl.

### 1.4 Der Ordnungsbeweis — derselbe Fall, zwei Graces

`[MESS]` Derselbe Mock (Body nach 300 ms), dieselbe Disposal bei 100 ms, nur
das Drain unterscheidet sich:

```
GRACE=0     [128ms] close starts
            [132ms] close returns
            [133ms] permit: {"outcome":"abandoned","usage":null}
            [350ms] mock sends body          ← zu spät, die Buchung steht

GRACE=750   [126ms] close starts
            [346ms] mock sends body          ← innerhalb des Drains
            [353ms] close returns
            [354ms] permit: {"outcome":"ok","usage":509}
```

**Das ist der Beweis, dass das Drain die Ursache trifft und nicht bloß ein
Symptom.** Der Test
„the drain is what preserves the answer — a zero grace loses it" pinnt beide
Hälften: ohne Drain `abandoned`/`null`, mit Drain `ok`/`7200`.

---

## 2. Die Korrektur — eng begrenzt

### 2.1 Die Trennung von Lebenszyklus und Messung

```js
// Lebenszyklus: genau einmal, wie bisher.
if (settlement.settled === true) {
  // Nur eine **gemessene** Usage darf danach noch nachgetragen werden.
  if (usage === null || settlement.usageWritten === true) return false;
  await options.ledger.amendMeasurement(permit.index, { usage, status });
  …
}
```

| Eigenschaft | Wie sie entsteht |
|---|---|
| **Genau eine Abrechnung** | der Lebenszyklus (`outcome`, `dispatched`) wird nur im `settled === false`-Zweig geschrieben |
| **Keine erfundene Zahl** | nur `attempt.usageReported`, also was die Route **gemeldet** hat, darf nachgetragen werden |
| **Keine doppelte Buchung** | `usageWritten` verhindert einen zweiten Nachtrag; `amendMeasurement` verweigert einen Permit, der schon eine Usage trägt |
| **Kein stiller Retry** | die Korrektur wiederholt **keinen** Request; sie schreibt nur einen Fakt, der bereits eingetroffen ist |

### 2.2 `amendMeasurement` — die einzige neue Schreiboperation

`[QUELLE]` `scripts/tk14-egress-budget.mjs:702-731`

| Regel | Wirkung |
|---|---|
| schreibt **nur** `usage` und `status` | `outcome`, `dispatched` und der Slot-Zähler bleiben unberührt |
| verweigert `outcome === 'reserved'` | ein nie abgerechneter Permit wird **nicht** in eine Messung verwandelt |
| verweigert einen Permit mit vorhandener Usage | keine zweite Buchung, keine Überschreibung |
| hebt `abandoned` **nur** bei `2xx`-Status auf `ok` | genau die R25-Klasse `abandoned-after-response`; `abandoned-before-response` bleibt `abandoned` |

### 2.3 Das begrenzte Drain in `close()`

`[QUELLE]` `tk15-benchmark-transport.js:798-821`, `:833-866`

```js
async function close({ graceMs = DEFAULT_CLOSE_GRACE_MS } = {}) {
  await drain(graceMs);   // begrenzt, nur auf bereits offene Settlements
  … sweep …               // schreibt den Lebenszyklus der offenen Requests
  await idle();           // wartet, bis die Buchungen gelandet sind
  return outcomes;
}
```

**Ein zweiter Sweep ist nicht nötig — und wäre falsch.** Der Sweep entfernt
jedes abgerechnete Settlement aus `open`; ein Sweep über `open` danach würde
Requests treffen, die **während** des Close gestartet sind, und die gehören
nicht zu dieser Disposal. Eine Antwort, die **nach** `close()` eintrifft, geht
trotzdem nicht verloren: ihr eigener `settlePermit`-Aufruf findet
`settled === true` und trägt die Messung über `amendMeasurement` nach.
`[MESS]` Ein Body, der 600 ms **nach** `close({graceMs: 0})` eintrifft, hebt den
Permit von `abandoned`/`null` auf `ok`/`307` — derselbe Permit, keine zweite
Buchung. Gepinnt durch den Test „an answer which arrives after close() returns
is still recorded".

- `[QUELLE]` `DEFAULT_CLOSE_GRACE_MS = 750` — deutlich unter dem
  Zwei-Sekunden-Teardown-Budget des Hosts.
- Das Drain **snapshottet** die offenen Settlements einmal; ein danach
  eintreffender Request wird **nicht** abgewartet.
- Der Timer ist `unref()`-t, damit er den Prozess nicht am Leben hält.
- Ein Request, der nicht antwortet, wird **ehrlich** abgerechnet — nie mit
  einer geratenen Usage.

### 2.4 Was **nicht** angefasst wurde

| Datei | Status |
|---|---|
| `scripts/tk14-r27-protocol.mjs` (S1–S6, QG1–QG5) | **unverändert** |
| `scripts/tk14-r27-runner.mjs` (`measureArmOf`) | **unverändert** |
| `scripts/tk14-r25-consumption.mjs` (die drei Klassen) | **unverändert** |
| `scripts/tk14-r19-usage-confidence.mjs` | **unverändert** |
| `packages/mco-adapter-omp/src/tk14-mco-v1.js` (MCO-V1) | **unverändert** |
| `/work/mco-R29-snapshot/`, `/work/mco-R27*/` | **nur gelesen** |
| Requestlimits, Providerbudget, Sicherheits-Gates | **unverändert** |

`[MESS]` `git diff --stat` über die Governance-Dateien: nur
`scripts/tk14-egress-budget.mjs` (+65 Zeilen, ausschließlich die neue Methode
und ihr Kommentar).

---

## 3. Der Diff

### 3.1 `packages/mco-adapter-omp/src/tk15-benchmark-transport.js`

| Änderung | Zeilen |
|---|---|
| `DEFAULT_CLOSE_GRACE_MS = 750` exportiert | +15 |
| `settlePermit` trennt Lebenszyklus und Messung | ~+55 / −10 |
| `drain(graceMs)` neu | +42 |
| `close({ graceMs })` drainet vor dem Sweep | ~+14 / −8 |
| `settlement.finished` (Promise) und `usageWritten` | +12 |

### 3.2 `scripts/tk14-egress-budget.mjs`

| Änderung | Zeilen |
|---|---|
| `amendMeasurement(index, { usage, status })` neu | +50 |
| Kommentar zur Klassen-Abgrenzung | +15 |

### 3.3 Keine weiteren Produktionsänderungen

---

## 4. Die Tests

`[MESS]` `packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs`
— **12 Tests**, alle grün, Laufzeit **4,9 s**.

| # | Test | Was er beweist |
|---|---|---|
| 1 | eine Antwort, die **während** des Disposals eintrifft | der Permit trägt `ok` **und** die gemessene Usage (7 200) |
| 1b | derselbe Fall mit `graceMs: 0` **und** mit dem Default | **der Ordnungsbeweis**: ohne Drain `abandoned`/`null`, mit Drain `ok`/`7 200` |
| 1c | eine Antwort **nach** `close()` | derselbe Permit wird auf `ok`/`7 200` gehoben — keine zweite Buchung |
| 2 | eine Antwort, die **nie** kommt | `abandoned`/`transport-error` mit `usage: undefined`; S2 feuert |
| 3 | das Drain ist **begrenzt** | `close()` kehrt unter 2 s zurück; keine erfundene Usage |
| 4 | zwei **parallele** Requests | zwei Permits, zwei Messungen, Summe 14 400 (nicht 28 800) |
| 5 | nur eine **beantwortete** Anfrage wird befördert | `abandoned` + `2xx` → `ok`; `abandoned` ohne Status bleibt `abandoned` |
| 6 | eine zweite Amendment | verweigert; ein `reserved`-Permit wird nicht zur Messung |
| 7 | der **historische** Permit 14 | `abandoned`, `status: null`, `usage: undefined` — unverändert; Permit 15 `ok` mit 7 376 |
| 8 | S2 feuert genau bei `aborted`/`withoutUsage` | die Stop-Regel behält ihre Bedeutung, S1/S3–S6 unberührt |
| 9 | die Grace ist begrenzt | `> 0`, `< 2000` ms |
| 10 | die Outcomes bleiben stabil | `ok`/`abandoned`/`aborted` unverändert |

### 4.1 Die Regressionsfreiheit

| Suite | Ergebnis |
|---|---|
| `packages/mco-adapter-omp/test/*` | **757/757** grün (745 vorher + 12) |
| `packages/mco-core/test/*` | 613/613 grün |
| `test/*` | 486/486 grün |
| `node scripts/verify.mjs` | **137 Dateien, 2 030 Tests, 0 Fehler** |
| `tools/guards/dependency-graph.mjs` | OK |
| `tools/guards/toolchain.mjs` | OK (306 Dateien, keine API über dem Node-22-Boden) |
| `tools/ci/generate-matrix.mjs --check` | OK (CI in sync) |

### 4.2 Die Plattformunabhängigkeit

`[MESS]` weder `tk15-benchmark-transport.js` noch `tk14-egress-budget.mjs`
nennen `process.platform`, `win32`, `darwin`, `linux` oder einen
Pfadtrenner. Das Drain benutzt `setTimeout` (WHATWG/Node-Standard) und
`timer.unref()`, das auf allen drei Plattformen existiert. **Kein neuer
plattformabhängiger Code.**

`[INFERENZ]` Die Linux-/macOS-Nachweise bleiben trotzdem offen: B-01 und B-02
sind unverändert (`docs/development/tk14-r22-release-blockers.md`). Diese
Korrektur ändert diese Lage nicht — sie fügt nichts Plattformabhängiges hinzu
und beweist nichts Plattformabhängiges.

---

## 5. Was die Korrektur **nicht** leistet

1. **Den historischen Permit 14 rettet sie nicht.** Seine Antwort kam nie
   (`status: null`). Der Lauf B1 bleibt eine untere Schranke; das ist die
   Wahrheit über diesen Lauf und wird nicht nachträglich geglättet.
2. **Sie erfindet keine Zahl.** Ein Request ohne gemeldete Usage behält
   `usage: undefined`, und S2 feuert weiterhin. Ein Lauf über einer echten
   Lücke bleibt ein Lauf über einer echten Lücke.
3. **Sie ändert den Host nicht.** Ein Host, der einen Request abbricht,
   bevor der Provider antwortet, erzeugt weiterhin eine Lücke — aber eine
   **ehrlich benannte**.
4. **Sie misst keine Tokens.** Alle Zahlen dieses Berichts sind Zähler und
   Bytes aus dem Ledger; eine Provider-Usage ist nur am Draht sichtbar.
5. **Sie ist kein Live-Nachweis.** Die Tests laufen gegen einen
   Loopback-Mock mit einem gescripteten Host; ob der echte Host im
   Disposal-Fenster genauso antwortet, ist `[INFERENZ]` und muss im Dry-Run
   des Laborarms bestätigt werden.

---

## 6. V1 aus R28 §6.1 — der Stand

| Teilbedingung | Stand | Beleg |
|---|---|---|
| (a) jeder Permit wird **genau einmal** abgerechnet — bei Antwort, bei `AbortSignal` **oder** bei `close()` | ✅ **erfüllt** | `settlePermit` schreibt den Lebenszyklus einmal; `amendMeasurement` schreibt nur `usage`/`status` |
| (b) die Disposal-Phase **draint** offene Permits, bevor die Sitzung endet | ✅ **erfüllt** | `close({ graceMs }) → drain()`; begrenzt auf 750 ms, unter dem Teardown-Budget |
| (c) die drei Klassen `abandoned-after-response` / `abandoned-before-response` / `not-dispatched` bleiben getrennt | ✅ **erfüllt** | nur `abandoned` **mit** `2xx` wird zu `ok`; ohne Status bleibt `abandoned`; `aborted` bleibt `aborted` |
| (d) **kein stilles Wiederholen** eines unterbrochenen Arms | ✅ **erfüllt** | die Korrektur wiederholt keinen Request; der Transport hat keinen Retry-Pfad |

> **V1 ist erfüllt.**

**Was daraus folgt:** die Bedingung, an der der Live-Test hing, ist geschlossen.
Die übrigen Vorbedingungen aus R28 §6.1 sind es **nicht** — sie sind nicht
Gegenstand dieses Auftrags.

---

## 7. READY / NOT READY

### 7.1 Für die **Vorbereitung** eines neuen Live-Benchmarks

> ## **READY**

Begründung, Bedingung für Bedingung:

| Vorbedingung | Stand | Was noch fehlt |
|---|---|---|
| **V1** S2-Umgang geklärt | ✅ **erfüllt** (dieser Auftrag) | — |
| **V2** isolierter Zustand je Arm | ⚠️ vorhanden, nicht neu belegt | der Nachweis im Laborlauf |
| **V3** gepinnte Runtime 18.22.0, Digest `3987213b…d87569d7` | ⚠️ vorhanden | Digest **vor und nach** jedem Lauf prüfen |
| **V4** Route und Modell fixiert | ⚠️ im Protokoll festzulegen | die Registrierung vor dem Lauf |
| **V5** gleicher Host-Modus in allen Armen | ⚠️ zu protokollieren | die Moduswahl wird im Protokoll-Digest festgeschrieben |
| **V6** context-mode nur im Labor-HOME | ⚠️ offen | der Dry-Run von Arm B |
| **V7** kein MCP-Doppelimport | ⚠️ offen | die Prüfung im Dry-Run |
| **V8** vorregistriertes Protokoll mit Digest | ❌ **fehlt** | **muss vor dem Lauf geschrieben werden** |
| **V9** Qualitätsprüfer unverändert | ✅ unverändert | — |
| **V10** Absicht im Testmodus verfügbar | ✅ gemessen (R29) | im Laborarm bestätigen |
| **V11** Schemabytes je Arm gemessen | ❌ **fehlt** | mechanisch möglich, ohne Provider |
| **V12** Usage-Integrität auch für die V1-Arme | ✅ **erfüllt** durch diesen Auftrag | die Cache-Read-Größe getrennt berichten |

**Die Aussage ist bewusst eng:** *READY für die Vorbereitung* heißt, dass der
Blocker, der den Live-Test bisher verboten hat, **weg** ist. Es heißt **nicht**,
dass der Lauf stattfinden darf — dafür fehlen V8 (Protokoll-Digest) und V11
(Schemabytes), und dafür braucht es eine **neue menschliche E3-Freigabe**.

### 7.2 Für den **Lauf selbst**

> ## **NOT READY**

Es fehlen: das vorregistrierte Protokoll mit Digest (V8), die Schemabyte-Messung
(V11), der Dry-Run des Laborarms B (V6/V7) und die neue menschliche
E3-Freigabe. **Bis dahin wird kein Providerrequest gestellt.**

### 7.3 Für den **Produktivpfad**

> ## **NOT READY** — `RELEASE_TRUST_BASIS = null`, unverändert.

B-01 (Linux), B-02 (macOS), B-03/B-04 (Runtime/Node), B-06 (Installation),
B-07 (`APPROVED_PLATFORMS = ['win32']`), B-08 (Signatur), B-09 (SQLite-Zweig)
sind unverändert offen. Diese Korrektur ändert daran nichts.

---

## 8. Der nächste Schritt

1. **V8** — das vorregistrierte Protokoll für A/B/C/D mit Digest, `n` und der
   Festlegung von Modell, Route, Modus und Request-Budget je Arm.
2. **V11** — die Schemabytes je Arm messen (mechanisch, offline).
3. **V6/V7** — der Dry-Run des Laborarms B.
4. **Die neue menschliche E3-Freigabe.**

**Zwischen Schritt 1 und 4 wird kein Providerrequest gestellt.**

---

## 9. Anhang

### 9.1 Die Artefakte dieses Auftrags

| Pfad | Art |
|---|---|
| `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | die Korrektur des Transports |
| `scripts/tk14-egress-budget.mjs` | `amendMeasurement` (die einzige neue Schreiboperation) |
| `packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs` | 12 Regressionstests |
| `docs/development/tk14-s2-1-disposal-accounting-report.md` | dieser Bericht |

### 9.2 Was in diesem Auftrag **nicht** getan wurde

- Kein Providerrequest. Kein Live-Test. Kein Benchmarklauf.
- Keine Änderung an MCO-V1 (`tk14-mco-v1.js`, `selection/*`).
- Keine Änderung an `/work/mco-R29-snapshot/`, `/work/mco-R27QF1-results/`,
  `/work/mco-R27-results/`, `/work/mco-R27QF1-ledger/`, `/work/mco-R27QF1-state/`,
  `/work/mco-R27QF1-workspaces/` — **nur gelesen**.
- Keine Änderung an `artifacts/tk14-r24/`, `artifacts/tk14-r27/`.
- Keine Änderung an den Stop-Regeln S1–S6, den Qualitätsgates QG1–QG5, den
  Requestlimits oder den Sicherheits-Gates.
- Kein Push, kein Merge, kein Release.
- `RELEASE_TRUST_BASIS = null` — unverändert.
