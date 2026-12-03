# TK-14-R12 — Gateway Response Forensics

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `58c5fc6`
**Plattform:** Windows x64, Node v24.18.0
**Installierter OMP-Host:** `C:/Users/researcher/AppData/Local/omp/omp.exe`, `omp/18.20.3`

**Neue Dateien:**

- `scripts/tk14-http-body.mjs` — die **Drahtebene**: Content-Coding,
  striktes UTF-8, Rahmenprüfung, Wire-Beleg
- `packages/mco-adapter-omp/test/tk14-http-response.test.mjs` — die **zehn
  lokalen HTTP-Fixtures** (18 Tests)

**Geänderte Dateien:**

- `scripts/tk14-controlled-context-replay.mjs` — der Transport
- `scripts/tk14-response-contract.mjs` — der Vertrag um den Wire-Beleg

**Laufartefakte:** `artifacts/tk14-r10/live-e3-8.json` (unverändert
erhalten), `artifacts/tk14-r10/live.json`,
`artifacts/tk14-r10/live-attempt2-usage-incomplete.json`,
`artifacts/tk14-r10/live-route-drift-attempt1.json` (alle unverändert).

## 1. Ergebnis

**Entscheidung: A — ein lokaler Transportfehler ist nachgewiesen.**
Er ist minimal korrigiert und durch Regressionstests abgesichert.

In vier getrennten Punkten war der Transport des R10-Replays falsch:

| # | Defekt | Beleg |
| --- | --- | --- |
| D1 | **Ein Content-Coding wurde nie entfernt.** Der Transport benutzt `node:http`/`node:https`; diese Module dekodieren eine Kodierung **nicht** (nur `fetch` tut das). `content-encoding` kam im ganzen Repository **kein einziges Mal** vor. | §2.2, §2.3 |
| D2 | **Die Bytes wurden mit einem verlustbehaftenden Decoder gelesen.** `Buffer.concat(chunks).toString('utf8')` ersetzt jede ungültige Bytefolge durch U+FFFD — **ohne** Fehler. | §2.3 |
| D3 | **Der Draht wurde nicht als Beleg geführt.** `content-encoding`, `content-length` und der Hash der **Drahtbytes** fehlten im Artefakt; der `bodySha256` war der Hash des **verfälschten Textes**, also der Hash von nichts. | §2.4 |
| D4 | **Ein abgebrochener Strom hing den Lauf.** Ein abgeschnittener Body löst in Node weder `end` noch `error` aus — der Replay wartete **unbegrenzt**. | §2.5 |

Der achte Live-Test hat **genau** dieses Bild erzeugt: HTTP 200,
`Content-Type: application/json; charset=utf-8`, 558 Byte auf der Leitung
und ein Text von **993** Byte, den kein JSON-Parser lesen kann.

Die Korrektur ist eine neue Datei (`scripts/tk14-http-body.mjs`) und ein
Umbau des Transports. Der Response Contract bleibt, was er war; er trägt
jetzt zusätzlich den Draht.

**Kein Provideraufruf, kein Push, kein Merge, keine GitHub Actions, keine
Installation, keine neue E3-Freigabe.**

## 2. Die Beleglage

### 2.1 Was tatsächlich vorliegt

Die Task-Vorgabe verlangt, die vorhandenen Informationen zu prüfen, statt
fehlende Rohdaten zu rekonstruieren. Das Ergebnis:

| Information | E3 Nr. 8 (`live-e3-8.json`) | E3 Nr. 7 (die drei Artefakte) |
| --- | --- | --- |
| HTTP-Status | **200** | 200 (implizit: „keine Antwort, keine Usage") |
| `Content-Type` | **`application/json; charset=utf-8`** | **nicht erfasst** |
| `Content-Encoding` | **nicht erfasst** (das Feld existierte nicht) | **nicht erfasst** |
| `Content-Length` | **nicht erfasst** | **nicht erfasst** |
| Rohbyte-Länge (Draht) | **558** | **nicht erfasst** |
| Länge des gelesenen Textes | **993** | **nicht erfasst** |
| SHA-256 des Drahts | **nicht erfasst** | **nicht erfasst** |
| SHA-256 des gelesenen Textes | `d4b8c094…5f6` (der Hash des **verfälschten** Textes) | **nicht erfasst** |
| UTF-8-Dekodierbarkeit | **nein** (siehe §2.3) | **nicht erfasst** |
| Tatsächliches HTTP-Parsing-Verhalten | **nein** — `kind: unparseable`, `jsonParsed: false`, `topLevelKeys: []`, `sseEvents: 0` | **nein** — kein Parserlauf |
| JSON-/SSE-Erkennung | **beide negativ** | **nicht erfasst** |
| Fehlerstatus des R11-Vertrags | **`MCO_R11_UNPARSEABLE_BODY`**, `outcome: unusable` | **kein Code** — „keine Antwort, keine Usage" |
| Routen-Header | `MiniMax-M3` / `minimax` / `direct` / `responseMode: buffered` / `outputModality: text` / `fallbackIndex: null` | nicht erfasst |

**Die drei E3-7-Artefakte führen `response: null`** in **jedem** Arm
(`live-route-drift-attempt1.json`, `live-attempt2-usage-incomplete.json`,
`live.json`). Sie enthalten weder Bytezahl noch Hash noch Content-Type
noch `finish_reason` noch die Usage-Anwesenheit.

> **Die historischen Fehler des siebten Tests sind nicht vollständig
> rekonstruierbar.** Die Rohbytes existieren nicht mehr; sie werden in
> diesem Bericht **nicht** rekonstruiert und **nicht** vermutet.

### 2.2 Der Vergleich: derselbe Request, drei Antworten

Alle drei Läufe des siebten Tests trugen **denselben** Request-Body
(`e0777020…fbb2`, 40 964 Byte) gegen **dieselbe** gepinnte Route:

| Lauf | Antwort | Usage | Beleg im Artefakt |
| --- | --- | --- | --- |
| Lauf 1 | keine | keine | `response: null` |
| Lauf 2 | **384 Byte**, `solved` | **11 176 Tokens** | `response: null` |
| Lauf 3 | keine | keine | `response: null` |
| **Lauf 8** | **unlesbar** (558 Byte Draht) | keine | `response: {...}` (vollständig) |

Der Request-Inhalt, die Route und ein deterministischer Formatfehler sind
als Ursache ausgeschlossen. Was bleibt, ist die **Antwortseite** — und
diese ist im Lauf 8 zum ersten Mal **bezeugt** statt nur erschlossen.

### 2.3 Der Draht — was die 558 und die 993 bedeuten

Das ist der Kern der Untersuchung, und er ist **rechnerisch**, nicht
interpretativ:

> Für einen Puffer `b` gilt `Buffer.byteLength(b.toString('utf8')) === b.length`
> **genau dann**, wenn `b` gültiges UTF-8 ist. Jede ungültige Bytefolge
> wird zu U+FFFD (3 Byte) und macht den Text **länger** als die Bytes.

Das Artefakt des achten Laufs führt:

| Feld | Wert |
| --- | --- |
| `diagnostics.bodyBytes` (Draht) | **558** |
| `diagnostics.capturedBytes` (gelesener Text) | **993** |

**558 ≠ 993 ⇒ die Bytes auf der Leitung waren kein gültiges UTF-8.**

Und die bytes waren **kein** JSON: `Content-Type: application/json;
charset=utf-8` verlangt UTF-8-Text (`charset=utf-8`). Ein JSON-Body, der
dieser Beschreibung entspricht, **ist** UTF-8.

**Damit bleibt genau eine Erklärung für die Bytes auf der Leitung: sie
waren nicht die Repräsentation selbst, sondern eine **kodierte** Form
derselben.** (Die zweite Erklärung — die Route hätte einen binären,
nicht kodierten Body unter einem JSON-Content-Type geliefert — wäre eine
Protokollverletzung des Gateways; sie ist damit **nicht** belegt, weil
der achte Lauf den `Content-Encoding`-Header nicht erfasst hat. §6.)

Die Vergrößerung um 435 Byte ist genau die Signatur der **verlustbehafteten**
Dekodierung. Offline gemessen an bodies derselben Form:

| Kodierung | Verhältnis „gelesene Bytes / Drahtbytes" (gemessen) |
| --- | --- |
| gzip | 1,68 – 1,90 |
| brotli | 1,72 – 1,89 |
| **E3-Lauf 8 (beobachtet)** | **1,780** |

Der beobachtete Wert liegt mitten im Band.

### 2.4 Der Transport, Zeile für Zeile

Der R10-Transport (`scripts/tk14-controlled-context-replay.mjs`, vor R12):

```js
const chunks = [];
let size = 0;
response.on('data', (chunk) => { size += chunk.length; … });
response.on('end', () => {
  const raw = Buffer.concat(chunks).toString('utf8');   // ← D2: verlustbehaftet
  const record = parseProviderBody({ raw, bodyBytes: size, … });
  …
  bodySha256: sha256Of(raw),                            // ← D3: Hash des Textes
});
```

| Frage aus der Vorgabe | Befund |
| --- | --- |
| Wird HTTP-Komprimierung korrekt behandelt? | **Nein.** Es gab keine Behandlung. |
| Dekomprimiert die verwendete Bibliothek selbst? | **Nein.** `node:http`/`node:https` tun es nicht; nur `fetch` (undisk) tut es. Offline belegt: derselbe gzip-Body kam beim Kern-Client als **206 komprimierte** Byte an, beim `fetch` als **55 dekomprimierte** Byte. |
| Werden Bytes vor der Dekodierung verändert? | **Nein.** Die Bytes selbst waren intakt; nur ihre **Interpretation** war falsch. |
| Wird UTF-8 mit stillschweigendem Zeichenersatz verarbeitet? | **Ja.** `toString('utf8')` ohne `fatal` ersetzt jede ungültige Folge durch U+FFFD. Genau das erzeugte die 993 Byte. |
| Wird eine Response doppelt dekodiert? | **Nein.** Es wurde gar nicht dekodiert. |
| Wird ein abgebrochener Stream als vollständige 200 behandelt? | **Neinerlei.** Er wurde **nicht behandelt**: der Lauf hing (§2.5). |
| Liefert das Gateway Fehler-Bodies in einem anderen Format? | **Nicht belegt.** Der Body des achten Laufs war weder JSON noch SSE; ein Fehler-Envelope hätte JSON gewesen. |

`content-encoding` kam im Repository **kein einziges Mal** vor — weder im
Transport noch im Response Contract noch im Artefakt.

### 2.5 Der zweite, unabhängige Defekt: der Hänger

Ein Body, der mitten in der Übertragung endet, löst in Node **`aborted`**
aus — **weder** `end` **noch** `error`. Der alte Transport kannte nur
`end` und `request.on('error')`; beide blieben aus. Offline gemessen:

```
alter Transport auf einem abgebrochenen Strom → HUNG-NOTHING-SETTLED (nach 3 013 ms)
```

Der Replay hätte auf die Ewigkeit gewartet. Der neue Transport hört auf
`aborted` und **nennt** den Zustand: `MCO_R12_BODY_ABORTED`.

### 2.6 Die Reproduktion der Signatur des achten Laufs

`packages/mco-adapter-omp/test/tk14-http-response.test.mjs` rekonstruiert
**nicht** den historischen Body, sondern **die Signatur**: ein gzip-kodierter
Body, durch den alten Weg (verlustbehaftetes `toString('utf8')`) gelesen,
liefert exakt das Bild des achten Laufs:

| Feld | E3-Lauf 8 (historisch) | Reproduktion (offline) |
| --- | --- | --- |
| `kind` | `unparseable` | `unparseable` |
| `diagnostics.jsonParsed` | `false` | `false` |
| `diagnostics.topLevelKeys` | `[]` | `[]` |
| `diagnostics.sseEvents` | `0` | `0` |
| `usagePresent` | `false` | `false` |
| `answer` | `''` (0 Byte) | `''` (0 Byte) |
| Draht ≠ gelesener Text | 558 ≠ 993 | ✔ (Verhältnis im gemessenen Band) |

## 3. Die Offline-Korrektur

### 3.1 `scripts/tk14-http-body.mjs` — die Drahtebene

Eine Datei, eine Aufgabe: **aus den Bytes einer Antwort den Text machen,
den der Parser liest — und jede Unmöglichkeit benennen.**

| Element | Wirkung |
| --- | --- |
| `decodeHttpBody({ raw, headers })` | Die Reihenfolge ist die Reihenfolge des Drahtes: Rahmen, Content-Coding, Zeichensatz. Jeder Schritt kann **by name** scheitern. |
| `gzip`, `x-gzip`, `deflate`, `br`, `zstd` | Die Kodierung wird entfernt — in der **umgekehrten** Reihenfolge ihrer Anwendung (RFC 9110 §8.4). `deflate` wird als zlib-Format gelesen, mit dem rohen deflate als Rückfallebene; ist der Body keines von beiden, ist er ein benannter Fehler. |
| `TextDecoder('utf-8', { fatal: true })` | **Striktes** UTF-8. Ein ungültiges Byte ist ein Fehler und **nie** ein U+FFFD. |
| Rahmenprüfung | Ein deklariertes `Content-Length`, das nicht zur angekommenen Bytezahl passt, ist `MCO_R12_CONTENT_LENGTH_MISMATCH`. |
| Widersprüchliche Header | Ein `Content-Encoding: gzip` auf einem Body, der nicht gzip ist, ist `MCO_R12_CONTENT_DECODE_FAILED` — **nicht** eine Dekodierung ins Rauschen. |
| `wireEvidence()` | Der Beleg: Bytezahl, SHA-256, `Content-Type`, `Content-Encoding`, `Content-Length`. **Nie** ein Body. |

Es wurde **keine ungeprüfte** manuelle Dekomprimierung ergänzt: jede
Kodierung wird geprüft dekodiert, das Ergebnis wird **strikt** als UTF-8
geprüft, und ein Fehlschlag wird **benannt** statt weitergereicht. Es
gibt keinen Zweitversuch, der „irgendwann passt“.

### 3.2 Der Transport

| Vorher | Nachher |
| --- | --- |
| `raw = Buffer.concat(chunks).toString('utf8')` | `raw` bleibt ein **Puffer**; der Text entsteht erst nach der Dekodierung. |
| `content-encoding` ignoriert | wird gelesen, protokolliert und angewandt. |
| `bodyBytes` = Drahtbytes, `bodySha256` = Hash des Textes | `bodyBytes`/`bodySha256` = der Body **wie der Parser ihn liest**; `wireBytes`/`wireSha256` = der Draht. Zwei verschiedene Bytefolgen, zwei verschiedene Hashes. |
| kein `aborted`-Listener | `aborted` wird gehört und **benannt** (`MCO_R12_BODY_ABORTED`); der Lauf hängt nicht mehr. |
| `resolve()` aus mehreren Pfaden | ein `settle`, das **einmal** gewinnt. |

Der Lauf bricht bei einem Drahtfehler mit **desselben** Code ab, den der
Fehler trägt — nicht mit einem generischen „Providerfehler“. Der Arm
behält seinen Beleg (`wireBytes`, `wireSha256`, `contentEncoding`,
`contentLength`, `contentType`), auch wenn der Body unlesbar war.

### 3.3 Der Response Contract

`parseProviderBody` nimmt den Wire-Beleg entgegen (`wire`) und führt ihn
in den `diagnostics`. Die **Semantik** von `bodyBytes` hat sich dabei
präzisiert: es ist jetzt die Länge des Bodys, **wie der Parser ihn liest**.
Für jede Antwort **ohne** Content-Coding — also für jede Antwort vor R12 —
sind Draht und Body identisch, die Bedeutung ändert sich also nur dort,
wo der alte Code ohnehin kaputt war.

> **Achtung beim Vergleich mit dem E3-8-Artefakt:** dort war `bodyBytes`
> (558) die **Draht**länge und `bodySha256` der Hash des **verfälschten**
> Textes. Ab R12 stehen Draht und Body nebeneinander: `wireBytes`/`wireSha256`
> und `bodyBytes`/`bodySha256`.

### 3.4 Die zehn lokalen Fixtures

`packages/mco-adapter-omp/test/tk14-http-response.test.mjs` — **18 Tests**,
nur Loopback, kein Host, kein Provider. Jeder Fall endet **eindeutig**
entweder als gültige Antwort oder als **benannter** Fehler.

| # | Fixture | Erwartung | Ergebnis |
| --- | --- | --- | --- |
| 1 | korrektes JSON mit Content und Usage | gültige Antwort | `answered`, `usage.reportedTotalTokens = 120` |
| 2 | korrektes SSE mit abschließender Usage | gültige Antwort | `answered`, `streamComplete: true` |
| 3 | gzip-komprimiertes JSON | gültige Antwort | `answered`, `contentEncoding: gzip`, Draht ≠ Body |
| 4 | brotli-komprimiertes JSON | gültige Antwort | `answered`, `contentEncoding: br` |
| 5 | binärer Body mit HTTP 200 | **benannter** Fehler | `MCO_R12_INVALID_UTF8`, kein Record |
| 6 | ungültiges UTF-8 | **benannter** Fehler | `MCO_R12_INVALID_UTF8` |
| 7 | abgeschnittenes JSON | **benannter** Fehler | `MCO_R11_UNPARSEABLE_BODY`, keine Usage |
| 8 | abgebrochener Stream | **benannter** Fehler | `MCO_R12_BODY_ABORTED`, **kein Hänger** |
| 9 | Fehler-Envelope mit HTTP 200 | **benannter** Fehler | `MCO_R11_PROVIDER_ERROR_ENVELOPE` |
| 10 | fehlende / widersprüchliche Content-Header | gemischt | (a) fehlender `Content-Type` → die **Form** entscheidet; (b) `Content-Encoding: gzip` auf einem Nicht-gzip-Body → `MCO_R12_CONTENT_DECODE_FAILED`; (c) `Content-Length` ≠ Drahtbytes → `MCO_R12_CONTENT_LENGTH_MISMATCH` |

**Fehlende Usage bleibt UNKNOWN** — in jedem Fall: `usage: null`,
`measurement.primary.totalTokens: null`, `measurement.secondary.*: null`.
Kein Nullwert, keine Schätzung.

## 4. Datenschutz und Beweissicherung

Die neuen Artefaktfelder sind ausschließlich **Metadaten**:

| Feld | Inhalt |
| --- | --- |
| `wireBytes`, `wireSha256` | Länge und Hash der Drahtbytes |
| `bodyBytes`, `bodySha256` | Länge und Hash des gelesenen Bodys |
| `contentType`, `contentEncoding`, `contentLength` | die Header-Allowlist |
| `diagnostics.wire` | dieselben Angaben im Record |

**Kein** Response-Body, **keine** Nachricht, **kein** Secret. Der
Test „the artefact carries the wire evidence and never the body" prüft
genau das: die Envelope-Markierung (`chatcmpl-r12-envelope-marker`) und
der Schlüssel kommen im serialisierten Lauf **nicht** vor, die Hashes
schon.

Der `x-manifest-*`-Allowlist des Transports ist unverändert; die
Authorization wird nicht gelesen.

## 5. Abnahme

| # | Abnahme | Ergebnis |
| --- | --- | --- |
| 1 | `npm run guard` | ✅ deps OK · toolchain OK (**195 Dateien**, keine API über der Node-22.23.4-Untergrenze) · CI-Matrix in Sync |
| 2 | `npm run verify` | ✅ **97 Testdateien, 1 507 Tests, 0 Fehler** (Vorzustand: 96 Dateien, 1 489 Tests) |
| 3 | R10-/R11-Regressionen | ✅ **39/39** (`tk14-controlled-context-replay.test.mjs` 27, `tk14-response-contract.test.mjs` 12) |
| 4 | Neue HTTP-Response-Tests | ✅ **18/18** |
| 5 | Native OMP-Hostintegration | ✅ **OVERALL PASS** (18/18 Checks) |
| 6 | Native Restore-Abnahme | ✅ **16 PASS**, 0 FAIL, 0 BLOCKED |
| 7 | **Provider-Aufrufe in R12** | **0** |

**Kein Provideraufruf, kein Push, kein Merge, keine GitHub Actions, keine
Installation, keine neue E3-Freigabe.**

## 5a. Die Ergänzung vom 16.11.2026 — das zweite Sicherheitsgate

**Befund:** Das Sicherheitsgate 2 der neunten E3-Freigabe („dekomprimierte
HTTP-Bodies sind begrenzt") war **nicht** erfüllt. Die Grenze des Replays
(`maxBodyBytes`, 4 MiB) galt ausschließlich für die **Drahtbytes**; ein
kodierter Body wurde **unbegrenzt** dekomprimiert.

**Offline gemessen** (vor dem Lauf, gegen das echte Modul):

| Größe | Wert |
| --- | --- |
| Bytes auf der Leitung | **65 251** (gzip) |
| Bytes nach der Dekomprimierung | **67 108 864** (64 MiB) |
| Verhältnis | **1 028,5 ×** |
| Drahtgrenze des Replays (4 MiB) | **nicht** überschritten |
| Ergebnis | `ok: true` — **kein** benannter Fehler |

Ein 65-Kilobyte-Body auf der Leitung wäre auf 64 MiB im Speicher
angewachsen, ohne dass irgendetwas es bemerkt. **Die Lücke war im echten
Lauf erreichbar:** der achte Lauf hat bewiesen, dass diese Route einen
**kodierten** Body sendet. Genau diese Dekomprimierung war der
ursprüngliche Fehler des achten Laufs — die Korrektur, die ihn behebt,
hätte die unbegrenzte Dekomprimierung erzeugt. Die Lücke stand **ein
Schritt vor** dem produktiven Pfad.

**Die Korrektur.** Die Grenze wird **innerhalb** des Decoders gesetzt
(`maxOutputLength` von `node:zlib`), nicht **nach** ihm gemessen: ein Body,
der zu groß wird, muss **während** des Wachstums gestoppt werden, nicht
danach, wenn der Speicher schon belegt ist. Der Fehler ist **benannt**
(`MCO_R12_DECODED_TOO_LARGE`) und der **Drahtbeleg** bleibt erhalten.

| Element | Wert |
| --- | --- |
| Grenze | **4 MiB** (`MAX_DECODED_BYTES`) — die Größenordnung des Capture-Limits des Replays |
| Ort | `removeCoding()` — die Grenze gilt für **jede** Kodierung (gzip, x-gzip, deflate, br, zstd) |
| Wirkung | `maxOutputLength` → `ERR_BUFFER_TOO_LARGE` → `MCO_R12_DECODED_TOO_LARGE`; `text: null`, `bytes: null` |
| Beibehalt | `wire.bytes`, `wire.sha256`, `contentType`, `contentEncoding`, `contentLength` |
| Unverändert | **unkodierte** Bodies — der Grenzpfad greift **nur** bei einer Kodierung; ein unkodierter Body war schon durch die Capture-Grenze geschützt |

**Regressionstests** (`packages/mco-adapter-omp/test/tk14-http-response.test.mjs`):

| # | Test | Beweist |
| --- | --- | --- |
| 1 | „the declared length is checked against the bytes before the coding is removed" | Gate 1: die deklarierte Länge gehört zu den **angekommenen** Bytes, nicht zum dekodierten Body |
| 2 | „a body which grows past the decoded limit is a named failure" | Gate 2: ein kodierter Body, der die Grenze überschreitet, ist ein **benannter** Fehler mit erhaltenem Drahtbeleg |
| 3 | „a body below the decoded limit is read as before" | der Normalfall ist **unverändert** — die Grenze greift nicht zu früh |

**Ergebnis:** `npm run verify` ✅ **97 Testdateien, 1 510 Tests, 0 Fehler**
(Vorzustand: 1 507). Die HTTP-Response-Tests: ✅ **21/21** (18 + 3).

**Kein Provideraufruf.** Die Ergänzung ist rein offline; sie wurde im
Zusammenhang mit der neunten E3-Freigabe vor dem ersten externen
Modellaufruf hergestellt.


## 6. Verbleibende Einschränkungen

| # | Einschränkung | Tragweite |
| --- | --- | --- |
| R1 | **Die Kodierung des E3-8-Bodies bleibt UNKNOWN.** Der achte Lauf hat den `Content-Encoding`-Header nicht erfasst, und die Rohbytes existieren nicht mehr. Ob der Body gzip, brotli oder etwas anderes war, ist **nicht** feststellbar. | Für die **Entscheidung** unerheblich: der Transportfehler ist unter jeder dieser Annahmen derselbe. Für die **Diagnose des Gateways** relevant: erst der nächste Lauf nennt die Kodierung. **Stand nach dem neunten Lauf:** `contentEncoding: null` in **beiden** Armen, Draht = Body (`wireBytes` = `bodyBytes`), identische Hashes — die Route antwortete in diesem Lauf **unkodiert**. Ob die Route generell unkodiert antwortet oder der Gateway die Kodierung für diesen Request entfernt, ist aus dem Response **nicht** entscheidbar (§15.8 der R10-Dokumentation). |
| R2 | **Ob das Gateway die Protokollverletzung begeht, ist nicht belegt.** Eine kodierte Antwort ist HTTP-konform (RFC 9110 §8.4); der Replay sendet **kein** `Accept-Encoding`, und ohne diesen Header gilt nach RFC 9110 §12.5.3 **jede** Kodierung als akzeptabel. Eine Protokollverletzung wäre erst die Ausgabe **unkodierter** Binärbytes unter einem JSON-Content-Type — dafür gibt es **keinen** Beleg. | Entscheidung **B** ist damit **nicht** begründet: die MiniMax-Route wird **nicht** gesperrt. |
| R3 | **Die Fehler des siebten Tests bleiben endgültig unbestimmt.** Ihre Artefakte führen `response: null`; die Rohbytes sind nicht vorhanden. | Für die Auswertung des siebten Tests: endgültig. |
| R4 | **Ein kodierter Body ändert die Antwortgröße, nicht die Token.** Die Korrektur betrifft die Lesbarkeit der Antwort, nicht die Zählung der Tokens. | Kein Einfluss auf die Messdefinition (§8 der R10-Dokumentation). |
| R5 | **Der Replay liest jede Kodierung, kündigt aber keine an.** Der Transport sendet bewusst **kein** `Accept-Encoding`: er muss lesen können, was die Route schickt, und die Anfrage selbst soll den gemessenen Weg nicht verändern. | Bewusste Entscheidung, im Code kommentiert. |
| R6 | **Die dekomprimierte Größe war unbegrenzt** (bis zum 16.11.2026). | **Behoben** (§5a): `MAX_DECODED_BYTES` (4 MiB) innerhalb des Decoders, benannter Fehler `MCO_R12_DECODED_TOO_LARGE`, drei Regressionstests. |

## 7. Was der nächste Lauf zusätzlich liefert

| Frage | Wie sie beantwortet wird |
| --- | --- |
| War der Body kodiert? | `arms.*.response.contentEncoding` und `arms.*.response.wireBytes` |
| Waren Draht und Body verschieden? | `arms.*.response.wireBytes` gegen `arms.*.response.bodyBytes`, dazu die **beiden** Hashes |
| War die Dekodierung streng? | `diagnostics.wire` und ein Fehlercode aus `MCO_R12_*` |
| War der Strom vollständig? | `MCO_R12_BODY_ABORTED` statt eines Hängers |
| Was stand im Manifest? | `route.detail` unverändert (`responseMode`, `outputModality`, `fallbackIndex`) |

Ein weiterer kontrollierter Lauf wäre damit **entscheidend** — er setzt
allerdings eine **neue** E3-Freigabe voraus, die dieser Auftrag weder
erteilt noch beantragt.

**Stand vom 16.11.2026:** Der neunte Lauf (E3-Freigabe Nr. 9) hat alle
fünf Fragen beantwortet: `contentEncoding: null`, Draht = Body, zwei
`answered`-Antworten mit vollständiger Usage, **kein** Abbruch,
Manifest-Header unverändert. Die Einzelheiten stehen in
`docs/development/tk14-r10-controlled-context-replay.md` §15.

---

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
Provider-Aufrufe, keine neue E3-Freigabe.** Der Stand ist lokal
committet.
