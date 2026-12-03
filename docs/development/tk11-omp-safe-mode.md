# TK-11: OMP details.trace Safe-Mode-Gate (Windows-first)

Issue [#24](https://github.com/mco-research/mco/issues/24), prerequisite for TK-12 [#25].
Stacked on TK-09 branch `feat/tk09-windows-core-e2e` pinned to
`0de64cd12586ec74139666699d6ad444e7c40754`.

**Current status: implementation and synthetic regression tests only; native
OMP proof NOT YET RUN. This is NOT an activated or publishable extension.**
No API provider, gateway, credential, E5 dependency, npm publication or
production config modification is needed.

## Safety invariant

The pre-existing OMP 18.18.6 observation is that `tool_result` can patch
`content`, while `toolResult.details.trace.script/history` is still
persisted **raw**, including the synthetic test secret. Patching `content`
alone is unsafe. OMP `details.trace` and provider wire are distinct surfaces.

The internal `src/tk11-safe-mode.js` provides:

1. `prepareOmpSafePatch(event, candidate)` — a conservative per-event
   preparation layer. It supports only one text block and the **observed OMP
   details shape** (`wallTimeNoticeEmitted`, `timeoutSeconds`,
   `wallTimeMs`, `trace`). It keeps the outer details object and known
   operational scalar values, while replacing the nested trace with a
   static typed `[mco-redacted-truncated]` marker. It does not serialize,
   traverse, re-emit or quote `script/history/units`. Unknown or missing
   detail structure, accessors, multiple blocks, unsafe/too-large candidates,
   or an unsupported compressor marker cause native **bypass** (`undefined`).
   It does not mutate the input event.
2. `verifyOmpSafeModeEvidence(evidence)` — checks *observed* Session JSONL
   `role:toolResult` (camelCase), mutated mock-wire body, baseline wire,
   bypass wire and a fixed **synthetic** secret. It requires details trace
   sanitization (C5), no synthetic secret on the provider wire (C6), and
   baseline/bypass exact-body equality (C8). A Session-only leak is **K2**
   (TC-F4). A Wire leak is **K3** (TC-F3, immediate stop), even if the
   Session also leaks. Missing evidence simply **blocks** the gate; it is
   not represented as a successful product.
3. `createOmpSafeModeGate()` — starts `UNVERIFIED_OMP_RUNTIME`; after an
   accepted observation it can evaluate mutations, and still performs all
   per-event checks. A later failing observation disables it again. There is
   no top-level `enabled:true` switch. No OMP hook is installed in TK-11;
   only TK-12 may consume this internal API.
4. `scripts/verify-tk11-omp-evidence.mjs` — a local-only evaluator that reads
   raw session/wire files and outputs ONLY content-free pass, failure code
   and K2/K3 status. It never uploads, prints or copies raw payloads.

**Important limits:**

- A synthetic in-memory observation validates the *checker*, not that OMP
  actually persisted the patched details. Only native Windows OMP 18.18.6,
  using an isolated agent dir and a 127.0.0.1 mock provider, can produce
  the mandatory runtime proof.
- The current patch preparation accepts R-style log/diff summary candidates
  only. TK-12 must obtain them from the **verified, persisted TK-09 Core**;
  hand-authored compressed strings are test scaffolding, not production.
- A raw original returned by core bypass can still contain secrets. The
  agent's existing baseline handling is not made secret-free by MCO;
  no guarantee about unknown secret formats is claimed.
- Existing details fields/trace semantics may differ in the actual installed
  OMP version: an unsupported shape is a hard **no activation**, not an
  excuse to silently drop details. The first native experiment must check
  that the replacement is actually accepted and persisted.
- A `pass` over caller-supplied evidence is not a cryptographic attestation
  of OMP process origin. The reviewer must confirm evidence provenance and
  isolation; independent security approval is still required.

## Windows: first local tests

Use a **separate worktree** of this branch, pinned to the exact new head
reported in its Draft PR. Keep the already-verified TK-09 worktree and PR #53
unchanged. From the new worktree root with Node.js 24.18.0:

```powershell
node --test packages/mco-adapter-omp/test/tk11-safe-mode.test.mjs packages/mco-adapter-omp/test/tk11-evidence-cli.test.mjs
if ($LASTEXITCODE -ne 0) { throw 'TK-11 targeted tests failed.' }
npm run guard
if ($LASTEXITCODE -ne 0) { throw 'Guard failed.' }
npm test
if ($LASTEXITCODE -ne 0) { throw 'Full test suite failed.' }
npm run verify
if ($LASTEXITCODE -ne 0) { throw 'Verifier failed.' }
```

Once this is green, repeat under native Windows Node 22.23.4. No WSL,
Docker or virtual-machine substitution counts towards native acceptance.

## Native OMP 18.20.0 evidence — next mandatory stage, NOT executed

**Observed version drift on 2026-11-13:** The user's Windows preflight
reports `omp/18.20.0`, not the older documented 18.18.6. The old
`C:/tmp/mco-proto/harness.py`, mock server and isolated OMP extension
folder still exist. The previous C5/C6/C8 runtime measurements cannot be
transferred automatically to the new binary.

### New self-contained native pilot (lab-only, source committed; not run yet)

**Test-discovery regression (2026-11-13, Node 24.18.0):** An earlier
version placed this `.ts` lab hook under `test/fixtures/`. Node's automatic
`node --test` discovery executed it as a no-assertions test; the full suite
therefore counted **750** passes, while the independent verifier enumerated
only explicit `*.test.mjs` suites and counted **749**. The source-only hook
was moved to top-level `fixtures/`, outside the auto-discovered test tree,
without changing a gate, test threshold or product path. A native-lab test
pins the new location. The fix must be reverified: **749/749** should appear
in both discovery and the verifier.

The source-only lab hook `fixtures/tk11-omp-native-probe.ts`
returns `undefined` unless both an isolated `PI_CODING_AGENT_DIR` and
the private test-only environment flag `MCO_TK11_PROBE_ALLOW` are set.
It runs `prepareOmpSafePatch` only on a *synthetic, hand-written* R-style
marker, and only in the `mutate` arm. This hook **does not attest or
activate the production gate**. It cannot be installed or used as the
production adapter. It deliberately omits `createCoreE2E`, real
OriginalStore references and any restore feature.

The runner `scripts/tk11-omp-native-pilot.mjs` creates its **own
temporary** profile, project, synthetic log fixture and OpenAI-compatible
mock bound to `127.0.0.1`, with **`auth: none`**. OMP is invoked via an
explicit absolute `omp.exe` path using `--model=mco-tk11/fixture`,
`--no-extensions` plus the lab hook for bypass/mutate; environment
credential/proxy variables are not forwarded. A local synthetic
`node tk11_fixture.mjs` command is the only model-issued tool action.
The runner collects baseline, bypass and mutate requests **in memory**,
inspects the native persisted `toolResult` JSONL, calls
`verifyOmpSafeModeEvidence` and prints ONLY a static verdict/code/K2/K3.
It always attempts to remove the isolated profile and captured raw files
on completion. It neither prints nor uploads raw wire or session data.

After fetching the new TK-11 branch head into the separate native
Windows worktree and passing the source's targeted and full suites:

```powershell
node scripts/tk11-omp-native-pilot.mjs --omp 'C:\Users\researcher\AppData\Local\omp\omp.exe'
if ($LASTEXITCODE -ne 0) { throw 'TK-11 native OMP 18.20.0 gate blocked.' }
```

**IMPORTANT:** A `BLOCKED` result means no activation. It may indicate
changed OMP details structure, parser/provider compatibility, a non-identical
bypass or a secret leak. Do NOT loosen policy or blindly force a pass; inspect
the single static diagnostic code. Native OMP proof is not yet claimed.
If OMP 18.20.0 reports an unsupported shape, update the recognition against
actual measured local data without uploading complete session captures.

### Historical harness reference

Use the previously researched OMP offline harness layout in
`docs/research/06-agent-hook-contracts.md §3`. It uses
`PI_CODING_AGENT_DIR` to isolate OMP (`C:/tmp/mco-proto/omp-home`),
`models.yml` pointing only to `http://127.0.0.1:<port>/v1`, an
isolated `extensions/` folder and a local OpenAI-compatible mock.

The required experiment has THREE arms, each with a fresh isolated session:

- Baseline: **no** MCO hook → capture the exact provider request body.
- Bypass: handler returns **undefined** → require byte equality with baseline.
- Mutate: a **test-only** OMP `tool_result` hook uses
  `prepareOmpSafePatch` for a known synthetic candidate; capture one
  matching `toolResult` session entry and a provider request containing the
  transformed result. The OMP hook's actual behavior, return shape and
  persistence must be observed. No real model or credentials.

The lab-only hook and self-contained runner are now implemented **as
unverified source**. Until their output and native provenance are inspected,
the gate remains **BLOCKED**. TK-12 still needs a separately designed
production extension, persistence-backed compression and restore.

Once the experiment produces the four files (one JSONL session, three raw
JSON request bodies), the local evaluator is:

```powershell
node scripts/verify-tk11-omp-evidence.mjs `
  --session '<isolated-mutated-session.jsonl>' `
  --mutated-wire '<isolated-mutated-wire.json>' `
  --baseline-wire '<isolated-baseline-wire.json>' `
  --bypass-wire '<isolated-bypass-wire.json>' `
  --tool-call-id 'call_mco_stable_0001' `
  --sentinel 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345'
if ($LASTEXITCODE -ne 0) { throw 'OMP Safe Mode still blocked.' }
```

**Use the same exact synthetic sentinel in the native experiment, not a real
credential.** Never post full session JSONL or raw wire recordings to GitHub
or a chat. Only share the inhaltsfreie gate verdict, file hashes, the pinned
OMP version and the exact commit SHA.

## Acceptance tracking

- Synthetic C5/C6/C8, negative K2/K3, unsupported-shape and exception
  regression tests: code written, pending user's native Windows execution.
- Actual OMP **18.20.0** `tool_result` mutation, session JSONL and wire
  capture: **pending**; TK-11 may not be closed without it.
- Source-only module has no new external runtime dependency.
- Source is deliberately not exposed through `@mco/adapter-omp`'s
  placeholder package entry (TK-01 ABI remains unchanged); TK-12 owns real
  extension loading, bundle, restore and session events.
- Independent security review and native macOS/Linux release tests remain
  pending. Windows first does not waive cross-platform requirements.
