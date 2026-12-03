# TK-14 / R24 — Runbook des autonomen Wirksamkeits-Piloten

**Basis-Commit:** `bc34758c37a65121625133896c203bc5139e451c` · **Branch:** `feat/tk13-pi-adapter`
**Plattform:** Windows x64, Node `v24.18.0`, npm `12.0.2`
**Host der Messung:** `.runtime/omp/18.22.0/omp.exe`, `omp/18.22.0`,
SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`
**Route:** `http://100.64.0.10:2100/v1` (Tailscale-Gateway, Peer `node-alpha`)
**Modell auf der Leitung:** `manifest/minimax/MiniMax-M3-subscription`

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. Die
Qualifizierung eines Hosts und ein Pilotlauf erteilen **keine**
Release-Freigabe.

---

## 1. Rules

- **Native host only.** WSL, container and virtual machine are not evidence.
- **No installation.** No `npm ci`, no OMP update, no dependency install.
- **The ledger is the bound.** Every external model request passes the
  persistent ledger immediately before the socket. The ledger refuses the
  request **before** the socket when an arm or the experiment exceeded its
  budget.
- **One identity.** The experiment identifier and the approval token are
  written into the policy of the ledger. A process which presents another
  policy is refused (`MCO_R11_EGRESS_LEDGER_MISMATCH`). A ledger which
  already spent its budget is refused (`MCO_R24_LEDGER_ALREADY_SPENT`) —
  a restart may not buy a second budget.
- **No efficacy peeking.** The run ends after the planned number of
  slots. The stop conditions watch the **state** of the run, never its
  result. No slot is replaced.
- **No imputation.** A request which left the machine without reporting a
  usage stays a hole. The sum of the arm is a lower bound and says so.
  The missing tokens are **missing**, not zero.
- **The primary metric includes the cache.** The provider's reported
  total tokens, cache read included. A metric over "new" input tokens
  would count the cache as a saving, and the cache is a property of the
  conversation, not of the treatment.

---

## 2. The plan

The plan is the **R21 pilot plan**, unchanged. Its digest is its
identity.

| Property | Value |
|---|---|
| Seed | `mco-r21-pilot-autonomous-evaluation-v1` |
| Digest | `c3b64c3f950f1459fe914b4bfa57469a94172e698484d98b9e7805599ea81fa9` |
| Tasks | `tk14-r14-a-log-diagnosis`, `tk14-r14-b-multi-file-bugfix`, `tk14-r14-c-small-bugfix` |
| Repetitions per task | 5 |
| Slots (A/B pairs) | **15** |
| Arms | **30** |
| Arm order | balanced per task (3/2, 2/3, 3/2), randomised inside the balance |
| Slot order | mixed across the tasks — no task block |
| Requests per arm | **12** (twice the observed maximum of an arm: 6) |
| Hard experiment maximum | **360** |
| Expected consumption | ~135 requests (~9 per slot), based on the two real live runs |
| Overhead requests | **0** — no reload, retry or probe requests |

### 2.1 What is identical in both arms

| | |
|---|---|
| Task, prompt | same prompt, same fixture, same snapshot digest |
| Model | same route, same parameters, `stream: false` |
| **Tool palette** | **identical**, `mco_restore_original` included in **both** arms |
| Permissions | identical — no arm receives a tool the other does not have |
| Limits | identical (`maxToolCalls`, `maxTurns`, `maxWallClockMs`, `maxOutputBytes`) |
| Session, workspace, store | **fresh and disjoint** per arm (agent home, workspace, store, `LOCALAPPDATA`) |

### 2.2 The one difference

The MCO arm compresses the tool results and carries the restore tool; the
bypass arm passes the tool results through and its restore tool is
functional only in the sense that it has no original to restore.

> **The palette symmetry is a deliberate deviation from the R14 helper.**
> `toolPaletteOf()` of the R14 adds `mco_restore_original` to the MCO arm
> **only**. For a live run that is exactly the confound the R20 §3.2
> excludes. `symmetricPaletteOf()` of the R24 delivers the palette of the
> R20 plan in **both** arms.

---

## 3. The gates before the first external request

| # | Gate | Refusal |
|---|---|---|
| 1 | the host is a qualified runtime — version **and** digest | `MCO_R24_OMP_NOT_QUALIFIED` |
| 2 | the endpoint is the one address of the allowlist | `MCO_R24_ENDPOINT_NOT_ALLOWED` |
| 3 | the tailnet route is proven | `MCO_R24_TAILSCALE_UNVERIFIED` |
| 4 | the key of the route is in hand | `MCO_R24_API_KEY_MISSING` |
| 5 | the ledger of this experiment is **new** | `MCO_R24_LEDGER_ALREADY_SPENT` |

Every gate refuses **before** the first byte leaves the machine.

---

## 4. The stop conditions

Every condition is **technical**: it watches the state of the run, not its
result.

| # | Condition | Fires when |
|---|---|---|
| S1 | missing usage streak | three consecutive arms report no usage at all |
| S2 | missing usage share | more than 20 % of the requests of the run carried no usage |
| S3 | route drift | a response carries a model other than the pinned one |
| S4 | host abort streak | two consecutive slots end in an aborted arm |
| S5 | arm limit reached | the ledger refuses a request (12 per arm of a slot, 360 per experiment) |
| S6 | treatment not applied | an MCO arm had **eligible** tool results and compressed **none** of them, **without** the strategy's own refusal (`MCO_COMPRESS_RESULT_ERROR`) |
| S6b | compression path failed | the compression path of the MCO arm reported any core reason other than the profitability refusal |
| S7 | quality criterion | the checker of the task does not pass in an arm of the second consecutive slot |
| S8 | treatment not isolated | an arm did not report an isolated treatment (the bypass arm admitted a mutation, or the MCO arm did not) |

> **The three facts S6 tells apart.** A workload which contained
> **nothing compressible** is a fact about the task, not a failed
> treatment. A strategy which **declined** an eligible result because the
> compressed output would not have been strictly smaller
> (`MCO_COMPRESS_RESULT_ERROR`) is the conservative profitability guard
> working as designed. Only a **genuine failure** of the compression path
> — any other core reason — ends the pilot.

---

## 5. Native commands

### Windows PowerShell

```powershell
node --version
npm --version
(Get-FileHash -Algorithm SHA256 .runtime\omp\18.22.0\omp.exe).Hash
& .runtime\omp\18.22.0\omp.exe --version

npm run guard
npm run verify

# the smoke test — two pairs, then the full pilot. The ledger and the
# root are named explicitly so that the evidence survives the run.
node scripts/tk14-r24-pilot.mjs --omp "$PWD\.runtime\omp\18.22.0\omp.exe" `
  --ledger "$PWD\artifacts\tk14-r24\ledger-smoke" `
  --root   "$PWD\artifacts\tk14-r24\root-smoke" `
  --smoke 2 --output artifacts/tk14-r24/smoke.json

node scripts/tk14-r24-pilot.mjs --omp "$PWD\.runtime\omp\18.22.0\omp.exe" `
  --ledger "$PWD\artifacts\tk14-r24\ledger-full" `
  --root   "$PWD\artifacts\tk14-r24\root-full" `
  --output artifacts/tk14-r24/pilot.json

# the evaluation
node scripts/tk14-r24-analysis.mjs --input artifacts/tk14-r24/pilot.json
node scripts/tk14-r24-analysis.mjs --input artifacts/tk14-r24/pilot.json --json > artifacts/tk14-r24/analysis.json

The key of the route is named by its variable (`MANIFEST_API_KEY`) and is
never written into a file, an argument or an artefact.

### The evidence freeze

```powershell
node scripts/tk14-r24-evidence-freeze.mjs --bundle artifacts/mco-r23-r23.bundle --output artifacts/tk14-r24/evidence-freeze.json
```

The freeze records the HEAD, the raw `git status`, the digest of every
changed and untracked file, the lockfile digests and the digests of the
files the qualification exercises. It then clones the local bundle into a
temporary directory and compares the tracked tree byte for byte.

---

## 6. What the pilot does **not** claim

Five repetitions per task carry **no** benefit claim: the R20 requires
twenty at an assumed paired coefficient of variation of 15 %. The pilot
reports the **measurement** and its **limit**. The verdict of the report
— POSITIVE / NEGATIVE / INCONCLUSIVE — is a verdict about **this pilot**,
not a release statement about the product.

## 7. The known confound which cannot be controlled

The **provider cache is global and persistent across runs**. It cannot be
reset per arm: the first request of an arm already reads a cache prefix,
because the preflight of the same experiment warmed it. The primary
metric is **invariant** against it (the cache tokens are counted in the
input tokens), but the **cache share** and the **costs** are not. They are
measured as covariates and reported as `UNKNOWN` where they are not
provable.
