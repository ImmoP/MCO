# 03 — Integration Surfaces for an MCO Layer Between Coding Agents and Manifest

Research date: **2026-11-10**. Host: Windows 11 x64, Node **v24.18.0**, Python 3.12.10.
Every claim below is either (a) quoted from an installed package / official doc with a path+line or URL, or (b) labelled `[MEASURED]` from an experiment run on this machine during this study, or (c) labelled `[INFERENCE]`.

Candidate architectures under comparison:

1. **Native extension** — an OMP/Pi extension in-process in the agent.
2. **Local proxy** — a localhost HTTP server speaking OpenAI `/v1/chat/completions`, OpenAI `/v1/responses`, and Anthropic `/v1/messages`, with the agent pointed at it via `baseUrl`.
3. **Hybrid** — proxy for transport/fan-out plus a thin extension for what the wire cannot express.

---

## 0. Executive summary (decisive facts)

1. **Both agents expose a payload-rewrite hook that provably reaches the provider request.** `[MEASURED]` An OMP extension returning `{...payload, temperature: 0.42}` from `before_provider_request` produced `temperature: 0.42` on the captured wire body; a Pi extension doing the same produced `temperature: 0.37`.
2. **Both agents expose tool-result mutation, and it is the cheapest, most targeted lever.** `[MEASURED]` Pi `tool_result` rewrites reached the provider body (`pi-tr` markers) *and* were persisted into the session JSONL; OMP `tool_result` rewrites likewise reached the wire (`omp-tr` markers).
3. **Context is assembled inside the agent, not at the gateway.** The gateway receives an already-flattened `messages[]`/`input[]` array. Therefore only the agent can tell "this is the 3rd `read` of the same file" or "this is a `grep` dump". `[INFERENCE, strongly supported by §2]`
4. **Manifest is genuinely dual-surface and dual-capable.** `POST /v1/chat/completions`, `/v1/responses`, and `/v1/messages` all exist on one port; the same key works on all three. `[MEASURED: 401-vs-404 probing on 100.64.0.10:2099]`
5. **Prompt caching on the OpenAI-shaped path survives a proxy hop, but cache is prefix-exact and per-session.** `[MEASURED]` Four identical 11,241-token calls with no session header returned `cached_tokens: 11112` on all four; appending a turn still hit (`11112`); editing the *system* text produced `cached_tokens: 0`.
6. **Neither agent sends a prompt-cache/session key on the wire by default.** `[MEASURED]` Captured OMP and Pi requests had no `x-session-key`, `session_id`, `prompt_cache_key`, or `x-session-affinity`. This is a fixable gap, and a *local proxy can close it* without touching the agent.
7. **Anthropic-native caching is injected by Manifest itself and would be double-managed by a naive proxy.** Manifest calls `applyAnthropicAutomaticCacheControl` / `applyAnthropicLastMessageCacheControl` and refuses to add its own breakpoints when the caller already used a 1-hour TTL. `[SOURCE: mnfst/llm-gateway provider-client.ts:803-806, anthropic-adapter.ts:109-135]`
8. **A transparent proxy is ~40 lines and costs ~0 measurable latency.** `[MEASURED]` Medians: direct 799.8 ms vs proxied 625.5 ms across 4 interleaved calls (noise dominates; no systematic penalty).
9. **Unknown tool calls degrade gracefully in both agents.** `[MEASURED]` Both returned `Tool mco_expand not found` as a synthetic tool result rather than erroring — so a proxy *can* invent a tool the agent has never heard of, at the cost of a wasted turn.
10. **Streaming is where a proxy hurts most.** Manifest explicitly disables gzip for `text/event-stream` because buffering "delays every token and destroys time-to-first-token". `[SOURCE: compression-filter.ts:12-20]` Any MCO proxy must copy that discipline exactly.

---

## 1. Installed surfaces on this machine

### 1.1 OMP (Oh My Pi)

| Item | Value |
| - | - |
| Binary | `C:\Users\researcher\AppData\Local\omp\omp.exe` (250 MB single binary) |
| Version | `omp v18.18.6` `[MEASURED: omp.exe --help]` |
| Config root | `C:\Users\researcher\.omp\agent\` (`config.yml`, `models.yml`, `agent.db`, `sessions/`) |
| Agent-dir override | `PI_CODING_AGENT_DIR` — "Full agent-directory override for the default profile only" (`omp://environment-variables.md:593`) |
| Extension discovery | `<cwd>/.omp/extensions`, `<agentDir>/extensions/`, plus `settings.json#extensions` (`omp://extension-loading.md:33-40`) |
| Hooks discovery | `<cwd>/.omp/hooks/{pre,post}/*.{ts,js}`, `<agentDir>/hooks/{pre,post}/*.{ts,js}` (`omp://hooks.md:63-70`) |
| Current provider | `manifest` → `http://100.64.0.10:2100/v1`, api `openai-completions`, `apiKey: MANIFEST_API_KEY` (`~/.omp/agent/models.yml:1-9`) |
| Default model | `manifest/auto` (`~/.omp/agent/config.yml:2`) |

**Note the actual topology:** OMP talks to a **second hop** on `:2100` that identifies itself as `{"status": "ok", "service": "omp-effort-router", "upstream": "http://100.64.0.10:2099"}` `[MEASURED]`. That hop is a hand-rolled Python/aiohttp proxy (`Server: Python/3.12 aiohttp/3.14.3` response header) which adds `X-Manifest-Confidence` and forwards `X-Manifest-*` headers. So a local sidecar proxy is **already a proven pattern in this deployment**, not a hypothetical. `[MEASURED]`

### 1.2 Pi (pi-coding-agent)

| Item | Value |
| - | - |
| Package | `C:\Users\researcher\AppData\Roaming\npm\node_modules\@earendil-works\pi-coding-agent` |
| Version | `0.85.1` (`package.json`) |
| CLI | `dist/bundle/cli.js` |
| Config root | `C:\Users\researcher\.pi\agent\` |
| Agent-dir override | `PI_CODING_AGENT_DIR` (`docs/environment-variables.md:81`) |
| Extension discovery | `~/.pi/agent/extensions/*.ts`, `*/index.ts`, `.pi/extensions/*` (`docs/extensions.md:109-135`) |
| Current provider | `manifest` → `http://localhost:2099/v1`, api `openai-completions`, `authHeader: true` (`~/.pi/agent/models.json`) |
| Default model | `manifest/auto` (`~/.pi/agent/settings.json`) |
| Installed 3rd-party ext | `git:github.com/DietrichGebert/ponytail` (a real extension package, proves the plugin path works) |

### 1.3 Manifest

| Item | Value |
| - | - |
| Dashboard / API | `http://100.64.0.10:2099` (self-hosted; `http://localhost:2099` is the documented default) |
| Repo | `github.com/mnfst/llm-gateway`, MIT, 7,628 stars `[MEASURED: GitHub API]` |
| Models reachable | 92 ids incl. `auto`, `openai/*-subscription`, `anthropic/*-subscription`, `opencode-go/*`, `minimax/*`, `ollama-cloud/*` `[MEASURED: GET /v1/models]` |
| Local config | **No local Manifest install or config dir is present**; only the remote instance. `[MEASURED: no ~/.manifest, no %LOCALAPPDATA%\manifest, no npm package]` |

---

## 2. Where context actually gets assembled

This is the single most important structural fact for the architecture decision.

`[MEASURED]` Capturing every byte OMP and Pi send, the request shape is always:

- **OMP** (system+user turn, 12 tools): top-level keys `model, messages, stream, stream_options, store, tools, max_completion_tokens`, sometimes `temperature` and `reasoning_effort`. System message **14,117 bytes** of a **17,843-byte** request; tool schemas **3,272 bytes**.
- **Pi**: same key set minus `temperature`. System message contains the full tool catalog as prose ("Available tools:\n- read: …") plus a `Working directory` line.

Conclusions:

1. The gateway (and any proxy in front of it) sees a **flat array of messages**. It sees *no* tool identity, no `toolCallId` provenance beyond what the agent chose to serialize, no notion of "this came from `read` versus `grep`", and no session identity unless the agent volunteers a header.
2. On the OpenAI-compatible wire, tool outputs *are* legible — `role: "tool"` with `tool_call_id` and a leading name in `tool_calls[].function.name` — so a *stateful* proxy could correlate. But correlation requires the proxy to keep per-conversation state keyed on something it must guess (system-prompt hash). `[INFERENCE]`
3. On the **Anthropic** surface, `tool_result` blocks are nested inside `user` messages and carry `tool_use_id` but *not* the tool name. A proxy would have to build a `tool_use_id → name` map from earlier assistant turns. `[INFERENCE, from the Messages schema; see §3.3]`
4. OMP's own docs are explicit that the persisted record is the truth and the wire is derived: "`context` — receives conversation messages and may return `{ messages }`; replacements chain **without rewriting persisted history**" (`omp://extensions.md:546`). Pi's `tool_result` *does* persist (§4.1). This asymmetry matters for "restore originals on demand".

---

## 3. Protocol facts that constrain any intercepting layer

### 3.1 Anthropic prompt caching

Source: `https://platform.claude.com/docs/en/build-with-claude/prompt-caching` (accessed 2026-11-10).

- Cache keys on the **prefix**, ordered `tools → system → messages`. "Modifying tool definitions (names, descriptions, parameters) invalidates the entire cache" (line ~679). Consequence: **MCO must never touch `tools[]`** or it nukes every downstream cache level.
- Two modes: **automatic** (`cache_control` at request top level; breakpoint moves to the last cacheable block) and **explicit** (per-block markers). Max **4** breakpoint slots; a 5th returns 400. (lines 539-545)
- TTL: **5 min** default, **1 h** optional at 2× base input price. "The lifetime is measured from the start of the request that writes or reads the cache entry … Time spent generating a response counts against the lifetime."
- "A `cache_control` with a different TTL returns a 400" when combined with automatic caching — so mixing 5m and 1h markers in one request is an error in some combinations.
- **Lookback window is 20 blocks.** "If a growing conversation pushes your breakpoint 20 or more blocks past the last write, the lookback window misses it." (line 574) — this is the real reason naive "compress everything" schemes silently destroy cache hit rates.
- **Invalidation table** (line ~676): changing `tool_choice` invalidates messages; adding/removing **images anywhere** invalidates messages; changing thinking/effort invalidates messages (and sometimes tools/system); dropping a thinking block invalidates from that block forward.
- Minimum cacheable length is **512–4096 tokens depending on model**; below it, requests are "processed without caching, and no error is returned." Consequence: a small tool result rewrite may look free but silently drops you below the minimum.
- Cost multipliers (line ~300): 5m write **1.25×**, 1h write **2×**, read **0.1×** base input (0.05× on Opus 5.5 / Sonnet 5.5, 0.025× on Fable/Mythos 5.x).

### 3.2 OpenAI prompt caching

Source: `https://developers.openai.com/api/docs/guides/prompt-caching` (accessed 2026-11-10).

- On by default for supported models. Requires the **entire rendered prefix** to match. "If content or a relevant setting changes before a breakpoint, the prefix after that change cannot match."
- Settings that move the prefix: `model`, `tools`, `parallel_tool_calls`, `text.format`, `reasoning.effort`, `text.verbosity`, `context_management`.
- GPT-5.6+: **1,024 visible input tokens** minimum; writes cost **1.25×** (30 m) or **2.5×** (12 h); reads **0.1×** (0.05× on GPT-6.1 Sol/Terra). Up to **four** cache writes per request.
- Earlier models: implicit breakpoints at model-dependent intervals; `prompt_cache_key` steers routing.
- Explicitly called out: "Summarization, compaction, or context truncation can change the prefix and reset cache reuse."

### 3.3 SSE streaming + tool-call pairing

Anthropic SSE (`https://platform.claude.com/docs/en/build-with-claude/streaming`, accessed 2026-11-10):

- Event flow is strict: `message_start` → per-block `content_block_start` / `content_block_delta`* / `content_block_stop` → `message_delta`* → `message_stop`.
- `ping` events may appear anywhere; `error` events may appear mid-stream; "new event types may be added, and your code should handle unknown event types gracefully."
- Token counts in `message_delta.usage` are **cumulative**.
- Thinking content arrives as `thinking_delta` plus a `signature_delta`; **signatures must round-trip** or replay fails.

Tool-result constraints (`.../tool-use/handle-tool-calls`, accessed 2026-11-10, lines 80-84):

- "Tool result blocks must **immediately follow** their corresponding tool use blocks in the message history. You cannot include any messages between the assistant's tool use message and the user's tool result message."
- "In the user message containing tool results, the `tool_result` blocks must come **FIRST** in the content array. Any text must come **AFTER** all tool results."
- If a server tool has no result yet, the user message must contain **only** `tool_result` blocks.
- Error text: "tool_use ids were found without tool_result blocks immediately after".

**What a transparent proxy must preserve:** byte-identical `tools[]`; block ordering; `tool_use_id` ↔ `tool_call_id` 1:1 pairing and adjacency; signed thinking blocks; `message_delta` cumulative usage; `content_block` `index` continuity; and `[DONE]` / `message_stop` terminators.

Manifest already normalizes some of this — `anthropic-messages-adapter.ts:12-16` sanitizes tool ids because "Anthropic rejects tool_use ids outside `^[a-zA-Z0-9_-]+$`, but non-Anthropic upstreams mint ids like `Edit:0`; passing one through poisons the client's history". A proxy that rewrites ids would have to coordinate with that.

---

## 4. What each architecture can observe and modify

### 4.1 Native extension — OMP

Source: `omp://extensions.md`; all hooks below were exercised in-process.

| Hook | Can it change what reaches the model? | Evidence |
| - | - | - |
| `before_provider_request` | **Yes — replace whole provider payload.** "receives `{ payload }`; return the replacement payload itself (not `{ payload }`). Handlers chain." (line 544) | `[MEASURED]` temperature 0.42 on wire |
| `context` | **Yes — replace `messages` per LLM call.** "replacements chain without rewriting persisted history" (line 546) | `[MEASURED]` `[mco-compressed NB]` markers on wire, up to 18 in one request |
| `tool_result` | **Yes — patch content/details/isError** (line 611) | `[MEASURED]` `omp-tr` on wire |
| `tool_call` | **Yes — block, revise execution input, inject `additionalContext`** (line 610) | doc |
| `after_provider_response` | **No** — notification before body consumption (line 545) | doc |
| `assistant_message` | **Yes — replace assistant text before history/persistence** (OMP-only) | doc |
| `session.compacting` | **Yes — customize summmarizer context/prompt** | doc |
| `cache_warming_decision` | **Yes — veto cache warming** | doc, line 549 |

**Crucial limitation for OMP:** no `before_provider_headers` equivalent appears in the doc's event list. `[MEASURED]` A probe extension registering `pi.on("before_provider_headers", …)` never fired and the header never appeared on the wire, while the same file's presence did not break the session. So **OMP cannot inject `x-session-key` from an extension** — that channel is closed, and the proxy becomes the only way to add a cache/session header for OMP. `[MEASURED]` (Also note: OMP docs never mention `x-session-key` at all.)

**OMP can already do context reduction without MCO** — it ships `tools.artifactSpillThreshold` (50 KB), `artifactHeadBytes`/`TailBytes` (20 KB each), `read.summarize.*`, `shellMinimizer.*`, and a "Shaping" experiment that rewrites model-facing tool results (`omp://settings.md:640-643, 1087-1091`). Any MCO value proposition must beat these, not merely duplicate them.

### 4.2 Native extension — Pi

Source: `docs/extensions.md` in the installed package.

| Hook | Effect | Evidence |
| - | - | - |
| `before_provider_request` | Replaces payload; "Fired after the provider-specific payload is built, right before the request is sent." (line 707) | `[MEASURED]` temperature 0.37 on wire |
| `before_provider_headers` | **Add/override/remove request headers** (line 687-700) | `[MEASURED]` `x-session-key: pi-probe-session` on wire |
| `context` | Replace `messages` per LLM call (line 675-685) | `[MEASURED]` |
| `tool_result` | "Can modify result" (line 844); middleware-patches `content`/`details`/`isError`/`usage` | `[MEASURED]` — reached wire *and* persisted to session JSONL |
| `after_provider_response` | Notification only (line 724) | doc |
| `registerProvider` / `streamSimple` | **Full custom transport**, incl. non-HTTP | doc (1738-1861) |
| `registerTool` | Adds an LLM-visible tool; override built-ins by name | `[MEASURED]` `mco_expand` appeared in `tools[]` on the wire |

Pi is strictly **more capable** than OMP here: it has the header hook, a documented custom-stream API, and `tool_result` mutation that persists. Pi also exposes `pi.registerProvider("anthropic", { baseUrl: "https://proxy.example.com" })` — i.e. a proxy can be injected *by an extension*, without editing `models.json`.

### 4.3 Local HTTP proxy

What it can do that extensions cannot:

- **Add headers no extension exposes** (OMP's missing header hook).
- **Serve multiple agents from one instance** and apply one policy (this is the whole point of a gateway-shaped MCO).
- **Own retry/fallback/cancellation** independent of the agent's `retry.*` policy.
- **Persist a canonical transcript** the agent does not know about.
- **Rewrite the wire model id** (route "auto" to a cheap model for compression subtasks, then back).

What it structurally cannot do:

- **Know tool provenance** without stateful inference from `tool_call_id` maps (§2).
- **See the persisted session**, so "restore the original" needs its own store.
- **Distinguish a user paste from a tool dump** when both are `role: "user"` text.
- **Survive being bypassed** — an agent configured with a direct `baseUrl` silently skips MCO.

`[MEASURED]` End-to-end proof of the proxy shape: a 40-line Node server forwarding to `:2099` with an injected `Authorization` and `x-session-key` streamed a real tool call (`finish_reason: tool_calls`, `tool_calls[0].function.name: "bash"`) and a real Anthropic-surface SSE stream (`message_start` → deltas → `message_stop`) unchanged, and both `cached_tokens: 11112` and `0` were observable straight from `usage`.

---

## 5. Windows/macOS/Linux + Node feasibility

| Concern | Finding |
| - | - |
| Listening on localhost | `[MEASURED]` `http.createServer().listen(0,'127.0.0.1')` works; agent `baseUrl` accepts `http://127.0.0.1:<port>/v1` in both `models.yml` and `models.json`. |
| HTTP/SSE passthrough | `[MEASURED]` Node 24 `fetch` + `response.body.getReader()` streams chunk-by-chunk; first byte at 1,292 ms vs upstream TTFB 1,289 ms. |
| Compression pitfall | **Must not gzip SSE.** Manifest's own code disables it: "`text/event-stream` must NEVER be gzip-buffered … destroys time-to-first-token" (`compression-filter.ts:12-20`). |
| TLS / certs | Not needed for loopback plaintext. Needed only if MCO terminates TLS in front of a remote Manifest; then `NODE_EXTRA_CA_CERTS` (documented in `omp --help`) and OMP's `CLAUDE_CODE_CLIENT_CERT`/`KEY` mTLS vars are the existing escape hatches. `[INFERENCE]` |
| Auth injection | `[MEASURED]` Proxy adding `Authorization: Bearer <key>` works; neither agent needs to hold the Manifest key, which is a real benefit. Note Manifest rejects a **missing** header with `M001` and a **non-`mnfst_`** key with `M003`. |
| Timeouts / cancellation | `[MEASURED]` Client abort did **not** propagate: after `curl` was killed at 500 ms the upstream request continued to completion. Node's `fetch` needs an explicit `AbortSignal` wired from `req.on('close')`; Manifest's `PROVIDER_TIMEOUT_MS` default is **180 s** (`llm-gateway.md`). |
| Error-shape preservation | Manifest deliberately converts auth/quota failures into **HTTP 200 chat completions** with error text in the assistant message for chat clients, and returns real statuses for tool/SDK calls (`reference/api.md`). A proxy that "normalizes errors" will double-transform these. |
| Logging | Must redact `Authorization` on both directions; Manifest's own `request-headers.ts:11-17` treats `authorization, cookie, set-cookie, proxy-authorization, x-api-key` as sensitive-and-dropped. |
| Latency | `[MEASURED]` Interleaved medians over 4 calls: direct 799.8 ms, proxied 625.5 ms. Upstream provider variance dwarfs the hop. |
| Platform parity | Node 24 runs identically on all three; OMP ships native binaries per platform (`omp://native-crates.md`, `macos-signing-notarization.md`), Pi is pure JS + bun-compiled bundle. Nothing in either extension API is OS-specific. |

---

## 6. The three questions the brief asks directly

### 6.1 Can tool outputs be compressed before the request reaches Manifest?

**Yes, three ways, in increasing order of invasiveness:**

1. **`tool_result` hook** (both agents). Compress at the moment the tool returns, *before* it is written into history. `[MEASURED]` works in both, and in Pi it is what the session then stores. This is the cleanest because it does not fight cache: the compressed text is stable from the first turn onward.
2. **`context` hook** (both agents). Rewrite the outbound `messages[]` per call. `[MEASURED]` works, but see §6.2 — it *interacts badly* with caching because the rewrite must be deterministic across turns.
3. **Proxy body rewrite.** Works, but the proxy sees only generic messages and must infer provenance (§2). `[INFERENCE]`

### 6.2 Can originals be restored on demand?

**Yes, and this is the strongest argument for the extension-first design.**

- OMP stores full outputs as **session artifacts**: "artifacts directory: `<timestamp>_<sessionId>/`… truncated tool output files: `<numericId>.<toolType>.log` (for `artifact://`)" (`omp://blob-artifact-architecture.md`). A model can read them back with `artifact://<id>`. OMP even documents the exact pattern for a truncating tool: "*Full output saved to: {tempFile}*" (`docs/extensions.md:2200-2208`, Pi docs, same idiom).
- OMP additionally exposes `history://current/full` — "the caller's complete current branch … includes original text, tool outputs, entry IDs" (requires `compaction.experimentalContextManagement`).
- Pi's `tool_result` replacement persists, so **the original is gone from Pi's own session** unless the extension also stores it. `[MEASURED: session JSONL contained the rewritten text only]` That is a hard requirement, not a nicety: MCO-for-Pi must write its own blob store before returning a patch.

**Restore mechanics that actually work:**
- **A tool the model calls** (`mco_expand(id)`) — `[MEASURED]` if the tool is registered, it appears in `tools[]`; if the *proxy* invents it without registering, both agents return `Tool <name> not found` as a tool result, costing one turn.
- **A URL-scheme the model reads** (`mco://<id>` or `artifact://N`) — OMP already has an `InternalUrlRouter` with ~20 schemes (`omp://tools/read.md:268`), and Pi's `read` resolves URLs. This is lower-friction than a tool because it reuses an existing verb.

### 6.3 What breaks streaming / tool-calling / caching?

| Hazard | Why | Mitigation |
| - | - | - |
| Buffering the SSE body | Kills TTFB (Manifest's own comment) | Flush per upstream chunk; never gzip |
| Rewriting `tool_use_id` / `tool_call_id` | Anthropic requires exact adjacency and 1:1 pairing | Never touch ids; if you must, coordinate with Manifest's sanitizer |
| Touching `tools[]` | Invalidates **all** Anthropic cache levels | Freeze `tools[]` for the session |
| Non-deterministic compression | Same input → different bytes → prefix never matches | Compress once at `tool_result`, keyed by content hash |
| Compressing in the **system prompt** | Invalidates system + messages cache | Compress only `toolResult`/`tool` blocks |
| Injecting images | "Adding/removing images anywhere invalidates the message cache" | Never synthesize images |
| Dropping thinking blocks | Invalidates from that block onward | Pass signed blocks through byte-identically |
| Rewriting the model id | Different model = different weights and cache | Pin per session; record it |
| Mid-stream fallback | Manifest: "If it fails mid-stream, the connection closes. There's no silent mid-stream retry." | Do not attempt silent replay; surface the close |
| Error normalization | Manifest already encodes blocks as HTTP 200 | Pass status + body through verbatim |

---

## 7. Comparison table

Legend: **●** strong, **◐** workable with caveats, **○** weak/absent. Evidence tags as above.

| Dimension | (1) Native extension | (2) Local proxy | (3) Hybrid |
| - | - | - | - |
| **Compatibility** | ◐ One codebase per agent, but small (Pi: 1 file; OMP: 1 file). `[MEASURED]` | ● Any OpenAI/Anthropic client; Manifest is genuinely dual-surface `[MEASURED]` | ● Both |
| **Implementation effort** | ◐ Two extensions + shared core; needs `PI_CODING_AGENT_DIR`/extension dir per agent | ● ~40 lines to start `[MEASURED]`; real cost is stateful provenance + cache safety | ○ Highest: proxy + extension + shared protocol |
| **Maintainability** | ◐ Hooks are documented and versioned; Pi 0.85.1 and OMP 18.18.6 both stable | ◐ Wire protocol is stable but you own SSE parsing, cancellation, error shape | ○ Two moving parts that must agree |
| **Latency** | ● Zero transport hop | ● `[MEASURED]` no systematic penalty (medians 799.8 vs 625.5 ms, noise-dominated) | ◐ One hop, but may add a compression model call |
| **_Streaming_** | ● Native — you mutate payload, not bytes | ◐ Must re-emit SSE faithfully; easy to buffer/lose `ping`, `error`, unknown events | ◐ |
| **Tool-calling** | ● `tool_call` can block/revise; `registerTool` adds tools `[MEASURED]` | ◐ Must preserve ids/adjacency; inventing tools costs a wasted turn `[MEASURED]` | ● |
| **Prompt caching** | ● Can pin `cache_control` per model and *avoid* rewriting stable prefixes; Pi can also set session headers `[MEASURED]` | ◐ Works `[MEASURED: 11112 cached on 4/4 and appended turn]`, but the proxy must not reorder/rewrite; OMP cannot send a session key any other way | ● |
| **Provider independence** | ○ Separate implementation per agent (2 today, N tomorrow) | ● One hop in front of every client; also where `x-session-key` can be *added* for everyone | ● Proxy gives breadth, extension gives depth |
| **Invasiveness** | ◐ Installs code in the agent (full system permissions — Pi docs warn explicitly) | ● Agent config change only (`baseUrl`) | ○ |
| **Failure modes** | Extension throw can be contained: OMP wraps handler dispatch; **but** raw `setInterval` throws are fatal to the session (`omp://extensions.md` "Background work") | Proxy down = agent down; must not be a SPOF for auth; must handle 180 s provider timeout | Union of both |
| **Observes provenance** | ● Sees `toolName`, `toolCallId`, `event.input`, session JSONL | ○ Sees a flat `messages[]`; must infer | ● |
| **Can add request headers** | ◐ Pi yes `[MEASURED]`, OMP **no hook** `[MEASURED]` | ● Yes, trivially | ● |
| **Can restore originals** | ● Owns the blob store; `artifact://` / `history://` already exist | ◐ Needs its own store keyed heuristically | ● |
| **Beats the incumbents?** | ◐ Must beat OMP `artifactSpillThreshold`/`read.summarize`/Shaping and Pi's own 50 KB/2,000-line truncation | ○ Cannot see enough to be smart about it | ● |

---

## 8. Recommended entry points to evaluate (hypotheses, not a decision)

These are ranked by *information gained per unit of work*, not by final preference.

1. **H1 — `tool_result` compression beats `context` compression.**
   Test: on both agents, compress at `tool_result` with a content-hash-keyed store, then measure `cached_tokens`/`cache_read_input_tokens` across 10 turns vs. the same compression applied at `context`.
   Why: `tool_result` output is stable once written, so the prefix never mutates retroactively; `context` rewriting re-renders history each turn and risks the 20-block lookback. `[INFERENCE]`
2. **H2 — A proxy is the only way to give OMP a session/cache key.**
   Test: run OMP unmodified against a proxy that injects `x-session-key`; see whether `cached_tokens` rises and stays high across an idle gap.
   Why: OMP has no header hook `[MEASURED]`, and Manifest honours `x-session-key` for "sticky routing and prompt caching" (`reference/headers.md`).
3. **H3 — A read-verb restore (`mco://<id>`) is cheaper than a tool-call restore.**
   Test: register no tool; make compression emit `mco://<id>` and check whether the model actually tries to `read` it, versus `mco_expand`.
   Why: both agents degrade unknown tools to `Tool X not found` `[MEASURED]`, so a scheme reuses an existing capability for free.
4. **H4 — Pi first, OMP second.**
   Why: Pi gives header mutation + payload replacement + persistent tool-result patching + custom `streamSimple`, all `[MEASURED]`; OMP lacks the header hook and its `context`/`tool_result` rewrites do *not* persist `[MEASURED]`, so OMP loses the "restore the original from history" property unless MCO keeps its own store.
5. **H5 — Do not touch `tools[]`, `model`, images, or thinking blocks.** Treat them as an immutable "cache spine". Any compression must be confined to tool-result text bodies.

---

## 9. Explicit unknowns

1. **Manifest's Anthropic cache behaviour could not be observed end to end** — the only `anthropic/*` route returned `403 OAuth authentication is currently not allowed for this organization` `[MEASURED]`. Whether `cache_read_input_tokens` survives Manifest's translation path is therefore **unverified**; the repo contains a regression test for exactly this (`anthropic-cache-control-roundtrip.spec.ts`, issue #1871) but running it was out of scope.
2. **OpenAI cache behaviour was verified only on `deepseek-v4.1-flash` via `ollama-cloud`** (`cached_tokens` 11112/11241). `openai/gpt-6.1-sol-subscription` was cooling down after an upstream 429 `[MEASURED]`, so GPT-family cache behaviour on this gateway is unmeasured.
3. **OMP's `session_start`-time extension ordering** vs. composer acceptance (documented as deferred in `omp://extensions.md`) may mean an MCO extension misses the very first request in interactive TUI mode. Not exercised in print mode.
4. **Whether Manifest's `x-session-key` actually raises the hit rate** is unproven here: with it 4/4 hit, without it 4/4 hit, on the same warm prefix. The header's effect on *routing stickiness under load* is the claim, and load was not generated.
5. **Proxy-side `tool_use_id → name` correlation on the Anthropic surface** is inferred from the schema but not prototyped.
6. **Cost model of compression itself** (a small model call per tool result) was not measured; only the token arithmetic of caching was.
7. **Manifest's `X-Manifest-Tier`-based custom tiers** (`llm-gateway.md`) look like a ready-made hook for "compress with the cheap tier, answer with the smart one" — unexplored.
8. **The `:2100` omp-effort-router** is unauthenticated on `/health` and forwards to `:2099`; it is not part of this repo and its source was not reviewed. Whether MCO should sit above, below, or beside it is open.

---

## 10. Reproducing the measurements

All probes ran from `C:/MCO` with scratch files under `.src/` and `.probe/` (removed before delivery). The two most decisive experiments:

```bash
# 1. Prove the payload hook reaches the wire (OMP)
#    .probe/ompext/mut.ts returns {...event.payload, temperature: 0.42}
PI_CODING_AGENT_DIR='C:\MCO\.probe\ompcfg' omp.exe -p "say OK" --no-session \
  --extension 'C:\MCO\.probe\ompext\mut.ts'
#    → captured wire body contains "temperature": 0.42

# 2. Prove Pi can set a cache/session header
#    .probe/pi3/extensions/mut.ts sets event.headers["x-session-key"]
PI_CODING_AGENT_DIR='C:\MCO\.probe\pi3' node .../dist/bundle/cli.js -p "say OK" --model manifest/auto
#    → captured wire headers contain x-session-key: pi-probe-session
```

Cache observation (no agent involved):

```bash
curl -s -H "Authorization: Bearer $MANIFEST_API_KEY" -H "content-type: application/json" \
  -d @body.json http://100.64.0.10:2099/v1/chat/completions
#    identical body x4 → usage.prompt_tokens_details.cached_tokens = 11112 every time
#    append one turn  → cached_tokens = 11112 (prefix still matches)
#    edit system text → cached_tokens = 0
```
