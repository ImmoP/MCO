# TK-14/R38 — Exitcode-13-Forensik und gezielte Lifecycle-Reparatur

**Version:** `R38-v1`
**Stand:** 20.11.2026
**Status:** `READY_FOR_NEW_E3_REVIEW`
**Live-Freigabe:** **NEIN** — R38 hat keinen Freigabetoken (`R38_TOKEN_SHA256 = null`)
**Providerrequests durch diese Arbeit:** `0`
**Providerrequests des R37-Laufs vom 20.11.2026:** **`0`** (bewiesen, §2)

---

## 1. Gesicherte Ursache des Exitcodes 13

**Ein Modulzyklus mit Top-Level-`await`.** Nicht der Shutdown, nicht das
Relais, nicht `await relay.close()` in Zeile 851, nicht der Child-Timeout.

### Die Kante

```
tk14-r37-rehearsal.mjs   ── static  ──▶  tk14-r37-live.mjs      (16 Bindings, Zeile 46–58)
tk14-r37-live.mjs        ── dynamic ──▶  tk14-r37-rehearsal.mjs (Zeile 771: fixtureText)
```

`tk14-r37-live.mjs` holt die Fixture aus dem **Rehearsal-Modul**, das
seinerseits den Live-Runner statisch importiert. Beide Module haben
Top-Level-Code: `tk14-r37-live.mjs` ein `await` im Main-Guard (Zeile 1254),
`tk14-r37-rehearsal.mjs` ein `await runRehearsal(...)` im eigenen Main-Guard
(Zeile 851).

### Der Ablauf, der zu 13 führt

Wird `tk14-r37-live.mjs` als **Einstieg** gestartet, liegt sein Modul-Job
auf dem Auswertungsstapel. Sein `await import('./tk14-r37-rehearsal.mjs')`
(Zeile 771, mitten im Lauf, nach `spendRelease` und `mkdtemp`) verlangt ein
Modul, das `tk14-r37-live.mjs` **statisch** importiert — also den Job, der
gerade wartet. Der Rehearsal-Job kann nicht fertig werden, weil sein
Abhängigkeits-Job auf ihn wartet. Es gibt keine Ausnahme: der Event-Loop
wird leer, und Node beendet den Prozess mit `13`
(`Detected unsettled top-level await`).

### Reproduziert, nicht vermutet

| Form | Ergebnis |
|---|---|
| Minimalpaar mit genau dieser Kante (`entry` → dynamisch `other` → statisch `entry`) | **Exit 13**, `Detected unsettled top-level await` |
| Dieselbe Form mit einem Blattmodul statt des Zyklus | **Exit 0** |
| `node scripts/tk14-r37-live.mjs --omp …` (echter Einstieg, ohne Token) | **Exit 13** |
| `node scripts/tk14-r37-rehearsal.mjs --omp …` (Gegenrichtung, mit Host) | **hängt**, `timeout` nach 20 s (Exit 124) |
| `node --test test/tk14-r37-live.test.mjs` (Import als **Bibliothek**, kein Einstieg) | 33/33 grün — deshalb blieb der Fehler unentdeckt |

Der letzte Punkt ist der Grund, warum die 33 Offline-Tests den Fehler nicht
fanden: kein Test startete `tk14-r37-live.mjs` als **Prozess**. Der Zyklus
tritt nur auf, wenn die Datei der Einstieg ist.

### Die Beweislücke, die das schließt

`%TEMP%\mco-r37-live-3Vscot` (angelegt `22:47:14.619`, letzte Änderung
`22:47:14.622`) enthält **fünf leere Verzeichnisse und null Dateien**:

```
agent/  beta-store/  isolation/  ledger/  project/     (0 Dateien)
```

Genau dieses Präfix (`mco-r37-live-`) erzeugt `mkdtemp` in Zeile 776. Die
Verzeichnisse entstehen in Zeile 790, die Fixture wird in Zeile 792
geschrieben — **vor** dem `await import` in Zeile 771 liegt nichts davon.
Dass das Verzeichnis leer blieb, heißt: der Lauf starb **vor** dem ersten
`writeFile`. Der Modulzyklus sitzt genau dort. Es gibt keine zweite
Erklärung, die zu einem leeren Verzeichnis und Exitcode 13 zugleich passt.

Kontrollprobe: derselbe Code mit erreichbarer Fixture (kein Zyklus, R38)
schreibt im ersten Lauf `agent.db`, `config.yml`, `models.yml`,
`r37-binding.yml`, Session-`.jsonl`, Permit `0000.json` und den
Transportbericht ins Arbeitsverzeichnis. Der Unterschied ist der Zyklus,
nicht der Host.

---

## 2. Anzahl der beim R37-Lauf versendeten Providerrequests

**Antwort: `0`.**

Nicht geschätzt, sondern aus vier unabhängigen Messungen, die alle
übereinstimmen:

| Beweis | Stand | Aussage |
|---|---|---|
| **Ledger-Permits** | `mco-r37-live-3Vscot/ledger/` — **0 Dateien** | kein Permit vergeben ⇒ kein Dispatch |
| **Dispatch-Zähler** | kein Transportbericht vorhanden | der Transport wurde nie erzeugt |
| **Transportbericht** | `agent/` — **0 Dateien**, kein `tk14-r37-transport-report.json` | die Erweiterung wurde nie instanziiert |
| **OMP-Sessiondateien** | `agent/` leer, `project/` leer | kein Hostprozess gestartet |
| **Relay** | Prozess starb vor `startRelay` (Zeile 800) | kein Listener, kein Upstream-Socket |
| **Temp-Baum** | 5 Verzeichnisse, 0 Dateien, mtime 3 ms nach Anlage | Abbruch unmittelbar nach `mkdtemp` |

Der Permit wird **vor** dem Socket genommen (Ledger-Semantik des
Transports). Ohne Permit-Datei auf der Platte hat kein Request das Haus
verlassen. Der Beweis ist strukturell, nicht graduell: es gibt keinen
Pfad von „kein Permit" zu „Byte beim Provider".

Zusätzlich: `mco-r37-live-3Vscot` hat **keinen** Relay-Port, keine
Listener-Adresse, keinen offenen Socket im Journal — weil kein Journal
existiert. Der Prozess endete vor der ersten Netzwerkoperation.

### Was **nicht** gemessen wurde und deshalb `UNKNOWN` bleibt

| Größe | Status | Grund |
|---|---|---|
| HTTP-Status der R37-Antwort | **UNKNOWN** | kein Request, kein Status; nicht messbar |
| Provider-Usage | **UNKNOWN** | kein Request, keine Usage; nicht messbar |
| Antworttext des Modells | **UNKNOWN** | kein Request |

Diese drei sind nicht null — sie sind **nicht gemessen**. R38 schreibt sie
deshalb als `usageClassification: 'UNKNOWN'` und `usageKnown: false`, nicht
als `0`.

### Der Verbrauch der Freigabe

Der Marker existiert und ist **verbraucht**:

```
.runtime/r37/live-runs/b18b0f8a…336b.json
sha256(File) = 9635c2e1…a574
consumedAt   = 2026-11-20T21:47:14.614Z      (22:47:14 lokal)
processId    = 21200
implementationDigest = 8bb3f478…2a85          (= der R37-Digest, unverändert)
```

Also: Freigabe **verbraucht: ja**, Providerrequests: **0**. Der Token ist
verbrannt, ohne dass ein Byte das Haus verlassen hat. Genau dieser
Zustand ist der Schaden, den R38 mit dem Journal verhindert: die Aussage
„null Requests" hing an einem Beweis, den der Lauf selbst nicht führte.

### Was ich **nicht** getan habe

Der R37-Lauf wurde **nicht** wiederholt. `MCO_R37_RELEASE_TOKEN` wurde nicht
gesetzt, gelesen oder ausgegeben. `MCO_R37_RELEASE_TOKEN`-Dateien
(`Downloads/MCO_R37_token_local.txt`, 46 Byte) wurden **nicht geöffnet**.
Kein Providerrequest wurde ausgelöst. Die Beweisverzeichnisse
`mco-r37-live-3Vscot` und `mco-r37-live-gPu26O` sind unverändert und
nicht gelöscht.

> **Hinweis zu `mco-r37-live-gPu26O`:** Dieses Verzeichnis stammt aus
> **meiner eigenen** Offline-Probe dieser Sitzung (23:01, Upstream
> `http://127.0.0.1:50623`, HTTP 502, `usage: null`,
> `usageClassification` nicht gemessen). Es ist **kein** R37-Beweis und
> nicht Teil der Forensik. Ich habe es behalten, weil es als Kontrollprobe
> belegt, dass derselbe Code mit erreichbarer Fixture ein vollständiges
> Journal schreibt. Es enthält einen lokalen Permit `0000.json` gegen einen
> Loopback-Port — kein Providerkontakt.

---

## 3. Der minimale R38-Fix

Vier Dateien. Keine R36- oder R37-Datei angefasst.

| Datei | Rolle | Bytes |
|---|---|---|
| `scripts/tk14-r38-fixture.mjs` | **Blattmodul** ohne Repository-Importe; `fixtureText()` und `R38_TASK`; bricht den Zyklus an der Wurzel | 1 953 |
| `scripts/tk14-r38-journal.mjs` | dauerhaftes Minimaljournal, `appendFileSync`, neun Pflichtfelder, erster Datensatz im Konstruktor | 5 535 |
| `scripts/tk14-r38-live.mjs` | Runner: begrenzter Relay-Shutdown, `http.request` statt `fetch`, Prozessbaum-Kill, Journal-first | 62 467 |
| `scripts/tk14-r38-rehearsal.mjs` | Generalprobe mit echtem Kindprozess | 14 077 |
| `test/tk14-r38-lifecycle.test.mjs` | 16 Offline-Tests, davon 2 mit echtem Kindprozess | 23 198 |

**R38-Implementierungsdigest:**
`93b5cf711df03c8b419410c643fe25cd26b227ba529fc4d3f4be20c29a005d4c`
(über `R38_CODE` = fixture, journal, live, test — Pfad + Bytes, Null-getrennt)

Die Fixture-Datei `fixtures/tk14-r37-live-extension.ts`
(`84162734…cfdb`) ist **unverändert** und wird als Host-Seite benutzt; R38
pinnt ihren Digest und prüft ihn bei jedem Lauf.

### Die vier Reparaturen und warum jede nötig ist

**(1) Zyklus entfernt.** `fixtureText()` liegt in einem Blatt. Weder
`tk14-r38-live.mjs` noch `tk14-r38-rehearsal.mjs` importiert den jeweils
anderen. Die Asymmetrie (statisch vs. dynamisch) ist damit weg. Die
R38-Testdatei prüft das **strukturell**: sie liest die Importkanten der drei
R38-Module und führt eine DFS auf Zyklen aus — sie führt die Module nicht
aus.

**(2) `fetch` → `http.request` mit `agent: false`.** Beim Abbruch legt
Undici einen **Ersatzsocket** an. Gemessen:

```
CONNECTION #1 → REQUEST #1 → abort → fetch rejects → CONNECTION #2
conns 2, requests 1
```

Das verletzt den Auftrag wörtlich: „Ein Timeout darf weder einen
zusätzlichen Providerrequest auslösen". Mit `http.request` und
`request.destroy()`:

```
conns 1, requests 1
```

Der zweite Socket ist damit **ausgeschlossen**, nicht bloß unwahrscheinlich.

**(3) `close()` ist begrenzt.** R37s
`close: () => new Promise((resolve) => server.close(resolve))` wartet ohne
Frist. Ein Keep-Alive-Socket oder eine laufende Weiterleitung hält es
unbegrenzt offen. R38:

1. `server.close()` — keine neuen Verbindungen, `closed = true` weist
   späte Requests mit 503 ohne Socket ab;
2. `closeIdleConnections()` — Keep-Alive sofort frei;
3. ein `AbortController` bricht alle laufenden Weiterleitungen ab
   (idempotent, kein neuer Socket);
4. `waitUntil(...)` mit `timeoutMs` (`R38_TIMING.relayCloseMs = 2000`);
5. nach Ablauf `socket.destroy()` je verbliebenem Socket +
   `closeAllConnections()`;
6. Rückgabe `{ closed, forced, waitedMs, openAtClose, pendingForward,
   aborted, socketsDestroyed, openForwards, openSockets }`.

Wiederholtes `close()` liefert dasselbe Objekt (idempotent, gemessen).

**(4) Child-Timeout beendet den Baum.** `child.kill()` erreicht unter
Windows nur den direkten Kindprozess; ein Enkel (der `bash`-Toolaufruf des
Hosts) überlebte und hielte das Relais offen. R38: `taskkill /pid <pid> /T
/F` unter Windows, `process.kill(-pid)` auf POSIX (Kind läuft `detached`).
`--version` hat eine Frist von 30 s; R37 hatte keine.

### Was der Fix **nicht** anfasst

- Keine Änderung an `packages/**` (Transport, Ledger, Store, Beta).
- Keine Änderung an `fixtures/tk14-r37-live-extension.ts`.
- Keine Änderung der Kompressions- oder Wiederherstellungsalgorithmen.
  R38 benutzt die eingefrorene R37-Erweiterung, deren Bytes gepinnt sind.
- Keine Änderung an `scripts/tk14-r37-*.mjs`.

---

## 4. Aufgaben B und C im Einzelnen

### Der begrenzte Shutdown im Bericht

Jeder Lauf trägt:

```json
"shutdown": {
  "relay": { "closed": true, "forced": false, "waitedMs": 1,
             "openAtClose": 0, "pendingForward": 0, "aborted": 0,
             "socketsDestroyed": 0, "openForwards": 0, "openSockets": 0 },
  "relayState": "closed",
  "classification": "CLEAN"
}
```

`forced: true` klassifiziert als `MCO_R38_LIVE_RELAY_SHUTDOWN_FORCED`, und
der Check `the-relay-shutdown-was-bounded-and-complete` wird **rot**, wenn
Sockets offen bleiben. Der Shutdown ist eine Messung, keine Zusicherung.

### Das Journal (Aufgabe C)

Neun Pflichtfelder in **jedem** Datensatz, plus Zustandskopie statt Delta
(eine abgeschnittene Datei bleibt lesbar):

| Feld | Bedeutung |
|---|---|
| `phase` | `start`, `preconditions`, `history`, `runtime`, `refused`, `rehearsal-start`, `release-spent`, `relay-start`, `relay-up`, `child-start`, `child-timeout`, `child-exit`, `relay-close`, `relay-closed`, `report`, `cleanup`, `error`, `aborted` |
| `releaseConsumed` | `false`, bis `spendRelease` erfolgreich war |
| `grantedDispatches` | Permits ohne `refused` |
| `dispatchedDispatches` | Permits mit `dispatched: true` |
| `openRequests` | `relay.openForwards` zum Zeitpunkt des Datensatzes |
| `httpStatus` | erster gemessener Upstream-Status, sonst `null` |
| `childExitCode` | `null`, solange das Kind läuft |
| `relayShutdown` | `not-started` → `running` → `clean`/`forced` |
| `errorClassification` | `NONE` oder ein Code; wird **nie** auf einen Erfolg zurückgesetzt |

Ort: `.runtime/r38/journals/<runId>.jsonl` — **außerhalb** von `%TEMP%`.
`appendFileSync`, weil ein asynchrones `appendFile` in einem
`process.on('exit')`-Handler nichts mehr schreibt. Der **erste** Datensatz
entsteht im Konstruktor, also **vor** jeder Vorbedingung; ein Lauf ohne
Journal startet nicht (`MCO_R38_LIVE_NO_JOURNAL`).

Ein fehlgeschlagener Cleanup ist getestet: das Arbeitsverzeichnis wird
entfernt, das Journal bleibt, und der `report`-Datensatz ist der letzte.

### Freigabe

`R38_TOKEN_SHA256 = null`. R38 erbt die R37-Freigabe **nicht**; ein
Live-Start wird mit `MCO_R38_LIVE_NO_RELEASE_PIN` verweigert, **bevor** ein
Marker entsteht oder ein Socket geöffnet wird. Getestet: auch mit einem
R37-förmigen Token wird **kein** Marker geschrieben (`spent.file === null`).

---

## 5. Offline-Abnahme

`node --test test/tk14-r38-lifecycle.test.mjs` → **16/16 grün**,
Windows nativ, Node `v24.18.0`, Dauer ≈ 10,6 s.

| # | Test | Was er beweist |
|---|---|---|
| 1 | `R38/A: … cycle … ends in exit 13` | Kindprozess: die R37-Kante erzeugt **Exit 13** und `unsettled top-level await` |
| 2 | `R38/A: … without the cycle finishes normally` | dieselbe Form mit Blatt → **Exit 0** |
| 3 | `R38/A: … no import cycle` | DFS über die Importkanten der drei R38-Module: azyklisch |
| 4 | `R38/A: … starts as an entry point … never exit 13` | echter Prozess: Exit **2**, `NOT_RUN`, Journal vorhanden, 0 Requests |
| 5 | `R38/B: … drains and closes within the bound` | 200-Antwort, `forced:false`, `waitedMs ≤ 2000`, 1 Request vor und nach dem Close |
| 6 | `R38/B: … failed upstream … not retried` | toter Port → **502**, 1 Socket, `upstreamAnswered:false`, `usage:null`, `usageKnown:false` |
| 7 | `R38/B: … never drains forces the shutdown` | stummer Upstream, Frist 250 ms → `forced:true`, `waitedMs ≤ 400`, **1** Upstream-Verbindung, **1** Request |
| 8 | `R38/B: close() is idempotent` | zwei `close()` liefern dasselbe Objekt, 0 offen |
| 9 | `R38/B: a request … is refused without a socket` | zweiter Request → 429 am Relais-Limit, 1 Upstream-Hit |
| 10 | `R38/C: journal exists before and survives a failed cleanup` | 3 Datensätze, alle neun Felder im letzten, Zustand nach Cleanup-Verlust lesbar |
| 11 | `R38/C: journal refuses … without a version binding` | ohne Digest/Verzeichnis kein Journal |
| 12 | `R38/D: historical digests are unchanged` | R37 `8bb3f478…2a85`, R36 `7e4dfe3e…37d5`, R37-Fixture `84162734…cfdb` |
| 13 | `R38/D: fixture byte-identical to R36 and R37` | 2026 Byte, `svc-003`/`svc-017` an Ort und Stelle |
| 14 | `R38/D: unknown usage reported as unknown` | `NOT_RUN` trägt kein `usageComplete`, 429-Pfad `not-exercised` |
| 15 | `R38/D: no R38 release pinned … not inherited` | `spendRelease` verweigert, `file === null`, Budget ohne Retry/Fallback |
| 16 | `R38/E: the full chain … real child` | **Generalprobe**: echtes `omp.exe`, Kind-Exit 0, Journal `start → … → report → cleanup`, `report.relayShutdown === 'clean'`, 3 Requests / 3 Permits, Restore byte-identisch, produktiver Store unberührt |

Zusätzlich als eigenständiges Werkzeug:

```
node scripts/tk14-r38-rehearsal.mjs --omp <abs>/omp.exe
→ verdict=PASS, 10/10 checks
  the-run-started-and-the-child-exited          started=true exitCode=0
  the-relay-shutdown-is-bounded-and-complete    forced=false waitedMs=1 open=0/0
  the-journal-exists-and-carries-every-field    10 records, last cleanup
  the-journal-survived-the-cleanup              removed=true records=10
  the-relay-and-the-ledger-agree                3 at the relay, 3 permits
  no-request-was-sent-twice                     observed=3 unknownUsage=0
  the-structured-call-was-executed              3 requests, 3 tool results
  the-original-was-restored-byte-identically    2026 of 2026 bytes
  the-productive-store-was-not-touched          entries unchanged
  no-provider-request-left-the-machine          http://127.0.0.1:50440/v1
```

Die R37-Suite bleibt unverändert grün: `test/tk14-r37-live.test.mjs`
**33/33**, Dauer ≈ 53 s, ausgeführt in dieser Sitzung.

### Die Anforderung „Windows, Linux, macOS"

- Kein `taskkill` außerhalb von `process.platform === 'win32'`; POSIX
  benutzt `process.kill(-pid)` auf eine eigene Prozessgruppe
  (`detached: process.platform !== 'win32'`).
- Kein Shell-Aufruf, keine Pfadtrenner-Annahme: alle Pfade über
  `path.join`/`path.resolve`.
- Kein `fetch` mit Plattformverhalten; `http.request` ist plattformneutral.
- `appendFileSync` und `mkdirSync` sind plattformneutral.
- Fristen sind Zahlen, keine Signale.

---

## 6. Ergebnis

**`READY_FOR_NEW_E3_REVIEW`**

Begründung: Der Exitcode 13 ist **reproduziert** und auf eine einzelne,
benannte Ursache zurückgeführt (Modulzyklus mit Top-Level-`await`); der
Fix ist minimal, offline nachgewiesen, und die Zahl der R37-Requests ist
mit `0` **bewiesen** statt behauptet. R38 ist **nicht** live-freigegeben:
es gibt keinen Token, und das ist Absicht.

**Offen für den E3-Review:**

1. Ein neuer Freigabetoken muss menschlich erteilt und in
   `R38_TOKEN_SHA256` gepinnt werden. R38 verweigert bis dahin jeden
   Live-Start — das ist die geprüfte Grenze, nicht ein Mangel.
2. Der Live-Pfad (`rehearsal: null`) ist offline nur bis zur
   Vorbedingungsprüfung gelaufen (Exit 2, `NOT_RUN`). Die Kette dahinter
   ist über den Rehearsal-Pfad mit echtem `omp.exe` bewiesen; der
   Unterschied ist ausschließlich Ziel und Freigabe.
3. `R38_DEPENDENCIES` pinnt die 15 benutzten Dateien zur Laufzeit, aber
   ihre Digests stehen noch als `null` in der Liste — sie werden beim
   ersten freigegebenen Lauf gemessen, nicht vorher behauptet.
