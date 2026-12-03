# 05 — Messsubstrat: Tokens, Cache-Hits und Kosten belastbar erfassen

**Ticket:** mco-research/mco #4 · **Research date:** 2026-11-10 · **Host:** Windows 11 x64, Node v24.18.0, Python 3.12.10
**Status:** Reine Analyse. Keine Implementierung, kein Gateway-Kontakt, keine bezahlte Anfrage, keine Credential-Nutzung.

**Evidenz-Etiketten.** `[MESSUNG]` = heute auf dieser Maschine per Kommando+Ausgabe belegt. `[QUELLE]` = Datei:Zeile im Manifest-Quellklon (`C:/Users/researcher/AppData/Local/Temp/mnfst`, HEAD `394d9a9`). `[INFERENZ]` = meine Schlussfolgerung aus den belegten Fakten, nicht selbst gemessen.

**Zugehörige Entscheidung:** D4 (Kostenmessung), verbindlich festgelegt in `docs/planning/decision-intake.md:21`. Dieses Dokument bedient D4; es ersetzt D4 nicht.

---

## 0. Executive Summary (Fakten, max. 10 Punkte)

1. **Manifest persistiert pro Provider-Attempt Token-Mengen und Kostenfelder — aber die Kosten sind für Abos per Konstruktion `0`.** `[QUELLE]` `computeTokenCost` prüft `if (input.isSubscription) { … return 0; }` (`packages/backend/src/common/utils/cost-calculator.ts:164-169`), *bevor* die Token-Arithmetik greift (`:209-213`). Für `auth_type=subscription` (91 von 92 Modellen, `docs/research/01-environment.md:16`) heißt das: `cost_usd` ist strukturell kein Finanzwert, sondern eine Null.
2. **Die Kostenberechnung hat eine eigene, korrekt modellierte Quellenhierarchie, die D4 spiegelt — aber nur für API-Key-Provider.** `[QUELLE]` Reihenfolge in `computeTokenCost`: (1) `reportedCostUsd` aus `usage.cost` bzw. `usage.cost_details.upstream_inference_cost` (`cost-calculator.ts:161-163`; Extraktion: `routing/proxy/stream-writer.ts:181-190`), (2) `perRequestCostUsd` (nur `opencode-go`, `cost-calculator.ts:164-168`), (3) `0` für lokale Provider (`:170`), (4) Token-Mathematik aus dem Preiskatalog (`:209-213`). Für Abos greift **keine** dieser Stufen außer (2).
3. **Der Manifest-Preiskatalog ist öffentlich und provider-scoped, aber für die hier genutzten Abo-Provider weitgehend leer.** `[QUELLE]` Quellen: `https://models.dev/api.json` (`packages/backend/src/database/models-dev-sync.service.ts:154`) und `https://openrouter.ai/api/v1/models` (`packages/backend/src/database/pricing-sync.service.ts:29`); Reload stündlich (`model-pricing-cache.service.ts:160`). `[MESSUNG]` 84 von 92 Modellen melden `cost.input=0/cost.output=0` (`01-environment.md:16`).
4. **OpenCode Go ist der einzige Abo-Provider mit einem in Manifest hinterlegten *Veröffentlichungspreis pro Request*.** `[QUELLE]` `OPENCODE_GO_BUDGET_5H_USD = 12` (`packages/backend/src/model-discovery/opencode-go-catalog.service.ts:34`), daraus `costPerRequestUsd = 12 / requestsPer5h` (`:11-15`), aufgelöst über `perRequestSubscriptionCost` (`routing/proxy/proxy-message-recorder.ts:1456-1466`). Das ist ein **Katalog-Preis, kein gemessener Rechnungsbetrag** → nach D4 `calculated`, nicht `actual`.
5. **Die lokale Sitzungshistorie enthält real gemessene Token- und Cache-Zahlen über den Gateway — aber zu 100 % mit Kosten 0.** `[MESSUNG]` OMP-Sessions (`C:/Users/researcher/.omp/agent/sessions`, 155 `.jsonl`): 202 manifest-Einträge, Summe `input=310268`, `output=141554`, `cacheRead=4302598`, `cacheWrite=0`, **Kosten-Summe = 0**. Das ist die einzige in sich geschlossene, lokal auswertbare Token-Messreihe — ohne Route, ohne Modellauflösung, ohne Preis.
6. **Es existiert auf dieser Maschine kein einziges lokales Abrechnungsartefakt für einen der fünf genutzten Abo-Provider.** `[MESSUNG]` Keine Billing-/Usage-/Invoice-/Spend-Dateien (Vollscan `C:/Users/researcher`, 64 Treffer — alle irrelevant, s. §4); keine Provider-Env-Variablen außer `MANIFEST_API_KEY` (49 Zeichen, endet `SYN1`); keine Cost-CLI (`ccusage` nicht installiert); keine pip-Kostenpakete. `openai`-SDK im Python 3.13 enthält Admin-Usage-*Client-Stubs*, die einen Org-Admin-Key und einen bezahlten Org-Endpunkt brauchen.
7. **Der Gateway selbst kann Kosten- und Usage-Historie ausliefern — aber nur über Dashboard-Session-Auth, nicht über den Harness-Key.** `[QUELLE]` Die Analytics-Endpunkte (`/api/v1/costs`, `/api/v1/messages`, `/api/v1/tokens`, `/api/v1/overview/per-model-cost-timeseries`, …) liegen hinter `TenantCtx`/`AuthenticatedRequest` (`packages/backend/src/analytics/controllers/costs.controller.ts:22-23`, `messages.controller.ts:39-41`); der Harness-Key wird dort 401-geschnitten (`01-environment.md:104`).
8. **Der Gateway speichert die vollständige Request-/Response-Aufzeichnung als Objekt (S3 oder Filesystem), getrennt von der Metadatenzeile.** `[QUELLE]` `recording_key` in `agent_messages` (`packages/backend/src/entities/agent-message.entity.ts:43-45`); Storage-Backend wählbar über `REQUEST_RECORDING_STORAGE` (`packages/backend/src/config/app.config.ts:68-75`); Standard `auto` → Filesystem bei Self-Hosted (`:65-67`).
9. **Anthropic-Caching ist im Subscription-Modus deaktiviert, im OpenAI-Modus aber messbar.** `[QUELLE]` „Subscription mode does not support prompt caching or batching" (`docs/providers/subscription-based-providers.md:44`). `[QUELLE]` Cache-Breakpoint-Budget: `MAX_CACHE_CONTROL_BLOCKS = 4` (`routing/proxy/anthropic-adapter.ts:37`); Manifest injiziert automatische Breakpoints (`applyAnthropicAutomaticCacheControl`, `:108-116`) bzw. einen auf die letzte Nachricht (`applyAnthropicLastMessageCacheControl`, `:133`).
10. **Es gibt derzeit keine reproduzierbare Offline-Benchmark-Substanz im Repo.** `[MESSUNG]` `C:/MCO` enthält nur `README.md` und `docs/`; keine `package.json`, kein `mco-benchmarks`-Modul, kein Mock-Provider, kein Test-Runner. Node v24.18.0 ist vorhanden; `tsx`/`ts-node` nicht.

---

## 1. Messbare Größen und Grenzen

### 1.1 Was heute *messbar* ist (ohne Gateway-Kontakt, ohne bezahlte Anfrage)

| Größe | Quelle | Status | Beleg |
|---|---|---|---|
| Prompt-/Completion-Token pro Call | OMP-Session-JSONL (`usage.input/output`) | **verfügbar**, historisch | `[MESSUNG]` 202 manifest-Einträge, `input=310268`, `output=141554` |
| Cache-Read-Token pro Call | OMP-Session-JSONL (`usage.cacheRead`) | **verfügbar**, historisch | `[MESSUNG]` `cacheRead=4302598` über dieselben 202 Einträge |
| Cache-Write-Token | OMP-Session-JSONL (`usage.cacheWrite`) | **verfügbar**, aber durchgängig 0 | `[MESSUNG]` `cacheWrite=0` |
| Modell/Route/Provider pro Call | **nicht** in der OMP-Session | **fehlt** | `[MESSUNG]` Session-Zeilen tragen `model: "auto"`, `provider: "manifest"` — aufgelöst wäre `ollama-cloud/deepseek-v4.1-flash` laut `01-environment.md:76-83` |
| Kosten | überall 0 | **nicht aussagekräftig** | `[MESSUNG]` Kosten-Summe = 0; nur `typesafe/jev-1.14.0` (3 Zeilen) trägt Kosten |
| Latenz / TTFT | OMP `model_perf` (SQLite) | **verfügbar**, aggregiert | `[MESSUNG]` `manifest/auto`: 197 Samples, `ttft_ms=660405.7` (Summe), `gen_ms=1262048.6` |
| `X-Manifest-*`-Routing-Metadaten | nur auf der Wire | **nicht persistiert** lokal | `[QUELLE]` `buildMetaHeaders` (`routing/proxy/proxy-response-handler.ts:168-186`); OMP hat keinen Header-Mutation-Hook (`03-integration-surfaces.md:153`) |

### 1.2 Was *im Gateway* messbar ist (nur mit Dashboard-Zugang)

Der Gateway schreibt zwei Ebenen: eine Request-Zeile (`requests`) und je Provider-Versuch eine Attempt-Zeile (`agent_messages`).

**`requests`** `[QUELLE]` `packages/backend/src/entities/request.entity.ts:18-107`:
`id` (`:19-20`), `tenant_id` (`:22-23`), `agent_id` (`:25-26`), `trace_id` (`:35-36`), `session_key` (`:38-39`), `session_id` (`:40-42`), `timestamp` (`:44-45`), `duration_ms` (`:48-49`), `status` (`:52-53`), `requested_model` (`:79-80`), `api_mode` (`chat_completions`/`responses`/`messages`, `:82-88`), `caller_attribution` (`:90-91`), `request_headers` (`:93-94`), `request_params` (`:96-97`), Fehler-Felder (`:63-76`).

**`agent_messages` (je Attempt)** `[QUELLE]` `packages/backend/src/entities/agent-message.entity.ts:28-178`:
`request_id` (`:32-34`), `attempt_number` (`:38-41`), `recording_key` (`:43-45`), `duration_ms` (`:65-66`), `input_tokens` (`:68-69`), `output_tokens` (`:71-72`), `cache_read_tokens` (`:74-75`), `cache_creation_tokens` (`:77-78`), `cost_usd decimal(10,6)` (`:80-81`), `status` (`:83-84`), `model` (`:136-137`), `provider` (`:139-140`), `routing_tier` (`:142-143`), `routing_reason` (`:145-146`), `auth_type` (`:151-152`), `fallback_from_model` (`:154-155`), `fallback_index` (`:157-158`), `superseded` (`:167-168`).

**Rollups:** `agent_usage_daily` mit `request_count`, `successful_request_count`, `failed_request_count`, `input_tokens`, `output_tokens`, `cost_usd decimal(20,8)` `[QUELLE]` `packages/backend/src/entities/agent-usage-daily.entity.ts:15-31`.

**Abfragebar** über Dashboard-API `[QUELLE]`: `GET /api/v1/costs` (`analytics/controllers/costs.controller.ts:22`), `GET /api/v1/messages` (`messages.controller.ts:39`), `GET /api/v1/messages/:id/details` (`:81`), `GET /api/v1/tokens` (`tokens.controller.ts:22`), `GET /api/v1/overview/per-model-cost-timeseries` (`overview.controller.ts:241`), `GET /api/v1/agents/usage` (`agent-analytics.controller.ts:24`), `GET /api/v1/agents/costs` (`:35`). Alle mit `TenantCtx` → Session-Auth, nicht Harness-Key.

**Grenze:** Der Harness-Key wird auf `/api/v1/*` mit 401 abgewiesen `[MESSUNG]` `01-environment.md:104`; SSH zum Gateway-Host ist verweigert `[MESSUNG]` `01-environment.md:51`. Die Gateway-PostgreSQL ist von hier **nicht** lesbar. Damit sind die Gateway-Daten lokal **nicht** abrufbar.

### 1.3 Was prinzipiell *nicht* messbar ist (unter Flatrate)

`[INFERENZ]` Bei Flatrate-Abonnements (ChatGPT Plus/Pro/Team, Claude Max/Pro, MiniMax Coding Plan, OpenCode Go, Ollama Cloud) existiert **keine** nachnutzbare variable Stückpreis-Abrechnung je Token beim Anwender. Selbst wenn Manifest `cost_usd` befüllte, wäre es eine *Modellrechnung*, keine *Rechnung*. Der einzige belastbare `actual`-Wert ist die **monatliche Abo-Rechnung des Menschen** — und die ist pauschal, nicht dem Request zuordenbar.

`[QUELLE]` Manifest selbst trifft diese Unterscheidung: „`0` for a flat-fee plan with no such rate (Claude Max, ChatGPT Plus, GLM Coding)" (`cost-calculator.ts:148-150`) und `computeTokenCost` liefert `null` = „not known, which is not the same as free" (`:156-157`).

---

## 2. Manifest-Quellbefunde (Datei:Zeile)

### 2.1 Was Manifest pro Request/Attempt aufzeichnet

| Feld | Quelle | Bemerkung |
|---|---|---|
| Request-Identität | `request.entity.ts:19-20` (`id`, UUID via `proxy.controller.ts:253`) | `[QUELLE]` |
| Trace-/Session-Bezug | `request.entity.ts:35-42` (`trace_id`, `session_key`, `session_id`) | `[QUELLE]` `session_key` stammt aus `x-session-key` (`proxy.controller.ts:250`) |
| Angefragtes Modell | `request.entity.ts:79-80` (`requested_model`) | `[QUELLE]` vor Routing/Fallback |
| API-Oberfläche | `request.entity.ts:82-88` (`api_mode`) | `[QUELLE]` `chat_completions` \| `responses` \| `messages` |
| Prompt/Completion-Token | `agent-message.entity.ts:68-72` | `[QUELLE]` |
| Cache-Read/Creation-Token | `agent-message.entity.ts:74-78` | `[QUELLE]` |
| Kosten | `agent-message.entity.ts:80-81` (`cost_usd`) | `[QUELLE]` `decimal(10,6)` |
| Modell/Provider der Ausführung | `agent-message.entity.ts:136-140` | `[QUELLE]` |
| Routing-Tier/Reason | `agent-message.entity.ts:142-146` | `[QUELLE]` |
| Auth-Typ | `agent-message.entity.ts:151-152` | `[QUELLE]` `subscription` \| `api_key` \| … |
| Fallback-Kette | `agent-message.entity.ts:154-158` (`fallback_from_model`, `fallback_index`) | `[QUELLE]` |
| Fehler-Klassifikation | `agent-message.entity.ts:105-125` (`error_origin`, `error_class`, `error_code`) | `[QUELLE]` |
| Vollständige Aufzeichnung | `agent-message.entity.ts:43-45` (`recording_key`) | `[QUELLE]` Payload-Objekt, nicht in der Zeile |

### 2.2 Bedeutung der `X-Manifest-*`-Response-Header

Alle gesetzt in `buildMetaHeaders` `[QUELLE]` `packages/backend/src/routing/proxy/proxy-response-handler.ts:168-186`:

| Header | Quelle | Bedeutung |
|---|---|---|
| `X-Manifest-Tier` | `:170` | Aufgelöster Routing-Tier-Slot (`simple`/`standard`/`complex`/… + `default`) `[QUELLE]` `packages/shared/src/tiers.ts:7-15` |
| `X-Manifest-Model` | `:171` | **Aufgelöstes** Modell der ausführenden Route (≠ `requested_model`) |
| `X-Manifest-Provider` | `:172` | Ausführender Provider |
| `X-Manifest-Confidence` | `:173` | Routing-Konfidenz (`0`–`1`) |
| `X-Manifest-Reason` | `:174` | Routing-Begründung (`auto`/`scored`/`default`/…) |
| `X-Manifest-Output-Modality` | `:175` | `text` \| Bild/Video etc. |
| `X-Manifest-Response-Mode` | `:176` | `buffered` \| Streaming |
| `X-Manifest-Specificity` | `:179` | optional, nur wenn gesetzt |
| `X-Manifest-Fallback-From` | `:182` | Modell des **fehlgeschlagenen** Primär-Hops |
| `X-Manifest-Fallback-Index` | `:183` | 0-basierter Index in der Fallback-Kette |
| `X-Manifest-Fallback-Exhausted` | `:410` | Alle Fallbacks verbraucht; der Provider-Status bleibt erhalten |

`[MESSUNG]` Beobachtet am 2026-11-10: `Tier: default`, `Model: deepseek-v4.1-flash`, `Provider: ollama-cloud`, `Confidence: 1`, `Reason: default`, `Fallback-From: gpt-5.6-terra`, `Fallback-Index: 2` (`01-environment.md:75-83`).

`[QUELLE]` Es gibt **keinen** `X-Manifest-Cost`-, `X-Manifest-Usage-` oder `X-Manifest-Tokens`-Header. Kosten und Tokens erreichen den Client ausschließlich über den Nutzlast-`usage`-Block. Das ist für einen Benchmark-Harness entscheidend: **Token-Messung muss auf `usage` passieren, Routing-Messung über die Header.**

### 2.3 Kostenberechnung: wie gerechnet wird, wann sie ausfällt

`[QUELLE]` `packages/backend/src/common/utils/cost-calculator.ts:159-216`:

```
159  export function computeTokenCost(input: CostInput): number | null {
160    if (!input.model) return null;
161    if (isRecordableReportedCost(input.reportedCostUsd)) return input.reportedCostUsd;   // (1)
164    if (input.isSubscription) {
165      if (input.perRequestCostUsd != null && input.perRequestCostUsd > 0) return input.perRequestCostUsd;  // (2)
168      return 0;                                                                            // (3) FLATRATE → 0
169    }
170    if (input.isLocalProvider) return 0;                                                  // (4)
171    if (input.inputTokens === 0 && input.outputTokens === 0) return null;                  // unbekannt
174    if (!pricing || pricing.input_price_per_token == null || …) return null;               // kein Preis → unbekannt
181    const timeTier = resolveTimeTier(pricing, input.at ?? new Date());                    // Peak-/Off-Peak
209    const cost = uncachedInputTokens * inputPrice
210              + cacheReadTokens   * cacheReadPrice
211              + cacheCreationTokens * cacheWritePrice
212              + input.outputTokens * outputPrice;
```

Beobachtungen:

- **Reihenfolge = Genauigkeits-Rangfolge** und deckt sich strukturell mit D4 (`:139-157` als Kommentar): Provider-gemeldeter Preis → Veroeffentlichter Request-Preis → lokale Inference = 0 → Token-Schätzung.
- **`isSubscription` schneidet Stufe (4) ab.** Für 91/92 Modelle heißt das: `cost_usd = 0`, außer OpenCode Go liefert einen Wert.
- **`reportedCostUsd` ist die einzige echte „actual"-Quelle im System.** `[QUELLE]` Sie wird aus `usage.cost` bzw. `usage.cost_details.upstream_inference_cost` gelesen (`routing/proxy/stream-writer.ts:181-190`) — ein Gateway im Upstream-Stil (OpenRouter) liefert sie mit.
- **Cap bei `MAX_RECORDABLE_COST_USD = 9999.999999`** `[QUELLE]` `cost-calculator.ts:132-137`. Werte darüber (Credits, Session-Totals) werden **verworfen** und durch eine Schätzung ersetzt (`:122-130`).
- **Cache-Token-Subtraktion:** `cacheReadTokens` wird auf `inputTokens` gedeckelt, `cacheCreationTokens` auf den Rest (`:191-199`); ohne eigene Cache-Preise fällt der Cache-Preis auf den Input-Preis zurück (`:200-207`).
- **Zeit-Tiers** (Peak/Off-Peak, z. B. DeepSeek) ersetzen die Basispreise vollständig, nicht kumulativ (`:178-187`, Auflösung `:116-120`; Wochenfilter `:88-106`).

`[QUELLE]` Aufrufstelle: `ProxyMessageRecorder.computeCost` (`routing/proxy/proxy-message-recorder.ts:538-574`) — setzt `isSubscription: authType === 'subscription' && !copilotPricing` (`:565`), `isLocalProvider` über `isLocalOnlyProvider` (`:566`), `reportedCostUsd` außer für Copilot (`:571`).

`[QUELLE]` Sonderfall Copilot: `copilotTokenPricing` nutzt die *Key-eigene* Preisliste des Keys (`proxy-message-recorder.ts:481-536`) und ignoriert `usage.cost`, weil das dort ein Premium-Request-Multiplikator, kein USD, ist (`:570-571`).

### 2.4 Preiskatalog: Herkunft, Aktualisierung, Lücken

`[QUELLE]` `packages/backend/src/model-prices/model-pricing-cache.service.ts`:
- Zwei Maps: `cache` (Modellname → Eintrag) und `providerScoped` (`provider::model` → Eintrag) (`:62-80`). Der Kommentar `:63-73` begründet ausdrücklich, dass der Verkäufer den Preis setzt — 24 Provider listen `deepseek-v4-pro`.
- Quellen: OpenRouter (`:169-206`), darüber models.dev (`:208-209`), darüber `custom_providers` (`:211-214`).
- **Reload:** stündlich via `@Cron('0 5 * * *')` (`:160-163`); Warmup beim Boot (`:138-157`).
- **Extern:** `https://models.dev/api.json` (`packages/backend/src/database/models-dev-sync.service.ts:154`), `https://openrouter.ai/api/v1/models` (`packages/backend/src/database/pricing-sync.service.ts:29`).
- **Zero-Pricing-Schutz:** Ein Provider mit `input=0 && output=0` überschreibt keinen echten Preis (`:377-387`).
- **Lookup:** `getByModel(modelName, provider?)` (`:233-243`) — **ohne** Provider-Fallback auf den geteilten Katalogeintrag „i.e. another seller's price" (`:229-232`).

`[MESSUNG]` Ergebnis auf dieser Instanz: 84/92 Modelle `cost.input=0, cost.output=0`; nur 8 MiniMax-Modelle mit echten Preisen (`01-environment.md:16, 89`).

### 2.5 Routing-Tiers und Fallback-Ketten

**Tiers:** `[QUELLE]` `packages/shared/src/tiers.ts:7` — `TIER_SLOTS = [...TIERS, DEFAULT_TIER_SLOT]`, Slot-Namen `simple`, `standard`, `complex`, … plus `default` (`:10-16`).

**Persistenz:** `[QUELLE]` `packages/backend/src/entities/tier-assignment.entity.ts:7-33` — `tier`, `override_route` (jsonb `ModelRoute`), `auto_assigned_route` (jsonb), `fallback_routes` (jsonb `ModelRoute[]`), `output_modality`, `response_mode`.
**Header-Tiers:** `[QUELLE]` `packages/backend/src/entities/header-tier.entity.ts` — `name`, `header_key`, `header_value`, `override_route`, `fallback_routes`, `output_modality`, `response_mode`; `header_key`/`header_value` ist der vom Kunden gesetzte Tier-Request-Header.

**Fallback-Ausführung:** `[QUELLE]` `routing/proxy/proxy-fallback.service.ts:203-296` — `tryFallbacks(fallbackModels, fallbackRoutes, …)` iteriert die Kette indexiert; bei strukturierten Routen gewinnen `route.provider`/`route.authType` (`:267-269`), sonst wird der Provider aus Modellname/Preiskatalog/Provider-Key-Auflösung geraten (`:270-295`). **Der Zähler `fallback_index` in der DB ist genau dieser Schleifenindex**, und `fallback_from_model` das Modell des fehlgeschlagenen Primär-Hops.

`[INFERENZ]` Eine Fallback-Kette ist damit **rekonstruierbar**: `requests.requested_model` (Primärwunsch) + sortierte `agent_messages` nach `attempt_number` mit je `model`/`provider`/`status`/`superseded` ergibt die vollständige Kette inklusive derer, die scheiterten.

### 2.6 Cache-Semantik in Manifest

`[QUELLE]` `routing/proxy/stream-writer.ts:98-179` (`parseUsageObject`) normalisiert zwei Wire-Shapes:
- **OpenAI-kompatibel** (`:103-135`): `prompt_tokens`/`completion_tokens`; Cache-Read-Fallback-Kette `cache_read_tokens` → `prompt_cache_hit_tokens` → `cached_tokens` → `prompt_tokens_details.cached_tokens` (`:108-117`); Cache-Creation `cache_creation_tokens` → `cache_creation_input_tokens` → `prompt_tokens_details.cache_write_tokens` → `…cache_creation_input_tokens` (`:118-127`).
- **Anthropic-nativ / Responses** (`:137-176`): `input_tokens`/`output_tokens`; `cache_read_input_tokens`/`cache_creation_input_tokens` werden **addiert**, weil Anthropic `input_tokens` nur den ungecachten Teil zählt (`:165-167`).

`[QUELLE]` Anthropic-Ausgabeform: `toAnthropicUsage` liefert `{input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens}` (`routing/proxy/anthropic-messages-adapter.ts:364-369`), gesetzt in `message_start` (`:704-718`) und `message_delta` (`:761-763`).

`[QUELLE]` Cache-Breakpoints: `MAX_CACHE_CONTROL_BLOCKS = 4` (`routing/proxy/anthropic-adapter.ts:37`); `applyAnthropicAutomaticCacheControl` (`:108-116`) setzt `body.cache_control = {type:'ephemeral'}`, überspringt bei eigener 1-h-Markierung (`:92-96`, `:114`); `applyAnthropicLastMessageCacheControl` (`:133-137`) setzt zusätzlich einen Breakpoint auf die letzte Nachricht, damit der Prefix mitwächst; OpenAI/OpenRouter-Pfad: `cache-injection.ts:37-67` (Breakpoint auf letzte System-/Developer-Nachricht **und** auf das letzte Tool).

`[QUELLE]` **`cache_control` ist auf Maximum 4 Breakpoints limitiert, und die TTL-Varianten (`5m` vs `1h`) sind nicht frei kombinierbar.** Anthropic-Caching ist im Subscription-Modus aus: „Subscription mode does not support prompt caching or batching" (`docs/providers/subscription-based-providers.md:44`).

`[MESSUNG]` Für MCO bereits belegt: Cache ist **prefix-exakt und pro Session**; 4 identische ~11k-Token-Calls → `cached_tokens=11112`; ein angehängter User-Turn traf weiter; eine Änderung am Systemtext → 0 (`01-environment.md` / `03-integration-surfaces.md:20`).

### 2.7 Ist die per-Request-Usage persistiert und abfragbar?

`[QUELLE]` **Ja, serverseitig:** `agent_messages` speichert `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `cost_usd` je Attempt (`agent-message.entity.ts:68-81`); `requests` speichert die Elternzeile (`request.entity.ts:18-107`); Rollup nach `agent_usage_daily` (`agent-usage-daily.entity.ts:15-31`).

`[QUELLE]` **Abfragbar** über die Dashboard-API (siehe §1.2), aggregiert u. a. `SUM(at.input_tokens)`, `SUM(at.output_tokens)`, `SUM(at.cache_read_tokens)`, `SUM(at.cache_creation_tokens)`, `SUM(cost_usd)` pro Request (`analytics/services/messages-query.service.ts:577-611`), inkl. Kosten-Filter `cost_min`/`cost_max` (`:612-620`, `:896-899`).

`[MESSUNG]` **Von dieser Maschine aus nicht abfragbar:** Harness-Key → 401 auf `/api/v1/*` (`01-environment.md:104`); SSH verweigert (`01-environment.md:51`); kein lokaler Postgres. `[INFERENZ]` Die Gateway-Historie existiert also, ist aber ohne Dashboard-Zugang für MCO nicht verfügbar.

---

## 3. Lokale Abrechnungsartefakte (vorhanden? fehlend?)

Geprüfte Provider: **openai, anthropic, minimax, opencode-go, ollama-cloud** (alle `auth_type=subscription`, `[MESSUNG]` `01-environment.md:57-63`).

| Artefakt-Typ | openai | anthropic | minimax | opencode-go | ollama-cloud | Beleg |
|---|---|---|---|---|---|---|
| Exportierte Rechnungs-/Usage-CSV | **fehlt** | **fehlt** | **fehlt** | **fehlt** | **fehlt** | `[MESSUNG]` Vollscan `C:/Users/researcher` nach `*usage*.csv`, `*billing*`, `*invoice*`, `*spend*`, `*cost*`: 64 Treffer, **alle** Browser-/Python-/VS-Code-Artefakte ohne Provider-Bezug |
| Lokales Ledger / Kosten-DB | **fehlt** | **fehlt** | **fehlt** | **fehlt** | **fehlt** | `[MESSUNG]` Kein Provider-Client-Verzeichnis: `.anthropic`, `.openai`, `.minimax`, `.opencode` existieren **nicht**; vorhanden sind `.claude`, `.codex`, `.omp`, `.pi`, `.ollama`, `.config` |
| Provider-Env-Variable mit Preis/Billing | **fehlt** | **fehlt** | **fehlt** | **fehlt** | **fehlt** | `[MESSUNG]` Env-Scan nach `OPENAI\|ANTHROPIC\|MINIMAX\|OPENCODE\|OLLAMA\|OPENROUTER\|CODEX\|CLAUDE\|MANIFEST`: nur `MANIFEST_API_KEY` (49 Zeichen, endet `SYN1`), `OLLAMA_HOST` (127.0.0.1:11434), `OLLAMA_KV_CACHE_TYPE`, `OLLAMA_FLASH_ATTENTION`, `CLAUDECODE=1` |
| Kosten-CLI installiert | **fehlt** | **fehlt** | **fehlt** | **fehlt** | **fehlt** | `[MESSUNG]` `where.exe ccusage` → nicht gefunden; `pip list \| grep -iE 'cost\|spend\|usage\|token\|billing'` → leer; `npm ls -g` enthält kein Kostenpaket |
| Lokales Token-Accounting (Agent-seitig) | **vorhanden, ohne Kosten** | | | | | `[MESSUNG]` OMP `~/.omp/agent/agent.db` → Tabelle `client_usage` mit **exakt** den Feldern `requests, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd` — **aber 0 Zeilen**; `model_perf` (197 Samples) ohne Kosten; `usage_history` 0 Zeilen |
| Kosten in Session-Historie | **vorhanden, aber 0** | | | | | `[MESSUNG]` OMP-Sessions: `usage.cost = {input,output,cacheRead,cacheWrite,total}`; für `provider=manifest` **immer** `{…0, total:0}`; nur `typesafe/jev-1.14.0` (3 Zeilen) trägt Kosten (`input: 3.906e-06`) |
| Provider-eigene Usage-API **ohne** bezahlten Call | **nein** | **nein** | **nein** | **nein** | **nein** | `[QUELLE][MESSUNG]` Der `openai`-Python-SDK (Python 3.13) enthält `openai/resources/admin/organization/usage.py` (`/organization/usage/completions` u. a.) und `admin_api_key` (`openai/_client.py:107,156`, aus `OPENAI_ADMIN_KEY`) — erfordert **Org-Admin-Key + Org-Endpoint**, also ein kostenpflichtiger authentifizierter Aufruf. Anthropic/MiniMax/OpenCode/Ollama haben hier **keine** installierte lokale Entsprechung |
| Preisliste lokal verfügbar | **nein** | **nein** | **nein** | **teilweise** | **nein** | `[QUELLE]` OpenCode Go ist die einzige Abo-Quelle mit Manifest-seitig hinterlegtem Preis (`opencode-go-catalog.service.ts:34`, Quelle: `raw.githubusercontent.com/anomalyco/opencode/dev/.../go.mdx`, `:18-19`). Für die übrigen Provider kommt der Preis aus models.dev/OpenRouter — **remote**, im Gateway-Prozess, nicht lokal |

**Präzise Abwesenheitsaussage:** Auf dieser Maschine existiert **kein** lokales Artefakt, das historische Provider-Kosten für openai/anthropic/minimax/opencode-go/ollama-cloud offenlegt. Die einzigen Kostenwerte, die lokal persistiert sind, stammen aus Agenten-Telemetrie und sind entweder 0 (Manifest) oder betreffen einen anderen Provider (typesafe).

`[QUELLE]` Ergänzend: Der Gateway holt seine Preise live von `models.dev` und `openrouter.ai` (`models-dev-sync.service.ts:154`, `pricing-sync.service.ts:29`) — diese Kataloge sind **nicht** auf dieser Maschine zwischengespeichert, und ein lokaler Abruf wäre ein externer Netzwerkaufruf (nach D5 nicht zulässig).

---

## 4. Kostenklassifikations-Schema

### 4.1 Die vier Zustände

| Label | Definition | Zulässige Evidenz | Testbare Prüfregel |
|---|---|---|---|
| `actual` | Vom Provider **tatsächlich in Rechnung gestellter** Betrag, eindeutig einem Run zuordenbar | Rechnung/Invoice des Providers mit Request- oder Zeitbezug; oder `usage.cost` direkt vom Provider gemeldet **und** gegen die Rechnung abgeglichen | `cost_basis == 'provider_invoice'` **und** `invoice_reference != null` **und** `reconciliation_status == 'reconciled'` |
| `calculated` | Provider-Usage-Metadaten × **dokumentierte Preisliste** | `usage`-Block + dokumentierter Preis (models.dev/OpenRouter/Manifest-Katalog/Veröffentlichung) | `cost_basis == 'provider_usage_x_documented_price'` **und** `price_source != null` **und** `price_source_version` festgehalten |
| `estimated` | Lokale Token-Schätzung ohne Provider-Preis | lokale Zählung (Tokenizer/Agent-Telemetrie) | `cost_basis == 'local_token_estimate'` — **immer** mit `supersedes: none` und nie aggregierbar mit `actual` |
| `unverifiable_flat_rate` | Kosten unter Flatrate nicht zuordenbar | beliebige Tokenzahlen + Abo-Kontext | `access_model == 'flat_rate'` **und** keine `actual`-Evidenz vorhanden → Label **zwingend** `unverifiable_flat_rate` |

### 4.2 Entscheidungsregel (deterministisch, in genau einer Reihenfolge)

```
R1  Wenn eine Provider-Rechnung existiert und dem Run eindeutig zugeordnet ist
      → cost_class = 'actual'
R2  Sonst: wenn eine dokumentierte Preisliste existiert und auf den
      Provider-Usage des Runs angewendet werden kann
      → cost_class = 'calculated'
R3  Sonst: wenn eine lokale Token-Schätzung vorliegt
      → cost_class = 'estimated'   (immer supplemental, nie alleinige Basis)
R4  Sonst: → cost_class = 'unverifiable_flat_rate'
```

`[QUELLE]` Diese Regel ist strukturell identisch zur Hierarchie in Manifests `computeTokenCost` (`cost-calculator.ts:139-157, 159-213`) — mit einer wichtigen Abweichung: Manifest kollabiert Stufe 3 und 4 zu `0`, MCO muss sie **unterscheiden**, weil `0` (Flatrate) und `null` (unbekannt) verschiedene Aussagen sind (`cost-calculator.ts:156-157`: „not known, which is not the same as free").

### 4.3 Pflichtfelder pro Kosten-Datensatz

| Feld | Typ | Bedeutung |
|---|---|---|
| `cost_class` | `actual\|calculated\|estimated\|unverifiable_flat_rate` | Ergebnis der Regel R1–R4 |
| `cost_basis` | enum | `provider_invoice` \| `provider_reported_usage` \| `provider_usage_x_documented_price` \| `local_token_estimate` \| `none` |
| `cost_usd` | decimal(12,6) \| `null` | **`null`, niemals `0`, wenn unbekannt** |
| `price_source` | string \| `null` | z. B. `models.dev@<timestamp>`, `openrouter@<timestamp>`, `manifest:opencode-go-catalog` |
| `price_source_version` | string \| `null` | Revision/Hash der Preisquelle — sonst nicht reproduzierbar |
| `invoice_reference` | string \| `null` | Zeiger auf Rechnung/Report; **Pflicht** für `actual` |
| `reconciliation_status` | `reconciled\|unreconciled\|n/a` | Abgleich Manifest-Kosten gegen Rechnung |
| `access_model` | `flat_rate\|metered\|unknown` | Abo-Art; steuert R4 |
| `provider_reported_cost_usd` | decimal \| `null` | Was der Provider selbst meldete (`usage.cost`) |
| `manifest_cost_usd` | decimal \| `null` | Was Manifest in `agent_messages.cost_usd` schrieb |

### 4.4 Aggregation-Regel

`[INFERENZ]` Verschiedene `cost_class`-Werte dürfen **nie** zu einer einzigen „Kostensumme" addiert werden. Erlaubt sind:
- Summen **innerhalb** einer Klasse, getrennt ausgewiesen.
- **Deltas** (A vs. B) nur, wenn A und B dieselbe Klasse und denselben `price_source_version` haben.
- Der Vergleich „A ist ≥ 15 % billiger als B" ist **nur** zulässig zwischen zwei `actual`-Runs. Zwischen `calculated`-Runs ist er ein Vergleich von Rechenmodellen, kein Kostenvorteil, und muss als solcher benannt werden.

`[MESSUNG]` Konkreter Beleg für die Notwendigkeit: Manifests `cost_usd` für die 202 lokalen manifest-Requests beträgt 0 — eine Aggregation „$0 Kosten" wäre eine **Falschangabe**, weil Flatrate ≠ kostenlos.

---

## 5. Entwurf des Offline-Messsubstrats (Harness)

**Status:** Entwurf, nicht implementiert. Grundlage: die Felder, die Manifest selbst persistiert (`agent-message.entity.ts:68-81, 136-158`), die es in `usage` meldet (`stream-writer.ts:98-179`) und die es als Header transportiert (`proxy-response-handler.ts:168-186`).

### 5.1 Synthetischer Mock-Provider (Loopback, selbst-contained)

**Bindung:** `127.0.0.1`, zufälliger freier Port, **kein** Upstream. Alle Daten synthetisch. Es darf **niemals** an `100.64.0.10`, `api.openai.com`, `api.anthropic.com` oder einen anderen Host weiterleiten — der Mock muss den Weiterleitungs-Default hart verweigern.

**Zu emittierende Wire-Shapes:**

| Shape | Endpunkt | Pflichtfelder |
|---|---|---|
| OpenAI Chat | `POST /v1/chat/completions` | `id`, `object`, `created`, `model`, `choices[].message`, `choices[].finish_reason`, `usage{prompt_tokens, completion_tokens, total_tokens, prompt_tokens_details.cached_tokens}` |
| OpenAI Responses | `POST /v1/responses` | `id` (`resp_…`), `object: "response"`, `usage{input_tokens, output_tokens, input_tokens_details.cached_tokens}` |
| Anthropic Messages | `POST /v1/messages` | `id`, `type: "message"`, `role`, `content[]`, `stop_reason`, `usage{input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens}` |
| SSE-Varianten | dieselben Pfade mit `stream:true` | OpenAI: `data: {...}`-Frames + `data: [DONE]`; Anthropic: `message_start` → `content_block_start` → `content_block_delta`* → `content_block_stop` → `message_delta` → `message_stop` `[QUELLE]` `anthropic-messages-adapter.ts:704-765` |

**Steuerbare Usage-Parameter** (Konfiguration des Mock, pro Request-Override):
`prompt_tokens`, `completion_tokens`, `cached_tokens` (Cache-Read), `cache_creation_tokens`, `reported_cost_usd` (`usage.cost`), `cache_ttl` (Anthropic `cache_control.ttl`: `5m`/`1h`), `cache_breakpoints` (0–4), `tool_calls[]` (mit `id`/`function.name`), `finish_reason`, `latency_ms`, `ttft_ms`, `error_injection` (Status + Shape).

**Wichtig:** Der Mock muss **beide** Cache-Feld-Sprachformen beherrschen, weil Manifest sie unterschiedlich liest (`stream-writer.ts:108-127`): OpenAI `prompt_tokens_details.cached_tokens` **und** Anthropic `cache_read_input_tokens`. Sonst ist der Cache-Zähler im Test null, obwohl der Provider Cache-Hits meldet.

### 5.2 Vom Harness zu erfassende Felder

| Feld | Quelle | Pflicht |
|---|---|---|
| `run_id` | Harness | ja |
| `request_id` | Response-`id` (OpenAI `id`/`resp_…`, Anthropic `id`) | ja |
| `trace_id` | Harness, korreliert mit `requests.trace_id` `[QUELLE]` `request.entity.ts:35-36` | ja |
| `session_key` | Request-Header `x-session-key` `[QUELLE]` `proxy.controller.ts:250` | ja |
| `requested_model` | Request-Body `model` | ja |
| `resolved_model` | `X-Manifest-Model` | ja |
| `provider` | `X-Manifest-Provider` | ja |
| `auth_type` | Manifest-DB `auth_type` `[QUELLE]` `agent-message.entity.ts:151-152` | ja |
| `routing_tier` | `X-Manifest-Tier` + DB `routing_tier` | ja |
| `routing_reason` | `X-Manifest-Reason` | ja |
| `fallback_from_model` | `X-Manifest-Fallback-From` | ja |
| `fallback_index` | `X-Manifest-Fallback-Index` | ja |
| `api_mode` | `chat_completions\|responses\|messages` | ja |
| `stream` | Request-Body `stream` | ja |
| `prompt_tokens` | `usage` | ja |
| `completion_tokens` | `usage` | ja |
| `cache_read_tokens` | `usage` | ja |
| `cache_creation_tokens` | `usage` | ja |
| `cache_ttl` | Request-Body `cache_control.ttl` (Anthropic) | ja |
| `cache_breakpoint_count` | Anzahl `cache_control` im Request | ja |
| `provider_reported_cost_usd` | `usage.cost` | ja |
| `latency_ms` / `ttft_ms` | Harness-Timing | ja |
| `tool_call_ids[]` | Response `tool_calls[].id` bzw. `content_block_start` `tool_use.id` | ja |
| `request_bytes` / `response_bytes` | Harness | ja |
| `prefix_hash` | Hash über `(tools, system, messages[0..n])` — der Cache-Key | ja |
| `cost_class` / `cost_basis` / `cost_usd` / `price_source` / `price_source_version` | Kostenmodell | ja (nach D4) |

### 5.3 Pro Run zu persistierende Artefakte (reproduzierbar)

Jeder Run erzeugt ein **Verzeichnis** `artifacts/<run_id>/`:

| Datei | Inhalt | Zweck |
|---|---|---|
| `manifest.json` | Run-Metadaten: `run_id`, `timestamp`, `git_commit`, `config_hash`, `harness_version`, `mco_version`, `provider_mock_version`, `label` (Arm/Variante) | Reproduzierbarkeit der Konfiguration |
| `config.json` | Vollständige Harness-Konfiguration (Modell, Route, Tier, Prompt, Session-Key, Cache-TTL, Stream-Modus, Anzahl Iterationen) | Nachvollziehbarkeit |
| `requests.jsonl` | Eine Zeile pro HTTP-Request: alle Felder aus §5.2 | Primärdaten |
| `responses.jsonl` | Roher Response-Body je Request (ohne Secrets) | Nachprüfbarkeit der Token-Werte |
| `wire/<n>-request.json`, `wire/<n>-response.json` | Vollständige Wire-Bytes (Request/Response, redigiert) | Cache-Prefix-Analyse, Byte-Identität |
| `sse/<n>.txt` | Roher SSE-Stream (falls `stream:true`) | Streaming- und kumulativ-Usage-Prüfung |
| `usage.csv` | Flache Token-/Cache-Tabelle pro Request | Auswertung ohne JSON-Parsing |
| `cost.jsonl` | Pro Request ein Kosten-Datensatz nach §4.3 (inkl. `cost_class`) | D4-Konformität |
| `checksums.txt` | SHA-256 aller Artefakte | Integrität |
| `env.json` | Node-/OS-Version, Locale, TZ, Auflösung (falls relevant) | Reproduzierbarkeit |

`[INFERENZ]` Pflicht: `wire/` **muss** die unveränderten Bytes enthalten. Ohne Byte-Ebene lässt sich später nicht beweisen, ob der Prefix identisch war — und die Cache-Frage ist genau eine Prefix-Frage.

### 5.4 Benchmark-Design (Kontrollvariablen nach D4)

D4 verlangt: „Modell, Route, Cache, Aufgaben kontrolliert und dokumentiert."

| Variable | Kontrollstrategie |
|---|---|
| Modell | fest per `requested_model` **und** per `resolved_model` protokollieren (Fallback darf nicht unbemerkt wechseln) |
| Provider-Route | `X-Manifest-Provider` protokollieren; **Runs mit `fallback_index > 0` getrennt auswerten** |
| Tier | `X-Manifest-Tier` protokollieren; keine Mischung verschiedener Tiers in einer Arm-Statistik |
| Cache | `prefix_hash` je Run; Cache-Effekte über **identische `prefix_hash`-Folgen** messen, nie über gemischte Präfixe |
| Aufgabe | identische Prompt-/Task-Dateien (Version im `config.json`), identische `tools[]` |
| Stream/Non-Stream | getrennte Arme (Stream beeinflusst Latenz, nicht Tokenzahl) |
| Wiederholungen | ≥ N Iterationen pro Arm, same seed; `n` im `manifest.json` |

### 5.5 Verfügbarkeit des Substrats heute

`[MESSUNG]` `C:/MCO` enthält nur `README.md` und `docs/`; **keine** `package.json`, kein `mco-benchmarks`-Modul, kein Test-Runner, kein Mock.
`[MESSUNG]` Verfügbar: Node **v24.18.0** (`C:/Program Files/nodejs`), Python 3.12.10/3.13.6, `git`. **Nicht** verfügbar: `tsx`, `ts-node`; keine npm-Installation erlaubt (D5/Constraint).
`[INFERENZ]` Der Mock-Harness ist daher in **reinem Node 24 ohne zusätzliche Abhängigkeiten** zu schreiben (`node:http`, `node:test`, `node:crypto`, `node:fs`) — das ist auch ohne `npm install` lauffähig, weil Node-Builtins keine Installation brauchen.

---

## 6. Was ein Mensch beibringen muss

| # | Bedarf | Warum | Blockiert |
|---|---|---|---|
| M1 | **Zugriff auf die Abo-Rechnungen** (ChatGPT, Claude, MiniMax, OpenCode Go, Ollama Cloud) für den Benchmark-Zeitraum | einzige Quelle für `actual`; `[INFERENZ]` bei Flatrate gibt es sonst keine | das ≥ 15 %-Ziel **vollständig** |
| M2 | **Verbindliche Preislisten** je Provider+Modell, mit Versionsstand | ohne sie kein `calculated`; Manifest holt sie remote (`models-dev-sync.service.ts:154`) | `actual`-Ersatz, Vergleichbarkeit |
| M3 | **Route-Pinning** (feste Modell-/Tier-Zuordnung je Arm, Fallback aus) | sonst ist `fallback_index=2` (gemessen) die Ursache jeder Ergebnisdifferenz | jede Aussage über Modellqualität |
| M4 | **Einsicht in die Gateway-Datenbank** (oder ein redigierter Export von `requests` + `agent_messages` + `recording_key`) | einzige Quelle für `routing_tier`, `fallback_index`, `auth_type`, `cost_usd` pro Attempt; lokal nicht abfragbar (`01-environment.md:51,104`) | Route-/Fallback-Auswertung |
| M5 | **Einwilligung/Kennung, ob der Gateway-Aufzeichnung (`REQUEST_RECORDING_*`) beigewohnt werden darf** | die Aufzeichnung enthält Request-Bodies (potenziell Secrets) | Nutzung der Aufzeichnungen als Benchmark-Quelle |
| M6 | **Qualitätsmaßstab** (Task-Suite + Pass-Fail-Kriterium) | D4: „ohne nachgewiesene Qualitätsverschlechterung" | die *gemeinsame* Bedingung des Ziels |
| M7 | **Zeitfenster-/Wiederholungsdesign** (Anzahl Runs, Dauer, Vergleichszeitraum) | Flatrate: eine Reduktion *innerhalb* eines Abrechnungszeitraums ist die einzige beobachtbare Ersparnis | statistische Belastbarkeit |

### 6.1 Was **ohne** Menschen-Zulieferung messbar ist

`[INFERENZ]` Offline, sofort, ohne Gateway-Kontakt:

1. **Token- und Cache-Zählung** über den Mock-Harness (§5) — vollständig, mit Prefix-Hash.
2. **Determinismus der Kompression**: gleicher Input → identische Bytes → Prefix-Stabilität. Das ist der Kernmechanismus hinter Cache-Hit-Erhaltung und vollständig offline prüfbar.
3. **Byte-Identität der Wire-Payload** unter Kompression (tools[], system, messages, thinking-Signaturen, `tool_call_id`-Paarung) — prüfbar gegen Fixtures.
4. **SSE-Konformität** (Eventreihenfolge, kumulative Usage, `[DONE]`/`message_stop`) — prüfbar gegen Fixtures.
5. **Cache-Hit-Verhalten des Mock** (prefix-exakt, per Session) — der Mock kann die Semantik aus §2.6 nachstellen.
6. **Vergleich des Token-Verbrauchs A (unkomprimiert) vs. B (komprimiert)** → Token-Einsparung. Das ist eine **Token**-Einsparung, **keine** Kosteneinsparung.
7. **Qualitätsvergleich** gegen eine lokale Referenzsuite — ohne LLM-Judge, per deterministischem Assert oder durch den Menschen.

`[INFERENZ]` Und über die bereits lokal vorhandene OMP-Historie: 202 reale Manifest-Calls mit `input=310268`, `output=141554`, `cacheRead=4302598`, Kosten 0 — als **historische Referenzreihe** für die Größenordnung des Token-/Cache-Volumens, ausdrücklich **nicht** als Kostenbasis.

### 6.2 Was **ohne** Menschen-Zulieferung **nicht** messbar ist

- Jede Aussage der Form „MCO spart X % Kosten".
- Jede Aussage der Form „Route A ist billiger als Route B" unter Flatrate (beide kosten dieselbe Pauschale).
- Jede Aussage über die *Qualität* produktiver Modelle ohne M6/M7.

---

## 7. Unbelegbare Behauptungen

Die folgenden Aussagen sind **mit der heutigen Evidenz nicht belegbar** und dürfen in keinem Folgedokument erscheinen:

| Unzulässige Aussage | Warum unzulässig | Beleg |
|---|---|---|
| „MCO senkt die Kosten um ≥ 15 %" | Es existiert kein Benchmark und keine Rechnung. Das Ziel ist per D4 ein Ziel, kein Ergebnis. | `docs/planning/decision-intake.md:21` („Ziel, nicht beobachtetes Ergebnis") |
| „Die Gateway-Nutzung kostet $X" | `cost_usd` ist für 91/92 Modelle strukturell 0; 0 ist Flatrate, nicht kostenlos. | `[QUELLE]` `cost-calculator.ts:164-169`; `[MESSUNG]` `01-environment.md:16` |
| „Manifest misst Kosten korrekt" | Manifest misst Kosten nur für API-Key-Provider und OpenCode Go; die Abo-Pfade sind Null. | `[QUELLE]` `cost-calculator.ts:159-213`, `opencode-go-catalog.service.ts:34` |
| „Cache-Hits sparen bei Claude/ChatGPT/MiniMax Geld" | Anthropic-Subscription unterstützt kein Prompt-Caching; Flatrate-Pauschale ändert sich nicht. | `[QUELLE]` `docs/providers/subscription-based-providers.md:44` |
| „Der Tokenverbrauch ist um X % gesunken" | Ohne identische Task-Suite, kontrollierte Route und ≥ N Iterationen nicht belegbar; die lokale OMP-Historie ist keine Arm-Vergleichung. | `[MESSUNG]` §1.1; §5.4 |
| „Kosten pro 1 Mio. Token für Modell M" | Für die hier genutzten Abo-Provider existiert keine anwendbare Preisliste; 84/92 Modelle melden 0/0. | `[MESSUNG]` `01-environment.md:16,89`; `[QUELLE]` `model-pricing-cache.service.ts:160-214` |
| „Ersparnis durch Verlagerung auf ein anderes Modell" | Bei Flatrate ist die Route nicht die Kostenquelle; die Ersparnis ist nicht beweisbar. | `[QUELLE]` `cost-calculator.ts:148-150` |
| „Die X-Manifest-Header belegen die Route des Runs" | Sie belegen sie **pro Response**; OMP persistiert Header nicht (kein Header-Hook), und ohne `x-session-key` ist die Zuordnung loses Material. | `[QUELLE]` `proxy-response-handler.ts:168-186`; `03-integration-surfaces.md:153` |
| „Das Gateway liefert uns historische Kosten" | Der Harness-Key wird auf `/api/v1/*` mit 401 abgewiesen; SSH ist verweigert. | `[MESSUNG]` `01-environment.md:51,104` |
| „Es existieren lokale Abrechnungsdaten" | Vollscan ohne Treffer; die einzigen lokalen Kostenwerte stammen aus Agenten-Telemetrie und sind 0 (manifest) bzw. betreffen `typesafe`. | §3 |
| „4.302.598 Cache-Tokens wurden eingespart" | Das ist eine **absolute** historische Summe aus 202 gemischten Requests ohne Vergleichsarm — keine Einsparung. | `[MESSUNG]` §1.1 |
| „Der OpenCode-Go-Preis ist die tatsächliche Abrechnung" | Er ist ein aus den Docs abgeleiteter Wert (`12 USD / Requests-per-5h`), nicht eine gemessene Rechnung → `calculated`. | `[QUELLE]` `opencode-go-catalog.service.ts:11-15, 26-34` |
| „Die 92 Modelle kosten nichts" | `cost.input=0` heißt: kein Abo-Preis hinterlegt. Nicht: gratis. | `[QUELLE]` `cost-calculator.ts:148-150, 156-157` |

---

## 8. Quellen

### 8.1 Manifest-Quellklon (read-only, `C:/Users/researcher/AppData/Local/Temp/mnfst`, HEAD `394d9a9`, `origin github.com/mnfst/manifest`)

| Datei:Zeile | Verwendet für |
|---|---|
| `packages/backend/src/common/utils/cost-calculator.ts:132-137` | `MAX_RECORDABLE_COST_USD`, `isRecordableReportedCost` |
| `packages/backend/src/common/utils/cost-calculator.ts:139-157` | dokumentierte Quellenhierarchie des Kostenvorhabens |
| `packages/backend/src/common/utils/cost-calculator.ts:159-213` | `computeTokenCost` — Stufen (1)–(4), Cache-Arithmetik, Zeit-Tiers |
| `packages/backend/src/common/utils/cost-calculator.ts:88-120` | `tierCovers`, `resolveTimeTier` |
| `packages/backend/src/routing/proxy/proxy-message-recorder.ts:481-536` | Copilot-Key-Preisliste, Long-Context-Pricing |
| `packages/backend/src/routing/proxy/proxy-message-recorder.ts:538-574` | `computeCost` — `isSubscription`, `isLocalProvider`, `reportedCostUsd` |
| `packages/backend/src/routing/proxy/proxy-message-recorder.ts:582-626` | `persistRequest` — Upsert-Semantik der Request-Zeile |
| `packages/backend/src/routing/proxy/proxy-message-recorder.ts:1456-1466` | `perRequestSubscriptionCost` — nur `opencode-go` |
| `packages/backend/src/routing/proxy/stream-writer.ts:25-31` | `StreamUsage`-Definition |
| `packages/backend/src/routing/proxy/stream-writer.ts:88-179` | `parseUsageObject` — Cache-Feld-Fallback-Ketten |
| `packages/backend/src/routing/proxy/stream-writer.ts:181-194` | `readReportedCostUsd` — `usage.cost`, `cost_details.upstream_inference_cost` |
| `packages/backend/src/routing/proxy/proxy-response-handler.ts:168-186` | `buildMetaHeaders` — alle `X-Manifest-*` |
| `packages/backend/src/routing/proxy/proxy-response-handler.ts:410` | `X-Manifest-Fallback-Exhausted` |
| `packages/backend/src/routing/proxy/proxy-fallback.service.ts:203-296` | Fallback-Ketten-Iteration, `fallback_index` |
| `packages/backend/src/routing/proxy/proxy.controller.ts:249-253` | `x-session-key`-Auswertung, `requestId = uuid()` |
| `packages/backend/src/routing/proxy/anthropic-adapter.ts:36-37` | `CACHE`, `MAX_CACHE_CONTROL_BLOCKS = 4` |
| `packages/backend/src/routing/proxy/anthropic-adapter.ts:88-137` | 1-h-Erkennung, `applyAnthropicAutomaticCacheControl`, `applyAnthropicLastMessageCacheControl` |
| `packages/backend/src/routing/proxy/anthropic-messages-adapter.ts:331-370` | `toAnthropicUsage` — Anthropic-`usage`-Form |
| `packages/backend/src/routing/proxy/anthropic-messages-adapter.ts:704-765` | `message_start`/`message_delta`/`message_stop` |
| `packages/backend/src/routing/proxy/cache-injection.ts:1-71` | OpenAI/OpenRouter-`cache_control`-Injektion |
| `packages/backend/src/entities/request.entity.ts:13-107` | `requests`-Tabelle, alle Spalten |
| `packages/backend/src/entities/agent-message.entity.ts:5-178` | `agent_messages`-Tabelle, alle Spalten |
| `packages/backend/src/entities/tier-assignment.entity.ts:5-33` | `tier_assignments` |
| `packages/backend/src/entities/header-tier.entity.ts` | `header_tiers` |
| `packages/backend/src/entities/agent-usage-daily.entity.ts:4-37` | Rollup-Tabelle |
| `packages/backend/src/entities/tenant-request-usage.entity.ts:4-18` | Request-Fenster-Tabelle |
| `packages/backend/src/model-prices/model-pricing-cache.service.ts:59-218` | Katalogstruktur, `providerScoped`, Cron-Reload, Zero-Pricing-Schutz |
| `packages/backend/src/model-prices/model-pricing-cache.service.ts:233-243` | `getByModel` mit Provider-Scoping |
| `packages/backend/src/model-discovery/opencode-go-catalog.service.ts:1-34, 136-169` | `OPENCODE_GO_BUDGET_5H_USD`, `resolveCostPerRequest` |
| `packages/backend/src/database/models-dev-sync.service.ts:154` | `https://models.dev/api.json` |
| `packages/backend/src/database/pricing-sync.service.ts:29` | `https://openrouter.ai/api/v1/models` |
| `packages/backend/src/analytics/controllers/costs.controller.ts:12-48` | `GET /api/v1/costs` |
| `packages/backend/src/analytics/controllers/messages.controller.ts:39-84` | `GET /api/v1/messages`, `/filter-options`, `/:id/details` |
| `packages/backend/src/analytics/controllers/tokens.controller.ts:22` | `GET /api/v1/tokens` |
| `packages/backend/src/analytics/controllers/overview.controller.ts:164-261` | Per-Model-/Per-Provider-Kostenzeitreihen |
| `packages/backend/src/analytics/controllers/agent-analytics.controller.ts:24-38` | `GET /api/v1/agents/usage`, `/agents/costs` |
| `packages/backend/src/analytics/services/messages-query.service.ts:568-620` | Request-Aggregation inkl. Token-/Cache-/Kosten-SUMs |
| `packages/backend/src/config/app.config.ts:62-75` | `REQUEST_RECORDING_*`-Konfiguration |
| `packages/shared/src/tiers.ts:4-21` | Tier-Slots und -Labels |

### 8.2 Lokale Messungen (2026-11-10)

| Kommando / Ort | Ergebnis |
|---|---|
| `Get-ChildItem Env:` (Filter Provider-Namen) | nur `MANIFEST_API_KEY` (49 Zeichen, endet `SYN1`), `OLLAMA_HOST=127.0.0.1:11434`, `OLLAMA_KV_CACHE_TYPE`, `OLLAMA_FLASH_ATTENTION`, `CLAUDECODE=1` |
| Vollscan `C:/Users/researcher` nach `*usage*.csv`, `*billing*`, `*invoice*`, `*spend*`, `*cost*` | 64 Treffer, **kein** Provider-Abrechnungsartefakt |
| `dir` der Provider-Client-Verzeichnisse | `.anthropic`, `.openai`, `.minimax`, `.opencode` **existieren nicht** |
| `where.exe ccusage`; `pip list \| grep -iE 'cost\|spend\|usage\|token\|billing'` | beide leer |
| `~/.omp/agent/agent.db` → SQLite | Tabellen `model_usage`, `usage_history`(0), `model_perf`(3), `client_usage`(0, Schema mit `cost_usd`), `command_usage`(7) |
| `~/.omp/agent/agent.db` → `model_perf` | `manifest/auto`: 197 Samples, `output_tokens=128022.08`, `gen_ms=1262048.59`, `ttft_ms=660405.73`; `ollama-cloud/deepseek-v4.1-flash`: 197 Samples |
| `~/.omp/agent/sessions/**/*.jsonl` (155 Dateien) | 202 manifest-Einträge: `input=310268`, `output=141554`, `cacheRead=4302598`, `cacheWrite=0`, **Kosten=0**; 3 Zeilen mit Kosten betreffen `typesafe/jev-1.14.0` |
| `~/.omp/agent/sessions` → `usage`-Form | `{input, output, cacheRead, cacheWrite, totalTokens, cost:{input,output,cacheRead,cacheWrite,total}}` — exakt das benötigte Schema |
| `~/.codex/logs_2.sqlite` | Tabelle `logs` mit Spalten `id, ts, ts_nanos, level, target, feedback_log_body, module_path, file, line, thread_id, process_uuid, estimated_bytes` — **keine** Token-/Kostenspalten |
| `~/.codex/state_5.sqlite` | Tabellen `threads`, `projects`, … — **keine** Kosten-/Usage-Tabelle |
| `C:/MCO` | nur `README.md` + `docs/`; keine `package.json`, kein `mco-benchmarks`, kein Test-Runner |
| `node --version` / `npm --version` | v24.18.0 / 12.0.2; `tsx`/`ts-node` nicht installiert |
| `git log --oneline -5` in `C:/MCO` | `bd7391d docs(research): …`, `089cc9f first commit`, Branch `main` |

### 8.3 Bereits existierende MCO-Dokumente (gelesen, nicht verändert)

`docs/research/01-environment.md` · `02-headroom-fermat.md` · `03-integration-surfaces.md` · `04-cross-platform.md` · `docs/planning/decision-intake.md`

### 8.4 Nicht herangezogen (bewusst)

`[MESSUNG]` Der `openai`-Python-SDK (Python 3.13) enthält `openai/resources/admin/organization/usage.py` (`/organization/usage/completions`) und `admin_api_key` (`openai/_client.py:107,156`, aus `OPENAI_ADMIN_KEY`). **Nicht aufgerufen** — Org-Admin-Key + kostenpflichtiger Org-Endpunkt, und D5/Constraint verbieten jeden authentifizierten Provider-Aufruf. Dient hier nur als Beleg dafür, dass ein *lokaler* Org-Kostenleser existieren *würde*, aber ohne Berechtigung/ohne zulässigen Call nutzlos ist.

---

## 9. Offene Punkte für die Koordination

1. **M4 (Gateway-Export)** ist die einzige Route, auf der `routing_tier`, `fallback_index` und `auth_type` je Attempt verfügbar werden. Ein redigierter Export (`requests` + `agent_messages`, ohne `request_headers`/`request_params`) wäre ausreichend und wäre kein Key-Zugriffsantrag.
2. **M2 (Preislisten)** ist eine Datei, keine Freigabe: eine versionierte Preisliste je Provider+Modell genügt für `calculated`.
3. `[INFERENZ]` Für den MVP ist die **Reihenfolge `token → cache → route → cost`** tragfähig: Token- und Cache-Effekte sind offline vollständig messbar und bilden die physikalische Grundlage jeder späteren Kostenaussage. Kosten selbst ist der letzte, am schwächsten belegbare Schritt.
4. `[INFERENZ]` Der Mock-Provider sollte `usage.cost` **abschaltbar** machen: solange der Mock Kosten meldet, wäre eine `actual`-Behauptung im Mock trivial — aber wertlos, weil sie nicht gegen eine Rechnung abgeglichen ist. Der Mock darf nur `calculated`/`estimated` erzeugen, nie `actual`.
