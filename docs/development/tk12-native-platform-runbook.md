# TK-12 — Native Runtime & Platform Acceptance Runbook

Issue #24 / #25. Branch `test/tk12-runtime-platform-acceptance`.

**Scope.** This runbook executes the existing TK-12 native OMP acceptance against
an installed OMP binary on **native** Windows, Linux or macOS. No WSL, no
Docker, no virtual machine. The loopback mock is the only model endpoint; no
real provider, no product extension, no real secret.

**Status of the platforms in this repository**

The four dimensions of a platform row are independent. `NOT_EXECUTED` is an
**evidence state**, not a verdict: it means no qualifying native run
happened, and it is never converted into a `PASS`.

| Platform | Node | Harness suite | Native OMP | `node:sqlite` (Node host) | OMP file backend |
| --- | --- | --- | --- | --- | --- |
| Windows x64 | 24.18.0 (dev host) | EXECUTED / PASS | EXECUTED / PASS (18.20.2, Windows-Labor; Host-Integration) | EXECUTED / PASS | EXECUTED / PASS |
| Windows x64 | 22.23.4 | NOT_EXECUTED | NOT_EXECUTED | NOT_EXECUTED | NOT_EXECUTED |
| Linux x64 | 22.23.4 / 24.22.2 | EXECUTED (CI matrix definition only) | **NOT_EXECUTED** | **NOT_EXECUTED** | **NOT_EXECUTED** |
| macOS x64 | 22.23.4 / 24.22.2 | EXECUTED (CI matrix definition only) | **NOT_EXECUTED** | **NOT_EXECUTED** | **NOT_EXECUTED** |
| macOS arm64 | 22.23.4 / 24.22.2 | EXECUTED (CI matrix definition only) | **NOT_EXECUTED** | **NOT_EXECUTED** | **NOT_EXECUTED** |

The machine-readable model of this matrix is
`packages/mco-adapter-omp/src/tk12-platform-report.js`; its tests are
`packages/mco-adapter-omp/test/tk12-platform-report.test.mjs`.

`NOT_EXECUTED` is never reported as `PASS`.

**The pinned OMP build is a precondition of the host-integration row.**
The row above records the run that was executed against the pinned
Windows-laboratory build OMP **18.20.2**. A host which carries a
**different** OMP version cannot produce that row: the runner stops at
`MCO_HI_OMP_VERSION_UNSUPPORTED` and reports `BLOCKED`. A `BLOCKED` row
on the current host is an **evidence state** — it says that the pinned
binary was not available, not that the extension failed. The native
contract runner (`tk12-omp-native-contracts.mjs`) has no such prefilter
and stays executable on every host.

## 1. Prerequisites

* Node.js >= 22 (the repository floor is Node 22.23.4).
* A natively installed OMP binary for the host platform. The binary is **not**
  auto-discovered and never auto-launched: the absolute path is an explicit
  argument.
* No credentials. The runner writes its own temporary `models.yml` with
  `auth: none` and a `127.0.0.1` base URL into a temporary agent home.

## 2. Common gates

### 2.1 Installation verification (all platforms)

Before any acceptance command runs, the native installation itself is
verified on that host:

1. OMP is installed **natively** for the host platform. It is never
   auto-discovered and never auto-launched: the absolute path is an explicit
   argument.
2. The binary starts on that host and reports its version. A wrong
   architecture or a wrong version is `FAIL`/`BLOCKED` of the native
   dimension — **not** `NOT_EXECUTED`, because an installation attempt was
   made.
3. The version must be the pinned runtime: the TK-12 host integration is
   written against **OMP 18.20.2** exactly on the Windows laboratory host.
4. The `node:sqlite` branch is a **Node-host** dimension and is separate
   from the **OMP/Bun** file-backend dimension. The OMP/Bun host uses the
   file backend; `node:sqlite` is never assumed to work there.

### 2.2 Common gates

Run from the repository root:

```bash
npm run guard
npm run verify
```

Targeted TK-12/TK-09/TK-11 regressions:

```bash
node --test \
  packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs \
  packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs \
  packages/mco-adapter-omp/test/tk12-durable-store.test.mjs \
  packages/mco-adapter-omp/test/tk12-reference-adapter.test.mjs \
  packages/mco-adapter-omp/test/tk11-safe-mode.test.mjs \
  packages/mco-core/test/tk12-c5-redacted-pipeline.test.mjs \
  packages/mco-core/test/tk12-c5-security-corrections.test.mjs
```

## 3. Native Windows (PowerShell)

```powershell
npm run guard
npm run verify
node --test packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs
node --test packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs
node --test packages/mco-adapter-omp/test/tk12-durable-store.test.mjs

node scripts/tk12-omp-native-contracts.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe" --verbose
node scripts/tk12-omp-native-pilot.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
node scripts/tk11-omp-native-pilot.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
```

The Windows run additionally exercises the **production** host integration:

```powershell
node scripts/tk12-omp-host-integration.mjs --omp "$env:LOCALAPPDATA\omp\omp.exe"
```

**The runner pins the runtime exactly.** A binary which reports a
different version is `BLOCKED`
(`MCO_HI_OMP_VERSION_UNSUPPORTED`), never a `PASS`: the TK-12 host
integration is written against **OMP 18.20.2** for the Windows laboratory.
The former pin `18.20.1` is not accepted implicitly. When the installed
binary has been updated to a newer version, the pinned build has to be
supplied explicitly — a `BLOCKED` version row is an evidence state, not a
defect of the extension.

The effectiveness check of the corrections is a separate gate:

```powershell
node scripts/tk12-final-gate-effectiveness.mjs
```

It takes every correction back in turn and proves that the targeted
negative proof fails without it (`EFFECTIVENESS PASS`).

**Each negative test runs isolated.** Only the **one** named test of the
named file is executed (`--test-name-pattern`), and the verdict is read
from that test's **own** TAP result line — not from the exit code and not
from a substring anywhere in the output. A failure of an unrelated test
can therefore never be mistaken for the effect of the reversion.

The statuses are strict:

| Status | Meaning |
| --- | --- |
| `CAUGHT` | the targeted test **ran** and **failed** without the fix |
| `NOT CAUGHT` | the targeted test ran and **passed** without the fix: the proof is ineffective |
| `INCONCLUSIVE` | the targeted test did not run (import error, timeout, no matching test) |
| `FAIL` | the reversion could not be applied at all |

An import error, a timeout or another test's failure therefore never
yields `CAUGHT`: the correction would be unproven. `EFFECTIVENESS PASS`
requires **every** reversion to be `CAUGHT`.

`--verbose` adds the runtime matrix (`RUNTIME …`), the content-free host
diagnostics (`DIAGNOSTICS …`) and the durable-store check rows. The runner
prints contract IDs, statuses and static diagnostic codes only — no payloads,
no session text, no paths, no secrets.

## 4. Native Linux (bash)

```bash
npm run guard
npm run verify
node --test packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs
node --test packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs
node --test packages/mco-adapter-omp/test/tk12-durable-store.test.mjs

node scripts/tk12-omp-native-contracts.mjs --omp "$HOME/.local/share/omp/omp" --verbose
node scripts/tk12-omp-native-pilot.mjs --omp "$HOME/.local/share/omp/omp"
node scripts/tk11-omp-native-pilot.mjs --omp "$HOME/.local/share/omp/omp"
```

### 4.1 Linux native lifecycle checks (missing on this host)

On a native Linux x64 host, with both pinned Node lines (22.23.4 and
24.22.2), the following must be executed and recorded before the Linux rows
leave `NOT_EXECUTED`:

1. `node --version` — the pinned Node line.
2. `"$HOME/.local/share/omp/omp" --version` — the Linux/macOS laboratory
   rows remain **NOT_EXECUTED**; OMP 18.20.2 has not been attested there.
3. `node --test packages/mco-adapter-omp/test/tk12-durable-store.test.mjs`
   — including the `node:sqlite` case. A skipped case stays
   `NOT_EXECUTED`.
4. `node scripts/tk12-omp-host-integration.mjs --omp <absolute path>` — the
   production extension in a real OMP process: load, tool registration,
   store open, `tool_result`, shutdown.
5. `node scripts/tk12-omp-native-contracts.mjs --omp <absolute path>
   --verbose` — C1–C11 plus the durable rows.
6. `node scripts/tk12-omp-native-pilot.mjs --omp <absolute path>` and
   `node scripts/tk11-omp-native-pilot.mjs --omp <absolute path>`.

WSL and Docker do not satisfy this list.

Adjust the OMP path to the actual installation; the runner requires an
**absolute** path and refuses anything else.

## 5. Native macOS (zsh/bash)

```bash
npm run guard
npm run verify
node --test packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs
node --test packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs
node --test packages/mco-adapter-omp/test/tk12-durable-store.test.mjs

node scripts/tk12-omp-native-contracts.mjs --omp "$HOME/Library/Application Support/omp/omp" --verbose
node scripts/tk12-omp-native-pilot.mjs --omp "$HOME/Library/Application Support/omp/omp"
node scripts/tk11-omp-native-pilot.mjs --omp "$HOME/Library/Application Support/omp/omp"
```

### 5.1 macOS native lifecycle checks (missing on this host)

The same list as §4.1 runs **separately** on a native macOS **x64** host
(`macos-15-intel` in the CI matrix) and on a native macOS **arm64** host
(`macos-latest`). One architecture never satisfies the other, and one Node
line never satisfies the other. The OMP binary is
`"$HOME/Library/Application Support/omp/omp"`; the version must be
**18.20.2**. The macOS rows remain **NOT_EXECUTED**.

## 6. Expected output and exit codes

* `OVERALL PASS: 11 PASS, 0 FAIL, 0 BLOCKED` plus **eleven** `durable.*`
  rows in `PASS` state and exit code `0`. The counts on the `OVERALL` line
  cover C1–C11 only; the durable rows are listed separately above it.
* Any `FAIL` in a `durable.*` row makes the overall verdict `FAIL`; a missing
  durable observation makes it `BLOCKED`. C1–C11 can never mask a broken
  store lifecycle.
* C8 compares the **raw HTTP request bytes**. A difference that is only the
  host's `Wall time:` notice is still a difference and therefore a `FAIL`.

The host-integration runner prints its own rows and exits `0` only when all
of them are `PASS`:

```text
host.extension-loaded            PASS
host.restore-tool-registered     PASS
host.store-opened                PASS
host.main-session-admitted       PASS
host.tool-result-dispatched      PASS
host.shutdown-observed           PASS
OVERALL PASS
```

## 7. What is measured

* **Harness runtime** — the Node.js process which drives the test.
* **OMP runtime** — the installed OMP/Bun binary which produces the tool
  results. The two are reported separately and are never merged.
* **Store backend** — the persistent backend the OMP process actually opened
  (`files` in the native acceptance; `node:sqlite` is never assumed to exist
  in OMP's Bun runtime).

* **Production host integration** — the source extension
  (`packages/mco-adapter-omp/src/tk12-omp-extension.js`) loaded into a real
  OMP process: tool registration, store open before the first write,
  `tool_result` dispatch and the shutdown path.
* **Release gate** — the process-bound capability
  (`packages/mco-adapter-omp/src/tk12-release-gate.js`). It is bound to the
  live OMP process, session, runtime version and platform. Without an
  approval capability the production extension stays in bypass; there is no
  environment variable or config key which opens it.

The host-integration runner proves the **production** extension against the
real host on real events. Its rows are:

```text
host.extension-loaded            the real OMP host loaded the production extension module
host.restore-tool-registered     the host accepted mco_restore_original and knows it in its own catalogue
host.restore-tool-offered        the host offered the restore tool to the model
host.main-session-admitted       the main agent session was admitted by the release gate
host.store-opened                the persistent store was opened (recovered) before the first write
host.tool-result-mutated         the product factory shortened the tool result and the session entry carries it
host.session-secret-free         the persisted session carries no secret in content or in details
host.restore-executed            the OMP host executed the registered restore tool
host.restore-integrity           the restore returned exactly the redacted bytes the store persisted
host.store-written               the isolated store holds the persisted original
host.purge-confirmed             the session purge was confirmed by the store itself, not by the shutdown event
host.backend-released            the durable backend was released deterministically
host.abrupt-end-keeps-store      the abruptly ended process left the persisted original behind
host.store-recovered             the next process recovered the store and restored the original
host.recovery-purge-confirmed    the recovering process confirmed the purge and released the backend
host.store-isolation             the OMP child never changed the pre-existing user store
host.store-isolation-live        the user store was never open while the OMP children ran
host.user-store-unlocked         the user store carries no residual lock after the run
```

**A mock answer is never a proof.** The loopback mock is the *model*: it
answers with assistant messages and tool **calls**, never with a tool
result. Every tool result in a captured request was produced by the OMP
host. A row therefore needs more than the mock's word: the mutation row
needs the **persisted session entry** of the OMP host, the restore
integrity row needs the **bytes the store actually wrote**, and the purge
row needs the **store's own answer** — a received shutdown event alone is
not a confirmation.

**The store is isolated.** The OMP child receives a replaced set of
per-user variables — on Windows `LOCALAPPDATA`, `APPDATA` and
`USERPROFILE`, on Linux `HOME` and the `XDG_*` variables, on macOS `HOME`
(TK-14/R22) — and the extension an explicit temporary store directory. No
user store is opened — not for the recovery pass, not for a write and not
for a purge.
The unit counterpart is
`packages/mco-adapter-omp/test/tk12-store-isolation.test.mjs`: a
pre-existing store with a sentinel file stays byte-identical while the
whole extension lifecycle runs against a separate temporary store.

**The isolation proof does not rely on a lock file.** A released backend
removes its `.mco.lock` again, so a store which was opened briefly and
written to would leave no trace in that file. The native runner therefore
compares the **real content** of a pre-existing user store — every file,
byte for byte — before and after the whole run
(`host.store-isolation`), and it observes the same directory **while the
children are running** (`host.store-isolation-live`): a store which is
open at that moment carries its lock file and its journal, so an open
store is visible even when it is released cleanly afterwards.
`host.user-store-unlocked` reports a leaked backend handle separately.
The five negative proofs of the final gate tranche live in
`packages/mco-adapter-omp/test/tk12-final-gate-lifecycle.test.mjs`.

**The production activation stays `BLOCKED`.** The runner drives the
production factory with the *laboratory* authority, which opens laboratory
gates only. The release authority refuses to issue while the external
release approval and the binary trust basis are missing
(`docs/development/tk12-release-gate-contract.md`).


## 8. Prohibited substitutions

WSL, Docker and virtual machines do not count as native acceptance. GitHub
Actions are not used as evidence for this ticket (billing). No real provider,
no production extension and no real secret may be used.
