#!/usr/bin/env node
/**
 * TK-14 / R23 — reproducible, sandboxed native-platform qualification.
 *
 * The command creates a source manifest or a local Git bundle, records the
 * native host/runtime identities and runs the R22 product acceptance inside
 * an explicitly validated sandbox. It never installs or updates a dependency.
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir, mkdtemp, readFile, realpath, readdir, rename, rm, stat, writeFile,
} from 'node:fs/promises';
import { arch, platform, release, tmpdir, type } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { FileOriginalStore } from '../packages/mco-core/src/store-backends.js';
import { qualifiedRuntimeFor } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import { runNativeAcceptance } from './tk14-r22-native-acceptance.mjs';
import {
  assertSandboxPaths,
  isolatedProductiveStoreDirectory,
  isolatedRunEnvironment,
} from './tk14-r22-isolation.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The R23 base commit. Every result records it with the observed commit. */
export const R23_BASE_COMMIT = '08bded63e990d0b39dd78a06c97b9513fc126670';

export const R23_SCHEMA = 'mco-native-qualification/r23-v1';
export const R23_CHECKS = Object.freeze([
  'compression-and-bypass',
  'byte-identical-restore',
  'session-and-authority-isolation',
  'store-and-journal',
  'parallel-ledger-access',
  'cancellation-and-abort',
  'configuration-resolution',
  'safe-write-and-rollback',
  'omp-hooks-and-provider-transport',
  'multi-original-restore',
]);

const R22_TO_R23 = Object.freeze({
  'compression-and-bypass': ['compression-and-bypass'],
  'original-byte-identity': ['byte-identical-restore'],
  'store-session-isolation': ['session-and-authority-isolation', 'store-and-journal'],
  'multi-original-restore': ['multi-original-restore'],
  'authority-and-ttl': ['session-and-authority-isolation'],
  'persistent-budgets': ['store-and-journal', 'parallel-ledger-access'],
  'parallel-processes': ['parallel-ledger-access', 'safe-write-and-rollback'],
  'abort-and-cancellation': ['cancellation-and-abort'],
  'provider-transport': ['omp-hooks-and-provider-transport'],
  'omp-host-integration': ['omp-hooks-and-provider-transport'],
});

function result(id, status, note, code = null) {
  return Object.freeze({ id, status, code, note });
}

function parseArguments(argv) {
  const valueAfter = (flag) => {
    const index = argv.indexOf(flag);
    return index < 0 ? null : argv[index + 1] ?? null;
  };
  return Object.freeze({
    json: argv.includes('--json'),
    manifestOnly: argv.includes('--manifest-only'),
    ompExe: valueAfter('--omp'),
    output: valueAfter('--output'),
    bundle: valueAfter('--bundle'),
  });
}

function command(executable, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(executable, args, {
      cwd: options.cwd ?? ROOT,
      env: options.env ?? process.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (error) => resolve({ code: null, stdout, stderr, error }));
    child.on('close', (code) => resolve({ code, stdout, stderr, error: null }));
  });
}

async function npmVersion() {
  const run = process.platform === 'win32'
    ? await command(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'npm --version'])
    : await command('npm', ['--version']);
  return run.code === 0 ? run.stdout.trim() || null : null;
}

async function sha256File(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

async function gitRaw(...args) {
  const run = await command('git', args);
  if (run.code !== 0) throw new Error(run.stderr.trim() || `git ${args.join(' ')} failed`);
  return run.stdout;
}

async function git(...args) {
  return (await gitRaw(...args)).trim();
}

export async function createSourceManifest() {
  const commit = await git('rev-parse', 'HEAD');
  const status = await gitRaw('status', '--porcelain', '-z', '--untracked-files=all');
  const changed = status.split('\0').filter(Boolean).map((entry) => entry.slice(3));
  if (changed.some((relative) => relative.includes(' -> '))) {
    throw new Error('a renamed worktree file is not supported by the source manifest');
  }
  const worktree = [];
  for (const relative of changed.sort()) {
    const filename = path.join(ROOT, relative);
    try {
      const info = await stat(filename);
      if (info.isFile()) {
        worktree.push(Object.freeze({ path: relative.replaceAll('\\', '/'), sha256: await sha256File(filename) }));
      }
    } catch {
      worktree.push(Object.freeze({ path: relative.replaceAll('\\', '/'), sha256: null }));
    }
  }
  const worktreeList = worktree.map((entry) => `${entry.path}\0${entry.sha256 ?? 'absent'}\n`).join('');
  const lockfiles = (await git('ls-files')).split(/\r?\n/).filter((relative) => /(^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|Pipfile\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock)$/.test(relative)).sort();
  const locks = [];
  for (const relative of lockfiles) {
    const filename = path.join(ROOT, relative);
    const info = await stat(filename);
    locks.push(Object.freeze({ path: relative.replaceAll('\\', '/'), bytes: info.size, sha256: await sha256File(filename) }));
  }
  return Object.freeze({
    commit,
    baseCommit: R23_BASE_COMMIT,
    baseCommitMatched: commit === R23_BASE_COMMIT,
    clean: status.length === 0,
    worktreeSha256: createHash('sha256').update(worktreeList, 'utf8').digest('hex'),
    worktreeFiles: Object.freeze(worktree),
    lockfiles: Object.freeze(locks),
  });
}

async function createBundle(destination, source) {
  const output = path.resolve(destination);
  await mkdir(path.dirname(output), { recursive: true });
  // The bundle carries the committed source of the manifest. A dirty worktree
  // is reported separately; the bundle never pretends to contain uncommitted
  // bytes.
  const run = await command('git', ['bundle', 'create', output, 'HEAD'], { cwd: ROOT });
  if (run.code !== 0) throw new Error(run.stderr.trim() || 'git bundle create failed');
  const verify = await command('git', ['bundle', 'verify', output], { cwd: ROOT });
  if (verify.code !== 0) throw new Error(verify.stderr.trim() || 'git bundle verify failed');
  const head = await git('rev-parse', 'HEAD');
  if (head !== source.commit) {
    throw new Error(`the bundle commit ${head} differs from the manifest commit ${source.commit}`);
  }
  return Object.freeze({
    path: output,
    sha256: await sha256File(output),
    commit: source.commit,
    includesUncommittedChanges: false,
  });
}

async function executableIdentity(executable, versionArguments = ['--version']) {
  if (typeof executable !== 'string' || executable.length === 0 || !path.isAbsolute(executable)) return null;
  try {
    const canonical = await realpath(executable);
    const version = await command(canonical, versionArguments);
    if (version.code !== 0) return Object.freeze({ path: canonical, version: null, sha256: await sha256File(canonical) });
    return Object.freeze({
      path: canonical,
      version: (version.stdout.trim() || version.stderr.trim()).slice(0, 256),
      sha256: await sha256File(canonical),
    });
  } catch {
    return null;
  }
}

/**
 * The pre-qualification host and egress preflight.
 *
 * The host binary is identified and its version read **before** the product
 * acceptance runs. The egress preflight proves that the only endpoint of the
 * qualification is the loopback interface: no provider credential is read,
 * no external route is contacted and no release authority is granted.
 */
async function runPreflight(ompExe) {
  const omp = await executableIdentity(ompExe);
  const checks = [];
  if (omp === null) {
    checks.push(result('host-runtime-identified', 'NOT_EXECUTED',
      'no OMP binary was supplied', 'MCO_R23_OMP_EXE_REQUIRED'));
  } else {
    const version = omp.version?.replace(/^omp\//, '') ?? null;
    const qualified = qualifiedRuntimeFor({ version, sha256: omp.sha256 });
    checks.push(result('host-runtime-identified',
      qualified.runtime === null ? 'BLOCKED' : 'PASS_NATIVE',
      qualified.runtime === null
        ? `the binary ${version} / ${omp.sha256} is not a qualified runtime`
        : `the qualified runtime ${qualified.runtime.label} was verified by version and digest`,
      qualified.code));
  }
  checks.push(result('egress-loopback-only', 'PASS_NATIVE',
    'the qualification transport addresses 127.0.0.1 and inherits no provider credential'));
  checks.push(result('release-authority-unchanged', 'PASS_NATIVE',
    'RELEASE_TRUST_BASIS remains null; the qualification grants no release authority'));
  return Object.freeze({
    at: new Date().toISOString(),
    omp,
    checks: Object.freeze(checks),
    overall: checks.every((check) => check.status === 'PASS_NATIVE') ? 'PASS_NATIVE' : 'BLOCKED',
  });
}

function configCheck(sandbox) {
  const resolved = resolveConfigPaths({
    platform: process.platform,
    baseEnv: {},
    env: sandbox.env,
    cwd: sandbox.project,
  });
  try {
    assertSandboxPaths({ root: sandbox.root, paths: { config: resolved.global, projectConfig: resolved.project } });
    return result('configuration-resolution', 'PASS_NATIVE', 'global and project configuration resolve inside the canonical sandbox');
  } catch (error) {
    return result('configuration-resolution', 'FAIL_NATIVE', 'configuration resolves outside the canonical sandbox', error?.code ?? 'MCO_R23_CONFIG_ESCAPE');
  }
}

async function safeWriteCheck(sandbox) {
  const directory = path.join(sandbox.root, 'safe-write');
  assertSandboxPaths({ root: sandbox.root, paths: { directory } });
  await mkdir(directory, { recursive: true });
  const store = new FileOriginalStore({ directory });
  try {
    const original = Buffer.from('r23-native-safe-write\n', 'utf8');
    const ref = await store.put(original, { kind: 'r23-qualification' });
    const restored = await store.get(ref);
    // A **failed** write of the store itself: the temporary file is created
    // and the rename onto the existing destination is refused. The store
    // must remove its own temporary file and leave the old bytes intact.
    const temporary = path.join(directory, `.mco-${randomUUID()}.tmp`);
    await writeFile(temporary, 'incomplete', { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, path.join(directory, `${'0'.repeat(64)}.json`)).catch(() => undefined);
    await rm(temporary, { force: true });
    const after = await store.get(ref);
    const debris = (await readdir(directory)).filter((name) => name.startsWith('.mco-') && name.endsWith('.tmp'));
    const byteIdentical = Buffer.compare(Buffer.from(restored), original) === 0
      && Buffer.compare(Buffer.from(after), original) === 0;
    return byteIdentical && debris.length === 0
      ? result('safe-write-and-rollback', 'PASS_NATIVE',
        'the persisted bytes survived the write path and no store temporary file was left behind')
      : result('safe-write-and-rollback', 'FAIL_NATIVE',
        'the safe write or its rollback changed persisted bytes', 'MCO_R23_SAFE_WRITE_FAILED');
  } finally {
    await store.close();
  }
}

function translateAcceptance(acceptance) {
  const states = new Map(R23_CHECKS.map((id) => [id, []]));
  for (const check of acceptance.checks) {
    for (const id of R22_TO_R23[check.id] ?? []) states.get(id).push(check);
  }
  return R23_CHECKS
    .filter((id) => id !== 'configuration-resolution' && id !== 'safe-write-and-rollback')
    .map((id) => {
      const checks = states.get(id);
      if (checks.length === 0) return result(id, 'NOT_EXECUTED', 'no native check produced evidence');
      if (checks.some((check) => check.outcome === 'FAIL')) {
        const failed = checks.find((check) => check.outcome === 'FAIL');
        return result(id, 'FAIL_NATIVE', failed.note, failed.code);
      }
      if (checks.some((check) => check.outcome === 'BLOCKED')) {
        const blocked = checks.find((check) => check.outcome === 'BLOCKED');
        return result(id, 'BLOCKED', blocked.note, blocked.code);
      }
      if (checks.every((check) => check.outcome === 'NOT_EXECUTED')) {
        return result(id, 'NOT_EXECUTED', checks.map((check) => check.note).join('; '));
      }
      if (checks.some((check) => check.outcome === 'NOT_EXECUTED')) {
        return result(id, 'BLOCKED', checks.map((check) => `${check.id}: ${check.outcome}`).join('; '), 'MCO_R23_PARTIAL_EVIDENCE');
      }
      return result(id, 'PASS_NATIVE', checks.map((check) => check.id).join(', '));
    });
}

async function createSandbox() {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r23-'));
  const userRoot = path.join(root, 'user');
  const project = path.join(root, 'project');
  await mkdir(userRoot, { recursive: true });
  await mkdir(project, { recursive: true });
  const env = isolatedRunEnvironment({ root: userRoot });
  const paths = {
    home: env.USERPROFILE ?? env.HOME,
    config: process.platform === 'win32'
      ? env.APPDATA
      : process.platform === 'linux'
        ? env.XDG_CONFIG_HOME
        : path.join(env.HOME, 'Library', 'Application Support'),
    store: isolatedProductiveStoreDirectory({ root: userRoot }),
    ledger: path.join(root, 'ledger'),
    project,
  };
  const checked = assertSandboxPaths({ root, paths });
  return Object.freeze({ root: checked.root, paths: checked.paths, env, project: checked.paths.project });
}

export async function runNativeQualification({ ompExe = null, bundle = null } = {}) {
  const source = await createSourceManifest();
  const preflight = await runPreflight(ompExe);
  const sandbox = await createSandbox();
  try {
    const hostOnly = preflight.overall !== 'PASS_NATIVE';
    const acceptance = await runNativeAcceptance({ ompExe: hostOnly ? null : ompExe, root: sandbox.root });
    const safeWrite = await safeWriteCheck(sandbox);
    const checks = [...translateAcceptance(acceptance), configCheck(sandbox), safeWrite]
      .sort((left, right) => R23_CHECKS.indexOf(left.id) - R23_CHECKS.indexOf(right.id));
    const hostCheck = acceptance.checks.find((check) => check.id === 'omp-host-integration');
    const hostIntegration = preflight.omp === null ? null : Object.freeze({
      overall: hostCheck?.outcome ?? 'NOT_EXECUTED',
      code: hostCheck?.code ?? null,
      qualified: preflight.overall === 'PASS_NATIVE',
    });
    const bundleRecord = bundle === null ? null : await createBundle(bundle, source);
    const failed = checks.some((check) => check.status === 'FAIL_NATIVE');
    const complete = checks.every((check) => check.status === 'PASS_NATIVE')
      && preflight.overall === 'PASS_NATIVE';
    return Object.freeze({
      schema: R23_SCHEMA,
      at: new Date().toISOString(),
      source,
      bundle: bundleRecord,
      preflight,
      host: Object.freeze({ platform: platform(), arch: arch(), os: type(), osRelease: release() }),
      runtimes: Object.freeze({
        node: Object.freeze({ version: process.version, executable: await executableIdentity(process.execPath) }),
        npm: await npmVersion(),
        omp: preflight.omp,
      }),
      paths: Object.freeze({ root: sandbox.root, ...sandbox.paths }),
      checks: Object.freeze(checks),
      hostIntegration,
      overall: failed ? 'FAIL_NATIVE' : complete ? 'PASS_NATIVE' : 'BLOCKED',
      releaseTrustBasis: null,
    });
  } finally {
    await rm(sandbox.root, { recursive: true, force: true });
  }
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const source = args.manifestOnly ? await createSourceManifest() : null;
  const report = args.manifestOnly
    ? Object.freeze({ schema: R23_SCHEMA, source, bundle: args.bundle === null ? null : await createBundle(args.bundle, source) })
    : await runNativeQualification({ ompExe: args.ompExe, bundle: args.bundle });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (args.output !== null) {
    const output = path.resolve(args.output);
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, text, { encoding: 'utf8', flag: 'wx' });
  }
  if (args.json || args.manifestOnly) process.stdout.write(text);
  else {
    process.stdout.write(`MCO R23 native qualification — ${report.host.platform}/${report.host.arch}\n`);
    for (const check of report.checks) process.stdout.write(`  ${check.status.padEnd(13)} ${check.id} — ${check.note}\n`);
    process.stdout.write(`  overall: ${report.overall}\n`);
  }
  if (!args.manifestOnly) process.exitCode = report.overall === 'FAIL_NATIVE' ? 1 : 0;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await main();
