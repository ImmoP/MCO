# TK-12 — OMP reference adapter, source-only vertical slice

Issue [#25](https://github.com/mco-research/mco/issues/25); stacked on TK-11
[PR #54](https://github.com/mco-research/mco/pull/54) at
`67293f9de40d173e286390327c39f5d7a453f111`.

**Status: source module and lab-only native pilot verified on native Windows
Node 24.18.0 against the installed OMP 18.20.0 offline loopback mock. No
production extension is installed, no C1–C11 acceptance is claimed, and the
release gate is CLOSED.**


## Three responsibilities, three owners (current contract)

| Responsibility | Owner | Module |
| --- | --- | --- |
| the trusted activation decision | the TK-12 release gate | `tk12-release-gate.js` |
| the safe change of `content` and `details` | the TK-11 patch producer | `tk11-safe-mode.js` |
| persistence, compression, restore | the adapter | `tk12-reference-adapter.js` |

`createOmpReferenceAdapter({ store, gate, patch?, registry?, lifecycle?, mode?, registration? })`
takes the activation gate and the patch mechanism **separately**. The
release gate has no `transform()` method and is never asked for one; the
product path without a branded TK-11 patch producer is refused at
construction (`TK-12 requires the TK-11 safe-patch mechanism`). A
structural look-alike with a `transform()` method is not a mechanism.

**One tool, one registration.** The restore tool's definition is built by
the shared `createOmpRestoreToolDefinition(api, execute)` and registered
exactly once: the host integration registers it at factory time (OMP
validates `--tools=<names>` while it builds the session registry) and hands
the adapter a **registration receipt**. The adapter trusts a registration
only when the receipt was confirmed — a failed or unproven registration
prevents every mutation (`MCO_OMP_RESTORE_NOT_REGISTERED`). The
laboratory path registers through the same builder and records the proof
itself.

**The store is a dependency.** The extension takes a `createStore` factory;
the production default is the platform's per-user originals directory, the
isolated laboratory injects its own temporary directory. The adapter itself
never resolves a store path.

## What is implemented

`packages/mco-adapter-omp/src/tk12-reference-adapter.js` is an **internal
source module**, deliberately not re-exported by the TK-01 package placeholder.

- `createOmpReferenceAdapter({ store, gate, registry? })` accepts a genuine
  `createRedactedStore({ mode:'apply', backend })` and a factory-branded,
  trusted TK-11 `createOmpSafeModeGate()`. It rejects structural fake
  stores and fake gate objects. **The brand only protects factory identity.**
  Calling `gate.attest` with caller-created synthetic proof can still make
  `gate.status().pass` true. The production evidence provenance and
  authorization design is **unreviewed**; the source module must not be
  surfaced to untrusted code or deployed until independent acceptance.
- `registerRestoreTool(api)` declares a `mco_restore_original` tool and its
  `reference` parameter. It marks registration successful only if the
  host's registration call did not throw; an installed host must additionally
  validate real tool discovery, a model call, tool schema parsing and native
  `execute` invocation. Its plain JSON-schema compatibility is UNVERIFIED
  on OMP 18.20.0. If registration fails, no `StoreRef` can be published.
- `handleToolResult(event, ctx)` returns `undefined` until both the genuine
  TK-11 gate and tool registration report ready. It only considers the
  `bash`, non-error, one-text-block format in a known `main` agent session.
  A strict OMP `details.trace` eligibility check runs **before** any store
  write. A supported, benign log goes through the genuine TK-09
  `createCoreE2E` with set A: **redact → persist → read-confirm → compress**.
  It accepts a verified `R` result only, explicitly calls the same
  `core.restore(StoreRef, sessionId)` for a second confirmation, and applies
  the TK-11 content+details patch. No class L, irreversible payload, raw
  trace copy, unknown shape or exception is allowed to produce a patch.
- `restoreOriginal(reference, ctx)` strictly parses a canonical
  `[mco-ref:...]` token and takes the authorization session **only** from
  `ctx.sessionManager.getSessionId()` with `ctx.agent.kind === 'main'`.
  It cannot read a foreign session or accept a bare content hash. Actual
  authorization is in TK-09's trusted journal/authority checks.
  Restore returns the **redacted persisted original**, not unredacted input.
  Failure strings are static and cannot embed tool content or exceptions.
- `purgeSession(ctx)` first closes admissions, then waits for every in-flight
  compress/write begun in that session, and only then calls the store's
  `purge({sessionId})` operation. Failed purge is not reported as success:
  it permanently locks the instance for further mutation; the store owns
  its own durable pending-deletion obligations. Late compressed results or
  late restore completions are denied after closure.
- `isOmpSafeModeGate` and `isOmpPatchableEvent` were added to the
  **TK-12 branch** of TK-11's source-only safe-mode module. The former
  prevents a forged gate object; the latter preflights the exact supported
  event/details shape before persistence. Parent TK-11 PR #54 is unchanged.

## Restrictions and unresolved release blockers

1. **Not yet an OMP runtime extension**: no exported installer, no
   `api.on('tool_result', ...)` production handler, no tool lifecycle event
   registration, no bundle. The source and synthetic tests are not a native
   C1–C11 acceptance. The earlier OMP 18.20.0 **TK-11 lab** pass used a
   hand-written candidate and cannot prove this TK-12 reference path.
2. **Session-end delivery is not guaranteed by OMP on forced shutdown.** The
   public OMP extension documentation describes `session_shutdown` as a
   concurrent notification with a short 2-second handler budget, and does
   not promise it on OS signals, forced closes, or print/SDK/subagent disposal.
   The current `purgeSession` function is a fenced implementation, not a
   complete lifecycle delivery contract. A durable crash recovery strategy
   and native verification are required before release.
3. **Gate provenance**: an in-memory C5/C6/C8 evidence object is NOT a
   cryptographic attestation of a pinned native OMP run. An independent
   reviewer must approve an authenticated source of native evidence and
   the exact approved OMP versions. Do not use a forged/synthetic gate pass
   in a real agent.
4. **Secrets**: core bypass returns OMP's original bytes verbatim; the
   adapter guarantees only that *its own* patched content/details are
   validated. It does NOT make pre-existing OMP baseline session or
   provider-wire secret handling safe.
5. **E5**: Issue #25 requires an explicit external approval of
   `typescript`/`esbuild` before bundling. Do not install build
   dependencies or publish a bundle before E5 is granted. The module is
   source-only and has no new runtime dependency.
6. **Portability**: no OS-specific branch is introduced in the adapter,
   but native Linux and macOS (Intel+ARM64) remain release gates. OMP
   SDK/tool API and schema may vary by version.

## Verification protocol — first tranche

Use a fresh worktree on `feat/tk12-omp-reference-adapter`, pinned to the
exact new HEAD, without altering either earlier TK-09 or TK-11 worktrees.

From repo root under native Windows Node 24.18.0:

```powershell
node --test packages/mco-adapter-omp/test/tk12-reference-adapter.test.mjs
if ($LASTEXITCODE -ne 0) { throw 'TK-12 targeted tests failed.' }
node --test packages/mco-adapter-omp/test/tk11-safe-mode.test.mjs
if ($LASTEXITCODE -ne 0) { throw 'TK-11 regression failed.' }
npm run guard
if ($LASTEXITCODE -ne 0) { throw 'Guards failed.' }
npm run verify
if ($LASTEXITCODE -ne 0) { throw 'Verify failed.' }
```

After green on Node 24, repeat the source and aggregate verification on
native Node 22.23.4. The expected count is the previous **749** tests
plus the new TK-12 test cases; the exact count must come from the actual
runner, not from an estimate.

## Second source tranche: lab-only native OMP 18.20.0 contract pilot

`fixtures/tk12-omp-native-probe.ts`,
`scripts/tk12-omp-native-pilot.mjs` and
`packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs` implement an
**UNRUN** native Windows offline harness. The extension is deliberately
outside Node's implicit `test/` discovery tree. Its status must not be
confused with the earlier TK-11 native pilot, which passed only the
hand-authored compression-marker experiment.

This harness adds four test-only source safeguards and a separate real OMP
binary experiment:

- Baseline: no hook; capture the actual bash-result wire body.
- Bypass: test-only hook returns `undefined`; require exact request-body
  equality with baseline (C8).
- Mutate: **actual TK-09 `createCoreE2E` R compression** is invoked through
  the TK-12 adapter and applies TK-11's patch to both `content` and
  `details.trace`. The mock must observe the canonical `[mco-ref:...]`
  on the tool wire, a shortened body, the real persisted OMP `toolResult`,
  and the `mco_restore_original` tool in the advertised tool list.
- The loopback mock issues a SECOND tool call to `mco_restore_original`
  using the reference it read from the first response. The next request
  must include a returned tool-result body **byte-for-byte identical** to
  the benign original as sent to the baseline mock.

A temporary OMP agent home is created for **each arm**. No real provider,
gateway, credentials, external endpoints or real user profile is used.
All captures are in memory or the temp profile and are destroyed at the end.
The CLI reports static codes without raw fixture/session/wire bytes.

**Laboratory safety exception, explicitly NOT transferable to production:**
the test-only extension constructs an in-memory redacted Store and uses a
**synthetic** `gate.attest()` input to enable the TK-11 source gate inside
the isolated mock experiment. This is a *mechanical integration probe*,
not proof of native attestation provenance or a production-ready gate.
Any production version that accepts arbitrary in-process/synthetic attestations
would be unsafe and requires independent review. The memory backend confirms
the TK-09 write/read contract *inside one process* but does not prove
durability across an OMP restart or crash. The real file/SQLite store,
persistent lifecycle, recovery and all C1–C11 contracts remain outstanding.

Only after the new HEAD passes `npm run guard` and `npm run verify` under
native Windows Node 24.18.0 may this LAB-ONLY pilot be executed:

```powershell
node scripts/tk12-omp-native-pilot.mjs --omp 'C:\Users\researcher\AppData\Local\omp\omp.exe'
if ($LASTEXITCODE -ne 0) { throw 'TK-12 native OMP pilot BLOCKED.' }
```

Any static `BLOCKED` code is a valid finding: keep the production gate
disabled and check the exact OMP contract discrepancy; never force the
result to pass. A `PASS` would prove only the specified native mock
conditions, **not** tool acceptance across all OMP variants or external
providers. The final C1–C11 suite and durable-store restore remain
explicitly open.

### OMP 18.20.0 lab failure: `RESTORE_NOT_ADVERTISED` (first execution)

Native Windows Node 24.18.0 on `532708a2b759abb6e7d27b43bf2b6caff0b69e7a`:

- Targeted TK-12 reference + lab inertness tests: **17/17 PASS**.
- Guards: **PASS** (111 source files / Node 22 floor / CI matrix).
- `npm run verify`: **766/766 PASS** across 52 test files.
- OMP native offline pilot: **BLOCKED `RESTORE_NOT_ADVERTISED`**.
  Therefore no TK-12 native proof, no security approval or issue closure.

The runner had already found the first compressed tool-result request and
a second provider request after the model issued `mco_restore_original`.
**This does not demonstrate that OMP executed the registered tool; unknown
tool calls can also produce tool messages.** The pilot used to recognize only
`tool.function.name` in the first request's `tools` array, whereas OMP
provider serializers may use a flat `tool.name` descriptor. The new source
accepts either known representation, still requires the catalog actually
contains `mco_restore_original`, validates the first and second tool-call
IDs, and compares the actual restored body with the baseline byte-for-byte.
No missing or malformed catalogue can be accepted as a pass.

The content-free failure code now distinguishes `TOOL_CATALOGUE_ABSENT`,
`TOOL_CATALOGUE_EMPTY` and `RESTORE_NOT_ADVERTISED`; neither the model
request nor tool catalogue is printed. Added four regression cases around
nested/flat/malformed catalogues and negative controls.

**Fix remains UNTESTED on Windows** until this new HEAD is fetched and
all required source tests and the native loopback pilot are rerun. If OMP
is genuinely not advertising the registered tool, the result will still
be BLOCKED and requires a tool-registration / CLI `--tools` contract fix;
do not bypass the check merely because a second tool message exists.

### Second native probe: `TOOL_CATALOGUE_ABSENT` and root-cause mitigation

Native Windows OMP 18.20.0 on
`7822cf6f57ade6c275b1506f2fdf61091ccf2c9d`:

- TK-12 targeted source tests: **21/21 PASS**.
- `npm run guard`: **PASS** (111 files and pinned Node 22 floor).
- `npm run verify`: **PASS** (52 files, **770/770**, no failures).
- Native OMP pilot: **BLOCKED `TOOL_CATALOGUE_ABSENT`**. The raw
  loopback model request contained **no top-level `tools` array**.
  This is a precise observation, **not proof** that
  `mco_restore_original` was never registered, active or executable.
- No changes to the parent TK-11 validated HEAD and no productive activation.

The OMP documentation describes two additional registration/transport
invariants which our first lab profile did not pin:

1. With an owned in-band dialect, the tool definitions are injected into
   the system prompt and omitted from the native HTTP `tools` array.
   `tools.format: native` requires the provider-native tool channel;
   a custom model may also declare `supportsTools: true`.
   The **temporary mock-only** `config.yml` now pins `tools.format:
   native`, and the **temporary mock-only** `models.yml` declares the
   fixture as tool-capable. Neither changes the real user profile.
2. Current OMP `registerTool` accepts host omptype schemas, and
   newly registered tools may default to `loadMode: discoverable`.
   The real TK-12 adapter now requires the OMP-provided `api.zod`
   schema builder and declares its mandatory restore tool
   `loadMode: essential`, `hidden: false`, `defaultInactive: false`
   and `deferrable: false`. Without a builder or if registration
   throws, no canonical StoreRef is published. Unit mocks were
   upgraded to model the builder, and regression tests prohibit
   a silently accepted raw JSON-schema registration.

The **source change is untested**, must be verified on its new exact HEAD
before the native pilot is rerun, and must not be described as
confirmed root cause of the absent catalogue until OMP 18.20.0
demonstrates a real emitted tool definition. The native verifier
**still blocks** if `tools` is absent/empty, the restore tool is missing
or a returned original differs byte-for-byte from baseline. Do not
skip or weaken the catalogue and real execution checks.

References: OMP docs `docs/settings.md` (`tools.format`),
`docs/toolconv/xml.md` (in-band catalogue and omitted native tools),
`docs/extensions.md` (`registerTool` omptype schema,
`loadMode` and `execute` contract).

### Native pilot on `00c65ca`: tool catalogue absent despite native-mode settings

Observed on native Windows Node 24.18.0 and OMP 18.20.0:

- Targeted TK-12 unit tests **23/23 PASS**.
- Guards **PASS**, 111 source files, pinned Node 22 floor.
- Full `npm run verify` **772/772 PASS** across 52 test files.
- Actual lab pilot: **`TK-12 OMP NATIVE BLOCKED: TOOL_CATALOGUE_ABSENT`**.
  So neither the temporary `format: native` + `supportsTools: true`
  settings nor the typed essential restore registration produced an
  observable top-level `tools` array in the first captured request.
  This does not prove why the array was absent or that restore failed.

**Diagnostic-only correction (NEW HEAD UNTESTED):** The pilot previously
required a top-level tool catalogue **before evaluating the second
tool-result message**. It therefore discarded more discriminating evidence
already received from the real OMP run. It now verifies the expected
`bash` / `mco_restore_original` call IDs, exact restored bytes,
TK-11 C5/C6/C8 session and wire conditions, genuine shortened Core R
output, **and only then** verifies the provider-native tool advertisement.

A missing catalogue is **still a hard BLOCK** even when restore executes;
it is reported as `RESTORE_VERIFIED_BUT_TOOL_CATALOGUE_ABSENT` if all
other checks passed. An unknown tool, wrong ID, missing reply or incorrect
restoration instead returns its distinct static error. Four unit tests
make sure the verifier cannot confuse OMP's `Tool ... not found` response
with a genuine original or silently skip native advertisement.

The exact native OMP transport configuration remains unresolved. Do not
treat successful synthetic unit tests or successful restore execution
as proof that the model received an advertised callable tool. A later
C1–C11 acceptance may need to explicitly support a documented in-band
catalogue mode, with separate evidence, rather than falsely asserting
native tool advertisement.

### Third native observation: restore proven, native tool advertisement missing

Native Windows Node 24.18.0 at
`84ecf8acc2a290e80481dc15776f34552d4c1a85`:

- Targeted tests **27/27 PASS**; guards **PASS** (111 files).
- `npm run verify`: **776/776 PASS**, 52 test files.
- Real installed OMP 18.20.0 offline pilot:
  **`TK-12 OMP NATIVE BLOCKED: RESTORE_VERIFIED_BUT_TOOL_CATALOGUE_ABSENT`**.

The new ordered verifier had already accepted: expected paired real tool-call
IDs; byte-exact original restored by OMP from the registered
`mco_restore_original` extension tool; the native OMP persisted tool-result
and model-wire C5/C6/C8 checks; actual TK-09 shortened class R output.
**This is a limited, real native OMP / memory-backed restore proof.**
There was still no top-level native `tools` array in the captured first
model request, so the independent native tool-advertisement contract
**remained BLOCKED**. The mock deliberately issues a restore call even
if no tool was advertised; its success demonstrates host ability to execute
the registered function, **not discoverability to a real model**.

**Latest source-only diagnostic change (UNTESTED):** Native OMP documentation
describes two additional transport mechanisms relevant to this exact gap.
With an owned in-band tool dialect the HTTP `tools` list is absent, while
a complete JSON function catalogue can be embedded in a system/developer
`<tools> ... </tools>` block. The lab runner now accepts **only an exact
structured `mco_restore_original(reference:string)` function declaration**
as evidence for the diagnostic
`RESTORE_VERIFIED_BUT_INBAND_RESTORE_DECLARED`. Mere mentions, user
messages, unparseable records, missing parameter schemas and incomplete
required fields are never counted. No raw system prompt or tool descriptor
is printed, uploaded or saved beyond the existing in-memory temporary
provider capture.

The disposable lab `config.yml` also sets `tools.xdev: false`,
because default xdev dynamic-device mounting can hide schemas behind
an `xd://` device catalogue. This setting is **only for the isolated
test profile**, not for user config. All previous native
`tools`-array / call-pairing / restore / session / wire requirements
are preserved: an in-band declaration **still blocks native-format
acceptance**, and the runner never returns a PASS from in-band evidence.
No user-facing product setting changed.

Sources: official OMP `docs/settings.md` (`tools.format`,
`tools.xdev`) and `docs/toolconv/xml.md` (shared in-band catalogue).

If the next run still reports no tool catalogue and no in-band declaration,
investigate the OMP 18.20 provider request serialization and extension
registry on a fresh bounded loopback capture. Do not invent a
`tools` array, skip the check or infer real-model discoverability from
the fixture's forced tool call.

### Fourth native probe: no native or recognized in-band advertisement

Observed on native Windows Node 24.18.0 at commit
`312d4c58f5d69ff3c24c630bfb6c58d4c67541ca`:

- Targeted TK-12 tests **30/30 PASS**.
- Guards **PASS** (111 files, Node 22.23.4 API floor).
- `npm run verify`: **779/779 PASS** across 52 test files.
- OMP 18.20.0 offline loopback: **BLOCKED
  `RESTORE_VERIFIED_BUT_TOOL_CATALOGUE_ABSENT_NO_INBAND_DECLARATION`**.
  In this test the native Core R / TK-09 StoreRef / OMP restore and C5/C6/C8
  checks passed, but the **first** provider request had neither native
  `tools` metadata nor an in-band `<tools>` JSON function schema
  recognized by the bounded validator.

This makes discovery by an uninstructed actual model **UNPROVEN**.
The synthetic fixture knew the tool name in advance; its working call
does not prove model offerability or provider portability. The exact
OMP 18.20.0 source shows OpenAI Chat Completions emits a `tools`
field only if its input `context.tools` has nonzero length. Its SDK
builds the active tool set separately from the registry, and the
agent loop can also suppress native tools for an owned in-band dialect.
Therefore the next diagnostic focuses on the runtime's own registered
and **active** tool sets, rather than speculative configuration edits.

**NEW LAB OBSERVATION SOURCE (NOT YET TESTED):**
`fixtures/tk12-omp-native-probe.ts` now observes
`omp.getAllTools()` and `omp.getActiveTools()` in
`before_provider_request` before the first actual local model request.
It stores **only booleans** to
`<temporary-agent-home>/tk12-lab-tool-state.json`. No names, schemas,
prompts, Wire bodies, paths, secrets or session text are recorded.
The current runner reads this bounded record only inside the temporary
lab profile and, when both native and recognized in-band advertisement
are missing, provides one of:

- `HOST_REGISTRY_MISSING_RESTORE`
- `HOST_RESTORE_INACTIVE`
- `HOST_RESTORE_ACTIVE`
- `HOST_REGISTRY_OBSERVATION_UNAVAILABLE`

All codes retain the **`RESTORE_VERIFIED_BUT_...` BLOCKED** prefix.
Even `HOST_RESTORE_ACTIVE` cannot certify provider advertisement.
A missing or malformed host observation never becomes a PASS.

Three new source tests cover register/active classification, malformed
observations, and the continued native catalogue requirement.
Expected based on last observed 779 tests: **782 aggregate** and
**33 targeted**, but this new exact HEAD must be tested on native
Windows before those counts are confirmed.

Upstream pinned OMP v18.20.0 source references:
`packages/coding-agent/src/sdk.ts` (registration and initial active
set), `packages/agent/src/agent-loop.ts` (tool context/dialect),
`packages/ai/src/providers/openai-completions.ts` (conditional
`params.tools`), `docs/extensions.md` (`getAllTools` and
`getActiveTools`). This lab extension is **NOT** a production
installation or attestation channel.

### Fifth native probe: host ACTIVE, but no transported tool declaration

Native Windows Node 24.18.0 at
`d8f667d40ff48e0de56aedd31075f96b7f67e10e`:

- TK-12 targeted tests: **33/33 PASS**.
- Guard: **PASS** (111 files and pinned Node 22 floor).
- Full verify: **782/782 PASS** (52 test files).
- Actual installed `omp/18.20.0` offline pilot: **BLOCKED
  `RESTORE_VERIFIED_BUT_TOOL_CATALOGUE_ABSENT_NO_INBAND_DECLARATION_HOST_RESTORE_ACTIVE`**.

This is the key result: the OMP host reports the registered restore tool
as **active**, and its actual invocation restores the original byte-for-byte
after real TK-09 Core R compression (with native C5/C6/C8 passing), yet the
actual first model request has **no native `tools` catalogue and no
recognized in-band declaration**. Mock tool-call success remains a host
execution proof, not evidence of automatic real-model discoverability.
No production approval.

**NEW, UNTESTED exact-head diagnostics:** inspection of pinned upstream
OMP v18.20.0 reveals the actual OpenAI Chat Completions provider calls
`options.onPayload(params, model)` on its constructed HTTP request
parameters; this triggers the extension's `before_provider_request`
hook. That provider includes `params.tools` only when the supplied
`context.tools` is nonempty. Therefore `fixtures/tk12-omp-native-probe.ts`
now augments its first-request **boolean-only** snapshot with:

- `payloadKnown`: hook saw an object;
- `payloadToolsKnown`: `params.tools` is an array;
- `payloadRestoreListed`: that array contains a function named
  `mco_restore_original`;
- `modelKnown`, `modelApiOpenAI`, `modelSupportsTools`: whether
  the model's metadata was present, targets `openai-completions`, and
  declares native tool capability.

The runner **never prints or writes any payload, schemas, model content,
system prompts, secrets or paths**; only these booleans and the existing
host registration/activation booleans are recorded in the disposable lab
directory, then deleted. New static diagnostic suffixes distinguish:
`MODEL_METADATA_UNAVAILABLE`, `MODEL_API_NOT_OPENAI_COMPLETIONS`,
`MODEL_TOOL_CAPABILITY_FALSE`, `PAYLOAD_OBSERVATION_UNAVAILABLE`,
`PAYLOAD_TOOLS_ABSENT`, `PAYLOAD_RESTORE_NOT_LISTED` and
`PAYLOAD_RESTORE_PRESENT_BUT_HTTP_ABSENT`.
Every such result retains the existing **BLOCKED** status.
None counts as a successful tool advertisement; the real HTTP array
and previous Core/restore/C5/C6/C8 criteria are unchanged.

Three new regression tests (previous **782** aggregate + 3 =
**785 expected**, previous 33 targeted + 3 = **36 expected**) cover
provider payload classifier, unknown/malformed snapshots and the
unmodified strict native-catalogue check. Expected counts are estimates,
NOT Windows test evidence.

If `HOST_RESTORE_ACTIVE_PAYLOAD_TOOLS_ABSENT`, investigate OMP agent
context and tool-filtering/dialect resolution **before** serialization.
If `HOST_RESTORE_ACTIVE_PAYLOAD_RESTORE_PRESENT_BUT_HTTP_ABSENT`,
investigate serialization or an actual different wire request.
This differentiates two boundaries without weakening a single gate.

Upstream source anchors (OMP `v18.20.0`):
`packages/coding-agent/src/sdk.ts` active tool registry and context;
`packages/agent/src/agent-loop.ts` context normalization / owned dialect;
`packages/ai/src/providers/openai-completions.ts`
(`params.tools` and `onPayload`);
`docs/extensions.md` `before_provider_request` payload contract.

### Sixth native probe: ROOT CAUSE — the pilot inspected the wrong wire request

Native Windows Node 24.18.0 at
`fix/tk12-omp-wire-diagnosis` (base `176053854d75a9e76c3230442c28f89385b952a3`):

- TK-12 targeted tests **39/39 PASS** (25 lab pilot + 14 reference adapter).
- Guard: **PASS** (111 files, pinned Node 22 floor).
- Full verify: **788/788 PASS** (52 test files).
- Installed `omp/18.20.0` offline loopback pilot:
  **`TK-12 OMP NATIVE PASS: REAL_CORE_R_RESTORE_C5_C6_C8_VERIFIED`** (exit 0).

**Root cause (pilot, not OMP).** The native-advertisement gate read
`mock.requests.mutate[0]`, i.e. the **first** HTTP body the loopback mock
captured. OMP 18.20.0 does not send only the agent's model request to
`/v1/chat/completions`. Before the agent's first chat request it issues
**auxiliary provider calls of its own**: OMP compresses each skill
description into a one-line "routing hint" with the model
(`packages/coding-agent/src/extensibility/skill-descriptions.ts`,
`compress()`, `oneshotKind: "skill_description"`, `maxTokens: 1024`,
`temperature: 0`, exactly one `user` message, **no tools**). This lab
profile triggered **28 such auxiliary calls per arm**. They were captured
first, carry no `tools` array, and the gate therefore inspected an
auxiliary body and reported `TOOL_CATALOGUE_ABSENT`.

**Proof.** OMP's own `before_provider_request` hook fired **exactly three
times** in the mutate arm — once per agent model request — and every hook
payload carried `tools` with two entries, including
`mco_restore_original`. The SHA-256 digest of each hook payload matched
exactly one captured HTTP body, and all three matched bodies carried the
native tools array. The 28 auxiliary bodies never triggered the hook (they
are dispatched without the agent's `onPayload`) and carry no `tools`. The
agent's model request therefore always carried the native catalogue; only
the pilot's *selection* of the request was wrong. No OMP source was
changed.

**Fix (lab runner only).**

1. `fixtures/tk12-omp-native-probe.ts` records a **content-free
   correlation id** per provider request: the sequence number plus the
   SHA-256 digest of the exact serialized payload, in
   `tk12-lab-provider-correlation.jsonl`. The boolean-only host snapshot in
   `tk12-lab-tool-state.json` is unchanged; no prompt, schema, tool
   argument, session text or credential is written.
2. `scripts/tk12-omp-native-pilot.mjs` selects the agent's model request by
   that correlation id (`parseProviderCorrelation`,
   `correlateProviderRequests`) and **never** by capture position. A
   missing, malformed or unmatched correlation blocks with
   `AGENT_REQUEST_NOT_CORRELATED`.
3. The request that produced the restore invocation must itself be an
   agent request (`RESTORE_CALL_REQUEST_NOT_AGENT_REQUEST`) and must
   advertise the restore tool natively
   (`RESTORE_VERIFIED_BUT_RESTORE_CALL_REQUEST_...`). An auxiliary call can
   no longer stand in for the agent's request.

**No gate was weakened.** The native `tools` array is still mandatory, an
in-band declaration still blocks, and the byte-exact restore, the TK-11
C5/C6/C8 evidence, the genuine TK-09 Core R compression and the measured
shortening are unchanged. A fail-closed experiment (deliberately wrong
correlation digest) produced `AGENT_REQUEST_NOT_CORRELATED` and exit 1.
Three new regression tests cover the correlation parser, the auxiliary-call
regression itself and the source-level selection contract.

Upstream source anchors (OMP `v18.20.0`):
`packages/ai/src/providers/openai-completions.ts` (`params.tools` is set
only for a non-empty `context.tools`; `onPayload` receives the very
object that is serialized to the wire);
`packages/agent/src/agent-loop.ts` (`ku()` keeps tools native unless an
owned in-band dialect is active);
`packages/coding-agent/src/extensibility/skill-descriptions.ts`
(auxiliary skill-description provider calls);
`docs/extensions.md` `before_provider_request` payload contract.

**Still open.** This proves only the specified native mock conditions. The
durable store, session-end delivery, crash recovery, the real installer and
the complete C1–C11 suite remain unverified; the release gate stays
CLOSED.

## Next implementation tranches

1. Independently review the gate provenance, whole-core safety, failure
   paths and in-flight purge barrier. Fix all findings before accepting
   any native product path.
2. Implement the **real** OMP 18.20.0 extension installer and test **live**
   registerTool/execute/getSessionId/subagent semantics in the isolated
   loopback mock, with actual TK-09 compression and original retrieval.
   Verify C1–C11, including TC-F4, TC-F5/F6 and failure/secret cases.
3. Validate native session-end and crash recovery, then explicit E5
   approval for a reproducible single-file/no-native-addon bundle.
4. Only after all security, restore, purge and native checks are green
   should TK-14 measure actual paired A/B token and cost results.

**Do not merge, install or publish. TK-12 issue #25 stays open.**
