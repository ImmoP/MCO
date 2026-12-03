# TK-14 / R26 — E3-Budgetantrag für den kleinen A/B-Pilot

**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Antragsteller:** TK-14 / R26
**Zweck:** Freigabe eines **kleinen, gepaarten A/B-Pilotlaufs** (3 Slots,
6 Arme) zur Prüfung der Kette und der Aufgabenqualität — **kein**
Wirksamkeitsnachweis.

**Status:** **Zur Entscheidung durch den Menschen.** Dieser Auftrag hat
**keinen** Provideraufruf gemacht und wird **keinen** machen, bevor die
Freigabe erteilt ist.

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**. Dieser
Antrag setzt sie **nicht** und beantragt ihre Änderung **nicht**.

---

## 1. Der Antrag in einer Tabelle

| Größe | Wert | Herkunft |
|---|---|---|
| **Slots** | **3** | eine je Schicht (`log-intensive`, `structured-large`, `non-compressible-coding`) |
| **Arme** | **6** | 2 je Slot (je 1 Bypass, 1 MCO) |
| **Requests je Arm** | **20** | 2 × der **beobachtete Mittelwert** eines Arms (9,75) |
| **Hartes Maximum** | **120** | 6 × 20 |
| **Erwarteter Verbrauch** | **59** | 6 × 9,75 (R25-Smoke-Mittel) |
| Reserve | **61 (51 %)** | |
| **Überhead** | **0** | keine Nachlade-, Wiederholungs- oder Sondierungsanfragen |
| **Kosten (erwartet)** | **~0,01 USD** | siehe § 3 |
| **Kosten (Maximalfall)** | **~0,02 USD** | siehe § 3 |
| **Dauer** | **~15 Minuten** | 6 Arme, beobachtete 12–47 s je Arm |
| **Plan-Digest** | `d4d9cff68a83ffe293885fa085aa5079465220daa5212f77ecad2be34332d41c` | die Identität der Ausführung |

---

## 2. Warum das Limit **20** ist und nicht **24**

Der R25 begründete sein Limit von 24 mit der Regel *„das Doppelte des
beobachteten Höchstwerts eines Arms"*. Der R25-Rauchtest hat aber gezeigt,
dass dieser Höchstwert **abgeschnitten** war:

| Größe | Wert |
|---|---|
| Requests je Arm (12 Arme) | 8, 6, 8, 7, 9, 6, 4, 17, 12, **24**, 7, 9 |
| **beobachteter Höchstwert** | **24** — **am Limit abgeschnitten** |
| **Mittelwert** | **9,75** |
| Arme **genau** am Limit | **1 von 12** (B4), weitere am Limit von 12 |

Der Arm **B4** erreichte das Limit von 24 **exakt**: 24 Permits, davon 23
mit Usage und 1 `abandoned`, Exit-Code 1, `hostRan: false` — **technisch
ungültig**. Ein **abgeschnittener** Höchstwert taugt nicht als Maßstab.

Der Pilot setzt deshalb das Limit je Arm auf **20** — das Doppelte des
**Mittelwerts**. Der **Limitkontakt** ist zugleich eine **Stop-Regel**
(**S1**): erreicht ein Arm sein Limit, endet der Pilot mit einem
benannten Grund, statt einen abgeschnittenen Arm weiterzuverrechnen.

---

## 3. Die geschätzten Kosten

Die Route ist eine **Subscription-Route**
(`http://100.64.0.10:2100/v1`, Tailnet-Peer `node-alpha`, Modell
`manifest/minimax/MiniMax-M3-subscription`) und meldet innerhalb des
Kontingents strukturell `0`. Die Preiszahlen beschreiben daher die
**Größe** des Risikos, nicht eine Rechnung.

**Die Beobachtungsgrundlage** — die **echten** Zahlen aus dem R25-Smoke-Test:

| Größe | Wert |
|---|---|
| Tokens je Arm (Mittel, 7 Arme mit bekannter Usage) | **26 632** |
| Tokens je Arm (Maximum) | **47 174** |
| Cache-Anteil (gewichtet) | **78,26 %** |
| Requests je Arm (Mittel, 12 Arme) | **9,75** |

**Die Rechnung:**

| Szenario | Tokens (inkl. Cache) | **ungecachte** Input-Token | Preisliste (0,3 USD je Mio.) |
|---|---|---|---|
| **erwartet** (6 × 26 632) | ~159 792 | ~34 739 | **~0,01 USD** |
| **Maximalfall** (6 × 47 174) | ~283 044 | ~61 534 | **~0,02 USD** |

**Der Maximalfall ist der Fall „jeder Arm verbraucht das Maximum und
keiner hat eine bekannte Usage"** — also der **pessimistischste** Fall, den
die 6 Arme überhaupt erreichen können. Er liegt **unter 0,03 USD**.

### Das Restrisiko

Oberhalb des Subscription-Kontingents ist das Risiko vom Kontoinhaber am
16.11.2026 ausdrücklich akzeptiert; es ist **nicht begrenzbar**
(`FLAT_RATE_GAP`). Die 0,01–0,02 USD sind eine **Größenangabe** auf Basis
der Preisliste, **keine** Zusicherung über dem Kontingent.

---

## 4. Die Gates — vorab festgelegt

Ein Paar zählt nur dann als verwertbar, wenn **beide** Arme **alle fünf**
Gates bestehen:

| # | Gate | Regel |
|---|---|---|
| **QG1** | Qualität | der Arm hat seine Aufgabe **gelöst** (der Prüfer der Aufgabe) |
| **QG2** | exakte Usage | **jede** Usage des Arms ist gemeldet; die Armsumme ist **exakt** |
| **QG3** | Isolation | die Behandlung war **isoliert**; der Bypass-Arm mutierte nichts |
| **QG4** | technische Gültigkeit | der Host endete **sauber** (`hostRan`) |
| **QG5** | kein abgeschnittener Request | kein Request des Arms wurde **abgeschnitten** |

**Ein Paar, das ein Gate verfehlt, wird nicht ersetzt.** Es bleibt im Plan
und in der Bilanz — **mit seinem Grund**.

---

## 5. Die Stop-Regeln — fail-closed

Der Lauf **stoppt sofort**, wenn eines der Ereignisse eintritt:

| # | Ereignis | Code |
|---|---|---|
| **S1** | ein Arm erreicht sein Request-Limit | `MCO_R26_PILOT_ARM_LIMIT_REACHED` |
| **S2** | ein Request wird abgeschnitten | `MCO_R26_PILOT_REQUEST_INTERRUPTED` |
| **S3** | ein Arm endet nicht sauber | `MCO_R26_PILOT_TECHNICALLY_INVALID` |
| **S4** | die Isolation bricht | `MCO_R26_PILOT_ISOLATION_BROKEN` |
| **S5** | ein Arm besteht die Qualität nicht | `MCO_R26_PILOT_QUALITY_FAILED` |
| **S6** | der Bypass-Arm komprimiert | `MCO_R26_PILOT_BYPASS_COMPRESSED` |

Die Regeln sehen **Zustände**, nie **Ergebnisse** — und **kein** Netzwerk.

---

## 6. Die **zwingenden Vorbedingungen** vor dem Lauf

Der Pilot darf **erst** freigegeben werden, wenn diese drei Korrekturen
**eingebaut und offline verifiziert** sind. Sie sind im R26-Qualitätsaudit
dokumentiert und begründet:

| # | Vorbedingung | Grund | Fundstelle |
|---|---|---|---|
| **V1** | der Aufgabenprüfer startet die Suite **explizit** (`node --test <datei>` statt `node --test`) | der Prüfer misst im R25 **nicht** die Suite der Aufgabe, sondern eine **Mischung** — dieselbe Ursache wie der R25-Befund H4, der nur im Discover-Lauf behoben wurde | R26-Bericht § 2.2 |
| **V2** | die Fixture `r25-s1-build-log` ist **eindeutig**: der `at`-Frame nennt das Paket der `FAIL`-Suite, und die drei Testnamen sind **verschieden** | die Fixture bietet **zwei** vertretbare Lesarten; ein **richtiger** Agent fällt durch | R26-Bericht § 2.3 |
| **V3** | die Aufgabe `r25-s2-padded-table` ist gegen die **Verdichtung** der Werkzeugausgabe **robust** | die Verdichtung auf 259 Byte machte die Aufgabe unbrauchbar; ein Arm lieferte **keinen** Ausreißer | R26-Bericht § 2.4 |

**Ohne V1–V3 reproduziert der Pilot das R25-Ergebnis: 0 von 6.** Die Gates
des R26 finden jeden der sechs Befunde **unabhängig** aus dem Rohartefakt —
sie werden den Pilot also **stoppen** lassen, aber der Pilot würde dann
**nichts** über die Kette sagen.

---

## 7. Die Kriterien für die spätere größere Studie

Der Pilot ist nur dann der Vorbau einer Studie, wenn **alle** Punkte treffen:

| # | Kriterium |
|---|---|
| **K1** | alle **6** Paare bestehen QG1–QG5, ohne Ausnahme und ohne Ersatz |
| **K2** | **0** Stop-Regeln haben ausgelöst |
| **K3** | **keine** unbekannte Usage in **keinem** Arm |
| **K4** | die Kompression tritt **genau** dort auf, wo die Sonde sie vorhergesagt hat |
| **K5** | der Bypass-Arm komprimiert **nie** (S6 bleibt aus) |
| **K6** | die Aufgaben sind nach V1–V3 **neu geprüft** |
| **K7** | der Plan-Digest der größeren Studie ist **vor** dem Lauf festgeschrieben |

**Wenn K1–K5 gelten**, folgt die vollständige R25-Studie: 60 Slots,
120 Arme, 2 880 Requests, Budget ~984 Requests erwartet / 2 880 maximal,
Kosten ~0,59 USD erwartet / ~1,91 USD maximal.

**Wenn ein Kriterium nicht gilt**, ist der Befund wieder ein
**methodischer** — und der nächste Schritt ist **offline**, nicht live.

---

## 8. Der Lauf

```bash
node scripts/tk14-r25-runner.mjs \
  --omp "/work/mco-tk12-windows/.runtime/omp/18.22.0/omp.exe" \
  --slots 3 \
  --state "/work/mco-R26-state/pilot" \
  --root  "/work/mco-R26-state/pilot/workspaces" \
  --output "/work/mco-R26-state/pilot/results/pilot.json"
```

| Pflicht | Wert |
|---|---|
| Workspace | **außerhalb** des Repositorys (`MCO_R25_RUN_WORKSPACE_INSIDE_REPOSITORY`) |
| Ledger und Checkpoints | **getrennt** vom Workspace (`MCO_R25_RUN_STATE_INSIDE_WORKSPACE`) |
| Ergebnis | **atomar** geschrieben (`stateDir/results/pilot.json`) |
| Abbruch | kostet **keinen** abgeschlossenen Arm; `--resume` setzt **fort**, ohne etwas zu wiederholen |

**Nach dem Lauf** ist zu prüfen:

1. `pilot.json` liegt unter `…/results/` und ist **lesbar**.
2. `state.json` trägt **je Arm** einen Status.
3. Die Gates des R26 (`scripts/tk14-r26-pilot.mjs`) melden **0 von 3** Paaren
   verwertbar — oder, im Erfolgsfall, **3 von 3**.

---

## 9. Die Entscheidung

> **Freigabe erteilen** für: 3 Slots, 6 Arme, **120 Requests** als hartes
> Maximum, ~59 erwartet, **~0,01–0,02 USD** Kosten, **~15 Minuten**
> Dauer, **0** Overhead — **unter** der Bedingung, dass V1–V3 aus § 6
> vorher eingebaut und offline verifiziert sind.
>
> **Freigabe nicht erteilen** für: die 2 880-Requests-Studie. Die ist der
> **Vorbau**, nicht der **Nachbau** dieses Pilotlaufs.

**Nicht** beantragt: eine Änderung von `RELEASE_TRUST_BASIS`. Die bleibt
`null`. Eine Produktfreigabe braucht zusätzlich die Linux- und macOS-
Abnahme (`NOT_EXECUTED` seit R23).

---

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, kein
Provideraufruf. `RELEASE_TRUST_BASIS = null` bleibt unverändert.**
