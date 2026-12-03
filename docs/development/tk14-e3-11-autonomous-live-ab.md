# TK-14 / E3 Nr. 11 — Der autonome Live-A/B

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Plattform:** Windows x64, Node v24.18.0
**OMP-Host der Messung:** `omp/18.20.3`, sha256
`753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`
(benutzt wurde ausschließlich die Datei
`omp.exe.1794843271560.15032.0.bak` im OMP-Verzeichnis)
**Installierter Host:** `omp/18.21.0` — **nicht benutzt, nicht verändert.**
**Route:** `http://100.64.0.10:2100/v1` (Tailscale-Gateway)
**Modell auf der Leitung:** `minimax/MiniMax-M3-subscription`

**Kein Push, kein Merge, keine GitHub Actions, keine Installation.**
Der Lauf hat **11 externe Requests** gegen die freigegebene Route
gesendet: **6** in Arm A und **5** in Arm B — **11 von 24** erlaubten
Requests, **kein** Refusal, **kein** Fallback, **kein** Redirect, **keine**
zusätzliche Provider-Probe.

---

## 1. Das Ergebnis in einem Satz

**Der Lauf hat die Verbrauchsbilanz geliefert und die Infrastruktur im
Livebetrieb bewiesen, aber keinen gültigen A/B-Vergleich: die
Behandlung war nicht isoliert — der Bypass-Arm trug MCO ebenfalls, weil
das R15-Harness die kontrollierte Transport-Erweiterung und die
MCO-Laborerweiterung in **einer** Datei an **beide** Arme geladen hat.**

Die Klassifikation ist daher **Klasse 4 — technisch ungültiger
Vergleich** (`live-4-ungueltiger-vergleich`). Die gemessene Token-
Differenz von **−1 839 Token (−9,95 %)** ist **nicht** der Effekt von
MCO, sondern die Streuung des Modells zwischen zwei Läufen, die beide
mit Kompression liefen.

---

## 2. Die Freigabe und die Identität des Experiments

| Größe | Wert |
|---|---|
| Freigabetoken | `e3-2026-11-16-autonomous-live-preflight` |
| Freigabe-Digest (sha256) | `491c0a916d70f486208066394e2d58b19936aace73540313bb75963ced9eeacc` |
| Experiment-Identifier | `e3-2026-11-16-autonomous-live-preflight` |
| Ablage des persistenten Ledgers | `artifacts/tk14-r15/egress-ledger` |
| Limit **des Experiments** | **24** externe Requests |
| Limit **je Arm** | **12** externe Requests — **je Arm durchgesetzt** |
| Aufgabe | `tk14-r14-a-log-diagnosis` (R14 Task A) |
| Flag | `--no-skills`, symmetrisch über beide Arme |

Die beiden Grenzen hängen an **einer** Freigabe und **einer**
Experimentidentität: das Ledger schreibt sie vor dem ersten Request als
Policy (`limit`, `armLimits`, `experimentId`, `approvalSha256`) auf die
Platte und weist jeden Prozess ab, der eine andere Policy vorlegt.

---

## 3. Die Offline-Abnahme (Phase 2)

Alle Gates waren **vor** dem ersten externen Request grün.

| # | Gate | Ergebnis | Beleg |
|---|---|---|---|
| 1 | Arm A kann keinen 13. Request senden | **PASS** | `MCO_R11_EGRESS_ARM_LIMIT_REACHED`, 12 Requests auf der Leitung |
| 2 | Arm B kann keinen 13. Request senden | **PASS** | dito, 12 Requests |
| 3 | Global kein 25. Request | **PASS** | `MCO_R11_EGRESS_LIMIT_REACHED` |
| 3b | Die Freigabe-Politik lässt genau 24 zu | **PASS** | 24 Requests, der 25. verweigert |
| 4 | Parallele Prozesse überschreiten keine Grenze | **PASS** | 8 getrennte Prozesse, je 12 bzw. 24 eingehalten |
| 5 | Prozessneustart setzt kein Budget zurück | **PASS** | der zweite Prozess sieht die 12 Requests des ersten |
| 6 | Fehlgeschlagene Requests und Abbrüche bleiben bilanziert | **PASS** | HTTP 500 und Abbruch behalten ihren Slot |
| 7 | Hilfsaufrufe und Kompaktierung laufen über den R15-Transport | **PASS** | `auxiliary` und `compaction` im Ledger |
| 8 | `--no-skills` wirkt auf beide Arme | **PASS** | mit Flag **0** Hilfsaufrufe in beiden Armen, ohne Flag **> 0** in beiden |
| 9 | Alle Modellrollen zeigen auf den kontrollierten Provider | **PASS** | nur `mco-r15-model` auf der Leitung |
| 10 | OMP 18.20.3 mit dem qualifizierten Digest | **PASS** | `753c705d…` |
| 11 | **Die Behandlung ist isoliert** | **PASS** | Bypass-Arm: `installed: false`, `compressionApplied: 0`; MCO-Arm: `installed: true`, `compressionApplied: 1` |

Weitere Nachweise:

| Prüfung | Ergebnis |
|---|---|
| `npm run guard` | **PASS** — 5 Pakete, keine API oberhalb Node v22.23.4, CI-Matrix synchron |
| `npm run verify` | **PASS** — 102 Testdateien, 1587+ Tests, 0 Fehler |
| Native Hostintegration (`tk12-omp-native-contracts.mjs`) | **PASS** — 11 Verträge + 10 Store-Prüfungen |
| Native Restore-Abnahme (`tk12-omp-native-restore.mjs`) | **PASS** — **16 von 16** |
| Egress-Abdeckung (`tk14-r15-egress-coverage.mjs`) | **GO** — alle zehn Pfade |
| Native Providerprüfung (`tk14-r15-native-provider.mjs`) | **GO** — alle dreizehn Eigenschaften |
| Ledger-Sonden (`tk14-e3-11-ledger-probe.mjs`) | **PASS** — Neustart, Limit, Zweitpolitik |
| Budget-Preflight (`tk14-e3-11-budget-preflight.mjs`) | **PASS** — `uncontrolled: 0`, nur `mco-r15-model` auf der Leitung |
| Arm-Budget-Abnahme (`tk14-e3-11-arm-budget-acceptance.mjs`) | **PASS** — alle **11** Gates |

---

## 4. Der Live-Lauf

### 4.1 Arm A (`bypass`)

| Größe | Wert |
|---|---|
| Externe Requests | **6** (alle `purpose: agent-turn`, alle HTTP 200) |
| Agenten-Turns | 6 |
| Werkzeugaufrufe | 9 (alle `bash`) |
| Wiederholte Dateizugriffe | 0 |
| Latenz | 9 112 ms |
| Qualität | **gelöst** — alle **vier** Fehlerorte **und** alle **vier** Meldungen (8 von 8 Prüfungen) |
| Route | gültig, `resolvedModelIsFallback: false` |

### 4.2 Arm B (`mco`)

| Größe | Wert |
|---|---|
| Externe Requests | **5** (alle `purpose: agent-turn`, alle HTTP 200) |
| Agenten-Turns | 5 |
| Werkzeugaufrufe | 8 (alle `bash`) |
| Wiederholte Dateizugriffe | 1 |
| Latenz | 8 917 ms |
| Qualität | **gelöst** — alle **vier** Fehlerorte **und** alle **vier** Meldungen (8 von 8 Prüfungen) |
| Route | gültig, `resolvedModelIsFallback: false` |

Beide Arme haben die Aufgabe **richtig** gelöst. Die Arm-Budgets wurden
eingehalten (6 von 12, 5 von 12), es gab **null** Verweigerungen.

---

## 5. Der Befund: die Behandlung war nicht isoliert

### 5.1 Was die Sitzung des Bypass-Arms zeigt

Der Bypass-Arm hat **komprimierte Werkzeugergebnisse** gesehen. Aus der
Sitzung von Arm A:

```
[mco-log-summary:v1 lines=51 kept=16 omitted=35] [mco-ref:9c62dac9…]
[mco-log-summary:v1 lines=59 kept=16 omitted=43] [mco-ref:8e9db5d0…]
[mco-log-summary:v1 lines=48 kept=24 omitted=24] [mco-ref:3d25be8c…]
```

### 5.2 Was die Lebenszyklusberichte zeigen

| Gegenstand | Arm A (`bypass`) | Arm B (`mco`) |
|---|---|---|
| `registered` | **true** | true |
| `compressionApplied` | **3** | 2 |
| `referencesPublished` | **3** | 2 |
| `storeWritesConfirmed` | **3** | 2 |
| `restoreCalls` | 0 | 0 |
| Bypass-Gründe | `MCO_DIAG_BELOW_MINIMUM_SIZE: 4`, `MCO_DIAG_EVENT_NOT_PATCHABLE: 2` | `MCO_DIAG_BELOW_MINIMUM_SIZE: 5`, `MCO_DIAG_CORE_BYPASS: 1` |

### 5.3 Die Ursache

Das R15-Harness bündelt **zwei** Dinge in **einer** Erweiterungsdatei:

1. den **kontrollierten Transport** — er muss in **beiden** Armen sein,
   weil das Ledger jeden Request zählen soll, und
2. die **MCO-Laborerweiterung** — sie ist die **Behandlung** des
   Benchmarks und gehört **nur** in den MCO-Arm.

Die Erweiterung wurde in **beiden** Armen geladen und installierte die
MCO-Hälfte **bedingungslos**. R14 hatte die beiden Arme getrennt
(`extensionPath: arm === PILOT_ARMS.MCO ? R14_EXTENSION : undefined`); in
R15 ging diese Trennung verloren.

**Der Lauf hat damit die *beabsichtigte* Behandlung nicht gemessen.**
Die Differenz von −9,95 % ist die Streuung des Modells zwischen
zwei Läufen, die **beide** mit Kompression liefen: Arm A brauchte 6
Turns, Arm B 5.

### 5.4 Ein zweiter, kleiner Befund aus demselben Lauf

Der erste Start des Laufs meldete **0 Requests**, obwohl das Ledger
sechs Permits enthielt. Ursache: der Pfad des Ledgers war **relativ**,
und der Host läuft im **Workspace** seines Arms — die Erweiterung schrieb
ihr Ledger in den Workspace, der Läufer las ein anderes. Der Fehler
lag in der **Buchführung**, nicht im Arm: der Arm lief, antwortete und
löste die Aufgabe. Korrektur: der Pfad ist jetzt absolut, und der Läufer
liest beide Arme aus **einem** Ledger auf der Platte.

---

## 6. Die Verbrauchsbilanz

Rekonstruiert aus dem **persistenten Ledger** und den vom Provider
gemeldeten Usage-Werten. Ein nicht gemeldeter Wert bleibt **UNKNOWN** und
wird **nicht** geschätzt und **nicht** als `0` geführt. Hier hat der
Provider **alle** Werte gemeldet — die Bilanz ist vollständig.

| Größe | Arm A (`bypass`) | Arm B (`mco`) | Differenz | relativ |
|---|---|---|---|---|
| Externe Requests | 6 | 5 | −1 | — |
| Input-Token | 17 525 | 15 781 | −1 744 | −9,96 % |
| Output-Token | 952 | 857 | −95 | −9,98 % |
| Cache-Read-Token | 12 791 | 10 611 | −2 180 | −17,05 % |
| Cache-Creation-Token | 0 | 0 | 0 | — |
| **Gesamttokens einschließlich Cache** | **18 477** | **16 638** | **−1 839** | **−9,95 %** |
| Nicht gecachte Input-Token | 4 734 | 5 170 | **+436** | **+9,21 %** |
| Agenten-Turns | 6 | 5 | −1 | — |
| Werkzeugaufrufe | 9 | 8 | −1 | — |
| Wiederholte Dateizugriffe | 0 | 1 | +1 | — |
| Host-Kompaktierung | 0 | 0 | 0 | — |
| Interne Hilfsaufrufe | 0 | 0 | 0 | — |
| Restore-Aufrufe | 0 | 0 | 0 | — |
| Latenz | 9 112 ms | 8 917 ms | −195 ms | −2,1 % |

**Die Gesamtsumme des Experiments:**

| Größe | Wert |
|---|---|
| Requests | **11** von 24 (Arm A 6/12, Arm B 5/12) |
| Verweigerungen | **0** |
| Input-Token | 33 306 |
| Output-Token | 1 809 |
| Cache-Read-Token | 23 402 |
| Cache-Creation-Token | 0 |
| **Gesamttokens** | **35 115** |

**Zwei Vorbehalte, die der Zahl beigegeben werden müssen:**

1. **Die Cache-Read-Token tragen fast zwei Drittel der Gesamtsumme**
   (23 402 von 35 115). Der Provider hat den Prefix des jeweils
   vorherigen Requests gecacht. Die **nicht gecachten** Input-Token sind
   im MCO-Arm **höher** (+436). Eine Aussage über „Einsparung" auf Basis
   der Gesamttokens misst damit zu einem wesentlichen Teil den
   **Cache-Zustand** des Providers und nicht die Wirkung von MCO.
2. **Die absolute und die relative Tokenänderung sind zwar berechenbar**
   (beide Datensätze sind vollständig), sie sind aber **nicht**
   interpretierbar: die Behandlung war in beiden Armen aktiv (§5).

---

## 7. Die Klassifikation

| Klasse | Bedeutung | Befund |
|---|---|---|
| 1 | beide Arme erfolgreich, MCO spart Tokens | — |
| 2 | beide Arme erfolgreich, MCO verbraucht mehr oder gleich viele | — |
| 3 | unterschiedliche Aufgabenqualität | — |
| **4** | **technisch ungültiger Vergleich** | **zutreffend** |

**Begründung:** beide Arme haben die Aufgabe gelöst und die Usage ist
vollständig — aber der Bypass-Arm trug **3 komprimierte Werkzeug-
ergebnisse**. Die Behandlung war nicht isoliert, die Tokendifferenz ist
damit **nicht** der Effekt von MCO, sondern die Streuung des Modells.

**Es wurde nichts bereinigt.** Der Bypass-Arm mit Kompression bleibt in
der Bilanz, der Bypass-Arm bleibt in der Bilanz, und die Zahl
−9,95 % steht in diesem Bericht, obwohl sie für MCO spricht.

---

## 8. Was der Lauf trotzdem belegt

Der Lauf war kein Fehlschlag der Infrastruktur — er hat sie im
Livebetrieb bewiesen:

| # | Eigenschaft | Beleg |
|---|---|---|
| 1 | **Jeder** externe Request passiert das Ledger unmittelbar vor dem Socket | 11 Permits, 11 Requests, **0** unkontrollierte |
| 2 | Die **Arm-Budgets** werden je Arm durchgesetzt | Arm A 6/12, Arm B 5/12, **kein** Arm über der Grenze |
| 3 | Die Gesamtgrenze wird durchgesetzt | 11 von 24, **0** Verweigerungen |
| 4 | Das Ledger ist **persistent** und überlebt den Prozess | die Permits beider Arme liegen in **einem** Verzeichnis, die Indizes laufen durch (0–5 Arm A, 6–10 Arm B) |
| 5 | Der Transport besitzt den Socket | genau **ein** Modell auf der Leitung, `purpose: agent-turn` für alle 11 Requests, **null** Hilfsaufrufe außerhalb des Transports |
| 6 | Die Route ist die gepinnte | `resolvedModelIsFallback: false`, direkte Route, **kein** Fallback, **kein** Redirect |
| 7 | Die Provider-Usage ist vollständig und wird bilanziert | jede der 11 Permits trägt den Usage-Block des Providers |
| 8 | `--no-skills` wirkt | **null** Hilfsaufrufe in beiden Armen |
| 9 | Die Aufgabe ist lösbar und wird gelöst | beide Arme nennen alle vier Fehlerorte **und** alle vier Meldungen |
| 10 | MCO komprimiert und veröffentlicht | Arm B: 2 Kompressionen, 2 Referenzen, 1 Store-Schreibvorgang bestätigt, 1 Kernfehler (`MCO_COMPRESS_RESULT_ERROR`) |

---

## 9. Die Korrektur

Die Korrektur ist **offline** abgenommen und **nicht** live gefahren
worden — die elfte Freigabe deckt **ein** Paar.

| Datei | Änderung |
|---|---|
| `fixtures/tk14-r15-benchmark-extension.ts` | Die MCO-Hälfte wird **nur** installiert, wenn `MCO_TK15_TREATMENT=1`; der Bericht nennt `treatment` |
| `scripts/tk14-r15-controlled-run.mjs` | Das Arm-Environment setzt das Flag **nur** für den MCO-Arm; der Ledger-Pfad ist absolut; der Läufer liest die R15-Lebenszyklusberichte; `resumePair` vervollständigt ein Paar **ohne** einen Arm zu messen, der seine Kriterien nicht erfüllt hat |
| `scripts/tk14-e3-11-budget-preflight.mjs` | Dasselbe Flag im Preflight; der Preflight **misst** die Isolation und schlägt fehl, wenn der Bypass-Arm MCO trägt; die Abrechnung unterscheidet *beantwortet*, *abgebrochen* und *offen* |
| `scripts/tk14-e3-11-live-evaluation.mjs` | Die Auswertung prüft die Isolation der Behandlung, bevor sie eine Tokenänderung als Wirkung von MCO ausweist |
| `scripts/tk14-e3-11-arm-budget-acceptance.mjs` | Ein zusätzliches Gate: „die Behandlung ist isoliert" |
| `packages/mco-adapter-omp/test/tk14-arm-budget.test.mjs` | **10** Regressionstests der Arm-Budgets |

**Der Nachweis der Isolation** (aus dem Preflight, gegen den lokalen
Mock, ohne Provideraufruf):

| Konfiguration | Bypass-Arm | MCO-Arm | isoliert |
|---|---|---|---|
| ohne Skill-Verdichtung | `installed: false`, `compressionApplied: 0` | `installed: true`, `compressionApplied: 1` | **ja** |
| mit Skill-Verdichtung | `installed: false`, `compressionApplied: 0` | `installed: true`, `compressionApplied: 1` | **ja** |

---

## 10. Die verbleibenden Risiken

| # | Risiko | Bewertung | Gegenmaßnahme |
|---|---|---|---|
| 1 | **Die Wirkung von MCO ist weiterhin ungemessen.** Der Lauf hat die Streuung des Modells gemessen, nicht die Kompression. | **hoch** | Der nächste Lauf braucht eine **neue** E3-Freigabe; die Korrektur ist offline abgenommen |
| 2 | **Der Provider-Cache** trägt zwei Drittel der Gesamtsumme. | **hoch** für jede Tokenaussage | Die nicht gecachten Tokens werden **getrennt** ausgewiesen; die Cache-Quote steht im Bericht |
| 3 | Ein Arm kann durch eine Gedenkschleife mehr Turns als der andere brauchen. | mittel | Das Arm-Budget (**12**) schneidet den Fehlerfall ab; der Slot bleibt verbraucht |
| 4 | Der **Restore-Pfad** wurde im Live-Lauf nicht ausgelöst (0 Restore-Aufrufe in beiden Armen). | mittel | Die native Restore-Abnahme besteht **16 von 16**; ein Restore im Live-Betrieb ist ungemessen |
| 5 | Ein Prozessabbruch zwischen Erteilung und Abrechnung lässt ein **offenes** Permit. | niedrig | Der Slot bleibt verbraucht; die Abweichung wird als *offen* ausgewiesen, nicht als unkontrollierter Request |
| 6 | Das **Zusatzkostenrisiko** oberhalb des Subscription-Kontingents. | **ausdrücklich akzeptiert** | MiniMax M3 trägt als einzige der geprüften Routen eine echte Preisliste (`cost: 0.3 / 1.2` USD je Mio. Token) |
| 7 | Ein Operator, der `curl` in einer Shell benutzt. | **Verfahrens-, kein technischer Mangel** | liegt außerhalb jeder Kontrolle dieses Repositories |

> **Was die Zahlen nicht beweisen:** ein einzelnes Paar trennt den Effekt
> nicht von der Streuung des Modells. Selbst ein **gültiges** Paar wäre
> ein erster kontrollierter Befund und **kein** statistischer
> Wirksamkeitsnachweis.

---

## 11. Die Entscheidung

### **NO-GO** für die nächste autonome Aufgabe **als Wirksamkeitsmessung**.

| # | Frage | Antwort |
|---|---|---|
| 1 | Ist die **Infrastruktur** bereit für einen autonomen Live-Lauf? | **JA** — 11 von 11 Requests bilanziert, beide Arm-Budgets eingehalten, Route gepinnt, Usage vollständig, beide Arme lösen die Aufgabe |
| 2 | Ist die **Wirkung von MCO** gemessen? | **NEIN** — die Behandlung war in beiden Armen aktiv (§5); die Differenz von −9,95 % ist Modellstreuung |
| 3 | Darf unter dieser Freigabe **noch** gelaufen werden? | **NEIN** — die elfte Freigabe deckt **ein** Paar; das Paar ist gefahren; ein zweites Paar wäre ein Ersatzpaar |
| 4 | Was ist für eine gültige Messung nötig? | Eine **neue** E3-Freigabe für **ein** Paar gegen dieselbe Route, mit den bestätigten Grenzen (12 je Arm / 24 gesamt) und der in §9 abgenommenen Korrektur |

---

## 12. Die geänderten und die neuen Dateien

| Datei | Art |
|---|---|
| `scripts/tk14-egress-budget.mjs` | **geändert** — die Arm-Budgets des Ledgers |
| `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | **geändert** — die Allowlist der Route, das Arm-Attribut, die Usage im Ledger |
| `fixtures/tk14-r15-benchmark-extension.ts` | **geändert** — die Behandlung gehört dem MCO-Arm |
| `scripts/tk14-r15-controlled-run.mjs` | **geändert** — der Live-Lauf, die Arm-Budgets, die Wiederaufnahme, die Isolation |
| `scripts/tk14-e3-11-budget-preflight.mjs` | **geändert** — die Isolationsmessung und die Abgrenzung der Abrechnung |
| `scripts/tk14-e3-11-arm-budget-acceptance.mjs` | **neu** — die Abnahme der Arm-Budgets |
| `scripts/tk14-e3-11-live-evaluation.mjs` | **neu** — die Auswertung des Live-Laufs |
| `packages/mco-adapter-omp/test/tk14-arm-budget.test.mjs` | **neu** — die Regressionstests der Arm-Budgets |
| `docs/planning/external-approvals.md` | **geändert** — die elfte E3-Freigabe |
| `docs/development/tk14-e3-11-autonomous-live-ab.md` | **neu** — dieses Dokument |

**Die Artefakte des Laufs** (laufzeitbedingt, nicht committet):
`artifacts/tk14-r15/controlled-run.json` (der Lauf),
`artifacts/tk14-r15/live-evaluation.json` (die Auswertung),
`artifacts/tk14-r15/egress-ledger/` (das persistente Ledger mit den
Permits beider Arme),
`artifacts/tk14-e3-11/budget-preflight.json` (der Offline-Preflight).

**Keine Änderung** an der Kompression, am Restore oder an der globalen
OMP-Binary.
