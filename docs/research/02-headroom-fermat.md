# 02 — Headroom & Fermat: Primary-Source Technical Analysis

**Prepared for:** MCO (provider-independent context-optimization engine)
**Access date for all URLs:** 2026-11-10
**Method:** shallow clone + source reading; no code executed, no dependencies installed.

---

## 1. Summary and license verdict

**Headroom** (canonical repo `headroomlabs-ai/headroom`, PyPI/npm `headroom-ai`) is a real,
substantial, actively developed context-compression system — not a marketing shell. At the
inspected commit it contains 94,443 lines of Rust across 5 crates, 254,765 lines of Python in
the `headroom/` package, a 3,759-line TypeScript SDK, 1,122 test files, and a byte-parity
harness between the Rust and Python implementations (230 fixture files). Its architecture is
exactly the shape MCO needs: detect content type → route to a deterministic compressor →
never mutate the provider's cached prefix → stash originals for retrieval (CCR).

**The critical finding for MCO:** the TypeScript package is *not* a compressor. It is an HTTP
client for the Python proxy (`sdk/typescript/src/client.ts:44`,
`sdk/typescript/README.md:6-8`). There is no JS/WASM compression path in the repository. Any
"embed Headroom in a TypeScript product" story therefore means either (a) shipping a
Python/Rust sidecar process, or (b) reimplementing/porting the Rust core behind a Node
native addon.

**Fermat** ("Fermat's Last Token", Quotient Labs, YC W26) is a closed, obfuscated, auth-gated
Node.js product. Public documentation describes *what* it does at a conceptual level (four
"attack arms": tool-result compression, optimized Search/Edit tools, write-time prose
compression, idle-window context optimization) and publishes a benchmark harness, but
discloses no algorithm, and the vendor's own enterprise page states that Fermat routes
*selected context through cloud-hosted compression models*. It is a competitive reference and
a source of benchmark methodology — not a technical base.

### License verdict

> **Headroom is Apache-2.0 and can be reused, modified, embedded, and redistributed inside a
> proprietary TypeScript product, including as a compiled Rust dependency, provided you
> (1) ship the `LICENSE` text, (2) ship the `NOTICE` file in distributions, (3) mark modified
> files, and (4) do not use the "Headroom" name/trademark. There is no copyleft obligation on
> MCO's own code. No subprocess or separate Python process is *legally* required — but one is
> *practically* required today, because only the Python package exposes a usable surface and
> the TypeScript package is a thin proxy client.**
>
> **Fermat is not reusable.** No license, no source, obfuscated bundles, auth-gated runtime.
> Only its published benchmark harness (`akuik/sessionbench-swe`, Apache-2.0) and its
> published methodology are reusable.

Caveats that need human/legal sign-off are in §8.

---

## 2. Headroom: repository identification

### 2.1 Disambiguation

Search results for "Headroom context compression" return several repositories. Only one is
upstream:

| Repository | Relationship | Evidence |
|---|---|---|
| **`headroomlabs-ai/headroom`** | **Canonical upstream** | Owns PyPI `headroom-ai` 0.44.0 and npm `headroom-ai` 0.44.0; GitHub API `license.spdx_id = Apache-2.0`; 79,290 stars |
| `yugabyte/headroom`, `knibals/headroom-ai`, `abg-ub/headroom-context-compression` | Forks | GitHub API `fork: true`, identical description strings |
| `vishvacyber/Headroom-AI-Context-Compression` | Independent copy of an *earlier* revision | Apache-2.0 badge, README references `github.com/chopratejas/headroom` workflows and `kompress-base` (not v2) — an old snapshot, not a different project |
| `crates.io/headroom` | **Unrelated** | Audio/FFmpeg crate; `headroom-core` returns "crate does not exist" |

The project was previously developed under the `chopratejas` account (the Kompress model on
HF is still `chopratejas/kompress-v2-base`, and the fork's README points at
`chopratejas/headroom` CI badges). `headroomlabs-ai` is the current home.

### 2.2 Snapshot

| Field | Value | Source |
|---|---|---|
| Repo URL | `https://github.com/headroomlabs-ai/headroom` | — |
| Commit inspected | `318e8e080848061dadb92d22c6accc6161c9063e` | `git rev-parse HEAD` in clone |
| Commit date | 2026-11-10 21:19:38 +0700 | `git log -1 --format=%ad` |
| Commit subject | `fix(opencode): do not break every request when the proxy URL is empty or invalid (#4750)` | `git log -1` |
| Branch | `main` (shallow clone, grafted) | `git log -1 --format=%d` |
| Latest release tag | `v0.44.0` → `b21479e0fa84` | GitHub tags API; tag commit ≠ HEAD |
| Release date | 2026-11-10T01:58:31Z | GitHub releases API |
| Version in tree | `0.44.0` | `pyproject.toml:7`, `.release-please-manifest.json` |
| Created | 2026-01-07T19:58:51Z | GitHub API |
| Last push | 2026-11-10T14:44:53Z | GitHub API |
| Stars / forks / open issues | 79,290 / 6,199 / 275 | GitHub API |
| Commits | ~3,663 (`Link: page=3663`) | GitHub commits API |
| Contributors | ≥100 (API cap); 3,258 contributions in top 100 | GitHub contributors API |
| PyPI downloads | 292,636 last 30 days | pypistats.org API |
| npm downloads | 151,926 last 30 days | api.npmjs.org |
| Primary GitHub language | Python | GitHub API |
| Archived | No | GitHub API |

**License (verbatim, first/last lines):**

```
LICENSE:1-2      Apache License
                 Version 2.0, January 2004
LICENSE:176      END OF TERMS AND CONDITIONS
LICENSE:178      Copyright 2025 Headroom Contributors
```

- 190 lines, CRLF throughout, 10,960 bytes raw (10,770 with CRLF normalised to LF).
- **SPDX field:** `pyproject.toml:12` → `license = "Apache-2.0"`; `Cargo.toml:25` →
  `license = "Apache-2.0"`; `sdk/typescript/package.json:138` → `"license": "Apache-2.0"`.
  PyPI metadata: `license_expression = Apache-2.0`. npm: `Apache-2.0`.
- **No `SPDX-License-Identifier` headers in any source file** (0 hits across all `.rs`;
  1 file with "Copyright" text of 224 `.rs`; 1 of 583 `.py`). Reliance is on the root
  `LICENSE` file only — a normal but slightly weak practice.
- **`NOTICE` exists** (53 lines): "Headroom / Copyright 2025 Headroom Contributors / This
  product includes software developed by the Headroom Contributors." plus third-party
  attributions for tiktoken, Pydantic, sentence-transformers, FastAPI, NumPy, Tailwind,
  Alpine.js.
- **Textual deviation from canonical Apache-2.0:** `LICENSE:51` reads
  "submitted to **the** Licensor for inclusion in the Work…" whereas
  `https://www.apache.org/licenses/LICENSE-2.0.txt:52` reads "submitted to Licensor…".
  Everything else is word-identical (verified by diffing token streams up to
  `END OF TERMS AND CONDITIONS`). This is an editorial artefact, not a licence change, but it
  means the file is not a byte-exact copy of the canonical text. When redistributing, ship
  this file verbatim and cite canonical Apache-2.0; do not "fix" it.

---

## 3. Headroom: technical facts

### 3.1 Languages, sizes, build system

| Layer | Size | Notes |
|---|---|---|
| Python package `headroom/` | 583 files, 254,765 lines | CLI, proxy, transforms, telemetry, memory, evals |
| Python tests `tests/` | 1,122 files, 373,114 lines | Largest single component of the repo |
| Rust workspace `crates/` | 224 files, 94,443 lines | `headroom-core` 51,478; `headroom-proxy` 38,874; `headroom-py` 1,934; `headroom-parity` 1,109; `headroom-simulators` 1,048 |
| TypeScript `sdk/typescript/src` | 18 files, 3,759 lines | HTTP client + adapters only |
| Docs | 107 `.md` files, 28,455 lines | plus a Next.js docs site under `docs/` |

- **Build:** `pyproject.toml` with `build-backend = "maturin"`;
  `[tool.maturin] module-name = "headroom._core"`, `python-source = "."`,
  `manifest-path = "crates/headroom-py/Cargo.toml"`, `features = ["extension-module"]`.
- **Rust workspace members:** `crates/headroom-core`, `headroom-proxy`, `headroom-simulators`,
  `headroom-py`, `headroom-parity` (`Cargo.toml:3-9`). `headroom-py` is excluded from
  `default-members` because it needs maturin.
- **Python floor:** `requires-python = ">=3.11"`; PyO3 `abi3-py310` (`Cargo.toml:64`).
- **Wheels published for 0.44.0 (6 files):** `cp310-abi3` for
  `macosx_10_12_x86_64`, `macosx_11_0_arm64`, `manylinux_2_28_aarch64`,
  `manylinux_2_28_x86_64`, `win_amd64` (15.7–15.9 MB each) plus a 3.6 MB sdist.
- **The Python package hard-depends on the compiled extension:** `headroom/transforms/smart_crusher.py`
  begins "The `headroom._core` extension is a hard import: there is no Python fallback.";
  13 Python modules import `headroom._core` directly.

### 3.2 Architecture and module boundaries

```
agent / app
   │
   ▼
Headroom pipeline  (headroom/pipeline.py:49-63 canonical stages:
   setup → pre_start → post_start → input_received → input_cached →
   input_routed → input_compressed → input_remembered → pre_send →
   post_send → response_received → outcome_observed)
   │
   ├── CacheAligner            detector-only; never rewrites the prefix
   ├── ContentRouter           picks a compressor per content type
   │     ├── SmartCrusher      JSON arrays (Rust, statistical)
   │     ├── LogCompressor     pytest/npm/cargo/make/jest/generic logs (Rust)
   │     ├── CodeCompressor    tree-sitter AST (gated off by default)
   │     ├── SearchCompressor  grep/ripgrep result shape (Rust)
   │     ├── DiffCompressor    unified diff (Rust)
   │     ├── Tabular/Config    CSV/TSV/markdown tables, YAML/TOML/INI
   │     ├── HtmlExtractor     article extraction
   │     ├── TextCrusher       dense-line eliding (Rust)
   │     └── Kompress          ModernBERT token classifier (optional ML)
   ├── CrossTurnDedup          verbatim back-references across turns
   ├── ReadLifecycle           stale/superseded Read replacement
   ├── RelevanceSplit          BM25 / bge-small / hybrid KEEP-vs-DROP
   └── CCR                     CompressionStore + retrieve-tool injection
```

Module boundaries worth knowing:

- `crates/headroom-core` is the algorithm crate. It is `#![forbid(unsafe_code)]`
  (`crates/headroom-core/src/lib.rs:1-5`) and has **no PyO3 dependency** — the FFI shim lives
  only in `headroom-py`. Modules: `auth_mode`, `cache_control`, `ccr`, `compression_policy`,
  `offline`, `relevance`, `rollout`, `signals`, `tokenizer`, `transforms`, plus `hf_cache` and
  `onnx_cpu` (feature `ml`).
- `crates/headroom-proxy` is the Rust proxy binary (38.9k lines). `REALIGNMENT/10-phase-H-python-retirement.md`
  states the plan: delete the Python FastAPI proxy and make the Rust proxy canonical. **Python
  API churn should be assumed.**
- `crates/headroom-py` exposes `headroom._core` (SmartCrusher, tag protector, log compressor,
  diff compressor, keyword registry, tokenizer). Its docstring says the in-process PyO3 bridge
  was chosen over IPC because "Any IPC / subprocess / RPC bridge would dominate the cost we're
  trying to save."

### 3.3 Public APIs / interfaces

| Surface | Entry point | Notes |
|---|---|---|
| Python one-call | `from headroom import compress` | `compress(messages, model="claude-sonnet-4-5-20250929", model_limit=200000, optimize=True, hooks=None, config=None, **kwargs)` — `headroom/compress.py:213` |
| Python config | `CompressConfig` | `mode` (`None` \| `"agent"` at `:163`), `verify_lossless` (`:177`), `compress_user_messages=False` (`:106`), `compress_system_messages=True`, `protect_recent=4`, `protect_analysis_context=True`, `frozen_message_count=0`, `target_ratio` (`:133`) |
| Python client | `HeadroomClient`, `OpenAIProvider`, `AnthropicProvider` | Wraps an SDK client |
| Python universal | `headroom.compression.UniversalCompressor` | **Marked deprecated** in `headroom/compression/__init__.py:3-8` |
| Python misc | `SharedContext`, `compress_spreadsheet`, `densify` | Cross-agent context sharing; xlsx ingestion |
| CLI | `headroom` → `headroom.cli.main:main`; `headroom-cache-ttl` → `headroom.cache.ttl_estimator:main` | `[project.scripts]` |
| Proxy | `headroom proxy --port 8787 [--mode token\|cache]` | FastAPI app `create_app` at `headroom/proxy/server.py:3759`; routes `/v1/messages`, `/v1/chat/completions`, `/v1/responses`, `/v1/compress` (`server.py:6585`), `/v1/retrieve`, `/health`, `/stats`, `/metrics`, `/dashboard` |
| MCP | `headroom_compress`, `headroom_retrieve`, `headroom_stats` | `headroom/ccr/mcp_server.py:82-84`; registry manifest `server.json` (stdio, `uvx --from headroom-ai[mcp]`) |
| TypeScript | `import { compress } from 'headroom-ai'` | **Async HTTP call to `http://localhost:8787`** (`sdk/typescript/src/client.ts:44`); adapters for Vercel AI SDK, OpenAI, Anthropic, Gemini |
| Agent wrap | `headroom wrap <agent>` | claude, codex, grok, copilot, cursor, aider, opencode, cline, continue, goose, openhands, openclaw, vibe, omp, zcode, droid |

### 3.4 Compression strategies actually implemented

| Strategy | Where | What it really does |
|---|---|---|
| **Statistical JSON array compression** | `crates/headroom-core/src/transforms/smart_crusher/` (23 modules) | Strategy enum `None/Skip/TimeSeries/ClusterSample/TopN/SmartSample` (`types.rs:18`). Adaptive K via a Kneedle curve over bigram coverage; SimHash near-duplicate detection; zlib validation that the subset preserves diversity; mandatory retention of error/anomaly items (>2σ); 30 % head / 15 % tail / 55 % importance split. Arrays of dicts, strings, numbers and mixed types; nesting to depth 5 |
| **Log / build-output compaction** | `transforms/log_compressor.rs` | Format dispatch (pytest, npm, cargo, make, jest, generic); stack-trace state machine that keeps blank lines inside Python tracebacks; conservative dedupe that normalises only the trailing region after `:`/`=` |
| **AST code compression** | `transforms/code_compressor.rs`, `tree-sitter` + 8 grammars | Keeps imports/signatures/types, compresses bodies. **Effectively off by default**: `min_tokens_to_compress=50`, `min_chars_for_block_compression=500`, `protect_recent_code=4`, and `protect_analysis_context=True` disables all code compression if the last user message says "analyze/review/explain/fix/debug/optimize/error/bug" (`wiki/LIMITATIONS.md`) |
| **Search / diff / tabular / config / HTML** | `search_compressor.rs`, `diff_compressor.rs`, `transforms/{tabular,config}_compressor.py`, `html_extractor.py` | Format-aware eliding; unified-diff hunk ranking |
| **Cross-turn verbatim dedup** | `headroom/transforms/cross_turn_dedup.py` | Replaces a later verbatim span with a pointer to an earlier block. Invariants: prefix-monotonic (appending a turn never rewrites an earlier one, so the cache prefix stays byte-stable) and keep-earliest |
| **Read lifecycle** | `headroom/transforms/read_lifecycle.py` | Detects Reads that are *stale* (file edited after read) or *superseded* (re-read) and swaps them for markers + CCR hashes. The module's own docstring claims "75 % of Read output bytes fall into these two categories: 67 % stale, 12 % superseded, only 20 % fresh" — note those figures do not sum consistently (67+12=79, 79+20=99); treat as indicative, not measured |
| **Prompt-conditioned KEEP/DROP** | `headroom/transforms/relevance_split.py`, `headroom/relevance/{bm25,embedding,hybrid}.py` | Scores segments against the user prompt + triggering tool args; BM25 default, bge-small embeddings optional |
| **Lossless format-native compaction** | `headroom/transforms/lossless_compaction.py`, `compaction_codec.py` | ANSI stripping, run collapsing, repeated-block folding, CSV-schema densification — all with exact inverses, self-verified at runtime, reverting if the round-trip fails |
| **ML extractive compression** | `headroom/transforms/kompress_compressor.py` → `chopratejas/kompress-v2-base` | ModernBERT-base + LoRA token classifier; per-token keep/drop; output is always a **subsequence** of the input (no decoder). Optional `[ml]` extra. 274 MB int8 ONNX, CPU ONNX-Runtime |
| **Cache alignment** | `headroom/transforms/cache_aligner.py` | **Detector only** — it finds UUIDs, ISO-8601 timestamps, JWTs, hex hashes in the system prompt and *warns*; it never rewrites (the old rewrite path was removed for violating invariant I2) |
| **Live-zone enforcement** | `crates/headroom-core/src/cache_control.rs`, `transforms/live_zone.rs` | Computes the frozen prefix from Anthropic `cache_control` markers (`compute_frozen_count`) and only mutates blocks beyond it. Dispatchers exist for Anthropic Messages (`live_zone.rs:928`), OpenAI Chat (`:2236`) and OpenAI Responses (`:2693`); **no Gemini dispatcher in this commit** |
| **Cold-prefix recompat** | `headroom/transforms/cold_prefix.py`, `HEADROOM_COLD_RECOMPACT` | Fermat's "idle compression" analogue: when the cache TTL has provably lapsed, do the aggressive rewrites that would otherwise bust a warm prefix |
| **Output shaping** | proxy, `HEADROOM_OUTPUT_SHAPER=1` (off by default) | Appends a terseness note at the *end* of the system prompt so the cache prefix still hits |

**Not implemented: no LLM-based semantic summarisation anywhere.** Grepping for summarizers
returns only deterministic helpers (`compression_summary.py` lists dropped function/class names
from the AST; `summarize_routing_markers` labels pipeline stages). This is a deliberate design
choice — determinism is what keeps the prompt cache stable — and it is the single biggest
architectural difference from Fermat, whose prose compression *is* a model.

### 3.5 Reversibility / original-store design (CCR)

- **Store:** `CompressionStore` (`headroom/cache/compression_store.py:222`), thread-safe,
  LRU with capacity eviction, keyed by content hash.
- **Default TTL:** `DEFAULT_CCR_TTL_SECONDS = 1800` (`compression_store.py:55`), overridable via
  `HEADROOM_CCR_TTL_SECONDS`.
- **Backends:** `sqlite` is the default for the proxy path via `get_compression_store()`
  (restart-safe, `workspace_dir()/ccr_store.db`); a directly constructed `CompressionStore()`
  defaults to `memory`; `redis` is selectable via `HEADROOM_CCR_BACKEND`
  (`headroom/cache/backends/__init__.py:1-27`). Persistence is thus on by default in the proxy,
  not opt-in. `docs/platform-feature-matrix.json` nevertheless rates `ccr_persistence`
  "partial" on macOS and Windows.
- **Wire marker:** `<<ccr:HASH,KIND,SIZE>>` and the row-offload form `<<ccr:HASH N_rows_offloaded>>`,
  hash 12–24 hex chars (`headroom/ccr/marker_resolution.py:30-34`). Markers are resolved
  inline on the response path.
- **Retrieval tool:** injected as `headroom_retrieve` (`headroom/ccr/tool_injection.py:22`),
  plus `headroom_compress` and `headroom_stats` in MCP mode. Injection is skipped when an MCP
  server already exposes the tool, to avoid duplicates.
- **Lossless mode:** `compress(..., mode="agent")` disables CCR *and* ML text compression,
  forces `verify_lossless`, and reverts any message that does not provably round-trip
  (`headroom/compress.py:163-178`). This is the mode that is safe for a tool result the agent
  will read back.
- **Redaction:** stored payloads pass through a secret-key/value regex
  (`compression_store.py:68,121`) before being persisted or preview-logged. Payload previews in
  logs are off unless `HEADROOM_LOG_PAYLOAD_PREVIEW` is set.

### 3.6 Security and protection features (implemented, not marketing)

| Control | Evidence |
|---|---|
| Refuses to start on an unauthenticated non-loopback bind | `headroom/proxy/bind_policy.py:54` (`HEADROOM_ALLOW_UNAUTHENTICATED_BIND` is the explicit ack) |
| Loopback-only gates on `/admin`, `/debug`, `/stats-history`, `/v1/retrieve/*`, `/v1/telemetry/*` | `headroom/proxy/server.py:4739-4775, 6125-6332` |
| Per-request bypass | `x-headroom-bypass: true` (`headroom/proxy/compression_decision.py:18`) |
| Owner-only log files; redaction helpers | `headroom/log_safety.py`, `headroom/proxy/request_log_redaction_policy.py` |
| SHA-256-pinned external binaries, fail-closed | `headroom/binaries.py:1-35`; `headroom/tools.json` pins `difft` 0.64.0, `scc` 3.5.0 and `codebase-memory-mcp` v0.8.1 (`ast-grep` comes from PyPI); escape hatch `HEADROOM_BINARIES_ALLOW_UNVERIFIED` (`binaries.py:21`) is loudly logged when used |
| Supply-chain pin with a documented CVE reason | `pyproject.toml` excludes `ast-grep-cli==0.44.1` ("compromised supply-chain build shipping an info-stealer `sg.exe`") |
| Air-gap switch | `HEADROOM_OFFLINE=1` (`headroom/offline.py`), honoured by the Python and Rust paths (parity test `tests/test_offline_egress_chokepoint.py`) |
| Deny-list for dependency licences | `deny.toml` allows MIT / Apache-2.0 / BSD / ISC / Unicode / CC0 / Zlib / 0BSD / MPL-2.0 |
| SECURITY.md disclosure process | 48 h ack, 7-day critical target, email `security@headroomlabs.ai` |

**Telemetry posture — read carefully before adopting.** Two independent switches
(`headroom/telemetry/beacon.py:1-14`):

- `HEADROOM_TELEMETRY` — local aggregation only, **off by default, opt-in**.
- `HEADROOM_BEACON` — **on by default, opt-out**; uploads an anonymous, content-free session
  summary via OTLP/HTTP JSON, keyed to a persisted `install_id`
  (`headroom/telemetry/session.py:571-607`). Disable with `HEADROOM_BEACON=off`,
  `HEADROOM_TELEMETRY=off`, `DO_NOT_TRACK=1`, or offline mode.

This does not contradict README:41 ("no prompt or file content is sent anywhere to be
compressed") — the beacon is content-free — but any deployment of MCO on top of Headroom must
set `HEADROOM_BEACON=off` explicitly, because the default is egress.

### 3.7 Dependencies

**Python base (`pyproject.toml:60-95`, 12 direct):** `tiktoken`, `pydantic`, `litellm`,
`click`, `rich`, `opentelemetry-api`, `ast-grep-cli`, `pyyaml`, `tomlkit`, `truststore`,
`hf-xet`, `filelock`. **31 extras**, of which the material ones are:

- `[proxy]` (`pyproject.toml:103`): fastapi, uvicorn, orjson, httpx, openai, mcp, magika,
  zstandard, websockets, python-socks, onnxruntime (version-gated per platform), transformers,
  watchdog, sqlite-vec.
- `[code]` (`:157`): `tree-sitter-language-pack` (<1.0 pinned), `tree-sitter`.
- `[ml]` (`:164`): `torch`, `transformers`, `huggingface-hub` — pulls the Kompress model.
- `[all]` (`:386-388`) = proxy, code, relevance, image, reports, otel, html, mcp, spreadsheet.
- Others: `memory`, `vector` (hnswlib, needs a C++ toolchain), `memory-stack` (mem0ai, qdrant,
  neo4j), `bedrock`, `redis`, `evals`, `voice`, `pytorch-mps`, `proxy-prod` (gunicorn, Unix-only).

**Rust `headroom-core` (34 direct deps):** serde/serde_json (with `preserve_order`,
`arbitrary_precision`, `raw_value` — needed for byte-faithful JSON passthrough), `tiktoken-rs`,
`tokenizers`, `hf-hub` (blocking ureq + rustls), `md-5`, `sha2`, `blake3`, `dashmap`, `regex`,
`icu_segmenter`, `flate2`, `unidiff`, `aho-corasick`, `rayon`, `toml`, `rusqlite` (bundled
SQLite), `redis` (optional), `http`, `tree-sitter` 0.27.1 + 8 grammar crates, and optional
`magika` / `fastembed` / `ort` (`=2.0.0-rc.12`, `load-dynamic`) under the default `ml` feature.

Lockfile sizes: 268 packages in `uv.lock`, 549 in `Cargo.lock`. No `GPL` strings in
`uv.lock`; `deny.toml` would have blocked GPL on the Rust side.

### 3.8 Platform assumptions

- Classifier says `Operating System :: OS Independent`; CI exercises ubuntu-latest,
  windows-latest and macos-latest; wheels ship for macOS x86_64/arm64, glibc ≥2.28 aarch64/x86_64,
  and win_amd64.
- **Not** Unix-only. `headroom/_fileperms_windows.py` deliberately implements Windows
  reparse-point-safe file opening (`FILE_FLAG_OPEN_REPARSE_POINT`) rather than assuming POSIX
  symlink semantics — so symlink handling is explicit, not incidental.
- `proxy-prod` (gunicorn) is Unix-only by design.
- **Windows is the weakest platform in practice.** `docs/platform-feature-matrix.json`
  (9 tracked features): Windows = 2 covered, 5 partial, 2 **blocked** (`init_cli`,
  `wrap_prepare_only`). macOS = 5 covered, 4 partial, 0 blocked. Linux = 9 of 9 covered.
- No shell dependency for the core library; the proxy fetches `difft` and `scc` binaries at
  startup (pinned, cached per user), and `headroom wrap` shells out to the agent CLI.
- **No WASM target anywhere** (0 hits for `wasm32`/`wasm-bindgen` across `crates/`). `rusqlite`
  (bundled C SQLite), `tree-sitter` C grammars and `ort` make a browser build non-trivial.

### 3.9 Test / benchmark setup

- 1,122 test files, 373k lines; 1,045 `#[test]` in `headroom-core`.
- Byte-parity harness: `tests/parity/record_{smart_crusher,text_crusher,embedding}.py` +
  230 fixture files in 13 groups (`smart_crusher`, `log_compressor`, `code_aware_compressor`,
  `diff_compressor`, `cache_aligner`, `ccr`, `content_detector`, `kompress`, `tokenizer`, …).
  The Rust port's module docs say fixtures exist to guarantee byte-equality with the Python
  original.
- CI workflows: `ci.yml` (Rust ext built once and shared, 4 parallel pytest shards, offline
  model cache), `rust.yml`, `sdk-typescript.yml`, `security.yml`, `codeql-triage.yml`,
  `tools-hash-refresh.yml` (fails the build if a binary SHA pin is missing or stale).
- ~30 benchmark scripts under `benchmarks/`.

### 3.10 Published numbers and their methodology (and what is wrong with them)

| Claim | Number | Method (as documented) | Assessment |
|---|---|---|---|
| README "Proof" table | 21 % / 57 % / 42 % / 30 % fewer tokens on 4 agent scenarios | `benchmarks/index_proof_table.py --seed 20260902`; `README.md:190-195` | **Reproducible but synthetic.** The generators are seeded `random` builders that imitate MCP output *shapes* (`benchmarks/real_world_agent_benchmark.py:1-25`). The file says "This is NOT synthetic data - these are actual output formats from production MCP servers" — the *formats* are real, the *bytes* are generated. Legitimate for token counting, not evidence of real-world savings |
| GitHub repo description | "20 % fewer tokens for coding agents, 60-95 % for JSON" | unspecified | Marketing summary; lower than the README's own 21–57 % and inconsistent with the 66 % aggregate in `wiki/benchmarks.md` |
| `wiki/benchmarks.md` | JSON 90.6 % / 83.1 %; shell 85.5 %; build log 93.9 %; grep 0 %; Python source 0 %; total 66.1 %; 5 ms | "Apple M-series (CPU), headroom v0.5.18" | Internally coherent; note grep and source code compress to **0 %** — matching the code-gate analysis in §3.4 |
| README latency | 0.21 ms p50 at 10K tokens, 1.4 ms at 100K | unspecified harness (`README.md:202-203`) | **Contradicted by the repo's own older benchmark.** `wiki/LATENCY_BENCHMARKS.md` (captured 2026-02-24 on v0.3.7, macOS arm) reports 189 ms p50 at 10.2K tokens and 12,213 ms at 502.6K tokens. Different versions *and* possibly different code paths (Rust fast path vs Python), but the two cannot both be "the" latency. Do not quote either without measuring |
| Accuracy suite | GSM8K 0.870→0.870; TruthfulQA 0.530→0.560; SQuAD v2 97 % at 19 % compression; BFCL 97 % at 32 % | `python -m headroom.evals suite --tier 1`, N=100 | Honest: README itself states the TruthfulQA delta is inside the confidence interval. N=100 is small |
| HTML extraction | F1 0.919, precision 0.879, recall 0.982, 94.9 % compression | Scrapinghub article benchmark, 181 pages | Their own table shows trafilatura at 0.958 F1 — a *higher* F1 than Headroom. The framing advantage is recall, which they argue matters for LLM use. Fair, but not a win on the headline metric |

---

## 4. Headroom: implemented vs claimed

| Claim | Status | Evidence |
|---|---|---|
| "Compresses everything your AI agent reads" | **Partly** — tool messages and (optionally) system messages; user messages skipped by default | `CompressConfig.compress_user_messages = False` |
| "Same answers, fewer input tokens" | **Plausible, weakly evidenced** — N=100 evals; code and grep compress 0 % | `wiki/benchmarks.md`, README accuracy table |
| "Reversible (CCR)" | **Implemented** — store + markers + `headroom_retrieve`; SQLite-backed by default on the proxy path, 1800 s TTL | `compression_store.py:55`, `backends/__init__.py:3-10`, `marker_resolution.py:34`, `tool_injection.py:22` |
| "Cache-aligned prefix optimisation" | **Implemented as detection + frozen-prefix discipline**, *not* as prefix rewriting | `cache_aligner.py:1-20`, `cache_control.rs:1-20` |
| "Semantic summarisation" | **Not implemented** | no LLM summarizer in tree; `compression_summary.py` is AST-derived labels |
| "AST code compression, 8 languages" | **Implemented but gated off by default** | `wiki/LIMITATIONS.md` "Code Compression" |
| "Works with any LLM client / any language" | **Via the proxy**, yes. In-process, only Python and Rust; the TS SDK is HTTP-only | `sdk/typescript/README.md:6-8`, `client.ts:44` |
| "Runs locally; nothing is sent to be compressed" | **Accurate for content.** Beacon is on by default (content-free); Kompress downloads weights from HF on first use; `difft`/`scc` binaries are fetched from GitHub at proxy start | `beacon.py:9`, `binaries.py:1-35` |
| "Never drops messages" | **By design now** — the live-zone refactor retired message-dropping; compression is intra-message | `llms.txt:31`, `REALIGNMENT/04-phase-B-live-zone.md` |
| Cross-agent memory, `headroom learn`, output shaping, model routing | **Implemented** (some opt-in) | `shared_context.py`, `headroom/learn/`, `HEADROOM_OUTPUT_SHAPER`, `HEADROOM_MODEL_ROUTER_ENABLED` |
| Enterprise features ("more savings, on-prem, deep attribution") | **Not in this repo.** `README.md:684-695` states "Everything in this repo stays open source under Apache 2.0" | `headroom/cache/registry.py:20-27` mentions `tier="enterprise"` but no implementation exists; `license_env.py` only gates an optional usage reporter |

---

## 5. Fermat / Quotient Labs

### 5.1 Company and product facts (Belegt)

| Fact | Value | Source |
|---|---|---|
| Company | Quotient Labs, YC Winter 2026, founded 2025, 2 employees, San Francisco | https://www.ycombinator.com/companies/quotient-labs |
| Founders | Saahil Sundaresan (Stanford CS & Linguistics; Apple, Amazon), Andrew Kuik (Stanford CS; AWS, Accenture) | same; https://www.ycombinator.com/founders/saahil-sundaresan |
| Product | "Fermat's Last Token" — a Claude Code wrapper + local proxy | https://www.quotientlabs.com/ |
| Install | `curl -fsSL https://downloads.quotientlabs.com/fermat/install.sh \| bash && fermat login` | site; installer inspected |
| Pricing | $20/mo unlimited, or 10 % of measured savings; 2-week trial | https://www.quotientlabs.com/ |
| Providers | Anthropic direct (API key or subscription) and Vertex AI; "AWS Bedrock … coming soon" | https://www.quotientlabs.com/ |
| Clients | Claude Code CLI + official VS Code extension | same |
| Public GitHub | **None.** `api.github.com/orgs/quotientlabs` and `/quotient-labs` → 404 | GitHub API, 2026-11-10 |
| Patents | **None found.** Google Patents assignee query → `total_num_results: 0` | https://patents.google.com/ |
| Docs site | **None.** `/blog` has 3 posts; `/terms`, `/privacy` → 404 | site crawl |

### 5.2 What the installer and runtime actually are (Belegt — direct artefacts)

The install script and the macOS runtime tarball are publicly fetchable, so this part is
primary-source, not marketing.

**Installer** (`https://downloads.quotientlabs.com/fermat/install.sh`, 9,233 bytes, Last-Modified
2026-11-10T03:31:05Z):

- Bash, `set -euo pipefail`. Requires `node` ≥ 20, `tar`, `shasum`, `curl`, and an existing
  Claude Code (`claude --version` must contain "Claude Code").
- Installs to `$HOME/.local/share/fermat/runtime`, writes wrappers into `$HOME/.local/bin`.
- **Moves your real `claude` binary to `claude-anthropic` and installs a shim named `claude`**
  (`preserve_existing_claude_target`, `write_node_bin`). Refuses to touch a `claude` it does
  not own. Refuses to run as root unless `FERMAT_ALLOW_ROOT_INSTALL=1`.
- Verifies the tarball against a SHA-256 from a per-target `manifest.json`.
- Supports a `mersenne` product variant via `QUOTIENT_RUNTIME_PRODUCT`.
- Stops any existing daemon by `pgrep -f <install-root>/server.js` and SIGKILLs after 5 s.
- Legacy env prefixes `FILETOFISH_*` remain in the script — evidence of a prior product name.

**Runtime manifest** (`https://downloads.quotientlabs.com/fermat/darwin-arm64/manifest.json`):

```json
{ "name": "fermat-runtime", "product": "fermat", "version": "0.1.18",
  "target": "darwin-arm64", "bytes": 10299631,
  "sha256": "505876f4a1cf4dfce1a891336309da88dfa693b26b9b0551cdf23b267694a576",
  "signed": false, "notarized": false, "created_at": "2026-11-09T20:16:15.654Z" }
```

- `darwin-x64` also exists (0.1.18, 11.2 MB, `signed: false`, `notarized: false`).
- **`linux-x64`, `linux-arm64`, `win32-x64` all return 404** as of 2026-11-10 → the product is
  macOS-only at this snapshot despite the "drop-in" framing.

**Runtime contents** (29 MB unpacked, 259 files):

| Path | Size | Nature |
|---|---|---|
| `lib/fermat-runtime/server.js` | 1.09 MB | Proxy daemon — **obfuscated** (`const _0x…` string array rotate) |
| `lib/fermat-runtime/cli.impl.js` | 1.20 MB | CLI — obfuscated |
| `fermat-mcp-dist/{daemon,bashCompress,editFacade,searchFacade}.js` | 0.35 / 0.33 / 1.64 / 1.65 MB | MCP servers — obfuscated |
| `hooks/tool-gate.mjs`, `hooks/session-lifecycle.mjs` | small | Claude Code hooks — obfuscated |
| `skills/{fermat-login,fermat-logout,fermat-whoami,fermat-org}/SKILL.md` | small | **plaintext, first-party** |
| `agents/fermat-code.md` | small | **plaintext, first-party** |
| `com.quotientlabs.fermat.proxy.plist` | small | launchd agent, `RunAtLoad` + `KeepAlive` |
| `node_modules/` | — | only `jsonc-parser` at top level; MCP dir bundles sharp/node-pty |

- **No `LICENSE`, `EULA`, `NOTICE` or `COPYING` anywhere in the artifact** (only third-party
  `node_modules/*/LICENSE` files). Redistribution/derivative rights are therefore unspecified.
- Obfuscation is deliberate: every first-party JS bundle begins with a javascript-obfuscator
  style decoder prologue. Strings are not recoverable by simple grep.

### 5.3 Documented method (from first-party plaintext artefacts and the blog)

**From `skills/fermat-login/SKILL.md`** — the most concrete first-party list of what activates:

> "All product features are auth-gated — without sign-in the daemon is a transparent
> passthrough and you get plain Claude Code with no cost savings."

Activated after sign-in:

1. Bash `tool_result` compression (daemon proxies → applies compaction)
2. System addendum injection
3. Idle context optimization
4. Live text compression
5. **PostHog telemetry flowing under the user's identity**
6. MCP Search + Edit callable
7. **Vanilla file tools (Read, Edit, Grep, Glob, Write, NotebookEdit) blocked by the
   PreToolUse hook — the model is forced onto MCP Search/Edit**

That last item is architecturally significant: Fermat's savings are inseparable from
*removing tools the model would otherwise use*, which is why the benchmark cannot attribute
its result to compression alone (see §5.5).

**From `agents/fermat-code.md`:** `mcp__fermat-search__Search` replaces Read/Grep/Glob, and
`mcp__fermat-edit__Edit` replaces Edit/Write/NotebookEdit; Bash is reserved for build/test/shell.

**From the blog and site** (Marketing unless noted):

- Home page "three theorems": (1) semantic context pruning — older context optimised while
  recent instructions/tool relationships/task-critical state stay intact, "seamlessly
  integrates with Anthropic's prompt caching"; (2) optimised agent tools; (3) quality-preserving
  compression before cache writes, with "fail-soft passthrough when compression is unsafe".
- "You Can't Just Caveman Your Way Into Savings" (2026-09-12) enumerates **four attack arms**:
  tool-result compression; more efficient tools (batched Search/Edit); prose compression with
  "a dedicated model, rather than … an instruction"; idle context optimisation after the
  prompt-cache TTL.
- Prose post (2026-08-14): "Fermat has a small prose compression model … other than saying it
  isn't an LLM, [we won't get into details]". It "drops low-value tokens while preserving …
  file names/paths, tables, and code blocks verbatim", applied **at write time**, before the
  message enters the cache.
- Idle post (2026-08-27): compression runs **in the 300 s cache-TTL window**; context is split
  into "episodes — semantically coherent blocks"; the design preserves working state (goal,
  state, next action, constraints, verification, blockers, decisions, exact files/commands,
  dead ends). "We unfortunately can't share more of the details though — sorry!"

**Belegt from the blog — a genuinely useful cost model** (independently checkable against
Anthropic's published pricing):

> prompt-cache writes cost 12.5× cache reads ($6.25/Mtok vs $0.50/Mtok on Opus), so overwriting
> context on every request is net-negative unless you cut ≥92 % each time; therefore compress
> only after the 300 s TTL has lapsed.

That reasoning is sound and is the same constraint Headroom encodes as
`cache_write_multiplier=1.25 / cache_read_multiplier=0.1` (`headroom/cache_economics.py:12-13`)
— note the *ratio* (12.5×) matches; the absolute 1.25× is relative to base input, not to cache
reads.

### 5.4 Architecture claim that matters most (Belegt, and it contradicts the home page)

`https://www.quotientlabs.com/enterprise`:

> "We do not store your prompts, code, tool outputs, or agent traces. We retain only
> content-free operational data… **However, Fermat's context optimization and prose
> compression temporarily route selected context through our cloud-hosted compression
> models.**"

and then introduces **Mersenne**, an enterprise build that "performs all Quotient optimization
locally".

Meanwhile the home page says "Fermat runs Claude Code through a local wrapper and lightweight
proxy". Both can be true (local proxy, cloud model for compression), but the home page's
framing obscures that **context leaves the machine**. For MCO this is decisive: Fermat is not a
local-first design, and its prose/idle compression depends on a vendor endpoint.

### 5.5 Evidence grading of Fermat claims

Labels: **Belegt** = verifiable from a primary artefact (installer, runtime file, published
harness, provider pricing); **Marketing** = vendor assertion, not independently verified;
**Hypothese** = my inference, explicitly flagged.

| # | Claim | Grade | Assessment |
|---|---|---|---|
| 1 | Reduces Claude Code agent cost 34–51 % (47 % avg) | **Marketing**, with a *partially* auditable harness | Numbers come from `akuik/sessionbench-swe` (Apache-2.0). Aggregate artifacts and a recompute script are committed, but the Fermat arm needs a Fermat install + credentials, so **the headline cannot be independently reproduced**. Harness has 2 commits, 0 stars |
| 2 | Quality held/improved (0.832 → 0.915) | **Marketing** | `reward_frac` is the vendor's own partial-credit metric (fractional tests × an LLM rubric at temperature 0), explicitly "not SWE-Atlas's strict pass/fail rate". Delta is small (+0.07…+0.10 at K=5). Fermat *won* on quality in 13/15 — plausible, but judged partly by an LLM |
| 3 | The benchmark isolates compression | **Belegt that it does NOT**, per the harness README: "the candidate is the *whole* Fermat stack, not compression in isolation — it also swaps in Fermat's Search/Edit file-access tools (the vanilla file tools are disabled in that arm) and a tuned agent config. … this benchmark does not run [a compression-off ablation]" | This is the single most important caveat. Fermat also **blocks vanilla file tools via a PreToolUse hook** (`SKILL.md`). Cost reduction is therefore attributable to tool substitution + prompt addendum + compression jointly |
| 4 | ~94 % of cost is cache-read; that is what it compresses | **Belegt** (within the harness) | Report shows cache-read tokens at 0.52× / 0.43× / 0.45× per bundle. Consistent with the blog's own corpus analysis (tool I/O ≈ 88 % of model-visible characters) |
| 5 | Idle compression preserves working state | **Marketing** | 92.59 % overall / 93.94 % critical / 89.19 % exact-required support, 1.85 % hard loss, 79.86 % prose removed, 22.8 % total byte reduction. Judged by Claude Haiku against Claude-Haiku-generated fact cards on 6 SWE-chat sessions. Vendor-designed, vendor-run, judge from the same model family |
| 6 | Prose compression: 99.5 % fact retention at 9.5 % text reduction | **Marketing** | 500 SWE-chat samples, 2,213 Haiku fact cards, Haiku judge. Non-LLM compressor, undisclosed. Note the modest 9.5 % — the vendor themselves say it "isn't a substitute for our other optimization steps" |
| 7 | Compresses tool results and shell output | **Belegt** | `fermat-mcp-dist/bashCompress.js` exists; hooks exist; `SKILL.md` lists it |
| 8 | Blocks vanilla file tools | **Belegt** | `SKILL.md`: "vanilla file tools … **blocked** by the PreToolUse hook"; `agents/fermat-code.md` instructs the model accordingly |
| 9 | Local-only / privacy-preserving | **Marketing / contradicted** | Enterprise page: context "temporarily route[s] through our cloud-hosted compression models". Local variant is a separate product (Mersenne) |
| 10 | Telemetry | **Belegt** | `SKILL.md`: "PostHog telemetry flowing under the user's identity" |
| 11 | Works with Bedrock | **Marketing (future)** | Site: "AWS Bedrock and more coming soon" |
| 12 | Platform support | **Marketing** | macOS-only artefacts at 0.1.18; Linux/Windows target manifests 404. Artifacts unsigned and un-notarized |
| 13 | Compression method is a trained model, not an LLM call | **Marketing** | Prose post says "small prose compression model … it isn't an LLM"; no architecture, size, eval, or licence disclosed. **Hypothese:** given the reported ~9.5 % reduction and the emphasis on verbatim preservation of paths/code, this is most likely an extractive per-token keep/drop classifier — the same family as Headroom's Kompress — but nothing published confirms it |
| 14 | Patents | **Belegt: none found** | Google Patents assignee search returns 0. Absence of a *published* application is weak evidence, not proof (18-month publication lag) |

**Bottom line on Fermat:** the *diagnosis* is well argued and, where checkable, correct — tool
I/O dominates a coding-agent bill, prose is ~3 %, and cache-TTL-aware scheduling is the right
place to spend compression. The *result* is directionally credible but not independently
reproducible, conflated with tool substitution, and judged by vendor-chosen LLM instruments.
No algorithm is disclosed.

---

## 6. Reuse options and trade-offs

### 6.1 Option A — Wrap Headroom's proxy as a sidecar (lowest effort)

MCO (TypeScript) runs `headroom proxy --port 8787` as a child/sidecar and POSTs to
`/v1/compress`, exactly as `headroom-ai`'s own TS SDK does.

**Pros:** a working, tested engine on day one; per-content-type routing already built; the
`/v1/compress` contract is stable enough that the vendor's own TS SDK depends on it; no Rust
toolchain in MCO's build.

**Cons:**

- A 15–16 MB platform-specific wheel plus a Python 3.11+ runtime. MCO's install story becomes
  "install uv, install Python, install the `[all]` extra" — and `[all]` resolves to
  proxy+code+relevance+image+reports+otel+html+mcp+spreadsheet, i.e. onnxruntime, transformers,
  fastembed, sqlite-vec, watchdog, Pillow, rapidocr, trafilatura, numpy, openpyxl and jinja2 on
  top of the wheel (`pyproject.toml:386-388`). Torch is *not* included — `[ml]` and `[memory]`
  are separate opt-ins — but the installed footprint is far larger than the wheel.
- Two processes; the compression round-trip is HTTP, so latency is
  `HTTP + compress`, not the advertised 0.21 ms.
- **Version pinning is mandatory and fragile**: 0.44.0 shipped on 2026-11-10, and the repo's
  own `REALIGNMENT` plan deletes the Python proxy. A `pip` range pin will break.
- Supply chain: 268 locked transitive Python packages, plus runtime GitHub binary fetches for
  `difft`/`scc` (pinned, but still egress), plus optional HF model download.
- **Telemetry must be explicitly disabled** (`HEADROOM_BEACON=off`).

**Obligations:** ship `LICENSE` and `NOTICE` (Apache-2.0 §4(a),(d)); nothing else.

### 6.2 Option B — Compile `headroom-core` into a Node native addon (best long-term)

`crates/headroom-core` is a normal Rust library, `#![forbid(unsafe_code)]`, with **no PyO3
dependency**, and Apache-2.0 permits redistribution in binary form. A `napi-rs` (or `cxx`/`napi`)
binding around `SmartCrusher`, `LogCompressor`, `DiffCompressor`, `SearchCompressor`,
`TagProtector` and `compute_frozen_count` would give MCO an in-process engine.

**Pros:** true in-process compression; no Python; deterministic; the algorithm crate is already
written and heavily tested (1,045 Rust unit tests + 230 parity fixtures).

**Cons / blockers to plan for:**

- The crate is **not published on crates.io** (`headroom-core` → "does not exist"; the name
  `headroom` there is an unrelated audio crate). You would need a git dependency or a vendored
  copy — workable under Apache-2.0, but it means MCO tracks a moving `main`.
- **Not a designed public API.** `headroom-core` is at version `0.1.0`, its modules are
  `pub mod` for internal convenience, and the repo is mid-refactor ("Phase B/C/H"). Expect
  breaking changes.
- **Default features pull heavy native deps**: `default = ["ml"]` → `ort`
  (`load-dynamic`), `fastembed`, `magika`. Disable them (`default-features = false`) and you
  still get `rusqlite` (bundled C SQLite), `tree-sitter` + 8 C grammar crates,
  `icu_segmenter` (compiled data), `tiktoken-rs`, `tokenizers`, `hf-hub` with `ureq`+`rustls`.
  That is a large native surface for a cross-platform addon, and `rusqlite`/`tree-sitter`/`ort`
  rule out a browser/WASM build without surgery.
- Only Anthropic/OpenAI/Responses live-zone dispatchers exist; a provider-independent MCO would
  have to add its own (Gemini is absent).

**Obligations:** Apache-2.0 §4 — include `LICENSE` + `NOTICE` in the distributed bundle
(e.g. a `THIRD_PARTY_NOTICES` file), state changes if you patch the crate, no trademark use.

### 6.3 Option C — Clean-room reimplementation of the algorithms

**Legally unnecessary** — Apache-2.0 already grants the right to derive, modify and ship
closed-source. Recommend this only if you want *dependency and API independence*, not for
licence reasons.

**What is actually worth reimplementing (the ideas, not the code):**

1. **Live-zone-only mutation.** Compute the provider's frozen prefix (`cache_control` markers
   for Anthropic; implicit prefix for OpenAI/Gemini) and never touch a byte inside it. This is
   the single most important invariant, and it is a *design*, not code: `cache_control.rs:1-20`
   explains the failure mode (mutating the prefix drops the hit rate to 0 and "silently torches
   the customer's bill").
2. **Determinism over quality.** Every compressor is a pure function of its input, so the same
   tool result densifies to identical bytes on every turn. This is what makes cache-safe
   compression possible at all, and it is precisely what Fermat's model-based prose compressor
   gives up.
3. **Reversibility as a first-class property.** Store originals, emit a resolvable marker, inject
   a retrieve tool; but also offer a strictly-lossless mode with runtime round-trip verification
   (`mode="agent"`).
4. **Content-type routing with per-format compressors.** Statistical JSON-array reduction
   (Kneedle + SimHash + zlib diversity check + mandatory error/anomaly retention) and log
   compaction with a stack-trace state machine are two well-specified, testable algorithms.
5. **Cold-prefix recompat.** Do the aggressive work only when the cache has provably lapsed.
   Fermat's idle-compression insight and Headroom's `HEADROOM_COLD_RECOMPACT` are the same idea;
   Headroom's version has the added benefit of a learned TTL table
   (`headroom/cache/ttl_estimator.py`, `HEADROOM_CACHE_TTL_LEARN` → interval bounds from
   observed hits/misses).
6. **Failure modes as documentation.** `wiki/LIMITATIONS.md` is a gift: it tells you exactly
   which gates cause 0 % compression (code, grep, short payloads, malformed JSON) and why.
   Reimplement those gates rather than rediscovering them.

### 6.4 What to take from Fermat (ideas only — no code or text)

| Take | Why |
|---|---|
| The **cost model**: cache writes ≈ 12.5× cache reads on Anthropic; compress only after the TTL window | Directly checkable against provider pricing; it is the whole economic argument for *scheduling* compression rather than doing it every turn |
| The **episode/working-state** preservation target for old context: goal, state, next action, constraints, verification status, blockers, decisions, exact identifiers, dead ends | A better specification of "what must survive" than "the main points". Usable as an eval rubric without copying any text |
| The **fact-card evaluation methodology**: generate atomic checkable facts (critical/supporting/exact-required), grade compressed output per fact with a 5-label judge | Reusable eval design. Headroom has nothing equivalent for *loss* measurement; this is the more rigorous idea in the space |
| The **honest scoping** of the "caveman" critique: tool I/O ≈ 88 % of model-visible characters; prose ≈ 3 %; deleting *all* prose saves ~3.8 % | Independently useful prioritisation constraint for MCO: do not spend engineering on prose |

**Do not take:** the tool-substitution strategy (blocking Read/Grep/Glob and replacing them with
bespoke Search/Edit MCP tools). It is conflated with the compression result, it breaks
compatibility with the host agent's normal workflow, and it makes benchmark attribution
impossible.

### 6.5 Recommended shape for MCO

> **Own the engine in TypeScript (or in a slim Rust core with a `napi` binding), borrow
> Headroom's invariants and algorithms under Apache-2.0, and use its source as the executable
> specification. Use `akuik/sessionbench-swe` (Apache-2.0) as the evaluation harness, and treat
> Fermat's public numbers as a target to beat rather than a component to integrate.**

Concretely:

1. **Borrow now (allowed, cheap):** live-zone/frozen-prefix computation, the CCR marker +
   retrieval contract, the lossless-compaction round-trip verification pattern, the
   `CompressionPolicy` per-auth-mode idea (aggressive for PAYG, conservative for subscription),
   and `wiki/LIMITATIONS.md`'s gate list.
2. **Port selectively:** SmartCrusher and LogCompressor are the two highest-yield, most
   self-contained algorithms, both with parity fixtures that let you verify a port. Consider
   reading the Rust rather than linking it.
3. **Do not depend on** Headroom's Python package or proxy for a shipping product unless you
   accept a Python runtime. Do not depend on Fermat at all.
4. **Make provider-independence explicit:** the only provider-specific thing you need from
   Headroom is the frozen-prefix computation. It exists for Anthropic `/v1/messages` (explicit
   `cache_control` markers → `compute_frozen_count`) and for OpenAI Chat Completions / Responses.
   **There is no Gemini live-zone dispatcher** (`grep compress_gemini crates/` → 0 hits), so an
   MCO targeting Gemini must compute its own implicit prefix boundary.

---

## 7. Security and supply-chain assessment

### 7.1 Headroom

| Risk | Detail | Severity |
|---|---|---|
| **Blast radius is the whole prompt** | A context-optimisation layer sits in the request path with the operator's credentials. Headroom's own `bind_policy.py` documents a pre-0.40 hole where `HEADROOM_HOST=0.0.0.0` produced an unauthenticated relay to the upstream provider. Fixed, but illustrates the class | High if exposed |
| **Velocity vs auditability** | ~3,663 commits and 79 k stars in 10 months; 275 open issues; `REALIGNMENT/` documents a large in-flight refactor with two live implementations (Python + Rust) that must stay byte-identical | Medium — pin and read changelogs |
| **Dependency surface** | 268 locked pip packages, 549 crates, 31 extras. `[all]` = proxy + code + relevance + image + reports + otel + html + mcp + spreadsheet, so it pulls `onnxruntime`, `transformers`, `fastembed`, `sqlite-vec`, `watchdog`, Pillow, `rapidocr`; `[ml]` (torch) and `[memory]` (sentence-transformers) are separate opt-ins | Medium |
| **Runtime binary fetch** | `difft` and `scc` downloaded from GitHub releases at proxy startup, SHA-256-pinned via `tools.json`, verified fail-closed | Low (well designed) |
| **Model fetch** | Kompress weights (274 MB) downloaded from HuggingFace on first `[ml]` use | Low, but an egress event and a cache-poisoning surface |
| **Beacon default-on** | Anonymous content-free summary uploaded by default; `install_id` persisted | Medium for regulated deployments — set `HEADROOM_BEACON=off` |
| **Obfuscation** | None. Full source. Reproducible wheels. This is the main reason Headroom is *safer* than Fermat | Positive |
| **Known-vulnerable pin documented** | `ast-grep-cli 0.44.1` excluded for a trojaned release; `click` and `opentelemetry-api` floors cite CVE/PYSEC ids | Positive |
| **Single-vendor control** | One org, no foundation, licence can be *changed for future versions* (Apache-2.0 is irrevocable for what you already have, but not for future releases) | Medium — vendor a snapshot |

### 7.2 Fermat

| Risk | Detail |
|---|---|
| **Obfuscated, unlicensed binary** | Every first-party bundle is javascript-obfuscator output; no `LICENSE`/`EULA` in the 29 MB artefact. You cannot audit what it does with your source code, and you have no stated rights if it breaks |
| **Replaces a binary on `PATH`** | Installer moves your real `claude` to `claude-anthropic` and installs a shim. Any uninstall failure leaves a broken agent |
| **Persistent daemon** | launchd plist with `RunAtLoad` + `KeepAlive`, i.e. restarts after crash and after login; logs to `/tmp/fermat.{out,err}.log` (world-readable location) |
| **Context leaves the machine** | Enterprise page: compression goes through "cloud-hosted compression models". For proprietary code this is a data-governance decision, not a performance one |
| **Telemetry under user identity** | `SKILL.md`: PostHog telemetry "flowing under the user's identity" (not pseudonymous) |
| **Auth-gated behaviour change** | Without sign-in the daemon is a transparent passthrough; with sign-in it injects a system addendum, blocks vanilla file tools and compresses traffic. Behaviour depends on a remote auth state |
| **Unsigned / un-notarized** | Manifest `"signed": false, "notarized": false` on macOS — Gatekeeper friction and no provenance chain |
| **`curl \| bash`** | Standard risk; SHA-256 comes from the same server that serves the tarball, so it protects against corruption, not against a compromised origin |
| **No security contact** | No `SECURITY.md`, no disclosure channel found |

### 7.3 Cross-cutting notes for MCO

- Optimisers that rewrite prompts are on the **trust boundary of an agent**. Any MCO design
  should: never mutate the frozen prefix; fail open to the original bytes on any internal error
  (Headroom does this extensively — "never raises", "fails loud" for CCR writes but reverts on
  round-trip failure); and provide a per-request bypass header.
- Reversibility is a security property, not just a quality one: if compression drops a line
  containing a credential or a test failure, the agent's downstream behaviour changes silently.
  Prefer lossless-by-default modes for tool results the agent will re-read.
- Do not ship a content-carrying telemetry path by default.

---

## 8. Unknowns and items requiring human/legal confirmation

1. **Altered Apache-2.0 text.** `LICENSE:51` deviates from canonical ("the Licensor"). Legal
   should confirm that shipping the upstream file verbatim (recommended) and citing canonical
   Apache-2.0 is sufficient, rather than substituting the canonical text.
2. **MPL-2.0 dependency scope.** `deny.toml` allowlists MPL-2.0. If any MPL-2.0 crate lands in
   the transitive graph of MCO's binary, file-level copyleft attaches to *those files*.
   Confirm which dependency (if any) actually pulls MPL-2.0 in the feature set you ship.
3. **Kompress training-data licences.** The model card
   (https://huggingface.co/chopratejas/kompress-v2-base) states the model is Apache-2.0 **but**
   that training data includes "two non-commercial sources (4.78 % of the corpus)" and
   instructs readers to consult `LICENSES.md`. Whether Apache-2.0 model weights trained partly
   on non-commercial data are safe for commercial use is a legal question, not an engineering
   one. Do not ship Kompress weights in a commercial MCO without an answer.
4. **Trademark.** Apache-2.0 §6 grants no trademark rights. MCO must not describe itself as
   "Headroom-powered" without permission. Same for "Fermat" / "Quotient Labs".
5. **Headroom's enterprise roadmap.** `README.md:684-695` says everything in the repo stays
   Apache-2.0, but the org is building a commercial Enterprise tier and `cache/registry.py`
   already has a `tier="enterprise"` concept. Confirm with counsel that a future relicensing of
   *new* versions cannot affect a snapshot you vendored (it cannot, for the snapshot — but your
   upgrade path is at their discretion).
6. **Fermat's terms of service.** `https://www.quotientlabs.com/terms` serves the app shell
   (client-side routing); `/privacy` is 404. The actual contractual terms for the trial, the
   data-processing agreement, and the licence grant on the downloaded runtime were **not
   retrievable**. Anyone considering using Fermat (even as a benchmark comparator) needs the
   signed terms, the DPA, and the sub-processor list (Anthropic? PostHog? cloud compression
   hosts?).
7. **Fermat's patent position.** Zero published applications found is weak evidence (18-month
   publication lag). If MCO adopts the episode/working-state idle-compression approach, a
   freedom-to-operate check is cheap insurance. Note that Headroom's Apache-2.0 §3 grants a
   patent licence for its contributions, which covers borrowed *Headroom* ideas, not Fermat's.
8. **Headroom's latency claims cannot both be true.** 0.21 ms p50 at 10K tokens (README) vs
   189 ms p50 at 10.2K tokens (`wiki/LATENCY_BENCHMARKS.md`, v0.3.7). Someone must benchmark the
   actual code path MCO would use before any latency promise is made externally.
9. **Which Headroom surface will exist in 12 months.** `REALIGNMENT/10-phase-H-python-retirement.md`
   plans to delete the Python FastAPI proxy and make the Rust proxy canonical. This directly
   threatens Option A (sidecar). Confirm the intended public interface before committing.
10. **Benchmark independence for Fermat.** `akuik/sessionbench-swe` is Apache-2.0 and the
    aggregate artifacts are committed, but the Fermat arm requires a Fermat install plus
    credentials, and no compression-off ablation exists. Any MCO claim that beats "47 %" must
    say which arm it beat.
11. **Fermat platform roadmap.** Only `darwin-arm64`/`darwin-x64` 0.1.18 artefacts exist; Linux
    and Windows manifests 404. Whether Linux is imminent is not published.

---

## 9. Citation index

All URLs accessed **2026-11-10**. File paths are relative to the clone at
`C:/tmp/mco-research/headroom` (commit `318e8e0`), except where noted.

**Headroom — repository and metadata**

- https://github.com/headroomlabs-ai/headroom
- https://api.github.com/repos/headroomlabs-ai/headroom (stars, forks, issues, licence, dates)
- https://api.github.com/repos/headroomlabs-ai/headroom/releases/latest (v0.44.0, 2026-11-10T01:58:31Z)
- https://api.github.com/repos/headroomlabs-ai/headroom/tags (v0.44.0 → `b21479e0fa84`)
- https://pypi.org/pypi/headroom-ai/json (0.44.0, `license_expression: Apache-2.0`, wheel list)
- https://registry.npmjs.org/headroom-ai/latest (0.44.0, Apache-2.0, no runtime deps)
- https://pypistats.org/api/packages/headroom-ai/recent (292,636 downloads / 30 d)
- https://api.npmjs.org/downloads/point/last-month/headroom-ai (151,926 / 30 d)
- https://www.apache.org/licenses/LICENSE-2.0.txt (canonical text, used for the diff)

**Headroom — in-repo**

- `LICENSE:1-2, 51, 176, 178`; `NOTICE:1-53`; `pyproject.toml:7, 12, 60, 103, 157, 164, 386-388, 500-520`;
  `Cargo.toml:3-9, 25, 64`; `sdk/typescript/package.json:138`
- `README.md:39-42` (local compression claim), `:190-195` (proof table), `:202-203` (latency),
  `:684-695` (enterprise + "everything stays Apache 2.0"), `:745`
- `llms.txt:1-40` (positioning; `:31` no-drop claim)
- `wiki/compression.md:1-60`; `wiki/ccr.md:1-50`; `wiki/LIMITATIONS.md` (code gates, JSON
  constraints, adaptive K); `wiki/benchmarks.md` (compression + accuracy numbers, methodology);
  `wiki/LATENCY_BENCHMARKS.md` (v0.3.7, 2026-02-24); `wiki/ARCHITECTURE.md:60-120`;
  `wiki/filesystem-contract.md`
- `docs/platform-feature-matrix.json` (9 features; Linux 9/9 covered, macOS 5 covered / 4 partial, Windows 2 covered / 5 partial / 2 blocked)
- `REALIGNMENT/INDEX.md`, `REALIGNMENT/10-phase-H-python-retirement.md` (Python proxy retirement)
- `headroom/__init__.py:1-80`; `headroom/compress.py:106, 133, 163, 177, 213, 457`;
  `headroom/pipeline.py:49-63`; `headroom/transforms/content_router.py:2338, 2686`;
  `headroom/transforms/smart_crusher.py:1-40` (hard `_core` import, Python retired);
  `headroom/transforms/cache_aligner.py:1-20` (detector-only);
  `headroom/transforms/cross_turn_dedup.py:1-25`; `headroom/transforms/read_lifecycle.py:1-18`;
  `headroom/transforms/relevance_split.py:1-18`; `headroom/transforms/lossless_compaction.py:1-14`;
  `headroom/transforms/compaction_codec.py:1-20`; `headroom/transforms/cold_prefix.py:1-20`;
  `headroom/transforms/compression_policy.py:53, 56`; `headroom/transforms/log_compressor.py:1-45`;
  `headroom/transforms/code_compressor.py:1-45`; `headroom/transforms/kompress_compressor.py:1-12`
- `headroom/cache/compression_store.py:55, 68, 121, 222`; `headroom/cache/backends/*` (memory,
  sqlite, redis); `headroom/cache_economics.py:12-13`; `headroom/cache/ttl_estimator.py:1-20`
- `headroom/ccr/tool_injection.py:22`; `headroom/ccr/marker_resolution.py:30-34`;
  `headroom/ccr/mcp_server.py:7-9, 82-84`
- `headroom/telemetry/beacon.py:1-14, 60-80`; `headroom/telemetry/session.py:571-607`
- `headroom/proxy/bind_policy.py:1-30, 54`; `headroom/proxy/server.py:3759, 4739-4775, 6585`;
  `headroom/proxy/compression_decision.py:18`; `headroom/proxy/auth_policy.py:1-40`;
  `headroom/cli/proxy.py:440-452`
- `headroom/binaries.py:1-35, 21`; `headroom/tools.json`; `headroom/license_env.py:1-30`;
  `headroom/offline.py:1-100`; `deny.toml`; `SECURITY.md:1-45`
- `crates/headroom-core/src/lib.rs:1-45` (`forbid(unsafe_code)`, module list);
  `crates/headroom-core/src/cache_control.rs:1-40` (frozen prefix);
  `crates/headroom-core/src/transforms/live_zone.rs:1-30, 928, 2236, 2693`;
  `crates/headroom-core/src/transforms/smart_crusher/mod.rs:1-40`, `.../types.rs:18`;
  `crates/headroom-core/src/transforms/safety.rs:1-20`;
  `crates/headroom-py/src/lib.rs:1-30`; `crates/headroom-core/Cargo.toml` (34 deps, features)
- `sdk/typescript/src/client.ts:44`; `sdk/typescript/README.md:6-8`
- `benchmarks/index_proof_table.py:1-25`; `benchmarks/real_world_agent_benchmark.py:1-25`;
  `benchmarks/bench_latency.py:1-30`; `tests/parity/` (230 fixtures)
- https://docs.headroomlabs.ai/docs (referenced; content matches `wiki/`)

**Fermat / Quotient Labs**

- https://www.quotientlabs.com/ (headline claims, three theorems, install, pricing, footnotes)
- https://www.quotientlabs.com/enterprise (cloud-hosted compression models; Mersenne local variant)
- https://www.quotientlabs.com/blog (index — 3 posts only)
- https://www.quotientlabs.com/blog/benchmarking-context-optimization (2026-08-27; idle
  compression, TTL economics, 92.59 % support / 79.86 % prose removed / 22.8 % byte reduction)
- https://www.quotientlabs.com/blog/compressing-prose (2026-08-14; non-LLM prose model,
  9.5 % reduction, 99.5 % fact retention, 500 samples)
- https://www.quotientlabs.com/blog/you-cant-just-caveman-your-way-into-savings (2026-09-12;
  four attack arms; SWE-chat corpus analysis: tool results 67.41 %, tool calls 20.58 %,
  assistant prose 2.78 %)
- https://www.ycombinator.com/companies/quotient-labs (YC W26, 2 employees, founders)
- https://www.ycombinator.com/launches/Ttw-quotient-labs-stop-overpaying-claude-for-tokens-you-don-t-need
  (launch post: four mechanisms)
- https://downloads.quotientlabs.com/fermat/install.sh (9,233 B; node ≥ 20; shim replaces `claude`)
- https://downloads.quotientlabs.com/fermat/darwin-arm64/manifest.json (0.1.18, `signed:false`,
  `notarized:false`)
- https://downloads.quotientlabs.com/fermat/darwin-x64/manifest.json (0.1.18)
- `linux-x64`, `linux-arm64`, `win32-x64` manifests → HTTP 404
- Local artefact inspection: `C:/tmp/mco-research/fermat/fermat-runtime-0.1.18-darwin-arm64/`
  — `lib/fermat-runtime/server.js` (1,089,078 B, obfuscated), `cli.impl.js` (1,200,828 B,
  obfuscated), `fermat-mcp-dist/{bashCompress,daemon,editFacade,searchFacade}.js`,
  `hooks/{tool-gate,session-lifecycle}.mjs`, `skills/fermat-login/SKILL.md`,
  `agents/fermat-code.md`, `com.quotientlabs.fermat.proxy.plist`; no `LICENSE`/`EULA` present
- https://patents.google.com/ (assignee "Quotient Labs" → 0 results)
- `api.github.com/orgs/quotientlabs` → 404; `api.github.com/orgs/quotient-labs` → 404

**Benchmark harness**

- https://github.com/akuik/sessionbench-swe (Apache-2.0, 2 commits, 0 stars, created 2026-06-16)
- https://raw.githubusercontent.com/akuik/sessionbench-swe/main/reports/current-k5/report.md
  (vanilla $775.08 vs Fermat $409.28, ratio 0.528; reward 0.832 → 0.915; per-rep table;
  cache-read 0.43–0.52×)
- https://github.com/scaleapi/SWE-Atlas (Apache-2.0 task data; commit `afa3e88` used)

**Model**

- https://huggingface.co/chopratejas/kompress-v2-base (Apache-2.0; ModernBERT-base + LoRA;
  126,617 training examples; two non-commercial training sources at 4.78 %; ONNX int8 274 MB;
  threshold table: keep_rate 0.866 / must-keep recall 0.989 / F1 0.920 at 0.5)

---

## 10. One-page decision table

| Question | Answer |
|---|---|
| Can MCO legally embed Headroom code in a closed-source TS product? | **Yes** — Apache-2.0, no copyleft on your code |
| What must be shipped? | `LICENSE` verbatim, `NOTICE`, change notices for modified files, no trademark use |
| Is a separate Python process *required*? | **Legally no, practically yes today** — the TS SDK is HTTP-only; the engine is Rust (`_core`) behind Python |
| Best embed path | `napi` binding over `headroom-core` (`default-features = false`), or selective reimplementation of SmartCrusher + LogCompressor |
| Biggest technical risk in reusing Headroom | It is mid-refactor toward a Rust-only proxy, `headroom-core` is unpublished and version 0.1.0, and its default features pull `ort`/`fastembed`/`magika`/`rusqlite`/`tree-sitter` |
| Can MCO reuse Fermat? | **No** — no licence, obfuscated, auth-gated, macOS-only artefacts, cloud context processing |
| Can MCO reuse Fermat's benchmark? | **Yes** — `akuik/sessionbench-swe`, Apache-2.0 |
| Is Fermat's 47 % real? | **Unverified.** Vendor-run, vendor-judged, conflated with tool substitution, no compression-off ablation, not independently reproducible |
| What is Fermat's genuinely useful contribution? | The cache-TTL cost model, the working-state preservation spec, and the fact-card eval methodology |
| Biggest legal open item | Kompress weights' partly non-commercial training data |
