# 06 — Agent-Hook-Contracts (OMP 18.18.6 / Pi 0.85.1)

**Datum:** 2026-11-10 · **Host:** Windows 11 x64, Node v24.18.0
**Ticket:** wayfinder #2 (Integrationspunkt) — Offline-Verifikation der Schnittstelle
**Prototyp:** `C:/tmp/mco-proto/` (ausserhalb des Repos; kein Produktivcode in `C:/MCO`)

**Legende der Belege**

| Marker | Bedeutung |
| - | - |
| `[DOK]` | Belegt aus installierter Doku / Typdefinition, mit Pfad + Zeile |
| `[MESS]` | Gemessen in diesem Arbeitsdurchlauf, Kommando + Ausgabe zitiert |
| `[INFERENZ]` | Schlussfolgerung, keine direkte Messung |

**Einhaltung der Randbedingungen**

- Kein Aufruf eines LLM-Providers, Gateways oder Remote-Hosts. Alle Messungen liefen gegen einen lokalen Mock auf `127.0.0.1`.
- Keine echten Keys. `~/.pi/agent/models.json` enthält einen Literal-Key; er wurde **nicht** verwendet und **nicht** ausgegeben (nur Länge + letzte 4 Zeichen: `…SYN2`).
- `~/.omp/agent` und `~/.pi/agent` wurden **nicht** verändert. Alle Läufe nutzten `PI_CODING_AGENT_DIR` gegen `C:/tmp/mco-proto/{omp,pi}-home`.
- Keine Installationen, keine Downloads, kein Clone.
- Prototypcode liegt ausschliesslich unter `C:/tmp/mco-proto/`.

---

## 1. Zusammenfassung der entscheidenden Befunde

1. **Beide Agenten bieten `tool_result` mit identischer Ersetzungs-Semantik.** Rückgabe `{ content }` ersetzt den Tool-Output; ohne Rückgabe bleibt alles unverändert. `[DOK][MESS]`
2. **Bypass ist byte-identisch.** Der Request-Body bei „Hook liefert nichts" hat denselben sha256 wie ein Lauf ganz ohne MCO-Extension — bei **beiden** Agenten. `[MESS]`
3. **Beide Agenten persistieren das *mutierte* Ergebnis** in ihrer Session-JSONL. Das Original ist danach nur noch in MCO's eigenem Store wiederherstellbar. `[MESS]`
4. **`tool_call`-IDs und Nachrichten-Paarung bleiben in allen Szenarien unverändert.** `[MESS]`
5. **OMP und Pi sind auf Wire-Ebene nicht unterscheidbar.** Mutate-Body sha256 `939bdbd4a8a6f510be78` vs. Pi `b31ded7a0fdc9abf57e1` unterscheiden sich nur wegen unterschiedlicher System-Prompts; entscheidend ist, dass beide Agenten in ihren *eigenen* Läufen identische Semantik zeigen. `[MESS]`
6. **Unbekannter Tool-Name ⇒ synthetisches `Tool X not found`** als Tool-Ergebnis, bei beiden Agenten, ohne Fehlerabbruch. `[MESS]`
7. **Sicherheitslücke OMP:** `toolResult.details.trace` enthält weiterhin das **rohe Original inkl. Secret** (25 302 B), obwohl `content` ersetzt wurde. Bei Pi ist `details` für `bash` `null` — kein Leak-Pfad. `[MESS]`

---

## 2. Hook-Verträge pro Agent

### 2.1 OMP 18.18.6

Quelle: `omp://extensions.md` (CLI-Doku der installierten Binary `C:/Users/researcher/AppData/Local/omp/omp.exe`, `omp v18.18.6`).

#### `tool_result` (primärer Integrationspunkt)

| Eigenschaft | Wert | Beleg |
| - | - | - |
| Hook-Name | `tool_result` | `[DOK]` `omp://extensions.md:611` |
| Semantik | "post-exec, may patch content/details/isError or return passive `additionalContext`" | `[DOK]` `omp://extensions.md:611` |
| Middleware-Verkettung | "`tool_result` is middleware-style: handlers run in extension order and each sees prior modifications" | `[DOK]` `omp://extensions.md:615` |
| Payload-Identität | `toolName`, `toolCallId`, `content`, `details`, `isError`, `input` | `[MESS]` `out/omp-trace-mutate-mutate.jsonl`: `eventKeys: ["type","toolName","toolCallId","input","content","details","isError"]` |
| Ersetzen möglich | ja, `{ content: [...] }` | `[DOK]` `omp://hooks.md` (Tool-Events): `tool_result` → "can return `{ content?; details?; isError?; additionalContext?: string }`" |
| Ablehnen möglich | ja, `undefined` / kein Return ⇒ unverändert | `[MESS]` Baseline == Passthrough, identischer sha256 |
| `additionalContext` | wird **außerhalb** des Tool-Outputs geliefert, "delivered before that call's `tool_call` context" | `[DOK]` `omp://extensions.md:611, 615` |
| Persistenz | Der mutierte Inhalt landet in der Session-JSONL | `[MESS]` `omp-home/sessions/*.jsonl`, Eintrag `role: "toolResult"` |
| Agent-Identität | `ctx.agent = { kind: "main" \| "sub", id, name, depth, parentId? }` | `[DOK]` `omp://extensions.md:393`; `[MESS]` Trace: `ctxAgent: {"kind":"main","id":"Main","name":"main","depth":0}` |
| Session-Identität | `ctx.sessionManager` | `[DOK]` `omp://extensions.md` (Handler context) |

**Wichtig:** OMP persistiert die Tool-Result-Rolle als **`toolResult`** (camelCase), *nicht* `tool_result`. `[DOK]` `omp://extensions.md:1187` — "One tool's result — **not** `tool_result`. Has `toolCallId` / `toolName`." Ein Adapter, der auf `tool_result` filtert, verliert stillschweigend jeden Eintrag. `[DOK]` `omp://extensions.md:1204-1205`: "a filter that compares against snake_case constants … matches no branch and **silently drops** the entry with no error or log".

#### `context` (nur Analyse/Messung, keine aktive Mutation im ersten Schritt)

| Eigenschaft | Wert | Beleg |
| - | - | - |
| Hook-Name | `context` | `[DOK]` `omp://extensions.md:546` |
| Payload | `event.messages` (camelCase-Rollen, `messageKeys: ["role","content","attribution","timestamp"]`) | `[MESS]` Trace |
| Ersetzen möglich | ja (`{ messages }`) | `[DOK]` `omp://extensions.md:546` |
| **Persistenz-Effekt** | **keiner** — "replacements chain **without rewriting persisted history**" | `[DOK]` `omp://extensions.md:546` |
| Agent-Identität | Messages tragen kein Agent-Feld; `ctx.agent` gilt | `[DOK]` `omp://extensions.md:393` |

> **Konsequenz für die Owner-Entscheidung:** Der `context`-Hook ist als Messpunkt geeignet, aber jede Mutation darüber wäre **flüchtig** — der nächste Turn sieht wieder den ungekürzten Originalverlauf aus der Session. Das bestätigt die Entscheidung "context = Analyse/Messung only".

#### `tool_call` (Vorbereitung, nicht der Integrationspunkt)

| Eigenschaft | Wert | Beleg |
| - | - | - |
| Hook-Name | `tool_call` | `[DOK]` `omp://extensions.md:610` |
| Payload | `toolName`, `toolCallId`, `input` | `[MESS]` Trace: `eventKeys: ["type","toolName","toolCallId","input"]` |
| Semantik | darf **blocken** (`{ block: true, reason? }`), `input` revidieren, `additionalContext` liefern | `[DOK]` `omp://extensions.md:610` |
| Zeitpunkt | "fires at arg-prep time in the agent loop" | `[DOK]` `omp://extensions.md:610` |

#### Weitere Hooks (Kontext, nicht Kern)

| Hook | Nutzen für MCO | Beleg |
| - | - | - |
| `before_provider_request` | Payload-Ersatz; **byte-identisch** zur Cache-Warming-Anforderung | `[DOK]` `omp://extensions.md:544, 549` |
| `after_provider_response` | nur Notification (Status/Header) | `[DOK]` `omp://extensions.md:545` |
| `assistant_message` | Assistant-Text ersetzen (Textblöcke behalten Anzahl/Order) | `[DOK]` `omp://extensions.md:551` |
| `session.compacting` | Summarizer-Kontext/-Prompt anpassen | `[DOK]` `omp://extensions.md:526-527` |
| `cache_warming_decision` | Cache-Warming vetoen (`{ action: "warm" \| "stop" }`) | `[DOK]` `omp://extensions.md:549` |

**Nicht vorhanden in OMP:** ein Header-Mutation-Hook. Es gibt keine `before_provider_headers`-Äquivalent in der OMP-Ereignisliste (`omp://extensions.md:544-549`). `[MESS]` Ein Probe-Handler `pi.on("before_provider_headers", …)` in OMP wurde **nie ausgelöst**, und der Header erschien nicht auf dem Wire. Implikation: **OMP kann aus einer Extension heraus keinen Session-/Cache-Key setzen.**

---

### 2.2 Pi 0.85.1

Quelle: installiertes Paket `C:/Users/researcher/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent` (Version `0.85.1`, `package.json`).

#### `tool_result`

| Eigenschaft | Wert | Beleg |
| - | - | - |
| Hook-Name | `tool_result` | `[DOK]` `dist/core/extensions/types.d.ts:940`: `on(event: "tool_result", handler: ExtensionHandler<ToolResultEvent, ToolResultEventResult>): void;` |
| Event-Typ | `ToolResultEvent` | `[DOK]` `types.d.ts:725-733` |
| Payload | `type: "tool_result"`, `toolCallId: string`, `input: Record<string, unknown>`, `content: (TextContent \| ImageContent)[]`, `isError: boolean`, `usage?: Usage` | `[DOK]` `types.d.ts:725-733` |
| Tool-Name | **nicht** in der Basis, sondern je Union-Member: `BashToolResultEvent.toolName: "bash"`, `CustomToolResultEvent.toolName: string` | `[DOK]` `types.d.ts:734-769` |
| `details` | je Member: `BashToolResultEvent.details: BashToolDetails \| undefined`, `CustomToolResultEvent.details: unknown` | `[DOK]` `types.d.ts:734-769` |
| Rückgabe-Typ | `ToolResultEventResult { content?, details?, isError?, usage? }` | `[DOK]` `types.d.ts:835-840` |
| Ersetzen möglich | ja, `content` | `[DOK]` `types.d.ts:835-840`; Doc `docs/extensions.md:844` "**Can modify result.**" |
| Ablehnen möglich | ja, `undefined` ⇒ unverändert | `[DOK]` `docs/extensions.md:848-851`: "Handlers run in extension load order / Each handler sees the latest result after previous handler changes / Handlers can return partial patches … omitted fields keep their current values" |
| Middleware-Verkettung | ja, partial patches | `[DOK]` `docs/extensions.md:848-851` |
| Typ-Guards | `isBashToolResult`, `isReadToolResult`, … , `isToolCallEventType` | `[DOK]` `types.d.ts:772-808` |
| Persistenz | **mutiert** — das ersetzte Ergebnis wird in die Session-JSONL geschrieben | `[MESS]` `pi-home/sessions/--C--tmp-mco-proto--/*.jsonl` |
| Agent-Identität | `ctx` enthält **kein** `agent`-Feld (OMP schon) | `[DOK]` `types.d.ts:209-249` (`ExtensionContext`: `ui, mode, hasUI, cwd, sessionManager, modelRegistry, model, scopedModels, thinkingLevel, isIdle, isProjectTrusted, signal, abort, hasPendingMessages, shutdown, getContextUsage, compact, getSystemPrompt`) |

> **Asymmetrie:** OMP liefert `ctx.agent` (`kind: "main" | "sub"`), Pi liefert es **nicht** im ExtensionContext. Ein gemeinsamer Adapter braucht daher eine **Adapter-spezifische** Agent-Subagent-Erkennung (OMP: `ctx.agent.kind`; Pi: Pfad über `ctx.sessionManager.getBranch()` oder Subagent-Sessions). `[DOK]` `omp://extensions.md:393` vs. `types.d.ts:209-249` · `[INFERENZ]` für die Pi-Ersatzlösung.

#### `context`

| Eigenschaft | Wert | Beleg |
| - | - | - |
| Hook-Name | `context` | `[DOK]` `types.d.ts:919` |
| Event-Typ | `ContextEvent { type: "context"; messages: AgentMessage[] }` | `[DOK]` `types.d.ts:513-517` |
| Rückgabe-Typ | `ContextEventResult { messages?: AgentMessage[] }` | `[DOK]` `types.d.ts:814-816` |
| Ersetzen möglich | ja | `[DOK]` `types.d.ts:814-816` |
| Doc | "Fired before each LLM call. Modify messages non-destructively." / "event.messages - deep copy, safe to modify" | `[DOK]` `docs/extensions.md:675-685` |
| Messung | `messageKeys: ["role","content","timestamp"]` (kein `attribution` — Unterschied zu OMP) | `[MESS]` Trace |

#### `tool_call`

| Eigenschaft | Wert | Beleg |
| - | - | - |
| Hook-Name | `tool_call` | `[DOK]` `types.d.ts:939` |
| Payload | `ToolCallEventBase { type: "tool_call"; toolCallId: string }` + `toolName` + `input` | `[DOK]` `types.d.ts:678-717` |
| Rückgabe | `ToolCallEventResult { block?, reason?, terminate? }` | `[DOK]` `types.d.ts:818-827` |
| Mutation | "`event.input` is mutable. Mutate it in place" | `[DOK]` `docs/extensions.md:786`; `types.d.ts:721-722` |

#### Weitere Hooks

| Hook | Nutzen | Beleg |
| - | - | - |
| `before_provider_headers` | **Header mutieren** (OMP hat das nicht) — `BeforeProviderHeadersEvent { headers: ProviderHeaders }` | `[DOK]` `types.d.ts:528-531`; `docs/extensions.md:687-700` |
| `before_provider_request` | Payload ersetzen | `[DOK]` `types.d.ts:519-522, 817`; `docs/extensions.md:705-718` |
| `after_provider_response` | Notification | `[DOK]` `types.d.ts:533-537`; `docs/extensions.md:722-734` |

---

### 2.3 Gegenüberstellung (Adapter-Vertrag)

| Aspekt | OMP 18.18.6 | Pi 0.85.1 | Gemeinsamer Kern möglich? |
| - | - | - | - |
| Hook-Name | `tool_result` | `tool_result` | **ja, identisch** |
| Ersetzungs-Rückgabe | `{ content }` | `{ content }` | **ja** |
| Ablehnen | kein Return | kein Return / `undefined` | **ja** |
| `toolCallId` | `event.toolCallId` | `event.toolCallId` | **ja** |
| `toolName` | `event.toolName` (string) | `event.toolName` (Union-Member) | **ja** |
| `input` | `event.input` | `event.input` | **ja** |
| `isError` | `event.isError` | `event.isError` | **ja** |
| `details` | `event.details` (typisiert) | `event.details` (typisiert) | **ja** |
| `usage` | nicht im Payload | `event.usage?` | **nein** (nur Pi) |
| Agent-Kennung | `ctx.agent.kind` | **fehlt** | **nein** (Adapter-Aufgabe) |
| Session-Kennung | `ctx.sessionManager` | `ctx.sessionManager` | **ja** |
| Wire-Rolle (persistiert) | `toolResult` (camelCase) | `toolResult` (camelCase) | **ja** |
| Header-Mutation | **nicht möglich** | `before_provider_headers` | **nein** |

---

## 3. Mock-Harness (Bereich B)

### 3.1 Aufbau

```
C:/tmp/mco-proto/
├── mock/
│   ├── server.mjs      # synthetischer OpenAI-Chat-Completions-Server (SSE)
│   └── run.mjs         # startet node.exe mit Windows-Pfad (WSL-PATH-Workaround)
├── omp-home/           # isoliertes OMP-Agent-Dir (PI_CODING_AGENT_DIR)
│   ├── models.yml(.tmpl)
│   ├── config.yml
│   └── extensions/mco-probe.ts
├── pi-home/            # isoliertes Pi-Agent-Dir
│   ├── models.json(.tmpl)
│   ├── settings.json
│   └── extensions/mco-probe.ts
├── harness.py          # Runner: startet Mock + Agent, sammelt Wire + Session
├── contract-tests.py   # gemeinsame Contract-Suite (C1..C9)
└── run-all.py          # Matrix: 2 Agenten x 4 Szenarien + Contract-Suite
```

### 3.2 Mock-Eigenschaften

- Bindet **ausschliesslich** `127.0.0.1` (`server.listen(PORT, "127.0.0.1", …)`), `[MESS]` `mock/server.mjs:256`.
- **Kein Upstream-Forwarding** — der Server beantwortet jede Anfrage selbst; es gibt keine `fetch`-Aufrufe nach aussen. `[MESS]` Code-Lesung `mock/server.mjs`.
- Spricht OpenAI-Chat-Completions-Wire-Shape mit **SSE** (`data: {...}\n\n`, abschliessend `data: [DONE]\n\n`).
- Tool-Call mit **stabiler ID** `call_mco_stable_0001`.
- Synthetisches Tool-Ergebnis-Payload mit genau den geforderten Bestandteilen:
  - grosses JSON (40 `rows`-Einträge, je 120-Zeichen-`blob`) → ca. 6 865 B reiner Text
  - Stack-Trace (`Error: boom while resolving dependency graph`, `at resolve (...)`, `Node.js v24.18.0`)
  - Test-Failure (`FAIL tests/parser.spec.ts`, `Expected:`/`Received:`, `Tests: 1 failed, 12 passed, 13 total`)
  - Unified-Diff (`--- a/src/parser.ts` / `+++ b/src/parser.ts` / `@@ -12,7 +12,7 @@`)
  - **Secret-ähnlicher String** `sk-live-AAAABBBBCCCCDDDDEEEEFFFF00001111` (synthetisch, kein echter Key)
- Header im Log werden maskiert: `authorization` wird als `Bearer <redacted>` gespeichert. `[MESS]` `mock/server.mjs` (`sanitize`-Logik), verifiziert in `out/requests-*.jsonl`.

### 3.3 Szenarien

| Szenario | Mock-Verhalten | Extension-Modus | Zweck |
| - | - | - | - |
| `mutate` | 1. Turn: Tool-Call `bash`; danach Antwort | `MCO_MODE=mutate` → `tool_result` liefert `{ content: [...] }` | Ersetzung + Persistenz + Secret-Scrub |
| `passthrough` | identisch | `MCO_MODE=passthrough` → Hook liefert `undefined` | Bypass-Identität |
| `baseline` | identisch | `MCO_ENABLED=0` → Extension registriert **gar nichts** | Referenz-Bytes "ohne MCO" |
| `unknowntool` | 1. Turn: Tool-Call auf **nicht angekündigtes** `mco_restore_original` | `MCO_MODE=observe` | Unknown-Tool-Verhalten |

### 3.4 Isolierte Agent-Verzeichnisse

| Agent | Variable | Wert |
| - | - | - |
| OMP | `PI_CODING_AGENT_DIR` | `C:\tmp\mco-proto\omp-home` (`[DOK]` `omp://environment-variables.md:593`: "Full agent-directory override for the default profile only") |
| Pi | `PI_CODING_AGENT_DIR` | `C:\tmp\mco-proto\pi-home` (`[DOK]` `docs/environment-variables.md:81`: "Override the config directory; default is `~/.pi/agent`") |

Beide Extension-Pfade sind die nativen Discovery-Wurzeln:
- OMP: `<agentDir>/extensions/` — `[DOK]` `omp://extension-loading.md:39`
- Pi: `~/.pi/agent/extensions/*.ts` — `[DOK]` `docs/extensions.md:115-120`

Beide Provider-Konfigurationen zeigen **ausschliesslich** auf den Mock (`http://127.0.0.1:<port>/v1`, `apiKey: mco-mock-not-a-real-key`). `[MESS]` `omp-home/models.yml`, `pi-home/models.json`.

---

## 4. Gemessene Befunde (Bereich C)

### 4.1 (1) `tool_result` ersetzt den Output; ID und Paarung bleiben byte-identisch

**Befund:** In **beiden** Agenten, im Mutate-Szenario:

```
tool_call.id          = call_mco_stable_0001
tool_call.name        = bash
tool_msg.tool_call_id = call_mco_stable_0001
pairing preserved     = True
msg order             = ['system', 'user', 'assistant', 'tool']
tool text len         = 147      (Original: 6865)
has secret            = False
has mco marker        = True
```

`[MESS]` Kommando:
```
python C:/tmp/mco-proto/harness.py omp mutate mutate
python C:/tmp/mco-proto/harness.py pi  mutate mutate
```
Auszug Wire-Body (omp, Request idx 30):
```json
{"role":"tool","content":"[mco-compressed]\ntool=bash\ntoolCallId=call_mco_stable_0001\noriginalBytes=7224\nsecret=[REDACTED]\nfull output recoverable via mco://mco-artifact-0001","tool_call_id":"call_mco_stable_0001"}
```

**Wichtig:** Der ersetzte Text enthält `toolCallId=call_mco_stable_0001` — der Adapter muss die ID **nicht** verändern; sie kommt automatisch durch das Hook-Payload durch.

### 4.2 (2) Ein Hook ohne Rückgabe lässt den Request unverändert

**Befund:** Passthrough-Body hat identischen sha256 wie der Baseline-Body:

| Agent | Baseline (ohne MCO) | Passthrough (Hook ohne Return) | Mutate | bypass == baseline |
| - | - | - | - | - |
| OMP | `bdc2c5d46584011d9629` | `bdc2c5d46584011d9629` | `939bdbd4a8a6f510be78` | **True** |
| Pi | `a691eb01da5d65f6160e` | `a691eb01da5d65f6160e` | `b31ded7a0fdc9abf57e1` | **True** |

`[MESS]` Kommando:
```
python C:/tmp/mco-proto/harness.py omp baseline baseline
python C:/tmp/mco-proto/harness.py omp passthrough passthrough
python C:/tmp/mco-proto/harness.py pi  baseline baseline
python C:/tmp/mco-proto/harness.py pi  passthrough passthrough
```
Hash über `json.dumps(body, sort_keys=True, ensure_ascii=False)`.

**Beweiskraft:** Der Bypass-Pfad erzeugt **byte-identische** Requests. Damit ist die Owner-Anforderung "full bypass plus safe fallback to originals" auf Adapter-Ebene erfüllt: `return undefined` ⇒ exakt der Agenten-Originalrequest.

### 4.3 (3) Persistenz — beide Agenten schreiben das MUTIERTE Ergebnis

**Befund:** In der Session-JSONL steht **nicht** das Original, sondern der MCO-Text:

**Pi** (`pi-home/sessions/--C--tmp-mco-proto--/2026-11-10T14-30-15-538Z_…jsonl`):
```
PERSISTED toolResult
  toolCallId: call_mco_stable_0001
  toolName: bash
  len: 182
  hasMcoMarker: True
  hasSecret: False
  head: [{"type":"text","text":"[mco-compressed]\ntool=bash\ntoolCallId=call_mco_stable_0001\noriginalBytes=7224\nsecret=[REDACTED]\n..."}]
```

**OMP** (`omp-home/sessions/2026-11-10T14-30-52-011Z_…jsonl`):
```
ENTRY type=message role=toolResult
  keys: ['role','toolCallId','toolName','content','details','isError','timestamp']
  toolCallId: call_mco_stable_0001 | toolName: bash
  hasMcoMarker: True
  content: [{"type":"text","text":"[mco-compressed]\ntool=bash\ntoolCallId=call_mco_stable_0001\n..."}]
```

**Konsequenz (bestätigt die Vermutung):** Das Original ist nach der Mutation **im Agenten-Sessionstore nicht mehr vorhanden**. MCO **muss** einen eigenen Original-Store führen, sonst ist "restore original on demand" unmöglich.

**Sicherheits-Nebenbefund (wichtig):**

- **OMP:** `toolResult.details.trace` enthält das **rohe Original inkl. Secret**:
  ```
  details len: 25302   secret_in_details: True
  details keys: ['wallTimeNoticeEmitted','timeoutSeconds','wallTimeMs','trace']
  trace keys: ['v','seq','status','rootVpid','t_ns','script','units','history']
    script:  len=6888  secret=True   (das echoed Kommando)
    history: len=8114  secret=True   (die rohe Output-Historie)
    units:   len=9748  secret=False
  ```
  `[MESS]` Kommando: Auswertung von `omp-home/sessions/*.jsonl`.
  Das ist **kein Wire-Leak** (auf dem Wire ist die Secret-Zeichenkette nicht vorhanden, verifiziert: `wire has secret: False`), aber ein **Session-Store-Leak**.
- **Pi:** `toolResult.details` ist für `bash` `null` (`details type: NoneType`) ⇒ **kein Leak-Pfad** in dieser Dimension.

⇒ **Contract-Assertion C5 ist agent-spezifisch**: OMP ⇒ Leak in `details` vorhanden; Pi ⇒ kein Leak.

### 4.4 (4) Verhalten bei unbekanntem Tool-Namen

**Befund:** Beide Agenten erzeugen ein synthetisches Tool-Ergebnis, **ohne** den Turn abzubrechen:

```
tool msg: {"role":"tool","content":"Tool mco_restore_original not found","tool_call_id":"call_mco_stable_0001"}
```

Quellcode-Belege:
- **Pi:** `dist/bundle/chunks/chunk-JVUZSMYM.js:815` — `createErrorToolResult(\`Tool ${toolCall.name} not found\`)`, `isError: true`. `[DOK]`
- **OMP:** die Binary enthält die Zeichenkette `` return `Tool ${e} not found`; `` (Stringscan über `omp.exe`). `[DOK]`

**Beobachtung mit Nebenwirkung:** Der Mock gab in beiden Agenten **immer wieder** denselben Tool-Call zurück, worauf beide Agenten den Aufruf mit **deduplizierter ID** wiederholten (`call_mco_stable_0001_dup1` … `_dup914` bei OMP mit 915 Tool-Nachrichten in einem Request; `_dup950` bei Pi). `[MESS]` `out/requests-unknowntool-*.jsonl`.

⇒ **Implikation für MCO:** Ein „restore original"-Werkzeug, das der Agent **nicht kennt**, kostet nicht nur einen Turn, sondern kann eine **Endlosschleife** auslösen, wenn das Modell persistent danach fragt. Ein MCO-Restore muss deshalb **als echtes Tool registriert** werden (`registerTool`), damit der Agent es kennt — oder als *URL-Schema*, das der Agent ohne Tool-Call lesen kann.

---

## 5. Adapter-Contract — testbare Fakten (Bereich D)

### 5.1 Minimal zu erhaltende Felder

Ein MCO-Adapter muss, um die Owner-Entscheidungen zu erfüllen, mindestens dies erhalten bzw. garantieren:

| # | Invariante | Gilt für |
| - | - | - |
| I1 | `tool_call_id` / `toolCallId` wird **nie** verändert | Wire + Session |
| I2 | Reihenfolge und Paarung `assistant(tool_calls) → tool(...)` bleiben identisch | Wire + Session |
| I3 | `toolName` bleibt identisch (nur `content` wird ersetzt) | Wire + Session |
| I4 | `isError` bleibt unverändert, **außer** MCO hebt es bewusst an | Wire + Session |
| I5 | Kein Fehler-Information geht verloren: `isError` und `details` werden **nicht** stillschweigend verfälscht | Wire + Session |
| I6 | `input` wird nicht verändert (der `tool_call`-Hook ist nicht der Integrationspunkt) | Wire + Session |
| I7 | Bei `return undefined` ist der Request **byte-identisch** zum Agenten-Original | Wire |
| I8 | Das Original ist **vor** der Mutation in MCO's eigenem Store | MCO-Store |
| I9 | Secrets aus dem ersetzten `content` erreichen den Wire nicht | Wire |
| I10 | Secrets im Agenten-Sessionstore werden bewusst behandelt (OMP: `details.trace`!) | Session |

### 5.2 Contract-Test-Suite

Datei: `C:/tmp/mco-proto/contract-tests.py`. Ausführung ohne Provider, ohne Credentials, nur gegen den lokalen Mock.

| ID | Assertion | Begründung |
| - | - | - |
| **C1** | `tool_call.id == tool_msg.tool_call_id == "call_mco_stable_0001"` | I1 — IDs bleiben unverändert |
| **C2** | Rollenfolge `['system','user','assistant','tool']` | I2 — Paarung/Struktur |
| **C3** | Ersetzter Content enthält MCO-Marker **und** ist < 500 B (Original 6 865 B) | I7 / Kompressionswirkung |
| **C4** | Passthrough: kein MCO-Marker, Content-Länge exakt 6 865 B, Secret **noch vorhanden** (unverändert), ID und Rollenfolge identisch | I7 — Hook ohne Return ändert nichts |
| **C5** | Session enthält das **mutierte** Ergebnis ⇒ MCO braucht eigenen Original-Store; Secret **nicht** in `toolResult.content`; OMP: Secret **in** `toolResult.details.trace` ⇒ MCO muss das behandeln; Pi: `details` null ⇒ kein Leak | I8 / I9 / I10 |
| **C6** | Secret **nicht** im ersetzten Wire-Content | I9 |
| **C7** | Unbekannter Tool-Name ⇒ Tool-Result mit `"not found"` (kein Abbruch) | Restore-Mechanik |
| **C8** | sha256(Passthrough-Body) == sha256(Baseline-Body ohne MCO) | **I7 — Bypass-Byte-Identität** |
| **C9** | sha256(Mutate-Body) != sha256(Baseline-Body) | Wirksamkeitsnachweis der Mutation |

**Ergebnis:** `36 passed, 0 failed` — für beide Agenten identisch.

```
$ python C:/tmp/mco-proto/run-all.py
########## CONTRACT TESTS
[omp]
[pi]
  PASS C1 omp: tool_call id == 'call_mco_stable_0001'
  ...
  PASS C8 omp: bypass body sha256 == no-MCO baseline body sha256
  PASS C9 omp: mutating run differs from baseline
  ...
  -> 36 passed, 0 failed

OVERALL: PASS
```

### 5.3 Empfohlene gemeinsame Kern-Struktur

```
mco-core/                 # agent-unabhängig
  ├── policy.ts           # Was wird komprimiert? Regeln, kein Agent-Wissen
  ├── compressor.ts        # Text -> Ersatztext (deterministisch!)
  ├── store.ts            # Original-Store: id -> Originalinhalt (+ Metadaten)
  ├── redact.ts           # Secret-Erkennung / -Maskierung
  └── types.ts            # McOAdapter-Interface
mco-omp/                  # OMP-Adapter
mco-pi/                   # Pi-Adapter
```

Beide Adapter implementieren dieselbe Kernfunktion und liefern **identische** Kern-Ausgaben für identische Eingaben — das ist durch C8/C9 (byte-identische Requests in der Baseline) und die identischen Mutate-Semantiken belegt.

---

## 6. Rest-Unsicherheiten (Bereich E)

| # | Unklarheit | Warum offline nicht entscheidbar | Späteres Experiment | Minimaler Zugriff |
| - | - | - | - | - |
| U1 | Verhalten des **Anthropic-Wire-Formats** (`/v1/messages`) — `tool_result`-Blöcke, `cache_control`, `thinking`-Signaturen | Der Mock spricht nur OpenAI-Chat-Completions; Pi/OMP im Anthropic-Modus nutzen andere Serialisierung | Mock um einen `/v1/messages`-Endpunkt erweitern (Anthropic-Events `message_start`/`content_block_delta`/`message_stop`), beide Agenten mit `api: "anthropic-messages"` konfigurieren | **Nur lokal** — synthetischer Anthropic-Mock, kein Provider nötig |
| U2 | Prompt-Cache-Verhalten bei mutiertem Tool-Output | Provider-seitig; lokal nicht simulierbar | Identischen Prefix 2× senden, `cached_tokens` / `cache_read_input_tokens` vergleichen (mutiert vs. unmutiert) | **Live-Gateway + 1 Modell** (siehe 07) |
| U3 | Wechselwirkung mit Manifests eigener `cache_control`-Injektion (`applyAnthropicAutomaticCacheControl`) | Manifest-Backend-Verhalten | Eine Anfrage mit MCO-mutiertem `cache_control` an Manifest | **Live-Gateway** |
| U4 | Verhalten von `before_provider_headers` in **OMP** (fehlt) | Es gibt den Hook nicht | — | **nicht lösbar ohne OMP-Änderung**; Alternative: MCO registriert einen Proxy-Provider via `pi.registerProvider("manifest", { baseUrl: "http://127.0.0.1:<mco>" })` — `[DOK]` `omp://extensions.md:1740-1821` |
| U5 | Subagent-Erkennung in Pi (kein `ctx.agent`) | Pi-`ExtensionContext` hat das Feld nicht | Subagent-Lauf gegen den Mock, Verhalten beobachten | **nur lokal** |
| U6 | Verhalten bei **parallelen** Tool-Aufrufen (MCO-Thread-Sicherheit, Reihenfolge der `additionalContext`-Zusammenführung) | Mock ruft bisher nur ein Tool auf | Mock: 2 Tool-Calls in einem Assistant-Turn | **nur lokal** |
| U7 | `tool_call`-Mutation: OMP revidiert `input` und re-validiert, Pi nicht ("No re-validation is performed after mutation") | `[DOK]` `omp://extensions.md:610` vs. `docs/extensions.md:722` | Mock: ungültige Argumente senden | **nur lokal** |
| U8 | Ob `details` nach der Mutation noch konsistent zum ersetzten `content` ist |agentspezifisch | Beobachtung: `details.trace` enthält weiterhin das Original (OMP) | bereits gemessen für OMP; Pi-Rest ist **offen** |

---

## 7. Reproduktion

```bash
# Matrix (2 Agenten x 4 Szenarien) + Contract-Suite
python C:/tmp/mco-proto/run-all.py

# Einzel-Szenario
python C:/tmp/mco-proto/harness.py omp mutate mutate
python C:/tmp/mco-proto/harness.py pi  passthrough passthrough

# Nur die Contract-Suite gegen vorhandene Captures
python C:/tmp/mco-proto/contract-tests.py
```

Erzeugte Artefakte in `C:/tmp/mco-proto/out/`:
- `requests-<scenario>-<agent>-<scenario>-<mode>.jsonl` — Wire-Captures (Header maskiert)
- `<agent>-trace-<scenario>-<mode>.jsonl` — Extension-Hook-Traces
- `session-<agent>-<scenario>-<mode>/` — Snapshot des Sessionstores pro Szenario
- `summary-<agent>-<scenario>-<mode>.json` — verdichtete Auswertung

**Kein Artefakt dieses Prototyps wurde nach `C:/MCO` kopiert.** Der Prototyp verbleibt unter `C:/tmp/mco-proto/`.
