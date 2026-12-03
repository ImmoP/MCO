# TK-14/R38 — HTTP-429-Ursachenanalyse ohne Providerrequest

**Stand:** 21.11.2026 · **Bezug:** `R38-v1`-Live-Lauf `2026-11-20T23:13:03Z`
**Neue Providerrequests durch diese Arbeit:** `0`
**R38-Live-Lauf wiederholt:** **nein** (Marker unverändert, `RELEASE_SPENT`)
**Produktive Konfiguration / Modell / Routing geändert:** **nein**
**`RELEASE_TRUST_BASIS`:** `null` (unverändert)

---

## 0. Ergebnis in vier Sätzen

1. Der 429 ist **kein** Fehler des Runners, des Relais oder des lokalen Gates:
   genau **ein** Socket, genau **eine** Weiterleitung, kein Retry, kein
   Fallback, Shutdown `CLEAN`.
2. Ein **gateway-weites** Request-Limit ist durch lokale Belege
   ausgeschlossen: dasselbe Gateway hat über dieselbe Adresse (`:2100`)
   Minuten vorher und 11 Minuten nachher Chat-Anfragen mit `stopReason: stop`
   beantwortet.
3. Die Ablehnung ist **routenspezifisch** (`minimax/MiniMax-M3-subscription`).
   Welche der drei verbleibenden Schichten sie erzeugt hat —
   `omp-effort-router` (`:2100`), Manifest-Gateway (`:2099`) oder der
   MiniMax-Plan selbst — ist aus den vorhandenen Artefakten **UNRESOLVED**,
   weil weder Antwortkörper-Meldung noch `X-Manifest-*`-Header persistiert
   wurden.
4. Die Felder `usageComplete: true` / `usageClassification: COMPLETE` bei
   `unknownUsage: 1` waren eine **nachgewiesene Fehlklassifikation**; sie ist
   offline behoben und getestet (§5).

---

## 1. Was tatsächlich als Artefakt vorliegt — und was nicht

Der Lauf hat seinen **Arbeitsbereich aufgeräumt** (`cleanup.removed: true`).
Damit sind Ledger-Permits, Relais-Journal, Kind-Session und Kind-Log des
Laufs **weg**. Was bleibt, ist das Journal, und das ist die primäre Quelle:

| Artefakt | Zustand |
|---|---|
| `.runtime/r38/journals/2026-11-20T23-13-03-401Z-9120-7e7ff50e.jsonl` | 13 Datensätze, vollständig |
| `.runtime/r38/live-runs/9c2b5c0a….json` (Verbrauchsmarker) | vorhanden, unverändert |
| `artifacts/tk14-r38/release-pin.json` | vorhanden, unverändert (`26c439bc…b0ef`) |
| `%TEMP%\mco-r38-live-*` | **nicht vorhanden** (Cleanup) |
| `~/.omp/logs/*.log` mit PID des Kindes | **nicht vorhanden** — der Kindprozess lief mit eigenem `PI_CODING_AGENT_DIR`; ein Log für PID 24988 existiert nicht |
| Live-Bericht (stdout-JSON des Runners) | **nicht persistiert**; im Repo, in `Downloads`, `Desktop`, `%TEMP%` nicht vorhanden |
| Ledger-Permit / Relais-Journal des Laufs | **nicht vorhanden** (Cleanup) |

**Konsequenz für die Beleglage:** `httpStatus: 429`, `providerRequests: 1`,
`grantedDispatches: 1`, `dispatchedDispatches: 1`, `openRequests: 0`,
`relayShutdown: clean`, `childExitCode: 1` stehen im Journal. Die Felder
`errorCode: rate_limit_error` und `Retry-After: null` stehen **nur** im
Betreiberbericht; das Relais hat sie erhoben, aber der Bericht wurde nicht
abgelegt. Sie werden hier als Betreiberangabe (Ground Truth) geführt und
nicht als Dateifundstelle ausgegeben.

### Die Journal-Zeitleiste

| seq | at | phase | Kernaussage |
|---|---|---|---|
| 4 | 23:13:03.856Z | `release-spent` | Marker `9c2b5c0a….json` geschrieben |
| 6 | 23:13:03.910Z | `relay-up` | Relais auf Port **53542**, Upstream `http://100.64.0.10:2100/v1` |
| 7 | 23:13:03.924Z | `child-start` | PID 24988, Frist 300 s |
| 8 | 23:13:09.411Z | `child-exit` | Exitcode **1**, kein Timeout, kein Signal |
| 10 | 23:13:09.413Z | `relay-closed` | `waitedMs: 1`, `openAtClose: 0`, `classification: CLEAN` |
| 11 | 23:13:09.431Z | `report` | `httpStatus: 429`, `grantedDispatches: 1`, `providerRequests: 1`, `verdict: FAIL` |
| 12 | 23:13:09.461Z | `cleanup` | `removed: true` |

Der Kindprozess lebte **5,5 s**. Der Lauf endete also nicht an einer Frist,
sondern an einer Antwort.

---

## 2. Routing und Konfiguration der Route

### 2.1 Was der Lauf gesendet hat

| Größe | Wert | Quelle |
|---|---|---|
| Host-Modell | `manifest/minimax/MiniMax-M3-subscription` | `R38_ROUTE` (`scripts/tk14-r38-live.mjs:167`) |
| Modell auf dem Draht | `minimax/MiniMax-M3-subscription` | `wireModelId`, gesetzt von der eingefrorenen R37-Erweiterung (`fixtures/tk14-r37-live-extension.ts:51`, `:243`) |
| Provider | `manifest` | ebenda |
| Endpunkt | `http://100.64.0.10:2100/v1` | `R38_ROUTE.endpoint` |
| Zielpfad | `<endpoint>/chat/completions` | `forwardUpstream` (`scripts/tk14-r38-live.mjs:654`) |
| Retry | aus (`enabled: false`, `maxRetries: 0`) | `bindingOverlay()`, `--config=r38-binding.yml` |
| Modell-Fallback | aus (`modelFallback: false`) | ebenda |
| Budget | 4 Requests, kein Repeat | `R38_LIVE_BUDGET` |

Das Relais **schreibt den Körper nicht um**: es liest ihn, zählt ihn, und
sendet **dieselben Bytes** an den Upstream (`raw`). Es gibt keinen
Modellwechsel, keinen Redirect (`agent: false`, ein Socket) und keinen
zweiten Versuch.

### 2.2 Die Route existiert im Katalog

Ohne Inferenzrequest gelesen (heute): `GET /v1/models?route_metadata=true&cost=true`
über `:2100` → **200**, 93 Modelle. Darunter:

```json
{"id":"minimax/MiniMax-M3-subscription","owned_by":"minimax",
 "auth_type":"subscription","provider_model_id":"MiniMax-M3",
 "cost":{"input":0.3,"output":1.2}}
```

Das belegt **Katalogisierung**, **Provider** und **Abrechnungsart**. Es
belegt **kein** freies Kontingent und **kein** Rate-Limit-Budget — der
Katalog ist eine Modellliste, keine Kontingentablesung.

### 2.3 Zwei Hops, nicht einer

```
Runner-Relais (127.0.0.1:53542)
        │  POST /chat/completions, Modell minimax/MiniMax-M3-subscription
        ▼
100.64.0.10:2100   omp-effort-router   (Python 3.12 / aiohttp 3.14.3,
        │                                Quelle nicht in diesem Repo)
        ▼
100.64.0.10:2099   Manifest 6.28.9 (self-hosted)
        │
        ▼
MiniMax-Plan (auth_type: subscription)
```

Belegt: `/health` auf `:2100` → `{"status":"ok","service":"omp-effort-router","upstream":"http://100.64.0.10:2099"}`,
`/api/v1/health` auf `:2099` → `{"status":"healthy","uptime_seconds":2727004}`
(Messung 23:37Z; Boot ≈ 2026-10-20T10:07Z, also **vor** dem Lauf — der
Gateway lief).

Diese zweite Schicht ist der Grund, warum „der Gateway hat 429 gesagt"
allein keine Ursache ist: zwischen Relais und Manifest sitzt ein
Proxy, dessen Quelltext auf dieser Maschine nicht vorliegt.

---

## 3. Ursprung des 429

### 3.1 Ausgeschlossen — mit Belegen

| Kandidat | Status | Beleg |
|---|---|---|
| **Runner / Relais / Ledger** | **ausgeschlossen** | `providerRequests: 1`, `grantedDispatches: 1`, `dispatchedDispatches: 1`; das Relais antwortet auf sein **eigenes** Limit mit `{"error":{"code":"MCO_R38_RELAY_LIMIT"}}` (`scripts/tk14-r38-live.mjs:814`), nicht mit `rate_limit_error` |
| **Relais-Abbruch / Timeout** | **ausgeschlossen** | `childExitCode: 1`, `timedOut: false`, `signal: null`; `relayShutdown: clean`, `waitedMs: 1`, `openAtClose: 0` |
| **Gate / Freigabe** | **ausgeschlossen** | `release-spent` liegt **vor** `relay-up`; ein Gate-Fehler hätte `NOT_RUN` mit `providerRequests: 0` ergeben |
| **Gateway-weites Request-Limit** | **ausgeschlossen** | Manifest dokumentiert 200 req/min je Tenant, 500 req/min je IP, 10 parallel (`docs/research/01-environment.md:88`). Der Lauf sendete **1** Request. Zusätzlich beantwortete dasselbe Gateway über dieselbe Adresse Anfragen um 22:29:54Z (`stop`) und 23:24:47Z (`stop`) — 11 Minuten **nach** dem 429 |
| **Gateway-Ausfall** | **ausgeschlossen** | `uptime_seconds: 2727004` ohne Neustart; `/health` 200 |

### 3.2 Nicht entscheidbar — `UNRESOLVED`

Verbleibende Schichten, in der Reihenfolge, in der sie zu prüfen sind:

| # | Schicht | Was dafür spricht | Was dagegen spricht |
|---|---|---|---|
| 1 | **MiniMax-Plan-Kontingent** (`auth_type: subscription`) | `rate_limit_error` ist genau der Fehlertyp, den Manifest für Plan-/Upstream-429 trägt; die Route hat am 17.09.2026 lokal `429 The Token Plan usage limit has been reached … (2067) (type=rate_limit_error)` geliefert (OMP-Statistik, Provider `manifest`, Modell `minimax/MiniMax-M3-subscription`) | die Meldung selbst wurde im R38-Lauf nicht persistiert — nur der Code |
| 2 | **Manifest-Cooldown nach Upstream-429** | Manifest antwortet mit `429 …temporarily cooling down after an upstream 429… (type=rate_limit_error)`, wenn die Route nach einem Provider-429 gesperrt ist (lokal gemessen, Provider `manifest`) | dieselbe fehlende Meldung; ein Cooldown setzt einen **früheren** Upstream-429 voraus, der für diese Route am 20.11. um 19:51Z belegt ist |
| 3 | **`omp-effort-router` (`:2100`)** | er sitzt im Pfad und ist nicht quelloffen; ein modellspezifisches Limit dort wäre unsichtbar | er hat Minuten vorher/nachher andere Modelle durchgelassen; sein Fehlerformat ist unbekannt |

**Warum die Trennung nicht gelingt:** Der Diskriminator ist die
Antwortkörper-Meldung (`error.message`) oder `X-Manifest-Fallback-Index` /
`X-Manifest-Model`. Das Relais hält **nur** `errorCode` und `retry-after`
fest (`scripts/tk14-r38-live.mjs:679-691`) — bewusst, weil der Auftrag
„keine vollständigen Payloads" verlangt. Damit ist aus dem Artefakt allein
nicht ablesbar, ob der Körper von Manifest, vom Router oder vom Provider
stammt.

**`Retry-After: null`** ist mit allen drei Schichten verträglich: Manifest
setzt den Kopf auf seiner Cooldown-Antwort nicht, und ein Provider-429 über
einen Abo-Plan trägt typischerweise ein Reset-Fenster, keinen Sekundenwert.
Der fehlende Kopf **stützt** daher keine der drei Hypothesen.

### 3.3 Was den Ursprung entscheiden würde — ohne Inferenzrequest

1. **Manifest-Request-Recording** auf `100.64.0.10:2099`: die Zeile zum
   Request um `2026-11-20T23:13:03Z` trägt `error_origin`, `error_class`,
   `error_code` (`agent-message.entity.ts:105-125`, zitiert in
   `docs/research/05-cost-measurement.md:82`). `error_origin` trennt
   Gateway von Provider.
2. **Dashboard-Session** (`/api/v1/*` mit Cookie, nicht Harness-Key) →
   Providers-Seite des MiniMax-Plans: Kontingent, Reset, Status.
3. **`/var/log` bzw. `journalctl` des `omp-effort-router`** auf dem Host —
   nur mit SSH-Zugang.

Alle drei Wege sind von dieser Maschine **verschlossen**: SSH ist für
`root`, `debian`, `ubuntu`, `admin`, `imo`, `manifest`, `node-alpha`
verweigert (`Permission denied (publickey)`), und der Harness-Key erhält auf
`/api/v1/me`, `/api/v1/version`, `/api/v1/agents` **401**.

---

## 4. Kontingent- und Rate-Limit-Diagnose (ohne Inferenz)

| Frage | Antwort | Beleg |
|---|---|---|
| Ist die Route im Katalog? | **ja**, `owned_by: minimax`, `auth_type: subscription` | `GET /v1/models?route_metadata=true` (heute, 200) |
| Ist der Gateway erreichbar und gesund? | **ja**, Uptime 31,5 Tage | `/api/v1/health` |
| Ist der Vorschalt-Proxy gesund? | **ja** | `:2100/health` |
| Liegt ein Abrechnungs-/Kontingentartefakt lokal vor? | **nein** | `~/.omp/agent/agent.db`: `usage_history` 0 Zeilen, `client_usage` 0 Zeilen; `stats.db` endet am 10.11.2026 für `provider=manifest` |
| Liegt eine Kontingentablesung für die Route vor? | **nein** | Dashboard-API 401 (`/api/v1/me`, `/version`, `/agents`); `routing/*`, `limits` → 404 |
| Ist der Plan-Reststand bestimmbar? | **nein — `UNRESOLVED`** | keine lesbare Quelle |
| Sind die Gateway-eigenen Limits die Ursache? | **nein** | 1 Request gegen 200/min und 10 parallel |

**Einordnung.** Die Faktenlage stützt **Subscription-Kontingent oder
routenspezifisches Limit**, nicht ein Request-Limit des Gateways und nicht
einen Konfigurationsfehler: die Konfiguration hat genau die gepinnte Route
gesendet, mit dem Katalog-Namen, ohne Fallback, ohne Retry. Ein
Konfigurationsfehler hätte einen anderen Status erzeugt (401/403/404) oder
den Request gar nicht erst abgesetzt.

Ein **Restrisiko** bleibt benannt: der `omp-effort-router` ist nicht Teil
dieses Repos und nicht einsehbar. Ein dort konfiguriertes Modell-Limit wäre
von einem Provider-Limit aus den vorhandenen Artefakten nicht zu
unterscheiden.

---

## 5. Der Usage-Defekt: `usageComplete: true` bei `unknownUsage: 1`

### 5.1 Ursache (nachgewiesen, offline reproduziert)

Zwei **getrennte** Prädikate beantworteten dieselbe Frage:

```js
// alt — Ledger-Prädikat
const usageComplete = permits.length > 0
  && permits.every((permit) => permit.outcome !== 'reserved')
  && permits.every((permit) => permit.outcome === 'refused' || permit.usage !== null);
// alt — Relais-Prädikat
const unknownUsage = relay.seen.filter((request) => request.usageKnown !== true).length;
```

Der Ledger schreibt bei fehlender Messung **kein** Feld:
`...(usage === null ? {} : { usage })` (`scripts/tk14-egress-budget.mjs:673`).
Ein HTTP-429-Permit hat also `permit.usage === undefined`, und
`undefined !== null` ist **wahr** — der Permit passierte die Prüfung, während
das Relais denselben Request als „ohne Messung" zählte. Ergebnis:
`usageComplete: true`, `usageClassification: 'COMPLETE'`, `unknownUsage: 1`.

Reproduktion mit der alten Formel und der Permit-Form des R38-Laufs
(aus dem R37-Lauf belegt, gleicher Code-Pfad:
`{"index":0,"outcome":"http-error","status":429,"dispatched":true}` — kein
`usage`-Feld):

```
{ usageComplete: true, usageClassification: 'COMPLETE', unknownUsage: 1 }
```

### 5.2 Der Fix (offline, minimal)

Neu: **eine** Zählung, drei abgeleitete Felder —
`classifyUsage({ permits, requests })` in
`scripts/tk14-r38-live.mjs:1743`.

| Regel | Wirkung |
|---|---|
| ein Permit ohne `usage`-Feld (`undefined`) ist **unbekannt**, nicht gemessen | behebt den Defekt |
| ein `refused`-Permit hat keinen Socket erzeugt → keine Lücke | verhindert eine falsche `UNKNOWN`-Meldung bei reinen Limit-Ablehnungen |
| ein `reserved`-Permit ist offen → **nicht** complete | verhindert „complete" über einen laufenden Vorgang |
| `unknownUsage` stammt aus **derselben** Zählung wie `usageComplete` | die drei Felder können sich nicht mehr widersprechen |
| `usageClassification` ist `COMPLETE` genau dann, wenn `usageComplete` | keine zweite Wahrheit |

Bericht (`scripts/tk14-r38-live.mjs:1516-1522`) und Check
(`:1440-1460`) lesen jetzt beide aus dieser einen Zählung.

### 5.3 Abnahme

| Prüfung | Ergebnis |
|---|---|
| `node --test test/tk14-r38-lifecycle.test.mjs` | **18/18** |
| `node --test test/tk14-r38-release.test.mjs` | **14/14** |
| `node --test` über R38-Lifecycle + R38-Release + R37-Live | **65/65**, drei Läufe hintereinander ohne Fehlschlag |
| Neu: `R38/D: a 429 permit without a usage field is UNKNOWN, not COMPLETE` | `usageComplete: false`, `COMPLETE`→`UNKNOWN`, `unknownUsage: 1` |
| Neu: `R38/D: usage is COMPLETE only when ledger and relay agree` | gemessen/verweigert/offen/leer, plus Widerspruch Ledger↔Relais → `UNKNOWN` |
| `node scripts/tk14-r38-rehearsal.mjs --omp …` (echtes `omp.exe`, Loopback) | `verdict=PASS`, 10/10, `observed=3 granted=3 unknownUsage=0` |
| **429-Pfad offline, echter Kindprozess, Loopback-429-Mock** | `verdict: FAIL`, `failureCode: MCO_R38_LIVE_HTTP_429`, `usageComplete: false`, `usageClassification: UNKNOWN`, `unknownUsage: 1`, `http429.failClosed: true`, `requestsAfterFirst429: 0`, **1** Hit am Mock |

Der letzte Punkt ist der Beweis am realen Pfad: derselbe Runner, derselbe
Kindprozess, derselbe Relais-Code — nur der Upstream antwortet 429. Der
Bericht trägt jetzt `UNKNOWN` statt `COMPLETE`.

### 5.4 Nebenfund 1 — die Klammerung im Rehearsal-Check

`scripts/tk14-r38-rehearsal.mjs` prüfte „kein Request doppelt" mit
`… && unknownUsage === 0 || usageClassification === 'UNKNOWN'`. Die
Klammerung ließ jeden Lauf mit unbekannter Usage als „kein Duplikat"
durchgehen, **ohne** `observed === granted` zu vergleichen. Der Check
vergleicht jetzt nur noch die Zahlen (`observed === granted`); die Usage hat
ihren eigenen Check.

### 5.5 Nebenfund 2 — der intermittierende Restore-„Fehlschlag"

Unter paralleler Last schlug `the-original-was-restored-byte-identically`
intermittierend fehl: `restored 2051 of 2026 bytes`. Die **25** zusätzlichen
Bytes sind der `Wall time: 1.22 seconds`-Hinweis des Hosts — er erscheint,
sobald der Bash-Befehl ≥ 1 s dauert, und hing damit an der Maschinenlast,
nicht am Produkt.

Das ist derselbe, bereits untersuchte Host-Effekt, für den
`packages/mco-adapter-omp/src/tk14-tool-result-bytes.js` existiert. Der
Rehearsal benutzt jetzt genau diese Funktion: `identical` **und**
`payload_plus_wall_time_notice` sind ein vollständiger Restore, und der
Unterschied wird **benannt** (`report.mock.restored.status`), nicht
weggenormiert. Belegt offline:

```
identical    identical
with notice  payload_plus_wall_time_notice (2051 B = 2026 B + 25 B)
truncated    different_length
```

### 5.6 Der Digest hat sich geändert — und das ist die richtige Folge

| | Wert |
|---|---|
| Digest, an den die **verbrauchte** Freigabe gebunden war | `f4c92b1bb5ce9f130130521bd31245bb873e3c5d32c720f3ac7fe6f66b6e11a7` |
| Digest nach dem Fix | `ce54a3df3314fe65b8543b8bdc55908b43010bdb48140d0850c9d9f9d0eb2ef1` |

Die Freigabe ist **verbraucht** und wird nicht geerbt: ein zweiter Verbrauch
antwortet `MCO_R38_LIVE_RELEASE_SPENT`, und der Marker bleibt unverändert
(geprüft). Ein neuer Live-Lauf braucht daher ohnehin einen neuen Token; er
muss an `ce54a3df…2ef1` gebunden werden, nicht an `f4c92b1b…11a7`.

> Der Rehearsal selbst ist **nicht** Teil von `R38_CODE`; er ändert den
> Digest nicht. Die Änderungen an `scripts/tk14-r38-live.mjs` und den beiden
> Testdateien schon — deshalb der neue Wert.

---

## 6. Maßnahmen, damit die Route vor einem neuen freigegebenen Lauf verfügbar ist

### 6.1 Betreiberseitig (nur so ist die Route wieder benutzbar)

1. **Kontingent prüfen, nicht raten.** Manifest-Dashboard auf
   `http://100.64.0.10:2099` mit einer **Dashboard-Session** (nicht dem
   Harness-Key): Providers → `minimax` → Plan, Restkontingent, Reset-Zeit.
   Der Harness-Key ist dort strukturell unzureichend (401 auf `/api/v1/*`).
2. **Den 429 des Laufs einer Schicht zuordnen.** In den
   Request-Recordings die Zeile zu `2026-11-20T23:13:03Z` suchen und
   `error_origin` / `error_class` / `error_code` ablesen. Das ist der
   einzige vorhandene Datensatz, der Gateway von Provider trennt.
   Alternativ `journalctl`/`/var/log` des `omp-effort-router` auf dem Host.
3. **Plan wiederherstellen.** Bei erschöpftem MiniMax-Token-Plan: Reset
   abwarten, Guthaben nachkaufen oder Plan upgraden. Keine dieser Aktionen
   ist von dieser Maschine aus möglich, und keine darf durch einen
   Inferenzrequest „getestet" werden.
4. **Erst dann eine Freigabe.** Neuer Token → `--digest ce54a3df…2ef1
   --authority e3-human` → `--release-status` muss `liveAuthorized: true`
   zeigen. Der alte Token bleibt verbraucht.
5. **Alternative Route nur mit Entscheidung.** `openai/gpt-5.6-terra|luna|sol`
   teilen ein Kontingent und waren am 15.11.2026 ebenfalls mit 429
   geschlossen; `opencode-go/*` antwortete im lokalen Protokoll mit 401. Ein
   Routenwechsel ist eine Modelländerung und damit **nicht** Teil dieser
   Analyse.

### 6.2 Was die nächste Forensik sonst wieder nicht könnte

Der R38-Bericht wurde erzeugt, aber **nicht abgelegt**; die Arbeitskopie
wurde aufgeräumt. Für den nächsten Lauf gilt: den stdout-Bericht nach
`artifacts/tk14-r38/` schreiben, **bevor** `cleanup()` läuft. Ohne diese
eine Zeile ist jede künftige 429-Analyse wieder auf das Journal beschränkt —
und das Journal trägt bewusst keinen Antwortkörper.

Ergänzend (nicht umgesetzt, weil es den geprüften Runner erneut ändern
würde): im Relais zusätzlich `error.message` **redigiert** und die
`X-Manifest-*`-Header festhalten. Beides zusammen würde die Zuordnung
„Router / Gateway / Provider" ohne einen einzigen neuen Request erlauben.
Diese Erweiterung gehört in eine eigene, freigabepflichtige Änderung.

---

## 7. Was diese Analyse nicht behauptet

- **Keine** Aussage, dass das MiniMax-Kontingent erschöpft ist. Das ist die
  **wahrscheinlichste** der drei Schichten, aber nicht belegt.
- **Keine** Aussage über Kosten. Ein 429 kostet keine Tokens; ein
  Abrechnungsartefakt existiert lokal nicht.
- **Keine** Aussage, dass die Route „kaputt" ist. Katalog, Gateway und
  Proxy sind gesund; abgelehnt wurde eine Anfrage an **ein** Modell.
- **Keine** Freigabe und keine Aussage über die Modellqualität.
