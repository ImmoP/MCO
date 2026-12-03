# TK-14 / R19 — Die Request-Abort-Forensik und die Agent-Pfadanalyse

**Datum:** 17.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `30ec86b`
**Plattform:** Windows x64, Node v24.18.0
**Host der untersuchten Läufe:** OMP 18.20.3 (E3 Nr. 12), OMP 18.22.0 (E3 Nr. 14)

**Kein Live-Provideraufruf, keine Änderung der Kompressionsstrategie, keine
neue E3-Freigabe, keine Installation, kein Push, kein Merge, keine GitHub
Actions.**

---

## 1. Das Ergebnis in einem Satz

**Der Permit `reserved` der Läufe E3 Nr. 12 und E3 Nr. 14 ist kein
unerklärter Providerzustand, sondern ein **Buchführungsfehler des
Transports**: die Abrechnung eines Permits hing an der **Fortsetzung des
Async-Generators durch den Host**, und der Host bricht einen Strom ab,
ohne den Generator je zu beenden — der Permit bleibt dadurch für immer
`reserved`; die Ursache ist lokal und deterministisch reproduziert und
behoben, während die *Bewegungsgrund* des Hosts, seinen Request
abzubrechen und 7 ms später denselben Request erneut zu senden, weiterhin
**unbekannt** bleibt.**

Der zweite Teil des Auftrags — die Agent-Pfade — liefert einen Befund,
der die Wirksamkeitsmessung selbst betrifft: **die Zahl der Turns und der
Werkzeugaufrufe ist zwischen den Läufen nicht stabil, und sie wechselte
zwischen E3 Nr. 12 und E3 Nr. 14 die Richtung.** Ein einzelnes Paar je Arm
kann Behandlung und Modellstreuung nicht trennen.

---

## 2. Die gesicherte Ursache

### 2.1 Die Beobachtung

Beide Läufe hinterließen **genau ein** Permit, das **nie abgerechnet**
wurde:

| Lauf | Permit | Arm | Outcome | Status | Usage | `dispatched` |
|---|---|---|---|---|---|---|
| E3 Nr. 12 | `0004` | A | `reserved` | — | keine | **kein Feld** |
| E3 Nr. 14 | `0002` | A | `reserved` | — | keine | **kein Feld** |

Ein Permit ohne `settledAt` und ohne `dispatched` wurde **nie** vom
Transport abgerechnet. Beide Läufe blieben damit **Klasse 4**.

### 2.2 Der Beleg für E3 Nr. 14

Der Agenten-Heim des Laufs E3 Nr. 14 hat **überlebt** (der Lauf E3 Nr. 12
nicht). In ihm liegen drei Quellen, die zusammen das Permit 0002
auflösen:

**(a) Das Transportprotokoll** (`tk15-transport-attempts.json`, Auszug):

```json
{
  "index": 2,
  "purpose": "agent-turn",
  "outcome": "abandoned",
  "status": null,
  "bytes": 0,
  "usage": null,
  "usageReported": null,
  "dispatched": true,
  "arm": "A",
  "error": "The operation was aborted."
}
```

**(b) Die Sitzung** (`*.jsonl`): zwischen dem Turn 2 (`totalTokens: 1344`)
und dem Turn 3 (`totalTokens: 15105`) gibt es **keinen** Assistenten-Turn.
Der abgebrochene Request hat **nie** eine Assistentennachricht erzeugt.

**(c) Das Ledger**: `0002.json` trägt unverändert `outcome: "reserved"`.

Daraus folgt, **ohne jede Vermutung**:

| Frage | Antwort | Beleg |
|---|---|---|
| Permit reserviert? | **ja**, 19:13:04.377Z | `0002.json` → `at` |
| Request dispatcht? | **ja** — er **verließ die Maschine** | Versuch: `dispatched: true` |
| Eingang am Gateway? | **unbekannt** — der Provider meldete nichts | `status: null` |
| Antwort-Header? | **keine** | `status: null`, `bytes: 0` |
| Stream-Lifecycle? | **kein Stream begonnen** | `bytes: 0` |
| AbortSignal-Status? | **abgebrochen** | `"The operation was aborted."` |
| Host-Cancellation? | **ja, beim Sessionende** | Versuch 2 wurde **zuletzt** protokolliert, nach Turn 3 |
| Async-Generator-Abbruch? | **ja** — der Generator wurde nie beendet | `settleAbandoned` lief nie |
| Settlement fehlt? | **ja**, Grund: der Generator blieb suspendiert | `0002.json` ohne `settledAt` |
| Provider-Usage? | **keine** — die Antwort kam nie | `usage: null` |
| Zuordnung | **Agent-Turn 3**, Sitzung `01a1eaed-…`, Modellrolle `mco-r15/mco-r15-model` | Sitzung, `model_change` |

### 2.3 Die Klassifikation des Permits 0002 (E3 Nr. 14)

**Klasse 2 — „Request dispatcht, aber keine Antwort erhalten".**

Nicht Klasse 1 (er **wurde** dispatcht), nicht Klasse 3 (es kam **kein**
Stream zustande), nicht Klasse 4 (es gab **keine** Antwort, deren Usage
verloren gehen konnte).

Der **Verbrauch beim Provider bleibt UNKNOWN**: der Provider hat den
Request erhalten — die Cachebilanz unten belegt das — und die Antwort auf
die Abbruchfrage ist damit **offen**. Er wird **nicht** geschätzt und
**nicht** als Null gezählt.

### 2.4 Die Cachebilanz als Beleg, dass der Provider den Request verarbeitet hat

Der Provider cacht die **Präfixe** der Prompts, und der nächste Request
liest sie zurück. In Arm A des Laufs E3 Nr. 14:

| Permit | Input | Cache-Read | gelesenes Präfix |
|---|---|---|---|
| 0000 | 1 142 | 159 | 159 |
| 0001 | 1 303 | 1 142 | **1 142 = Input von 0000** |
| **0002** | **unbekannt** | — | **der Kandidat** |
| 0003 | 14 891 | **14 888** | **14 888 — größer als jeder frühere Input** |

Permit 0003 liest **14 888** Token aus dem Cache zurück. Kein früherer
Request des Arms hatte einen Input größer als 1 303. **Ein Cache-Eintrag
dieser Größe kann nur von einem Request erzeugt worden sein, dessen Präfix
14 888 Token groß war** — und der einzige Kandidat ist Permit 0002: er
wurde um 04.377Z reserviert, **sechs Millisekunden nach** dem Werkzeugergebnis
`cat test-run.log` (04.371Z), also genau mit dem Kontext des Turns 3.

**Schlussfolgerung:** der Provider hat Permit 0002 **empfangen** und
verarbeitet. Ob er ihn **berechnet** hat, bleibt UNKNOWN.

Dieselbe Rechnung für E3 Nr. 12 (Arm A): Permit 0005 liest **7 040**
Cache-Token, während der größte frühere Input **5 370** war. Auch hier ist
das fehlende Permit 0004 der einzige Kandidat.

### 2.5 Die Ursache des `reserved` — lokal reproduziert

Der Permit blieb `reserved`, weil die **Abrechnung an den Generator
gekoppelt** war:

```js
try {
  …
  yield* dispatchingTransport(…);
} finally {
  await settleAbandoned(settlement, { purpose, arm });   // ← läuft nur, wenn
}                                                        //   der Generator
                                                         //   beendet wird
```

Bricht der Host den Strom ab, **ohne** den Generator zu beenden oder
weiterzulesen, läuft dieses `finally` **nie**. Der Permit bleibt
unendgültig `reserved`. Das ist der Zustand beider Permits.

**Der Beweis** (deterministisch, lokal, gegen den echten Transport des
Basis-Commits):

```
OLD transport — the permit after the host abandoned the turn:
[
  {
    "index": 0,
    "purpose": "agent-turn",
    "outcome": "reserved",          ← genau der Zustand von E3-12/0004 und E3-14/0002
    "status": null,
    "arm": null,
    "at": "2026-11-17T20:56:36.950Z"
  }
]
```

Der neue Transport rechnet dasselbe Permit ab (`outcome: "ok"`, mit der
Usage) — siehe §5.

### 2.6 Die verbleibende Ungewissheit

**Was **nicht** geklärt ist: warum der Host den Request abbricht.**

Die Zeitlinie von Arm A in E3 Nr. 14 (aus Sitzung und Ledger):

| Zeit | Ereignis |
|---|---|
| 19:13:02.517Z | die Nutzeranfrage |
| 19:13:02.519Z | Permit 0000 reserviert → **dispatcht** → Antwort 200 (1 238 Token) |
| 19:13:03.474Z | Turn 1 (`toolUse`, 2 Werkzeugaufrufe) |
| 19:13:03.555/.564Z | zwei Werkzeugergebnisse (378 B, 17 B) |
| 19:13:03.569Z | Permit 0001 reserviert → **dispatcht** → Antwort 200 (1 344 Token) |
| 19:13:04.351Z | Turn 2 (`toolUse`, 1 Werkzeugaufruf: `cat test-run.log`) |
| 19:13:04.371Z | Werkzeugergebnis (37 305 B) |
| **19:13:04.377Z** | **Permit 0002 reserviert → dispatcht** |
| **19:13:04.384Z** | **Permit 0003 reserviert → dispatcht** (7 ms später) |
| 19:13:06.561Z | Permit 0003 abgerechnet (15 105 Token) |
| 19:13:06.570Z | Turn 3 (`stop`): die fertige Antwort |
| 19:13:06.572Z | `session_exit` (`reason: dispose`, `kind: normal`) |

**Beobachtungen:**

1. Der Host hat **denselben Request zweimal** gesendet: Permit 0002 und
   Permit 0003 tragen **denselben Kontext** (der Cache-Beleg aus §2.4).
2. Der erste der beiden Requests **blieb unbeantwortet** — er wurde erst
   beim **Sessionende** abgebrochen. Der Versuch steht im
   Transportprotokoll **hinter** dem Versuch 0003 (die Liste führt die
   Reihenfolge der Erfassung), und er wurde **vor** dem Schreiben des
   Protokolls beim `session_shutdown` erfasst.
3. Die Sitzung enthält für diesen Request **keinen** Fehler, **keinen**
   `retryRecovery`-Vermerk und **keinen** `stopReason`: der Host hat den
   Abbruch **nicht** protokolliert.
4. Die Konfiguration des Laufs schaltete den Retry des Hosts **ab**
   (`retry: { enabled: false, maxRetries: 0, modelFallback: false }`).

**Hypothesen — ausdrücklich als Hypothesen, nicht als Befund:**

| # | Hypothese | Stützt | Widerspricht |
|---|---|---|---|
| H1 | Der Host bricht einen Request ab und sendet ihn erneut, wenn die **Verbindung** in einen Fehlerzustand gerät (z. B. eine zu früh geschlossene Keep-Alive-Verbindung). | 7 ms Abstand; der erste Request blieb **unbeantwortet**; der zweite kam durch. | Der Abbruch wurde erst **2,2 s später** verarbeitet — beim Sessionende. Eine Verbindung, nach 2,2 s noch offen zu sein, ist ungewöhnlich. |
| H2 | Der Host hat eine **„ein Request gleichzeitig"-Regel** und bricht den älteren ab, wenn ein neuer beginnt. | Der Abbruch liegt exakt beim Sessionende, also beim Ende des Laufs. | Der zweite Request kam **7 ms nach** dem ersten, nicht nach dessen Ende. |
| H3 | Es ist der **Thinking-Loop-Guard** des Hosts (der Wegweiser aus E3 Nr. 12). | — | Die Sitzung trägt **keinen** Thinking-Loop-Vermerk (`thinkingLoops: 0`); der Guard bricht **mitten in der Generierung** ab, dieser Request kam **gar nicht** zur Generierung. |

**Der Befund aus den Artefakten ist damit:** der Host hat **zwei
Requests für denselben Turn** erzeugt, **einen** davon unbeantwortet
gelassen und beim Sessionende abgebrochen — und **nichts davon
protokolliert**. *Welche* Stelle des Hosts das veranlasst, ist von außen
**nicht** beobachtbar. Der neue Transport macht den Abort künftig
**sichtbar** (`outcome: abandoned`, `dispatched: true`, Fehlertext im
Ledger), aber er erklärt ihn nicht.

### 2.7 Die Klassifikation des Permits 0004 (E3 Nr. 12)

**Klasse 5 — „Zustand nicht rekonstruierbar".**

Der Agenten-Heim des Laufs E3 Nr. 12 ist **gelöscht**; es überleben nur
das Ledger und die Auswertung. Das Ledger sagt:

- das Permit wurde reserviert (22:06:50.515Z) und **nie abgerechnet**;
- es trägt **kein** `dispatched`-Feld — der Lauf E3 Nr. 12 entstand vor
  der Einführung dieses Feldes;
- der nächste Request desselben Arms liest **7 040** Cache-Token, mehr
  als jeder frühere Input (5 370) → **Inference**: der Request trug dieses
  Präfix und **verließ die Maschine**.

Die **Inference** ist eine Ableitung aus den Zahlen des Providers, **keine
Beobachtung** des Requests. Die Klasse bleibt deshalb 5; die Auswertung
behandelt beide Läufe als **Klasse 4**.

---

## 3. Die fünf Abortklassen

| # | Klasse | Bedeutung | Permits |
|---|---|---|---|
| 1 | `permit-reserved-no-request` | Permit reserviert, **kein** Request dispatcht | — |
| 2 | `dispatched-no-response` | Request dispatcht, **keine** Antwort erhalten | **E3-14 / 0002** |
| 3 | `stream-aborted` | Antwort **begonnen**, Stream abgebrochen | — |
| 4 | `usage-lost` | Antwort erhalten, Usage verloren | — |
| 5 | `unreconstructable` | Zustand **nicht rekonstruierbar** | **E3-12 / 0004** |

Die Klassen stehen so in `scripts/tk14-r19-abort-forensics.mjs`
(`ABORT_CLASSES`) und sind durch Regressionstests festgeschrieben
(`test/tk14-r19-abort-forensics.test.mjs`). Ein Zustand, der sich nicht
belegen lässt, bleibt **UNKNOWN**.

---

## 4. Die Offline-Reproduktion

`scripts/tk14-r19-abort-scenarios.mjs` fährt die sechs Abbruchpunkte
lokal und deterministisch nach: gegen einen Mock auf der Loopback-
Schnittstelle, gegen das **echte** Ledger und gegen den **echten**
Transport. **Kein** Request verlässt die Maschine.

```
node scripts/tk14-r19-abort-scenarios.mjs
```

| # | Szenario | Der Abbruch kommt … | Ergebnis |
|---|---|---|---|
| 1 | `permit-reservation` | während der Reservierung des Permits | `aborted`, `dispatched: false`, **0** Anfragen |
| 2 | `before-dispatch` | vor dem HTTP-Dispatch | `aborted`, `dispatched: false`, **0** Anfragen |
| 3 | `after-dispatch` | nach dem Dispatch, vor den Headern | `abandoned`, `dispatched: true`, **1** Anfrage, keine Usage |
| 4 | `during-stream` | während des Antwortstroms | `abandoned`, `dispatched: true`, `status: 200`, keine Usage |
| 5 | `at-usage` | beim abschließenden Usage-Event | `ok`, `dispatched: true`, **Usage vorhanden**, **einmal** gezählt |
| 6 | `host-cancellation` | bei der Host-Abbruch eines Agent-Turns | `ok`, `dispatched: true`, **Usage vorhanden** — das Permit bleibt **nicht** offen |

### 4.1 Die neun Zusicherungen je Szenario

| # | Zusicherung | Prüfung |
|---|---|---|
| 1 | **Keine unkontrollierten Requests** | `mockRequests === dispatchedPermits` |
| 2 | **Kein Permit wird wiederverwendet** | die Permit-Indizes sind eindeutig |
| 3 | **Das Budget bleibt fail-closed** | der Request über dem Limit wird **verweigert**, der Mock sieht ihn nicht |
| 4 | **Dispatch- und Empfangszahlen sind nachvollziehbar** | `transportDispatched === mockRequests` |
| 5 | **Der Terminal-Message-Vertrag wird eingehalten** | jedes Stromereignis trägt den `partial` mit `usage` und `usage.cost`; jedes Terminalereignis trägt die **vollständige** Assistentennachricht |
| 6 | **Die Usage wird nicht erfunden** | die Usage im Ledger **ist** die gemeldete — eine nicht gemeldete Größe bleibt `null` |
| 7 | **Die Usage wird nicht doppelt gezählt** | die Summe des Ledgers **ist** die Summe des Mock |
| 8 | **Keine hängenden Generatoren oder Prozesse** | jeder Strom endet; keine Abrechnung bleibt in der Luft |
| 9 | **Die erwarteten Zustandsüberführungen treten ein** | je Szenario nennt Outcome, `dispatched`, `status`, Usage und Anfragenzahl **explizit** |

**Verdikt des Laufs: `VERDICT: GO`** — sechs Szenarien, **54** Zusicherungen
(neun je Szenario), **27** Zustandsüberführungen.

### 4.2 Was die Reproduktion am alten Code gezeigt hat

Gegen den Basis-Commit hinterlässt das Szenario `host-cancellation` ein
Permit mit `outcome: "reserved"` (§2.5). **Genau das ist der Zustand der
beiden historischen Permits.**

---

## 5. Der Fix

`packages/mco-adapter-omp/src/tk15-benchmark-transport.js`:

1. **Die Abrechnung hängt nicht mehr am Generator.** Die Abrechnung ist
   eine eigene, **einmalige** Operation (`settlePermit`) mit einem
   Zustandsautomat (`settled` / `settling`), die von drei Seiten ausgelöst
   werden kann: von der Antwort, vom **AbortSignal** und vom **Close**.
2. **Der AbortSignal rechnet ab.** Sobald der Host seinen Signal feuert,
   rechnet der Transport das Permit ab — auch dann, wenn der Generator
   nie weiterläuft. Der Zustand des Permits hängt damit **nicht** mehr von
   der Kooperation des Hosts ab.
3. **Der Close rechnet ab.** `close()` rechnet **jede** noch offene
   Anfrage ab; die Erweiterung ruft es beim `session_shutdown`, bevor sie
   den Bericht schreibt. Ein Permit bleibt nicht mehr offen zurück.
4. **Der Outcome wird abgeleitet, nicht geraten.** Eine Usage → `ok`; ein
   Status außerhalb 2xx → `http-error`; ein Request auf der Leitung →
   `abandoned`; ein Request, der die Maschine nie verlassen hat →
   `aborted`.
5. **Keine Doppelzählung.** Der Versuch wird **einmal** protokolliert
   (WeakSet), das Permit **einmal** abgerechnet (Zustandsautomat), die
   Usage **einmal** gezählt.

`fixtures/tk14-r15-benchmark-extension.ts`: der Bericht schreibt erst nach
`await owned.close()` — der Bericht kann keine offene Anfrage mehr
verschweigen.

**Unverändert:** die Kompressionsstrategien, die Referenz- und Restore-
Logik, die Aufgaben-Fixtures, die Modellparameter, die Grenzen des
Budgets, die OMP-Installation.


---

## 6. Die Agent-Pfade: E3 Nr. 12 und E3 Nr. 14

### 6.1 Arm B des Laufs E3 Nr. 14 (6 Turns, 10 Werkzeugaufrufe)

Die Sitzung des Laufs E3 Nr. 14 hat **überlebt**; die Werkzeugfolge ist
daraus **vollständig** rekonstruierbar.

| Turn | Request | Modellrolle | Werkzeug | Zweck | Eingang | Ausgang | Kompression | Referenz/Restore | Ergebnis für die Aufgabe | Gemeldete Usage |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 0004 | `mco-r15/mco-r15-model` | `bash`: `ls -la; wc -l test-run.log` | Orientierung | 325 B | 325 B | **umgangen** (`MCO_DIAG_BELOW_MINIMUM_SIZE`) | — | Datei und Umfang bekannt | in 1 232 / out 95 / cache 162 |
| 1 | 0004 | | `bash`: `head -100 test-run.log` | erste 100 Zeilen lesen | 6 294 B | **1 941 B** | **angewandt** (`mco-log-summary`, 103 Zeilen → 30 behalten, 73 weggelassen) | Referenz veröffentlicht, Restore **0** | Fehlerzeile **ohne** Detailtext | |
| 2 | 0005 | | `bash`: `cd … && cat README.md package.json && grep -n "FAIL" test-run.log` | Fehlerzeilen finden | **nicht messbar** | 873 B | **umgangen** (`MCO_DIAG_EVENT_NOT_PATCHABLE`) | — | vier FAIL-Zeilen, aber ohne Meldungen | in 2 122 / out 99 / cache 1 232 |
| 3 | 0006 | | `bash`: `grep -n "FAIL\|not ok\|Error\|error:" \| head -100` | Fehlerblöcke finden | 598 B | 606 B | **umgangen** (`MCO_DIAG_BELOW_MINIMUM_SIZE`) | — | FAIL-Zeilen mit Zeilennummern | in 2 368 / out 117 / cache 2 119 |
| 3 | 0006 | | `bash`: `sed -n '1,120p'` | Loganfang lesen | 7 516 B | **2 253 B** | **angewandt** (120 Zeilen → 34 behalten, 86 weggelassen) | Referenz veröffentlicht, Restore **0** | Detailzeilen **wieder weggelassen** | |
| 4 | 0007 | | `bash`: `sed -n '190,215p'` | Fehler 1 im Detail | 1 666 B | **666 B** | **angewandt** (26 → 8) | Referenz veröffentlicht | Meldung **nicht** enthalten | in 3 455 / out 165 / cache 2 368 |
| 4 | 0007 | | `bash`: `sed -n '310,335p'` | Fehler 2 im Detail | 1 733 B | **757 B** | **angewandt** (26 → 9) | Referenz veröffentlicht | Meldung **nicht** enthalten | |
| 4 | 0007 | | `bash`: `sed -n '435,460p'` | Fehler 3 im Detail | 1 648 B | **680 B** | **angewandt** (26 → 8) | Referenz veröffentlicht | Meldung **nicht** enthalten | |
| 5 | 0008 | | `bash`: `grep -n "FAIL"; echo; grep -c "FAIL"` | Vollständigkeit prüfen | 369 B | 377 B | **umgangen** (`MCO_DIAG_BELOW_MINIMUM_SIZE`) | — | genau vier FAIL-Zeilen | in 4 340 / out 150 / cache 3 455 |
| 5 | 0008 | | `bash`: `grep -n -E "code: ERR_\|Error:\|TypeError:\|AssertionError:"` | Meldungen exakt holen | 369 B | 369 B | **umgangen** (`MCO_DIAG_BELOW_MINIMUM_SIZE`) | — | **endlich** Datei, Zeile und Meldung | |
| 6 | 0009 | | — | Antwort | — | — | — | — | fertige Antwort | in 4 600 / out 419 / cache 4 340 |

**„Eingang"** ist die Größe des Werkzeugergebnisses, **wie die Erweiterung
sie gemessen hat** (die Grundlage der Kompressionsentscheidung); **„Ausgang"**
ist die Größe, **die das Modell tatsächlich gelesen hat** (die Zeile der
Sitzung).

**Summen Arm B (E3 Nr. 14):** 6 Turns, 10 Werkzeugaufrufe, 5 Kompressionen
angewandt, 4 umgangen (`MCO_DIAG_BELOW_MINIMUM_SIZE` × 4,
`MCO_DIAG_EVENT_NOT_PATCHABLE` × 1), 5 Store-Schreibvorgänge, 5
veröffentlichte Referenzen, **0** Restore-Aufrufe, **19 162** gemeldete
Token.

### 6.2 Arm A desselben Laufs (3 Turns, 3 Werkzeugaufrufe)

| Turn | Request | Werkzeug | Ausgang | Kompression | Gemeldete Usage |
|---|---|---|---|---|---|
| 1 | 0000 | `ls -la`, `wc -l test-run.log` | 378 B, 17 B | keine (Bypass-Arm) | in 1 142 / out 96 / cache 159 |
| 2 | 0001 | **`cat test-run.log`** | **37 305 B roh** | keine | in 1 303 / out 41 / cache 1 142 |
| 3 | 0003 | — | — | — | in 14 891 / out 214 / cache 14 888 |

**Summen Arm A (E3 Nr. 14):** 3 Turns, 3 Werkzeugaufrufe, **0**
Kompressionen, **17 687** gemeldete Token (untere Schranke).

### 6.3 Arm A und B des Laufs E3 Nr. 12

Die Sitzung von E3 Nr. 12 ist gelöscht; die Werte stammen aus der
Auswertung.

| Arm | Turns | Werkzeugaufrufe | Kompressionen | Referenzen | Restore | gemeldete Token |
|---|---|---|---|---|---|---|
| A (Bypass) | **5** | **8** | 0 | 0 | 0 | ≥ 22 749 |
| B (MCO) | **2** | **2** | 1 | 1 | 0 | 6 509 |

### 6.4 Die Beobachtungen

| # | Beobachtung | Beleg |
|---|---|---|
| B1 | In **E3 Nr. 14** brauchte der **MCO-Arm 6 Turns und 10 Werkzeugaufrufe**, der **Bypass-Arm 3 Turns und 3**. | §6.1, §6.2 |
| B2 | In **E3 Nr. 12** war es **umgekehrt**: der MCO-Arm brauchte **2 Turns und 2 Werkzeugaufrufe**, der Bypass-Arm **5 Turns und 8**. | §6.3 |
| B3 | **Derselbe Arm** (Bypass) brauchte in E3 Nr. 12 **8** Werkzeugaufrufe und in E3 Nr. 14 **3**. Die Zahl der Werkzeugaufrufe ist eine **Eigenschaft des Modells**, nicht des Arms. | B2, B1 |
| B4 | Der MCO-Arm von E3 Nr. 14 hat die **rohe Logdatei nie gesehen**: jeder seiner Lesezugriffe wurde komprimiert. Der Bypass-Arm las sie **einmal** vollständig (37 305 B). | §6.1, §6.2 |
| B5 | Die Kompression behält die **FAIL-Zeilen** und **verwirft die Detailzeilen**: die Zusammenfassung endet mit `FAIL payments/provider › settles the payment provider` und der abgeschnittenen Folgezeile `    at s`. Das Modell schrieb daraufhin: *„I need to read the full log to get the complete details for each failure."* | Zusammenfassung aus der Sitzung |
| B6 | **Kein Restore** wurde in beiden Läufen ausgelöst (0 Restore-Aufrufe). Die veröffentlichten Referenzen wurden nie benutzt. | `trace.restore` in beiden Auswertungen |
| B7 | Der Provider-Cache trägt den größten Teil beider Summen: 16 189 von 17 687 (Arm A) gegen 13 676 von 19 162 (Arm B). Die **ungecachten** Eingangstoken liegen bei **1 147** gegen **4 441**. | Auswertung E3 Nr. 14 |

### 6.5 Die Hypothesen zum Mehrbedarf in E3 Nr. 14

**Ausdrücklich Hypothesen — aus zwei Läufen wird keine Kausalität
behauptet.**

| # | Hypothese | Stützt | Widerspricht / Grenze |
|---|---|---|---|
| H-A | Die Kompression **verwarf die Detailzeilen** der Fehler und zwang das Modell, in fünf weiteren Lesevorgängen nachzuzochen. | B4, B5; der zusätzliche Bedarf beginnt genau nach der ersten komprimierten Leseoperation. | Ein **einzelner** Lauf. Und: in E3 Nr. 12 brauchte der MCO-Arm **weniger** Schritte (B2). |
| H-B | Die Zahl der Turns ist **Modellstreuung**, nicht Behandlung. | B3: derselbe Arm, 8 gegen 3 Werkzeugaufrufe. | — |
| H-C | Der gemessene Unterschied von **+1 475 Token** misst Behandlung **und** Arbeitsmenge gemeinsam; er ist **kein** Wirkungseffekt der Kompression. | B1 gegen B2: die Richtung wechselte mit der Arbeitsmenge. | — |

**Der Schluss aus B1 bis B3 ist unabhängig von der Hypothese:** die
Turn-Zahl ist zwischen zwei Läufen derselben Aufgabe **nicht stabil** und
hat zwischen E3 Nr. 12 und E3 Nr. 14 **die Richtung gewechselt**. Ein
einzelnes Paar je Arm kann Behandlung und Modellstreuung **nicht**
trennen.

---

## 7. Die Messmethodik

### 7.1 Die fünf Vertrauensklassen

`scripts/tk14-r19-usage-confidence.mjs` führt eine feinere Klassifikation
ein, die die alte Zwei-Zustands-Logik („vollständig" / „Lücke") ersetzt:

| Klasse | Bedeutung | Die Summe des Arms |
|---|---|---|
| `exact-complete-usage` | jede Anfrage hat ihre Usage gemeldet | **exakt** |
| `not-dispatched` | die Anfrage ist **nachweislich** nicht abgefahren | **exakt** — der Verbrauch ist null, keine Lücke |
| `dispatched-without-usage` | die Anfrage ist abgefahren, hat aber keine Usage gemeldet | **untere Schranke** |
| `mathematical-lower-bound` | die Summe ist eine untere Schranke | **untere Schranke** |
| `unknown-request-history` | der Zustand der Anfrage ist nicht rekonstruierbar | **keine** Aussage |

Die Klassen werden **pro Anfrage** vergeben und **pro Arm** verdichtet;
der **Vergleich** sagt, was das Paar noch behaupten darf:

| Fall | Ergebnis |
|---|---|
| beide Arme exakt | der Unterschied ist **gemessen** |
| die Lücke liegt **nur** im Bypass-Arm | die Ersparnis ist **mindestens** die gemessene Differenz — die Schranke ist **bewiesen** |
| die Lücke liegt **nur** im MCO-Arm | der Unterschied kann nur **kleiner** werden — **nichts** ist bewiesen |
| Lücken in **beiden** Armen | weder der Unterschied noch seine Schranke ist bewiesen |
| **unklare Historie** in einem Arm | **keine** Aussage |

### 7.2 Die Wirkung auf die Auswertung

`scripts/tk14-e3-11-live-evaluation.mjs`:

- `evaluateArm` führt die Klassen mit und weist **zwei** Zahlen aus:
  `withoutUsage` (die Löcher in der Summe) und `unknownHistory` (die
  Anfragen, deren Zustand nicht rekonstruierbar ist). Ein Permit, das
  **nachweislich nicht dispatcht** wurde, ist **kein** Loch: sein Verbrauch
  ist null und **keine** unbekannte Größe.
- `compareArms` trägt den Vertrauensvergleich mit (`confidence`) und
  nennt in seinem Grund beide Zahlen.

### 7.3 Die historischen Ergebnisse bleiben unberührt

| Lauf | Arm A | Arm B | Vergleich | Klasse |
|---|---|---|---|---|
| E3 Nr. 12 | `unknown-request-history` (1 von 6) | `exact-complete-usage` | `unknown-request-history` | **4** |
| E3 Nr. 14 | `unknown-request-history` (1 von 4) | `exact-complete-usage` | `unknown-request-history` | **4** |

**Die Artefakte der Läufe wurden nicht angetastet.** Die Klassifikation
liest sie **ausschließlich** (`node scripts/tk14-r19-usage-confidence.mjs`),
und die Regressionstests
(`test/tk14-r19-usage-confidence.test.mjs`) halten beide Formen — Permit
mit und ohne `dispatched`-Feld — **fest auf Klasse 4**.

---

## 8. Die Verifikation

| Prüfung | Ergebnis |
|---|---|
| `npm run guard` | **grün** — 5 Pakete, 232 Dateien, CI-Matrix in Sync |
| `npm run verify` | **grün** — jede Testdatei einzeln, Zählung deckungsgleich |
| `npm test` | **1 672 Tests, 0 Fehler** (1 644 vor diesem Auftrag, **+28** durch die drei neuen Testdateien) |
| `packages/mco-adapter-omp/test/tk15-benchmark-transport.test.mjs` | **16/16 grün** — die 16 bestehenden Regressionen des Transports halten |
| `scripts/tk14-r15-egress-coverage.mjs` | **grün** — alle zehn Egress-Pfade |
| `scripts/tk14-r19-abort-scenarios.mjs` | **GO** — sechs Szenarien, 54 Zusicherungen, 27 Zustandsüberführungen |
| `scripts/tk14-r19-abort-forensics.mjs` | liest beide Ledger: E3 Nr. 14 → Klasse 2, E3 Nr. 12 → Klasse 5 + Cache-Inference |
| `scripts/tk14-r19-usage-confidence.mjs` | beide Läufe → Klasse 4 |

**Es ging kein Request an einen Provider.** Der Mock der Reproduktion
hört ausschließlich auf `127.0.0.1`.

---

## 9. Die Entscheidung: GO/NO-GO für ein weiteres autonomes Live-A/B-Paar

### **NO-GO** für ein weiteres autonomes Live-A/B-Paar **unter der heutigen Methodik**.

| # | Frage | Antwort |
|---|---|---|
| 1 | Ist die **Ursache des `reserved`** geklärt? | **JA** — die Abrechnung hing an der Generator-Fortsetzung; lokal reproduziert und behoben. |
| 2 | Ist der **Verbrauch** des abgebrochenen Requests von E3 Nr. 14 geklärt? | **NEIN** — der Request ist **dispatcht**, die Antwort kam **nie**; die Consumption beim Provider bleibt **UNKNOWN**. |
| 3 | Ist der **Grund** des Host-Abbruchs geklärt? | **NEIN** — der Host hat denselben Request zweimal gesendet und den ersten unbeantwortet gelassen; **nichts** davon steht in der Sitzung. |
| 4| Kann die Auswertung künftig **unterscheiden**? | **JA** — fünf Klassen, `dispatched` im Ledger, `unknownHistory` neben `withoutUsage`. |
| 5| Misst ein weiteres Paar die **Wirkung**? | **NEIN** — die Arbeitsmenge (Turns, Werkzeugaufrufe) dominiert die Tokenzahl und wechselte zwischen zwei Läufen **die Richtung** (+16 240 in E3 Nr. 12, +1 475 in E3 Nr. 14). |
| 6 | Darf unter der **bestehenden** Freigabe gelaufen werden? | **NEIN** — die Freigabe deckt genau **ein** Paar; der Versuch ist beendet. |

### 9.1 Was ein späteres Paar braucht

1. **Eine Freigabe, die die Beobachtung des Abbruchs einschließt** — das
   Ledger trägt jetzt `abandoned`/`dispatched`/`error`; ein Lauf, in dem
   wieder ein Permit `reserved` bleibt, ist ein **neuer** Befund und kein
   bekannter Fall.
2. **Mehr als ein Paar je Arm**, oder ein **paarweise Design** mit
   festem Aufgabensatz und wechselnder Reihenfolge der Arme: die
   Turn-Zahl streut zwischen den Läufen, ein einzelnes Paar kann sie
   nicht mitteln.
3. **Die Arbeitsmenge neben den Token ausweisen** — sie wird es bereits
   (`agentTurns`, `toolCalls`); sie gehört **in** den Vergleich, nicht in
   eine Fußnote.
4. **Keine Tokenaussage aus einem Lauf mit einem Loch im MCO-Arm** — die
   Schranke ist dann nicht bewiesen (§7.1).

### 9.2 Was weiterhin offen ist

| # | Offene Frage | Stand |
|---|---|---|
| 1 | Warum bricht der Host den Request ab? | **offen** — von außen nicht beobachtbar; der Transport protokolliert es künftig, erklärt es aber nicht. |
| 2 | Hat der Provider den abgebrochenen Request **berechnet**? | **offen** — die Cachebilanz belegt die **Annahme**, nicht die Generierung. |
| 3 | Ist die Kompression **ursächlich** für den Mehrbedarf? | **offen** — H-A stützt sie, B3 spricht gegen einen stabilen Zusammenhang; **n = 2**. |

---

## 10. Die Änderungen dieses Auftrags

**Neu**

* `scripts/tk14-r19-abort-scenarios.mjs` — die sechs deterministischen
  Abbruch-Szenarien mit ihren neun Zusicherungen; ausführbar und als
  Modul testbar.
* `scripts/tk14-r19-abort-forensics.mjs` — die Rekonstruktion der
  Abbrüche aus den vorhandenen Artefakten, **lesend**; die fünf Klassen
  und die Cache-Inference.
* `scripts/tk14-r19-usage-confidence.mjs` — die fünf Vertrauensklassen der
  Usage und der Vergleich der beiden Arme.
* `test/tk14-r19-abort-scenarios.test.mjs` — **8** Regressionstests der
  Szenarien.
* `test/tk14-r19-abort-forensics.test.mjs` — **8** Regressionstests der
  Klassifikation.
* `test/tk14-r19-usage-confidence.test.mjs` — **12** Regressionstests der
  Vertrauensklassen und der Unveränderlichkeit von E3 Nr. 12 und E3 Nr. 14.
* `docs/development/tk14-r19-request-abort-forensics.md` — dieses Dokument.

**Geändert**

* `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` — die
  Abrechnung des Permits hängt **nicht** mehr an der Fortsetzung des
  Generators; der AbortSignal und der Close rechnen ab; der Outcome wird
  abgeleitet; `close()` und `idle()` kommen hinzu.
* `fixtures/tk14-r15-benchmark-extension.ts` — der Bericht schreibt erst
  nach `await owned.close()`.
* `scripts/tk14-egress-budget.mjs` — der Ledgerbericht führt das Feld
  `dispatched` je Versuch.
* `scripts/tk14-e3-11-live-evaluation.mjs` — die Auswertung führt die
  Vertrauensklassen und unterscheidet `withoutUsage` von
  `unknownHistory`.
* `docs/planning/external-approvals.md` — der Befund des R19 zum Permit
  0002 des vierzehnten Laufs; die **Klassifikation bleibt Klasse 4**.

**Unverändert:** die Artefakte der Läufe E3 Nr. 12 und E3 Nr. 14, die
Kompressionsstrategien, die Referenz-, Session-, Authority- und
TTL-Prüfungen, die Zeitlimits, die globale OMP-Konfiguration, die
installierte OMP-Binärdatei, die produktive Release-Autorität, die
E3-Freigaben.

Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
Änderung an Kompressionsstrategien, keine Änderung an der OMP-Binary.
