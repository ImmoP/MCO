# TK-14/R38-v2 — HTTP-503-Ursachenanalyse ohne Providerrequest

**Stand:** 21.11.2026 · **Bezug:** `R38-v2`-Live-Lauf `2026-11-21T10-07-24-305Z`
**Neue Providerrequests durch diese Arbeit:** `0`
**R38-Live-Lauf wiederholt:** **nein** (Marker unverändert, `RELEASE_SPENT`)
**Produktive Konfiguration / Modell / Routing geändert:** **nein**
**`RELEASE_TRUST_BASIS`:** `null` (unverändert)

---

## 0. Ergebnis in vier Sätzen

1. Der 503 stammt **nicht** vom Runner, vom Relais, vom Ledger und **nicht**
   vom `omp-effort-router`: das Journalfeld `httpStatus` ist definitionsgemäß
   der **Upstream-Status** von `100.64.0.10:2100`, und der eigene 503-Pfad
   des Relais hinterlässt in diesem Feld eine `null`.
2. Der `omp-effort-router` (`:2100`) ist ein **transparenter `/v1/*`-Reverse-Proxy**
   auf Manifest (`:2099`): er reicht Status **und** Body **und**
   Manifest-Header byteweise durch (gemessen: identische `Etag`, identische
   CSP-Header, identische Body-Längen).
3. Damit verbleiben **zwei** Kandidaten: **Manifest** (`:2099`) oder der
   **MiniMax-Provider** dahinter. Die Trennung der beiden ist mit den
   vorhandenen Artefakten **nicht möglich** — die Antwortkörper-Meldung und
   die `X-Manifest-*`-Header wurden vom Relais **nicht persistiert**
   (derselbe Erfassungslücken-Defekt wie beim 429-Befund).
4. **Teilauflösung:** Router als Ursache ist **ausgeschlossen**, Gateway
   (`:2099`) als Ursache ist **ausgeschlossen** (Uptime ohne Neustart,
   `/api/v1/health` 200) — der verbleibende Kreis ist
   **{Manifest-Routing/Cooldown, MiniMax-Plan, MiniMax-Cluster}**.

---

## 1. Was als Artefakt vorliegt — und was nicht

| Artefakt | Zustand |
|---|---|
| `.runtime/r38/journals/2026-11-21T10-07-24-305Z-23760-8e71f154.jsonl` | 13 Datensätze, vollständig |
| `.runtime/r38/live-runs/e38e947c…9914.json` (Verbrauchsmarker) | vorhanden, unverändert |
| `artifacts/tk14-r38/release-pin.v2.json` | vorhanden, unverändert |
| **stdout-Bericht des Runners** (enthielt `attemptsDetail`, `error`, `status`) | **nicht persistiert** |
| **Relais-Journal / Ledger / Kind-Session / Kind-Log** des Laufs | **nicht vorhanden** (`cleanup.removed: true`) |
| `%TEMP%\mco-r38-live-*` des Laufs | **nicht vorhanden** (Cleanup) |

**Konsequenz:** Wie beim 429-Befund gilt: der Lauf hat seinen Arbeitsbereich
aufräumt, **bevor** der Bericht abgelegt wurde. Die Journal-Zeitleiste ist
die primäre Quelle; sie trägt bewusst **keinen** Antwortkörper.

### Die Journal-Zeitleiste (R38-v2)

| seq | at | phase | Kernaussage |
|---|---|---|---|
| 4 | 10:07:24.568Z | `release-spent` | Marker `e38e947c…9914.json` geschrieben |
| 6 | 10:07:24.587Z | `relay-up` | Relais auf Port **63421** |
| 7 | 10:07:24.592Z | `child-start` | PID 10008, Frist 300 s |
| 8 | 10:07:37.585Z | `child-exit` | Exitcode **1**, kein Timeout, kein Signal |
| 10 | 10:07:37.587Z | `relay-closed` | `waitedMs: 1`, `openAtClose: 0`, `pendingForward: 0`, `socketsDestroyed: 0`, `classification: CLEAN` |
| 11 | 10:07:37.597Z | `report` | `httpStatus: 503`, `grantedDispatches: 1`, `dispatchedDispatches: 1`, `providerRequests: 1`, `verdict: FAIL`, `failureCode: MCO_R38_LIVE_CHECKS_FAILED` |
| 12 | 10:07:37.621Z | `cleanup` | `removed: true` |

Kindprozess-Lebensdauer **12,993 s** (v1-429: **5,487 s**) — der Lauf endete
an einer **Antwort**, nicht an einer Frist (`forwardMs` = 120 s, unberührt).

---

## 2. Beweis: `httpStatus: 503` ist der Upstream-Status

Das Journal-Feld wird **ausschließlich** so gebildet
(`scripts/tk14-r38-live.mjs:1368-1375`):

```js
const upstreamStatuses = relay.seen.map((request) => request.upstreamStatus);
journal.update({ httpStatus: upstreamStatuses.find((s) => typeof s === 'number') ?? null });
```

`record.upstreamStatus` wird **nur** im Erfolgszweig der Weiterleitung
gesetzt (`:894-895`, innerhalb `forwardUpstream(...).then(...)`), also
**nur**, wenn der Upstream tatsächlich geantwortet hat.

Die eigenen Fehlerantworten des Relais erzeugen **keinen** `seen`-Eintrag:

| Relais-eigener Fehler | Code | Erzeugt `seen`-Record? | `httpStatus` |
|---|---|---|---|
| Relais geschlossen | `503 MCO_R38_RELAY_CLOSED` (`:813-817`) | **nein** — `return` **vor** `seen.push(record)` | `null` |
| Relais-Transportfehler | `502 {"error":"relay-failed"}` (`:910`) | ja, aber `upstreamAnswered: false`, `upstreamStatus: null` | `null` |
| Relais eigenes Limit | `429 MCO_R38_RELAY_LIMIT` (`:825-827`) | **nein** | `null` |

**Offline reproduziert** (Loopback-Mock, kein Providerrequest, kein Token):

```
CASE-A (Upstream antwortet 503):
  relay_client_status   = 503
  body                   = {"error":{"code":"upstream_503_marker", ...}}
  relay.seen[0].upstreamStatus = 503
  relay.seen[0].errorCode       = "upstream_503_marker"

CASE-B (Relais-eigener 503-Pfad):
  relay.seen.length = 0     -> upstreamStatuses = []  -> httpStatus = null
```

**Folgerung:** `httpStatus: 503` im R38-v2-Journal ist der Status, den
`100.64.0.10:2100` **geantwortet** hat. Der Router ist als Erzeuger
**ausgeschlossen**.

### Der Beleg im Code, der die beiden Fehlerpfade trennt

`scripts/tk14-r38-live.mjs:810-830` — die Reihenfolge ist entscheidend:

```js
request.on('end', () => {
  if (closed) { reply(503, …); return; }        // <- vor seen.push
  …
  const record = { … }; seen.push(record);        // <- ab hier ist der Upstream involved
```

---

## 3. Der `omp-effort-router` ist ein transparenter Proxy — gemessen

Passive GET-Probes, **keine Inferenz**, keine Tokens:

| Probe | `:2100` (Router) | `:2099` (Manifest) | Bewertung |
|---|---|---|---|
| `GET /health` | `200 {"status":"ok","service":"omp-effort-router","upstream":"http://100.64.0.10:2099"}` | — | Router lebt |
| `GET /api/v1/health` | 404 (Router) | `200 {"status":"healthy","uptime_seconds":2768621}` | Manifest lebt, **kein Neustart** (v1-Messung: 2727004 s) |
| `GET /v1/models` (ohne Key) | `401`, Body **Manifest `M001`**, len 274 | `401`, Body **identisch**, len 274 | Body kommt aus Manifest |
| `GET /v1/nonexistent` (mit Key) | `404`, `{"message":"Cannot GET /v1/…","statusCode":404}`, len 87 | `404`, **identisch**, len 87 | NestJS-Body = Manifest, nicht der Router |
| `GET /nope` | `404: Not Found` (Klartext, 14 B) | — | **Der eigene 404 des Routers** |

Header-Vergleich `GET /v1/nonexistent-model-xyz` (mit Key):

```
Router  :2100  -> ETag: W/"57-nyYsRKwf7WgMiV2dkmZusIGzf58"
                   CSP, COOP, CORP, X-Frame-Options, Vary: Origin, Accept-Encoding
Manifest :2099 -> ETag: W/"57-nyYsRKwf7WgMiV2dkmZusIGzf58"   (identisch)
                   CSP, COOP, CORP, X-Frame-Options, Vary: Origin, Accept-Encoding   (identisch)
Unterschied: nur Server (aiohttp), Connection/Keep-Alive, Content-Length vs. chunked
```

**Der Router reicht Manifests Antworten byteweise durch** — inklusive
`X-Manifest-*`-Headern, falls Manifest sie setzt. Er erzeugt eigene Fehler
nur **außerhalb** von `/v1/*` und nur als `404: Not Found` (Klartext).

**Folgerung:** Ein 503 auf `/v1/chat/completions` stammt entweder von
Manifest selbst oder von MiniMax dahinter — **nicht** vom Router, außer der
Router synthetisiert bei Upstream-Unerreichbarkeit selbst einen 5xx. Das
ist die einzige verbleibende Router-Hypothese und sie ist durch die
Uptime-Messung (§4) entkräftet.

---

## 4. Ausgeschlossene Ursachen

| Kandidat | Status | Beleg |
|---|---|---|
| **Runner / Relais / Ledger** | **ausgeschlossen** | `providerRequests: 1`, `grantedDispatches: 1`, `dispatchedDispatches: 1`; §2 beweist `httpStatus` = Upstream-Status |
| **Relais eigener 503-Pfad** | **ausgeschlossen** | erzeugt keinen `seen`-Record → `httpStatus` wäre `null`; offline reproduziert |
| **Relais-Abbruch / Timeout** | **ausgeschlossen** | `childExitCode: 1`, `timedOut: false`, `signal: null`; `relayShutdown: clean`, `waitedMs: 1`, `openAtClose: 0`, `pendingForward: 0`, `socketsDestroyed: 0` |
| **Gate / Freigabe** | **ausgeschlossen** | `release-spent` (seq 4) liegt **vor** `relay-up` (seq 6); ein Gate-Fehler hätte `NOT_RUN` mit `providerRequests: 0` ergeben |
| **`omp-effort-router` (`:2100`)** | **als Erzeuger ausgeschlossen** | transparenter Proxy (§3); Upstream war erreichbar und antwortete; `/health` 200 |
| **Manifest-Gateway-Ausfall (`:2099`)** | **ausgeschlossen** | `uptime_seconds: 2768621` ohne Neustart (v1: 2727004 — dieselbe Instanz); `/api/v1/health` 200 |
| **Gateway-weites Request-Limit** | **ausgeschlossen** | Manifest: 200 req/min je Tenant, 500 req/min je IP, 10 parallel (`docs/research/01-environment.md:88`); der Lauf sendete **1** Request |
| **Modellkonfiguration / Fallback** | **ausgeschlossen** | `wireModelId` = `minimax/MiniMax-M3-subscription`, `modelFallback: false`, `retry.enabled: false`, `maxRetries: 0`; die Route steht bis heute im Katalog (`owned_by: minimax`, `auth_type: subscription`, `cost.input 0.3 / output 1.2`) |

---

## 5. Nicht entscheidbar — `UNRESOLVED` (innerhalb Manifest ↔ MiniMax)

Es bleiben **drei** Erzeuger, alle *hinter* dem Router:

| # | Schicht | Was dafür spricht | Was dagegen spricht |
|---|---|---|---|
| 1 | **MiniMax-Plan-Kontingent** (`auth_type: subscription`) | dieselbe Route lieferte am 17.09.2026 lokal `429 The Token Plan usage limit has been reached … (2067) (type=rate_limit_error)` (OMP-Statistik, Provider `manifest`, Modell `minimax/MiniMax-M3-subscription`). MiniMax-Code **2067** = „usage limit reached and credit auto consumption is off", **2056** = „usage limit exceeded — warte auf das 5-Stunden-Fenster" | die Meldung wurde im R38-v2-Lauf nicht persistiert — nur der Status |
| 2 | **MiniMax-Cluster-Überlast** | MiniMax-Code **2064** = „The server cluster is currently under high load"; MiniMax dokumentiert, dass dynamische Limits auch *vor* Erreichen des Nutzungslimits greifen | dieselbe fehlende Meldung |
| 3 | **Manifest-Routing/Cooldown** | Manifest antwortete bereits mit `429 …temporarily cooling down after an upstream 429…` (lokal gemessen, Provider `manifest`); Manifest bildet Providerfehler auf eigene Gateway-Status ab | ein Cooldown setzt einen **früheren** Upstream-429 voraus; die Körper-Meldung fehlt |

**Warum die Trennung nicht gelingt:** Der Diskriminator ist die
Antwortkörper-Meldung (`error.message`) und/oder `X-Manifest-*`-Header
(`X-Manifest-Provider`, `X-Manifest-Model`, `X-Manifest-Fallback-Index`).
Der Relais hält **nur** `errorCode` und `retry-after` fest
(`scripts/tk14-r38-live.mjs:695-703`, `:898-901`) — bewusst, weil der Auftrag
„keine vollständigen Payloads" verlangt. Der 503 selbst war ein
`application/json`-Body; ob er `{"error":{"code":…}}` trug, ist **nicht**
persistiert worden.

**Bekannte MiniMax-Codes für diese Lage** (Herstellerdoku
`platform.minimax.io/docs/api-reference/errorcode`):

| Code | Bedeutung |
|---|---|
| 2067 | usage limit reached and credit auto consumption is off |
| 2056 | usage limit exceeded — Reset im nächsten 5-Stunden-Fenster |
| 2064 | server cluster currently under high load |
| 2062 | M Plan rate limit reached (bzw. keine aktive Subscription) |
| 1002 | rate limit |

### Der 503 trägt keine eigene Kennung im Journal

`classifyHttp429()` (`scripts/tk14-r38-live.mjs:1691-1704`) filtert
ausschließlich auf `upstreamStatus === 429`. Ein 503 fällt durch:
`http429.observed === false` → `failureCode` kommt aus `classifyFailure(...)`
→ `MCO_R38_LIVE_CHECKS_FAILED`. Das Journal trägt **keinen** 503-spezifischen
Code und **keinen** `errorCode`.

---

## 6. Was die Ursache entscheiden würde — ohne neuen Providerrequest

1. **Manifest-Request-Recording** auf `100.64.0.10:2099`: die Zeile zum
   Request um `2026-11-21T10:07:24Z` mit `error_origin`, `error_class`,
   `error_code` (`agent-message.entity.ts:105-125`, zitiert in
   `docs/research/05-cost-measurement.md:82`). `error_origin` trennt
   Gateway von Provider.
2. **Dashboard-Session** (`/api/v1/*` mit Cookie, nicht Harness-Key) →
   Providers-Seite des MiniMax-Plans: Kontingent, 5-Stunden-Fenster, Reset.
3. **MiniMax-Planverwaltung** (`platform.minimax.io/console/usage`) →
   Restkontingent der M Plan / Coding Plan.

**Alle drei Wege sind von dieser Maschine aus verschlossen** — verifiziert:

```
GET :2099/api/v1/me       -> 401     (Harness-Key unzureichend)
GET :2099/api/v1/agents   -> 401
GET :2099/api/v1/requests -> 404
GET :2099/api/v1/analytics/requests -> 404
GET :2099/api/v1/version  -> 401
```

SSH auf den Host ist für alle lokal bekannten Benutzer verweigert
(`Permission denied (publickey)`); ein Log des `omp-effort-router` ist damit
nicht erreichbar. Es wurde in dieser Analyse **kein** SSH-Versuch unternommen
und **kein** Dashboard-Login versucht.

---

## 7. Kleinste notwendige Maßnahme zur Wiederherstellung der Route

### 7.1 Der Zustand ist: **freigegeben verbraucht, Route nicht blockiert**

| Gegenstand | Zustand |
|---|---|
| Release-Token `e38e947c…9914` | **verbraucht** (`release-spent`, seq 4); ein zweiter Start endet mit `MCO_R38_LIVE_RELEASE_SPENT` |
| Katalog-Eintrag `minimax/MiniMax-M3-subscription` | **vorhanden** (heute geprüft) |
| Manifest `:2099` | **gesund**, `uptime_seconds: 2768621` |
| Router `:2100` | **gesund**, `/health` 200 |

Die Route ist **nicht** technisch defekt. Es fehlt eine **Freigabe**, kein
Fix.

### 7.2 Kleinste Maßnahme — drei Schritte, kein Inferenzrequest nötig

1. **Kontingent des MiniMax-Plans prüfen** (Dashboard-Session auf
   `http://100.64.0.10:2099` → Providers → `minimax` → Plan, **Restkontingent
   und Reset-Zeit**; alternativ `platform.minimax.io/console/usage`).
   *Dies ist der einzige Schritt, der die Route wieder benutzbar macht.*
   **Kein** Inferenzrequest zum „Testen" — der v1-429 hat das bereits
   gezeigt: die Antwort des Providers ist die Messung.
2. **Den 503 einer Schicht zuordnen**, sobald die Dashboard-Session
   existiert: Request-Recording zu `2026-11-21T10:07:24Z` →
   `error_origin` / `error_class` / `error_code`. Das ist der einzige
   vorhandene Datensatz, der Manifest von MiniMax trennt.
3. **Plan wiederherstellen** je nach Befund: 5-Stunden-Fenster abwarten
   (Code 2056), Guthaben/Kredit-Erschöpfung beheben (Code 2067), Plan
   upgraden (Code 2061/2068), Rate-Limit senken (Code 2062). Bei
   Cluster-Überlast (Code 2064) ist **kein** Planwechsel nötig — ein späterer
   Lauf genügt.

Erst **danach** eine neue Freigabe:

```bash
node scripts/tk14-r38-adopt-release.mjs \
  --digest <SHA256_DES_NEUEN_TOKENS> \
  --authority e3-human --pinned-by "<name>" --note "R38-v3"

node scripts/tk14-r38-live.mjs --release-status
# erwartet: "releaseId": "R38-v2", "liveAuthorized": true, "authority": "e3-human"
```

Der **alte** Token `e38e947c…9914` bleibt verbraucht und wird nicht geerbt.

### 7.3 Was **nicht** die kleinste Maßnahme ist

| Maßnahme | Warum nicht |
|---|---|
| Routing auf ein anderes Modell umstellen | Modelländerung, nicht Teil dieser Analyse; der Katalog zeigt die Route weiterhin als vorhanden |
| `retry`/`modelFallback` aktivieren | verletzt den Auftrag „ein Socket, ein Versuch"; erzeugt **neue** Providerrequests |
| Einen neuen Live-Lauf starten, um den 503 zu „testen" | erzeugt genau den Providerrequest, den diese Analyse ausschließt, und verbraucht eine weitere Freigabe |
| Den Runner umbauen | die Ursache liegt nicht im Runner (§2, §4) |

### 7.4 Empfohlene Nebenmaßnahme (freigabepflichtig, eigene Änderung)

Aus dem 429-Befund, ungelöst: der Relais hält **weder** `error.message`
**noch** `X-Manifest-*`-Header fest. Beides **redigiert** festzuhalten würde
jede künftige Zuordnung „Router / Gateway / Provider" **ohne einen einzigen
zusätzlichen Request** erlauben. Zusätzlich muss der stdout-Bericht **vor**
`cleanup()` abgelegt werden (dieser Lauf: nicht abgelegt; Relais-Journal,
Ledger, Kind-Log und `attemptsDetail` mit `status`/`error` sind dadurch
verloren). Beide Punkte sind **eigene, freigabepflichtige Änderungen** und
wurden hier **nicht** vorgenommen.

---

## 8. Was diese Analyse nicht behauptet

- **Keine** Aussage, dass das MiniMax-Kontingent erschöpft ist. Das ist die
  **wahrscheinlichste** der drei verbleibenden Schichten, aber **nicht belegt**.
- **Keine** Aussage, dass der `omp-effort-router` defekt ist. Er ist als
  Erzeuger ausgeschlossen (§2, §3).
- **Keine** Aussage über Kosten. Der 503 trug keine Usage-Messung
  (`usageKnown` bleibt false); ein 503 kostet keine Tokens.
- **Keine** Aussage, dass die Route „kaputt" ist. Katalog, Gateway und Proxy
  sind gesund; abgelehnt wurde **eine** Anfrage an **ein** Modell.
- **Keine** Freigabe und keine Aussage über die Modellqualität.
- **Keine** Änderung am Produktionssystem, keine neuen Providerrequests,
  keine neuen Tokens.

---

## 9. Belegverzeichnis

| Beleg | Ort |
|---|---|
| Journal R38-v2 (13 Datensätze) | `.runtime/r38/journals/2026-11-21T10-07-24-305Z-23760-8e71f154.jsonl` |
| Verbrauchsmarker R38-v2 | `.runtime/r38/live-runs/e38e947c934bfaacfb339fdd09f90aa05de564b6bef8c6ddb91001cd06019914.json` |
| Freigabepin R38-v2 | `artifacts/tk14-r38/release-pin.v2.json` |
| `httpStatus`-Herkunft | `scripts/tk14-r38-live.mjs:1368-1375` |
| `upstreamStatus`-Setzung | `scripts/tk14-r38-live.mjs:894-895` |
| Relais-eigener 503 (kein `seen`-Record) | `scripts/tk14-r38-live.mjs:813-817` |
| Relais-eigener 502 / 429 | `scripts/tk14-r38-live.mjs:910`, `:825-827` |
| Erfassungslücke `errorCode`/`retry-after` | `scripts/tk14-r38-live.mjs:695-703`, `:898-901` |
| 429-Klassifikation (filtert nur auf 429) | `scripts/tk14-r38-live.mjs:1691-1704` |
| `failureCode` für Nicht-429 | `scripts/tk14-r38-live.mjs:1604-1606`, `:1663-1683` |
| Cleanup räumt den Arbeitsbereich ab | `scripts/tk14-r38-live.mjs:1174-1181`, `:1621-1624` |
| Route (unverändert) | `scripts/tk14-r38-live.mjs:179-187` |
| Timing (forwardMs 120 s, childMs 300 s) | `scripts/tk14-r38-live.mjs:207-217` |
| Retry/Fallback aus | `scripts/tk14-r36-model-identity.mjs:152-162` |
| Gateway-Limits | `docs/research/01-environment.md:88` |
| Manifest-Aufzeichnung (`error_origin`) | `docs/research/05-cost-measurement.md:82` |
| Manifest-Oberfläche (401/404 gemessen) | `docs/research/01-environment.md:104`, `:526` |
| Vorlauf 429-Analyse | `docs/development/tk14-r38-http429-analysis.md` |
| MiniMax-Fehlercodes | `platform.minimax.io/docs/api-reference/errorcode` |
| MiniMax-Nutzungsfenster (5 h / 7 d) | `platform.minimax.io/docs/m-plan/usage-rules` |
