#!/usr/bin/env node
/**
 * TK-14 / R17 — the **runtime guard** of the benchmark.
 *
 * ## What this script does
 *
 * It answers one question before a measurement starts: **is the binary
 * which is about to run the qualified runtime?**
 *
 * A qualified runtime is identified by three facts, not by one:
 *
 * 1. the **path** of the binary,
 * 2. the **version** it reports (`omp --version`),
 * 3. the **SHA-256 digest** of its bytes.
 *
 * The digest is what makes the check meaningful. OMP replaces its own
 * executable in the background when a newer version is published, so the
 * installed version alone cannot tell a measurement whether the host it
 * runs against is the host the release was qualified against. The
 * version *and* the digest have to match the same entry of the registry
 * (`@mco/adapter-omp/tk14-runtime-pin`).
 *
 * The script also **proves** that the runtime will not replace itself
 * during the measurement: it runs the binary against an isolated agent
 * home and reads back the two documented settings which control OMP's
 * own update — `update.auto` and `startup.checkUpdate`.
 *
 * ## What this script never does
 *
 * - It never writes to the installed binary and never installs anything.
 * - It never changes the global configuration of the machine. The
 *   isolated agent home of the check is thrown away afterwards.
 * - It never reaches a provider: the check only calls the binary's own
 *   `--version` and `config get`.
 *
 * ## Usage
 *
 * ```
 * node scripts/tk14-r17-runtime-guard.mjs                       # check the benchmark runtime
 * node scripts/tk14-r17-runtime-guard.mjs --omp <path>         # check an explicit binary
 * node scripts/tk14-r17-runtime-guard.mjs --prepare --omp <src> # write the versioned local copy
 * node scripts/tk14-r17-runtime-guard.mjs --json                # machine readable report
 * ```
 *
 * The **versioned local copy** is the preferred benchmark runtime: it is
 * an unmodified copy of the qualified binary under
 * `<repository>/.runtime/omp/<version>/omp.exe`. It is never touched by
 * OMP's updater, which patches the executable in its own installation
 * directory, and the global installation stays exactly as it is.
 *
 * @module scripts/tk14-r17-runtime-guard
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BENCHMARK_OMP_VERSION,
  OMP_UPDATE_SUPPRESSION_YAML,
  QUALIFIED_OMP_RUNTIMES,
  RUNTIME_PIN_CODES,
  qualifiedRuntimeFor,
  qualifiedRuntimeForVersion,
} from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = path.resolve(SRC_DIR, '..');

/**
 * The **codes** of the guard.
 */
export const RUNTIME_GUARD_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_RUNTIME_GUARD_OMP_EXE_REQUIRED',
  OMP_UNREADABLE: 'MCO_RUNTIME_GUARD_OMP_UNREADABLE',
  RUNTIME_NOT_FOUND: 'MCO_RUNTIME_GUARD_RUNTIME_NOT_FOUND',
  VERSION_UNKNOWN: 'MCO_RUNTIME_GUARD_VERSION_UNKNOWN',
  NOT_QUALIFIED: 'MCO_RUNTIME_GUARD_NOT_QUALIFIED',
  SUPPRESSION_FAILED: 'MCO_RUNTIME_GUARD_SUPPRESSION_FAILED',
  COPY_FAILED: 'MCO_RUNTIME_GUARD_COPY_FAILED',
});

/**
 * The **update suppression** of a measurement: OMP's own documented
 * configuration keys, loaded into the isolated agent home of a run
 * through `PI_CONFIG_FILES`.
 *
 * The file is an **additional** layer next to the default of the
 * isolated agent home, which already refuses an automatic install. It
 * changes neither the global configuration of the machine nor the
 * installed binary.
 */
export const UPDATE_SUPPRESSION_CONFIG_FILE = path.resolve(
  REPOSITORY_ROOT, 'fixtures/tk14-r17-update-suppression.yml',
);

/**
 * The **binary name** of the OMP executable on this platform.
 *
 * @returns {string} the file name
 */
export function ompBinaryName() {
  return process.platform === 'win32' ? 'omp.exe' : 'omp';
}

/**
 * The **path** of the versioned local copy of a qualified runtime.
 *
 * @param {string} root the repository root
 * @param {string} version the version of the runtime
 * @returns {string} the absolute path of the copy
 */
export function versionedRuntimePath(root, version) {
  return path.join(root, '.runtime', 'omp', version, ompBinaryName());
}

/**
 * The **SHA-256 digest** of a file.
 *
 * @param {string} file the file
 * @returns {Promise<string>} the digest
 */
export async function sha256OfFile(file) {
  const hash = createHash('sha256');
  hash.update(await readFile(file));
  return hash.digest('hex');
}

/**
 * Runs the binary and collects its output.
 *
 * @param {string} ompExe the binary
 * @param {string[]} args the arguments
 * @param {object} [options]
 * @param {Record<string, string>} [options.env] the environment
 * @param {number} [options.timeoutMs] the deadline
 * @returns {Promise<{ code: number|null, stdout: string, stderr: string }>}
 */
export function runOmp(ompExe, args, { env = process.env, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(ompExe, args, {
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8').slice(0, 512); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 512); });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/**
 * The **version** a host binary reports.
 *
 * @param {string} ompExe the binary
 * @returns {Promise<string|null>} the version, or `null` when the binary
 *   does not report one
 */
export async function ompRuntimeVersion(ompExe) {
  const result = await runOmp(ompExe, ['--version']);
  const output = `${result.stdout}${result.stderr}`.trim();
  const match = output.match(/omp\/([0-9]+\.[0-9]+\.[0-9]+)/);
  return match === null ? null : match[1];
}

/**
 * Verifies a binary against the **registry**.
 *
 * @param {string} ompExe the binary
 * @returns {Promise<object>} the report
 */
export async function verifyOmpRuntime(ompExe) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: RUNTIME_GUARD_CODES.OMP_EXE_REQUIRED,
      path: null,
      version: null,
      sha256: null,
      runtime: null,
    };
  }
  const exists = await stat(ompExe).then(() => true).catch(() => false);
  if (!exists) {
    return {
      ok: false,
      code: RUNTIME_GUARD_CODES.OMP_UNREADABLE,
      path: ompExe,
      version: null,
      sha256: null,
      runtime: null,
    };
  }
  const sha256 = await sha256OfFile(ompExe);
  const version = await ompRuntimeVersion(ompExe);
  const verdict = qualifiedRuntimeFor({ version, sha256 });
  return {
    ok: verdict.runtime !== null,
    code: verdict.runtime === null ? verdict.code : null,
    path: ompExe,
    version,
    sha256,
    runtime: verdict.runtime,
  };
}

/**
 * Proves that the binary **does not update itself**.
 *
 * The check runs the binary against a fresh, isolated agent home which
 * carries the documented suppression settings, and reads the effective
 * value of both keys back. A binary which ignores them would answer
 * `true` and the guard would refuse the runtime.
 *
 * @param {string} ompExe the binary
 * @returns {Promise<{ ok: boolean, updateAuto: string|null, checkUpdate: string|null }>}
 */
export async function verifyUpdateSuppression(ompExe) {
  const agentDir = await mkdtemp(path.join(tmpdir(), 'mco-runtime-guard-'));
  try {
    await writeFile(path.join(agentDir, 'config.yml'), OMP_UPDATE_SUPPRESSION_YAML, 'utf8');
    const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, NO_COLOR: '1' };
    const auto = await runOmp(ompExe, ['config', 'get', 'update.auto'], { env });
    const check = await runOmp(ompExe, ['config', 'get', 'startup.checkUpdate'], { env });
    const updateAuto = `${auto.stdout}${auto.stderr}`.trim();
    const checkUpdate = `${check.stdout}${check.stderr}`.trim();
    return {
      ok: updateAuto === 'false' && checkUpdate === 'false',
      updateAuto,
      checkUpdate,
    };
  } finally {
    await rm(agentDir, { recursive: true, force: true });
  }
}

/**
 * Writes the **versioned local copy** of a qualified runtime.
 *
 * The copy is byte-identical to the source — it is a file copy, not an
 * installation — and it is refused unless the source is a qualified
 * runtime. The global installation is never modified.
 *
 * @param {object} options
 * @param {string} options.source the qualified binary
 * @param {string} options.root the repository root
 * @param {string} options.version the version of the runtime
 * @returns {Promise<object>} the report
 */
export async function prepareVersionedRuntime({ source, root, version }) {
  const expected = qualifiedRuntimeForVersion(version);
  if (expected === null) {
    return { ok: false, code: RUNTIME_GUARD_CODES.NOT_QUALIFIED, path: null };
  }
  const verified = await verifyOmpRuntime(source);
  if (verified.ok !== true) {
    return { ok: false, code: verified.code, path: verified.path };
  }
  if (verified.runtime.version !== version) {
    return { ok: false, code: RUNTIME_GUARD_CODES.NOT_QUALIFIED, path: verified.path };
  }
  const target = versionedRuntimePath(root, version);
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(source, target);
  } catch {
    return { ok: false, code: RUNTIME_GUARD_CODES.COPY_FAILED, path: target };
  }
  const copied = await verifyOmpRuntime(target);
  return {
    ok: copied.ok === true && copied.sha256 === expected.sha256,
    code: copied.ok === true ? null : copied.code,
    path: target,
    version: copied.version,
    sha256: copied.sha256,
    runtime: copied.runtime,
  };
}

/**
 * The **runtime of the benchmark**: the versioned local copy, if it
 * exists. The installed binary is never used implicitly — the copy is
 * the runtime, and it is checked like every other runtime.
 *
 * @param {object} options
 * @param {string} options.root the repository root
 * @param {string} [options.version] the version of the runtime
 * @returns {Promise<object>} the report
 */
export async function resolveBenchmarkRuntime({ root, version = BENCHMARK_OMP_VERSION }) {
  const target = versionedRuntimePath(root, version);
  const exists = await stat(target).then(() => true).catch(() => false);
  if (!exists) {
    return {
      ok: false,
      code: RUNTIME_GUARD_CODES.RUNTIME_NOT_FOUND,
      path: target,
      version: null,
      sha256: null,
      runtime: null,
    };
  }
  return verifyOmpRuntime(target);
}

/**
 * Runs the **guard**.
 *
 * @param {object} options
 * @param {string|null} [options.ompExe] an explicit binary
 * @param {string} [options.root] the repository root
 * @param {boolean} [options.prepare] write the versioned local copy
 * @returns {Promise<object>} the report
 */
export async function runGuard({ ompExe = null, root = REPOSITORY_ROOT, prepare = false } = {}) {
  const version = BENCHMARK_OMP_VERSION;
  if (prepare === true) {
    if (ompExe === null || ompExe.length === 0) {
      return { ok: false, code: RUNTIME_GUARD_CODES.OMP_EXE_REQUIRED, gates: [] };
    }
    const prepared = await prepareVersionedRuntime({ source: ompExe, root, version });
    return { ok: prepared.ok === true, code: prepared.code, gates: [], prepared };
  }
  const report = ompExe === null || ompExe.length === 0
    ? await resolveBenchmarkRuntime({ root, version })
    : await verifyOmpRuntime(ompExe);
  const gates = [];
  gates.push({
    id: 'the-runtime-is-qualified',
    pass: report.ok === true,
    code: report.code,
    detail: {
      path: report.path,
      version: report.version,
      sha256: report.sha256,
      expected: report.runtime?.label ?? null,
    },
  });
  if (report.ok !== true) {
    return { ok: false, code: report.code, gates, runtime: report };
  }
  const suppression = await verifyUpdateSuppression(report.path);
  gates.push({
    id: 'the-runtime-does-not-update-itself',
    pass: suppression.ok === true,
    code: suppression.ok === true ? null : RUNTIME_GUARD_CODES.SUPPRESSION_FAILED,
    detail: { updateAuto: suppression.updateAuto, checkUpdate: suppression.checkUpdate },
  });
  return {
    ok: gates.every((gate) => gate.pass === true),
    code: gates.find((gate) => gate.pass !== true)?.code ?? null,
    gates,
    runtime: report,
    suppression,
  };
}

/**
 * The **command line**.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  const args = [...argv];
  let ompExe = null;
  let root = REPOSITORY_ROOT;
  let prepare = false;
  let asJson = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--omp') { ompExe = args[index + 1] ?? null; index += 1; continue; }
    if (argument === '--root') { root = args[index + 1] ?? root; index += 1; continue; }
    if (argument === '--prepare') { prepare = true; continue; }
    if (argument === '--json') { asJson = true; continue; }
  }
  const report = await runGuard({ ompExe, root, prepare });
  if (asJson === true) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report;
  }
  const lines = [];
  lines.push(`runtime guard — ${report.ok === true ? 'PASS' : 'BLOCKED'}`);
  for (const gate of report.gates) {
    lines.push(`  ${gate.pass === true ? 'PASS' : 'FAIL'}  ${gate.id}`
      + (gate.code === null ? '' : `  [${gate.code}]`));
  }
  if (report.runtime) {
    lines.push(`  path      ${report.runtime.path}`);
    lines.push(`  version   ${report.runtime.version ?? 'unknown'}`);
    lines.push(`  sha256    ${report.runtime.sha256 ?? 'unknown'}`);
  }
  if (report.prepared) {
    lines.push(`  copy      ${report.prepared.path ?? 'none'}`);
  }
  lines.push(`  qualified ${QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.label).join(', ')}`);
  lines.push(`  codes     ${Object.values(RUNTIME_PIN_CODES).join(', ')}`);
  process.stdout.write(`${lines.join('\n')}\n`);
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const report = await runCli(process.argv.slice(2));
  process.exitCode = report.ok === true ? 0 : 1;
}
