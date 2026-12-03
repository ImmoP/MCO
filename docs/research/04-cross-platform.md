# 04 — Cross-platform engineering facts (Windows / Linux / macOS)

**Status:** research complete. Facts verified against primary sources on **2026-11-10**.
**Requirement under test:** MCO must run **natively** on Windows 10/11 x64, Linux x64 (later ARM64), macOS ARM64 and macOS x64 — **no WSL, Docker or VM** as a runtime prerequisite. Preferred stack: TypeScript/Node.js, with an **optional** Python sidecar only if it genuinely works on all three OS families.

**Evidence labels.** Statements are sourced unless marked:
`[INFERENCE]` = my reasoned conclusion from the cited facts, not stated by the source.
No claim below was taken from a secondary blog unless explicitly labelled.

---

## 0. Executive summary

1. **The stack is viable natively on all four required targets, and CI can prove it.** GitHub-hosted runners now cover every cell of the required matrix, including **`macos-15-intel` / `macos-26-intel` for macOS x64** and **`ubuntu-24.04-arm` for Linux ARM64** (S1). No WSL/Docker/VM is needed to test any of it.
2. **`macOS x64` is the weakest link, and it is weak for a documented reason:** Node.js classifies macOS x64 as **Experimental** support tier while macOS arm64 is Tier 1 (S8). Official `darwin-x64` binaries are still produced (S8), so it *works*, but it is the only required target with **no release-blocking upstream test coverage**. Plan for that explicitly rather than assuming parity.
3. **macOS x64 has a hard external deadline.** macOS 26 ("Tahoe") is the last major macOS release supporting Intel Macs, and Apple announced that **macOS 27 is the final release supporting Rosetta** — Intel-only binaries will stop running on Apple silicon after it (S14, S15). Native arm64 builds are therefore mandatory; arm64-under-Rosetta is not a substitute for the macOS x64 target.
4. **Nothing in the preferred stack requires a compiler on end-user machines, provided native code ships prebuilt.** `better-sqlite3@13.0.3` ships `.node` prebuilds for **darwin-arm64, darwin-x64, linux-x64, linux-arm64, linuxmusl-x64, linuxmusl-arm64, win32-x64, win32-arm64** inside the npm tarball, and — critically — **has no `install`/`postinstall` script** (S10). It loads the matching prebuild at runtime via `node-gyp-build`-style path resolution, so npm 11's new install-script gating does not break it.
5. **`node:sqlite` is the lowest-friction storage choice** (in-core, no native addon, travels inside a SEA binary), but it is **Stability 1.2 "Release candidate"**, not stable (S9). Treat its API as churn-prone until it graduates.
6. **Single-file binaries are cross-*platform* but not cross-*built*:**
   - Node SEA can inject a blob into a *foreign* `node` binary (`executable` field), but `useCodeCache`/`useSnapshot` **must** be off, otherwise the result crashes on the target (S7).
   - `@yao-pkg/pkg` cross-compiles all targets from one host, but the docs state macOS targets "build cleanly but cannot be executed from Linux" — they must be *tested* on a Mac or macOS runner (S11).
   - `bun build --compile` takes explicit `bun-{darwin,linux,windows}-{arch}` targets and cross-compiles (S12).
7. **The three genuinely dangerous OS-specific behaviours are, in order: Windows file locking/path semantics, Windows signal semantics, and code signing/notarization.** Firewall prompts are avoidable by binding to loopback only (reported behaviour, S25). Signals are *not* portable: `SIGTERM` cannot be delivered or caught on Windows in any useful way (S20, S21), so graceful shutdown must be designed around something else.
8. **The optional Python sidecar is feasible but should stay optional and prebuilt.** `uv` is Tier 1 on all four targets except Linux/Windows **arm64** (Tier 2) (S15), and python-build-standalone publishes builds for all four targets (S16). PyInstaller/Nuitka must be **built per-OS** — no supported cross-OS build (S17, S18). PyPI wheel coverage is *not* uniform: `torch` has **no macOS x64 and no Windows arm64 wheel**, and `onnxruntime` has **no macOS x64 wheel** (S19) — so any ML dependency would break the macOS x64 target outright.
9. **Two hard operational gates, both non-technical:** Apple Developer Program membership (99 USD/year) for Developer ID signing + notarization (S13, S22), and Windows Authenticode signing where the **private key must live in a hardware crypto module** since 2023-06-01 (CA/B Forum, S23) — i.e. a cloud signing service or a physical token, not a `.pfx` in CI.
10. **Biggest cross-platform risks, ranked:** (a) macOS x64 Experimental tier + Intel sunset; (b) Windows signal/locking semantics forcing platform-specific shutdown code; (c) code-signing/notarization as a release blocker; (d) Python wheels missing for macOS x64 / Windows arm64 if ML is ever needed; (e) Linux glibc ≥ 2.34 floor (and `libatomic` from Node 25) shrinking the supported distro set; (f) `node:sqlite` API churn.

---

## 1. GitHub Actions hosted runners (CI substrate)

Source: S1 (docs.github.com runner reference), S2 (per-image READMEs), S3 (runner pricing), S4 (Actions limits), S5 (workflow syntax), S6 (setup-node).

### 1.1 Current labels and architectures

| Runner | Label(s) | Arch | Public repo | Private repo |
|---|---|---|---|---|
| Ubuntu 24.04 | `ubuntu-latest`, `ubuntu-24.04` | x64 | 4 CPU / 16 GB / 14 GB SSD | 2 CPU / 8 GB |
| Ubuntu 26.04 | `ubuntu-26.04` | x64 | 4 CPU / 16 GB | 2 CPU / 8 GB |
| Ubuntu 22.04 | `ubuntu-22.04` | x64 | 4 CPU / 16 GB | 2 CPU / 8 GB |
| Ubuntu-slim | `ubuntu-slim` | x64 | 1 CPU / 5 GB, **container**, **15-min job cap**, unprivileged | available |
| Ubuntu ARM64 | `ubuntu-24.04-arm`, `ubuntu-22.04-arm`, `ubuntu-26.04-arm` | arm64 | 4 CPU / 16 GB | 2 CPU / 8 GB |
| Windows Server 2025 | **`windows-latest`**, `windows-2025`, `windows-2025-vs2026` | x64 | 4 CPU / 16 GB | 2 CPU / 8 GB |
| Windows Server 2022 | `windows-2022` | x64 | 4 CPU / 16 GB | 2 CPU / 8 GB |
| Windows 11 ARM64 | **`windows-11-arm`**, `windows-11-vs2026-arm` | arm64 | 4 CPU / 16 GB | 2 CPU / 8 GB |
| macOS 26 arm64 | **`macos-latest`**, `macos-26`, `macos-15`, `xcode-27` | arm64 | 3 CPU (M1) / 7 GB / 14 GB | same |
| macOS 15/26 Intel | **`macos-15-intel`**, `macos-26-intel` | x86_64 | 4 CPU / 14 GB / 14 GB | same |

Notes that matter for MCO:
- **`macos-latest` is arm64** (macOS 26 as of 2026-11; S2 confirms image version 20261102). Anyone who writes `runs-on: macos-latest` and assumes Intel is wrong. macOS x64 **must** use `macos-15-intel` or `macos-26-intel`.
- **`ubuntu-latest` is x64.** Linux ARM64 requires the explicit `-arm` labels.
- `windows-11-arm` exists and is GA, but it is **not** `windows-latest`.
- `ubuntu-22.04` is being deprecated (unsupported 2027-04-17 per image announcement), and `ubuntu-latest` will move to 26.04 — pin explicit versions in the matrix to keep the glibc floor stable.
- arm64 macOS limitations (S1): GitHub-authored actions are compatible, **community actions may not be**; no nested virtualization; **no static UUID/UDID** on arm64 runners (relevant only if signing+testing on the same host).

### 1.2 Node.js and shell availability on runners

| Image | Default Node | Cached Node | npm |
|---|---|---|---|
| `windows-2025` | 22.23.4 | 22.23.4, 24.22.2 | 10.9.9 |
| `windows-11-arm` | **24.21.0** | — | **11.19.0** |
| `ubuntu-24.04` | 22.23.4 | 22.23.4, 24.22.2 | 10.9.9 |
| `macos-15-arm64` | 22.23.4 | 22.23.4, 24.22.2 | 10.9.9 |

- **Windows runners do have bash** — three of them: `gitbash.exe` (Git for Windows, Bash 5.3.15), `msys2bash.cmd`, and `wslbash.exe` (S2). The **default shell on Windows is PowerShell (`pwsh`)**, not bash (S5). Linux/macOS default to `bash -e {0}`.
- Consequence `[INFERENCE]`: a `shell: bash` step works on all three families, but the safer pattern is to keep logic in `node scripts/foo.mjs` and invoke `node` from any shell. Do not rely on `cmd`-vs-bash quoting differences, and never rely on `/`-only path literals.
- Windows runners run as **administrator with UAC disabled** (S1), which means CI will *not* reproduce end-user permission/firewall behaviour. Treat Windows-specific UX as untestable in CI beyond code paths.

### 1.3 Matrix, caching, limits

- Matrix limit: **256 jobs per workflow run** (S4). Free plan: **20 concurrent jobs, max 5 concurrent macOS jobs**; Pro 40; Team 60; Enterprise 500 (50 macOS). So a 6-row matrix will *queue* on macOS — a real wall-clock cost, not a failure.
- Per-job execution limit 6 h; workflow 35 days (S4).
- `actions/setup-node@v7` supports `architecture: x64|arm64|...` (must be combined with `node-version`) and caches the **global package cache**, not `node_modules`, keyed off the lockfile hash (S6). Cache is per-runner-OS, so it does not share across `windows-latest` and `ubuntu-latest`.
- Cache storage 10 GB per repo on every plan (S4).
- Pricing per minute (S3): Linux x64 2-core **$0.006**, Linux arm64 2-core **$0.005**, Windows x64 **$0.010**, Windows arm64 **$0.010**, macOS **$0.062** (~10× Linux). `[INFERENCE]` Put macOS x64 on a nightly/release-only job if cost matters.

### 1.4 Proposed CI matrix (exact)

```yaml
name: cross-platform
on:
  push: { branches: [main] }
  pull_request:
  schedule: [{ cron: '0 4 * * *' }]   # nightly: macOS x64 + ARM rows

jobs:
  test:
    strategy:
      fail-fast: false
      matrix:
        include:
          # --- REQUIRED TODAY -------------------------------------------------
          - os: windows-latest        # Windows 10/11 x64 (closest CI proxy: Server 2025)
            arch: x64
            tier: required
          - os: ubuntu-24.04          # Linux x64, glibc 2.39 (Node floor is 2.34)
            arch: x64
            tier: required
          - os: macos-latest          # macOS 26 arm64 (Apple silicon)
            arch: arm64
            tier: required
          - os: macos-15-intel        # macOS x64 — the Experimental-tier target
            arch: x64
            tier: required
          # --- AVAILABLE NOW, ADD WHEN ARM64 LINUX IS IN SCOPE ----------------
          - os: ubuntu-24.04-arm      # Linux arm64
            arch: arm64
            tier: later
          # --- AVAILABLE, ADD WHEN WINDOWS ARM64 IS IN SCOPE ------------------
          - os: windows-11-arm        # Windows 11 arm64
            arch: arm64
            tier: later
          # --- FLOOR CHECKS (cheap insurance, nightly only) -------------------
          - os: ubuntu-22.04          # oldest glibc we claim to support (2.35)
            arch: x64
            tier: nightly
        node: [24.x, 26.x]            # current LTS lines (see §2.1)
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: ${{ matrix.node }}
          architecture: ${{ matrix.arch }}
          cache: npm
          cache-dependency-path: package-lock.json
      - run: npm ci
      - run: npm run build
      - run: npm test
      # Cross-platform smoke test: exercise the real OS boundaries, not just units
      - run: node scripts/smoke.mjs
      # Platform-specific assertions that must NOT be skipped
      - if: runner.os == 'Windows'
        run: node scripts/smoke-windows.mjs   # path length, EPERM rename, shutdown path
      - if: runner.os == 'macOS'
        run: node scripts/smoke-macos.mjs     # ~/Library paths, quarantine-free run
```

Rules for this matrix:
1. Keep `fail-fast: false` — one OS failing must not hide the others.
2. Pin distro versions, never `-latest`, for the *floor* checks; use `-latest` only where you want to discover breakage early.
3. `macos-15-intel` and `macos-26-intel` are interchangeable for Node work; prefer `macos-15-intel` to exercise the older supported macOS and to avoid macOS-26-only toolchain drift.
4. Add `windows-11-arm` and `ubuntu-24.04-arm` as `continue-on-error: true` until ARM64 is a declared target — they are free signal.
5. Because Windows defaults to `pwsh`, either set `defaults.run.shell: bash` at workflow level or (better) make every step `node …`.

---

## 2. Node.js runtime

### 2.1 Release lines (as of 2026-11-10)

Source: S26 (`nodejs/Release` schedule).

| Line | Status on 2026-11-10 | LTS since | Maintenance | EOL |
|---|---|---|---|---|
| v26 "Lithium" | **Active LTS** | 2026-10-28 | 2027-10-20 | 2029-04-30 |
| v24 "Krypton" | **Maintenance LTS** | 2025-10-28 | 2026-10-20 | 2028-04-30 |
| v22 "Jod" | Maintenance LTS | 2024-10-29 | 2025-10-21 | 2027-04-30 |
| v20 "Iron" | **EOL** | 2023-10-24 | 2024-10-22 | 2026-04-30 |
| v25 | **EOL** | — | 2026-04-01 | 2026-06-01 |
| v27 | Alpha (2026-10-28); release 2027-04-22 | — | — | 2030-04-30 |

**Recommendation `[INFERENCE]`:** target **Node 24 and 26**, with `"engines": { "node": ">=24" }`. Do not build on an odd-numbered line.

### 2.2 OS/architecture support tiers (this is the critical table)

Source: S8 (`nodejs/node` `BUILDING.md`, current `main`).

| OS | Arch | Versions | **Tier** |
|---|---|---|---|
| GNU/Linux | x64 | kernel ≥ 5.14, glibc ≥ 2.34 | **Tier 1** |
| GNU/Linux | arm64 | kernel ≥ 5.14, glibc ≥ 2.34 | **Tier 1** |
| GNU/Linux | x64 (musl) | kernel ≥ 6.12, musl ≥ 1.2.5 | Tier 2 |
| Windows | x64 | **≥ Windows 10 / Server 2016** | **Tier 1** |
| Windows | arm64 | ≥ Windows 10 | Tier 2 |
| macOS | arm64 | ≥ 13.5 | **Tier 1** |
| macOS | **x64** | ≥ 13.5 | **Experimental** |

Three consequences that should shape the plan:

- **macOS x64 is Experimental.** Tier definition (S8): "May not compile or test suite may not pass… Test failures on experimental platforms do not block releases." The Node project's own guidance is "For production applications, run Node.js on supported platforms only (Tier 1 or 2)." Building for macOS x64 therefore means shipping a supported product on an upstream-unsupported-on-paper configuration.
  - Mitigation `[INFERENCE]`: keep macOS x64 pinned to a specific tested Node patch release, run `macos-15-intel` on every PR, and document the tier honestly. Do **not** let it silently rot until release.
- **Linux glibc floor is 2.34.** Official binaries are built on RHEL 9 and need `glibc ≥ 2.34` and `libstdc++ ≥ GLIBCXX_3.4.29` — i.e. Ubuntu 22.04+, Debian 12+, RHEL 9+ (S8). Ubuntu 20.04 / CentOS 7 / Debian 11 are **out**.
- **Since Node 25, official Linux binaries link `libatomic`** and that runtime package must be installed on the target (S8). `[INFERENCE]` This is a new, easy-to-miss packaging dependency; add it to install docs and to any container/base-image guidance.
- Official binaries exist for: `win-x64`, `win-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`, `linux-x64-musl` (S8 + S27 file lists). **Every required target has a first-class official binary.**

### 2.3 Single-executable options and their real cross-compilation constraints

**Node.js SEA** (source: S7, plus S28 for the v24-era toolchain):

- Stability **1.1 — Active development**. Two generations of tooling exist:
  - **Node 24 era:** `--experimental-sea-config sea-config.json` → blob → inject with **`postject`**. Confirmed still the documented path in the v24 docs (S28).
  - **Node ≥ 25.5:** first-party `node --build-sea sea-config.json` (S7).
- Config fields: `main`, `mainFormat` (`commonjs`|`module`), **`executable`** (any `node` binary → this is what enables cross-platform assembly), `output`, `disableExperimentalSEAWarning`, `useSnapshot`, `useCodeCache`, `useVfs`/`vfsArchive` (v26.9+), `execArgv`, `assets`.
- **Cross-platform rule (verbatim, S7):** "When generating cross-platform SEAs… `useCodeCache` and `useSnapshot` must be set to false… the generated executable might crash on startup." Also: "The version of the Node.js binary used to produce the blob must be the same as the one to which the blob will be injected."
- **Module loading is not filesystem-based** in the injected script: `require()`/`import` can only load built-ins; the app must be **pre-bundled into one JS file** (S7).
- **Native addons cannot be loaded from the SEA VFS** — `process.dlopen()` requires a real file, so `.node` assets must be written to a temp file first (S7).
- Signing: macOS `codesign --sign -`; Windows `signtool` optional (unsigned still runs) (S7).

**`vercel/pkg`:** **deprecated and archived** at 5.8.1; README explicitly points at Node SEA (S29). Do not adopt.

**`@yao-pkg/pkg`** (maintained fork, latest 6.25.0; S11, S30):
- Generates targets such as `node24-macos-arm64`, `node24-win-x64`, `node24-linux-x64`; docs claim **cross-OS and cross-arch** builds, with a caveat table: Node 22 **Standard mode has a known regression**; Enhanced SEA mode works on Node 22+; Node 24 works in both modes.
- Verbatim caveat: "macos-* targets build cleanly but cannot be executed from Linux — regressions reported on macOS hosts must still be reproduced on a real Mac or the GitHub Actions macos-* runners."
- Native addons are supported (assets are materialised to a virtual/real FS; `.node` files need real paths).

**`bun build --compile`** (S12): targets are `bun-darwin-${arch}`, `bun-linux-${arch}[-musl]`, `bun-windows-${arch}`; the API accepts `compile: 'linux-x64'` from any host, i.e. genuine cross-compilation. `[INFERENCE]` Bun is a different runtime (not Node), so adopting it would invalidate the "Node.js" premise and any Node-API addon assumptions — keep it as a fallback, not the plan.

**Bottom line `[INFERENCE]`:** produce **one SEA per target on that target's runner** for shipped artifacts (maximum fidelity, code cache allowed), and reserve `executable`-based cross-assembly for the rare case where a runner is unavailable. Always test the produced binary on the OS it targets; a cross-built artifact that *builds* is not evidence that it *runs*.

### 2.4 Native addons and prebuilt binaries per OS/arch

Verified directly from the published tarball and registry metadata (S10):

- `better-sqlite3@13.0.3`, `engines: { node: ">=22" }`, depends on `node-addon-api ^8` → **Node-API**, so a single build is ABI-stable across Node majors.
- Shipped files: `lib/binding.js`, `lib/database.js`, and `prebuilds/` containing exactly:
  `darwin-arm64.node`, `darwin-x64.node`, `linux-arm64.node`, `linux-x64.node`, `linuxmusl-arm64.node`, `linuxmusl-x64.node`, `win32-arm64.node`, `win32-x64.node`.
- Resolution logic (`lib/binding.js`): platform/arch tuple → `prebuilds/<plat>-<arch>.node`, with **musl detection** via `process.report.getReport().header.glibcVersionRuntime`; if missing, falls back to `build/Release/better_sqlite3.node` (node-gyp output).
- **`package.json` `scripts` contains no `install` or `postinstall`** — only `test`, `clean`, `download`, `benchmark`, `build-debug`, `build-release`. Consequence `[INFERENCE]`: npm 11's new install-script allow-listing (`allowScripts` / `--allow-scripts`, S31) does **not** affect this dependency; there is no build step at install time and no compiler is required.

If you ever need a package that *does* compile at install time, the toolchain requirements are (S32): **Windows** → Visual Studio 2019+ with "Desktop development with C++" (plus ARM64 components for win-arm64) **and** a supported Python; **macOS** → Xcode Command Line Tools (`xcode-clt`); **Linux** → `gcc`/`g++`/`make` + Python. That is a *developer/CI* requirement, not an end-user one, as long as prebuilds exist.

### 2.5 npm install behaviour: Windows vs Unix

Sources: S33 (npm folders), S34 (npm config/`bin-links`), S35 (package.json), S36 (MAX_PATH).

| Aspect | Windows | Linux / macOS |
|---|---|---|
| Global prefix default | `%AppData%\npm` | `/usr/local` (or node's install prefix) |
| Global module dir | `{prefix}\node_modules` | `{prefix}/lib/node_modules` |
| Bin shims | `.cmd`/`.ps1` shims in `{prefix}` | symlinks into `{prefix}/bin` |
| Cache | `%LocalAppData%\npm-cache` | `~/.npm` |
| `node_modules/.bin` | `.cmd` shims | symlinks |
| Path separator | `\` (accepts `/` in most APIs) | `/` |
| Max path | **260 chars unless** `LongPathsEnabled=1` **and** the executable's manifest declares `longPathAware`; then up to 32,767 with `\\?\` | 4096 (PATH_MAX) typical |
| Case sensitivity | Insensitive (NTFS default; POSIX semantics opt-in per-directory) | Sensitive |
| Deleting/renaming an open file | Fails (`EPERM`/`EBUSY`) | Allowed |

Practical rules `[INFERENCE]`:
- **Never** rely on `node_modules` nesting depth. Windows `MAX_PATH` bites hardest exactly at `node_modules/.pnpm/...` depths. Set a short install root (e.g. `C:\mco`) or a shallow `npm config set prefix`.
- Use `bin-links=false` only if you must avoid shims; otherwise keep the default and invoke via `npx`/`npm exec`.
- Never construct paths with string concatenation. `node:path` + `node:url` (`pathToFileURL`) only.
- Never assume `fs.rename` succeeds on Windows while a handle is open. `fs.rm`/`fs.rmdir` accept `maxRetries`/`retryDelay` specifically for `EBUSY`/`EPERM`/`ENOTEMPTY` (S37).

---

## 3. Python sidecar feasibility

Verdict first: **feasible on all four targets, but only as an optional, prebuilt component, and only if its dependency set has wheels for every target.** It must never be on the critical path for Windows or macOS x64.

### 3.1 `uv` platform support

Source: S15.

| Platform | uv tier | Meaning |
|---|---|---|
| macOS arm64 | **Tier 1** | continuously built, tested, developed |
| macOS x86_64 | **Tier 1** | same |
| Linux x86_64 | **Tier 1** | same |
| Windows x86_64 | **Tier 1** | same |
| Linux aarch64 | Tier 2 | built, **test suite not run** |
| Windows arm64 | Tier 2 | built, test suite not run |

- Min OS: **Windows 10 / Server 2016**; **macOS 13+** (macOS 12 works but needs a `realpath` binary); Linux glibc- and musl-based builds both published, glibc floor `manylinux_2_17` x86_64 / `manylinux_2_28` aarch64 (S15).
- `uv` **downloads and manages CPython itself** (from python-build-standalone), auto-downloading on demand; installed versions live under `~/.local/share/uv/python/<impl>-<ver>-<os>-<arch>`, with a **junction** (Windows) instead of a symlink for the minor-version directory (S38).
- `[INFERENCE]` This is the least-bad way to ship a Python sidecar: you do not depend on the user's Python at all, and `uv` is a single static-ish binary with official builds for every required target.

### 3.2 Interpreter distribution (python-build-standalone)

Verified against the latest release's asset list (S16, tag `20261026`, 991 assets): `install_only` archives exist for
`x86_64-apple-darwin`, `aarch64-apple-darwin`, `x86_64-pc-windows-msvc`, `aarch64-pc-windows-msvc`, `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`.
→ **All four required targets are covered**, including macOS x64 and Windows arm64.

Windows alternative: the **embeddable package** (`py install PythonEmbed\3.15 --target=<dir>`) — a minimal, relocatable CPython "suitable for embedding into larger applications" (S39). `[INFERENCE]` It is minimal by design, so third-party packages must be vendored/pre-installed rather than `pip install`ed at first run; that is a feature for a sidecar, not a bug.

### 3.3 Freezing: PyInstaller / Nuitka

Source: S17 (PyInstaller requirements + usage), S40 (PyInstaller multi-arch), S18 (Nuitka).

- **PyInstaller** runs on Windows 8+, macOS 10.15+, Linux (needs `ldd`, `objdump`, `objcopy`). It **cannot cross-build between OS families**: the only cross-OS statement in the docs is "It is said to be possible to cross-develop for Windows under GNU/Linux using the free Wine environment. Further details are needed." That is not a supported path.
- On macOS it can build **`x86_64`, `arm64` or `universal2`** via `--target-arch` (macOS only), *provided the Python installation supports the target architecture* (S40/S17). **`universal2` is the only way to cover both macOS targets with one artifact** — and it requires a universal2 Python build.
- Critical macOS build-host rule: "PyInstaller builds apps that are **compatible with the macOS release in which you run it, and following releases**" (S17). `[INFERENCE]` → **build macOS artifacts on the oldest macOS you intend to support** (i.e. a macOS 13/14 host or a pinned older runner), otherwise the binary won't launch on older systems. This directly conflicts with using `macos-26` as the build host.
- **Nuitka** compiles Python to C and builds standalone binaries; its own CI example is a matrix of `macos-latest`, `ubuntu-latest`, `windows-latest` — i.e. build per OS (S18). `[INFERENCE]` Same no-cross-OS constraint as PyInstaller, plus a C compiler on the build host (which GitHub runners have).

### 3.4 Per-OS packaging, signing, and reputation

- **macOS:** distribution outside the App Store requires **Developer ID** signing with **Hardened Runtime**, a **secure timestamp**, and **notarization** via `notarytool` + `stapler` (S13). Hardened Runtime blocks JIT by default and requires entitlements for it — `[INFERENCE]` relevant if a sidecar embeds a JS/Python JIT. Membership: **99 USD/year** (S22). Since 2023, `altool`/Xcode ≤13 cannot upload (S13).
- **Windows:** Authenticode signing is optional for execution (Node's own SEA docs note "the unsigned binary would still be runnable", S7) but **SmartScreen** warns on files with no reputation — "If there's no reputation, the item is marked as a higher risk and presents a warning" (S24). Since **2023-06-01**, CA/B Forum requires code-signing subscriber private keys to be generated/stored/used in a **hardware crypto module** (FIPS 140-2 L2 equivalent) (S23). `[INFERENCE]` → you cannot keep a `.pfx` in CI secrets; you need a cloud signing service or a hardware token (and therefore a signing service that works from a GitHub runner).
- **Linux:** no OS-level signing; ship a `.tar.gz`/AppImage/deb and publish checksums. `[INFERENCE]`

### 3.5 Wheel availability — where it actually breaks

Verified live from the PyPI JSON API on 2026-11-10 (S19). `✅` = wheel for that platform tag exists, `—` = no wheel (sdist → needs a compiler).

| Package (version checked) | win_amd64 | win_arm64 | macOS x86_64 | macOS arm64 | manylinux x86_64 | manylinux aarch64 |
|---|---|---|---|---|---|---|
| numpy 2.5.4 | ✅ | ✅ | ✅ (`10_13/10_15`) | ✅ (`11_0`) | ✅ `2_27` | ✅ `2_27` |
| pandas 3.1.1 | ✅ | ✅ | ✅ (`10_9/10_13/10_15`) | ✅ | ✅ `2_24` | ✅ `2_24` |
| pillow 13.0.0 | ✅ | ✅ | ✅ | ✅ | ✅ `2_27` | ✅ `2_27` |
| zstandard 0.25.0 | ✅ | ✅ | ✅ | ✅ | ✅ `2014` | ✅ `2014` |
| **onnxruntime 1.31.1** | ✅ | ✅ | **—** | ✅ (`14_0`) | ✅ `2_28` | ✅ `2_28` |
| **torch 2.15.0** | ✅ | **—** | **—** | ✅ (`14_0`) | ✅ `2_28` | ✅ `2_28` |

**Consequences:**
- Pure-Python deps: fine everywhere.
- Common native deps (numpy/pandas/pillow/zstandard): fine everywhere, but note manylinux floors of `2_24`–`2_28` — `[INFERENCE]` Ubuntu 22.04 (glibc 2.35) and RHEL 9 are fine; anything older is not.
- **Any ML stack breaks the requirement.** `torch` has **no macOS x64 wheel and no Windows arm64 wheel**; `onnxruntime` has **no macOS x64 wheel**. Installing those on macOS x64 means building from source — practically infeasible for torch.
- **What fails without a compiler:** any dependency with no matching wheel, on any of the targets. For Python: MSVC Build Tools (Windows), Xcode CLT (macOS), gcc + `python3-dev` (Linux). For Node: `node-gyp` requirements as in §2.4. CI runners have all of these; **end users do not**, so "compiles at install time" is an unacceptable distribution strategy.

---

## 4. Local storage

### 4.1 SQLite availability and embedding options

| Option | Native? | Notes | Source |
|---|---|---|---|
| **`node:sqlite`** | built into Node | `Database` (sync), `StatementSync`, `backup()`, `session`/`loadExtension` gated by `allowExtension`, `timeout` = busy timeout. **Stability 1.2 Release candidate** (RC since v24.15/v25.7). Can be compiled out (`--without-sqlite`). | S9, S41 |
| **`better-sqlite3` 13.x** | prebuilt `.node` per platform/arch | Node-API (ABI-stable), 8 prebuilds in the tarball, **no install script**. Synchronous API. | S10 |
| `sqlite3` (node-sqlite3) | prebuilt or build | `[INFERENCE]` async callbacks; same node-gyp fallback risks. Not evaluated in depth. | — |

**Recommendation `[INFERENCE]`:** use **`node:sqlite`** for MCO. Reasons: zero native-addon packaging, zero install-script exposure, zero per-arch prebuild matrix, and it survives SEA bundling without temp-file extraction (whereas a `.node` addon requires `process.dlopen` on a real path, S7). Accept the RC-status risk: pin the Node minor, and keep the data layer behind a thin interface so `better-sqlite3` remains a drop-in fallback.

### 4.2 WAL behaviour (and the Windows-relevant parts)

Source: S42 (`sqlite.org/wal.html`), S43 (`howtocorrupt.html`), S44 (locking).

- WAL is a **persistent** database property; it survives close/reopen, so it is set once and then applies to all processes.
- **WAL does not work over a network filesystem** — it requires shared memory so all processes must be on the same host. If `PRAGMA journal_mode=WAL` cannot be honoured (VFS lacks the primitives), the pragma **returns the previous mode instead of failing** — so you must check the returned string, not assume success.
- Windows sync path is `FlushFileBuffers()`; Unix uses `fsync()`. Checkpoints are the only sync barrier under `synchronous=NORMAL`.
- Default autocheckpoint at **1000 pages**; long-running readers block checkpoints and grow the WAL. **Watch for a checkpoint never completing on a long-lived read transaction.**
- Page size cannot be changed once in WAL mode.
- Corruption vectors that matter for a desktop app (SC43): broken/missing locking (network shares, NFS), unlinking/renaming the DB while in use, deleting a hot journal, copying the DB without its `-wal`/`-shm`. **Never** put the DB under a synced folder (OneDrive/Dropbox/iCloud placeholder files) `[INFERENCE]` — those are non-POSIX-semantics filesystems and are the classic "my database got corrupted" story on both Windows and macOS.
- **Windows file locking** uses a different implementation (`os_win.c`) with different failure modes; SQLite has had Windows-specific recovery races historically (SC43 §8.8). `[INFERENCE]` Use a **single writer process** design and set a non-zero busy `timeout`; do not assume POSIX lock semantics.

### 4.3 Path conventions

| Purpose | Windows | Linux (XDG) | macOS |
|---|---|---|---|
| App data | `%LOCALAPPDATA%\<Vendor>\<App>` (= `%USERPROFILE%\AppData\Local\...`) | `$XDG_DATA_HOME` → default `~/.local/share/<app>` | `~/Library/Application Support/<bundle-id>/` |
| Config | `%APPDATA%` (Roaming) | `$XDG_CONFIG_HOME` → `~/.config` | `~/Library/Application Support/...` (or `Preferences` via NSUserDefaults only) |
| State / logs | `%LOCALAPPDATA%` | `$XDG_STATE_HOME` → `~/.local/state` | `~/Library/Logs/<app>` |
| Cache | `%LOCALAPPDATA%` | `$XDG_CACHE_HOME` → `~/.cache` | `~/Library/Caches/<bundle-id>/` |
| Sockets/runtime | named pipes | `$XDG_RUNTIME_DIR` (mode **0700**, owned by user, dies on logout) | `$TMPDIR` |

Sources: S45 (KNOWNFOLDERID: `FOLDERID_LocalAppData` = `%LOCALAPPDATA%`, `FOLDERID_RoamingAppData` = `%APPDATA%`), S46 (XDG Base Directory spec v0.8), S47 (Apple Library directory conventions).

- XDG rules are **MUST**-level: values must be absolute; relative/empty values are ignored; directories created with mode 0700 (S46).
- Apple's rule: "Your app is responsible for creating this directory as needed"; caches go in `~/Library/Caches/<bundle-id>/`; **never** create files directly in `Preferences` (S47).
- Note macOS has no XDG by default; `[INFERENCE]` many CLI tools still honour `XDG_*` when explicitly set, but the default must be `~/Library/...`.
- Implementation `[INFERENCE]`: one `paths.ts` with a 3-way switch; resolve lazily (a module-load-time constant breaks tests and makes `%LOCALAPPDATA%` changes invisible).

### 4.4 Line endings, case sensitivity, locking

| Concern | Windows | Linux | macOS |
|---|---|---|---|
| Default text EOL in working tree | **CRLF** (`text` set + no `core.autocrlf`/`core.eol` ⇒ `eol=crlf`) | LF | LF |
| EOL conversion | `core.autocrlf`, `core.eol`, `.gitattributes` `text`/`eol` (S48) | same | same |
| Filesystem case | **insensitive** by default (NTFS; POSIX case sensitivity is opt-in per-directory). Microsoft: "Do not assume case sensitivity." (S36) | sensitive | **insensitive** by default on APFS `[INFERENCE]` — primary Apple doc not retrieved; treat as case-insensitive for safety |
| Rename/delete of open file | **fails** (`EPERM`/`EBUSY`) | succeeds | succeeds |
| File locking | mandatory-ish (share modes) via `os_win.c` (S44) | POSIX advisory (flock/fcntl) | POSIX advisory |

Repo rules `[INFERENCE]`, all cheap and all preventive:
- `.gitattributes`: `* text=auto eol=lf`, plus `*.node binary`, `*.sqlite binary`, `*.db binary`, `*.png binary`.
- Never compare filenames case-sensitively in code that may run on macOS/Windows.
- Never rely on directory iteration order; sort explicitly.
- Any `rename`/`unlink` on a possibly-open file must go through a retry helper (Windows).
- Test fixtures with mixed-case sibling filenames (`Foo.txt` + `foo.txt`) will silently break on 2 of 3 OS families — avoid them or gate them.

---

## 5. Process and runtime concerns

### 5.1 Spawning child processes

Source: S49 (child_process), S50 (Node `process` signals), S51 (libuv signal).

- On Windows, `.bat`/`.cmd` **cannot** be launched with `execFile` — they are not executable without a terminal. Options: `spawn` with `shell: true` (discouraged; triggers DEP0190), `exec`, or spawn `cmd.exe /c` explicitly (S49).
- **Environment is case-insensitive on Windows**, and Node sorts `env` keys lexicographically, passing only the first match — so `PATH` and `Path` in the same object is a real bug (S49).
- Command lookup uses `options.env.PATH` if `env` is supplied; if `env` is set **without** `PATH`, Unix falls back to `/usr/bin:/bin` while Windows uses the process `PATH`. `[INFERENCE]` Always merge `process.env` rather than constructing a fresh env object.
- Shell scripts without shebang handling: on Windows a `.js` file is not executable — always spawn the *interpreter* (`process.execPath` for Node) plus the script path.

### 5.2 Signals vs Windows termination — the biggest portability trap

- Windows has **no signals**. Node emulates termination: `SIGINT`, `SIGTERM`, `SIGKILL` sent via `process.kill` all cause **unconditional termination** (S50). `SIGTERM` "is not supported on Windows, it can be listened on" — but it will *not* be delivered by the OS.
- libuv: watchers for `SIGILL, SIGABRT, SIGFPE, SIGSEGV, **SIGTERM**, SIGKILL` "are never received" on Windows (S51).
- `SIGHUP` **is** generated on Windows when the console window is closed, and the process gets **~10 seconds** before Windows terminates it unconditionally (S50, S51). `SIGBREAK` fires on Ctrl+Break.
- Consequences `[INFERENCE]`, and they are design-level:
  1. **Do not express graceful shutdown as "handle SIGTERM".** That works on Linux/macOS and is a no-op on Windows.
  2. Use a **control channel** instead: a loopback/IPC "shutdown" request, an inherited named pipe, or an explicit `mco stop` that talks to the running process. Add `SIGHUP`/`SIGBREAK` handlers on Windows as a *best-effort* extra (console close gives you ~10 s), and `SIGINT`/`SIGTERM` on POSIX.
  3. Flush SQLite (`wal_checkpoint(TRUNCATE)`) and release the single-instance lock **before** returning, since Windows may kill you at the 10-second mark.
  4. Ensure the shutdown path is idempotent and bounded (< a few seconds).

### 5.3 File watching

Source: S52 (`fs.watch` caveats), S53 (chokidar), S54 (libuv `uv_fs_event_t`), S55 (inotify(7)).

- `fs.watch` is explicitly "**not 100% consistent across platforms**", implemented by **inotify** (Linux), **kqueue** for files + **FSEvents** for directories (macOS), **`ReadDirectoryChangesW`** (Windows) (S52).
- Windows quirks (S52): **no events** if the watched directory is moved or renamed; **`EPERM`** when the watched directory is deleted; it monitors *directories*, so a file can be substituted under the same name without detection.
- Recursive watching: supported on Linux **since v19.1.0** (PR 45098), and on macOS/Windows via the native backends (S52). libuv notes `UV_FS_EVENT_RECURSIVE` is supported "only on OSX and Windows" at the *libuv* level (S54) — Node's Linux implementation wires up recursive mode itself. `[INFERENCE]` Do not use `libuv`-level flags through Node; rely on `fs.watch({recursive:true})` or a library.
- **inotify limits are per-user and finite**: `max_user_watches`, `max_user_instances`, `max_queued_events`; overflow is reported as **`IN_Q_OVERFLOW`** and events are **dropped** (S55).
- **Recommendation `[INFERENCE]`:** use **chokidar v6** — it normalises `add/change/unlink`, deduplicates, handles editor atomic-writes, supports recursive watching everywhere, and can fall back to stat polling (S53). Also: (a) scope watches narrowly, (b) ignore `node_modules`/`.git`, (c) on `EPERM`/overflow, do a **full rescan** rather than trusting the event stream, (d) never treat the watcher as the source of truth for correctness.

### 5.4 Localhost binding, proxies, firewall

- **Firewall prompts**: inbound is **blocked by default**; a prompt appears the first time an app "tries to communicate in the network". If the user is **not** an admin and is prompted, **block rules are created regardless of their choice**. If notifications are disabled, no allow rule is created and traffic stays blocked. Installers commonly add the rule themselves (S25).
- **Loopback-only binding avoids the prompt.** A concrete, current report: Vite/Node on Windows triggers the "allow Node.js JavaScript Runtime…" dialog *because* it binds `0.0.0.0` and `::` during a port-availability probe, even when the dev server is configured for `127.0.0.1` (S56). `[INFERENCE]` → **bind to `127.0.0.1` (and optionally `::1`) explicitly; never bind `0.0.0.0` or `::` for a local tool.** This is the single highest-leverage Windows UX decision in the whole document.
  - Caveat: this is a GitHub issue report, not a Microsoft statement. Microsoft's own rules doc only says the prompt appears on *inbound* traffic; loopback binds do not create inbound-remote reachability. Treat as **strongly indicated, verify empirically on a clean Win11 VM** before relying on it.
- **Proxies**: Node ≥ 22.21/24.5 supports `--use-env-proxy` / `NODE_USE_ENV_PROXY=1`, which reads `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` and routes requests through them; Stability **1.1 Active development** (S57). `[INFERENCE]` Node does **not** read the Windows WinINET/WinHTTP system proxy from the registry — if corporate Windows users configure a proxy in Settings, MCO must read `HTTP(S)_PROXY` env vars (Git/npm do) or query the registry itself. Make proxy config explicit in the app rather than magic.
- `undici` ships `EnvHttpProxyAgent` and `ProxyAgent` for programmatic control (S58).

### 5.5 Service / daemon installation per OS

| OS | Mechanism | Implication |
|---|---|---|
| Windows | **Service Control Manager (SCM)**; services must speak the SCM protocol (service control handler, start/stop codes). `[INFERENCE]` A plain console app cannot be installed as a service; you need a shim (WinSW/NSSM/`node-windows`) or a scheduled task. | Needs a wrapper binary + admin rights to install; logs go to Event Log unless redirected. S59 |
| macOS | `launchd` — `~/Library/LaunchAgents` (per-user) or `/Library/LaunchDaemons` (root), plist with `ProgramArguments`, `KeepAlive`, `RunAtLoad` (S47 lists the directories). | Per-user agent needs no admin; daemon does. |
| Linux | `systemd` user units (`~/.config/systemd/user/`) or system units; alternative: don't install a service at all. | `[INFERENCE]` user units need `loginctl enable-linger` to survive logout. |

**Recommendation `[INFERENCE]`:** ship MCO as a **foreground CLI plus an optional per-user background mode**, not as an OS service. Service installation is the highest-friction, highest-privilege, least-portable feature in the entire matrix, and every OS requires a different wrapper plus elevation. If a service is required later, treat it as three separate implementations, not one.

---

## 6. Compatibility matrix

Legend: **Yes** = native, supported, no caveat blocking the requirement. **Yes\*** = native but with a documented constraint. **No** = would break the requirement for that OS.

| Component | Windows x64 | Linux x64 | macOS arm64 | macOS x64 |
|---|---|---|---|---|
| **TypeScript/Node CLI** (run via `node`) | **Yes** — Tier 1, ≥ Win10/Server 2016 (S8) | **Yes** — Tier 1, glibc ≥ 2.34, kernel ≥ 5.14 (S8) | **Yes** — Tier 1, macOS ≥ 13.5 (S8) | **Yes\*** — **Experimental** tier, official `darwin-x64` binaries still built (S8) |
| **npm distribution** (`npm i -g mco`) | **Yes** — prefix `%AppData%\npm`, `.cmd` shims; watch `MAX_PATH` (S33, S36) | **Yes** — symlinks into `bin` | **Yes** | **Yes** |
| **Node SEA binary** | **Yes** — `node --build-sea` (≥25.5) or `postject` (24); `signtool` optional (S7, S28) | **Yes** — build on `ubuntu-24.04`; needs `libatomic` from Node 25 (S8) | **Yes** — must `codesign` before running on arm64 (S7, S61) | **Yes\*** — same pipeline; SEA inherits the Experimental runtime tier |
| **`@yao-pkg/pkg` binary** | **Yes** — `node24-win-x64` (S11) | **Yes** — `node24-linux-x64` | **Yes** — `node24-macos-arm64`, buildable anywhere but **must be tested on a Mac** (S11) | **Yes** — `node24-macos-x64` |
| **`bun build --compile`** | **Yes** — `bun-windows-x64` (S12) | **Yes** — `bun-linux-x64[-musl]` | **Yes** — `bun-darwin-arm64` | **Yes** — `bun-darwin-x64` `[INFERENCE from target grammar]` |
| **SQLite via `node:sqlite`** | **Yes** — in-core, no addon (S9) | **Yes** | **Yes** | **Yes\*** — works wherever Node works; RC API (S9) |
| **SQLite via `better-sqlite3`** | **Yes** — bundled `win32-x64.node` (S10) | **Yes** — `linux-x64.node` (+ musl variant) | **Yes** — `darwin-arm64.node` (S10) | **Yes** — `darwin-x64.node` (S10) |
| **File watcher (chokidar / `fs.watch`)** | **Yes\*** — no events on watched-dir move/rename, `EPERM` on delete (S52) | **Yes\*** — inotify watch limits, overflow drops events (S55) | **Yes\*** — FSEvents for dirs, kqueue for files (S52) | **Yes\*** — same as arm64 |
| **HTTP + proxy** | **Yes** — `--use-env-proxy` (v22.21/24.5), Stability 1.1; **no WinINET system-proxy integration** (S57) | **Yes** | **Yes** | **Yes** |
| **Localhost server** | **Yes\*** — bind `127.0.0.1` only; wildcard bind triggers firewall prompt, and non-admin users get a block rule regardless of answer (S25, S56) | **Yes** — no firewall prompt | **Yes** — first bind on `0.0.0.0` triggers the macOS firewall dialog `[INFERENCE]` | **Yes\*** — same as arm64 |
| **Python sidecar via `uv`** | **Yes** — Tier 1, Win10+ (S15) | **Yes** — Tier 1; ARM64 is Tier 2 (S15) | **Yes** — Tier 1, macOS 13+ (S15) | **Yes** — Tier 1 (S15) |
| **Python frozen binary (PyInstaller/Nuitka)** | **Yes** — Win8+; **must build on Windows** (S17, S18) | **Yes** — needs `ldd`/`objdump`/`objcopy`; **must build on Linux** | **Yes** — `--target-arch arm64`; build on oldest supported macOS (S17, S40) | **Yes** — or `universal2` from a universal2 Python (S17) |
| **Native addon built from source (node-gyp)** | **Yes\*** — needs VS 2019+/Build Tools + Python (S32) | **Yes\*** — needs gcc/g++/make + Python (S32) | **Yes\*** — needs Xcode CLT (S32) | **Yes\*** — same |
| **OS service / daemon** | **No (as a plain binary)** — requires SCM protocol + a shim (S59) | **Yes\*** — systemd unit, needs `enable-linger` for user units `[INFERENCE]` | **Yes** — launchd agent/daemon plist (S47) | **Yes** — same |
| **Code signing / notarization** | **Yes\*** — optional to run, but **SmartScreen** warns without reputation; key must be in an **HSM** since 2023-06-01 (S24, S23) | **n/a** — checksums only `[INFERENCE]` | **Required** — Developer ID + hardened runtime + notarization; 99 USD/yr (S13, S22) | **Required** — same |
| **ML deps in the sidecar** (`torch`, `onnxruntime`) | **`torch`**: Yes. `onnxruntime`: Yes (S19) | **Yes** (manylinux 2_28+) (S19) | **Yes** — both ship `macosx_14_0_arm64` (S19) | **No** — neither `torch` nor `onnxruntime` publishes a macOS x64 wheel (S19) |

---

## 7. Candidates that would fundamentally prevent native support

Ordered by how badly they break the requirement.

1. **Any ML/AI dependency at runtime** (`torch`, `onnxruntime`, and most GPU/accelerator stacks) **kills the macOS x64 target.** PyPI shows `torch 2.15.0` with wheels only for `win_amd64`, `manylinux_{2_28}_{x86_64,aarch64}` and `macosx_14_0_arm64` — **no macOS x64, no Windows arm64**. `onnxruntime 1.31.1` has **no macOS x64** wheel either (S19). Source-building torch on Intel macOS is not a viable shipping path. **Do not put ML in MCO's core or its sidecar.** If ML is ever required, it must be a separate, optional, arm64-only feature with a documented capability gap.
2. **`vercel/pkg`** — deprecated and archived; the maintainers redirect to Node SEA (S29). Adopting it isn't fatal tomorrow, but it is a guaranteed dead end with no security response.
3. **Requiring WSL2, Docker Desktop, or a Linux VM** — prohibited by the requirement itself, and would fail on Windows machines where virtualisation is disabled by policy and on macOS where nested virtualisation is unsupported on GitHub's arm64 runners (S1). Nothing in the preferred stack needs it.
4. **A Python-first architecture with C-extension dependencies installed at first run** — this converts every end user into a compiler owner. It fails on Windows (no MSVC), macOS (no CLT), and Linux (no `python3-dev`) by default. Only prebuilt/vendored dependencies are acceptable.
5. **Depending on a POSIX shell for MCO's own logic** (`.sh` scripts, `grep`/`sed` pipelines, `fork`, `chmod`, symlinks) — Windows CI has bash but **end users do not**, and `%LOCALAPPDATA%`, `PATH` separators, and lack of `fork()` all diverge. Use Node for orchestration.
6. **Assuming `SIGTERM`-based shutdown** — silently degrades to *no shutdown at all* on Windows except the ~10 s console-close grace (S50, S51). This is a correctness bug, not a portability nicety.
7. **A GUI framework with a native shell** (Electron/Tauri/WPF) — out of scope for this decision, but worth flagging: it multiplies the signing and packaging work by three and re-introduces per-OS installers. `[INFERENCE]`
8. **Shipping only one macOS architecture.** `x64`-only fails on Apple silicon from macOS 27 onward (Rosetta retired, S14/S15); `arm64`-only fails the stated macOS x64 requirement today. **Ship `arm64` and `x64` separately** (or universal), not "x64 under Rosetta".

---

## 8. Risks and mitigations

| # | Risk | Evidence | Severity | Mitigation |
|---|---|---|---|---|
| R1 | **macOS x64 is an Experimental Node tier** — upstream won't block releases on it; a Node patch can regress it without notice | S8 | **High** | Pin the macOS x64 Node patch; run `macos-15-intel` on every PR; keep a manual smoke checklist; document the tier in README |
| R2 | **macOS x64 hardware is sunsetting** — macOS 26 is the last Intel release; macOS 27 is the last with Rosetta, after which Intel-only binaries won't run on Apple silicon | S14, S15 | Medium (strategic) | Ship native `arm64`; treat macOS x64 as a compatibility tier with a published end-of-support date tied to Apple's |
| R3 | **No supported cross-OS build for native artifacts** — PyInstaller has none; `pkg` produces macOS binaries that can't be *executed* off-Mac; SEA cross-assembly forbids code cache/snapshot | S17, S11, S7 | Medium | Build **and test** per OS in the CI matrix; never ship a cross-built artifact that wasn't executed on its target |
| R4 | **Windows signal semantics** — `SIGTERM`/`SIGKILL` watched but never delivered; console close gives ~10 s | S50, S51 | **High** | Control-channel shutdown (IPC/named pipe/loopback request); bounded, idempotent cleanup; `SIGHUP`/`SIGBREAK` as best effort |
| R5 | **Code signing as a release gate** — Apple notarization required for Gatekeeper; Windows keys must be HSM-backed since 2023-06-01; SmartScreen penalises unsigned/new publishers | S13, S22, S23, S24 | **High** (schedule/budget) | Start the Apple Developer Program and a cloud-signing account early; put signing in a separate release workflow, not PR CI |
| R6 | **Windows path length and file locking** — `MAX_PATH` 260 unless long-path manifest + registry; rename/delete of open files fails | S36, S37 | Medium | Short install root; `longPathAware` manifest if shipping our own `.exe`; retry helpers around `rename`/`unlink`; no deep `node_modules` at runtime |
| R7 | **`node:sqlite` is a release candidate** — API may change across minors | S9 | Medium | Pin Node minor; isolate behind a storage interface; `better-sqlite3` as verified fallback (its prebuilds cover all four targets, S10) |
| R8 | **Linux glibc floor + `libatomic`** — official binaries need glibc ≥ 2.34 and, from Node 25, `libatomic` at runtime | S8 | Medium | Document Ubuntu 22.04+/Debian 12+/RHEL 9+; add `libatomic` to prerequisites; test on `ubuntu-22.04` nightly |
| R9 | **Firewall prompt on Windows** from wildcard binds; non-admins get a block rule even if they click Allow | S25, S56 | Medium (UX) | Bind `127.0.0.1`/`::1` only; never probe ports by listening on `0.0.0.0`; provide a documented remedy |
| R10 | **Python wheel gaps** for macOS x64 / Windows arm64 | S19 | Medium (only if sidecar grows) | Keep the sidecar optional and dependency-light; gate any new native dep on a 4-target wheel check in CI |
| R11 | **macOS build-host compatibility window** — PyInstaller apps only run on the build macOS and later | S17 | Medium (if sidecar frozen) | Build macOS artifacts on the oldest supported macOS runner; or ship `uv` + managed Python instead of freezing |
| R12 | **`fs.watch` inconsistency / inotify limits** — events dropped on overflow; Windows misses directory renames | S52, S55 | Low–Medium | chokidar + narrow scopes + full rescan on overflow/`EPERM`; never treat watcher as source of truth |
| R13 | **Windows 10 is EOL** (2025-10-14) though still nominally supported by Node (≥ Win10) and uv | S60, S8, S15 | Low | Support Win10 as best-effort; test on Win11; note that Microsoft no longer ships security fixes |
| R14 | **`node:sqlite` can be compiled out** of a custom Node build (`--without-sqlite`) | S41 | Low | Detect at startup and fail with a clear message; we control our own builds |

---

## 9. Sources

All accessed **2026-11-10**.

| ID | Source |
|---|---|
| S1 | GitHub Docs — *GitHub-hosted runners reference* — https://docs.github.com/en/actions/reference/runners/github-hosted-runners |
| S2 | `actions/runner-images` — Windows 2025 / Windows 11 Arm64 / Ubuntu 24.04 / Ubuntu 26.04 / macOS 15 arm64 / macOS 26 arm64 READMEs — https://github.com/actions/runner-images/tree/main/images |
| S3 | GitHub Docs — *Actions runner pricing* — https://docs.github.com/en/billing/reference/actions-runner-pricing |
| S4 | GitHub Docs — *Actions limits* — https://docs.github.com/en/actions/reference/limits |
| S5 | GitHub Docs — *Workflow syntax* (default shells) — https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax |
| S6 | `actions/setup-node` README + advanced usage — https://github.com/actions/setup-node |
| S7 | Node.js Docs — *Single executable applications* (v26) — https://nodejs.org/api/single-executable-applications.html |
| S8 | `nodejs/node` — `BUILDING.md` (platform tiers, official binaries) — https://github.com/nodejs/node/blob/main/BUILDING.md |
| S9 | Node.js Docs — *SQLite* (`node:sqlite`) — https://nodejs.org/api/sqlite.html |
| S10 | `better-sqlite3@13.0.3` published tarball (`package.json`, `lib/binding.js`, `prebuilds/`) — https://registry.npmjs.org/better-sqlite3/latest · https://unpkg.com/better-sqlite3@13.0.3/ |
| S11 | `@yao-pkg/pkg` — *Targets* (cross-compilation table) — https://yao-pkg.github.io/pkg/guide/targets |
| S12 | Bun — *BuildConfig.compile / CompileTarget* — https://bun.com/reference/globals/bun/BuildConfig/compile · https://bun.com/reference/globals/bun/Build/CompileTarget |
| S13 | Apple — *Notarizing macOS software before distribution* — https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution |
| S14 | Apple — *Upcoming changes to Rosetta support for Intel-based macOS apps* (2026-09-01) — https://developer.apple.com/news/?id=w5ngl9k2 |
| S15 | `uv` Docs — *Platform support* — https://docs.astral.sh/uv/reference/policies/platforms/ |
| S16 | `astral-sh/python-build-standalone` release `20261026` asset list — https://github.com/astral-sh/python-build-standalone/releases/latest |
| S17 | PyInstaller — *Requirements* / *Usage* — https://pyinstaller.org/en/stable/requirements.html · https://pyinstaller.org/en/stable/usage.html |
| S18 | Nuitka — *Use cases* (per-OS GitHub Actions matrix) — https://nuitka.net/user-documentation/use-cases.html |
| S19 | PyPI JSON API, checked live for `numpy 2.5.4`, `pandas 3.1.1`, `pillow 13.0.0`, `zstandard 0.25.0`, `onnxruntime 1.31.1`, `torch 2.15.0` — https://pypi.org/pypi/<pkg>/json |
| S20 | Node.js Docs — *Process* (signals; Windows emulation) — https://nodejs.org/api/process.html |
| S21 | libuv Docs — *`uv_signal_t`* (Windows signal emulation; SIGTERM never received) — https://docs.libuv.org/en/v1.x/signal.html |
| S22 | Apple Developer Program — membership pricing (99 USD/year) — https://developer.apple.com/programs/whats-included/ |
| S23 | CA/Browser Forum — *Code Signing Baseline Requirements* v3.11.0 (HSM requirement effective 2023-06-01) — https://cabforum.org/working-groups/code-signing/requirements/ |
| S24 | Microsoft Learn — *Microsoft Defender SmartScreen overview* — https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/ |
| S25 | Microsoft Learn — *Windows Firewall Rules* (inbound block by default; prompt behaviour; non-admin gets block rule) — https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/rules |
| S26 | `nodejs/Release` — `schedule.json` — https://github.com/nodejs/Release/blob/main/schedule.json |
| S27 | `nodejs.org/dist/index.json` (per-release platform file lists) — https://nodejs.org/dist/index.json |
| S28 | Node.js v24 Docs — *Single executable applications* (`experimental-sea-config`, `postject`) — https://nodejs.org/docs/latest-v24.x/api/single-executable-applications.html |
| S29 | `vercel/pkg` README (deprecation notice) — https://github.com/vercel/pkg |
| S30 | `@yao-pkg/pkg` README (maintained fork, cross-compile claim) — https://github.com/yao-pkg/pkg |
| S31 | npm Docs — *Config* (`allow-scripts`, `allowScripts`, `ignore-scripts`) — https://docs.npmjs.com/cli/v11/using-npm/config |
| S32 | `nodejs/node-gyp` README — Windows (VS Build Tools, Python, ARM64 components) / macOS (Xcode CLT) — https://github.com/nodejs/node-gyp |
| S33 | npm Docs — *Folders* (Windows prefix `%AppData%\npm`, cache `%LocalAppData%\npm-cache`, `.cmd` shims) — https://docs.npmjs.com/cli/v11/configuring-npm/folders |
| S34 | npm Docs — *Config* (`bin-links`: symlinks vs `.cmd` shims) — https://docs.npmjs.com/cli/v11/using-npm/config |
| S35 | npm Docs — *package.json* — https://docs.npmjs.com/cli/v11/configuring-npm/package-json |
| S36 | Microsoft Learn — *Maximum Path Length Limitation* and *Naming Files, Paths, and Namespaces* — https://learn.microsoft.com/en-us/windows/win32/fileio/maximum-file-path-limitation · https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file |
| S37 | `nodejs/node` — `doc/api/fs.md` (`fs.rm` `maxRetries` for `EBUSY`/`EPERM`/`ENOTEMPTY`; `fs.watch` caveats) — https://nodejs.org/api/fs.html |
| S38 | `uv` Docs — *Python versions* (managed installs, Windows junction, storage layout) — https://docs.astral.sh/uv/concepts/python-versions/ |
| S39 | Python Docs — *Using Python on Windows* (install manager, embeddable package, `--target`) — https://docs.python.org/3/using/windows.html |
| S40 | PyInstaller — *Feature notes: macOS multi-arch support* / `--target-arch` — https://pyinstaller.org/en/stable/feature-notes.html |
| S41 | `nodejs/node` — `configure.py` (`--without-sqlite`, `--shared-sqlite`) — https://github.com/nodejs/node/blob/main/configure.py |
| S42 | SQLite — *Write-Ahead Logging* — https://sqlite.org/wal.html |
| S43 | SQLite — *How To Corrupt An SQLite Database File* — https://sqlite.org/howtocorrupt.html |
| S44 | SQLite — *File Locking And Concurrency* — https://sqlite.org/lockingv3.html |
| S45 | Microsoft Learn — *KNOWNFOLDERID* (`FOLDERID_LocalAppData`, `FOLDERID_RoamingAppData`) — https://learn.microsoft.com/en-us/windows/win32/shell/knownfolderid |
| S46 | freedesktop.org — *XDG Base Directory Specification* v0.8 — https://specifications.freedesktop.org/basedir-spec/latest/ |
| S47 | Apple — *macOS Library Directory Details* (`Application Support`, `Caches`, `LaunchAgents`, `LaunchDaemons`) — https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/FileSystemProgrammingGuide/MacOSXDirectories/MacOSXDirectories.html |
| S48 | Git — *gitattributes* (`text`, `eol`; default `eol=crlf` on Windows when unset) / *git-config* `core.autocrlf` — https://git-scm.com/docs/gitattributes · https://git-scm.com/docs/git-config |
| S49 | Node.js Docs — *Child process* (Windows `.bat`/`.cmd`, case-insensitive `env`, `PATH` fallback) — https://nodejs.org/api/child_process.html |
| S50 | Node.js Docs — *Process* — `SIGTERM` not supported on Windows; console-close `SIGHUP` + ~10 s (same as S20) |
| S51 | libuv Docs — *`uv_signal_t`* (same as S21) |
| S52 | Node.js Docs — *`fs.watch` caveats* (Windows behaviour; inotify/kqueue/FSEvents/`ReadDirectoryChangesW`; recursive since v19.1.0) — https://nodejs.org/api/fs.html |
| S53 | chokidar v6 README (normalised events, recursive everywhere, polling fallback) — https://github.com/paulmillr/chokidar |
| S54 | libuv Docs — *`uv_fs_event_t`* (`UV_FS_EVENT_RECURSIVE` only on macOS/Windows) — https://docs.libuv.org/en/v1.x/fs_event.html |
| S55 | Linux man-pages — *inotify(7)* (`max_user_watches`, `max_user_instances`, `IN_Q_OVERFLOW`) — https://man7.org/linux/man-pages/man7/inotify.7.html |
| S56 | vitejs/vite issue #23766 — Windows firewall prompt caused by wildcard-address port probe even for loopback servers (2026-10-14) — https://github.com/vitejs/vite/issues/23766 |
| S57 | Node.js Docs — *CLI: `--use-env-proxy`* (added v24.5.0 / v22.21.0; Stability 1.1) — https://nodejs.org/api/cli.html |
| S58 | undici Docs — `EnvHttpProxyAgent` / `ProxyAgent` — https://undici.nodejs.org/ |
| S59 | Microsoft Learn — *Service control manager* — https://learn.microsoft.com/en-us/windows/win32/services/service-control-manager |
| S60 | Microsoft Learn — *Windows 10 Home and Pro lifecycle* (end of support 2025-10-14) — https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro |
| S61 | Apple — *Hardened Runtime* — https://developer.apple.com/documentation/security/hardened-runtime |

---

## 10. Recommended decisions (derived)

1. **Runtime:** Node **24 LTS** (ship today) with a tested path to **26 LTS**; `engines.node >= 24`. Pin exact patch versions for release artifacts.
2. **Distribution:** publish to npm **and** ship per-OS SEA binaries built on their own runners. Do not use `vercel/pkg`.
3. **Storage:** `node:sqlite` behind an interface; `better-sqlite3` as the fallback (prebuilds verified for all four targets).
4. **Shutdown:** control-channel first; `SIGINT`/`SIGTERM`/`SIGHUP`/`SIGBREAK` handlers as platform-appropriate extras; bounded cleanup.
5. **Networking:** bind `127.0.0.1` (and `::1`) only; explicit proxy configuration; no wildcard binds, ever.
6. **Watching:** chokidar, narrow scopes, rescan on overflow/`EPERM`.
7. **Python:** optional, `uv`-managed CPython, dependency set restricted to packages with wheels on all four targets; never on the critical path.
8. **CI:** the matrix in §1.4; macOS x64 on every PR (it is the fragile one); ARM64 rows `continue-on-error` until promoted.
9. **Release:** Apple Developer ID + notarization and a Windows cloud-signing service are **prerequisites**, budgeted and scheduled before the first public release.
