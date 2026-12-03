# E3-Preflight — der erste Realmodell-A/B-Benchmark

**Status:** **GO für den Offline-Pilot, NO-GO für den echten Lauf.**
E3 bleibt **gesperrt**. Es gab keinen Provider-Aufruf, keinen Push, keinen
Merge, keine GitHub Actions und keine Installation.

**Quellen:** `docs/planning/external-approvals.md` (E3 — `nicht erteilt`),
`docs/spec/mco-mvp-spec.md §10.5` (die beiden Arme), `§10.7` (Fehlerklassen),
`§10.8` (Artefakte), `§10.9` (unzulässige Aussagen),
`docs/research/05-cost-measurement.md` (die Kostenklassen D4),
`docs/research/01-environment.md §2.2` (die gemessene Hook-Oberfläche),
`docs/research/06-agent-hook-contracts.md` (die Hook-Verträge),
`docs/development/tk12-omp-reference-adapter.md` (die gemessenen
Hilfsaufrufe).

**Artefakte:** `scripts/e3-preflight.mjs` (Preflight und Gate),
`packages/mco-adapter-omp/test/tk14-e3-preflight.test.mjs` (30 Tests).

```bash
node scripts/e3-preflight.mjs          # der Bericht
node scripts/e3-preflight.mjs --json   # maschinenlesbar
node --test packages/mco-adapter-omp/test/tk14-e3-preflight.test.mjs
```

---

## 1. Die Aufrufkette — wo ein Provider-Request entsteht

Die Kette ist auf beiden Hosts **gleich**:

```
Agent-Loop → ein Turn je Modellaufruf → buildParams() des Providers
           → onPayload(payload)                    ← die letzte Extension-Stelle
           → HTTP-Request innerhalb der Retry-Schleife
```

Der Extension-Hook `before_provider_request` wird **genau einmal je
Agent-Modellaufruf** betreten und **vor** dem Versand. Er kann den Payload
**ersetzen**, aber keinen Handler-Fehler erzeugen, um abzubrechen: beide
Hosts schlucken den Fehler und senden die Anfrage **weiter**.

| | Pi 0.85.1 | OMP 18.20.x |
| --- | --- | --- |
| Hook | `before_provider_request` | `before_provider_request` |
| Verdrahtung | `dist/core/sdk.js:208-214` → `runner.js:820-851` | `omp.exe:1321333-1353`, `:1457808` |
| Aufrufstelle | `pi-ai/dist/api/openai-completions.js:204` | `omp.exe:1457738-1457740` |
| Weitere Hooks | `before_provider_headers` (fehlt in OMP), `context`, `tool_call`, `tool_result` | `context`, `tool_call`, `tool_result` |
| Eigene Kostenkappe | **keine** | `--max-cost` / `session.maxCost` |

**MCO registriert heute keinen dieser Hooks.** Der Pi-Adapter registriert
ausschließlich `session_start`, `tool_result`, `session_shutdown`
(`packages/mco-adapter-pi/src/index.js:572,682,692`); der OMP-Adapter
dasselbe (`packages/mco-adapter-omp/src/tk12-omp-extension.js:430,615,625`).
Ein Test **erzwingt** das für Pi
(`packages/mco-adapter-pi/test/adapter-pi.test.mjs:349`) — die
Byte-Identität des Bypass-Arms hängt daran, dass kein Payload-Hook
existiert. Der Gate ist deshalb ein **optionales, getrenntes** Objekt und
kein Eingriff in die Adapter.

### Was der Pilot heute zählt

`scripts/real-model-pilot.mjs` zählt **ganze OMP-Prozessaufrufe**, einen je
(Aufgabe × Arm) — `beginRequest()` vor dem Spawn (`:1251`), `settleRequest()`
danach (`:1270`). Das sind **Agenten-Läufe**, keine Provider-Requests. Der
Request-Zähler des Pilots zählt damit die Tool-Turns eines Laufs **nicht**.

---

## 2. Das Request-Gate — lokal durchsetzbar

Der Gate (`RequestGate` in `scripts/e3-preflight.mjs`) ist ein
fail-closed Zähler, der auf `before_provider_request` sitzt. Er zählt
**jeden** Provider-Aufruf eines Laufs, **einschließlich** der
Tool-Turns, weil der Hook je Modellaufruf einmal betreten wird. Eine
abgelehnte Anfrage wird **nicht** gesendet.

Acht Negativtests belegen das, jeder gegen keinen Host und kein Netz:

| Gate | Beleg |
| --- | --- |
| `NEG-1` mehrere Provider-Requests in einem Lauf | `RequestGate.admit` zählt jeden |
| `NEG-2` Limit erreicht **und** überschritten | `GATE_REQUEST_LIMIT_REACHED`, `payload === null` |
| `NEG-3` fehlende Usage-/Kostenfelder | `GATE_COST_UNVERIFIABLE`, `GATE_USAGE_INCOMPLETE` |
| `NEG-4` Retries **und** zusätzliche Tool-Turns | Tool-Turn vom Limit abgewiesen; die Retry-Lücke ist separat als `RETRY_GAP` dokumentiert |
| `NEG-5` Budgetüberschreitung sperrt sofort | `GATE_BUDGET_EXCEEDED`, `payload === null` |
| `NEG-6` Fehler beim Kostenabruf/-zuordnung | `NaN` und fehlender Wert → beide fail-closed, Summe bleibt `null` |
| `NEG-7` geschlossener Gate | `GATE_GATE_CLOSED` |
| `NEG-8` kein Limit konfiguriert | keine Grenze wird behauptet |

Zwei Eigenschaften sind bewusst so gebaut:

- **Ein fehlender Kostenwert ist nicht null.** Er ist *unverifiziert*, und
  die Summe bleibt `null`, sobald **eine** Anfrage keinen Wert meldet — eine
  Summe aus den übrigen wäre eine stille Unterschätzung.
- **Der Gate behauptet seine eigene Reichweite.** `report().enforcement`
  nennt ausdrücklich, dass ein Retry **nicht** abgedeckt ist.

---

## 3. Das USD-Gate — BLOCKED

Ein hartes USD-Limit ist **lokal nicht zuverlässig durchsetzbar**. Das ist
kein Implementierungsrückstand, sondern fünf belegte Eigenschaften der
Aufrufkette. Jede allein trägt.

| Lücke | Sachverhalt | Beleg |
| --- | --- | --- |
| `RETRY_GAP` | Ein Provider-Retry sendet den **bereits geprüften** Payload erneut, ohne das Gate erneut zu betreten. | `pi-ai/.../openai-completions.js:204` (einmal) → `:213-217` `retryProviderRequest`; `pi-ai/dist/utils/provider-retry.js:75-93`; `sdk.js:198` — `maxRetries` ist eine Host-Einstellung |
| `FLAT_RATE_GAP` | Eine Abo-Route meldet **strukturell 0** als Kosten. Null ist keine Rechnung. | `docs/research/05-cost-measurement.md` §0.1 (91 von 92 Modellen), §2.3 (`if (input.isSubscription) return 0`), §1.1 (202 gemessene Requests, Kostensumme 0) |
| `PREPAY_GAP` | Der Pilot **wertet** die Dollargrenze **nach** der Antwort aus. `beginRequest()` vor dem Spawn, `settleRequest()` danach, die Grenze in `account()`. | `scripts/real-model-pilot.mjs:1251-1257,1270-1280,373-397` |
| `AUXILIARY_CALL_GAP` | OMP stellt **28 Hilfsaufrufe** je Arm (Skill-Beschreibungen) an den Provider, die den Hook **nie** auslösen — und die Rechnung sehen. | `docs/development/tk12-omp-reference-adapter.md:507-514,516-522` |
| `SWALLOWED_ERROR_GAP` | Ein Handler-Fehler wird von beiden Hosts geschluckt; die Anfrage geht **weiter**. Ein Gate darf deshalb **nicht** durch Werfen ablehnen. | `runner.js:838-849`; `omp.exe:1320884-1320946` |

**Folge:** die Zahl der abrechenbaren Anfragen ist größer als die Zahl der
gegateten Anfragen, und die Dollarzahl, gegen die man prüfen könnte, ist
unter Flatrate eine Null. **Eine nachträgliche Abrechnung ist keine
Garantie** — sie stellt nur fest, was bereits ausgegeben wurde.

### Was vorhanden ist und was fehlt

| Host | Kontrolle | Reichweite |
| --- | --- | --- |
| OMP | `--max-cost <usd>` / `session.maxCost` | **teilweise** — die einzige echte Verweigerung **vor** dem Versand (`omp.exe`: *"Cost cap reached: … so the next model request was not sent."*), aber **kostenbasiert** (erbt `FLAT_RATE_GAP`) und **ohne** die Hilfsaufrufe |
| Pi | **keine** | **absent** — Pi hat keine eingebaute Kostenverweigerung vor dem Versand |

### Die erforderliche providerseitige Begrenzung

`PROVIDER_SIDE_BUDGET_CAP` — das Providerkonto muss für **das exakte
Zeitfenster** des Laufs eine harte Ausgabengrenze tragen. Nur sie kann den
Verbrauch einer bereits laufenden Anfrage begrenzen; eine lokal
*nachgerechnete* Grenze kann die Anfrage, auf die sie reagiert, nicht
rückgängig machen. Für OMP wird zusätzlich `--max-cost` gesetzt; für Pi
bleibt es der Provider-Cap (oder ein `registerProvider()`-Transport, den
MCO selbst besitzt).

---

## 4. A/B-Identität — offline bewiesen

Der Offline-Pilot (`offlinePilot`) fährt beide Arme gegen einen lokalen
Mock auf `127.0.0.1` und entscheidet **aus den Wire-Bytes**, nie aus der
Aussage des Modells.

| Behauptung | Nachweis | Ergebnis |
| --- | --- | --- |
| Arm A: kein MCO-Eingriff | der Bypass-Body enthält **keinen** `[mco-ref:…]`-Marker | PASS |
| Arm B: tatsächliche MCO-Kompression | der MCO-Body enthält den Marker und ist kürzer | PASS |
| Gleiche Modellroute, Aufgaben, Ausgangskontexte | der Mock antwortet mit `model: 'mco-offline-mock'`; die Nachricht **0** (System) und **1** (User) sind byte-gleich | PASS |
| Nur erwartete Veränderungen nach der Kompressionsgrenze | die **Transformationsgrenze** liegt bei Nachricht 3 (dem Tool-Result); die Differenzliste ist genau `[3]` | PASS |
| Q1–Q3 | Q1: die geschützten Referenzen überleben; Q2: der Verweis löst byteweise auf; Q3: das Verhalten bleibt lesbar | PASS |
| Restore | der Verweis liefert exakt die persistierten Bytes | PASS |
| Session-Isolation | der Bypass-Arm nennt **keinen** Verweis; der MCO-Arm nur seinen eigenen | PASS |

Der Mock ist das **Modell**: er antwortet mit einer Assistentennachricht,
niemals mit einem Werkzeugergebnis. Jedes Werkzeugergebnis im
erfassten Request stammt damit aus der echten Ausführung.

### Der Kompressions- und der Aufgabentyp

Die synthetische Aufgabe ist eine kleine, selbständige
Arithmetik-Hilfsfunktion mit einem **Listing** als Werkzeugergebnis. Das
Listing ist bewusst **classifizierbar**: ein Zweizeiler wäre
*unclassifiable*, und der Dispatcher würde ihn korrekt **nicht**
komprimieren (`§5.3` — eine Transformation beliebiger Bytes wäre eine
unumkehrbare Vermutung). Der Pilot misst MCO also an der Eingabe, für die
es gebaut ist.

Gemessen: 1125 Bytes Eingabe → 482 Bytes Ausgabe, Strategie `text-lines`,
Klasse R.

---

## 5. Messprotokoll — vorbereitet

`measurementProtocol(3)` hält die Felder fest, **bevor** Zahlen existieren.
Drei Regeln tragen die Belastbarkeit:

1. **Input, Output und Cache werden nie zu einer „tokens"-Zahl
   zusammengefasst.** Der Cache ist keine Reduktion der Anfrage, sondern
   ein anderer *Preis* für denselben Präfix; eine Summe ließe einen
   Cache-Treffer wie eine Ersparnis aussehen.
2. **Eine nicht gemeldete Größe bleibt `null`.** „Nicht gemeldet" ist nicht
   „null".
3. **Eine berechnete Größe wird nie als gemeldete ausgegeben.** Die
   Zählung des Pilots lebt in ihrem eigenen Feld und geht in keine
   Kostensumme ein.

Je Aufgabe werden erfasst:

| Feld | Quelle | Belegtyp |
| --- | --- | --- |
| `provider_input_tokens` | Response-`usage` | `provider_reported` |
| `provider_output_tokens` | Response-`usage` | `provider_reported` |
| `provider_cache_read_tokens` | Response-`usage` | `provider_reported` |
| `provider_cache_write_tokens` | Response-`usage` | `provider_reported` |
| `provider_total_tokens` | Response-`usage` | `provider_reported` |
| `calculated_tokens` | die eigene Zählung des Pilots | `calculated` |
| `task_succeeded` | die Datei, aus dem Workspace zurückgelesen | `measured` |
| `quality_gates` | Q1–Q3 des komprimierten Arms | `measured` |
| `latency_ms` | die Harness-Zeitmessung | `measured` |
| `restore_calls` | die Restore-Werkzeugaufrufe | `measured` |
| `errors` | der Laufausgang | `measured` |
| `provider_reported_cost_usd` | Response-`usage` | `provider_reported` |

Aggregationsregeln: die drei Größen stehen nebeneinander und werden nie
verschmolzen; die **rechnungsfähige** Summe ist Input + Output **ohne**
den Cache; eine nicht gemeldete Kostengröße bleibt `null`; keine
Kostenklasse wird mit einer anderen summiert; die gemeldete und die
berechnete Größe teilen sich nie ein Feld.

Die Route wird **vor** dem Lauf gepinnt: ein Provider, ein Modell, ein
Tier, `fallback_index = 0`, **kein** Fallback.

---

## 6. Die GO/NO-GO-Matrix

| # | Punkt | Status | Code- und Testnachweis |
| --- | --- | :---: | --- |
| 1 | Pre-Send-Hook existiert (Pi **und** OMP) | **GO** | `dist/core/sdk.js:208-214`; `omp.exe:1321333-1353`; `docs/research/01-environment.md:212` |
| 2 | Request-Gate lokal, fail-closed, **vor** dem Versand | **GO** | `scripts/e3-preflight.mjs` → `RequestGate.admit`; `NEG-1`…`NEG-8` |
| 3 | Mehrere Requests in einem Lauf werden gezählt | **GO** | `NEG-1_MULTIPLE_REQUESTS_ONE_RUN` |
| 4 | Request-Limit: erreicht **und** überschritten | **GO** | `NEG-2_REQUEST_LIMIT_REACHED_AND_EXCEEDED` |
| 5 | Fehlende Usage-/Kostenfelder → fail-closed | **GO** | `NEG-3_MISSING_USAGE_AND_COST_FIELDS` |
| 6 | Retries **und** zusätzliche Tool-Turns | **GO (Turns)** / **BLOCKED (Retries)** | `NEG-4_…`; `RETRY_GAP` |
| 7 | Budgetüberschreitung sperrt sofort | **GO** | `NEG-5_BUDGET_OVERRUN_BLOCKS_FURTHER_REQUESTS` |
| 8 | Fehler beim Kostenabruf/-zuordnung → fail-closed | **GO** | `NEG-6_COST_FETCH_OR_ASSIGNMENT_ERROR` |
| 9 | **Hartes lokales USD-Limit** | **BLOCKED** | `RETRY_GAP`, `FLAT_RATE_GAP`, `PREPAY_GAP`, `AUXILIARY_CALL_GAP`, `SWALLOWED_ERROR_GAP` |
| 10 | A/B-Identität aus den Wire-Bytes | **GO** | `offlinePilot().verdict`; `wire.boundary.differingIndices === [3]` |
| 11 | Gleiche Route, Aufgaben, Ausgangskontexte | **GO** | `offlinePilot().wire.boundary.identicalBefore` |
| 12 | Q1–Q3 | **GO** | `offlinePilot().quality` |
| 13 | Restore byteweise | **GO** | `offlinePilot().restore` |
| 14 | Session-Isolation | **GO** | `offlinePilot().sessionIsolation` |
| 15 | Messprotokoll mit getrennten Usage-Feldern | **GO** | `measurementProtocol(3)` |
| 16 | **E3** | **BLOCKED** | `docs/planning/external-approvals.md` — `nicht erteilt` |
| 17 | Echte Provider-Request | **NO-GO** | E3 `nicht erteilt`; `PROVIDER_SIDE_BUDGET_CAP` fehlt |

**Gesamt:** **GO für den Offline-Pilot, NO-GO für den echten Lauf.**
Um den echten Lauf freizugeben, sind **zwei** Dinge nötig, nicht eins:
die menschliche E3-Freigabe **und** eine providerseitige Kostengrenze für
das Laufzeitfenster.

---

## 7. Was der Preflight nicht behauptet

- **Keine Kostenaussage.** Der Preflight misst keine Rechnung. Die
  Kostenklasse bleibt `unverifiable_flat_rate` unter Flatrate.
- **Keine Einsparungsaussage.** H-15 bleibt `unverified_no_actual_source`.
- **Keine Live-Aussage.** Cache-Treffer bei mutiertem Tool-Output (L1),
  echte Kosten (L2, L6), Anthropic-Wire (L3, L4) und Modellqualität (L5)
  bleiben ungemessen; sie brauchen E3.
- **Keine Erweiterung von TK-12 oder TK-13.** Der Gate ist ein getrenntes,
  optionales Objekt; die Adapter bleiben unverändert.

---

## 8. Die Subscription-Route — eine gesonderte Antwort

Die Gates in §6 gelten für eine **nutzungsabhängig** abgerechnete Route.
Für eine **Abo-Route** fällt die Antwort anders aus, und sie ist nicht
schwächer — sie ist eine andere Frage.

### Die Frage ist eine andere

Das USD-Gate beantwortet: *kann der Pilot den Ausgaben eines Runs
einordnen?* Auf einer Abo-Route gibt es **keine** Ausgaben je Request —
der Provider meldet strukturell `0`, weil die Route pauschal abgerechnet
wird (`docs/research/05-cost-measurement.md` §0.1, §2.3). Ein Gate gegen
diese Null begrenzt nichts. Es ist damit **nicht anwendbar**, nicht
*umgangen*.

### Die Antwort der Subscription-Route

| Frage | Antwort | Beleg |
| --- | --- | --- |
| Request-Gate durchsetzbar? | **ja, unverändert** | `scripts/e3-preflight.mjs` → `RequestGate.admit` |
| USD-Gate anwendbar? | **nein — nicht anwendbar** | `cost-calculator.ts:164-169` |
| Welche Grenze ist dann die Grenze? | das **Request-Limit**, identisch durchgesetzt | `BudgetLedger.beginRequest()` |
| Welche Größen sind messbar? | alle vier Tokengrößen, lückenlos | lokale OMP-Session-Historie, OMP 18.20.2 |
| Bleibt eine Lücke? | der **Retry** (Request-Zählung, keine Dollarwirkung) | `RETRY_GAP`, §3 |

### Die gemessene Größe

119 Einträge der Route `manifest` auf **OMP 18.20.2**, aus der lokalen
Session-Historie:

| Größe | Wert |
| --- | --- |
| Beobachtungen | 119 |
| `input` | 136 585 |
| `output` | 92 572 |
| `cacheRead` | 1 444 892 |
| `cacheWrite` | 0 |
| Kosten | 0 (strukturell) |
| fehlende Felder | **0** |

Die vier Tokengrößen sind auf **jeder** Beobachtung belegt; kein Feld
fehlt. Das ist die vollständigste Nutzungsbelegung im lokalen Material,
und sie stammt aus derselben Agent-Version, die der Pilot treibt.

### Der Rest bleibt

- **E3** ist unverändert `nicht erteilt`. Ohne sie findet kein Lauf statt.
- **H-15** bleibt `unverified_no_actual_source` — die Abo-Rechnung (E1)
  fehlt, und Flatrate ist keine Rechnung.
- Die **providerseitige** Kostengrenze entfällt für eine Abo-Route; der
  Pilot setzt stattdessen `--max-cost-usd`, die eigene
  **Vor-dem-Versand**-Verweigerung des Hosts.

### Die Hilfsaufrufe

`--no-skills` schaltet die 28 Skill-Beschreibungs-Aufrufe je Arm ab
(`docs/development/tk12-omp-reference-adapter.md`, gemessen). Ohne diese
Abschaltung wären die Provider-Aufrufe eines Arms **nicht** dessen Turns
— und der Request-Zähler, der die einzige verbliebene Grenze ist, deckte
die wahren Aufrufe nicht ab.

Die vollständige Übersicht mit allen Feldern steht in
`docs/development/subscription-route-readiness.md`.
