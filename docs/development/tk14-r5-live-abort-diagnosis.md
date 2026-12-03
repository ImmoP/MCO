# TK-14-R5 — Die Live-Abbruchdiagnose

**Status:** **Ursache des Readiness-Platzhalters und des
Empty-Response-Loops sind bewiesen.** Der Readiness-Platzhalter ist
gegen den **echten OMP-Host** mit einem **lokalen Mock** reproduziert
(zeichengleich); die elf leeren Antworten sind gegen den Quelltext des
**Loop-Guards** des Hosts klassifiziert; die **Usage** eines
abgebrochenen Arms geht jetzt in das primäre Ergebnisartefakt ein.
Es gab **keinen** Live-Provideraufruf und **keine** neue E3-Freigabe.

**Datum:** 15.11.2026 · **Host:** OMP 18.20.2 (installiert)
**Route (des untersuchten Laufs):**
`manifest/minimax/MiniMax-M3-subscription`

**Quellen:** `artifacts/e3-live-run-3/bypass-session.jsonl` (das
Sessionprotokoll des dritten Laufs, unverändert),
`artifacts/e3-live-run-3.json` (das Ergebnisartefakt, unverändert),
der **installierte OMP-Host** (`omp.exe`, 18.20.2) und die **lokale
Loopback-Mock** auf `127.0.0.1`.

**Artefakte:** `scripts/real-model-pilot.mjs` (Usage-Abrechnung und
Readiness-Nachweis), `scripts/tk14-r5-readiness-repro.mjs` (die
Offline-Reproduktion), `packages/mco-adapter-omp/test/tk14-abort-usage.test.mjs`
(8 Tests), `packages/mco-adapter-omp/test/tk14-readiness-proof.test.mjs`
(6 Tests).

---

## 1. Kurzbericht in vier Sätzen

1. **Readiness:** Die ersten beiden `cat test-run.log` waren **keine**
   fehlgeschlagenen Dateizugriffe — das **Modell** selbst schickte einen
   bash-Aufruf **mit** `name: "read-test-log"` und einem `ready`-Block
   `{ log: "", port: 1, host: "127.0.0.1", timeout: 1 }`. Der Host
   behandelte ihn als **überwachten Dienst**, wartete **eine Sekunde**
   auf Port 1 (der nie lauscht) und lieferte den **Platzhalter** — die
   Datei wurde nie zugestellt.
2. **Reproduktion:** Genau dieser Aufruf erzeugt gegen den installierten
   Host **zeichengleich** dieselben drei Zeilen, und **derselbe**
   `cat`-Aufruf **ohne** den `ready`-Block liefert die **Datei**.
3. **Empty-Response-Loop:** Die elf leeren Antworten sind **keine**
   leeren Provider-Antworten. Der **lokale Loop-Guard** des Hosts hat
   jeden Strom **mitten im Denken** abgebrochen, nachdem das Modell
   einen 309- bzw. 317-Zeichen-Zyklus **viermal** hintereinander
   wiederholt hatte. Der Provider meldete für diese Versuche
   **keine** Tokens, weil er nie fertig wurde.
4. **Usage:** Das Artefakt meldete `usage.observations: 0`, obwohl der
   Arm **drei** provider-gemeldete Turns hatte — der Pilot rechnete die
   Usage **nach** den Abbruchprüfungen ab und verlor sie dadurch. Die
   Abrechnung steht jetzt **vor** den Abbruchprüfungen.

---

## 2. Teil 1 — Die Readiness

### 2.1 Was das Transkript zeigt

Der dritte Aufruf war der einzige, der die Datei lieferte. Die ersten
zwei lieferten **je drei Zeilen** und sonst nichts:

```
read-test-log: starting pid=26792
NOT ready — readiness timed out after 1s; process state: starting.
Ignored timeout: service-only; readiness follows ready.timeout.
```

Die Ursache steht **nicht** in der Datei, sondern in den
**Werkzeugargumenten, die das Modell selbst geschickt hat**. Aus
`artifacts/e3-live-run-3/bypass-session.jsonl`:

| Aufruf | `name` | `ready` | Ergebnis |
|---|---|---|---|
| 1 (20:15:58,149) | `read-test-log` | `{log:"", port:1, host:"127.0.0.1", timeout:1}` | Platzhalter, `state: "starting"`, `ready: false`, `timedOut: true` |
| 2 (20:16:01,089) | `read-test-log` | `{log:"", port:1, host:"127.0.0.1", timeout:1}` | Platzhalter, `state: "starting"`, `ready: false`, `timedOut: true` |
| 3 (20:16:03,571) | — | — | **Datei** — 39 325 Byte Datei, 39 326 Byte Werkzeugtext |

Der **dritte** Aufruf hatte **weder** `name` **noch** `ready`. Genau
dort liegt der Unterschied.

### 2.2 Der Mechanik im Host

Der Host wertet den `ready`-Block nach den Regeln aus, die im
installierten `omp.exe` (18.20.2) stehen:

- `logReady = !e.spec.ready?.log` — ein **leeres** `log` ist falsy, also
  wird der **Log-Test abgeschaltet**; die Regexprüfung findet nichts.
- `portReady = e.spec.ready?.port === undefined` — `port: 1` ist
  definiert, also ist `portReady` anfangs **falsch** und wird nur
  gesetzt, wenn eine TCP-Verbindung zu `127.0.0.1:1` **gelingt**.
- Solange `!logReady || !portReady`, bleibt der Zustand des Dienstes
  **`starting`**.
- Der Host wartet `ready.timeout` — **eine Sekunde** — und meldet dann
  `NOT ready — readiness timed out after 1s; process state: starting.`

Port 1 ist ein privilegierter Port, auf dem **nichts** lauscht. Die
Verbindung schlägt **dauerhaft** fehl. Das ist kein Timing-Zufall und
kein Rennen: die Prüfung **kann** nicht erfolgreich sein.

Zusätzlich meldete der Host `Ignored timeout: service-only` — weil ein
Aufruf mit `name` **immer** ein Dienst ist, egal was der `timeout`
sagte.

### 2.3 Die Reproduktion (offline, ohne Provider)

`scripts/tk14-r5-readiness-repro.mjs` fährt den **installierten**
OMP-Host gegen einen **lokalen** SSE-Mock auf `127.0.0.1`:

```bash
node scripts/tk14-r5-readiness-repro.mjs --omp "C:/Users/researcher/AppData/Local/omp/omp.exe"
```

Ergebnis (gekürzt):

```json
{
  "providerCalls": 0,
  "placeholderObserved": true,
  "supervisedHadFileContent": false,
  "plainHadFileContent": true,
  "supervisedResults": [
    "read-test-log: starting pid=18356\nNOT ready — readiness timed out after 1s; process state: starting.\nIgnored timeout: service-only; readiness follows ready.timeout."
  ],
  "plainResults": [
    "FAIL  test/parser/tokenizer.test.ts\n  at src/parser/tokenizer.ts:148\n"
  ],
  "conclusion": "the readiness block alone produced the placeholder; the same command without it returned the file"
}
```

Die erste Ergebniszeile ist **zeichengleich** mit der des Live-Laufs.

**Zur Sorgfalt:** Der Mock lässt im überwachten Fall **einen
langlaufenden Dienst** arbeiten (`sleep 30; cat test-run.log`), weil ein
überwachter Dienst **per Definition** ein langlebiger Prozess ist und
die Bereitschaftsprüfung **während** dieses Prozesses läuft. Das ist
**keine künstliche Verzögerung des Skripts**, sondern die
Voraussetzung dafür, dass der Zustand `starting` überhaupt beobachtbar
ist: ein Dienst, der in Millisekunden endet, wird vom Host als
`exited` gemeldet, nicht als `starting`.

### 2.4 Wann war der Host tatsächlich bereit?

**Er war nie für diese Datei bereit.** Es gibt in den drei Aufrufen
**keinen** Readiness-Erfolg: `details.service` trägt in den ersten
beiden `ready: false, timedOut: true`, im dritten gibt es **keinen**
`service`-Block mehr, weil der Aufruf **kein** Dienst war.

Die „Bereitschaft", die der Lauf am Ende zeigt, ist die Bereitschaft
des **Dateisystems**: die Datei lag die ganze Zeit im Arbeitsverzeichnis
(`mco-pilot-bypass-ws-MCh4Jj`) — der dritte Aufruf hat sie gelesen.
Der Host war also **bereit**, der **Aufruf** war es nicht.

### 2.5 Ist ein deterministischer Readiness-Nachweis möglich?

**Ja — und er ist jetzt eingebaut.** Der Pilot liest die Aufgabenbytes
**vor** dem Modelllauf **aus dem Arbeitsverzeichnis des Arms zurück**
und vergleicht sie mit der Aufgabe:

- `proveTaskReadiness(workspace, task)` in
  `scripts/real-model-pilot.mjs` — liest die Datei, vergleicht Länge
  **und** Bytes, und meldet den SHA-256.
- Bei einem Mismatch bricht der Lauf mit `PILOT_TASK_NOT_READY` ab,
  **bevor** ein Provideraufruf stattfindet.
- Jeder Arm trägt seinen Nachweis in `readiness` des Artefakts.

Der Nachweis ist **deterministisch**: er wartet nicht, wiederholt
nicht und schläft nicht. Er beweist aber **nur**, dass die Datei
**da ist** — nicht, dass das Modell sie liest. Das ist eine ehrliche
Grenze, und sie wird benannt: der Nachweis trennt „die Aufgabe war
nicht lesbar" von „das Modell hat sie nicht gelesen".

Was der Nachweis **nicht** behebt: das Modell kann weiterhin einen
Aufruf **mit** `ready`-Block schicken. Dafür gibt es keine
deterministische Vorabprüfung — das Verhalten entsteht **im** Aufruf.
Belegbar ist nur: die Datei **war** da, und der Platzhalter **war**
nicht das Werk, das sie geliefert hätte.

### 2.6 Was **nicht** eingeführt wurde

- **Keine** künstliche Verzögerung. Weder im Pilot noch im Mock wurde
  eine Wartezeit als „Korrektur" eingebaut. Der Readiness-Nachweis
  wartet nicht; die Reproduktion wartet nur so lange, wie der
  **Host** selbst wartet (1 s `ready.timeout`).
- **Keine** Prompt-Änderung und **kein** Task-Set-Wechsel. Die Aufgabe
  bleibt die Aufgabe; nur die **Diagnose** wird schärfer.

---

## 3. Teil 2 — Der Empty-Response-Loop

### 3.1 Die elf leeren Antworten

Das Transkript enthält **14** Assistenten-Turns: **drei** mit
`stopReason: "toolUse"` und Inhalt, **elf** mit `stopReason: "error"`
und `content: []`.

Die elf sind **keine** leeren Provider-Antworten. Jede trägt:

```json
{
  "content": [],
  "usage": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0 },
  "stopReason": "error",
  "errorMessage": "Thinking loop detected: the model repeated near-identical content (repeated an exact 309-character cycle 4× back-to-back). Treating as a stream stall and retrying.",
  "retryRecovery": { "kind": "auto-retry", "status": "superseded", "attempt": 1 }
}
```

### 3.2 Die Klassifikation — vier Fälle, belegt

| Fall | Belegt? | Befund |
|---|---|---|
| **Tatsächlich leere Provider-Antwort** | **nein** | Der Provider lieferte in allen elf Fällen **Inhalt** (sonst gäbe es keinen Zyklus, den der Guard erkannt hätte). `responseId` ist in allen elf Fällen gesetzt (`chatcmpl-…`), der Aufruf **erreichte** also den Provider. |
| **Leere oder verworfene Nachricht durch OMP** | **ja, für alle elf** | Der Host **verwarf** den Strom: der Guard bricht **mitten in der Generierung** ab (`r.abort(...)`), und der Host baut die Nachricht selbst — mit `content: []` und `usage` **allen Nullen**, weil der Provider den **fertigen** Verbrauch nie melden konnte. |
| **Gateway-Response ohne erwartete Inhalte** | **nein** | Die Route antwortete in den drei echten Turns normal (`stopReason: "toolUse"`, echte `usage`). Es gab keine fehlerhafte Gateway-Antwort. |
| **Lokaler Loop-Guard ohne zusätzlichen Provideraufruf** | **teilweise** | Der **Guard** ist lokal (im Host, nicht in MCO, nicht in der Route). Er ist aber **nicht** der Grund für den **nullten** Verbrauch: jeder der elf Versuche **hat** einen Provideraufruf ausgelöst (`responseId` vorhanden, `duration`/`ttft` gemessen). Der Verbrauch ist null, weil der **Provider** für einen **abgebrochenen** Strom keine Tokens meldet. |

### 3.3 Der Guard, im Quelltext des Hosts gelesen

Der installierte Host enthält den Guard als `packages/ai/src/utils/thinking-loop.ts`:

- Der Puffer ist **4096** Zeichen (`ox`), das **Prüfintervall** **128**
  Zeichen (`sx`), die **Mindestlänge** **180** Zeichen (`cx`), die
  **maximale Zykluslänge** **1024** Zeichen (`px`).
- `ux(e)` ist ein **Periodizitätsprüfer** (KMP-artig) über den Puffer.
  Er verlangt: Länge ≥ 180, Periode ≤ `min(1024, ⌊L/3⌋)`, und
  Wiederholungszahl `1 + ⌊a[u]/u⌋ ≥ 4` (für Perioden ≤ 60 Zeichen).
- Für eine Periode mit Buchstaben genügt `u · f ≥ 180`; enthält sie
  einen Zeilenumbruch, genügt `u · f ≥ 1024`.
- **309 × 4 = 1236** ≥ 180 → die Meldung. **317 × 4 = 1268** ebenso.

Die Meldung `repeated an exact 309-character cycle 4× back-to-back` ist
damit **rechnerisch** nachvollziehbar: das Modell hat ~1236 Zeichen
**fast identischen** Inhalt geliefert.

**Der Abbruch:** Der Guard ruft `r.abort(zi(new Error("Thinking loop detected"), …))`
und schiebt eine Fehlernachricht. Der Host baut daraus `KY(...)` mit
`content: []` und `usage` **allen Nullen** — sofern der Provider bis
dahin **keinen** Verbrauch gemeldet hat.

### 3.4 Der Abbruch selbst

Zehn der elf Versuche tragen `retryRecovery.status: "superseded"` und
`attempt: 1…10`. Der elfte trägt:

```
Retry budget exhausted after 10 retries: Thinking loop detected: …
```

und **kein** `retryRecovery` — er ist der **endgültige** Fehler. Der
Host endete mit **Exit-Code 1**, der Pilot meldete `PILOT_OMP_FAILED`.

Zu **jedem** der zehn superseded-Versuche schrieb der Host **eine**
`thinking-loop-redirect`-Notice in die Session — als **Kind** genau
dieses Fehlerturns (die `parentId` der Notices sind die `id`s der zehn
superseded-Turns). **Keine** davon ist eine Providerantwort, sondern
eine **lokale Korrektur-Notice** des Hosts; der elfte, endgültige
Fehler hat **keine** Notice mehr.

### 3.5 Die zeitliche Reihenfolge — der entscheidende Punkt

```
20:15:52  Auftrag
20:15:58  Turn 1 → bash(cat test-run.log) → PLATZHALTER
20:16:01  Turn 2 → bash(cat test-run.log) → PLATZHALTER
20:16:03  Turn 3 → bash(cat test-run.log) → DATEI (39 325 Byte)
20:16:08  Turn 4  → leer (Loop-Guard, 309er-Zyklus)
   …      Turn 5 … Turn 13 → leer (Loop-Guard)
20:17:20  Turn 14 → leer (Loop-Guard, Versuch 10)
20:17:32  Abbruch: „Retry budget exhausted after 10 retries"
```

**Der Loop begann nach dem erfolgreichen Lesen.** Der dritte Aufruf
hatte die Datei geliefert; die Denkschleife kam **danach**. Die beiden
Platzhalter sind damit **nicht** die Auslöser des Loops — sie sind der
Grund, warum der Agent **zweimal** las.

Das stützt die bereits in §22.2 der Laufdokumentation formulierte
Bewertung: die Ursache des Abbruchs liegt in der **Modellinteraktion
auf einer 39-KB-Werkzeugausgabe**, nicht in der Kompression und nicht
in der Readiness.

---

## 4. Teil 3 — Die Usage bei Abbruch

### 4.1 Der Fehler

`scripts/real-model-pilot.mjs` rechnete die Usage **nach** den
Abbruchprüfungen ab. Bei `PILOT_OMP_FAILED` (`break` in der
Arm-Schleife) wurde die Abrechnung **übersprungen**. Ergebnis im
Artefakt des dritten Laufs:

```json
"usage": { "observations": 0, "inputTokens": 0, "outputTokens": 0, … },
"usageByArm": { "bypass": { "observations": 0, … }, "mco": { "observations": 0, … } }
```

Obwohl das Transkript **drei** provider-gemeldete Turns trägt:

| Turn | input | output | cacheRead | total | stopReason |
|---|---|---|---|---|---|
| 1 | 2 514 | 157 | 128 | 2 799 | `toolUse` |
| 2 | 163 | 157 | 2 688 | 3 008 | `toolUse` |
| 3 | 129 | 97 | 2 944 | 3 170 | `toolUse` |
| **Summe** | **2 806** | **411** | **5 760** | **8 977** | — |

Das Artefakt war damit **nicht nur unvollständig, sondern falsch**: es
sagte, der Lauf habe **keine** Tokens verbraucht. Der Lauf hatte
**8 977** verbraucht. (`docs/development/e3-live-ab-run.md` §21 hat das
damals aus dem Transkript nachgetragen — das Artefakt selbst blieb
unverändert und falsch.)

### 4.2 Die Korrektur

- `accountSessionUsage({ turns, ledgers })` in
  `scripts/real-model-pilot.mjs` — eine neue, exportierte Funktion, die
  die Turns **einmal** in die drei Ledger bucht: den **Aufgaben-**Ledger
  des Arms, den **Lauf-**Ledger des Arms und den **Gesamt-**Ledger.
- Die Abrechnung steht jetzt **vor** der ersten Abbruchprüfung. Jeder
  Arm, der startet, trägt seine Usage — auch wenn er danach abbricht.
- **Nichts wird erfunden:** ein Turn ohne Input-Zahl beiträgt `null`
  (nicht `0`), und eine Session **ohne** gemeldeten Turn trägt **nichts**
  bei. Der `USAGE_UNVERIFIABLE`-Abbruch bleibt bestehen — er greift
  jetzt **nach** der Abrechnung, ändert aber nichts an ihr, weil eine
  leere Session nichts beiträgt.

### 4.3 Die Negativtests

`packages/mco-adapter-omp/test/tk14-abort-usage.test.mjs` (8 Tests) —
**ohne** Providerzugriff; der Abbruch wird über einen **eingesetzten
OMP-Runner** und eine handgeschriebene Sessiondatei gefahren:

| Test | Prüft |
|---|---|
| Abbruch nach **einem** erfolgreichen Response | `observations: 1`, `inputTokens: 2514`, `billableTokens: 2671`; der **zweite** Arm bleibt bei `0` |
| Abbruch nach **mehreren** erfolgreichen Responses | `observations: 3`, `inputTokens: 2806`, `totalTokens: 8977` — **zeichengleich** mit der Transkripttabelle oben |
| Abbruch nach **keinem** erfolgreichen Response | `observations: 0`, alle Summen `0` — **nichts wird erfunden** |
| Lauf- und Arm-Zähler sind dieselbe Zahl | keine Doppelzählung |
| Der fehlgeschlagene Request zählt **einmal** | `providerCalls: 1` |

Die ersten beiden Tests **scheitern** gegen den alten Stand
(`0 !== 1`, `0 !== 3`) — sie sind echte Regressionstests und wurden
gegen die alte Fassung geprüft.

### 4.4 Nicht gemeldete Usage bleibt unbekannt

Der `UsageLedger` bucht `null` als `null`, nicht als `0`, und zählt die
Lücken in `observationsWithoutInput` / `observationsWithoutOutput`.
`complete: false` zeigt, dass die Summe **unterzeichnet** ist. Der
Ausschnitt im Test prüft das: ein Turn **mit** Output-Zahl und **ohne**
Input-Zahl ergibt `inputTokens: 0`, `outputTokens: 42`,
`observationsWithoutInput: 1`, `complete: false`.

---

## 5. Teil 4 — Die Abnahme

| # | Prüfung | Ergebnis |
|---|---|---|
| 1 | `npm run guard` | **OK** — 5 Pakete, Richtungs- und Formatregeln halten, 0 externe Lockfile-Pakete; Toolchain 172 Dateien; CI-Matrix in Sync |
| 2 | `npm run verify` | **OK** — 85 Testdateien, **1357 Tests**, 0 Fehler |
| 3 | Native OMP-Hostintegration | **OVERALL PASS** (18 Prüfungen) |
| 4 | Native Restore-Abnahme | **16 PASS, 0 FAIL, 0 BLOCKED** |
| 5 | Offline-Abnahme R3 | `ok: true`, 3/3 Arme |
| 6 | Offline-Abnahme R4 | `ok: true`, 3/3 Arme |
| 7 | Offline-Preflight des Piloten | `requestCheck.ok: true`, `settlement.ok: true`, `extensionLoaded: true`, **kein** Provideraufruf |
| 8 | Dry-Run `--task-set tk14-r3-log` | `providerCalls: 0`, `taskSet: "tk14-r3-log"`, `taskCount: 1`, `bytes: 39325` |
| 9 | Readiness-Reproduktion (offline) | `placeholderObserved: true`, `plainHadFileContent: true` |
| 10 | Abbruch- und Usage-Tests | 8 + 6 Tests grün; die Negativtests gegen den alten Stand geprüft |

**Es gab keinen Live-Provideraufruf, keine neue E3-Freigabe, keinen
Push, keinen Merge und keine GitHub Actions.**

---

## 6. Die verbleibenden Unsicherheiten

1. **Wer hat den `ready`-Block erfunden?** Das Modell. Das Transkript
   belegt, dass der Block **in den Werkzeugargumenten des Modells**
   stand — nicht in der Aufgabe, nicht im Prompt der Aufgabe und nicht
   im Pilot. **Warum** das Modell diesen Aufruf wählte, ist aus dem
   Transkript **nicht** ableitbar: der Denktext, der zur Wahl führte,
   wurde nie gespeichert (der Host verwirft ihn mit der Schleife).
   Das ist eine **offene** Frage, keine belegte Ursache.
2. **Der Readiness-Nachweis beweist die Datei, nicht das Lesen.** Er
   trennt „nicht lesbar" von „nicht gelesen". Er kann nicht erkennen,
   dass ein Aufruf mit `ready`-Block am Host vorbeiläuft. Das wäre nur
   durch eine **Werkzeugebene**-Änderung möglich (etwa ein `ready` ohne
   Port), und die ist **nicht** Teil dieser Aufgabe und **nicht**
   ausgeführt worden.
3. **Die Flakiness der Offline-R3-Abnahme.** In **einem** von sieben
   Läufen meldete der Arm `restore-bare` `MCO_R4_HOST_DID_NOT_RUN`
   („the host recorded no tool result at all"). **Sechs** Läufe waren
   grün — **drei davon vor** und **drei danach** der Änderung. Der
   Auslöser ist damit **nicht** die Änderung; die Ursache der
   Flakiness ist **nicht** untersucht.
4. **Der Verbrauch der elf Loop-Guard-Versuche ist unbekannt.** Der
   Provider meldete `0`. Ob der Gateway **trotzdem** etwas berechnet
   hat, ist aus den Artefakten **nicht** belegbar — der Pilot hat diese
   Versuche nie gesehen. Auf einer Flat-Route ohne Dollar-Figur ist die
   Frage praktisch, aber sie bleibt offen.
5. **Ein vierter Live-Lauf ist nicht erfolgt.** Die E3-Freigabe ist
   verbraucht; ein erneuter Live-Lauf braucht eine **neue** menschliche
   Freigabe. Ob das Modell auf dieser Route **ohne** die Platzhalter
   antwortet, ist **ungeprüft** — der dritte Lauf lieferte die Datei,
   und die danach folgenden elf leeren Antworten sind eine Eigenschaft
   des Modells **auf einer 39-KB-Ausgabe**, nicht der Readiness.

---

## 7. Der Stand

Der dritte Lauf bleibt, wie er war: **keine** A/B-Messung, **kein**
Beleg für die Kompressionswirkung. Die **dritte E3-Freigabe bleibt
verbraucht**; E1, E2 und E4–E8 bleiben nicht erteilt.

Was TK-14-R5 beiträgt, ist **kein** neuer Messwert, sondern eine
**belastbare Diagnose** und **zwei** Korrekturen an der Messbarkeit:
der Pilot verliert bei einem Abbruch **keine** Usage mehr, und er
beweist **vor** dem Modelllauf, dass die Aufgabe **da** ist.

Der Live-Nachweis der Kompressionswirkung bleibt offen und braucht
eine **neue** menschliche E3-Freigabe.
