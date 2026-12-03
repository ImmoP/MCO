# 01 — Bestandsaufnahme: lokale AI-Tooling-Umgebung für MCO

Research date: **2026-11-10**. Host: Windows 11 Pro, Build **26200** (x64), AMD Ryzen 5 5500 (6 cores), 15.8 GB RAM, C: 60.4 GB free.

Every claim below is either (a) a command + output captured on this machine today, (b) a file path + quoted line, or (c) explicitly labelled `[INFERENCE]`.

**Redaction:** all credentials are shown as *name* + at most the last 4 characters. No full token, key, or cookie appears in this document.

---

## Summary (facts)

1. **Manifest is not installed locally — the live gateway is a remote tailnet host.** `where.exe manifest` → not found; no `mnfst` CLI; no `%LOCALAPPDATA%\manifest`, `%APPDATA%\manifest`, `~/.manifest`, or `~/.config/manifest`; only two temporary source clones under `%LOCALAPPDATA%\Temp` (`mnfst/manifest` @ `394d9a9`). The running instance is `http://100.64.0.10:2099` → `{"status":"healthy","uptime_seconds":1831987}` (≈21 days), frontend bundle **6.28.9**, `/api/v1/setup/status` → `isSelfHosted:true, needsSetup:false`. SSH to that host fails (`Permission denied (publickey)`), so its `.env` and DB are not readable.
2. **A second layer already sits between OMP and the gateway:** `http://100.64.0.10:2100` answers `/health` with `{"status":"ok","service":"omp-effort-router","upstream":"http://100.64.0.10:2099"}`. OMP's live process (pid 19140) has an established TCP connection to `100.64.0.10:2100`, and OMP's `models.yml` points at `:2100`, not `:2099`.
3. **The gateway is dual-surface:** `/v1/chat/completions`, `/v1/responses`, and `/v1/messages` all return 200 with one harness key; streaming is SSE on both chat and messages paths. Routed responses carry 9 `X-Manifest-*` headers including tier, resolved model/provider, and fallback index — measured, values included below.
4. **Gateway cost data is nearly empty for routing purposes:** of 92 models, 91 are `auth_type: subscription`; 84 report `cost.input=0, cost.output=0`; only 8 MiniMax models carry non-zero USD prices.
5. **OMP is the only agent actually working against the gateway.** `omp/18.18.6`, self-contained Bun binary (`Bun v1.4.4`), config dir `C:\Users\researcher\.omp\agent`, `models.yml` provider `manifest` with `apiKey: MANIFEST_API_KEY` (env-var name, resolved at runtime — captured wire requests carry the env value ending `SYN1`), `baseUrl http://100.64.0.10:2100/v1`, `api: openai-completions`.
6. **Pi is installed but non-functional against the gateway.** `pi 0.85.1` (npm global, Node ≥22.19.0 required), `models.json` points at `http://localhost:2099/v1` — **nothing is listening on localhost:2099** — and the stored key is rejected with `M005` ("I don't recognize this key"). `pi auth check` still reports `status: ready` because it only checks that a credential exists.
7. **OMP has no request-header mutation hook; Pi does.** OMP exposes `before_provider_request` (payload) and `after_provider_response`, but no `before_provider_headers`; Pi documents `before_provider_headers` and recommends exactly the `x-session-id` use case MCO would need. Captured OMP requests carry no `x-session-key`.
8. **GitHub is fully usable for planning work.** `gh 2.97.0`, logged in as `researcher` (keyring, scopes `admin:public_key, gist, read:org, repo`). `mco-research/mco` is `private`, `has_issues: true`, `open_issues_count: 0`, `has_projects: true`. Sub-issue and dependency APIs are live (GraphQL `subIssues`, `subIssuesSummary`, `issueDependenciesSummary`, mutations `addSubIssue`, `addBlockedBy`), verified against a real public issue.

---

## 1. Manifest LLM Gateway

### 1.1 Install location

| Probe | Result |
| --- | --- |
| `where.exe manifest` | `INFO: Could not find files for the given pattern(s).` |
| `where.exe mnfst` | not found |
| `%LOCALAPPDATA%\manifest`, `%APPDATA%\manifest`, `~/.manifest`, `~/.config/manifest`, `C:\Program Files\Manifest` | all MISSING |
| `npm ls -g --depth=0` | `@earendil-works/pi-coding-agent@0.85.1`, `@nanonets/graft@0.10.1`, `@openai/codex@0.162.1`, `cline@3.0.55`, `npm@12.0.2` — **no manifest package** |
| running processes matching `manifest` | none |
| listening ports on this host | 22, 135, 139, 445, 3389, 5040, 5357, 11434 (tailscaled), 47xxx/49xxx (SMB/RPC) — **no 2099/2100** |
| Docker | CLI `29.5.3` present; daemon **not running** (`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified`). WSL distros `Ubuntu`, `docker-desktop` both `Stopped`. |

Source-only artefacts: `C:\Users\researcher\AppData\Local\Temp\mnfst` and `...\Temp\mnfst-manifest`, both `origin https://github.com/mnfst/manifest.git`, HEAD `394d9a9` ("fix: map Gemini blocked finish reasons to content_filter (#3101)", 2026-11-02), `packages/manifest/package.json` version `6.28.11`, `packages/cli` `6.24.0`.

### 1.2 Deployed instance (remote, tailnet)

| Property | Value | Evidence |
| --- | --- | --- |
| Base URL | `http://100.64.0.10:2099` | HTTP probe |
| Host name | `node-alpha` (Tailscale, linux, active) | `tailscale status` |
| Health | `{"status":"healthy","uptime_seconds":1831987}` | `GET /api/v1/health` (no auth) |
| Setup state | `{"needsSetup":false,"socialProviders":[],"isSelfHosted":true,"ollamaAvailable":false,"localLlmHost":"host.docker.internal","emailConfigured":false,"mcpEnabled":false}` | `GET /api/v1/setup/status` (no auth) |
| Version | **6.28.9** — string embedded in `assets/index-DY28VZur.js` | frontend bundle scan |
| Reverse-proxy layer | `Server: Python/3.12 aiohttp/3.14.3` on **:2100** only; :2099 emits no `Server` header | curl `-D -` on both ports |
| Dashboard | `/` and `/docs` both serve the SPA (`text/html`, title `Manifest`) | HTTP probe |
| Config file | **not accessible** — no local install, SSH denied | `ssh 100.64.0.10` → `Permission denied (publickey)` |

### 1.3 Configured providers (names/kinds only)

Derived from `GET /v1/models?route_metadata=true` (92 entries; `owned_by` = provider name, `auth_type` from the route-metadata extension):

| `owned_by` | Models | `auth_type` | Kind |
| --- | --- | --- | --- |
| `openai` | 12 | subscription | ChatGPT/Codex subscription |
| `anthropic` | 10 | subscription | Claude subscription |
| `minimax` | 9 | subscription | MiniMax Coding Plan |
| `opencode-go` | 37 | subscription | OpenCode Go subscription |
| `ollama-cloud` | 23 | subscription | Ollama Cloud subscription |
| `manifest` | 1 (`auto`) | — | synthetic routing pseudo-model |

No API-key, local-provider, or custom-provider entries are exposed to this harness. `ollamaAvailable:false` and `mcpEnabled:false` in setup status.

### 1.4 Model routing / fallback / cost settings

Routing state is stored in the gateway's PostgreSQL and edited in the dashboard; it is **not** in a readable file. What is observable:

- Every request sent to `model: "auto"` resolved to a **fallback** on the day of measurement:

  ```
  X-Manifest-Tier: default
  X-Manifest-Model: deepseek-v4.1-flash
  X-Manifest-Provider: ollama-cloud
  X-Manifest-Confidence: 1
  X-Manifest-Reason: default
  X-Manifest-Output-Modality: text
  X-Manifest-Response-Mode: buffered
  X-Manifest-Fallback-From: gpt-5.6-terra
  X-Manifest-Fallback-Index: 2
  ```

  `[INFERENCE]` The harness default chain starts at `gpt-5.6-terra`; attempts 0 and 1 failed; index 2 (`ollama-cloud/deepseek-v4.1-flash`) served the request. Every identical probe call (6 runs across both ports and all three API shapes) produced the same fallback, so this is a stable state, not a single blip.
- Documented request headers that affect routing (from `manifest.build/llm-gateway/docs/reference/headers.md`): `Authorization`, `Content-Type`, `anthropic-version` (accepted/ignored), a **custom tier header** (dashboard-defined name), and `x-session-key` (sticky routing + prompt caching).
- Documented caps: 200 req/min per tenant (M201), 500 req/min per IP (M202), 10 concurrent per tenant (M203); env-overridable self-hosted (`MANIFEST_RATE_MAX_REQUESTS`, `MANIFEST_IP_RATE_MAX_REQUESTS`, `MANIFEST_CONCURRENCY_MAX`).
- Cost visibility: `?cost=true` returns USD per **million** tokens. Observed: 84/92 models at `{input:0, output:0}`, 8 MiniMax entries priced (`0.15/0.6` … `0.6/2.4`). `auto` never carries cost or capabilities.
- Capabilities: `?capabilities=true` → 91/92 models annotated; feature sets observed: `['stream','tools']` ×85, `['stream']` ×6, none ×1.

### 1.5 HTTP surface (measured)

| Method | Path | Observed |
| --- | --- | --- |
| `GET` | `/v1/models` | 200 with harness key; 401 without (`M001`) |
| `GET` | `/v1/models?capabilities=true&cost=true&route_metadata=true` | 200, extended fields |
| `POST` | `/v1/chat/completions` | 200 JSON, or `text/event-stream` when `"stream":true` |
| `POST` | `/v1/responses` | 200 JSON (`{"id":"resp_…","object":"response",…}`) |
| `POST` | `/v1/messages` | 200 JSON in Anthropic shape; `stream:true` → `event: message_start` / `message_delta` |
| `POST` | `/v1/embeddings` | 404 (route absent) |
| `POST` | `/v1/traces`, `/v1/logs`, `/api/v1/otlp/v1/traces` | 410 Gone (retired OTLP path) |
| `GET` | `/api/v1/health` | 200, public |
| `GET` | `/api/v1/version`, `/api/v1/agents`, `/api/v1/me` | 401 (dashboard session required, harness key insufficient) |

Auth scheme: **`Authorization: Bearer mnfst_<key>` only**. `x-api-key` and `api-key` both return 401 on `/v1/*`. Source confirms it: `packages/backend/src/otlp/guards/agent-key-auth.guard.ts:119` reads `request.headers['authorization']` and requires the token to start with `API_KEY_PREFIX` (`mnfst_`).

### 1.6 Logs

Gateway-side logs are on the remote host and unreachable. Locally there are only the two source clones (`packages/backend`, `packages/frontend`); request recordings in the deployed instance live in PostgreSQL plus filesystem/S3 per `REQUEST_RECORDING_*`.

---

## 2. OMP (Oh My Pi)

| Property | Value | Evidence |
| --- | --- | --- |
| Version | `omp/18.18.6` | `omp --version` |
| Binary | `C:\Users\researcher\AppData\Local\omp\omp.exe`, 249,985,024 bytes (plus one `.bak` from a prior update) | `dir` |
| Binary metadata | FileVersion `1.4.4`, Company `Oven` | `Get-Item().VersionInfo` |
| Runtime | self-contained Bun **1.4.4** (`Bun v1.4.4` in binary); no external Node/Bun needed | binary string scan |
| Update channel | self-update; `~/.omp/update/auto-update.json` = `{"phase":"done","version":"18.18.6",…}`, `update.auto: true` | file read |
| Config dir | `C:\Users\researcher\.omp\agent` | `omp config path` |
| Config files | `config.yml` (32 lines), `models.yml` (28), `mcp.json` (17), `RULES.md` (144), `agent.db`, `models.db`, `history.db`, `sessions\` (153 `.jsonl`), `blobs\` | `dir /s /b` |
| Settings format | YAML; JSON accepted for legacy; project overlay at `<cwd>/.omp/config.yml`, one-shot `--config <file>` | `omp://settings.md` |
| Profiles | `qwen-16k`, `qwen-benchmark`, `qwen-test` under `~/.omp/profiles/<name>/agent` | `dir` |
| Plugins | **none installed** (`omp plugin list` → "No plugins installed"); no `extensions/` dir in the agent dir | command output |
| Skills | 50 discovered, all from `C:\Users\researcher\.agents\skills\<name>\SKILL.md` (`source: agents:user`); OMP has no own `skills/` dir | `omp skill list --json` |
| MCP servers | `github` (`http://100.64.0.20:8082`, bearer header present, port currently unreachable) and `openmemory` (stdio, `C:\study-services\openmemory\run-openmemory-mcp.cmd`) | `~/.omp/agent/mcp.json` |
| Auth broker | not configured (`auth-gateway status` → `ready:false, reason:not_configured, brokerConfigured:false`) | `omp auth-gateway status --json` |

### 2.1 Provider configuration (this is where MCO would sit)

`~/.omp/agent/models.yml` (key name redacted):

```yaml
providers:
  manifest:
    baseUrl: http://100.64.0.10:2100/v1
    api: openai-completions
    apiKey: MANIFEST_API_KEY        # env-var name; resolved to a 49-char mnfst_ key ending "SYN1"
    authHeader: true
    models:
      - id: auto
        name: Manifest Auto
        reasoning: true
        compat: { supportsReasoningEffort: true }
      - id: openai/gpt-5.6-luna-subscription
      - id: openai/gpt-5.6-terra-subscription
      - id: openai/gpt-5.6-sol-subscription
      - id: minimax/MiniMax-M3-subscription
      - id: opencode-go/deepseek-v4-flash
```

`[MEASURED]` The env-var name is resolved: a captured OMP request carries `authorization: Bearer mnfst_…SYN1`, and `MANIFEST_API_KEY` (user scope) is 49 chars ending `SYN1`.

`~/.omp/agent/config.yml` (complete top-level key list: `modelRoles, retry, symbolPreset, composer, theme, setupVersion, dev, defaultThinkingLevel, update`):

```yaml
modelRoles:
  default: manifest/auto
  slow: manifest/auto
  plan: "@slow"
  advisor: "@slow"
  task: "@default"
  smol: manifest/auto
  tiny: "@smol"
  commit: "@smol"
  judge: typesafe/jev-1.14.0
retry:
  enabled: true
  maxRetries: 2
  baseDelayMs: 500
  maxDelayMs: 5000
  modelFallback: false
  fallbackRevertPolicy: cooldown-expiry
  fallbackChains: { judge: ["@tiny", "@smol", "@default"] }
setupVersion: 3
dev: { autoqaConsent: granted }
defaultThinkingLevel: auto
update: { auto: true }
```

Note: **all chat roles collapse onto one selector, `manifest/auto`**; no per-role model differentiation is configured. A backup file (`config.yml.bak-before-von-router`) shows an earlier state with distinct per-role models and `modelFallback: true` — i.e. the setup was recently simplified.

Relevant context/limits settings (all from `omp config list --json` / `omp config get`):

| Key | Value |
| --- | --- |
| `compaction.enabled` | `true` |
| `compaction.v2RetainedMessageBudget` | `64000` |
| `compaction.experimentalContextManagement` | `false` |
| `contextPromotion.enabled` | `false` |
| `tools.artifactSpillThreshold` | `50` (tool output above this is spilled to an artifact file) |
| `tools.artifactMaxBytes` | `16` (MB; larger output keeps head+tail with truncation notice) |
| `read.toolResultPreview` | `false` |
| `task.softRequestBudget` | `200` (soft per-subagent budget, force-stop at 1.5×) |
| `providers.maxInFlightRequests` | `{}` (unlimited per provider) |
| `providers.cacheRetention` | `auto` |
| `providers.cacheWarming` | `idle` |
| `providers.streamIdleTimeoutSeconds` | `-1` |
| `providers.streamFirstEventTimeoutSeconds` | `-1` |
| `memory.backend` | `off` |
| `telemetry.otlpExportEnabled` | `true` |
| `session.maxCost` / `session.warnCost` | not set |
| `extensions` / `disabledExtensions` | `[]` / `[]` |

### 2.2 Extension / hook / interception mechanism

- Extension = TS/JS module with `default export function (pi: ExtensionAPI)`. Discovery roots: `<cwd>/.omp/extensions` and `~/.omp/agent/extensions`; `--extension/-e <file>`, `--hook <file>` (alias of `--extension`), `--plugin-dir`.
- **Payload rewrite works and reaches the wire** `[MEASURED]` in a prior probe (`.probe/ompext/`): `before_provider_request` returning `{...payload, temperature: 0.42}` produced that field on the captured body; `context` returned `{messages}` and the extension log shows `context-rewrite savedBytes 1878/3622/…` per turn.
- Event surface relevant to MCO: `input`, `before_agent_start`, `before_provider_request` (**replacement payload only**), `after_provider_response` (`{status, headers, requestId?, metadata?}`, notification only), `context`, `tool_call` (pre-exec; may block, revise input, add passive context), `tool_result` (post-exec; may patch content/details/isError), `assistant_message`, `session_before_compact`/`session.compacting`, `before_subagent_spawn` (can override the child's model/patterns), `retry_fallback_applied`, `agent_end`, `session_stop`.
- **There is no header-mutation hook.** `omp://extensions.md` has zero occurrences of `before_provider_headers`; a probe extension registering that event name wrote no log line. So OMP can change the *payload* and *observe* response headers, but cannot inject `x-session-key`, a tier header, or any custom routing header.
- Custom providers can be declared in `models.yml` (`baseUrl`, `api`, `apiKey`, `headers`, `authHeader`, `auth`, `compat`, `discovery`) **or** registered at runtime by an extension (`pi.registerProvider(name, {baseUrl, api, apiKey, models, streamSimple, fetchDynamicModels, usage})`). `transport: pi-native` exists specifically for routing every model of a provider to an `omp auth-gateway`-compatible `baseUrl` via `POST /v1/pi/stream`.
- Requests can therefore be **redirected** (baseUrl / registerProvider) and their bodies **rewritten**, but not their HTTP headers.

Bundled local catalogs (from `omp models --kind all --json`): `local` stt 5 / tiny 8 / tts 1, `typesafe` judge 5, `web` search 23, `manifest` chat 6, `ollama-cloud` chat 60.

### 2.3 Observed OMP wire behaviour

Captured from `.probe/cap.log` (23 requests, this session's harness):

```
headers: accept, authorization, content-type, user-agent (omp/18.18.6),
         connection, host, accept-encoding, content-length
body keys: model, messages, stream, stream_options, store, tools,
           max_completion_tokens, reasoning_effort
body sizes: 33,526 → 52,014 chars across the session
system prompt: 12,626 chars   tool schemas (12 tools): 20,867 chars JSON
```

`[MEASURED]` No `x-session-key` and no `X-Manifest-*` request header is sent. `[INFERENCE]` OMP therefore forfeits Manifest's sticky routing and prompt-cache keying, and cannot select a custom tier.

The 12 tool names sent per request: `read, bash, edit, eval, glob, grep, find, task, wait, todo, web_search, write`.

---

## 3. Pi

| Property | Value | Evidence |
| --- | --- | --- |
| Version | `0.85.1` | `pi --version` |
| Install | npm global `@earendil-works/pi-coding-agent@0.85.1`; launchers `C:\Users\researcher\AppData\Roaming\npm\pi{,.cmd,.ps1}` | `npm ls -g`, `where.exe pi` |
| Node requirement | `"engines": {"node": ">=22.19.0"}` | package.json |
| Config dir | `C:\Users\researcher\.pi\agent` (`piConfig: {configDir: ".pi"}`) | package.json, `dir` |
| Files | `settings.json` (182 B), `models.json` (979 B), `models.json.bak`, `models-store.json` (`{}`), `auth.json` (2 B = `{}`), `sessions\` (6 `.jsonl` files across 5 project dirs), `skills\` (41 skill dirs), `git\github.com\DietrichGebert\ponytail`, `bin\{fd.exe,rg.exe}` | `dir`, `Get-ChildItem -Recurse` |
| Extensions | **none installed as extensions**; `settings.json` has `"packages": ["git:github.com/DietrichGebert/ponytail"]`; no `extensions/` dir | `pi list`, `dir` |
| Logs | none (`~/.pi/agent/logs` does not exist) | `dir` |
| Docs | in-package, 30 files under `.../pi-coding-agent/docs/` (index, providers, models, extensions, rpc, compaction, security, windows, …) | `dir` |

`~/.pi/agent/settings.json`:

```json
{
  "lastChangelogVersion": "0.85.1",
  "theme": "dark",
  "defaultProvider": "manifest",
  "defaultModel": "auto",
  "packages": ["git:github.com/DietrichGebert/ponytail"]
}
```

`~/.pi/agent/models.json` (key redacted):

```json
{
  "providers": {
    "manifest": {
      "baseUrl": "http://localhost:2099/v1",
      "api": "openai-completions",
      "apiKey": "mnfst_…SYN2",
      "authHeader": true,
      "models": [{ "id": "auto", "name": "Manifest Auto", "contextWindow": 131072, "maxTokens": 8192 }]
    }
  }
}
```

**Two blocking defects in Pi's current configuration** `[MEASURED]`:

1. `http://localhost:2099/v1` is dead on this machine — `Test-NetConnection 127.0.0.1:2099` → False, `curl` → `000`, and no process listens on 2099. (Only `100.64.0.10:2099` is reachable.)
2. The stored key is rejected: `GET http://100.64.0.10:2099/v1/models` with it → **401 M005** ("I don't recognize this key. It might have been rotated or deleted."). It is a different key from OMP's (`…SYN2` vs `…SYN1`). `pi auth check --provider manifest --json` still prints `{"status":"ready", "authType":"api_key"}` — readiness is presence-only, not validity.

Interception surface: Pi's extension API is a superset of what MCO needs on the wire — `before_provider_headers` (**can add/override/remove request headers**, documented example sets `event.headers["x-session-id"] = ctx.sessionManager.getSessionId()`), `before_provider_request` (payload replacement), `after_provider_response` (status + headers before stream consume), `context`, `tool_call`, `tool_result`. `models.json` also supports provider-level `headers` and `apiKey`/`headers` value resolution of the forms `!command`, `$ENV`, `${ENV}`, and literals.

---

## 4. Runtimes and toolchain

| Tool | Version | Path / note |
| --- | --- | --- |
| OS | Windows 11 Pro 10.0.**26200**, 64-bit | `Win32_OperatingSystem` |
| Node | **24.18.0** (x64) | `C:\Program Files\nodejs\node.exe` |
| npm | **12.0.2** | global prefix `C:\Users\researcher\AppData\Roaming\npm`; registry `https://registry.npmjs.org/` |
| pnpm | **not installed** | `'pnpm' is not recognized` |
| corepack | **0.35.0** | `C:\Program Files\nodejs\corepack.cmd` |
| Bun | **not installed** on PATH (only embedded in `omp.exe`, v1.4.4) | `where.exe bun` → not found |
| Python | **3.12.10** (default) | `...\Programs\Python\Python312\python.exe`; pip 25.0.1 |
| Python (alt) | 3.13.6, uv-managed 3.11.15 / 3.12.13 | `py -0p` |
| uv | **0.12.2** | `...\Python312\Scripts\uv.exe` |
| pipx | **not installed** | `'pipx' is not recognized` |
| git | **2.51.0.windows.2** | `C:\Program Files\Git\cmd\git.exe`; identity `Example Researcher <researcher@example.invalid>` |
| gh | **2.97.0** | `C:\Program Files\GitHub CLI\gh.exe` |
| Docker | CLI 29.5.3, **daemon down**; WSL Ubuntu + docker-desktop stopped | `docker version` |
| Tailscale | up; this host `100.64.0.20` (`workstation-a`) | `tailscale status` |
| Shell default for agents | `C:\Program Files\Git\bin\bash.exe` (from legacy OMP `settings.json.bak`) | file read |

No proxy env vars set (`HTTP_PROXY`/`HTTPS_PROXY` absent).

---

## 5. GitHub tracker capability (read-only)

```
$ gh --version
gh version 2.97.0 (2026-07-31)

$ gh auth status
github.com
  ✓ Logged in to github.com account researcher (keyring)
  - Active account: true
  - Git operations protocol: ssh
  - Token: gho_************************************
  - Token scopes: 'admin:public_key', 'gist', 'read:org', 'repo'

$ gh repo view mco-research/mco --json name,visibility,hasIssuesEnabled,isPrivate
{"hasIssuesEnabled":true,"isPrivate":true,"name":"MCO","visibility":"PRIVATE"}

$ gh api repos/mco-research/mco --jq '{has_issues,has_projects,has_wiki,open_issues_count,created_at,pushed_at}'
{"created_at":"2026-11-10T14:39:05Z","has_issues":true,"has_projects":true,
 "has_wiki":true,"open_issues_count":0,"pushed_at":"2026-11-10T14:40:59Z"}
```

Sub-issue / dependency API usability, verified on a real issue in a public repo (`cli/cli#15008`):

```
$ gh api graphql -f query='{repository(owner:"cli",name:"cli"){issue(number:15008){
    number subIssuesSummary{total completed} issueDependenciesSummary{totalBlockedBy totalBlocking}}}}'
{"data":{"repository":{"issue":{"number":15008,
  "subIssuesSummary":{"total":0,"completed":0},
  "issueDependenciesSummary":{"totalBlockedBy":0,"totalBlocking":0}}}}}

$ gh api repos/cli/cli/issues/15008/sub_issues          → []
$ gh api repos/cli/cli/issues/15008/dependencies/blocked_by → []
```

Introspection confirms the feature set is live: `Issue` fields include `parent`, `subIssues`, `subIssuesSummary`, `trackedIssues`, `trackedInIssues`, `issueDependenciesSummary` (`blockedBy`, `blocking`, `totalBlockedBy`, `totalBlocking`); mutations include `addSubIssue`, `removeSubIssue`, `reprioritizeSubIssue`, `addBlockedBy`, `removeBlockedBy`.

On `mco-research/mco` itself the same REST calls return **404** — but only because the repo has **zero issues** (`open_issues_count: 0`), so `/issues/1/...` and `/issues/999/...` do not resolve. The identical 404 appears for a non-existent route, so a 404 there is *not* evidence of a missing feature.

Other tracker facts: default labels present (`bug`, `documentation`, `accessibility`, …), **no milestones** (`[]`), **no issue types** (`issueTypes: null` for this user-owned repo; a repo that has them reports `totalCount: 3`). API rate budget: 5000/h, 4993 remaining.

---

## 6. Network topology relevant to MCO

```
this host 100.64.0.20 (workstation-a)
   │  OMP pid 19140 ── ESTABLISHED ──▶ 100.64.0.10:2100   (omp-effort-router)
   │                                        │ /health → upstream: http://100.64.0.10:2099
   │                                        ▼
   │                                  100.64.0.10:2099     (Manifest 6.28.9, self-hosted)
   │                                        │
   │                                  6 provider upstreams (all subscription-auth)
   │
   └── localhost:2099 ── nothing listening  ◀── Pi's models.json points here
```

`omp-effort-router` observations: `Server: Python/3.12 aiohttp/3.14.3`; `/health` public; everything else requires the harness bearer (401 `M001` passthrough with the Manifest error body); `/v1/models` output is byte-identical to `:2099` after ID sorting (md5 `c95521a2…` on both); it forwards the 9 `X-Manifest-*` response headers; `/openapi.json`, `/docs`, `/redoc`, `/stats`, `/routes`, `/version` all 404.

---

## 7. Evidence appendix

### E1 — Gateway reachability and identity

```powershell
GET http://100.64.0.10:2100/health
→ {"status": "ok", "service": "omp-effort-router", "upstream": "http://100.64.0.10:2099"}

GET http://100.64.0.10:2099/api/v1/health
→ {"status":"healthy","uptime_seconds":1831987}

GET http://100.64.0.10:2099/api/v1/setup/status
→ {"needsSetup":false,"socialProviders":[],"isSelfHosted":true,"ollamaAvailable":false,
   "localLlmHost":"host.docker.internal","emailConfigured":false,"mcpEnabled":false}

GET http://100.64.0.10:2099/              → 200 text/html, <title>Manifest</title>
GET http://100.64.0.10:2099/docs          → 200 text/html (SPA fallback, not API docs)
GET http://100.64.0.10:2099/assets/index-DY28VZur.js → contains "6.28.9"
```

### E2 — Auth behaviour

```text
GET  /v1/models   (no header)        → 401
  {"error":{"message":"[🦚 Manifest M001] Missing the Authorization header.
   Set it to \"Bearer mnfst_<your-key>\"…","code":"manifest_auth"}}
GET  /v1/models   (x-api-key: <key>) → 401
GET  /v1/models   (api-key: <key>)   → 401
GET  /v1/models   (Authorization: Bearer <MANIFEST_API_KEY>) → 200, 92 models
GET  /v1/models   (Bearer <Pi's stored key>)                 → 401 M005
POST /v1/bogus    (no header)        → 404   (route existence probe)
```

### E3 — Surface matrix (one key, no body assumptions)

```text
POST /v1/chat/completions   {"model":"auto",…}                  → 200 application/json
POST /v1/chat/completions   {…,"stream":true}                   → 200 text/event-stream
                                                                    "data: {…chat.completion.chunk…}"
POST /v1/messages           {…}                                 → 200 application/json
                                                                    {"type":"message","role":"assistant",…}
POST /v1/messages           {…,"stream":true}                   → 200, "event: message_start" / "message_delta"
POST /v1/responses          {"model":"auto","input":"hi",…}      → 200 {"object":"response",…}
POST /v1/embeddings                                             → 404
POST /v1/traces | /v1/logs | /api/v1/otlp/v1/traces              → 410
```

### E4 — OMP live configuration and wire capture

```text
$ omp --version
omp/18.18.6
$ omp config path
C:\Users\researcher\.omp\agent
$ omp plugin list
No plugins installed
$ omp auth-gateway status --json
{"ready":false,"reason":"not_configured","tokenFile":"C:\\Users\\researcher\\.omp\\auth-gateway.token",
 "tokenPresent":false,"broker":null,"brokerConfigured":false,"brokerAuthenticated":false}
```

`Get-NetTCPConnection -OwningProcess 19140`:

```
LocalPort 57592  RemoteAddress 100.64.0.10  RemotePort 2100  State Established
```

Captured request (`.probe/cap.log`, authorization redacted to `Bearer mnfst_…SYN1`):

```json
{"url":"/v1/chat/completions",
 "headers":{"accept":"text/event-stream","authorization":"Bearer mnfst_…SYN1",
            "content-type":"application/json","user-agent":"omp/18.18.6"},
 "body":{"model":"auto","messages":[…],"stream":true,
         "stream_options":{"include_usage":true},"store":false,"tools":[…12…],
         "max_completion_tokens":…,"reasoning_effort":…}}
```

### E5 — OMP config values (selected)

```text
$ omp config get compaction.v2RetainedMessageBudget   → 64000
$ omp config get tools.artifactSpillThreshold         → 50
$ omp config get tools.artifactMaxBytes --json        → 16  ("Maximum size of the artifact file …
                                                             Larger output keeps its beginning (up to 3 MB)
                                                             and its most recent remainder")
$ omp config get task.softRequestBudget --json        → 200 ("Soft per-subagent request budget …
                                                             at 1.5x the budget the run is force-stopped")
$ omp config get providers.maxInFlightRequests --json → {}  ("Omitted providers are unlimited")
$ omp config get providers.cacheWarming --json        → "idle"
$ omp config get memory.backend                       → off
```

### E6 — OMP extension surface (doc quotes)

`omp://extensions.md`:

> `before_provider_request` — receives `{ payload }`; return the replacement payload itself (not `{ payload }`). Handlers chain.
> `after_provider_response` — notification before response-body consumption: `{ status, headers, requestId?, metadata? }`.
> `tool_call` (pre-exec, may block, revise the tool's execution `input`, or return passive `additionalContext`…)
> `tool_result` (post-exec, may patch content/details/isError or return passive `additionalContext`…)

`grep -c before_provider_headers omp://extensions.md` → **0**.

### E7 — Pi install and configuration

```text
$ pi --version                     → 0.85.1
$ pi list                          → User packages: git:github.com/DietrichGebert/ponytail
$ pi --list-models                 → provider manifest  model auto  131.1K  8.2K  thinking no  images no
$ pi auth check --provider manifest --json --no-refresh
  {"status":"ready","provider":"manifest","authType":"api_key"}
$ Test-NetConnection 127.0.0.1 -Port 2099 → False
```

Pi docs (`.../pi-coding-agent/docs/extensions.md:687-697`):

> `#### before_provider_headers` — Fired after the outgoing HTTP headers are assembled. Use it to add, override, or remove request headers.
> `event.headers["x-session-id"] = ctx.sessionManager.getSessionId();`

### E8 — GitHub

See §5 (commands and verbatim output). Repo `mco-research/mco`: private, issues enabled, 0 issues, 0 milestones, default labels only.

---

## 8. Konsequenzen für MCO

> **Everything in this section is `[INFERENCE]`.** It follows from the facts above, not from additional measurement.

1. **MCO cannot be a "gateway-adjacent" component on this machine.** The gateway is remote and unconfigurable from here (no SSH, no local install, no readable config, dashboard API behind a session cookie). Anything MCO does must be **client-side** (agent extension and/or local proxy) or deployed **onto `100.64.0.10`** by the operator. The gateway's own routing/fallback/cost configuration is not a lever MCO can turn today.
2. **An unknown middle layer already occupies the position MCO would take.** `omp-effort-router` on `:2100` sits in front of `:2099`, forwards 9 routing headers, and is transparent on `/v1/models`. Before designing MCO, decide explicitly: replace it, wrap it, or run beside it — otherwise there are two context/effort layers in series, and the second one will see only what the first forwards.
3. **The only reliable observation channel from the agent side is the request payload, not the headers.** OMP can rewrite `messages`/`tools` and observe `after_provider_response`, but cannot set `x-session-key`, a custom tier header, or any attribution header. Therefore, on OMP, session grouping, tier selection, and per-call tagging must be expressed **inside the body** (e.g. a `metadata`/`store` field, or a distinguished message), and the gateway will not honour them as routing hints. Pi can do the header route (`before_provider_headers`), which makes the two agents asymmetric — plan for that.
4. **Cost-based decisions have almost no signal from the gateway.** 84 of 92 models report `cost.input=0, output=0` (subscription-backed) and `auto` reports nothing. Any MCO policy that needs cost must either carry its own price table or use token counts plus the 8 priced models as the only priced anchors.
5. **Prompt-cache economics currently leak.** OMP sends no session key, so Manifest cannot pin a session to one upstream for sticky routing/cache; measured `omp stats` shows 39.4M cache-read vs 2.03M input tokens (95% cache rate) across 393 requests, i.e. caching is doing most of the work — anything MCO injects into the **prefix** (system block, tool schemas) risks invalidating it. Current per-request overhead is substantial and highly cacheable: ~12.6 KB system text + ~20.9 KB tool-schema JSON before any conversation.
6. **Pi must be repaired before it can take part in any measurement.** Its base URL is a dead localhost port and its key is revoked (`M005`). Fixing it requires config edits MCO's research phase is not allowed to make; treat Pi as "installed, unproven, currently non-functional against the gateway".
7. **The `tool_result` / `context` hooks are the cheapest interception point**, and both agents have them. OMP's own artifact mechanism (`artifactSpillThreshold 50`, `artifactMaxBytes 16 MB`) already truncates large tool output, so an MCO layer would be competing with — and must not duplicate — existing spill logic. `[MEASURED]` the prior probe showed `context` rewrites saving 1.9–3.6 KB per turn in this very session.
8. **The live request path is already in fallback.** `model:auto` resolved to `ollama-cloud/deepseek-v4.1-flash` at `X-Manifest-Fallback-Index: 2`, with `gpt-5.6-terra` as the failed primary. An "effort router" that assumes the requested model actually serves the request will mis-attribute latency and quality. MCO must read `X-Manifest-Fallback-*` (OMP can see these in `after_provider_response`) rather than trust the model it asked for.
9. **Planning artefacts can live in GitHub immediately.** Sub-issues and blocked-by relations are available via GraphQL and REST; the repo is private and empty of issues, so the tracker can be adopted as-is. Only two shapes are missing: no issue types and no milestones, so a hierarchy has to be expressed via labels + sub-issues rather than types/milestones.

---

## 9. Open unknowns

| # | Unknown | Why it could not be determined |
| --- | --- | --- |
| 1 | Gateway's actual provider list, tiers, fallback chains, limits, recording settings | Stored in the remote PostgreSQL; dashboard API (`/api/v1/routing/*`, `/api/v1/version`) returns 401 for a harness key; SSH to `100.64.0.10` denied (`publickey`). |
| 2 | Exact deployed version | Frontend bundle string says `6.28.9`; `/api/v1/version` is session-guarded. The local source clone is at `6.28.11`, so the deployed build may lag. |
| 3 | What `omp-effort-router` is and does | Only `/health` is public (`service`, `upstream`). No source on this machine (`Get-ChildItem -Filter '*effort*'` over `C:\Users\researcher` and `C:\study-services` returned nothing), no `/openapi.json`, `/docs`, `/stats`, or `/routes`. Behavioural probing shows transparent pass-through of body, model list, and response headers — but any header injection it performs is invisible from outside. |
| 4 | Whether the gateway retries mid-stream | Documented as "no silent mid-stream retry"; not verified live (would require inducing a provider failure). |
| 5 | Why Pi's stored key was revoked | Only the 401 M005 answer is visible; the key's creation/rotation history lives in the remote DB. |
| 6 | Whether OMP resolves `apiKey: MANIFEST_API_KEY` as an env name or a literal | `omp://models.md:396-408` documents `!command` resolution and `headers`/`apiKey` literals, and shows `apiKey: MY_PROVIDER_API_KEY` as an example. Measured behaviour proves the env value is sent (Bearer ends `SYN1`), but the exact precedence rule for the bare-uppercase form is not stated explicitly in the doc text. |
| 7 | Which models `manifest/auto` prefers when healthy | Every measured call was already in fallback (`Fallback-From: gpt-5.6-terra`, index 2); the primary chain order beyond that is dashboard state. |
| 8 | Gateway request-log/analytics access for MCO | `/api/v1/requests`, `/api/v1/me`, `/api/v1/agents` all 401 with a harness key; a dashboard session cookie would be needed, and obtaining one is out of scope for a read-only inventory. |
| 9 | OMP MCP `github` server state | `100.64.0.20:8082` refused connections during the run, so the configured server could not be inspected beyond `mcp.json`. |
| 10 | Whether the two temp `mnfst` clones are representative of the deployed build | They are `--depth 1`-style snapshots of `mnfst/manifest@394d9a9`; they explain capability and code paths, not the deployed instance's data. |
