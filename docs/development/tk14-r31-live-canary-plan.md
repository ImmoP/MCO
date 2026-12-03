# TK-14 / R31 — Kontrollierter Live-Canary vor dem A/B/C/D-Hauptbenchmark

**Datum:** 19.11.2026
**Basis:** `bc34758c37a65121625133896c203bc5139e451c` + Arbeitskopie
`/work/mco-tk12-windows`, Branch `feat/tk13-pi-adapter`
**Referenz:** R30-Plan `398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**.

**Belegregel.** `[QUELLE]` = im Quelltext nachgelesen · `[MESS]` = in diesem
Auftrag gemessen · `[RECHNER]` = aus belegten Zahlen berechnet ·
`[INFERENZ]` = Schlussfolgerung, als solche markiert · `[UNBEKANNT]` = nicht
belegbar.

**Grenzen dieses Auftrags.** Kein Providerrequest. Kein Canary gestartet.
Kein Schlüssel benutzt. Kein Push, Merge oder Release. Keine Änderung an den
R27/R29/R30-Historienartefakten.

---

## 0. Das Ergebnis in zwei Sätzen

**Der Canary ist vorregistriert, offline gemessen und mechanisch abgenommen —
aber er war beim Beginn dieses Auftrags nicht lauffähig, und die Vorbedingung
P1 war nicht erfüllt.** Drei Defekte im Disposal-Pfad, eine falsche Zählung
der Klasse `not-dispatched` und eine fehlende Messkette in **allen vier** Armen
sind belegt, reproduziert und korrigiert worden; die Readiness-Akte meldet
jetzt **20 von 20 Prüfungen grün** und `READY_FOR_E3_RUN_REVIEW`.

**Die eine Bedingung, die auch nach der Korrektur offen bleibt, ist die
Live-Beobachtung (A5).** Ein paralleler In-flight-Request im kritischen
Disposal-Fenster ist in diesem Auftrag **nicht** beobachtet worden — nur seine
Mechanik ist gegen einen Loopback-Mock und den gepinnten Host belegt. Ohne
diese Beobachtung gilt R1 **nicht** als im realen Fenster nachgewiesen.

---

## 1. Der Canary-Plan

### 1.1 Der Digest und die Referenz

| Ding | Wert |
|---|---|
| **R31-Plan-Digest** | `a6f2f9993cf5822c5adfe047f53ddf1973431a725a7629a1a9ce2f87b2283af4` |
| **R31-Implementierungsdigest** | `187cd0b2ca60d01410c76dc7da9b1c83d867f09a69ed0587d8443220b1ab60da` |
| **R30-Referenzdigest** (unverändert) | `398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af` |
| Regel-Digests | QG1–QG5 `cab95652…4306b` · S1–S6 `27d7c848…e2424` |

`[MESS]` Der Plan-Digest ist reproduzierbar (`planDigest() === planDigest()`)
und hängt am **Code**: `canonicalPlan().implementationDigest` wird aus den
Bytes von {@link R31_CODE} gebildet. Eine Änderung am Transport, am Ledger
oder an einem Prüfer ist damit ein **anderer** Plan.

`[MESS]` Das Protokoll prüft beim Import, dass `r30PlanDigest()` die Konstante
`398e5bce…9af` ist, und wirft sonst `MCO_R31_REFERENCE_DRIFT`. Der R30-Plan ist
gelesen, nicht geschrieben: Aufgaben, Randomisierung, Gates und
Qualitätskriterien kommen **zeichengleich** aus `scripts/tk14-r30-protocol.mjs`.

`[MESS]` Die vier R30-Arm-Manifeste auf der Platte stimmen weiterhin mit den
live berechneten Digests überein (A `a5c31912…` · B `369be386…` · C
`f290ccef…` · D `95a07472…`). Die 19 Zeilen in
`artifacts/tk14-r30/study/implementations.sha256` sind **nicht** mehr alle
unverändert (§5.3) — das ist die Folge der Korrektur, und sie wird benannt,
nicht geglättet.

### 1.2 Der repräsentative Aufgabenblock — abgeleitet, nicht gewählt

`[MESS]` `selectBlock()` liefert **`r27-s1-build-log#01`**:

| Größe | Wert |
|---|---|
| Aufgabe | `r27-s1-build-log` (Schicht `log-intensive`) |
| Blockzelle | `r27-s1-build-log#01`, Wiederholung 1 |
| eingefrorene Reihenfolge | `C → B → A → D` |
| größte Fixture-Datei | **76 650 B** (`build.log`) |
| context-mode-Schwelle | **4 096 B** |

**Die Regel.** Der erste eingefrorene Block der Schicht `log-intensive`, dessen
größte Fixture-Datei die Ersetzungsschwelle von context-mode überschreitet.
**Warum diese Regel.** Ein Block **unter** 4 096 B wird von Arm B nicht
behandelt; der Canary würde dann Arm B als unbehandelt messen und die
Behandlung mit einer Nicht-Behandlung vergleichen. 76 650 B liegen um Faktor
18,7 darüber — Arm B ist in diesem Block mit Sicherheit aktiv
(`[RECHNER]` 76 650 / 4 096 = 18,7).

**Was diese Wahl nicht ist.** Sie ist **keine** neue Randomisierung. Die
Reihenfolge ist die des eingefrorenen R30; `R31_ARM_RUNS` übernimmt sie
zeichengleich. Der Canary hat **einen** Block, also ist er in keiner Position
balanciert — und das ist keine Eigenschaft, die er für sich beansprucht. Die
Positionsbalance ist eine Eigenschaft der **48** Blöcke des R30 und bleibt dort
12/12/12/12.

### 1.3 Die vier Arme — zwei Erweiterungen, eine Messkette

| Arm | Messkette | Behandlung | Aktivierungsregel |
|---|---|---|---|
| **A** | `tk14-r31-measurement-extension.ts` | — | kein `ctx_*`, kein `mco_*` |
| **B** | dieselbe Datei | context-mode 2.2.1 `omp/index.js` | ≥ 1 `ctx_*` **und** ersetztes Ergebnis |
| **C** | dieselbe Datei | `tk14-r30-arm-extension.ts`, `v1.enabled: true` | Labor freigeschaltet, V1 aktiv, `mco-v1`-Rahmen |
| **D** | dieselbe Datei | dieselbe Datei, **ohne** `v1` | Labor freigeschaltet, V1 inaktiv, komprimiert |

`[MESS]` Der Digest der Messkette ist in allen vier Armen identisch
(`218aab4d6d9de814…`); der Preflight prüft das als eigene Bedingung
(`the-measurement-chain-is-one-file-in-all-four-arms`). Der Ladevorgang ist in
allen vier Armen derselbe: `--extension`, kein Plugin-Store.

`[MESS]` Der `--extension`-Satz je Arm:

```
A  measurement
B  measurement, <clone>/plugins/claude-code/omp/index.js
C  measurement, fixtures/tk14-r30-arm-extension.ts
D  measurement, fixtures/tk14-r30-arm-extension.ts
```

C und D unterscheiden sich **nur** durch `MCO_TK30_ARM=C|D` (→ `v1.enabled`),
nicht durch eine Datei. Das ist die Bedingung, unter der der Kontrast K4
(C−D) überhaupt etwas über den Excerpt-Pfad sagt.

### 1.4 Das Budget — eine Zahl, keine Reserve

```
Blöcke           = 1
Arm-Läufe        = 1 × 4                = 4
Requests je Arm  = 16
Hartes Maximum   = 4 × 16               = 64
Erwartet         = 4 × 7,23             ≈ 29
Overhead         = 0
```

`[MESS]` `checkBudgetConsistency()` → `ok: true`, `maxRequests: 64`.

**Keine automatische Wiederholung, keine Budgeterweiterung.** `[QUELLE]`
`R31_LIMITS.repeat = 'never'`; der Host läuft mit
`retry: { enabled: false, maxRetries: 0, modelFallback: false }`; ein
abgebrochener Arm wird **nicht** still wiederholt. Eine Grenze jenseits von 64
ist ein **neuer** Plan mit **neuem** Digest und **neuer** menschlicher Freigabe.

### 1.5 Grenzen, Route, Modus

| Größe | Wert |
|---|---|
| Modell | `manifest/minimax/MiniMax-M3-subscription` (fest) |
| Route | `http://100.64.0.10:2100/v1/chat/completions`, `flat_rate`, kein Fallback |
| Temperatur | **nicht gesetzt** (der Host sendet keine) |
| Runtime | `omp/18.22.0`, SHA-256 `3987213b…d87569d7` |
| Host-Modus | Print (`-p`), gleiche Flags in allen Armen |
| Werkzeugaufrufe / Turns | 24 / 24 |
| Wall-Clock je Arm | 600 000 ms (Aufgabe `r27-s1-build-log`) |
| Harness-Backstop | +30 000 ms |
| Parallelität | 1 |

**S1–S6 und QG1–QG5 sind zeichengleich übernommen** `[QUELLE]` aus
`scripts/tk14-r27-protocol.mjs` über `tk14-r30-protocol.mjs`; der Preflight
prüft die **Codes** und die **Anzahl** (5 Gates, 6 Stop-Regeln), nicht nur die
Namen.

---

## 2. Vorbedingung 1 — die S2-1-Korrektur und das Session-Disposal

### 2.1 Der Befund: die Korrektur war unvollständig

`[MESS]` Drei Defekte reproduzierten **deterministisch** — Instrumentierung
statt Zeitfenster, Loopback statt Provider, kein Schlüssel:

| # | Defekt | Reproduktion | Wirkung |
|---|---|---|---|
| **D1** | `settlePermit` **verwarf** eine Abrechnung, die bereits lief (`if (settling) return false`) | Sonde 1 | `close()` kehrte zurück, während ein Permit noch `reserved` war |
| **D2** | `amendMeasurement` stufte nur nach dem **gespeicherten** Status hoch | Sonde 2 | ein **beantworteter** Request blieb `abandoned` — S2 feuerte bei bekannter Usage |
| **D3** | ein Settlement war erst **nach** dem Permit „offen" | Lastlauf | `close()` sah einen Request nicht, der **nach** dem Disposal dispatchte |

`[MESS]` Vor der Korrektur:

```
probe close-returns-with-open-permit
  atCloseReturn       [{"index":0,"outcome":"reserved"}]
  openPermitAtCloseReturn true
probe answered-request-stays-abandoned
  outcome 'abandoned', status 200, reportedTotalTokens 7200
  → eine beantwortete Anfrage, die als unterbrochen gezählt wird
```

### 2.2 Die Korrektur — drei enge Eingriffe

| Stelle | Änderung | Warum sie reicht |
|---|---|---|
| `tk15-benchmark-transport.js` `settlePermit` | eine laufende Abrechnung wird **abgewartet** und dann erneut betreten | die zweite Hälfte (Messung) findet den finalen Zustand und trägt nach |
| `tk15-benchmark-transport.js` `close` | `closing`-Flag **vor** dem Drain; offene Settlements ohne Permit-Entscheidung werden **begrenzt** gejoint | kein Dispatch nach dem Disposal; `reserve()`-Rennen sichtbar, ohne dass ein nie antwortendes Ledger den Teardown aufhängt |
| `tk14-egress-budget.mjs` `amendMeasurement` | die Hochstufung liest den Status **der Antwort**, nicht den gespeicherten | `abandoned-after-response` wird `ok`; `abandoned-before-response` bleibt es |

`[MESS]` Nach der Korrektur, beide Sonden:

```
probe close-returns-with-open-permit
  closeReturnedAfterMs 268 (wartet auf den Schreiber)
  atCloseReturn        [{"index":0,"outcome":"ok"}]
  openPermitAtCloseReturn false
probe answered-request-stays-abandoned
  outcome 'ok', status 200, reportedTotalTokens 7200
verdict DISPOSAL_ACCOUNTING_PROVEN
```

### 2.3 Die dritte Klasse — `not-dispatched` — war falsch gezählt

`[MESS]` Der Host nimmt **gelegentlich** einen Permit und endet zwischen
`reserve()` und dem Socket. In drei aufeinanderfolgenden Läufen desselben
Blocks war das **zweimal** der Fall: der Permit blieb als vierter Eintrag
zurück, während der Mock drei Requests gesehen hatte.

`[MESS]` Ohne Gegenmaßnahme steht dieser Permit als `reserved` auf der Platte —
und `reserved` ist für `stateOf` **nicht** `not-dispatched`, sondern
`unknown-state`. Die Messkette schreibt ihn deshalb in ihrem synchronen
`exit`-Handler auf `aborted` / `dispatched: false` um: der Slot bleibt
verbraucht, und der Ledger sagt genau das, was er weiß. Erst **danach** ist die
Klasse die der R25: **`not-dispatched`**, Konsumption **null**, **kein Loch**.

`[QUELLE]` `fixtures/tk14-r31-measurement-extension.ts:sweepAtExit` — der
Handler fasst **nur** Permits dieses Arms an, die noch `reserved` sind und
**kein** `dispatched`-Feld tragen; ein vom Transport abgerechneter Permit wird
nie umgeschrieben.

`[MESS]` `scripts/tk14-r27-runner.mjs:measureArmOf` zählte diesen Permit
dennoch als *unbekannte Usage*:

```
R25 stateOf          → {"state":"not-dispatched","dispatched":false}
R27 measureArmOf     → withoutUsage 1, aborted 1
R27 stopRuleOf       → S2 (request-interrupted)
```

**Damit hätte S2 in jedem zweiten Arm-Lauf gefeuert — auf einem Request, den
der Provider nie gesehen hat.** Die Stop-Regel hätte den Harness gemeldet und
den Lauf genannt. `[MESS]` Drei aufeinanderfolgende Läufe desselben Blocks:
zwei mit einem vierten, undispatched Permit, einer ohne.

**Die Korrektur.** `measureArmOf` trennt die Klasse jetzt explizit
(`notDispatched`), zählt sie **nicht** als unbekannte Usage und meldet sie als
eigene Zahl. `[MESS]` Danach:

```
R27 measureArmOf → withoutUsage 0, notDispatched 1, aborted 0
R27 stopRuleOf   → null
```

`[QUELLE]` Die semantische Quelle ist R25 §3.2
(`stateOf`, `test/tk14-r25-consumption.test.mjs:92`: „a request which never left
the machine is no hole"). Die Änderung bringt den Runner **mit** der
vorhandenen Klassifikation in Übereinstimmung; sie erfindet keine neue.

### 2.4 Was der Live-Lauf zusätzlich braucht — und was hier **nicht** beobachtet wurde

`[MESS]` Gegen den **gepinnten Host** und einen Loopback-Mock, je Arm ein Lauf
mit der echten Aufgabe des Blocks:

| Arm | Requests gesehen | Permits | Outcomes | Usage | Arm am Permit |
|---|---:|---:|---|---|---|
| A | 3 | 4 | 3× `ok`, 1× `aborted` (`dispatched:false`) | 9 040 | `A` |
| B | 3 | 4 | 3× `ok`, 1× `aborted` (`dispatched:false`) | 9 040 | `B` |
| C | 3 | 4 | 3× `ok`, 1× `aborted` (`dispatched:false`) | 9 040 | `C` |
| D | 3 | 3 | 3× `ok` | 9 040 | `D` |

`[MESS]` Der vierte Permit ist **nicht** ein vierter Request: der Mock hat drei
gesehen, und der Permit trägt `dispatched: false`. Er ist der Fall aus §2.3.

**Jeder Request, den der Mock sah, hat genau einen Permit; jeder Permit trägt
seinen Arm und seine gemessene Usage; kein Permit ist doppelt.**

`[MESS]` Die Aktivierung ist je Arm die, die der Plan nennt: C meldet
`admitted: true, v1Active: true`, D `admitted: true, v1Active: false`, beide
mit `toolResultsObserved: 1`; A und B laden die Laborerweiterung nicht.

> ### Die ausdrückliche Feststellung zu A5
>
> **In diesem Auftrag ist kein paralleler In-flight-Request im kritischen
> Disposal-Fenster eines echten Laufs beobachtet worden.** Was beobachtet ist:
> (a) die Mechanik gegen einen Mock, in dem eine Antwort **während** des
> Drains eintrifft und gemessen wird; (b) ein Host, der einen Permit vor dem
> Dispatch aufgibt; (c) ein Host, der die Sitzung nach einem sauberen
> Abschluss beendet.
>
> **Was fehlt:** ein Lauf, in dem der Host die Sitzung disposed, **während**
> mindestens zwei Permits desselben Arms offen sind und mindestens eine Antwort
> danach eintrifft. Der Canary **verlangt** diese Beobachtung als A5
> (`required: true`); er kann sie nicht selbst herstellen, ohne einen Provider
> zu fragen.
>
> **Folge:** R1 bleibt **hoch** — der Grund für `READY_FOR_E3_RUN_REVIEW` und
> nicht `READY_TO_RUN`.

---

## 3. Vorbedingung 2 — die Instabilität der aggregierten Timing-Tests

### 3.1 Die nachgewiesene Ursache — nicht die Last, sondern der Test

`[MESS]` Zwölf CPU-Brenner, dann die S2-1-Datei, dreimal:

```
vor der Korrektur   run 1  exit 1   ('reserved' !== 'abandoned')
                    run 2  exit 1   ('reserved' !== 'ok')
                    run 3  exit 1
nach der Korrektur  run 1  exit 0
                    run 2  exit 0
                    run 3  exit 0
```

**Die Ursache war nicht die Last.** Die Last hat einen **Defekt** sichtbar
gemacht, den ein unbelasteter Lauf verdeckte: `close()` kehrte zurück, während
ein Permit noch `reserved` war oder eine Abrechnung noch lief. Die Tests haben
das Fenster mit `setTimeout(60)` **geraten**; unter Last war der geratene
Zeitpunkt hinter dem echten Ereignis, und der Test maß dann einen anderen
Vorgang als den, den er benennt.

**Die Korrektur hat zwei Hälften, und beide sind nötig.**

1. **Der Produktcode** (§2.2): `close()` joint, was läuft; `amendMeasurement`
   liest den Status der Antwort; ein Settlement ist vor dem Permit offen.
2. **Die Tests**: sie warten auf das **beobachtbare** Ereignis
   (`waitForDispatch`, `waitForPermit`) statt auf eine Dauer. Ein Test, der
   sechs Sekunden auf ein Ereignis wartet, das in 40 ms eintritt, ist nicht
   langsamer — er ist **bestimmt**.

`[MESS]` Danach: die S2-1-Datei läuft **15/15** grün, unbelastet **und** unter
zwölf CPU-Brennern, dreimal hintereinander. Die 15. Regression pinnt die
Grenze der Reparatur: ein Ledger, das `reserve()` **nie** beantwortet, darf
`close()` nicht aufhängen — der Join ist auf dieselbe Grace begrenzt wie der
Drain.

**Ein dritter, ernsterer Fall: der Wrapper blieb stehen.** `[MESS]` Der
Aggregat-Lauf hing bei
`TK-14-R25: AbortSignal cancellation waits for the child to close` bis zum
120-s-Limit **jedes** Tests und riss den Lauf mit (der zweite Durchlauf endete
nach 20 Minuten ohne Ergebnis). Die Ursache ist ein **Produktfehler**, keine
Teststreuung: `runManagedProcess` (`scripts/tk14-r25-process.mjs`) hat auf
`close` gewartet, und `close` feuert erst, wenn **alle** stdio-Ströme EOF
gesehen haben. Ein **Enkelprozess**, der die geerbte Pipe offen hält, verhindert
dieses EOF — der verwaltete Prozess war längst beendet, der Aufruf blieb für
immer offen. `[MESS]` Reproduziert: `exit` nach 273 ms, `close` **nie**.

**Die Reparatur, zwei Teile, beide nötig.** (a) `terminationDone` wird jetzt
**immer** aufgelöst — auch wenn das Kind vor dem Forced-Pass-Timer schließt; ein
zweiter Pfad, der es nur aus dem Timer heraus auflöste, ließ `close` auf ein
Versprechen warten, das niemand mehr einlöste. (b) Der Aufruf settlet auf
`exit` **oder** `close`, einmalig; `exit` ist das Ende des Prozesses, den der
Aufrufer beauftragt hat. `[MESS]` Danach: derselbe Fall settlet unter Abbruch in
**593 ms** statt zu hängen; das Aggregat läuft **2065/2065 in 48 s**.

**Ein zweiter Flake derselben Klasse — in `test/tk14-r22-cross-platform.test.mjs`.**
`[MESS]` Der Aggregat-Lauf fiel in **zwei von drei** Läufen an
`the native acceptance removes the temporary directory it created itself`
(2062/2063). Der Test verglich eine **Liste des geteilten System-Tmpdirs** vor
und nach dem Aufruf: ein `mco-r22-*`-Verzeichnis, das ein **gleichzeitig
laufender** Test anlegte, sah aus wie ein Leck dieses Aufrufs. Ursache und
Reparatur sind dieselbe wie oben: die Beobachtung ist jetzt das **eigene**
Verzeichnis des Aufrufs (`report.paths.root`), das der Bericht nennt.
`[MESS]` Danach 20/20 in dieser Datei und **2064/2064** im Aggregat.

### 3.2 Das verbleibende Risiko

| # | Risiko | Gewicht |
|---|---|---|
| **T1** | **Die Tests messen weiterhin Zeit**, nur an einer beobachtbaren Grenze. Ein Mock, der **nie** antwortet, wird über die Deadline des Wartens erkannt (10 s), nicht über eine Zusicherung des Hosts. | niedrig |
| **T2** | **Der Aggregat-Lauf unter extremer Last ist nicht beliebig oft wiederholt.** Belegt sind mehrere unbelastete Läufe und ein Lauf unter acht CPU-Brennern, alle grün; eine Aussage über „jede Last" ist das nicht. | niedrig |
| **T3** | **Ein echter Host kann ein Fenster erzeugen, das kein Mock erzeugt.** Die Sonden sind deterministisch, aber sie sind **Sonden**; der Live-Beleg bleibt A5. | **hoch**, solange A5 offen ist |

---

## 4. Vorbedingung 3 — laden alle vier Arme ihre Erweiterung?

### 4.1 Der Befund: **kein** Arm trug eine Messkette

`[MESS]` Vor diesem Auftrag:

| Arm | Erweiterung | registriert einen Provider? | Permit je Request? |
|---|---|---|---|
| A | keine | — | — |
| B | context-mode `omp/index.js` | **nein** | **nein** |
| C | `tk14-r30-arm-extension.ts` | **nein** | **nein** |
| D | `tk14-r30-arm-extension.ts` | **nein** | **nein** |

`[QUELLE]` `fixtures/tk14-r30-arm-extension.ts` importiert
`installOmpExtension`, `createDurableStore`, `createCompressorRegistry` — und
**nicht** `createBenchmarkTransport`. `[QUELLE]` Der Kopf von
`scripts/tk14-r30-protocol.mjs:38` nennt ein
`fixtures/tk14-r30-measurement-extension.ts`, das den Transport lädt — **diese
Datei existierte nicht** (`git log --all -- <pfad>` → leer).

**Die Folge, wenn man den R30 so gefahren hätte.** Die vier Arme hätten über
den **eingebauten** Provider des Hosts gesprochen. Kein Permit, kein Ledger,
keine Usage — und jedes Abnahmekriterium (A1–A4, A7) wäre unentscheidbar
gewesen. Der R30-Bericht nennt in §2.6 (**Zeile 295**) „Messkette —
**dieselbe** in allen vier Armen" und in §7.1 (Zeile 593) „Dieselbe Messkette
in allen vier Armen ✅"; der Code trug sie nicht.

### 4.2 Die fehlende Hälfte

`[MESS]` `fixtures/tk14-r31-measurement-extension.ts` registriert `mco-r15`
mit `createBenchmarkTransport` und `PersistentEgressBudget`. Sie ist
**behandlungsfrei**: sie kennt weder Kompression noch Werkzeuge. Sie lädt
nur mit Laborfreigabe, Ledger-Verzeichnis und Route.

`[MESS]` Der Preflight prüft je Arm **zwei** Dinge getrennt:

- `every-arm-loads-a-measurement-chain-which-carries-the-transport` — die
  Datei existiert, ist in allen vier Armen **dieselbe**, und ihr Quelltext
  enthält `createBenchmarkTransport` + `PersistentEgressBudget` +
  `registerProvider`;
- `every-arm-loads-the-treatment-it-names` — die Behandlungsdatei des Arms
  existiert (A: keine, wie registriert).

`[MESS]` Und die Kette funktioniert am echten Host: §2.4 zeigt je Arm einen
Permit pro Request, mit Arm und Usage.

---

## 5. Vorbedingung 4 — die Digests

### 5.1 Implementierung

`[MESS]` Alle 23 Dateien existieren; die Akte trägt ihre vollen SHA-256-Werte.
Die Akte nennt **mehr** Dateien als die Code-Identität (22): sie führt auch die
beiden **Berichtswerkzeuge** (Sonde, Preflight), die über den Lauf berichten und
ihn nicht definieren (§5.4).

| Datei | SHA-256 (16) |
|---|---|
| `scripts/tk14-r31-protocol.mjs` | `5ce3322fe594fd2b` |
| `scripts/tk14-r31-disposal-probe.mjs` | `6373abaf9533f1c3` |
| `scripts/tk14-r31-preflight.mjs` | `a16e205e89a9db6a` |
| `scripts/tk14-r30-protocol.mjs` | `2ddb27935dcdd86d` |
| `scripts/tk14-r27-protocol.mjs` | `f8d243b9b96c444a` |
| `scripts/tk14-r27-budget.mjs` | `dafb07755c9c8971` |
| `scripts/tk14-r27-task-suite.mjs` | `06790d9d0f44e302` |
| `scripts/tk14-r27-task-checkers.mjs` | `94ee3da419da8a8f` |
| `scripts/tk14-r27-runner.mjs` | `e7de7cefcd4a9a2c` |
| `scripts/tk14-egress-budget.mjs` | `bdac8039e54733a3` |
| `scripts/tk14-r25-consumption.mjs` | `ce86c83e666c14b4` |
| `scripts/tk14-r22-isolation.mjs` | `2d14f328512f4462` |
| `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | `3e9897b2c534ab42` |
| `packages/mco-adapter-omp/src/tk12-omp-extension.js` | `e7a95f8700dd40e4` |
| `packages/mco-adapter-omp/src/tk12-reference-adapter.js` | `452efbf047efcc12` |
| `packages/mco-adapter-omp/src/tk14-mco-v1.js` | `7079250c74b4ca86` |
| `packages/mco-adapter-omp/src/tk14-runtime-pin.js` | `58120a78dc09b73d` |
| `packages/mco-core/src/selection/index.js` | `f08aa9514672e313` |
| `packages/mco-core/src/selection/selector.js` | `feb0dd31b1c69008` |
| `packages/mco-core/src/selection/chunker.js` | `3991a57754abdf1b` |
| `packages/mco-core/src/selection/salience.js` | `dc5784e76c9d34fa` |
| `fixtures/tk14-r30-arm-extension.ts` | `08470cab47899335` |
| `fixtures/tk14-r31-measurement-extension.ts` | `218aab4d6d9de814` |

### 5.2 Konfiguration

| Datei / Ding | Wert |
|---|---|
| `fixtures/tk14-r17-update-suppression.yml` | `fddd1a73d4e34251…` |
| `package.json` | `ee07cdf620c1e340…` |
| `package-lock.json` | `3224ad3402636c0d…` |
| Runtime `omp.exe` | `3987213b123ff424…d87569d7` |
| context-mode `omp/index.js` | `61d6599bc5a861d3…7061` |
| context-mode `pi/index.js` | `8b8cc6a163210096…5dff` |

`[MESS]` Die beiden context-mode-Digests stimmen mit `R30_CONTEXT_MODE` überein.
`[MESS]` `--version` des Binaries: `omp/18.22.0`; der Digest ist der des
qualifizierten Eintrags.

### 5.3 Die Drift gegenüber dem eingefrorenen R30-Stand

`[MESS]` Drei der 19 R30-Implementierungsdigests sind **nicht** mehr die
eingefrorenen:

| Datei | R30 (eingefroren) | jetzt |
|---|---|---|
| `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | `2179430523067b1a…` | `d0ba3de54e0e5171…` |
| `scripts/tk14-egress-budget.mjs` | `917125230bc24865…` | `bdac8039e54733a3…` |
| `scripts/tk14-r27-runner.mjs` | `2398b5c5aba05a9e…` | `e7de7cefcd4a9a2c…` |

**Das ist kein Fehler, sondern die Folge der Korrekturen aus §2.** Es ist
zugleich der Grund, warum der R31 **einen eigenen** Digest hat: der R30-Plan
beschreibt einen Code, der den S2-1-Defekt trägt. Ein Lauf mit dem R30-Digest
wäre ein Lauf mit dem alten Code — und die drei Korrekturen sind die
Vorbedingung des Canary.

`[MESS]` Der Umfang der Korrektur, in Zeilen: `tk15-benchmark-transport.js`
**+290/−31**, `tk14-egress-budget.mjs` **+74/−0**, `tk14-r22-cross-platform.test.mjs`
**+18/−13** (Test). Der Runner erhält **einen** zusätzlichen Zähler und **zwei**
Filterzeilen. Keine Regel, keine Grenze und kein Gate wurde gelockert.

### 5.4 Was die Akte **nicht** behauptet

- **Kein** Digest beweist, dass der Code richtig ist. Er beweist, dass er
  **derselbe** ist.
- **Kein** Digest deckt die Umgebung ab: Node-Version, CPU, Last sind
  gemessen, nicht eingefroren.
- **Der context-mode-Klon liegt außerhalb des Repositorys.** Sein Pfad steht
  in der Akte, sein Digest auch; ob der Klon an diesem Pfad ein anderer ist als
  der, den der R30 prüfte, entscheidet der Digest — nicht der Pfad.

---

## 6. Vorbedingung 5 — Plan-Digest und Readiness-Nachweis

### 6.1 Der Nachweis ist schreibgeschützt

`[MESS]` `writeReadiness()` schreibt mit Flag `wx`; ein zweiter Lauf
**vergleicht die Identität**, nicht die Bytes:

| Zweiter Lauf | Ergebnis |
|---|---|
| gleiche Identität (Verdict, Plan, benannte Prüfungen und ihre Ergebnisse) | `MCO_R31_READINESS_IDENTICAL`, `written: false` |
| andere Identität | `MCO_R31_READINESS_EXISTS`, `written: false`, Exit **3** |

**Warum nicht die Bytes.** Ein Vergleich über den ganzen Datensatz meldet bei
**jedem** Wiederholungslauf `EXISTS`, weil Zeitstempel und Sondendauern sich
ändern — und behauptet damit eine Änderung, die nicht stattgefunden hat.
`[MESS]` Ein erster Entwurf tat genau das; er wurde verworfen. `[MESS]` Jetzt:
zwei Läufe hintereinander → `IDENTICAL`, Exit 0.

`[MESS]` Gepinnt durch den Test
`the readiness record is written once and never silently replaced`.

### 6.2 Der Preflight

`[MESS]` `node scripts/tk14-r31-preflight.mjs --output <dir> --markdown` →
**20 Prüfungen, 20 ✅, `verdict: "READY_FOR_E3_RUN_REVIEW"`**, `providerRequests: 0`.

| # | Prüfung |
|---:|---|
| 1 | die eingefrorene R30-Referenz ist unverändert |
| 2 | der Plan-Digest ist reproduzierbar |
| 3 | 64 Requests in vier Arm-Läufen |
| 4 | kein Overhead, kein Retry, keine Wiederholung |
| 5 | der Block ist **abgeleitet**, nicht gewählt |
| 6 | die Reihenfolge ist die eingefrorene, keine neue Randomisierung |
| 7 | die Palette unterscheidet sich nur um das Restore-Werkzeug |
| 8 | die vier Arm-Manifeste sind verschieden |
| 9 | QG1–QG5 und S1–S6 sind die eingefrorenen |
| 10 | jedes Abnahmekriterium nennt seine Evidenz |
| 11 | Modell, Route, Runtime eingefroren; Temperatur `null` |
| 12 | `RELEASE_TRUST_BASIS = null` |
| 13 | die Runtime auf der Platte ist die gepinnte |
| 14 | der context-mode-Klon ist der eingefrorene |
| 15 | jede genannte Implementierung und Konfiguration existiert |
| 16 | **jeder Arm lädt eine Messkette, die den Transport trägt** |
| 17 | **jeder Arm lädt die Behandlung, die er nennt** |
| 18 | **die Messkette ist eine Datei in allen vier Armen** |
| 19 | **S2-1: laufende Abrechnung hinterlässt keinen `reserved`-Permit** |
| 20 | **S2-1: eine beantwortete Anfrage bleibt nicht `abandoned`** |

### 6.3 Die Offline-Regressionen

`[MESS]` `test/tk14-r31-canary.test.mjs` — **14 Tests, alle grün**:
Digest-Reproduzierbarkeit und Code-Bindung, 64-Request-Budget, Unerweiterbarkeit,
abgeleitete Blockwahl, R30-Referenz, zeichengleiche Gates und Stop-Regeln
(inkl. Codes), zwei Erweiterungen je Arm, Palette-Differenz, Abnahmekriterien
mit Evidenz, vier verschiedene Manifeste, `null`-Grenze, Schreibschutz der Akte,
Blockade bei fremder Runtime.

`[MESS]` `packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs`
— **15 Tests** (12 + 3 neue Regressionen: D1, D2 und der begrenzte Join).

`[MESS]` `node --test` (Aggregat): **2065 Tests, 0 Fehler** in 48 s. `[MESS]`
`node scripts/verify.mjs`: **139 Dateien, 2065 Tests, 0 Fehler**.

---

## 7. Die Live-Abnahmekriterien — und wie jedes entschieden wird

| # | Kriterium | Evidenz | Stand |
|---|---|---|---|
| **A1** | jeder Providerrequest genau einmal im Ledger | Permit-Dateien + Request-Zählung der Route | offline belegt (§2.4) |
| **A2** | kein unbekannter, kein doppelt abgerechneter Request | Permit-Outcomes, Klassen, `reportedTotalTokens === input + output` | offline belegt |
| **A3** | keine unkontrollierten Retries | Overlay-Digest, Checkpoints, Arm-Slots | offline belegt |
| **A4** | In-flight beim Session-Ende korrekt | Permits bei `close()` und nach Prozessende | **offline belegt, live offen** |
| **A5** | **paralleler In-flight-Request im kritischen Fenster beobachtet** | Überlappung `at`/`settledAt` je Arm + Settlement-Zähler bei `close()` | **nicht beobachtet** |
| **A6** | S1–S6, QG1–QG5 unverändert wirksam | Regel-Digests | belegt (`cab95652…`, `27d7c848…`) |
| **A7** | alle vier Arme vollständig und technisch gültig | Arm-Ergebnisse, `activationEvidence` | offline belegt |
| **A8** | Aufgabenqualität durch den eingefrorenen Prüfer | `tk14-r27-task-checkers.mjs` `94ee3da4…` | belegt |

**A5 ist die eine Bedingung, die der Canary selbst entscheiden muss.** Er
trägt sie als eigenes Kriterium mit `required: true`, damit sie nicht in A4
verschwindet. Ein Canary ohne diese Beobachtung darf R1 **nicht** als im realen
Fenster nachgewiesen melden — unabhängig davon, wie grün A1–A4 sind.

---

## 8. Der Budgetnachweis

```
Blöcke            1
Arme              4
Arm-Läufe         4
Requests je Arm   16   (R30-Grenze, unverändert; R24-Maximum 11 + 45 %)
Hartes Maximum    64
Erwartet          29   (R24-Mittel 7,23 × 4)
Overhead          0
Reserve           0
```

`[RECHNER]` 64 − 29 = **35** Requests Luft. Das ist **keine** Reserve, die
verbraucht werden darf: es ist die Spanne zwischen dem Mittel und der Grenze,
und ein Arm, der sie ausschöpft, hat 16 Requests gestellt und wird gestoppt
(S1), nicht wiederholt.

**Was der Canary nicht darf.** Blöcke wiederholen, Requests nachziehen, das
Budget „nur für einen Arm" erhöhen. `[QUELLE]` `R31_BUDGET.extensionNote`;
`[QUELLE]` `PersistentEgressBudget` verweigert jede Policy, die von der
geschriebenen abweicht (`LEDGER_MISMATCH`).

---

## 9. Preflight-Anleitung

### 9.1 Was der Bediener vor dem Lauf tut

```sh
# 1. Der Readiness-Nachweis — schreibt nichts außerhalb von <out>.
node scripts/tk14-r31-preflight.mjs --output /work/mco-R31/readiness --markdown

# 2. Die deterministischen Sonden — zwei Loopback-Mocks, kein Provider.
node scripts/tk14-r31-disposal-probe.mjs

# 3. Die Offline-Regression des Plans.
node --test test/tk14-r31-canary.test.mjs
node --test packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs
```

`[MESS]` Alle drei enden mit Exit 0; Schritt 1 meldet
`READY_FOR_E3_RUN_REVIEW`, Schritt 2 `DISPOSAL_ACCOUNTING_PROVEN`.

### 9.2 Was der Bediener **nicht** tut

- **Keinen** Providerrequest vor der menschlichen E3-Freigabe.
- **Keinen** Schlüssel in eine Datei schreiben. Der Schlüssel kommt aus
  `MANIFEST_API_KEY` in die Umgebung des Kindprozesses.
- **Keinen** Lauf „nur zum Test" mit einem Teilbudget. Ein Lauf mit einem
  anderen Budget ist ein anderer Plan.

### 9.3 Was der Lauf selbst braucht

| Ding | Wert |
|---|---|
| E3-Freigabe | ein einmaliger, menschlich erteilter Token; Digest in der Ledger-Policy |
| Experiment-ID | `mco-r31-canary-v1` |
| Ledger | **neues** Verzeichnis außerhalb des Repositorys, **ein** Policy-Schreiben |
| Workspace/Home/Store | je Arm-Zelle getrennt, außerhalb des Repositorys |
| Checkpoints | je Arm ein Slot; ein unterbrochener Arm wird **nicht** wiederholt |
| Ergebnisse | `artifacts/tk14-r31/` (gitignored Laufausgabe) |

### 9.4 Was ein Abbruch bedeutet

| Signal | Bedeutung | Reaktion |
|---|---|---|
| `S1` | ein Arm hat 16 Requests gestellt | **Abbruch**; die Grenze war zu eng — neuer Plan, neuer Digest |
| `S2` | ein Request endete ohne bestätigte Usage | **Abbruch**; der Block fällt aus der gepaarten Menge |
| `S3` | der Host ended nicht sauber | **Abbruch**; der Arm ist technisch ungültig |
| `S4` | die Isolation brach | **Abbruch**; der Kontrast ist ungültig |
| `S5` | die Aufgabe wurde nicht gelöst | **Abbruch**; der Lauf misst Rauschen |
| `S6` | der Bypass-Arm komprimierte | **Abbruch**; die Behandlung war nicht isoliert |

**Kein Arm wird nach einem Abbruch wiederholt.** Der Provider kann den
abgebrochenen Request bereits berechnet haben; eine Wiederholung wäre ein
zweiter Request, den niemand registriert hat.

---

## 10. Die E3-Review-Entscheidung

> ## `READY_FOR_E3_RUN_REVIEW` — **nicht** `READY_TO_RUN`
>
> **Was grün ist.** Der Plan ist vorregistriert, sein Digest bindet den Code
> (`187cd0b2…`, 22 Dateien), das Budget ist 64 und nicht erweiterbar, der Block
> ist abgeleitet, die Messkette ist in allen vier Armen dieselbe und trägt den
> Transport, die S2-1-Sonden sind deterministisch grün, die Gates und
> Stop-Regeln sind zeichengleich, die Readiness-Akte ist schreibgeschützt
> (zweiter Lauf → `IDENTICAL`), und **null** Providerrequests sind gestellt.
>
> **Was fehlt — und worüber die E3-Review entscheiden muss.**
>
> 1. **A5.** Kein paralleler In-flight-Request ist im kritischen
>    Disposal-Fenster eines **echten** Laufs beobachtet worden. Der Canary
>    verlangt diese Beobachtung; er kann sie nicht vorab liefern. **Ohne sie
>    gilt R1 nicht als nachgewiesen.**
> 2. **Die E3-Freigabe selbst.** Sie ist eine menschliche Entscheidung über
>    genau **einen** Digest und ein Budget von **64** Requests. Der Canary
>    erzeugt sie nicht und ersetzt sie nicht.
> 3. **Die Drift des R30-Stands.** Drei der 19 eingefrorenen Digests sind
>    durch die Korrektur veraltet. Ein Lauf mit dem R30-Digest wäre ein Lauf
>    mit dem defekten Code; der R31-Digest ist der gültige.
>
> **Was ausdrücklich nicht behauptet wird.** Der Canary ist **kein**
> Wirksamkeitsnachweis. Ein Block, vier Arme, 64 Requests: er prüft die
> **Kette**, nicht den **Effekt**. Die kleinste nachweisbare Wirkung des
> R30-Hauptbenchmarks bleibt ≈ 13,5 % auf den bestätigten Gesamttokens — der
> Canary kann dazu nichts sagen, und er wird es nicht versuchen.

---

## 11. Anhang

### 11.1 Die Artefakte dieses Auftrags

| Pfad | Art |
|---|---|
| `scripts/tk14-r31-protocol.mjs` | der vorregistrierte Canary-Plan, sein Digest, die Code-Bindung |
| `scripts/tk14-r31-disposal-probe.mjs` | die zwei deterministischen Disposal-Sonden |
| `scripts/tk14-r31-preflight.mjs` | Preflight, Readiness-Akte, Schreibschutz |
| `fixtures/tk14-r31-measurement-extension.ts` | die fehlende Messkette, für alle vier Arme dieselbe; mit dem synchronen `exit`-Sweep für den undispatched Permit |
| `test/tk14-r31-canary.test.mjs` | 14 Offline-Tests des Plans |
| `docs/development/tk14-r31-live-canary-plan.md` | dieser Bericht |

### 11.2 Die geänderten Dateien — und warum jede Änderung nötig war

| Datei | Änderung | Grund |
|---|---|---|
| `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | `settlePermit` joint statt zu verwerfen; `close` setzt `closing` vor dem Drain und joint offene Permits; ein Settlement ist vor dem Permit offen | D1, D3 (§2.1) |
| `scripts/tk14-egress-budget.mjs` | `amendMeasurement` stufthoch nach dem Status **der Antwort** | D2 (§2.1) |
| `scripts/tk14-r27-runner.mjs` | `measureArmOf` trennt `not-dispatched` von unbekannter Usage | §2.3 |
| `fixtures/tk14-r31-measurement-extension.ts` | neu: die Messkette; synchroner `exit`-Sweep für einen Permit, der vor dem Dispatch aufgegeben wurde | §2.3, §4.2 |
| `packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs` | zwei Regressionen; die Wartezeiten sind an beobachtbare Ereignisse gebunden | §3.1 |
| `test/tk14-r27-readiness.test.mjs` | eine Regression für die `not-dispatched`-Zählung | §2.3 |
| `test/tk14-r22-cross-platform.test.mjs` | die Cleanup-Prüfung beobachtet das **eigene** Verzeichnis des Aufrufs, nicht eine Liste des geteilten Tmpdirs | §3.1 |
| `scripts/tk14-r25-process.mjs` | `terminationDone` wird immer aufgelöst; der Aufruf settlet auf `exit` **oder** `close`, einmalig | §3.1 — der Hang |
| `test/tk14-r25-process.test.mjs` | eine Regression: ein Enkel, der die geerbte Pipe hält, suspendiert den Aufruf nicht | §3.1 |

**Nicht geändert:** `scripts/tk14-r27-protocol.mjs` (S1–S6, QG1–QG5),
`scripts/tk14-r25-consumption.mjs` (die drei Klassen),
`scripts/tk14-r30-protocol.mjs`, `packages/mco-adapter-omp/src/tk14-mco-v1.js`,
`packages/mco-core/src/selection/*`, die Requestlimits, das Providerbudget,
die Sicherheits-Gates.

### 11.3 Was in diesem Auftrag **nicht** getan wurde

- **Kein Providerrequest.** Kein Live-Benchmark. Kein Canary gestartet.
- **Kein Schlüssel benutzt.** Kein Wert aus `MANIFEST_API_KEY` gelesen.
- **Keine Änderung** an `/work/mco-R29-snapshot/`, `/work/mco-R27*/`,
  `artifacts/tk14-r24/`, `artifacts/tk14-r27/`, `artifacts/tk14-r30/` — nur
  gelesen.
- **Kein** Push, Merge oder Release.
- `RELEASE_TRUST_BASIS = null` — **unverändert**.
