# TK-14-R18 — Stabilität des autonomen Benchmarks

**Datum:** 17.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `6ed078c`
**Plattform:** Windows 11 Pro, 10.0.26200.9711 (x64), Node v24.18.0
**Runtime:** `omp/18.22.0`, sha256
`3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`
(Benchmark-Runtime: `.runtime/omp/18.22.0/omp.exe`, byte-identische Kopie)

**Kein Provideraufruf, kein Push, kein Merge, keine GitHub Actions,
keine Installation, keine Annahme einer neuen E3-Freigabe.**

---

## 1. Ergebnis in einem Satz

Die drei Offline-Blocker sind **belegt und beseitigt**: die
Capability-Sonden des Hosts sind über eine **wahrheitsgemäße**
Capability-Deklaration ausgeschaltet (65 → 24 Anfragen im R14-Lauf),
die Differenz `uncontrolled: -1` war **kein Egress-Leck**, sondern ein
**Zählerfehler** — die Rechnung verglich die Zahl der *servierten*
Anfragen mit der Zahl der *erteilten* Permits und nicht mit der Zahl der
*abgegangenen* —, und die Flakiness der Multi-Original-Abnahme war ein
**Harness-Fehler**: die Meta-Prüfung hing von einer Reihenfolge ab, die
der Host nicht garantiert.

**Die Entscheidung am Ende dieses Dokuments (§7): GO für einen neuen
autonomen Live-Test — unter den in §7 genannten Auflagen und mit den
Obergrenzen aus §6.**

---

## 2. Die Thinking-Capability-Probes

### 2.1 Was sie auslösen

Seit **OMP 18.21.0** kennt der Host die *thinking capability* eines
Modells. Ein Modell, dessen Deklaration **nichts** über Reasoning sagt,
wird **vor** dem ersten Agentenzug gesondet: eine Frage **ohne
Werkzeugpalette**, einmal je Kandidaten-`reasoning_effort`.

Die Bedingung steht im gebündelten JavaScript von `omp/18.22.0`
(`packages/catalog/src/model-thinking.ts`):

```js
// e = die Modelldefinition, c = eine ausdrückliche Effort-Liste
if (e.reasoning === false && !li(e, r) && (a.unverified !== true || c !== undefined)) {
  return;                                 // kein Reasoning — und keine Sonde
}
const d = !li(e, r) && c === undefined;    // das Modell deklariert kein Reasoning
if (d) {
  if ((e.kind ?? "chat") !== "chat" || !A && a.unverified !== true) return;
  return { mode: ..., efforts: ct, unverified: true };   // -> der Host sondiert
}
```

`li(e, r)` ist genau dann wahr, wenn das Modell `reasoning: true`
deklariert. Die Sonde läuft also **nur** bei einem Modell, das **gar
nichts** deklariert.

### 2.2 Gemessen

Jeder Lauf gegen ein **frisches** Agenten-Heim und einen lokalen
HTTP-Mock (`test/tk14-r18-probe-and-egress.test.mjs`):

| Modelldefinition | Anfragen | Sonden | Efforts der Sonden |
|---|---|---|---|
| **ohne Angabe** | 8 | **7** | `high`, `minimal`, `low`, `medium`, `xhigh`, `max`, **ohne** |
| `reasoning: false` | 1 | **0** | — |
| `reasoning: true` | 1 | **0** | — |
| `reasoning: true` + `compat.supportsReasoningEffort: true` | 1 | **0** | — |

Zwei frische Agenten-Heims verhalten sich **identisch** (0 Sonden in
beiden) — die Probe hängt am Cache des Modells, nicht am Heim.

Zum Vergleich: **OMP 18.20.2** kennt das Feature nicht — 0 Sonden, auch
ohne Deklaration.

### 2.3 Warum der R14-Benchmark von 24 auf 65 Anfragen anstieg

Gemessen am R14-A/B (6 Arme, gleiche Aufgabe, gleiche Werkzeuge):

| Größe | 18.20.2 | 18.22.0 **vor** der Deklaration | 18.22.0 **nach** der Deklaration |
|---|---|---|---|
| Provider-Anfragen | 24 | **65** | **24** |
| Ausgabe-Token | 960 | 2 600 | **960** |
| Eingabe-Token | 121 068 | 111 364 | 121 164 |
| Werkzeugaufrufe | 16 | 16 | 16 |

**65 − 24 = 41 zusätzliche Anfragen.** Jeder Arm bekam seine eigenen
**sieben** Sonden (gemessen, Abschnitt 2.2), weil jeder Arm ein
**eigenes, frisches** Agenten-Heim hat — der Capability-Cache des Hosts
(`thinking_capability` in der `models.db`) liegt pro Heim. Die
gemessene Differenz von **41** liegt **eine** Anfrage unter den
**42** Sonden der sechs Arme; welche der 42 Sonden der Host in einem
Arm nicht stellte, ist **nicht gemessen** und wird hier **nicht**
behauptet.

Die **Differenz zwischen den Armen** blieb erhalten (beide Arme
erhielten dieselben Sonden); das **absolute** Tokenmaß war zwischen
18.20.3 und 18.22.0 nicht vergleichbar. **Nach** der Deklaration sind
beide Größen wieder identisch mit der 18.20.2-Baseline.

### 2.4 Die Deklaration — wahrheitsgemäß

`scripts/tk14-model-capability.mjs` ist die einzige Stelle, die die
Fähigkeit eines Modells benennt. Sie wird **nicht** benutzt, um
Anfragen zu sparen, sondern um eine **gemessene oder dokumentierte**
Tatsache zu deklarieren:

| Modell | Fähigkeit | Beleg |
|---|---|---|
| `mco-r14/r14-bypass`, `mco-r15/mco-r15-model`, alle lokalen Fixture-Modelle | `reasoning: false` | Die Skript-Mocks antworten aus einem Skript, erzeugen **keine** Reasoning-Token und melden eine Usage ohne Reasoning-Details. |
| `manifest/minimax/MiniMax-M3-subscription` | `reasoning: true` | OMPs **eigener Katalog** deklariert `"minimax-m3": { …, reasoning: true }`; die lokale Provider-Konfiguration desselben Gateways deklariert die `auto`-Route mit `reasoning: true` und `compat.supportsReasoningEffort: true`. |

**Die Deklaration ist damit nicht spekulativ.** Eine falsche Angabe wäre
auch nicht harmlos: `reasoning: false` auf einem denkenden Modell
unterdrückte dessen Reasoning **stillschweigend**, `reasoning: true` auf
einem nicht denkenden Modell ließe den Host ein `reasoning_effort`
schicken, das die Route nicht versteht.

Jeder Harness, der ein Modell deklariert, deklariert es jetzt über
`reasoningDeclaration(...)` (13 Harness) oder ausdrücklich
(`reasoning: false`, 4 Harness). Der R15-Transport registriert sein
Modell bereits seit R15 mit `reasoning: false` — es war also **nur** der
Weg über `models.yml`, der die Sonden auslöste.

### 2.5 Ergebnis

**Keine unerklärten Capability-Probes.** Der Zähler ist null, weil die
Deklaration die Sonde **abschaltet** — nicht weil sie unterdrückt oder
weggezählt wird.

---

## 3. `uncontrolled: -1`

### 3.1 Reproduktion

| Lauf | Ergebnis |
|---|---|
| R17-Stand, 18.22.0 | `mock 23, ledger 24, uncontrolled -1` |
| R17-Stand, 18.20.2 | `mock 23, ledger 24, uncontrolled -1` |
| **unveränderter Baum** (`git stash`), 18.20.2 | `mock 23, ledger 24, uncontrolled -1` |

Der Befund ist **vorbestehend** und von der Runtime unabhängig.

### 3.2 Die getrennten Zählungen

Das Ledger der betroffenen Läufe enthielt **sechs** Permits: fünf mit
`outcome: ok` und **eines** mit `outcome: reserved` — ein Permit, das
genommen, aber **nie abgerechnet** wurde. Der Mock hatte **23**
Anfragen serviert.

| Zählung | Wert | Quelle |
|---|---|---|
| vom Provider-Transport erzeugte Requests | 24 | die 24 Einträge des Ledger-Berichts |
| tatsächlich beim Mock eingegangen | 23 | der Mock selbst |
| vergebene Ledger-Permits | 24 | 6 Dateien im Ledger (des Laplace), 24 über drei Läufe |
| erfolgreiche Streams | 23 | `outcome: ok` |
| abgebrochene Streams | 1 | `outcome: reserved` (nie abgerechnet) |

### 3.3 Die Ursache

**Zwei Fehler, nicht einer.**

**(a) Der Transport rechnet einen verwaisten Permit nicht ab.** Der Host
kann den Stream aufgeben, während der Transport auf sein Permit wartet.
Der Generator wird geschlossen, die `await ledger.reserve(...)` läuft nie
zurück, und der Permit bleibt `reserved` — **unendlich**, bis ein
späterer Prozess ihn sieht.

Belegt in `artifacts/tk14-r18/abandon-check.mjs`: ein Generator, der
vor dem ersten Ereignis geschlossen wird, hinterlässt
`permit 0000.json {"outcome":"reserved"}`, **ohne** Eintrag in
`state.attempts`.

**(b) Die Rechnung verglich zwei verschiedene Größen.**

```js
const uncontrolled = mockRequests - ledgerReport.requests;
```

`mockRequests` = **serviert**, `ledgerReport.requests` = **erteilt**
(einschließlich der Permits, deren Anfrage nie abging). Für ein
aufgegebenes Permit ist die Differenz **negativ** — und die Zahl war
nie eine Aussage über unkontrollierten Egress.

**Es war kein Egress-Leck.** Belegt: in jedem betroffenen Lauf war
`ledger ≥ mock`, es gab **keine** Anfrage, die der Mock serviert hat,
ohne dass der Transport sie abgeschickt hätte.

### 3.4 Die Korrektur

**Im Transport** (`packages/mco-adapter-omp/src/tk15-benchmark-transport.js`):

* Der Einstieg und die Ausführung sind getrennt. Der Einstieg besitzt
  die **Settlement** des Aufrufs und schließt sie in einem `finally`:
  ein Aufgeben des Aufrufs wird als **`abandoned`** abgerechnet und
  **benannt** (`state.abandoned` mit Zweck, Arm und Digest des
  Körpers — nie dem Körper selbst).
* Jeder Versuch trägt das Feld **`dispatched`**: es steht auf `true`,
  **unmittelbar vor** dem Socket. Das ist die Zahl der Anfragen, die
  die Maschine **verlassen** haben.
* Der Ledger schreibt `dispatched` in den Permit-Eintrag.

**Im Ledger** (`scripts/tk14-egress-budget.mjs`): der Bericht nennt
zusätzlich `dispatched` (die Anfragen, die abgingen) und `outstanding`
(die Permits, die noch `reserved` sind).

**In der Rechnung** (`scripts/tk14-r15-controlled-run.mjs`):

```js
const dispatched = ledgerReport.dispatched ?? 0;
const spentWithoutRequest = ledgerReport.requests - dispatched;
const uncontrolled = mockRequests - dispatched;
```

* `uncontrolled` ist jetzt die Zahl der **servierten** Anfragen, die der
  Transport **nicht** abgeschickt hat — das ist die einzige Zahl, die
  nicht null sein darf.
* `spentWithoutRequest` ist die Zahl der **erteilten Permits ohne
  Anfrage** — ein verbrauchter Platz, aber **kein** Egress.
* Eine **negative** Differenz ist kein Leck, sondern eine **fehlgeschlagene**
  Anfrage nach dem Absenden; sie steht unter ihrem eigenen Namen
  (`failedAfterDispatch`) und wird **nicht** auf null begrenzt, sondern
  benannt.

**Ergebnis:** `uncontrolled: 0`, `spentWithoutRequest: 1`,
`outstanding: 0` — Ledger, Transport und Mock stimmen überein.

---

## 4. Die Multi-Original-Flakiness

### 4.1 Produkt- oder Harness-Fehler?

**Harness-Fehler.** Die sachlichen Prüfungen der Abnahme bestanden in
**jedem** Lauf:

* mehrere Originale in einem Store,
* jede Referenz löst **ihr** eigenes Original auf,
* jeder Restore liefert **seine** Originalbytes.

Der Fehler lag in der **Meta-Prüfung** „the positional comparison would
have rejected this healthy store“. Sie behauptet, dass der **veraltete,
positionsgebundene** Vergleich diese gesunde Ablage **abgelehnt** hätte,
und prüft das an **einer** Stelle:

```js
const positionalPass = firstRestoreText !== null && firstRestoreText === stored[0];
```

`stored[0]` ist der **erste Eintrag der Store-Datei**; `firstRestoreText`
ist die **erste** Restore-Antwort. Ob die beiden übereinstimmen, hängt
davon ab, **in welcher Reihenfolge** der Host die Werkzeugergebnisse
zurückgibt — und die garantiert er nicht.

Gemessen vor der Korrektur (je sechs Läufe):

| Runtime | bestanden | fehlgeschlagen |
|---|---|---|
| 18.20.2 (zuvor qualifiziert) | 4 | 2 |
| 18.22.0 | 3 | 3 |

In **jedem** Fehlschlag war **nur** die Meta-Prüfung rot.

### 4.2 Die Korrektur

Der Mock stellt die Reihenfolge jetzt **selbst** her: er stellt die
Referenzen in der **umgekehrten** Reihenfolge des Erscheinens wieder
her. Die Meta-Prüfung vergleicht entsprechend gegen die Originalliste in
der Reihenfolge des **Erscheinens**.

Damit ist die Aussage **deterministisch**: die beiden Listen
unterscheiden sich, sobald es mehr als einen Restore und distinkte
Originale gibt — und die **Reihenfolge der Werkzeugergebnisse des Hosts
ist gleichgültig**, weil die Garantie aus zwei Listen ** desselben
Laufs** abgeleitet wird.

**Unverändert:** die Referenz-, Session-, Authority- und TTL-Prüfungen,
die Zeitlimits, die Aufgaben-Fixtures, die Kompressionsstrategie und die
Prüfungen 1–3.

### 4.3 Ergebnis

**Sechs unabhängige Stapel von je 20 nativen Durchläufen auf OMP
18.22.0: 20/20 in jedem Stapel, 0 unerklärte Fehler** — dazu ein Stapel
von sechs Läufen: **6/6 bestanden**, also **126 Läufe** ohne
unerklärten Fehler. Jeder Lauf ist ein eigener Prozess mit eigenem
Agenten-Heim, eigenem Store und eigenem Mock. Vor der Korrektur waren
es 3/6 (18.22.0) und 4/6 (18.20.2).

---

## 5. Der vollständige autonome Offline-A/B-Lauf

`node scripts/tk14-r15-controlled-run.mjs --omp .runtime/omp/18.22.0/omp.exe`

| # | Anforderung | Umsetzung | Nachweis |
|---|---|---|---|
| 1 | OMP 18.22.0 | versionierte Kopie, Digest geprüft | `scripts/tk14-r17-runtime-guard.mjs` |
| 2 | ausschließlich lokale Mocks | Loopback-Mock, `assertLoopbackUrl` | `route: http://127.0.0.1/…` |
| 3 | R14 Task A | `R14_TASK_IDS` des R15-Laufs | 3 Paare |
| 4 | Arm A ohne MCO | `MCO_TK15_TREATMENT: '0'` | `mcoCode: MCO_R15_TREATMENT_NOT_ENABLED` |
| 5 | Arm B mit MCO | `MCO_TK15_TREATMENT: '1'` | Kompression, Store, Referenzen |
| 6 | `--no-skills` in beiden Armen | eine Argumentliste für beide | `scripts/tk14-r15-controlled-run.mjs` |
| 7 | R15-Transport in **beiden** Armen | die Registrierung hängt an der Behandlung, nicht am Arm | beide Arme: `transportGranted > 0` |
| 8 | **Persistentes** Experiment- und Arm-Budget | Ledger auf der Platte; `armLimits: {A: 12, B: 12}`, `experimentLimit: 24` | `MCO_TK15_ARM_LIMITS`, `MCO_TK15_EXPERIMENT_ID` |
| 9 | Identische Modellroute und Modellrollen | beide Arme: `mco-r15/mco-r15-model` | `models: { "mco-r15-model": n }` in beiden Armen |
| 10 | Unveränderte Qualitätschecker | `checkTaskQuality` aus `tk14-r14-task-fixtures.mjs` | unverändert |

### 5.1 Die Belege des Laufs

```
ok=true  code=null  mode=offline  pairs=3
accounting: mockRequests 22, ledgerRequests 23, uncontrolled 0
isolated: true
```

* **Behandlung isoliert:** `isolation.isolated === true` über alle drei
  Paare; der Bypass-Arm trägt **kein** MCO, der MCO-Arm komprimiert,
  schreibt und veröffentlicht.
* **Alle Requests budgetiert:** `uncontrolled: 0` — jede Anfrage, die
  der Mock serviert hat, wurde vom Transport abgeschickt und stand auf
  dem Ledger. `spentWithoutRequest: 1` — **ein** Permit wurde erteilt,
  dessen Anfrage der Host **vor** dem Absenden aufgegeben hat. Dieser
  Platz bleibt verbraucht (das Budget ist konservativ), und er ist
  **benannt**.
* **Vollständige Bilanz:** Ledger (23 erteilte Permits) = Transport
  (22 abgeschickt + 1 aufgegeben) = Mock (22 serviert). Keine
  unbekannten Zusatzaufrufe.
* **Restore- und Kompressionsdiagnose:** die Diagnose des MCO-Arms
  zählt `compressionApplied`, `storeWritesConfirmed`, `referencesPublished`
  und `restoreSuccesses` — unverändert die des Produkts.

### 5.2 Die Requestzahl pro Arm

| Größe | Wert |
|---|---|
| Anfragen je Arm (gemessen, ohne Skills) | **4** |
| Anfragen je Arm (Budget) | **12** |
| Anfragen je Experiment (gemessen, 3 Paare) | **22 serviert / 23 permits** |
| Anfragen je Experiment (Budget) | **24** |

---

## 6. Empfohlene harte Request-Obergrenzen

| Kontext | Grenze | Begründung |
|---|---|---|
| **Offline-A/B** (dieser Lauf, `--no-skills`) | **12 je Arm, 24 je Experiment** | 3× der gemessenen 4 je Arm; bindet nur, wenn der Lauf sein Skript verlässt |
| **Live-A/B** (mit Skills, E3-13) | **12 je Arm, 24 je Experiment** | unverändert die Auflagen der 13. E3-Freigabe; **die Sonde muss vorher ausgeschlossen sein** (siehe §7) |
| **Live-A/B mit deklarierter Capability** | **12 je Arm, 24 je Experiment** | dieselben Grenzen — **und** die Deklaration muss gesetzt sein, sonst sind 7 Sonden je Arm schon 14 der 24 Anfragen |

**Die harte Grenze, die für den Live-Test gilt, ist 12 je Arm.** Bei
deklarierter Capability verbraucht ein Arm 4 Anfragen; die Grenze ist
also dreifach. Ohne Deklaration sind die 7 Sonden **14 von 24** — das
Budget wäre erschöpft, bevor die Aufgabe läuft.

---

## 7. GO / NO-GO für einen neuen autonomen Live-Test

### **GO** — unter diesen Auflagen

1. **Die Capability-Deklaration ist gesetzt.** Die Live-Route
   `manifest/minimax/MiniMax-M3-subscription` trägt `reasoning: true`
   (Abschnitt 2.4). Ohne die Deklaration wären die 7 Sonden je Arm
   **14 der 24** Anfragen der Freigabe.
2. **Die Runtime ist die versionierte Kopie** `.runtime/omp/18.22.0/omp.exe`,
   und ihr Digest wird **vor** dem Lauf geprüft
   (`scripts/tk14-r17-runtime-guard.mjs`).
3. **Die Buchhaltung ist die korrigierte**: `uncontrolled` ist die Zahl
   der servierten Anfragen **ohne** einen Absendevorgang. Der
   Start-Gate verweigert, sobald sie ungleich null ist.
4. **Das Budget ist 12 je Arm und 24 je Experiment**, persistent auf der
   Platte, und es wird **vor** dem Lauf festgelegt.
5. **Es wird eine eigene E3-Freigabe für den Live-Test geben.** Diese
   Abnahme nimmt **keine** an.

### Was die Entscheidung nicht behauptet

Sie behauptet nicht, dass ein Live-Test **durchläuft**: der Live-Test
braucht eine Route, ein Modell und eine Freigabe, die **nicht** Teil
dieses Auftrags sind. Sie behauptet, dass die **Hemmungen** des Laufs
gemessen, beseitigt und benannt sind und dass der Start-Gate die
verbleibenden Wege schließt.

### Der verbleibende Vorbehalt

Die **Live-Route** ist seit dem 16.11.2026 **ungeprüft**: der lokale
Provider-Vertrag belegt `reasoning: true` für MiniMax-M3 aus OMPs eigenem
Katalog und aus der lokalen Konfiguration, aber **kein** Live-Request
wurde in diesem Auftrag gestellt. Ein Live-Test muss die Deklaration
zuerst **beobachten**: der erste Lauf zählt die Anfragen und weist
einen Unterschied zwischen 4 (erwartet) und 11 (mit Sonde) **sofort**
aus.

---

## 8. Regressionen

| # | Regression | Kommando | Ergebnis |
|---|---|---|---|
| 1 | `guard` | `npm run guard` | **PASS** — deps OK, toolchain OK (222 Dateien), CI-Matrix in Sync |
| 2 | `verify` | `npm run verify` | **PASS** — 105 Testdateien, 5 Pakete, **1632 Tests, 0 failed** (vorher 104/1624) |
| 3 | Native Hostintegration | `tk12-omp-host-integration.mjs` | **PASS — 18/18** |
| 4 | Native Restore | `tk12-omp-native-restore.mjs` | **PASS — 16/16**, 0 fail, 0 blocked |
| 5 | Multi-Original-Abnahme | `tk14-r8-native-multi-original.mjs` | **PASS — 6 × 20 unabhängige Läufe, je 20/20**, 0 unerklärte Fehler |
| 6 | R13-Regressionen | `tk14-r13-reproducibility.mjs` | **PASS** — 0 Provideraufrufe |
| 7 | R14-A/B-Mock | `tk14-r14-autonomous.mjs` | **PASS** — 3 Paare, isoliert, 24 Anfragen, 960 Ausgabe-Token |
| 8 | R15-A/B-Mock | `tk14-r15-controlled-run.mjs` | **PASS** — `ok: true`, `uncontrolled: 0` (vorher `MCO_R15_UNCONTROLLED_REQUEST`) |
| 9 | R15-Egress-Abdeckung | `tk14-r15-egress-coverage.mjs` | **PASS — 10/10** |
| 10 | E3-12-Isolation | `tk14-e3-12-isolation-preflight.mjs` | **PASS** |
| 11 | E3-12-Sicherheit | `tk14-e3-12-safety-preflight.mjs` | **PASS** |
| 12 | E3-13-Offline-Preflight | `tk14-e3-13-preflight.mjs` | **PASS — 11/11 Tore** |
| 13 | Native Providerregistrierung | `tk14-r15-native-provider.mjs` | **GO** — Transport gerufen, Abbruchsignal und Usage beobachtet |
| 14 | Neue Probing- und Egress-Tests | `test/tk14-r18-probe-and-egress.test.mjs` | **PASS — 8/8** |
| 15 | Transport-Einheit | `tk15-benchmark-transport.test.mjs` | **PASS — 13/13** |

**Die beiden roten Punkte des R17-Berichts (der R15-A/B-Lauf und die
Flakiness der Multi-Original-Abnahme) sind grün.**

---

## 9. Änderungen

**Neu**

* `scripts/tk14-model-capability.mjs` — die **Capability** jedes Modells
  dieses Repositorys, mit ihrem Beleg.
* `test/tk14-r18-probe-and-egress.test.mjs` — 8 Tests: die Sonde, ihre
  Vermeidung, zwei frische Heims, der Aufgegebene-Aufruf, die Bilanz.

**Geändert**

* `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` — die
  Settlement des Aufrufs, das `finally` des Einstiegs, das Feld
  `dispatched`, das Ergebnis `abandoned`.
* `scripts/tk14-egress-budget.mjs` — der Ledger schreibt `dispatched`
  und nennt `dispatched` und `outstanding`.
* `scripts/tk14-r15-controlled-run.mjs` — die **Bilanz** (serviert ↔
  abgeschickt ↔ erteilt), die **Arm-Budgets** des Offline-Laufs
  (12/12, 24) und die Identität des Experiments.
* `scripts/tk14-r8-native-multi-original.mjs` — der Mock stellt die
  Referenzen in umgekehrter Reihenfolge wieder her; die Meta-Prüfung
  vergleicht gegen die Reihenfolge des Erscheinens.
* 13 Harness — die **Capability-Deklaration** des Modells.
* 4 Harness — die Deklaration ausdrücklich (`reasoning: false`).

**Nicht geändert:** Task-Fixtures, Modellparameter, Kompressionsstrategien,
die Referenz-, Session-, Authority- und TTL-Prüfungen, die Zeitlimits,
die globale OMP-Konfiguration, die installierte OMP-Binärdatei, die
produktive Release-Autorität.
