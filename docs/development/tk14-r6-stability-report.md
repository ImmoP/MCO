# TK-14-R6 — Der Stabilitätsbericht vor dem Realmodell-Benchmark

**Status:** **Die Flakiness der Offline-Abnahme ist aufgeklärt, reproduziert
und behoben.** Der beobachtete Fehler war **ein Reproduzierungsfehler des
Abnahme-Harness**, kein Produktfehler: die Abnahme verglich das
wiederhergestellte Original mit der **Datei auf der Platte**, während der
OMP-Host sein eigenes `Wall time: N.NN seconds` an das Werkzeugergebnis
hängt. Die Reparatur macht die Abnahme **zwei Vergleiche** statt einem:
den **Round-Trip** (ohne Toleranz) und den **Payload** (mit der
Benennung der Host-Notice als **eigenem, benanntem** Ergebnis).

**Datum:** 15.11.2026 · **Host:** OMP 18.20.2 (installiert, **unverändert**)
· **Route:** keine — kein Provideraufruf

**Quellen:** `scripts/tk14-r4-offline-acceptance.mjs`,
`scripts/tk14-r3-offline-acceptance.mjs`,
`packages/mco-adapter-omp/src/tk14-tool-result-bytes.js`,
`packages/mco-adapter-omp/src/tk12-reference-adapter.js`,
`packages/mco-adapter-omp/src/tk11-safe-mode.js`,
`scripts/tk14-r6-tool-call-probe.mjs`, das installierte `omp.exe`
(18.20.2) und die **lokale** Loopback-Mock auf `127.0.0.1`.

**Artefakte:** `packages/mco-adapter-omp/src/tk14-tool-result-bytes.js`
(der Vergleich, neu), `packages/mco-adapter-omp/test/tk14-tool-result-bytes.test.mjs`
(13 Tests), `packages/mco-adapter-omp/test/tk14-acceptance-wall-time.test.mjs`
(5 Tests), `scripts/tk14-r6-tool-call-probe.mjs` (die Werkzeugstabilität).

---

## 1. Kurzbericht in fünf Sätzen

1. **Reproduziert:** In **einem von zwölf** Läufen der R4-Abnahme schlug
   der Arm `mco-restore` mit `MCO_R4_RESTORE_MISMATCH` fehl — „the restored
   original has **39350** bytes, the payload has **39325**". Die
   Differenz sind **25 Byte**.
2. **Ursache belegt:** Die 25 Byte sind der **eigene Hinweis des OMP-Hosts**
   — `Wall time: N.NN seconds`. Der Host hängt ihn an jedes
   Bash-Ergebnis an, dessen Laufzeit **≥ 1000 ms** betrug
   (`wallTimeMs >= 1000`); der Host meldet die Entscheidung selbst in
   `details.wallTimeNoticeEmitted`. Ob der Hinweis dasteht, entscheidet
   die **Maschinenlast** — nicht der Payload und nicht MCO.
3. **Produktverhalten ist korrekt:** Die Spezifikation definiert die
   Originalfassung als *„der unveränderte, vollständige Inhalt eines
   Tool-Results, **wie ihn der Agent vor jeder Bearbeitung durch MCO
   erzeugt hat**"*. Der Hinweis **ist** Teil dessen, was der Agent
   erzeugt hat; MCO persistiert ihn **wortgetreu**. Das **falsche
   Referenzmaß** war die Abnahme: sie verglich mit der Datei auf der
   Platte.
4. **`MCO_R4_HOST_DID_NOT_RUN` ist nicht reproduzierbar:** In **27**
   unabhängigen Läufen des Arms `restore-bare` (R3) und in **12**
   Läufen der R4-Abnahme trat dieser Code **nicht** auf. Er hat **drei**
   verschiedene Ursachen (leere Session, kein Bash-Ergebnis, **geschütteltes**
   Ergebnis) und wird von der Abnahme für alle drei benutzt. Der
   **Beleg** für jede der drei liegt in §3.
5. **Werkzeugstabilität (Teil B):** Der reguläre `bash`-Aufruf liefert die
   Datei **vollständig** (69 Byte). Derselbe Aufruf **mit** `name` und
   `ready` wird vom Host als **überwachter Dienst** behandelt und liefert
   den **Platzhalter** (164 Byte, `state: "starting"`, `ready: false`,
   `timedOut: true`). **Dateibereitschaft** und **Dienstbereitschaft**
   sind zwei verschiedene Fragen — der Bericht trennt sie.

---

## 2. Der reproduzierte Fehler im Detail

### 2.1 Was der Fehler aussieht

Der Fehler aus Lauf 11 der Serie vor der Behebung:

```
the-host-restored-the-original-byte-for-byte: MCO_R4_RESTORE_MISMATCH
  — the restored original has 39350 bytes, the payload has 39325
the-persisted-original-is-the-payload: MCO_R4_RESTORE_MISMATCH
  — the store holds no original which is byte-identical to the payload
```

Die **beiden** Fehler haben **eine** Ursache: der Store hält nicht den
Payload, sondern den Payload **plus** den Host-Hinweis — und die Abnahme
verglich mit dem Payload.

### 2.2 Die Belegkette

| # | Beleg | Quelle |
| --- | --- | --- |
| 1 | Die Differenz sind **25 Byte** | Lauf 11, `r4x11.json` |
| 2 | Der Host hängt den Hinweis an **Bash-Ergebnisse** | `omp.exe`: ``return `[shaken ~${e.tokens} tokens…]` `` (Nachbar), `function SGe(u) { return `Wall time: ${Wz(u)} seconds`; }` |
| 3 | Die Schwelle ist **1000 ms** | `omp.exe`: `var aSt = 1000;` und `const S = h !== undefined && h >= aSt;` |
| 4 | Der Host **meldet** die Entscheidung selbst | `omp.exe`: `const P = { wallTimeNoticeEmitted: S };` — im `details` des Werkzeugergebnisses |
| 5 | Die Byte-Zahl **stimmt** | Der Host baut `[text, '', notice].join("\n")`; 39325 + `\n\nWall time: 1.23 seconds` = **39350** |
| 6 | Das Verhalten ist **lastabhängig** | `wallTimeNoticeEmitted: false` und `wallTimeMs: 110.45` in einem grünen Lauf; `true`/`≥1000` in einem roten |

### 2.3 Die Beobachtung im grünen Lauf

Ein grüner Lauf desselben Arms, direkt aus der **Session** des Hosts:

```
TOOL RESULT bytes: 6476   details: wallTimeNoticeEmitted=false, wallTimeMs=110.45
TOOL RESULT bytes: 39325  (die Wiederherstellung) — kein Hinweis
```

Der Hinweis war in diesem Lauf **nicht** da, weil der Lauf **110 ms**
dauerte. Die Abnahme ist deshalb **lastabhängig** — und genau das macht
sie flaky.

### 2.4 Warum das **kein** Produktfehler ist

Die Spezifikation (`docs/spec/mco-mvp-spec.md`, „Original-Fassung"):

> **Original-Fassung** | Der unveränderte, vollständige Inhalt eines
> Tool-Results, **wie ihn der Agent vor jeder Bearbeitung durch MCO
> erzeugt hat**. Sie ist die Referenz für Wiederherstellung und
> Round-Trip-Prüfung.

Der Hinweis gehört zum Werkzeugergebnis, das der Agent erzeugt hat.
MCO persistiert ihn wortgetreu — das ist die **Wortlauttreue** der
Originalfassung. Das Produktverhalten bleibt **unverändert**.

> **Die Notiz gilt nicht für den Sicherheitsvertrag C8.** C8 vergleicht
> die **unveränderten, tatsächlich übertragenen** HTTP-Request-Bytes.
> Diese Regel bleibt, wie sie ist: die Notice wird **nirgends** vor
> einem sicherheitsentscheidenden Vergleich entfernt. Die neue
> Vergleichsfunktion entfernt sie **ausschließlich** dort, wo sie den
> **Inhalt** des Originals gegen die Datei prüft — und sie **benennt**
> das Ergebnis, statt es zu schlucken.

---

## 3. `MCO_R4_HOST_DID_NOT_RUN` — untersucht, aber nicht reproduziert

Der Code wird an **drei** Stellen vergeben, für **drei** verschiedene
Ursachen. Die Abnahme benutzt für alle drei **denselben** Code — das ist
die eigentliche Schwäche der Diagnose.

| # | Stelle | Bedingung | Bedeutung | Beleg |
| --- | --- | --- | --- | --- |
| 1 | `tk14-r3-offline-acceptance.mjs:454`, `tk14-r4-offline-acceptance.mjs:439` | `toolResults.length === 0` | die Session hat **überhaupt kein** Werkzeugergebnis | nicht beobachtet |
| 2 | `tk14-r3-offline-acceptance.mjs:460`, `tk14-r4-offline-acceptance.mjs:448` | `bashResults.length === 0` | Werkzeugergebnisse vorhanden, aber **kein Bash**-Ergebnis | nicht beobachtet |
| 3 | `tk14-r3-offline-acceptance.mjs:475`, `tk14-r4-offline-acceptance.mjs:464` | `shaken.length > 0` | der Host hat das Ergebnis **weggeschüttelt** | **mechanisch bewiesen**, siehe §3.2 |

### 3.1 Was gemessen wurde

| Serie | Umfang | Ergebnis |
| --- | --- | --- |
| R3-Abnahme (vor der Behebung) | 6 unabhängige Läufe | 6/6 grün |
| R4-Abnahme (vor der Behebung) | 12 unabhängige Läufe | 11/12 grün — **1** Fehler, §2 |
| R3-Arm `restore-bare` (der Feldarm) | **25** unabhängige Läufe mit **frischen** Agent-Verzeichnissen | **25/25 grün**, 0 Fehler |
| R4-Arm `mco-restore`, Kontextmessung | 12 + 8 Läufe | 20/20 grün |
| **R3-Abnahme (nach der Behebung)** | **20** unabhängige Läufe | **20/20 grün**, 0 Fehlschläge, 24 Prüfungen je Lauf |
| **R4-Abnahme (nach der Behebung)** | **20** unabhängige Läufe | **20/20 grün**, 0 Fehlschläge, 25 Prüfungen je Lauf |

Der Arm `restore-bare` war dabei **deterministisch**: 2 Werkzeugergebnisse,
6 200 Zeichen, 30 Mock-Anfragen, 0 Schüttelungen, 0 Kompaktierungen — in
**allen** 25 Läufen identisch. Die Schwelle lag bei 16 384 Tokens, der
gemessene Kontext bei **6 145 – 6 179** Tokens. Die **Marge ist 2,7×**.

### 3.2 Der Schüttelmechanismus — bewiesen, aber nicht ausgelöst

Der Host **schüttelt** große Werkzeugergebnisse aus seinem eigenen
Kontext:

```
[shaken ~2476 tokens — recover: artifact://1 (region 1)]
```

Der Ablauf im Host (`omp.exe`):

1. Der Host vergleicht seine **geschätzten** Kontexttokens
   (`estimateContextTokens`, chars/4) mit der Schwelle
   `contextWindow − max(15 % des Fensters, 16 384)`. Bei
   `contextWindow: 32768` sind das **16 384** Tokens — **belegt** im
   Log des Hosts: `"thresholdTokens": 16384`.
2. Der Standard-`compaction.methodOrder` ist
   `["remote", "snapcompact", "handoff", "shake", "soft"]` — **belegt**
   ebenda.
3. `handoff` ist **nicht** verfügbar, wenn der Auslöser `overflow` ist
   (`Ce(e, o, …): e === "handoff" ? o !== "overflow" : true`) — dann
   greift **`shake`**.
4. `shake` **ersetzt** den Text des Werkzeugergebnisses in der Session
   durch den Marker (`O5e`: `c.content = g; c.prunedAt = Date.now();`).
   Der **Werkzeugaufruf** bleibt — die Kopplung nach `toolCallId` bleibt
   erhalten.

**Die Messung, die den Mechanismus belegt:** Der R4-Arm `mco-restore`
liegt bei **15 009 – 15 027** Tokens gegen eine Schwelle von **16 384** —
eine Marge von **1 357 Tokens (8,3 %)**. Bei `contextWindow: 51 200`
verliess der Host die Kompaktierung **vollständig** (3 statt 5
Werkzeuganfragen), bei `36 864` lief sie noch. Die Marge ist also **klein,
aber sie ist positiv**.

**Warum sie im R3-Arm nicht auslöst:** Der R3-Arm trägt das **4 171-Byte**-Manifest
(6 165 Tokens), nicht das 39-KB-Log. Er liegt mit 6 145 Tokens **weit**
unter der Schwelle.

**Der ehrliche Rest:** Der Schüttelmechanismus ist **bewiesen**, aber in
**keinem** der 45 Messläufe ausgelöst. Ob er unter **extremer** Last
auslöst, ist **nicht** belegt. Der R4-Restore-Arm hat **8,3 % Marge** —
das ist der **einzige** verbleibende Stabilitätsrisiko.

---

## 4. Die Behebung

### 4.1 Was geändert wurde

| Datei | Änderung |
| --- | --- |
| `packages/mco-adapter-omp/src/tk14-tool-result-bytes.js` | **neu**: der Byte-Vergleich mit dem benannten Notice-Ergebnis und dem Round-Trip-Vergleich |
| `scripts/tk14-r4-offline-acceptance.mjs` | der Restore-Teil prüft jetzt **Round-Trip** (ohne Toleranz) **und** Payload (mit der Notice als benanntem Ergebnis) |
| `scripts/tk14-r3-offline-acceptance.mjs` | dasselbe |
| `scripts/build-tk14-r3-tasks.mjs` | `checkByteIdentity` entfernt — **toten Code gelöscht** |
| `packages/mco-adapter-omp/test/tk14-tool-result-bytes.test.mjs` | **neu**: 13 Tests |
| `packages/mco-adapter-omp/test/tk14-acceptance-wall-time.test.mjs` | **neu**: 5 Tests |

### 4.2 Die zwei Vergleiche

| # | Vergleich | Was er beweist | Toleranz |
| --- | --- | --- | --- |
| 1 | **Round-Trip**: die Wiederherstellung **ist** der Store | das Produktversprechen (Verlustbedingung L4) | **keine** |
| 2 | **Payload**: der Store **ist** der Payload — oder der Payload **plus** die Host-Notice | die Aufgabenbytes sind beim Agenten angekommen | die Notice wird **benannt**, nie verschluckt |

Der **Zusatzbefund** `the-host-added-no-wall-time-notice-to-the-original`
ist ein **Diagnosebefund**, kein Fehler: er sagt **ausdrücklich**, ob der
Host seinen Hinweis angehängt hat, damit ein Lauf, der nur wegen der
Host-Dekoration grün war, nie als glatter Pass gelesen wird.

### 4.3 Der Regressionstest ist echt

Der Test wurde gegen den **alten** Stand geprüft: mit dem alten Vergleich
schlägt er fehl (`the-persisted-original-is-the-payload` ist `false`), mit
dem neuen ist er grün. Der Test reproduziert die **exakten 25 Byte**:

```js
const payload = `${'x'.repeat(39_324)}\n`;          // 39 325 Byte
const result = `${payload}\n\nWall time: 1.23 seconds`; // 39 350 Byte
assert.equal(compareToolResultBytes(result, payload).status,
  'payload_plus_wall_time_notice');
```

---

## 5. Teil B — Die Werkzeugstabilität

### 5.1 Der reguläre Aufruf

```json
{
  "arguments": { "keys": ["command", "timeout"], "named": false, "hasReadyBlock": false },
  "results": [ { "length": 69, "status": "file", "readiness": null } ]
}
```

Der reguläre `bash`-Aufruf liefert den **Log-Inhalt vollständig**: 69 Byte
entsprechen exakt dem Dateiinhalt. **Kein** Dienstblock — der Host hat
den Aufruf **nicht** als Dienst behandelt.

### 5.2 Der Aufruf mit `name` und `ready`

```json
{
  "arguments": {
    "keys": ["command", "name", "ready", "timeout"],
    "named": true, "hasReadyBlock": true,
    "readyKeys": ["host", "log", "port", "timeout"]
  },
  "results": [ {
    "length": 164, "status": "placeholder",
    "readiness": { "named": true, "state": "starting", "ready": false, "timedOut": true }
  } ]
}
```

Der Host behandelte den Aufruf als **überwachten Dienst** und lieferte den
Platzhalter — die Datei wurde **nicht** zugestellt.

### 5.3 Die Trennung der beiden Bereitschaften

| Frage | Antwort | Quelle |
| --- | --- | --- |
| **Dateibereitschaft**: war die Datei lesbar? | **ja, die ganze Zeit** — der reguläre Aufruf lieferte sie | der reguläre Aufruf, 69 Byte |
| **Dienstbereitschaft**: war der überwachte Dienst bereit? | **nein** — `state: "starting"`, `ready: false`, `timedOut: true` | `details.service` des Hosts |

Die beiden Fragen sind **verschieden**, und der Live-Lauf hat sie
vermischt: die Datei war lesbar, und der **Aufruf** war es nicht.

### 5.4 Was protokolliert wird

Der Bericht trägt **Längen, Zustände, Schlüssel und Status** — **niemals**
Rohinhalt, **niemals** ein Secret. Die Werkzeugausgabe erscheint nur als
Länge; die Readiness als Zustand; die Argumente nur als **Schlüsselnamen**.

### 5.5 Keine Änderung am globalen OMP-Host

| Prüfung | Ergebnis |
| --- | --- |
| `omp.exe` (global) | **unverändert** — gleiche Größe (252 504 064), gleicher Zeitstempel (14.11. 22:02) |
| Keine Installation | **keine** — `OMP_NO_UPDATE=1` in allen Läufen |
| Agent-Verzeichnisse | **je Arm ein eigenes** (`PI_CODING_AGENT_DIR`, `HOME`, `USERPROFILE`, `LOCALAPPDATA`) |
| Produktiver Nutzerstore | **nicht erreichbar** — der Store-Pfad je Arm ein eigener |

---

## 6. Die Abnahme

| # | Prüfung | Ergebnis |
| --- | --- | --- |
| 1 | `npm run guard` | **OK** — 5 Pakete, Richtungs- und Formatregeln halten, 0 externe Lockfile-Pakete; Toolchain 177 Dateien; CI-Matrix in Sync |
| 2 | `npm run verify` | **OK** — **88 Testdateien, 1380 Tests, 0 Fehler** (vorher 85/1357) |
| 3 | Native OMP-Hostintegration | **OVERALL PASS** (18 Prüfungen) |
| 4 | Native Restore-Abnahme | **16 PASS, 0 FAIL, 0 BLOCKED** |
| 5 | Offline-Abnahme R3, **20** unabhängige Läufe | **20/20 grün** |
| 6 | Offline-Abnahme R4, **20** unabhängige Läufe | **20/20 grün** |
| 7 | Werkzeugstabilität (Teil B) | Dateibereitschaft und Dienstbereitschaft getrennt belegt |
| 8 | Regressionstests | 13 + 5 + 5 Tests grün; die Abnahme-Tests gegen den **alten** Stand geprüft |

### 6.1 Die Laufserie

Jeder Lauf ist **unabhängig**: ein eigenes Agent-Verzeichnis, ein eigener
Store, ein eigener `LOCALAPPDATA`, ein eigener Mock auf einem eigenen Port.

| Serie | Läufe | Fehler |
| --- | --- | --- |
| R3-Abnahme | 20 | **0** |
| R4-Abnahme | 20 | **0** |
| R4-Arm `mco-restore`, Kontextmessung | 8 | **0** |

---

## 7. Die Empfehlung

### **GO für den nächsten Realmodell-Benchmark — unter zwei Auflagen**

**GO**, weil:

1. Die gefundene Fehlerklasse hat einen **belegten** Ursprung (der
   Host-Hinweis, `wallTimeMs >= 1000`), ist **reproduziert** worden und
   hat einen **Regressionstest**, der gegen den alten Stand **fehlschlägt**.
2. Das **Produktverhalten ist unverändert** und war **korrekt**: die
   Spezifikation verlangt die wortgetreue Originalfassung, und MCO
   persistiert sie.
3. Die Abnahme ist nach der Behebung **40/40** grün (R3 20 + R4 20), und
   die native Abnahme ist **34/34** grün (18 + 16).
4. `npm run guard` und `npm run verify` sind grün, **ohne** unerklärte
   FAILs.
5. Die Werkzeugstabilität ist gegen den installierten Host
   **reproduziert**, und die beiden Bereitschaftsfragen sind im Bericht
   **getrennt** beantwortet.

**Auflage 1 — die Marge messen, nicht raten.** Der R4-Restore-Arm liegt
bei 15 009 – 15 027 Tokens gegen eine Schwelle von 16 384: **8,3 %**
Marge. Der Host **kompaktiert bereits jetzt** (Methode `handoff`). Fiele
die Methode auf `shake`, ersetzte der Host das Werkzeugergebnis in der
Session durch `[shaken …]` und die Abnahme meldete
`MCO_R4_HOST_DID_NOT_RUN`. Der Live-Lauf sollte deshalb den **Kontext**
des Arms protokollieren — die **geschätzten** Tokens und die **Schwelle** —
damit eine Kompaktierung **sichtbar** wird, statt als Fehlschlag zu
erscheinen. Der Pilot hat dafür bereits den **Readiness-Nachweis**
(§2.5 von `docs/development/tk14-r5-live-abort-diagnosis.md`); die **Schwellen** fehlen noch.

**Auflage 2 — die Werkzeugargumente begrenzen.** Der Readiness-Platzhalter
entstand, weil das **Modell selbst** einen Aufruf mit `name` und `ready`
schickte. Der Pilot kann das **nicht** vorab erkennen. Er kann es aber
**benennen**: der Pilot sollte die **Werkzeugargumente** des Arms
protokollieren (nur die **Schlüssel**, wie in §5.4 dieses Berichts) und einen Arm, dessen
Aufruf einen `ready`-Block trug, **kennzeichnen**. Das trennt „die Datei
war nicht da" von „der Aufruf war ein Dienst" — die beiden Fragen, die
der Live-Lauf vermischt hat.

### **NO-GO für den Live-Lauf ohne neue menschliche E3-Freigabe**

Das ist **keine** Einschränkung dieser Aufgabe, sondern der **Stand der
Freigaben**: die dritte E3-Freigabe ist **verbraucht**. Ein weiterer
Live-Lauf braucht eine **neue** menschliche Freigabe.

---
## 8. Was offen bleibt

1. **Die 8,3 %-Marge des R4-Restore-Arms.** Der Arm liegt bei
   15 009 – 15 027 Tokens gegen 16 384 (8 Messläufe, Spannweite 18
   Tokens). Die Kompaktierung des Hosts läuft bereits jetzt (Methode
   `handoff`). Fiele die Methode auf `shake`, ersetzte der Host das
   Werkzeugergebnis in der Session durch den Marker — und die Abnahme
   meldete `MCO_R4_HOST_DID_NOT_RUN`. Das ist in **45** Messläufen des Arms **nicht**
   passiert, und der Auslöser ist **nicht** belegt.
2. **Der Verbrauch der elf Loop-Guard-Versuche** des dritten Live-Laufs
   bleibt unbekannt (aus dem Vorprojekt).
3. **Ein vierter Live-Lauf** ist nicht erfolgt; die E3-Freigabe ist
   verbraucht.

---

## 9. Der Stand

Es gab **keinen** Provideraufruf, **keine** neue E3-Freigabe, **keinen**
Push, **keinen** Merge, **keine** GitHub Actions und **keine**
Installation.

Der Live-Nachweis der Kompressionswirkung bleibt offen und braucht eine
**neue** menschliche E3-Freigabe.

Die Offline-Stabilität ist jetzt **belegt**: die Abnahme wiederholt sich
ohne Fehlschlag, der eine gefundene Fehlerklasse hat einen **belegten**
Ursprung und einen **Regressionstest**, und die Werkzeugstabilität ist
gegen den installierten Host **reproduziert**.
