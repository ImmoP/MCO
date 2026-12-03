# TK-14 / E3 Nr. 14 — Die autonome Replikation auf 18.22.0

**Datum:** 17.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `d794783d9f077ecb7a77698df0c1f232a1e14847`
**Plattform:** Windows x64, Node v24.18.0
**OMP-Host der Messung:** `omp/18.22.0`, SHA-256
`3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`
(versionierte Kopie `.runtime/omp/18.22.0/omp.exe`, byte-identisch)
**Route:** `http://100.64.0.10:2100/v1` (Tailscale-Gateway, Peer `node-alpha`,
aktiv)
**Modell auf der Leitung:** `minimax/MiniMax-M3-subscription`

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
Änderung der Kompressionsstrategie.**
Der Lauf hat **10 externe Requests** gegen die freigegebene Route gesendet:
**4** in Arm A und **6** in Arm B — **10 von 24** erlaubten Requests, **kein**
Refusal, **kein** Fallback, **kein** Redirect, **keine** zusätzliche
Provider-Probe.

---

## 1. Das Ergebnis in einem Satz

**Die Behandlung war isoliert — und beide Arme lösten die Aufgabe; der
Vergleich ist trotzdem technisch ungültig, weil ein Request des
Bypass-Arms vom Provider keine Usage gemeldet hat und sein Verbrauch
damit UNKNOWN bleibt.**

Die Klassifikation ist daher **Klasse 4 — technisch ungültiger Vergleich**
(`live-4-ungueltiger-vergleich`). Der Grund ist **nicht** die Behandlung:
sie war isoliert und im MCO-Arm nachweisbar angewandt (5 Kompressionen, 5
Store-Schreibvorgänge, 5 veröffentlichte Referenzen, **0** im Bypass-Arm).

Der Grund ist die **unvollständige Provider-Usage** in Arm A: Permit 2
(Purpose `agent-turn`) hat den Outcome `reserved` — der Host brach den
Request ab, bevor die Antwort eintraf. Für diesen Request meldete der
Provider **keine** Usage.

Die gemeldeten Summen sind damit **untere Schranken**, keine
Verbrauchszahlen: Arm A verbrauchte **mindestens** 17 687 Tokens, Arm B
**19 162**. Es wurde **nichts bereinigt**.

**Die Richtung ist damit die von E3 Nr. 12 nicht:** Arm B verbrauchte in
den **gemeldeten** Zahlen **mehr** Tokens als Arm A (19 162 gegen
17 687). Der gemessene Abstand ist **+1 475** Token. Weil die fehlende
Usage dem **Bypass**-Arm gehört, kann der **wahre** Abstand nur **kleiner**
sein als +1 475 — die Ersparnis ist damit **nicht belegt** und im Grenzfall
nicht vorhanden.

---

## 2. Die Freigabe und die Identität des Experiments

| Größe | Wert |
|---|---|
| Freigabetoken | `e3-2026-11-17-autonomous-live-replication-ab-2` |
| Freigabe-Digest (sha256) | `6c1d8d3cab3b66a6ee3514fa7d7c9a0720725ef2e8fcd3638cfefe60883b96b9` |
| Experiment-Identifier | `e3-2026-11-17-autonomous-live-replication-ab-2` |
| Ablage des persistenten Ledgers | `artifacts/tk14-e3-14/egress-ledger` |
| Limit **des Experiments** | **24** externe Requests |
| Limit **je Arm** | **12** externe Requests — **je Arm durchgesetzt** |
| Aufgabe | `tk14-r14-a-log-diagnosis` (R14 Task A) |
| Flag | `--no-skills`, symmetrisch über beide Arme |
| Freigabedokument | `docs/planning/external-approvals.md` § „Die vierzehnte E3-Freigabe vom 17.11.2026" |

Die Grenzen hängen an **einer** Freigabe und **einer**
Experimentidentität: das Ledger schreibt sie vor dem ersten Request als
Policy (`limit`, `armLimits`, `experimentId`, `approvalSha256`) auf die
Platte und weist jeden Prozess ab, der eine andere Policy vorlegt. Die
**verbrauchten** Ledgers von **E3 Nr. 11**
(`artifacts/tk14-r15/egress-ledger`), **E3 Nr. 12**
(`artifacts/tk14-e3-12/egress-ledger`) und **E3 Nr. 13**
(`artifacts/tk14-e3-13/egress-ledger`) wurden mit der E3-14-Identität
**abgewiesen** (`MCO_R11_EGRESS_LEDGER_MISMATCH`) — sie wurden **nicht**
weitergeschrieben.

---

## 3. Der Offline-Preflight: 21 von 21 Gates

Der Preflight (`scripts/tk14-e3-14-preflight.mjs`) läuft **vollständig
offline**: das Modell ist der lokale Mock, der Transport ist der
MCO-eigene, und **kein** Socket verlässt das Loopback-Interface. Er
erzeugt das **neue** persistente Budget der Freigabe und beweist jede
Grenze, die vor dem ersten externen Request gelten muss.

| # | Gate | Ergebnis |
|---|---|---|
| 1 | der qualifizierte Host ist vorhanden | **PASS** — `3987213b…d87569d7`, `omp/18.22.0` |
| 2 | die Runtime kann sich nicht selbst ersetzen | **PASS** — `update.auto = false`, `startup.checkUpdate = false` |
| 3 | die versionierte Kopie trägt den qualifizierten Digest | **PASS** — byte-identisch |
| 4 | die gepinnte Route deklariert ihre Capability | **PASS** — `reasoning: true` |
| 5 | der Host sondiert das deklarierte Modell nicht | **PASS** — 1 Anfrage, **0** Sonden |
| 6 | das Repository ist das genannte | **PASS** — Branch `feat/tk13-pi-adapter`, HEAD `d794783…` |
| 7 | das terminale Usage erfüllt den Host-Vertrag | **PASS** — der Host liest `usage.cost.total` ohne Ausnahme |
| 8 | das Gateway antwortet über das Tailnet | **PASS** — Peer `node-alpha` aktiv |
| 9 | das Ledger der vierzehnten Freigabe ist neu | **PASS** — 0 Permits, Policy der E3-14-Identität |
| 10 | die Ledgers der früheren Freigaben werden abgewiesen | **PASS** — alle drei `MCO_R11_EGRESS_LEDGER_MISMATCH` |
| 11 | das Arm-Budget ist zwölf | **PASS** — der 13. Request wird mit `MCO_R11_EGRESS_ARM_LIMIT_REACHED` verweigert, 12 Requests auf der Leitung |
| 12 | das Experiment-Budget ist vierundzwanzig | **PASS** — der 25. Request wird mit `MCO_R11_EGRESS_LIMIT_REACHED` verweigert, 24 Requests auf der Leitung |
| 13 | ein Request ohne Arm-Permit wird verweigert | **PASS** — `MCO_R11_EGRESS_ARM_NOT_IN_POLICY`, **0** Requests auf der Leitung |
| 14 | die Route außerhalb der Allowlist wird verweigert | **PASS** — `MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE`, **kein** Socket |
| 15 | kein Redirect wird verfolgt | **PASS** — der `302` endet als `MCO_R15_TRANSPORT_REQUEST_FAILED` |
| 16 | das Ledger nennt, was abgeschickt wurde | **PASS** — serviert = abgeschickt = erteilt, 1 = 1 = 1 |
| 17 | Runner und Provider tragen **eine** Identität | **PASS** — Limit 24, Arm-Limits 12/12, E3-14-Digest |
| 18 | die Behandlung ist isoliert | **PASS** — Bypass: 0 Kompressionen, 0 Marker, 0 Store-Dateien; MCO: Kompression, Store, Referenzen |
| 19 | ein kontaminierter Arm wird vor jedem externen Request verweigert | **PASS** — `MCO_R15_TREATMENT_CONTAMINATED`, **0** Permits |
| 20 | das Start-Gate des Live-Laufs ist offen | **PASS** |
| 21 | das Ledger der Freigabe bleibt leer | **PASS** — 0 Permits nach dem Preflight |

### 3.1 Der Native-Reproduktionslauf

Der zuvor betroffene native Hostpfad wurde **dreimal seriell** gegen
Loopback mit der qualifizierten Binary gefahren
(`artifacts/tk14-e3-14/native-reproduction.json`):

| Lauf | Host-Exit | Antwort | `usage.cost` lesbar | Requests gedeckt | `uncontrolled` | Aufgabe | Restore |
|---|---|---|---|---|---|---|---|
| 1 | **0** | vorhanden | **ja** (0) | 3/3 | **0** | **gelöst** | vollständig |
| 2 | **0** | vorhanden | **ja** (0) | 3/3 | **0** | **gelöst** | vollständig |
| 3 | **0** | vorhanden | **ja** (0) | 3/3 | **0** | **gelöst** | vollständig |

Lauf 2 trug **ein** Permit ohne Request (`reserved`): der Host gab den
Auftrag vor dem Absenden auf. Der Platz bleibt **verbraucht**, die Usage
bleibt **UNKNOWN**, und die Bilanz stimmt (3 serviert = 3 abgeschickt,
1 verbraucht ohne Anfrage, 0 unkontrolliert).

### 3.2 Die Gates des Repositorys

| Prüfung | Ergebnis |
|---|---|
| `npm run guard` | **PASS** — 5 Pakete, Toolchain 226 Dateien, CI-Matrix synchron |
| `npm run verify` | **PASS** — 107 Testdateien, 5 Pakete, **1644 Tests, 0 Fehler** |
| Native Hostintegration (`tk12-omp-host-integration.mjs`) | **PASS — OVERALL PASS** |
| Native Restore-Abnahme (`tk12-omp-native-restore.mjs`) | **PASS — 16 von 16**, 0 fail, 0 blocked |
| Multi-Original-Abnahme (`tk14-r8-native-multi-original.mjs`) | **PASS** — 5 Originale, 3 Referenzen, 1 Restore, 0 Mismatches |
| R18-Probing- und Egress-Regressionen (`test/tk14-r18-probe-and-egress.test.mjs`) | **PASS — 8 von 8** |
| Egress-Abdeckung (`tk14-r15-egress-coverage.mjs`) | **PASS — 10 von 10** |
| R15-A/B-Offline-Lauf (`tk14-r15-controlled-run.mjs`) | **PASS** — 3 Paare, isoliert, `uncontrolled: 0` |
| E3-13-Preflight-Tests | **PASS** — 5 von 5 |
| E3-12-Isolations- und Usage-Tests | **PASS** — 15 von 15 |

---

## 4. Die drei Defekte, die der Lauf aufgedeckt hat

Der Lauf war **nur** möglich, weil drei Defekte vorher behoben wurden. Alle
drei sind **reproduziert**, **behoben** und **durch Regressionstests
abgesichert** — und alle drei lagen **auf `HEAD`**, nicht in den
E3-14-Änderungen.

### 4.1 Der Terminal-Vertrag des Transports (der schwerwiegende)

**Befund:** Der Fehlerpfad des Transports lieferte ein Fehlerereignis,
dessen `error`-Member **kein gültiger Assistenten-Bot** war. OMP 18.22.0
liest das terminale Ereignis als die **finale Nachricht** der Anfrage —
mit `usage` und `usage.cost`. Der Host las deshalb ein fehlendes Feld und
**starb**:

```
undefined is not an object (evaluating 'e.usage.cost')
```

Das ist mit dem echten Host reproduziert worden (nativ, gegen Loopback):
der Host verließ sich mit **Exit-Code 1**, und der einzige Auftrag, der
je eine Fehlerbehandlung braucht, **konnte sie nicht ausführen**.

**Ursache:** `refusalEvent()` baute `error` als `{message, errorCode,
isError, stopReason}` — weder ein `Error` noch eine Nachricht.

**Korrektur:** Das `error`-Member ist jetzt die **vollständige
Assistentennachricht** des fehlgeschlagenen Auftrags: `role`, `content`,
`api`, `provider`, `model`, vollständige `usage` **mit `cost`**, `stopReason`
und `errorMessage`. Der Code der Verweigerung bleibt in `errorCode`.

**Zweite Korrektur:** Ein `throw` des Hosts **in** den Strom nach dem
terminalen Ereignis erzeugte einen **zweiten** Versuchseintrag und zählte
die Usage **doppelt** (24 statt 12 Token). Der Transport liefert jetzt
**genau ein** terminales Ereignis und **genau einen** Versuchseintrag je
Anfrage.

**Nachweis:** 3 neue Regressionstests in
`packages/mco-adapter-omp/test/tk15-benchmark-transport.test.mjs`; der
zweite ist gegen den ungepatchten Stand **rot** (er zählt die Usage
doppelt).

### 4.2 Der Mock der Multi-Original-Abnahme

**Befund:** Die Multi-Original-Abnahme schlug fehl und tat so, als wäre
die Wiederherstellung defekt: „the host exited with 1: Deadline exceeded",
0 Originale, 0 Referenzen, 0 Restores.

**Ursache:** Im Mock der Abnahme (`scripts/tk14-r8-native-multi-original.mjs`)
wurde im Zweig „das nächste Payload lesen" **nie eine `message` gebaut**.
`reply()` griff daher auf `undefined` zu, warf, und der Host wartete bis
zu seinem Zeitlimit (150 s) auf eine Antwort, die nie kam. Ein zweiter
Fehler: `restoreIndex` wurde nie inkrementiert, also hätte der Mock
dieselbe Referenz endlos wiederhergestellt.

**Korrektur:** Der Mock baut jetzt die Bash-Antwort
(`cat payload-<n>.txt`) und inkrementiert beide Zähler.

**Nachweis:** Die Abnahme läuft jetzt in **2,75 s** statt 155 s und ist
grün (5 Originale, 3 Referenzen, 1 Restore, 0 Mismatches, 13 Requests).
Drei Regressionstests in `test/tk14-r8-mock-contract.test.mjs` sind gegen
den ungepatchten Mock **rot** (Timeout nach 5 s).

### 4.3 Die Bindung des Live-Einstiegs

Der Live-Einstieg des R15-Harness nahm seine Grenzen aus der
Kommandozeile: eine fremde Freigabe, ein fremdes Ledger und ein
`--resume` eines einzelnen Arms waren möglich. Für diese Freigabe ist
das ausgeschlossen: `scripts/tk14-e3-14-live.mjs` verdrahtet die
Identität, das Ledger, die Grenzen (12/12/24) und das Artefakt, verlangt
den Preflight **dieser** Freigabe und verweigert `--resume`.

---

## 5. Die Verbrauchsbilanz

Rekonstruiert aus dem **persistenten Ledger** und den vom Provider
gemeldeten Usage-Werten. Ein nicht gemeldeter Wert bleibt **UNKNOWN** und
wird **nicht** geschätzt und **nicht** als `0` geführt.

| Größe | Arm A (`bypass`) | Arm B (`mco`) | Differenz |
|---|---|---|---|
| Externe Requests | **4** | **6** | +2 |
| davon mit gemeldeter Usage | **3** | **6** | +3 |
| davon **ohne** Usage (UNKNOWN) | **1** | **0** | −1 |
| Input-Token | 17 336 | 18 117 | +781 |
| Output-Token | 351 | 1 045 | +694 |
| Cache-Read-Token | 16 189 | 13 676 | −2 513 |
| Cache-Creation-Token | 0 | 0 | 0 |
| **Gesamttokens einschließlich Cache** | **17 687** *(untere Schranke)* | **19 162** | **+1 475** *(untere Schranke)* |
| Nicht gecachte Input-Token | 1 147 | 4 441 | +3 294 |
| Agenten-Turns | 3 | 6 | +3 |
| Werkzeugaufrufe | 3 (alle `bash`) | 10 (alle `bash`) | +7 |
| Wiederholte Dateizugriffe | 0 | 0 | 0 |
| Host-Kompaktierungen | 0 | 0 | 0 |
| Interne Hilfsaufrufe | 0 | 0 | 0 |
| Restore-Aufrufe | 0 | 0 | 0 |
| Latenz | 5 265 ms | 9 680 ms | +4 415 ms |
| Qualität | **gelöst** (8/8) | **gelöst** (8/8) | gleich |

**Die Gesamtsumme des Experiments:**

| Größe | Wert |
|---|---|
| Requests | **10** von 24 (Arm A 4/12, Arm B 6/12) |
| Verweigerungen | **0** |
| Requests ohne Usage | **1** (Arm A) |
| Input-Token | 35 453 |
| Output-Token | 1 396 |
| Cache-Read-Token | 29 865 |
| Cache-Creation-Token | 0 |
| **Gesamttokens (gemeldet)** | **36 849** — **untere Schranke**, ein Request ist unbilanziert |

### 5.1 Die Verbrauchsbilanz des Ledgers, Permit für Permit

| Permit | Arm | Purpose | Outcome | Status | Verbraucht | Usage |
|---:|:---:|---|---|---:|:---:|---|
| 0000 | A | `agent-turn` | `ok` | 200 | ja | 1 238 |
| 0001 | A | `agent-turn` | `ok` | 200 | ja | 1 344 |
| **0002** | **A** | `agent-turn` | **`reserved`** | — | **ja** | **keine — UNKNOWN** |
| 0003 | A | `agent-turn` | `ok` | 200 | ja | 15 105 |
| 0004 | B | `agent-turn` | `ok` | 200 | ja | 1 327 |
| 0005 | B | `agent-turn` | `ok` | 200 | ja | 2 221 |
| 0006 | B | `agent-turn` | `ok` | 200 | ja | 2 485 |
| 0007 | B | `agent-turn` | `ok` | 200 | ja | 3 620 |
| 0008 | B | `agent-turn` | `ok` | 200 | ja | 4 490 |
| 0009 | B | `agent-turn` | `ok` | 200 | ja | 5 019 |

### 5.2 Drei Vorbehalte, die den Zahlen beigegeben werden müssen

1. **Die Usage von Arm A ist unvollständig.** Permit 0002 hat den Outcome
   `reserved`: der Host hat den Request **abgebrochen**, bevor die Antwort
   eintraf (0 Byte Antwort, keine Usage). Der Permit bleibt **verbraucht** —
   der Slot wurde bei der Erteilung verbraucht. Ob der Provider diesen
   Request abgerechnet hat, ist **UNKNOWN**. Die Summe 17 687 ist deshalb
   eine **untere Schranke**, und der Abstand zwischen den Armen kann
   **nur kleiner** sein als 1 475 Token, niemals größer.

2. **Der Unterschied wird von der Turn-Anzahl getragen.** Arm A brauchte 3
   Turns und 3 Werkzeugaufrufe, Arm B 6 Turns und 10 Werkzeugaufrufe. Der
   MCO-Arm **las mehr** und **komprimierte mehr** (5 Kompressionen, 5
   Store-Schreibvorgänge, 5 Referenzen). Der Tokenunterschied misst die
   **Wirkung der Behandlung auf die ganze Schleife** — Behandlung **und**
   Modellverhalten in einem Wert. Ein einzelnes Paar kann beides nicht
   trennen.

3. **Der Provider-Cache trägt den größten Teil beider Summen** (16 189 von
   17 687 in Arm A, 13 676 von 19 162 in Arm B). Die **nicht gecachten**
   Input-Token liegen bei 1 147 gegen 4 441 — der Abstand fällt hier
   deutlich größer aus als in der Gesamtsumme.

---

## 6. Die Klassifikation

| Klasse | Bedeutung | Befund |
|---|---|---|
| 1 | gültiger autonomer A/B-Vergleich mit Einsparung | — |
| 2 | gültiger autonomer A/B-Vergleich ohne Einsparung | — |
| 3 | Qualitätsunterschied | — |
| **4** | **technisch ungültiger Vergleich** | **zutreffend** |

**Klasse 4 ist die zutreffende Klasse**, und sie hat hier **dieselbe
Ursache** wie in der zwölften Freigabe: ein Request ohne Provider-Usage.

**Unterschied zu E3 Nr. 12:** dort lag die Summe des Bypass-Arms (22 749)
**unter** der Summe des MCO-Arms (6 509) — die Richtung der Ersparnis war
erkennbar. Hier liegt die Summe des MCO-Arms (19 162) **über** der des
Bypass-Arms (17 687). Die positive Richtung der zwölften Freigabe ist
damit **nicht repliziert**.

**Der Befund ist ein explorativer Befund eines einzelnen Paares.** Er
trägt **keine** allgemeine Aussage über die Wirkung von MCO.

---

## 7. Der Vergleich von E3 Nr. 12, E3 Nr. 13 und E3 Nr. 14

| Größe | E3 Nr. 12 (16.11.2026) | E3 Nr. 13 (17.11.2026) | E3 Nr. 14 (17.11.2026) |
|---|---|---|---|
| Treatment isoliert | **ja** | **ja** (im Preflight, offline) | **ja** |
| Kontaminierter Arm verweigert | **ja**, vor jedem Request | **ja**, vor jedem Request | **ja**, vor jedem Request |
| Externe Requests | **8** (A: 6, B: 2) | **0** | **10** (A: 4, B: 6) |
| Requests mit Usage | **7** | **0** | **9** |
| Requests **ohne** Usage | **1** (Arm A) | **0** | **1** (Arm A) |
| Input-Token | 22 135 | **keine Messung** | 35 453 |
| Output-Token | 614 | **keine Messung** | 1 396 |
| Cache-Read-Token | 15 744 | **keine Messung** | 29 865 |
| Gesamttokens inkl. Cache | 22 749 *(untere Schranke)* / 6 509 | **keine Messung** | 17 687 *(untere Schranke)* / 19 162 |
| Nicht gecachte Input-Token | 6 391 *(untere Schranke)* / 4 714 | **keine Messung** | 1 147 *(untere Schranke)* / 4 441 |
| Agenten-Turns | 5 / 2 | **0** | 3 / 6 |
| Werkzeugaufrufe | 8 / 2 | **0** | 3 / 10 |
| Latenz | 13 008 ms / 5 994 ms | **keine Messung** | 5 265 ms / 9 680 ms |
| Qualität | gelöst (8/8) / gelöst (8/8) | **nicht geprüft** | gelöst (8/8) / gelöst (8/8) |
| Klassifikation | **4** (unvollständige Usage) | **4** (kein Paar) | **4** (unvollständige Usage) |
| Exakte Tokenänderung | **UNKNOWN** | **UNKNOWN** | **UNKNOWN** |
| Konservative Untergrenze | 16 240 Token (71,39 %) | **nicht berechenbar** | **−1 475 Token** (−8,34 %) |

**Was der Vergleich zeigt:** Die vierzehnte Freigabe hat **keine** Richtung
geliefert. Ihre gemessene Differenz ist **positiv** (+1 475 Token für den
MCO-Arm), und weil die einzige fehlende Usage dem **Bypass**-Arm gehört,
kann der wahre Wert nur **kleiner** sein. Die **untere Schranke** der
Ersparnis ist damit **negativ** (−1 475 Token, −8,34 %) — die Ersparnis
ist **nicht belegt**.

**Ausdrücklich nicht geschätzt:** Die fehlende Usage des einen Requests
wird **nicht** imputiert. Die 17 687 Token des Bypass-Arms bleiben eine
**untere Schranke**, und der Abstand von 1 475 Token bleibt eine **untere
Schranke** des Abstands.

**Die Vollständigkeit der Usage ist kein Zufall der Messung, sondern eine
Eigenschaft des Laufs:** sie ist der Grund, weshalb beide Freigaben in
**Klasse 4** fallen. Der E3-Nr.-12-Befund der unvollständigen Usage
**reproduziert sich damit unter einer anderen Runtime** — die Ursache ist
damit **nicht** die Host-Version 18.20.3, sondern das Verhalten des
Hosts, einen laufenden Request abzubrechen.

---

## 8. Die Entscheidung: GO/NO-GO für R14 Task B

### **NO-GO** für R14 Task B als Live-Wirksamkeitsmessung.

| # | Frage | Antwort |
|---|---|---|
| 1 | Ist die **Infrastruktur** für einen autonomen Live-Lauf bereit? | **JA** — 21 von 21 Preflight-Gates grün; drei Defekte behoben und abgesichert |
| 2 | Ist die **Wirkung von MCO** gemessen? | **NEIN** — die exakte Tokenänderung ist UNKNOWN, und die gemessene Differenz ist **positiv** |
| 3 | Darf unter dieser Freigabe **noch** gelaufen werden? | **NEIN** — die Freigabe deckt genau **ein** Paar; der Versuch ist beendet |
| 4 | Was ist für eine gültige Messung nötig? | Ein Lauf, in dem **kein** Request ohne Usage endet — der Host bricht derzeit einen Request ab, und **warum**, ist ungeklärt |
| 5 | Ist R14 **Task B** als nächstes autonomes Ziel freigegeben? | **NEIN** — solange die gültige Wirkungsmessung von Task A aussteht, wäre Task B eine zweite Messung auf unbewiesener Grundlage |

**Für die Offline-Arbeit an R14 Task B ändert sich nichts.** Der
R14-Plan (`docs/development/tk14-r14-autonomous-e2e-plan.md` §9.2) gibt die
Offline-Vorbereitung frei; die **Live-Auswertung** bleibt nach §9.1 NO-GO,
und Task B schließt sich dieser Sperre an, bis ein gültiger autonomer
Vergleich vorliegt.

### 8.1 Was der nächste Versuch zuerst klären muss

Der **Abbruch eines laufenden Requests** ist die offene Frage. Er trat
unter 18.20.3 (E3 Nr. 12) und unter 18.22.0 (E3 Nr. 14) auf — in beiden
Fällen im **Bypass**-Arm, in beiden Fällen bei einem Request mit
`outcome: reserved`.

Die belastbare Beobachtung ist: der Host **bricht den Stream ab**, und der
Transport **weiß es nicht** — der Permit bleibt `reserved`. Der
Wegweiser aus E3 Nr. 12 (`docs/development/tk14-r5-live-abort-diagnosis.md`)
nennt den Kandidaten: der **Thinking-Loop-Guard** des Hosts bricht mitten
in der Generierung ab. In diesem Lauf trug die Sitzung **keinen**
Thinking-Loop-Vermerk (`thinkingLoops: 0`), der Abbruch ist also **nicht**
derselbe Mechanismus.

---

## 9. Die verbleibenden Risiken

| # | Risiko | Bewertung | Gegenmaßlage |
|---|---|---|---|
| 1 | Der Host bricht einen laufenden Request ab; der Verbrauch bleibt UNKNOWN und der Vergleich ungültig. | **hoch — blockierend für jede Tokenaussage** | Der Abbruch muss **beobachtet** werden, nicht vermutet: der nächste Lauf muss den Abbruch mit einem Abbruchgrund belegen (Session-Eintrag, `retryRecovery`, `stopReason`), nicht nur mit `reserved`. |
| 2 | Der Unterschied wird von der **Turn-Anzahl** getragen (3 gegen 6). | **hoch** für jede Kausalitätsaussage | Ein einzelnes Paar trennt Behandlung und Modellstreung nicht; die Aussage bleibt ein **explorativer Befund**. |
| 3 | Der **Provider-Cache** trägt den größten Teil beider Summen. | **hoch** für jede Tokenaussage | Die nicht gecachten Tokens werden getrennt ausgewiesen; die Cache-Quote steht im Bericht. |
| 4 | Das **Zusatzkostenrisiko** oberhalb des Subscription-Kontingents. | **ausdrücklich akzeptiert** | MiniMax M3 trägt als einzige der geprüften Routen eine echte Preisliste. Die Abo-Route meldet strukturell `0`; die Kostenklasse bleibt `unverifiable_flat_rate`, `actual` bleibt unerreichbar (E1 fehlt), H-15 bleibt `unverified_no_actual_source`. |
| 5 | Die **Kapazitäts-Proben** des Hosts. | **behoben** | Die Capability-Deklaration (`reasoning: true`) schaltet die 7 Sonden je kaltem Agenten-Heim aus; gemessen **0** Sonden. |
| 6 | Die automatische Aktualisierung von OMP. | **behoben** | `update.auto` und `startup.checkUpdate` sind **gemessen** `false`; der Lauf fährt die versionierte Kopie. |

---

## 10. Die Änderungen dieses Auftrags

**Neu**

* `scripts/tk14-e3-14-preflight.mjs` — der Offline-Preflight der vierzehnten Freigabe: die 21 Gates, die Identitätsbindung, die neuen persistenten Budgets, die Repository-Bindung, der Terminal-Vertrag gegen den echten Host und der Tailscale-Nachweis.
* `scripts/tk14-e3-14-live.mjs` — der **Live-Einstieg** der Freigabe: Identität, Ledger, Grenzen und Artefakt sind verdrahtet, der Preflight dieser Freigabe ist Pflicht, `--resume` ist verboten.
* `test/tk14-e3-14-live-binding.test.mjs` — sechs Regressionstests der Bindung des Live-Einstiegs.
* `test/tk14-r8-mock-contract.test.mjs` — drei Regressionstests des Mock-Vertrags der Multi-Original-Abnahme.

**Geändert**

* `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` — das terminale Ereignis trägt die **vollständige** Assistentennachricht (mit `usage.cost`); ein Versuch wird **einmal** gezählt und **einmal** abgerechnet.
* `packages/mco-adapter-omp/test/tk15-benchmark-transport.test.mjs` — drei Regressionstests des Terminal-Vertrags.
* `scripts/tk14-r8-native-multi-original.mjs` — der Mock beantwortet den Zug des Hosts und zählt seine Schritte.
* `docs/planning/external-approvals.md` — die vierzehnte E3-Freigabe als eigener Eintrag; Kopfzeile, Stand, E3-Zeile und die Zeile „Jede Live-Aussage" nachgezogen.

**Unverändert:** Task-Fixtures, Modellparameter, Kompressionsstrategien, die
Referenz-, Session-, Authority- und TTL-Prüfungen, die Zeitlimits, die
globale OMP-Konfiguration, die installierte OMP-Binärdatei, die produktive
Release-Autorität.

**Die Artefakte des Laufs** (laufzeitbedingt, nicht committet):
`artifacts/tk14-e3-14/preflight.json` (der Preflight),
`artifacts/tk14-e3-14/controlled-run.json` (der Live-Lauf),
`artifacts/tk14-e3-14/live-evaluation.json` (die Auswertung) und
`artifacts/tk14-e3-14/egress-ledger/` (10 Permits, 0 Proben).

Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
Änderung an Kompressionsstrategien, keine Änderung an der OMP-Binary.
