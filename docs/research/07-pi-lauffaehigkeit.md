# 07 — Pi-Lauffähigkeit / Messbarkeit (ohne Credentials, ohne Live-Gateway)

**Datum:** 2026-11-10 · **Host:** Windows 11 x64, Node v24.18.0
**Ticket:** wayfinder #6 (Pi lauffähig/messbar)
**Prototyp:** `C:/tmp/mco-proto/` (ausserhalb des Repos)

**Legende:** `[DOK]` = installierte Doku/Typen mit Pfad+Zeile · `[MESS]` = in diesem Durchlauf gemessen (Kommando + Ausgabe) · `[INFERENZ]` = Schlussfolgerung

**Einhaltung der Randbedingungen:** kein Provider-/Gateway-/Remote-Aufruf; keine echten Keys; `~/.omp/agent` und `~/.pi/agent` unverändert; keine Installationen; Prototypcode ausschliesslich unter `C:/tmp/mco-proto/`.

---

## 1. Kurzantwort

**„Pi lauffähig/messbar" ist OHNE Credentials und OHNE Live-Gateway bereits jetzt vollständig belegbar** — mit einer Ausnahme: Das **Verhalten gegenüber einem echten Provider** (Prompt-Cache, Token-Kosten, Modell-Qualität) ist naturgemäss offline nicht messbar.

Der Mock-Beweis liefert für Pi konkret:

- Der Agent startet, läuft eine vollständige Tool-Turn-Schleife gegen `127.0.0.1` und terminiert sauber (`exit=0`, Ausgabe `MCO-MOCK-DONE`). `[MESS]`
- Der `tool_result`-Hook ersetzt den Tool-Output auf dem Wire; `tool_call`-ID und Nachrichten-Paarung bleiben byte-identisch. `[MESS]`
- Der Bypass-Pfad (Hook ohne Rückgabe) erzeugt einen Request mit **identischem sha256** wie ein Lauf ganz ohne MCO-Extension. `[MESS]`
- Das mutierte Ergebnis landet in der Session-JSONL ⇒ MCO braucht einen eigenen Original-Store. `[MESS]`

⇒ **Ticket #6 ist offline erfüllbar.** Was fehlt, ist ausschliesslich die *provider-seitige* Messung.

---

## 2. Was Pi aktuell blockiert (Rest-Blocker, mit Belegen)

### 2.1 `localhost:2099` ist tot

```
$ curl -s -m 5 -o /dev/null -w "HTTP:%{http_code} time:%{time_total}s\n" http://127.0.0.1:2099/health
HTTP:000 time:2.035836s
CONNECTION FAILED
```
`[MESS]` (Loopback-only; kein Remote-Zugriff).

Pi ist in `~/.pi/agent/models.json` auf genau diese Adresse konfiguriert:
```json
"manifest": { "baseUrl": "http://localhost:2099/v1", "api": "openai-completions", ... }
```
`[DOK]` `C:/Users/researcher/.pi/agent/models.json` (Key maskiert: Länge 49, Ende `…SYN2`).

**Folge:** Jeder Pi-Lauf gegen das produktive Gateway scheitert bereits im Connect, noch bevor Auth oder Modell geprüft werden.

### 2.2 Auch `localhost:2100` (omp-effort-router) ist tot

```
$ curl -s -m 5 -o /dev/null -w "HTTP:%{http_code}\n" http://127.0.0.1:2100/health
HTTP:000
CONNECTION FAILED
```
`[MESS]`

### 2.3 Der gespeicherte Key wird vom Gateway abgelehnt (M005)

Früherer Befund (Live-Lauf gegen das Gateway): ein Harness-Key in korrekter `mnfst_`-Form, aber vom Gateway nicht erkannt ⇒ Fehler **M005 "Key not recognized"**. Der gespeicherte Key in `~/.pi/agent/models.json` ist genau in dieser Form. `[DOK]` Manifest-Doku `https://manifest.build/llm-gateway/docs/errors/M005.md` ("M005 is returned when no harness matches a correctly shaped mnfst_ key").

**Status heute:** nicht erneut live geprüft (harte Randbedingung: kein Gateway-Zugriff). Der Key ist unverändert und das Gateway ist von dieser Maschine aus nicht erreichbar ⇒ der Blocker besteht **formal** fort, ist aber derzeit **nicht re-verifizierbar**. `[INFERENZ]`

### 2.4 `pi auth check` ist ein Konfigurations-Check, kein Bereitschafts-Test (False Positive)

**Beweis:** `pi auth check --provider mcomock --json` meldet

```
{"status":"ready","provider":"mcomock","authType":"api_key"}
```

…obwohl der Provider **nicht erreichbar** ist. Gegenprobe mit laufendem Mock und Request-Zähler:

```
stdout: {"status":"ready","provider":"mcomock","authType":"api_key"}
requests BEFORE auth check: 0   AFTER: 0
=> auth check made 0 provider requests
```
`[MESS]` Kommando: Python-Harness, das den Mock startet, `pi auth check` ausführt und die Request-Datei zählt.

**Folge:** `pi auth check` ist **kein** Readiness-Nachweis. Ein "ready" bedeutet nur: "in der lokalen Konfiguration steht ein Key dieses Typs". Das ist die dokumentierte False-Positive-Quelle. Es beweist **nichts** über Erreichbarkeit, Gültigkeit oder Modellverfügbarkeit.

CLI-Signatur: `[DOK]` `pi auth --help` → `pi auth check [--provider <provider>] [--model <model>] [--json] [--credentials] [--no-refresh]`.

### 2.5 `~/.pi/agent/auth.json` ist leer

```
$ cat C:/Users/researcher/.pi/agent/auth.json
{}
```
`[MESS]` ⇒ Es gibt **keinen** OAuth-/`/login`-Credential im Keychain; der einzige Key ist der Literal in `models.json`. Ein Key-Rotationstest (`pi auth`) hat also aktuell keine Grundlage.

---

## 3. Was OHNE Credentials/Gateway bereits bewiesen ist (offline messbar)

### 3.1 Interface / Verdrahtung

| Aspekt | Befund | Beleg |
| - | - | - |
| Agent startet mit isoliertem Dir | `PI_CODING_AGENT_DIR=C:\tmp\mco-proto\pi-home` ⇒ keine Berührung von `~/.pi/agent` | `[MESS]` `out/pi-trace-*.jsonl`; Trace meldet `cwd: "C:\\tmp\\mco-proto"` |
| Provider-Config rein lokaler Mock | `baseUrl: http://127.0.0.1:<port>/v1`, `apiKey: "mco-mock-not-a-real-key"` | `[MESS]` `pi-home/models.json` |
| Modellauflösung | `pi --list-models` → `mcomock   mco-mock  131.1K  4.1K  no  no` | `[MESS]` |
| Extension-Discovery | `~/.pi/agent/extensions/*.ts` wird geladen (Hook-Trace vorhanden) | `[DOK]` `docs/extensions.md:115-120`; `[MESS]` Trace |
| Vollständige Tool-Schleife | Turn 1 → Tool-Call `bash` → Tool-Result → Turn 2 → `finish_reason: stop` | `[MESS]` Wire-Capture: 2 Requests, Rollen `[system,user]` → `[system,user,assistant,tool]` |
| Sauberer Exit | `exit=0`, stdout `MCO-MOCK-DONE` | `[MESS]` |

### 3.2 Persistenz

| Aspekt | Befund | Beleg |
| - | - | - |
| Mutiertes Ergebnis wird persistiert | Session-JSONL enthält `[mco-compressed]`, nicht das Original | `[MESS]` `pi-home/sessions/--C--tmp-mco-proto--/*.jsonl` |
| ⇒ Original nur extern wiederherstellbar | MCO muss eigenen Store führen | `[MESS]` siehe 06, §4.3 |
| `details` ist bei `bash` `null` | kein Secret-Leak-Pfad über `details` bei Pi | `[MESS]` `details type: NoneType` |

### 3.3 Unknown-Tool-Verhalten

| Aspekt | Befund | Beleg |
| - | - | - |
| Unbekannter Tool-Name | synthetisches `Tool mco_restore_original not found` als Tool-Result, `isError: true`, **kein** Abbruch | `[MESS]` Wire-Capture; `[DOK]` `dist/bundle/chunks/chunk-JVUZSMYM.js:815` |
| Duplicate-ID-Muster | Agent wiederholt den Call mit deduplizierter ID `_dup1`…`_dup950` | `[MESS]` `out/requests-unknowntool-pi-unknowntool-observe.jsonl` |
| ⇒ Restore-Werkzeug muss registriert sein | sonst droht Endlosschleife | `[INFERENZ]` |

### 3.4 Bypass-Identität (der stärkste Offline-Beleg)

```
FILE                                                          SHA256-20
  omp  mutate       939bdbd4a8a6f510be78   requests-mutate-omp-mutate-mutate.jsonl
  omp  passthrough  bdc2c5d46584011d9629   requests-passthrough-omp-passthrough-passthrough.jsonl
  omp  baseline     bdc2c5d46584011d9629   requests-mutate-omp-mutate-baseline.jsonl
  pi   mutate       b31ded7a0fdc9abf57e1   requests-mutate-pi-mutate-mutate.jsonl
  pi   passthrough  a691eb01da5d65f6160e   requests-passthrough-pi-passthrough-passthrough.jsonl
  pi   baseline     a691eb01da5d65f6160e   requests-mutate-pi-mutate-baseline.jsonl
```
`[MESS]` Kommando: siehe 06, §4.2.

⇒ **Passthrough == Baseline** bei beiden Agenten: der MCO-Adapter ist im Bypass-Modus **wire-identisch** zum Agenten ohne MCO.

### 3.5 Gemeinsame Contract-Suite

`36 passed, 0 failed` (C1–C9, beide Agenten). `[MESS]` `python C:/tmp/mco-proto/contract-tests.py`.

**Damit ist Pi „messbar" im Sinne von:** Interface ✓, Verdrahtung ✓, Persistenz ✓, Unknown-Tool-Verhalten ✓, Bypass-Byte-Identität ✓, Hook-Semantik ✓, Secret-Scrub auf dem Wire ✓.

---

## 4. Was einen Live-Lauf braucht (nicht ausgeführt)

Die folgenden Punkte sind **nur** mit einem erreichbaren Gateway und einem gültigen Harness-Key messbar. Sie sind **hier** nicht ausgeführt worden.

| # | Messziel | Warum offline unmöglich | Ergebnisformat |
| - | - | - | - |
| L1 | Prompt-Cache-Hit-Rate mit mutiertem vs. unmutiertem Tool-Output | Cache ist provider-seitig; lokal gibt es keinen KV-Cache | `usage.prompt_tokens_details.cached_tokens` bzw. `cache_read_input_tokens` je Request |
| L2 | Token-Ersparnis durch Kompression | Tokenisierung hängt vom Modell/Tokenizer ab | `usage.prompt_tokens` (Vorher/Nachher) |
| L3 | Verhalten des Manifest-Gateways bei Anthropic-Wire (`/v1/messages`) mit `cache_control` | Gateway-Translator | Response-Header + Body |
| L4 | Wechselwirkung mit Manifests `cache_control`-Auto-Injektion | Gateway-Interna (`applyAnthropicAutomaticCacheControl`) | Response-Body `usage` |
| L5 | Modell-Qualität nach Kompression | erfordert echtes Modell | qualitative Bewertung |
| L6 | Kosten-Effekt (Kosten pro Task) | Gateway-Preise + echte Requests | `usage.cost` / Request-Log |
| L7 | Latenz-Delta durch MCO-Hook | Provider-Latenz dominiert; lokal nur Mock-Latenz | Request-Zeiten |
| L8 | Verhalten bei echtem `x-session-key` / Sticky Routing | Manifest-Routing | `X-Manifest-Tier` / `X-Manifest-Model` Header |

**Was ein Live-Lauf NICHT braucht:** einen Produktiv-Zugriff auf `~/.omp/agent` / `~/.pi/agent`. Der Live-Lauf kann vollständig in einem isolierten Dir stattfinden (siehe Checkliste).

---

## 5. Checkliste für den späteren, ausdrücklich freigegebenen Live-Lauf

> **Dieser Abschnitt ist eine Anleitung, keine Ausführung.** Nichts hiervon wurde in diesem Durchlauf getan.

### 5.1 Vorbereitung (offline, ohne Netz)

- [ ] Modell wählen: **ein einziges, günstiges Modell** (Beispiel aus der lokal sichtbaren Manifest-Liste: `openai/gpt-5.4-mini-subscription` oder ein `ollama-cloud/*-subscription`-Modell). `[DOK]` Modell-IDs stammen aus der Gateway-`GET /v1/models`-Antwort; lokal verfügbar unter `~/.omp/agent/models.yml` und `~/.pi/agent/models.json`.
- [ ] Isoliertes Agent-Dir anlegen, z. B. `C:/tmp/mco-live/pi-home` und `C:/tmp/mco-live/omp-home` (**nicht** `~/.pi/agent`).
- [ ] Extension aus `C:/tmp/mco-proto/{pi,omp}-home/extensions/mco-probe.ts` in das isolierte Dir kopieren und **ohne** `MCO_ENABLED=0` laden.
- [ ] `models.json`/`models.yml` auf den Gateway-Endpunkt setzen, `apiKey` **ausschliesslich** per Environment-Variable (`$MANIFEST_API_KEY`), **nicht** literal in die Datei.
- [ ] Wire-Capture vorbereiten: der lokale Mock kann als *Log-Router* zwischen Agent und Gateway geschaltet werden (bindet `127.0.0.1`, forwardet **nur** zum ausdrücklich benannten Gateway, maskiert `Authorization`). **Ohne** diesen Schritt gibt es keine Wire-Evidenz.
- [ ] Kostenlimit setzen: `MCO_MAX_USD` im Adapter oder `--max-cost` beim Agenten.

### 5.2 Durchführung (benötigt Freigabe + erreichbares Gateway)

```
# 1. Erreichbarkeit + Key prüfen (erst hier, nicht vorher)
curl -s -o /dev/null -w "%{http_code}\n" \
     -H "Authorization: Bearer $MANIFEST_API_KEY" \
     http://<gateway-host>:2099/v1/models

# 2. Pi, isoliert
PI_CODING_AGENT_DIR='C:\tmp\mco-live\pi-home' \
MCO_TRACE='C:/tmp/mco-live/out/pi-trace.jsonl' \
MCO_ENABLED=1 MCO_MODE=mutate \
node <pi-cli> -p "<task mit mehreren Tool-Calls>" \
  --model <provider>/<günstiges-modell>

# 3. OMP, isoliert
PI_CODING_AGENT_DIR='C:\tmp\mco-live\omp-home' \
MCO_TRACE='C:/tmp/mco-live/out/omp-trace.jsonl' \
MCO_ENABLED=1 MCO_MODE=mutate \
<omp.exe> -p "<task mit mehreren Tool-Calls>" \
  --session-dir 'C:\tmp\mco-live\omp-sessions'
```

### 5.3 Was dabei auf dem Wire aufzuzeichnen ist

| # | Aufzeichnung | Zweck |
| - | - | - |
| W1 | vollständiger Request-Body, **pro Request** | L1, L2, L7 |
| W2 | `usage` pro Response (insb. `cached_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`) | L1, L4 |
| W3 | Response-Header `X-Manifest-Model`, `X-Manifest-Tier`, `X-Manifest-Provider`, `X-Manifest-Fallback-*` | L8, Routing |
| W4 | `tool_call`-ID + `tool_call_id` + Nachrichtenreihenfolge je Request | Contract C1/C2 unter realen Bedingungen |
| W5 | Extension-Trace (`tool_result`-Payloads, `originalBytes`) | Grössenvergleich echter Payloads |
| W6 | Session-JSONL des isolierten Dirs | Persistenzverhalten unter realer Last |
| W7 | **Session-Stored Store** von MCO (Originale) | Restore-Pfad |
| W8 | Latenz je Request (Client-seitig) | L7 |
| W9 | Kosten je Request aus dem Gateway-Request-Log | L6 |

### 5.4 Abbruch-Kriterien

- Jeder 401/402/403/429 ⇒ Abbruch, Key/Routing-Problem, nicht MCO.
- `usage.cost` überschreitet das gesetzte Limit ⇒ Abbruch.
- Der `tool_result`-Trace zeigt, dass `content` **nicht** ersetzt wurde ⇒ Adapter-Implementierungsfehler, Live-Lauf abbrechen und offline debuggen.

---

## 6. Zusammenfassung: Was ist jetzt beweisbar, was braucht einen Live-Lauf

| Behauptung | Status | Beleg |
| - | - | - |
| Pi startet und läuft eine komplette Tool-Schleife gegen einen lokalen Mock | **BEWIESEN** | `[MESS]` exit=0, Wire-Capture |
| `tool_result` ersetzt den Output; ID + Paarung bleiben byte-identisch | **BEWIESEN** | `[MESS]` C1–C3 |
| Bypass erzeugt byte-identische Requests | **BEWIESEN** | `[MESS]` C8 (sha256-Gleichheit) |
| Mutiertes Ergebnis wird persistiert ⇒ eigener Original-Store nötig | **BEWIESEN** | `[MESS]` Session-JSONL |
| Unbekanntes Tool ⇒ `Tool X not found`, kein Abbruch | **BEWIESEN** | `[MESS]` + `chunk-JVUZSMYM.js:815` |
| Secret erreicht den Wire nicht (bei Ersetzung) | **BEWIESEN** | `[MESS]` C6 |
| OMP-Session hält das Secret in `details.trace` | **BEWIESEN** | `[MESS]` 06 §4.3 |
| `pi auth check` beweist keine Erreichbarkeit | **BEWIESEN** | `[MESS]` 0 Provider-Requests |
| `localhost:2099` / `:2100` sind tot | **BEWIESEN** | `[MESS]` HTTP:000 |
| Prompt-Cache-Hit-Rate mit Mutation | **LIVE-RUN nötig** | L1 |
| Gateway-Verhalten Anthropic-Wire + `cache_control` | **LIVE-RUN nötig** | L3, L4 |
| Token-/Kostenersparnis | **LIVE-RUN nötig** | L2, L6 |
| Modell-Qualität nach Kompression | **LIVE-RUN nötig** | L5 |

---

## 7. Artefakte und Reproduktion

Prototyp (ausserhalb des Repos, bleibt dort):
```
C:/tmp/mco-proto/mock/server.mjs        # synthetischer SSE-Mock, 127.0.0.1, kein Upstream
C:/tmp/mco-proto/mock/run.mjs           # node.exe mit Windows-Pfad
C:/tmp/mco-proto/harness.py             # Runner je Agent/Szenario
C:/tmp/mco-proto/contract-tests.py      # gemeinsame Suite C1..C9
C:/tmp/mco-proto/run-all.py             # Matrix + Suite
C:/tmp/mco-proto/pi-home/               # isoliertes Pi-Agent-Dir
C:/tmp/mco-proto/omp-home/              # isoliertes OMP-Agent-Dir
```

```bash
python C:/tmp/mco-proto/run-all.py      # -> 36 passed, 0 failed
```

Captures: `C:/tmp/mco-proto/out/` (`requests-*.jsonl` mit maskierten Headern, `*-trace-*.jsonl`, `session-*/`).

**Kein Prototypartefakt wurde nach `C:/MCO` kopiert.** `C:/MCO/docs/research/` enthält ausschliesslich die beiden Ergebnis-Dokumente.
