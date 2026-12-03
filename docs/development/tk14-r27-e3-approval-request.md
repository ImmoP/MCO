# TK-14 / R27 — E3-Budgetantrag für den Live-Smoke-Test

**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Antragsteller:** TK-14 / R27
**Zweck:** Freigabe eines **kleinen, gepaarten A/B-Smoke-Tests** (3 Slots,
6 Arme) zur Prüfung der Kette und der Aufgabenqualität — **kein**
Wirksamkeitsnachweis.

**Status:** **Zur Entscheidung durch den Menschen.** Dieser Auftrag hat
**keinen** Provideraufruf gemacht und wird **keinen** machen, bevor die
Freigabe erteilt ist.

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**. Dieser
Antrag setzt sie **nicht** und beantragt ihre Änderung **nicht**.

**Grundlage:** `docs/development/tk14-r27-readiness-report.md`

---

## 1. Der Antrag in einer Tabelle

| Größe | Wert | Herkunft |
|---|---|---|
| **Slots** | **3** | eine je Schicht (`log-intensive`, `structured-large`, `non-compressible-coding`) |
| **Arme** | **6** | 2 je Slot (je 1 Bypass, 1 MCO) |
| **Requests je Arm** | **20** | 2 × der **beobachtete Mittelwert** eines Arms (9,75) |
| **Hartes Maximum** | **120** | 6 × 20 — **die Summe der Arm-Limits** |
| **Erwarteter Verbrauch** | **59** | 6 × 9,75 (R25-Smoke-Mittel) |
| Reserve | **61 (51 %)** | |
| **Überhead** | **0** | keine Nachlade-, Wiederholungs- oder Sondierungsanfragen |
| **Kosten (erwartet)** | **~0,01 USD** | siehe § 4 |
| **Kosten (Maximalfall)** | **~0,02 USD** | siehe § 4 |
| **Dauer** | **~15 Minuten** | 6 Arme, beobachtete 12–47 s je Arm |
| **Plan-Digest** | `ccf93dd1e2c086ff97347e247c63f3448af94deb5f3ba8ff869581fde38b020c` | die Identität der Ausführung |
| **Freeze-Digest** | `ce9e1198563b763f90efb24f6da194361015904a54cdbf970db0e719f7a7f30d` | die Identität der **Präregistrierung** |

---

## 2. Die Abnahmekriterien — **alle erfüllt**

| # | Kriterium | Status | Nachweis |
|---|---|---|---|
| **V1** | der Aufgabenprüfer startet die Suite **explizit** (`node --test <datei>` statt `node --test`) | ✅ **PASS** | R27-Report § 4.1 — der R25-Prüfer nennt denselben Workspace `unsolved`, der R27-Prüfer `solved` |
| **V2** | die Fixture des Build-Logs ist **eindeutig**: der `at`-Frame nennt das Paket der `FAIL`-Suite, und die drei Testnamen sind **verschieden** | ✅ **PASS** | R27-Report § 4.2 — 3 von 3 Frames sind Compiling-Pfade, 3 verschiedene Namen |
| **V3** | die Tabellenaufgabe ist gegen die **Verdichtung** der Werkzeugausgabe **robust** | ✅ **PASS** | R27-Report § 4.3 — 3 von 3 Ausreißern überleben **mit** ihrer Rate |
| **B4** | die Budgetgrenze ist **gesondert** geprüft; Arm-Limits, Slotbudgets und Gesamtbudget sind **konsistent** | ✅ **PASS** | R27-Report § 5 |
| **K** | alle korrigierten Aufgaben bestehen ihre **unabhängigen** Kontrollen | ✅ **PASS** | **17 von 17** — Digest `a64775a191ea3cc5aba517e70f91d4a102e4e721d469a34f074e945cf8f202a5` |
| **P** | Recovery-, Budget- und Prozess-Gates weiterhin grün | ✅ **PASS** | `guard` ✅, `verify` ✅, **1 941** Tests grün |
| **F** | neue Aufgabenfassung und Analyseplan **vor** dem Live-Test eingefroren | ✅ **PASS** | `r27-task-set-v1`, Plan- und Freeze-Digest |
| **G** | **kein** Qualitäts-Gate gelockert | ✅ **PASS** | QG1–QG5 und S1–S6 **zeichengleich** gegen den R26 |
| **H** | ein **separater**, bisher nicht zur Fehlerkorrektur verwendeter Aufgabenanteil | ✅ **PASS** | `r27-s4-holdout-log-digest` — **nicht** im Smoke-Test |

**Ohne V1–V3 hätte der Pilot das R25-Ergebnis reproduziert: 0 von 6.** Die
Gates des R26 finden jeden der sechs Befunde **unabhängig** aus dem
Rohartefakt — sie würden den Pilot stoppen, aber er hätte dann **nichts**
über die Kette gesagt.

---

## 3. Ein **neuer** Befund, der diesen Antrag gegenüber dem R26-Antrag ändert

Der R26-Antrag nannte ein Budget von **120** Requests. Der **dokumentierte
Befehl** desselben Antrags jedoch —

```bash
node scripts/tk14-r25-runner.mjs --omp … --slots 3 …
```

— hätte **2880** Requests angelegt: der R25-Läufer liest seine Zahlen aus
`R25_REQUESTS_PER_ARM = 24`, und das **Ledger** setzt die Grenze durch, die
im **Code** steht, nicht die, die im **Antrag** steht.

| Größe | R26-Antrag | Der gelaufene Code | Faktor |
|---|---|---|---|
| Requests je Arm | **20** | **24** | 1,2 × |
| Summe der Arm-Limits (3 Slots) | **120** | **144** | 1,2 × |
| **Hartes Maximum** | **120** | **2880** | **24 ×** |

**Der R27 zieht die Zahl an eine Stelle** (`scripts/tk14-r27-budget.mjs`),
prüft die Konsistenz **vor** dem ersten Request und fährt einen **eigenen**
Läufer (`scripts/tk14-r27-runner.mjs`). Der R25-Läufer bleibt **unverändert**
— eine Änderung an ihm hätte die historischen Ergebnisse nachträglich
verändert.

**Für den Menschen heißt das:** die Zahl **120** in diesem Antrag ist jetzt
die Zahl, an der der Code sich **festhält**. Sie ist keine Absicht mehr,
sondern eine Grenze.

---

## 4. Die geschätzten Kosten

Die Route ist eine **Subscription-Route**
(`http://100.64.0.10:2100/v1`, Tailnet-Peer `node-alpha`, Modell:
`manifest/minimax/MiniMax-M3-subscription`) und meldet innerhalb des
Kontingents strukturell `0`. Die Preiszahlen beschreiben daher die
**Größe** des Risikos, nicht eine Rechnung.

**Die Beobachtungsgrundlage** — die **echten** Zahlen aus dem
R25-Smoke-Test:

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

Der Maximalfall ist der Fall „jeder Arm verbraucht das Maximum und keiner
hat eine bekannte Usage" — also der **pessimistischste** Fall, den die
6 Arme überhaupt erreichen können. Er liegt **unter 0,03 USD**.

### Das Restrisiko

Oberhalb des Subscription-Kontingents ist das Risiko vom Kontoinhaber am
16.11.2026 ausdrücklich akzeptiert; es ist **nicht begrenzbar**
(`FLAT_RATE_GAP`). Die 0,01–0,02 USD sind eine **Größenangabe** auf Basis
der Preisliste, **keine** Zusicherung über dem Kontingent.

---

## 5. Das **präregistrierte** Protokoll

### 5.1 Die Gates — vorab festgelegt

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

### 5.2 Die Stop-Regeln — fail-closed

Der Lauf **stoppt sofort**, wenn eines der Ereignisse eintritt:

| # | Ereignis | Code |
|---|---|---|
| **S1** | ein Arm erreicht sein Request-Limit | `MCO_R27_PILOT_ARM_LIMIT_REACHED` |
| **S2** | ein Request wird abgeschnitten | `MCO_R27_PILOT_REQUEST_INTERRUPTED` |
| **S3** | ein Arm endet nicht sauber | `MCO_R27_PILOT_TECHNICALLY_INVALID` |
| **S4** | die Isolation bricht | `MCO_R27_PILOT_ISOLATION_BROKEN` |
| **S5** | ein Arm besteht die Qualität nicht | `MCO_R27_PILOT_QUALITY_FAILED` |
| **S6** | der Bypass-Arm komprimiert | `MCO_R27_PILOT_BYPASS_COMPRESSED` |

Die Regeln sehen **Zustände**, nie **Ergebnisse** — und **kein** Netzwerk.

### 5.3 Die Gates **vor** dem ersten Request

| # | Gate | Regel | Code |
|---|---|---|---|
| 1 | **Freigabe** | die menschliche E3-Freigabe liegt vor | `MCO_R27_RUN_APPROVAL_MISSING` |
| 2 | **Vorbedingungen** | V1–V3 sind erfüllt und bewiesen | `MCO_R27_RUN_READINESS_FAILED` |
| 3 | **Budget** | die Zahlen sind **eine** Zahlenmenge | `MCO_R27_RUN_BUDGET_INCONSISTENT` |
| 4 | **Host** | Version **und** Digest stehen im Register | `MCO_R27_RUN_OMP_NOT_QUALIFIED` |
| 5 | **Route** | Allowlist, Tailnet-Weg, Schlüssel | `MCO_R27_RUN_ENDPOINT_NOT_ALLOWED` / `…_TAILSCALE_UNVERIFIED` / `…_API_KEY_MISSING` |
| 6 | **Pfade** | Workspaces außen, Zustand daneben | `MCO_R27_RUN_WORKSPACE_INSIDE_REPOSITORY` / `…_STATE_INSIDE_WORKSPACE` |
| 7 | **Ledger** | das Ledger dieses Experiments ist **neu** | `MCO_R27_RUN_LEDGER_ALREADY_SPENT` |

### 5.4 Die Festlegungen des Protokolls

| Festlegung | Wert |
|---|---|
| **Modell** | **fest** — `manifest/minimax/MiniMax-M3-subscription` |
| **Reihenfolge** | **randomisiert** (Seed `mco-r27-live-smoke-v1`) und **balanciert**: 2 Slots beginnen mit dem Bypass-Arm, 1 mit dem MCO-Arm |
| **Workspaces** | **isoliert** — je Arm ein eigener, **außerhalb** des Repositorys |
| **Qualitätskriterien** | **unverändert** — die Einchluss- und Auswertungsregeln des R25, wortgleich |
| **Provider-Usage** | **vollständig** — jede Usage des Arms wird gemeldet; eine fehlende Usage wird **nie** geschätzt und lässt QG2 scheitern |
| **Stop-Regeln** | S1–S6, **fail-closed** (§ 5.2) |
| **Holdout** | **nicht** im Smoke-Test |

---

## 6. Der Lauf

```bash
node scripts/tk14-r27-runner.mjs \
  --omp "/work/mco-tk12-windows/.runtime/omp/18.22.0/omp.exe" \
  --root   "/work/mco-R27-workspaces/smoke" \
  --state  "/work/mco-R27-state/smoke/checkpoints" \
  --ledger "/work/mco-R27-ledger/smoke" \
  --output "/work/mco-R27-results/smoke.json" \
  --approved
```

| Pflicht | Wert |
|---|---|
| `--approved` | die **menschliche** E3-Freigabe — ohne die Flag startet der Lauf **nicht** |
| Workspace | **außerhalb** des Repositorys (`MCO_R27_RUN_WORKSPACE_INSIDE_REPOSITORY`) |
| Ledger und Checkpoints | **getrennt** vom Workspace (`MCO_R27_RUN_STATE_INSIDE_WORKSPACE`) |
| Pfade **paarweise disjunkt** | Workspace, Checkpoints, Ledger und Ergebnis in **getrennten** Verzeichnisbäumen (Preflight § 1) |
| Ergebnis | **atomar** geschrieben (`/work/mco-R27-results/smoke.json`) |
| Abbruch | kostet **keinen** abgeschlossenen Arm; `--resume` setzt **fort**, ohne etwas zu wiederholen |

**Nach dem Lauf** ist zu prüfen:

1. `smoke.json` liegt unter `…/results/` und ist **lesbar**.
2. `state.json` trägt **je Arm** einen Status.
3. Die Gates des R27 (`scripts/tk14-r27-protocol.mjs`) melden **0 von 3**
   Paaren verwertbar — oder, im Erfolgsfall, **3 von 3**.

---

## 7. Die Entscheidung

> **Freigabe erteilen** für: den **R27-Live-Smoke-Test** — 3 Slots, 6 Arme,
> **120 Requests** als **hartes Maximum**, ~59 erwartet, **~0,01–0,02 USD**
> Kosten, **~15 Minuten** Dauer, **0** Overhead — **unter** der Bedingung,
> dass V1–V3 aus § 2 vorher eingebaut und offline verifiziert sind.
> **Beides ist erfüllt und belegt.**
>
> **Freigabe nicht erteilen** für: die 2 880-Requests-Studie. Die ist der
> **Vorbau**, nicht der **Nachbau** dieses Pilotlaufs.
>
> **Nicht** beantragt: eine Änderung von `RELEASE_TRUST_BASIS`. Die bleibt
> `null`. Eine Produktfreigabe braucht zusätzlich die Linux- und macOS-
> Abnahme (`NOT_EXECUTED` seit R23).

---

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, kein
Provideraufruf. `RELEASE_TRUST_BASIS = null` bleibt unverändert.**
