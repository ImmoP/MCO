# TK-14 / R23 — Native Platform Qualification Runbook

**Basis:** `08bded63e990d0b39dd78a06c97b9513fc126670` · **Schema:** `mco-native-qualification/r23-v1`

## Rules

- Native host only. WSL, containers and virtual machines are not evidence.
- Do not install or update Node, npm, OMP or dependencies during qualification.
- Retain the JSON output. A static test or a run on another OS is not `PASS_NATIVE`.
- `RELEASE_TRUST_BASIS = null` remains unchanged. Qualification grants no release authority.
- Every child receives an explicit temporary home. Home, config, store, ledger and project paths are canonicalized immediately before writes; symlink/junction escapes abort with `MCO_R23_SANDBOX_ESCAPE`.
- Provider transport is loopback-only. No credentials are inherited by OMP/Pi child processes.

## Reproducible source package

Run before transferring the source:

```bash
npm run native:r23:manifest -- --bundle ../mco-r23.bundle > ../mco-r23-manifest.json
```

The manifest records the 40-character commit, the SHA-256 of every changed and
untracked worktree file, the base-commit match and every package-manager
lockfile SHA-256. A bundle transports **committed** Git objects only: create it
after the local R23 commit, verify it with `git bundle verify`, and transfer
the R23 commit. On the destination:

```bash
git clone ../mco-r23.bundle mco-r23
git -C mco-r23 rev-parse HEAD
```

Do not run `npm ci` unless dependencies are absent and the operator separately authorizes installation. This runbook never installs dependencies itself.

## Native commands

### Windows PowerShell

```powershell
node --version
npm --version
(Get-CimInstance Win32_OperatingSystem) | Select Caption,Version,OSArchitecture
(Get-FileHash -Algorithm SHA256 $env:LOCALAPPDATA\omp\omp.exe).Hash
& $env:LOCALAPPDATA\omp\omp.exe --version

npm run native:r23 -- --json --omp "$env:LOCALAPPDATA\omp\omp.exe" --output artifacts/tk14-r23-windows-native.json
npm run guard
npm run verify
```

### Linux

```bash
uname -a
node --version
npm --version
command -v omp
sha256sum "$(command -v omp)"
omp --version

npm run native:r23 -- --json --omp "$(command -v omp)" --output artifacts/tk14-r23-linux-native.json
npm run guard
npm run verify
```

### macOS

```bash
sw_vers
uname -m
node --version
npm --version
command -v omp
shasum -a 256 "$(command -v omp)"
omp --version

npm run native:r23 -- --json --omp "$(command -v omp)" --output artifacts/tk14-r23-macos-native.json
npm run guard
npm run verify
```

If OMP is absent, omit `--omp`; the OMP check remains `BLOCKED`/`NOT_EXECUTED`, never PASS. If the binary version or digest is not qualified, preserve the refusal and report `BLOCKED`.

## Required result fields

Each retained result must contain:

- `source.commit`, `source.worktreeSha256`, lockfile digests;
- `host.platform`, `host.arch`, OS type/release;
- Node executable version and SHA-256, npm version;
- OMP absolute canonical path, version and SHA-256 when supplied;
- canonical sandbox root, home, config, store, ledger and project paths;
- all ten R23 checks with `PASS_NATIVE`, `FAIL_NATIVE`, `BLOCKED` or `NOT_EXECUTED`;
- `releaseTrustBasis: null`.

A result is complete only when all ten checks are `PASS_NATIVE`. Linux and macOS remain `NOT_EXECUTED` until their JSON artifacts are produced on those native hosts.
