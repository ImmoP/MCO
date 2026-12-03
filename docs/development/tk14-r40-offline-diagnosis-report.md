# TK-14 / R40 — Offline-Diagnose des Live-Laufs `2026-11-22T13-25-32-893Z-27052-2053076c`

**Phase:** Diagnose (Beweissicherung). **Keine** Fixes, **keine** Produktionsänderung, **keine** neue Release-Version.
**Methode:** ausschließlich offline. Kein Provider-Request. R40-v1 ist verbraucht und wurde **nicht** wiederholt.
**Arbeitsverzeichnis:** `/work/mco-tk12-windows` @ `bc34758`.
**Unverändert:** `.runtime/r39/**`, `.runtime/r40/**` (inkl. Verbrauchsmarker), Produktivcode, Testsuite.

---

## 0. Kurzfassung

Der Live-Lauf scheiterte an **drei voneinander unabhängigen** Defekten, von denen **keiner** ein Produktfehler des MCO-Kerns ist:

| # | Defekt | Klasse | Beleg |
|---|---|---|---|
| **A** | Das Restore-Werkzeug lieferte **48 Bytes** (`[mco-restore-error: unavailable or unauthorized]`) statt des Originals | Mess-/Transkriptions-Defekt | Reproduktion offline, byteidentisch |
| **B** | Der Runner las das persistierte Original **nach** dem Session-Purge — Roundtrip **immer** `not_measurable` | Messfenster-Defekt | Reproduktion offline |
| **C** | `cacheWrite`: Guard `null` (nicht gemessen) vs. OMP `0` (Host-Default) → beide Arme `UNKNOWN` | Semantik-Defekt | Guard-SSE, OMP-Binary-Mapping |

Zusätzlich enthält der Report **drei** Zähl-Artefakte (Doppeltzählung kumulativer Zähler), die die Blockertexte verfälschen: „8 Werkzeugaufrufe" sind **4**, „3" sind **2**, „2 Restore-Aufrufe" sind **1**.

**Das wichtigste Ergebnis:** Der MCO-Kern hat in diesem Lauf **nichts falsch gemacht**. Der Live-Lauf hat **nie** gemessen, ob MCO Token spart — und konnte es auch nicht.

---

## 1. Die zwei Restore-Aufrufe (Aufgabe 1)

### 1.1 Was tatsächlich stattfand

Der Report nennt `restoreCalls: 2`. Das ist ein **Aggregationsartefakt**:

```
scripts/tk14-r40-minimax-live.mjs:1939   restoreCalls: sum('restoreCalls'),
```

`sum()` addiert **kumulative** Pro-Request-Zähler. Aus dem Guard-Journal (Arm B):

| Request | `restoreCalls` (kumulativ) | tatsächlich neu |
|---|---|---|
| n=1 | 0 | 0 |
| n=2 | 0 | 0 |
| n=3 | **1** | **1** |
| n=4 | **1** | 0 |
| n=5 | 0 | 0 (abgewiesen) |

`0 + 0 + 1 + 1 + 0 = 2` → **Reportwert 2**.
Tatsächlich hat das Modell das Restore-Werkzeug **genau einmal** aufgerufen (Request n=3).

> **Korrektur gegenüber dem Report:** Der Report führt zwei Restore-Aufrufe. Es war **einer**. Beleg: `scripts/tk14-r40-minimax-live.mjs:1939` (`sum` über kumulative Werte) gegen `.runtime/r40/journals/…-arm-B-guard.jsonl`.

### 1.2 Die 48 Bytes sind eindeutig identifiziert

`packages/mco-adapter-omp/src/tk14-local-beta-entry.js:213`

```js
const BLOCKED = '[mco-restore-error: unavailable or unauthorized]';
```

UTF-8: **exakt 48 Bytes**.

Die Core-E2E-Verlusttexte sind **52** bzw. **57** Bytes:

```js
// packages/mco-core/src/core-e2e.js:23-33
[mco-restore-error: original unavailable; reason=L1]   // 52
[mco-restore-error: original unavailable; reason=unknown] // 57
```

**Die Beobachtung 48 Byte kann nur `BLOCKED` sein.** Offline reproduziert (`node -e`, Längenmatrix).

### 1.3 Die Verweigerung geschah **vor** `core.restore()`

```js
// packages/mco-adapter-omp/src/tk14-local-beta-entry.js:535-537
return { ok: false, text: restored.text ?? BLOCKED, ... };
```

Eine **fehlgeschlagene** Core-Restore-Antwort liefert den 52-/57-Byte-Text — **nie** 48 Byte. Die 48 Byte entstehen ausschließlich in den fünf `BLOCKED`-Zweigen **vor** dem Core-Aufruf:

| Zeile | Bedingung | im Live-Lauf ausgeschlossen? |
|---|---|---|
| `:517-519` | `v1 === null` / `runtime.ended` / `report.admitted !== true` | ✅ `admitted:true` |
| `:520-523` | Session-ID `null` oder `!== runtime.sessionId` | ⚠️ **offen** |
| `:524-526` | `gate.check(sessionId).pass !== true` | ✅ Gate passierte (Rahmen publiziert) |
| `:527-530` | `parseOmpStoreRef(...) === null` → `MCO_LOCAL_BETA_RESTORE_REF_INVALID` | ⚠️ **offen** |
| `:532-534` | `runtime.ended` nach dem Restore | ✅ Restore lief mitten in der Session |
| `:540` | V1-Slice fehlgeschlagen | ⚠️ **offen** |
| `:544-546` | Catch-all → `MCO_LOCAL_BETA_RESTORE_FAILED` | ⚠️ **offen** |

`runtime.ended` war zum Restore-Zeitpunkt `false` (der Restore passierte in Request n=3, das `session_shutdown` kam später).

### 1.4 Offline-Reproduktion: die vollständige Beta-Kette

Mit der **echten** `installLocalBeta` und einem Mock-OMP-Host (offline, kein Provider) wurde der gesamte Pfad durchgespielt:

```
Frame publiziert (718 B für die 2026-Byte-Fixture)
        │
        ├─ kanonische Referenz            → Restore: 2026 B  ✅
        ├─ Referenz + "." (Punkt)          → Restore:  48 B  ✘  ← 48-Byte-Fall
        ├─ Referenz ohne "[mco-ref:"-Präfix → Restore:  48 B  ✘
        ├─ andere Session-ID im Tool-Ctx   → Restore:  48 B  ✘
        ├─ ungültiger chunkId ("v1-chunk-0")→ Restore:  48 B  ✘
        ├─ gültiger chunkId ("c0")         → Restore: 243 B  ✅
        ├─ startLine=1                     → Restore: 2026 B ✅
        └─ ctx.agent.kind fehlt/"sub"     → **kein Frame** (published:0)
```

Der letzte Fall ist **wichtig**: er erzeugt **gar keine** Veröffentlichung. Im Live-Lauf **wurde** aber ein Rahmen publiziert (734 B). Also galt im Live-Lauf `ctx.agent.kind === 'main'` — der Fall „Agent-Kontext" ist **ausgeschlossen**.

### 1.5 Toleranz-Matrix des Referenz-Parsers

`parseOmpStoreRef` (`packages/mco-adapter-omp/src/tk12-reference-adapter.js:226-248`) akzeptiert **nur zwei** Formen:

| Form | Ergebnis |
|---|---|
| kanonisch `[mco-ref:…]` | ✅ |
| nackt (ohne Klammern) | ✅ |
| Groß-/Kleinschreibung der Hex-ID | ✅ |
| **abschließender Punkt** | ❌ → 48 B |
| **abschließendes Leerzeichen** | ❌ → 48 B |
| **führendes Leerzeichen** | ❌ → 48 B |
| Leerzeichen vor `]` | ❌ → 48 B |
| Anführungszeichen / Backticks | ❌ → 48 B |
| `mco_ref`-Tippfehler | ❌ → 48 B |
| abgeschnittene Authority | ❌ → 48 B |
| fremde Session | ❌ → 48 B |

**Präzedenzfall:** `docs/development/e3-live-ab-run.md:82-83` und `:633-634` dokumentieren für den früheren Live-A/B-Lauf (MiniMax M3, 15.11.2026): das Modell rief das Restore-Werkzeug **sechsmal** auf, alle sechs mit `unavailable or unauthorized` abgewiesen — **derselbe 48-Byte-Marker**. `packages/mco-adapter-omp/src/tk12-reference-adapter.js:206-212` hält fest, dass das Modell damals **alle sechs** Aufrufe die Klammern verlor; diese Form wird seither toleriert. **Trailing-Punkte sind der nächste, nicht abgedeckte Transkriptionsfehler.**

### 1.6 Beweisgrenze

> **Die exakten Restore-Argumente des Live-Laufs sind nicht mehr lesbar.**
>
> Der Runner löscht sein eigenes Temporärverzeichnis (`scripts/tk14-r40-minimax-live.mjs:2336-2338`, `rm(root,{recursive:true})`). Damit sind das **Session-Journal** des Live-Laufs und der **Beta-Store** des Live-Laufs **gone**. Der Verbrauchsmarker (`.runtime/r40/live-runs/1cb7c72e…json`) und das Guard-Journal **sind** erhalten.
>
> Die 48 Byte sind **bewiesen** (eindeutige Längenzuordnung + Offline-Reproduktion). **Welcher** der drei verbleibenden Zweige (`:529` Referenz-Parse, `:540` V1-Slice, `:545` Catch-all) feuerte, ist **nicht** beweisbar — nur **eingrenzbar**.
>
> Die in §1.5 gezeigten Verzeichnisse `$TEMP/mco-r40-live-B-*` (Zeitstempel 00:47–00:52) stammen aus **früheren Probeläufen**, **nicht** aus dem Live-Lauf 13:25:32. Sie belegen nur den **Mechanismus**, nicht den Live-Befund, und sind als solche gekennzeichnet.

---

## 2. Referenzgültigkeit, Store-Lebenszyklus, Session-Isolation, Aufräumen (Aufgabe 2)

### 2.1 Referenzgültigkeit

**Die Referenz im Rahmen ist korrekt.** `packages/mco-core/src/compression/contracts.js:293-299` (`formatStoreRef`) erzeugt `[mco-ref:<64hex>:<kind>:<sizeBytes>:<sessionId>:<authority>]`. Offline verifiziert:

```
Rahmens-ID  e6977ce8… == envelope.contentId  ✅
Dateiname   <64hex>.json == envelope.id       ✅
```

Der Runner liest über `parseMcoReference` (`:1530-1538`) genau diese `contentId` und `readPersistedOriginal` (`:1553-1580`) vergleicht `envelope.contentId !== contentId` (`:1573`) — **layout-kompatibel**. Der Runner hätte das Original **gefunden**, wenn es noch im Store gelegen hätte.

### 2.2 Store-Lebenszyklus — der Purge kommt zu früh

Offline reproduziert:

```
VOR  session_shutdown:  Store hält 3 Dateien
   .mco-local-beta-store.json        (Journal)
   2d61ca945e…  kind=store-journal  sizeBytes=421
   d6c729452a…  kind=tool-result   sizeBytes=2026   ← das Original
   readPersistedOriginal() → FOUND (2026 B)

NACH session_shutdown:  Store hält 2 Dateien (Original weg)
   readPersistedOriginal() → null (NICHT MESSBAR)
   beta.purgeCode = MCO_OMP_SESSION_PURGED, purged = true
```

**Der Store ist nicht defekt. Das Messfenster ist es.**

Die Reihenfolge im Runner:

| Ort | Was |
|---|---|
| `scripts/tk14-r40-minimax-live.mjs:2162-2182` | `finally` des Kindprozesses: Guard schließen, Session-Files lesen |
| `:2185` | `readSessionFiles(agentDir)` — **nach** dem Kindprozess |
| `:2255-2258` | `readPersistedOriginal(betaStore, contentId)` — **nach** dem Kindprozess |
| `packages/mco-adapter-omp/src/tk14-local-beta-entry.js:592` | `lifecycle.purgeSession(runtime.sessionId)` — **im** Kindprozess, bei `session_shutdown` |

Der Kindprozess beendet sich ⇒ `session_shutdown` ⇒ Purge. Der Runner liest danach. **Der Roundtrip ist damit strukturell nie messbar** — unabhängig davon, ob der Restore funktioniert hätte.

> **Das ist die Ursache von `restoreComparison.roundTrip.status = "not_measurable"` mit `reason: "the store does not hold the persisted original any more"`.** Nicht: „das Original wurde nie gespeichert."

### 2.3 Session-Isolation

`packages/mco-adapter-omp/src/tk14-local-beta-entry.js`:

- `contextSession(ctx)` (`:180-191`) verlangt `ctx.agent.kind === 'main'`.
- `sessionIdOf(ctx)` (`:193-202`) verlangt das **nicht**.

**Asymmetrie.** `sessionIdOf` wird an der Stelle benutzt, an der die **Session-ID** gebraucht wird; `contextSession` dort, wo zusätzlich der Agent-Typ zählt. Offline bestätigt: fehlt `agent.kind` oder ist es `'sub'`, wird **gar nichts** publiziert (`observed: 0`). Im Live-Lauf wurde publiziert ⇒ `kind === 'main'` galt.

Der Restore-Pfad nutzt `sessionIdOf` (`:521`) — die Session-Bindung ist also **nicht** an den Agent-Typ gekoppelt. Die Isolation selbst ist korrekt: `purgeSession(runtime.sessionId)` (`:592`) räumt **nicht** die Session-ID aus dem Shutdown-Event, sondern die **eigene** — bewusst, mit Kommentar (`:586-591`), damit ein fremdes Event nicht fremde Originale löscht.

### 2.4 Aufräumen / vorzeitige Freigabe

**Verdikt: Die Freigabe ist/by design, aber sie zerstört das Messfenster.**

- `runtime.ended = true` (`:584`) **vor** `lifecycle.purgeSession(...)` (`:592`) — die Reihenfolge ist korrekt (erst „kein Restore mehr", dann löschen).
- Der Purge selbst ist Produktverhalten: der Namespace einer beendeten Session soll nicht liegen bleiben.
- **Der Fehler sitzt im Messpunkt, nicht im Store:** der Runner liest **nach** dem Prozessende.

Das ist **kein** Sicherheits- oder Datenverlustproblem — es ist ein **Messinstrumentproblem**. Die Korrektur ist eine **Reihenfolgefrage**: das Original muss **innerhalb** der Session-Spanne (vor `session_shutdown`) abgelesen werden, oder der Runner muss den Purge für die Messung anhalten.

### 2.5 Store- und Session-Isolation im Kern

- `packages/mco-core/src/store/seam.js:542` (`get`): Journal-Abgleich auf `id + sessionId + authority`; TTL (`:600`); L1–L4-Markierungen; L4 bei `deriveStoreId(restored) !== id` oder abweichender `declaredSize` (`:653-668`).
- `packages/mco-core/src/store/seam.js:967-998` (`purge`): löscht **nur** die genannte Session; Inhalt wird erst gelöscht, wenn seine letzte Referenz weg ist.
- `packages/mco-core/src/store/ref.js:78-86` (`deriveStorageId`): der Dateiname ist **nicht** die `contentId`, sondern `sha256('mco:originals:session:v1\0' + sessionId + '\0' + contentId)`. Der Envelope trägt **beide**.

---

## 3. Cache-Write: Guard `null` vs. OMP `0` (Aufgabe 3)

### 3.1 Was gemessen wurde

Alle 7 Requests, beide Quellen, eine einzige Kategorie weicht ab:

```json
// .runtime/r40/reports/…json → arms[1].usage.requests[0].comparison.categories
{ "category": "cacheWrite", "guard": null, "session": 0, "agreed": false }
```

`input`, `output`, `cacheRead` stimmen in **allen** sieben Requests überein.

### 3.2 Der Guard ist korrekt — `null` heißt „nicht gemessen"

```js
// scripts/tk14-r40-guard-relay.mjs:570-576
_take(category, raw, event) {
  if (raw === undefined || raw === null) return;   // ← fehlendes Feld: Wert bleibt
  const value = numberOrNull(raw);
  if (value === null) return;
  this[category] = value;
  this.sources[category] = event;
}
```

Der Guard-Journal bestätigt: `sources.cacheWriteTokens: null` in **allen vier** weitergeleiteten Requests. Da `_take` nur bei vorhandenem Feld einen Wert setzt, folgt zwingend:

> **Das Provider-SSE enthielt in keinem Request ein `cache_creation_input_tokens`-Feld.**

Hinweis: `cacheReadTokens` kam aus `message_delta`, nicht aus `message_start` — der `message_start`-Usage-Block des Providers enthielt die Cache-Felder entweder gar nicht oder nicht in dieser Form.

### 3.3 OMPs `0` ist ein **Default**, keine Messung

Aus dem OMP-Binary (`omp.exe`), Anthropic-kompatibler Pfad:

```js
e.usage.input     = s.input_tokens || 0;
e.usage.output    = s.output_tokens || 0;
e.usage.cacheRead = s.cache_read_input_tokens || 0;
e.usage.cacheWrite = s.cache_creation_input_tokens || 0;   // ← fehlend ⇒ 0
```

`|| 0` macht ein **fehlendes** Feld von einem gemessenen Nullwert **ununterscheidbar**. (Dieselbe Konstruktion in der Stream-Akkumulation: `d += u.cache_creation_input_tokens ?? 0`.)

> **Beide Seiten sind ehrlich, aber unvereinbar:** Der Guard sagt „nicht gemessen", OMP sagt „0". **Keine** der beiden Zahlen darf in die andere Richtung umgedeutet werden.

### 3.4 Die Kette bis zum Fehlschlag

```
scripts/tk14-r40-minimax-live.mjs:1768-1770
  agreed = (guardValue === null && sessionValue === null) ? true
         : (guardValue !== null && sessionValue !== null && guardValue === sessionValue);
```

`null` gegen `0` ⇒ `agreed: false` ⇒ **alle 7 Requests** `UNKNOWN` ⇒ beide Arme `usage.known: false` ⇒ Check `the-token-comparison-was-measured` **rot** mit

```
"the two sources disagree: cacheWrite (the guard measured no value)"
```

> **Das ist die eigentliche Ursache des `MCO_R40_LIVE_USAGE_UNKNOWN`.**

### 3.5 Konsequenz — ohne Beweissubstitution

Der Nutzer hat ausdrücklich untersagt, ein fehlendes Provider-Feld als gemessene Null zu lesen. Die Konsequenz daraus ist **nicht**, die Kategorie fallen zu lassen, sondern:

- Guard-Seite: `null` = **nicht gemessen** (korrekt, bleibt).
- OMP-Seite: `0` = **Default**, weil der Provider das Feld nicht lieferte (korrekt, bleibt — aber **als Default markiert**).
- Der Vergleich muss **beide** Richtungen unterscheiden: *fehlend* ≠ *Null*.

Der Vergleich muss also **beide** Seiten als *unbestimmt* erkennen können, um einen *gemessenen* Nullwert von einem *Default* zu unterscheiden — und darf **niemals** `null → 0` koerzieren.

---

## 4. Der widersprüchliche Rest-Byte-Wert und die dreifache Veröffentlichung (Aufgabe 4)

### 4.1 Die Rekonstruktion geht exakt auf

Aus dem Guard-Journal (Arm B), kumulative Pro-Request-Zähler:

| Request | `toolResultBytes` | `frameBytes` | `residualBytes` | neu |
|---|---|---|---|---|
| n=1 | 0 | 0 | 0 | — |
| n=2 | 734 | 734 | 0 | Frame 734 |
| n=3 | 999 | 734 | 0 | Restore 48 + Bash 217 = 265 |
| n=4 | 1230 | 734 | 0 | Bash 231 |

**Probe:** `734 + 48 + 217 + 231 = 1230` ✅ — die Byte-Arithmetik des Laufs ist geschlossen.

### 4.2 `residualBytes = 0` ist arithmetisch korrekt, aber semantisch irreführend

```js
// scripts/tk14-r40-guard-relay.mjs:376-387
if (text.startsWith(R40_GUARD_FRAME_PREFIX)) {
  facts.frameSeen = true;
  facts.publishedBytes += textBytes;
  const frame = frameBytesOf(text);
  if (frame !== null) {
    facts.frameBytes += frame;
    facts.residualBytes += textBytes - frame;   // ← NUR für Frame-Blöcke
  }
}
```

Der Rest wird **ausschließlich** für Blöcke berechnet, deren Text mit `[mco-v1 ` beginnt. Das 48-Byte-Restore-Ergebnis und die rohen Bash-Ergebnisse gehen **nie** ein.

> `residualBytes: 0` bedeutet also: „der Host hat an **den Frame** keinen Zeitvermerk angehängt." Es bedeutet **nicht** „es gibt keine Restbytes".

### 4.3 `residualMatches: false` — die Rechenprobe schlägt fehl, zu Recht

```js
// scripts/tk14-r40-minimax-live.mjs:3140-3142
residualMatches: toolResultBytesB - frameBytesB === residualBytesB
```

`2963 − 2202 = 761 ≠ 0` ⇒ `false`. Die Probe ist **korrekt implementiert** und schlägt fehl, weil die beiden Summen **unterschiedlich doppelt gezählt** sind:

- `toolResultBytes 2963` = `0 + 734 + 999 + 1230` (kumulativ, **4×**-Summation)
- `frameBytes 2202` = `0 + 734 + 734 + 734` (ebenfalls kumulativ, aber die **Frame**-Blöcke werden **nur in den Requests 2–4** gezählt ⇒ **3×**-Summation)

Die Differenz 761 ist ein **Zähl-Artefakt**, kein Byte-Befund.

### 4.4 `reductionAttributableToFrame: -176` — die Ursache

```js
// scripts/tk14-r40-minimax-live.mjs:3145
reductionAttributableToFrame: originalBytes - frameBytesB
```

`2026 − 2202 = −176`. Hier wird der **übertragene** Summenwert (2202 = 3 × 734) benutzt, nicht der **publizierte** Einzelwert.

Der Report führt den richtigen Wert **selbst**:

```json
"publishedFrameBytes": 734,     ← die eine, echte Veröffentlichung
"originalBytes": 2026
```

**Die „Reduktion" ist gegen einen dreifach gezählten Frame gerechnet.** Richtig wäre (für die *eine* Veröffentlichung) `2026 − 734 = +1292` — die Frame ist **kleiner** als das Original.

### 4.5 Die dreifache Veröffentlichung ist erklärt

`frameBytes` summiert **über Requests**. Jeder Request sendet die **gesamte Konversation** mit. Derselbe **eine** Frame-Block erscheint in Request 2, 3 und 4 ⇒ 3 × 734 = 2202.

> **Es gab genau eine Veröffentlichung** (734 B), nicht drei. Der Report benennt das korrekt in `comparison.publishedFrameBytes: 734`, zieht aber an anderer Stelle die Summe.

**Zusatzfehler:** `comparison.confounds.restoreToolSchemaBytes: 464` widerspricht `restoreToolSchemaDetail.totalBytes: 484` (`nameBytes 20 + descriptionBytes 183 + schemaBytes 281 = 484`) — **zwei unvereinbare Zahlen im selben Report.**

---

## 5. Acht Werkzeugaufrufe und das überschrittene B-Budget (Aufgabe 5)

### 5.1 Die "8" sind 4 — dieselbe Doppeltzählung

```js
// scripts/tk14-r40-minimax-live.mjs:1931-1934
assistantToolUseCount: sum('assistantToolUseCount'),
toolResultCount:      sum('toolResultCount'),
restoreCalls:         sum('restoreCalls'),
```

Arm B, kumulativ: `[0, 1, 3, 4]` ⇒ Summe **8**, tatsächlich **4**.
Arm A, kumulativ: `[0, 1, 2]` ⇒ Summe **3**, tatsächlich **2**.

| | Report | tatsächlich |
|---|---|---|
| Arm A Werkzeugaufrufe | 3 | **2** |
| Arm B Werkzeugaufrufe | 8 | **4** |
| Arm B Restore-Aufrufe | 2 | **1** |
| Arm B Werkzeug**ergebnisse** | 8 | **4** |

> **Der Blocker „the number of executed tool calls differs: arm A 3, arm B 8" beruht auf aufgeblähten Zahlen.** Die *Richtung* des Confounds überlebt (2 ≠ 4), die *Magnitude* nicht.

### 5.2 Die tatsächliche Modellsequenz (rekonstruiert)

```
Request 1  →  das Modell stellt die Aufgabe; noch kein Werkzeugaufruf
Request 2  →  bash#1  (cat metrics.txt)
              die Beta ERSETZT das 2026-B-Ergebnis durch den 734-B-Frame
              assistantTextBytes = 27
Request 3  →  mco_restore_original  +  bash#2   (parallel)
              Restore → 48 B (die Verweigerung)
              bash#2 → 217 B
              assistantTextBytes = 127   (das Modell kommentiert den Fehlschlag)
Request 4  →  bash#3  (dritter Versuch) → 231 B
Request 5  →  VOR dem Socket abgewiesen: MCO_R40_BUDGET_EXHAUSTED
```

**Die Modellentscheidungen:** Der Frame allein genügte dem Modell nicht — es rief das Restore-Werkzeug auf, bekam die Verweigerung und versuchte es mit **zwei weiteren** Bash-Aufrufen.

### 5.3 Die Kausalität

> **Das überschrittene B-Budget ist eine Folge des fehlgeschlagenen Restores, nicht eine Eigenschaft des Budgets.**

```
48-Byte-Verweigerung
   → das Modell reagiert (2 zusätzliche Werkzeugaufrufe)
   → ein zusätzlicher Request (n=4) wird nötig
   → Request n=5 überschreitet maxUpstreamRequests = 4
   → Guard verweigert VOR dem Socket → Kindprozess Exit-Code 1 → solved: false
```

### 5.4 Das Budget

```js
// scripts/tk14-r40-minimax-live.mjs:329-336
export const R40_LIVE_BUDGET = Object.freeze({
  providerRequests: 7, perArmRequests: 3,
  perArmMaxRequests: Object.freeze({ A: 3, B: 4 }),
  repeat: 'never', automaticRetries: false, modelFallback: false,
});

// scripts/tk14-r40-guard-relay.mjs:121
export const R40_GUARD_MAX_UPSTREAM_REQUESTS = 4;
// scripts/tk14-r40-guard-relay.mjs:940
if (forwarded >= maxUpstreamRequests) { /* MCO_R40_BUDGET_EXHAUSTED, vor dem Socket */ }
```

Arm B: 4 weitergeleitet, 1 verweigert. **`the-provider-budget-was-not-exceeded` und `arm-b-stayed-within-its-per-arm-budget` sind beide grün** — die Durchsetzung hat exakt funktioniert. Rot ist `the-provider-budget` **nur** deshalb, weil das Ziel nicht erreicht wurde.

### 5.5 Ein methodischer Fehler nebenbei

`payloadCandidate` (`scripts/tk14-r40-minimax-live.mjs:1465-1472`) wählt das **größte** `bash`-Ergebnis. In Arm B war das **nicht** das Fixture-Ergebnis, sondern das Ergebnis eines **anderen** Bash-Befehls (2458 B). Deshalb:

```
payloadComparison: { status: "different_length", bytes: 2458, payloadBytes: 2026 }
```

Die 432 B Differenz (`2458 − 2026`) sind der **Host-Zeitvermerk** eines anderen Kommandos — **kein** MCO-Effekt. Arm A traf es (2026 B, `identical`).

---

## 6. Tokenverbrauch und Aufgabenqualität (Aufgabe 6)

### 6.1 Die Messung (Guard-Seite, Draht)

| | Arm A (3 Requests) | Arm B (4 Requests) |
|---|---|---|
| input | 4634 | 4240 |
| output | 1152 | 1660 |
| cacheRead | 6630 | 10363 |
| cacheWrite | **nicht gemessen** | **nicht gemessen** |
| **Summe (input+output+cacheRead)** | **12416** | **16263** |
| requestBytes | 9306, 11767, 15114 | 9888, 11012, 13560, 15107 |

### 6.2 Warum **keine** kausale MCO-Ersparnis ableitbar ist

Drei unabhängige Gründe, jeder für sich ausreichend:

1. **Die Usage ist nicht vergleichbar.** Beide Arme sind `UNKNOWN` (`MCO_R40_LIVE_USAGE_UNKNOWN`) — die Kategorie `cacheWrite` weicht in allen 7 Requests ab (§3). `comparison.tokenDelta` ist durchgängig `null` / `UNKNOWN` / `comparable: false`.
2. **Die Arme sind nicht vergleichbar.** `comparison.comparability.comparable: false`, zwei benannte Blocker:
   - **Werkzeug-Schemata:** Arm B trägt das `mco_restore_original`-Schema in **jedem** Request (`nameBytes 20 + descriptionBytes 183 + schemaBytes 281 = 484 B`), Arm A nicht. Das **inflatiert** Arm Bs Eingabetoken.
   - **Werkzeugaufruf-Zahlen:** 2 vs. 4 (korrigiert) — die Request-2-Historien unterscheiden sich in der **Form**, nicht nur in der Nutzlastgröße.
3. **Der Report selbst verbietet die Schlussfolgerung.** `comparison.compression.causal: false`, `confoundsPresent: true`:
   > *"a byte difference is a difference of the OBSERVED REQUEST BYTES, not a compression effect — no causal token saving is computed from these runs"*

> **Es wird hier ausdrücklich keine MCO-Ersparnis abgeleitet.** Arm B hat in der Summe **mehr** Token verbraucht (16263 vs. 12416) — das ist **kein** MCO-Effekt, sondern die Summe aus (a) dem um 484 B größeren Werkzeug-Schema in jedem Request, (b) **zwei zusätzlichen** Werkzeugaufrufen und (c) dem zusätzlichen Request. Ein Vergleich „roh vs. komprimiert" wäre erst nach Beseitigung aller drei Confounds zulässig.

### 6.3 Cache-Vergleich

`comparison.cacheComparison.enabled: false` — `providers.cacheRetention: none`. Prompt-Caching war **per Konfiguration aus**. Der Report stellt zudem fest: die Cache-Felder waren in **beiden** Armen vorhanden. Ein Cache-Token-Vergleich ist damit **nicht möglich und nicht bedeutsam**. Konsistent mit §3: `cacheRead` ist in beiden Armen **gleich** gemessen worden (also vorhanden), `cacheWrite` **nicht**.

### 6.4 Aufgabenqualität

| | Arm A | Arm B |
|---|---|---|
| `payloadComparison` | `identical` (2026 B) | `different_length` (2458 B — **anderes** Kommando, §5.5) |
| `restoreAttempted` | false | **true** |
| `restoreCompleted` | false | **false** |
| Budget | 3/3 | 4/4 + **1 verweigert** |
| `solved` | **true** | **false** |
| Kindprozess-Exit | 0 | **1** |

**Arm B hat die Aufgabe nicht gelöst**, weil (a) das Restore fehlschlug, (b) das Modell danach zwei weitere Werkzeugaufrufe brauchte und (c) das 4er-Budget dadurch erschöpft war.

### 6.5 Die drei roten Checks — vollständig erklärt
| Check | Ursache | Adresse |
|---|---|---|
| `the-token-comparison-was-measured` | `cacheWrite` null vs. 0 ⇒ beide Arme `UNKNOWN` | §3 |
| `the-usage-was-measured-in-both-arms` | dito | §3 |
| `restore-delivered-live` | `restoreAttempted: true`, `restoreCompleted: false` — der Restore lieferte 48 B statt der Nutzlast | §1 |

Der Verdict `FAIL` / `MCO_R40_LIVE_BUDGET` / `MCO_R40_LIVE_USAGE_UNKNOWN` ist damit **vollständig** auf drei Defekte zurückgeführt.

---

## 7. Priorisierte, minimale Fehlerliste mit offline-Abnahmekriterien (Aufgabe 7)

> **Reihenfolge = Wirkung auf das, was der nächste Lauf messen soll.** Fix 1 und 2 sind Voraussetzung für eine aussagekräftige Live-Messung; Fix 3 macht die Usage vergleichbar; Fix 4 und 5 korrigieren die Zählung, auf der die Blockertexte beruhen.

### **Fix 1 (P0) — Referenz-Transkriptionsfehler tolerieren**

**Problem:** Jede Abweichung der Referenz vom exakten Token-Shape ⇒ 48-Byte-Verweigerung. Der häufigste LLM-Artefakt — ein abschließender Punkt — ist **nicht** toleriert (§1.5). Präzedenz: 15.11.2026, 6/6 Aufrufe abgewiesen.

**Ort:** `packages/mco-adapter-omp/src/tk12-reference-adapter.js:226-248` (`parseOmpStoreRef`).

**Minimaler Eingriff:** Vor der Regex-Prüfung **einmal** normalisieren: führende/umgebende Leerzeichen entfernen, **eine** abschließende Satzzeichen-Menge (`.`, `,`, `;`, `:`) entfernen, öffnende/schließende Anführungszeichen und Backticks entfernen. **Danach** unverändert `REF_RE` + `validateStoreRef` + `formatStoreRef`-Roundtrip.

**Sicherheitsgrenze (muss unverändert bleiben):** Die Normalisierung darf **keine** Prüfung aufweichen — der Token muss weiterhin vollständig sein (alle fünf Felder), die Session muss die **eigene** sein, der Roundtrip durch `formatStoreRef` muss halten, TTL und Authority bleiben im Store Seam. **Kein** Hex-Case-Folding, **kein** Feld-Rewriting, **kein** Entfernen innerer Zeichen.

**Offline-Abnahme:**
1. `parseOmpStoreRef` liefert für die Matrix aus §1.5: kanonisch ✅, nackt ✅, Hex-Case ✅, **Punkt ✅, Komma ✅, Semikolon ✅, Doppelpunkt ✅,führendes/folgendes Leerzeichen ✅, Anführungszeichen ✅, Backticks ✅**; **weiterhin `null`**: `mco_ref`-Tippfehler, abgeschnittene Authority, fehlende `sizeBytes`, **fremde Session**, beliebige Zeichenkombination, die kein gültiger Token ist.
2. **Negativ-Invariant:** Nach der Normalisierung muss `formatStoreRef(parseOmpStoreRef(x))` **exakt** der kanonische Token **ohne** Normalisierung sein — d. h. die Normalisierung verändert nur die **Eingabe**, nie den **Store-Token**.
3. **End-to-End offline** (Mock-Host, reale `installLocalBeta`): Restore mit Referenz **plus Punkt** ⇒ **2026 B**, `isError: false`, `counters.restoreFailures === 0`.
4. Der bestehende Test `test/tk14-restore-reference.test.mjs` (`:231-242`, `:387-389`) bleibt **grün**; die Negativfälle dort werden **nicht** aufgeweicht.

---

### **Fix 2 (P0) — Das Roundtrip-Messfenster öffnen**

**Problem:** Der Runner liest das persistierte Original **nach** dem `session_shutdown`, das den Namespace purgiert ⇒ `not_measurable` **immer**, unabhängig vom Restore-Erfolg (§2.2).

**Ort:** `scripts/tk14-r40-minimax-live.mjs:2255-2258` (Lesepunkt) ↔ `packages/mco-adapter-omp/src/tk14-local-beta-entry.js:592` (Purge).

**Minimaler Eingriff (zwei mögliche, **eine** wählen):**
- **(a) Lesen vor dem Shutdown:** ein `session`-lokaler Hook im Beta, der das persistierte Original **vor** `purgeSession` materialisiert (oder den Store **vor** dem Purge in einen Mess-Snapshot kopiert), und der Runner liest diesen Snapshot. **Bevorzugt**, weil die Reihenfolge dann der Lebensdauer des Originals entspricht.
- **(b) Messfenster einfrieren:** der Beta erhält ein Opt-in `retainOnShutdown` (nur für den Messlauf), das den Purge **aus**setzt und den Store **danach** explizit räumt. **Nur** akzeptabel, wenn der Purge danach **garantiert** läuft (Cleanup-Pfad), sonst bliebe der Namespace liegen.

**Offline-Abnahme:**
1. Der Runner liest das persistierte Original **vor** dem Purge ⇒ `readPersistedOriginal` liefert **2026 B**, und der Envelope ist `kind === 'tool-result'`.
2. `comparison.roundTrip.status === 'identical'` **und** `persistedBytes === 2026` — bei einem erfolgreichen Restore.
3. **Negativ-Invariant:** `purgeSession` **muss** weiterhin die Session löschen. Ein Test, der das Ende der Session auslöst, stellt fest: Store enthält danach **kein** `kind=tool-result`-Envelope mehr.
4. Der bestehende Test `test/tk14-r40-minimax-live.test.mjs` **R40/18** (`:1165-1339`) bleibt grün und deckt zusätzlich den Roundtrip-Zustand ab.

---

### **Fix 3 (P0) — „Nicht gemessen" ≠ „Null" in beiden Richtungen**

**Problem:** Guard `null` (nicht gemessen) gegen OMP `0` (Host-Default) ⇒ alle 7 Requests `UNKNOWN` ⇒ beide Prüfungen rot (§3). Der Nutzer hat untersagt, ein fehlendes Provider-Feld als gemessene Null zu lesen.

**Ort:**
- `scripts/tk14-r40-guard-relay.mjs:570-576` (`_take`) — **korrekt, bleibt unverändert.**
- `scripts/tk14-r40-minimax-live.mjs:1372-1411` (`observeSessionUsage`) — **hier** die OMP-Seite unterscheidbar machen.
- `scripts/tk14-r40-minimax-live.mjs:1764-1790` (`classifyRequestUsage`) — der Vergleich.

**Minimaler Eingriff:** Auf der **OMP-Seite** den rohen Provider-Wert erhalten, **bevor** der Host normalisiert: `usage.cacheWrite` **0** darf nur dann als *gemessene* Null gelten, wenn der Provider das Feld **geliefert** hat. Da OMP den Wert normalisiert, ist das über das Host-Journal **nicht** rekonstruierbar — die Unterscheidung muss daher über ein **eigenes** Feld im Session-Journal oder über eine **zusätzliche** Guard-Messung erfolgen:
- **Variante A (empfohlen):** Der Guard meldet **zusätzlich**, ob das Provider-Feld **vorhanden** war (`cacheWritePresent: boolean`). Der Vergleich lautet dann: „Guard hat **nicht** gemessen **und** OMP meldet 0 ⇒ **beide unbestimmt** ⇒ *keine* Abweichung, aber die Kategorie gilt als **nicht vergleichbar** (nicht `COMPLETE`, sondern `PARTIAL`/`UNMEASURED`).
- **Variante B:** Die Kategorie `cacheWrite` wird als **optional** geführt: fehlt sie auf **beiden** Seiten ⇒ sie wird **aus** dem Vergleich **genommen** (mit benanntem Grund), statt eine Abweichung zu erzeugen.

**Verboten:** `null → 0` koerzieren, `0 → null` koerzieren, `cacheWrite` stillschweigend aus der Kategorienliste streichen **ohne** den Grund zu benennen.

**Offline-Abnahme:**
1. `classifyRequestUsage` mit `guard.cacheWrite = null` **und** `session.cacheWrite = 0` ⇒ **keine** `disagreements`-Meldung, aber die Kategorie ist als **nicht vergleichbar** markiert (nicht `agreed: true` bei gemessener Null).
2. `classifyRequestUsage` mit `guard.cacheWrite = null` **und** `session.cacheWrite = 5` ⇒ **weiterhin** eine Abweichung (ein *gemessener* Wert gegen *nicht gemessen* bleibt eine Abweichung).
3. `classifyRequestUsage` mit `guard.cacheWrite = 7` **und** `session.cacheWrite = 7` ⇒ `agreed: true`, Kategorie **gemessen**.
4. `classifyRequestUsage` mit `guard.cacheWrite = 0` **und** `session.cacheWrite = 0` ⇒ `agreed: true` (**gemessene** Null gegen **gemessene** Null — zulässig).
5. Die **negative** Richtung bleibt erhalten: `guard = 5`, `session = 0` ⇒ Abweichung (`5 vs 0`).
6. Der bestehende Test **R40/6** (`test/tk14-r40-minimax-live.test.mjs:812`, „ein **fehlender** Cache auf einer Seite ist eine Abweichung — kein stillschweigendes 0-gegen-0") wird **nicht** aufgeweicht; die neue Regel muss **additiv** sein und darf die Null-gegen-Null-Sichtbarkeit nicht verlieren.

---

### **Fix 4 (P1) — Kumulierte Zähler nicht doppelt zählen**

**Problem:** `sum()` über kumulative Pro-Request-Zähler erzeugt `assistantToolUseCount 8` (tatsächlich 4), `toolResultCount 8` (4), `restoreCalls 2` (1), `toolCallCountA 3` (2), `toolCallCountB 8` (4) — und damit **falsche Blockertexte** (§5.1).

**Ort:** `scripts/tk14-r40-minimax-live.mjs:1936-1949` (`measureArm`) — `sum('assistantToolUseCount')`, `sum('toolResultCount')`, `sum('restoreCalls')`, `sum('toolResultBytes')`, `sum('frameBytes')`, `sum('residualBytes')`, `sum('publishedBytes')`.

**Minimaler Eingriff:** Für **kumulative** Zähler ist der **letzte** Wert die Gesamtzahl, nicht die Summe: `assistantToolUseCount`, `toolResultCount`, `restoreCalls` ⇒ **letzter** Request-Wert (bzw. Maximum). **Ebenso** für `toolResultBytes` und `frameBytes`: diese sind kumulativ und dürfen **nicht** summiert werden.

**Offline-Abnahme:**
1. Fixture mit kumulativen Werten `[0, 1, 3, 4]` ⇒ `assistantToolUseCount === 4`, `toolResultCount === 4`, `restoreCalls === 1`.
2. Fixture Arm A `[0, 1, 2]` ⇒ `assistantToolUseCount === 2`.
3. **Die Pro-Request-Reihen bleibt unverändert erhalten** (`toolResultBytesByRequest`, `frameBytesByRequest`, …) — sie ist die eigentliche Beweislage.
4. Die bestehenden Tests **R40/1**–**R40/3** bleiben grün.

---

### **Fix 5 (P1) — Übertragene und publizierte Bytes trennen**

**Problem:** `frameBytes` (Summe der **Übertragungen** = 2202 = 3 × 734) wird an zwei Stellen als **ein** Frame behandelt: `reductionAttributableToFrame = originalBytes − frameBytesB` (⇒ −176) und `residualMatches` (⇒ `761 ≠ 0` ⇒ rot) (§4.3, §4.4). Zusätzlich: `restoreToolSchemaBytes: 464` widerspricht `totalBytes: 484` (§4.5).

**Ort:** `scripts/tk14-r40-minimax-live.mjs:3133-3148` (`byteAttribution`), `:1465-1472` (`payloadCandidate`).

**Minimaler Eingriff:**
- `reductionAttributableToFrame` auf den **publizierten** Frame beziehen (`comparison.publishedFrameBytes`, 734) ⇒ `2026 − 734 = 1292`, **beschriftet** als „gegen **eine** Veröffentlichung".
- `residualMatches` **entweder** auf dieselbe Bezugsgröße umstellen **oder** als „nicht prüfbar über kumulierte Zähler" markieren — **nicht** stillschweigend `false` lassen.
- `restoreToolSchemaBytes` aus `restoreToolSchemaDetail.totalBytes` **ableiten** (eine Quelle der Wahrheit).
- `payloadCandidate` (größtes Bash-Ergebnis) ⇒ das Ergebnis **des** Werkzeugaufrufs nehmen, der die Fixture gelesen hat (identifizierbar über die `tool_input`-Befehlszeile) — sonst „nicht messbar" statt „different_length".

**Offline-Abnahme:**
1. `reductionAttributableToFrame` für den Live-Datensatz = `2026 − 734 = 1292`, **nicht** −176.
2. `residualMatches` ist `true` oder `null` (nicht messbar) — **nie** `false` wegen unterschiedlicher Summationsbasis.
3. `restoreToolSchemaBytes === restoreToolSchemaDetail.totalBytes` (484) — **eine** Zahl.
4. `payloadComparison` in Arm B referenziert das Fixture-Ergebnis ⇒ `identical` (2026 B) oder `payload_plus_wall_time_notice`; **nicht** `different_length` wegen eines fremden Kommandos.
5. Der bestehende Test **R40/9** („trennt Rahmen, Gesamtergebnis und **Rest** — und behauptet keine Ersparnis") bleibt grün.

---

### Nicht in dieser Liste (bewusst)

| Kandidat | Warum **nicht** |
|---|---|
| B-Budget von 4 auf 5 erhöhen | Kaschiert die Ursache. Das Budget hat **korrekt** verhindert, dass ein Endlosschleifen-Modell unbegrenzt Geld verbrenkt. Der Fehler lag im Restore, nicht im Budget. |
| `cacheWrite` aus der Kategorienliste streichen | Die Prüfung existiert aus gutem Grund (R39). Sie darf **nicht** verschwinden, nur ihre Semantik wird ehrlich (§Fix 3). |
| Neue Release-Version / E3-Freigabe | Phase 1 ist Diagnose. Kein Release-Pin, keine Produktionsänderung. |
| `.runtime/r39/**`, `.runtime/r40/**` ändern | Verbrauchsmarker und Journale sind der Beweis; sie bleiben unverändert. |

---

## 8. Was der nächste Live-Lauf messen wird — und was nicht

**Nach Fix 1 + Fix 2** (und vor Fix 3):
- `restore-delivered-live` ⇒ **grün**, mit `roundTrip.status === 'identical'` und `persistedBytes === 2026`.
- `the-token-comparison-was-measured` ⇒ weiterhin **rot** oder `UNKNOWN` (Fix 3 fehlt) — **richtig so**: ohne Fix 3 wäre ein „grüner" Tokenvergleich eine Täuschung.

**Nach allen fünf Fixes** bleibt die **fachliche** Aussage weiterhin begrenzt: solange das Werkzeug-Schema-Differenz-Confound und der Aufrufzahl-Confound bestehen (Arm B trägt das Restore-Schema, das Modell ruft ein zusätzliches Werkzeug), ist `comparison.comparable` **weiterhin `false`** und `comparison.compression.causal` **weiterhin `false`**.

> **Richtig gemessen** wird der Restore-Roundtrip. **Nicht** gemessen wird eine kausale MCO-Tokenersparnis — die erfordert einen Lauf, in dem beide Arme **dieselbe** Werkzeugmenge und **dieselbe** Aufrufzahl haben. Das ist eine **Protokollfrage** (Arm B müsste das Restore-Werkzeug **ohne** Restore-Nutzung anbieten), **keine** Fehlerbehebung — und sie ist **außerhalb** des Auftrags.

---

## Anhang A — Belegverzeichnis

| Befund | Beleg |
|---|---|
| `BLOCKED` = 48 B | `packages/mco-adapter-omp/src/tk14-local-beta-entry.js:213` |
| Core-Verlusttexte 52/57 B | `packages/mco-core/src/core-e2e.js:23-33` |
| Restore liefert `restored.text ?? BLOCKED` | `packages/mco-adapter-omp/src/tk14-local-beta-entry.js:535-537` |
| Fünf `BLOCKED`-Zweige vor dem Core | ebd. `:517-519`, `:520-523`, `:524-526`, `:527-530`, `:544-546` |
| Referenz kommt **wortwörtlich** vom Modell | ebd. `:296-307` (`executeRestore`) |
| `parseOmpStoreRef` — nur 2 Formen | `packages/mco-adapter-omp/src/tk12-reference-adapter.js:226-248`, `REF_RE` `:68` |
| Präzedenz 6/6 Abweisungen (15.11.2026) | `docs/development/e3-live-ab-run.md:82-83`, `:633-634`; `tk12-reference-adapter.js:206-212` |
| Purge löscht vor der Messung | `packages/mco-adapter-omp/src/tk14-local-beta-entry.js:592` ↔ `scripts/tk14-r40-minimax-live.mjs:2255-2258` |
| Store hält das Original **vor** dem Purge | Offline-Reproduktion (§2.2) |
| Referenz-ID == `envelope.contentId` | Offline-Reproduktion (§2.1); `packages/mco-core/src/store/ref.js:78-86` |
| Guard: fehlendes Feld ⇒ `null` | `scripts/tk14-r40-guard-relay.mjs:570-576` |
| `sources.cacheWriteTokens: null` (alle 4 Requests) | `.runtime/r40/journals/…-arm-B-guard.jsonl` |
| OMP: `cacheWrite = … || 0` | `omp.exe`, Anthropic-kompatibler Pfad (§3.3) |
| `null` vs. `0` ⇒ Abweichung | `scripts/tk14-r40-minimax-live.mjs:1768-1770` |
| `residualBytes` nur für Frames | `scripts/tk14-r40-guard-relay.mjs:376-387` |
| `frameBytesOf` misst bis `]\n` | `scripts/tk14-r40-guard-relay.mjs:274-286` |
| `residualMatches`-Formel | `scripts/tk14-r40-minimax-live.mjs:3140-3142` |
| `reductionAttributableToFrame = original − frameBytes` | `scripts/tk14-r40-minimax-live.mjs:3145` |
| `sum()` über kumulative Zähler | `scripts/tk14-r40-minimax-live.mjs:1931-1943` |
| `publishedFrameBytes: 734` | `.runtime/r40/reports/…json` → `comparison.publishedFrameBytes` |
| Budget 3/4/7, Verweigerung vor dem Socket | `scripts/tk14-r40-minimax-live.mjs:329-336`; `scripts/tk14-r40-guard-relay.mjs:121`, `:940` |
| `payloadCandidate` = größtes Bash-Ergebnis | `scripts/tk14-r40-minimax-live.mjs:1465-1472` |
| `causal: false`, `comparable: false` | `.runtime/r40/reports/…json` → `comparison.compression`, `comparison.comparability` |
| Cache-Vergleich abgeschaltet | ebd. → `comparison.cacheComparison` (`providers.cacheRetention: none`) |
| Offline-Nachweis des Roundtrips | `test/tk14-r40-minimax-live.test.mjs:1165-1339` (R40/18) |

## Anhang B — Konsolenbefehle der Reproduktion

Alle offline, ohne Provider, ohne Netz. Die Wegwerfskripte wurden **nach** der Auswertung gelöscht; sie sind hier als Kommandogebilde dokumentiert.

```
# 1. Byte-Längen-Matrix (48 vs. 52 vs. 57)
node -e "for (const s of ['[mco-restore-error: unavailable or unauthorized]',
  '[mco-restore-error: original unavailable; reason=L1]',
  '[mco-restore-error: original unavailable; reason=unknown]'])
  console.log(Buffer.byteLength(s,'utf8'), s)"

# 2. Volle Beta-Kette mit Mock-Host (echte installLocalBeta)
#    -> publiziert 718-B-Frame, Restore 2026 B bei kanonischer Referenz,
#       48 B bei Referenz+'.' / ohne Präfix / fremder Session / ungültigem chunkId

# 3. Purge-Zeitpunkt
#    -> vor session_shutdown: 3 Dateien, darunter kind=tool-result sizeBytes=2026
#    -> nach  session_shutdown: Original weg, readPersistedOriginal() === null

# 4. Referenz-Toleranz-Matrix gegen parseOmpStoreRef

# 5. Byte-Rekonstruktion aus dem Guard-Journal
#    -> 734 + 48 + 217 + 231 = 1230
```

## Anhang C — Unverändertheitsnachweis

| Artefakt | Zustand |
|---|---|
| `.runtime/r40/reports/2026-11-22T13-25-32-893Z-27052-2053076c.json` | unverändert (14:26) |
| `.runtime/r40/journals/*` (3 Dateien) | unverändert |
| `.runtime/r40/live-runs/1cb7c72e….json` | unverändert — `{runId: "2026-11-22T13-25-32-893Z-27052-2053076c", implementationDigest: "4ae18ed333e3cb8afee2ca7d5fe664d0dff413edc264b998f29b6398bf9f109d"}` |
| `.runtime/r39/**` | unverändert |
| Produktivcode | unverändert — `git status --short` zeigt **nur** die vorbestehenden, nicht von dieser Diagnose stammenden Änderungen |
| `git HEAD` | `bc34758` (unverändert) |
| R40-v1 | **nicht** wiederholt; kein Provider-Request |
