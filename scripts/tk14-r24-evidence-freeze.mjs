#!/usr/bin/env node
/**
 * TK-14 / R24 — freezes the R23/R24 evidence of one source state.
 *
 * The command records the exact HEAD, the raw `git status`, the manifest of
 * every changed and untracked file, the lockfiles and the digests of the files
 * the qualification actually exercised. It then proves that a local Git
 * bundle reproduces the committed state by cloning the bundle into a
 * temporary directory and comparing the tracked tree byte for byte.
 *
 * The command writes only into the directory it is given. It never installs
 * anything, never pushes and never touches a productive user directory.
 *
 * @module scripts/tk14-r24-evidence-freeze
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const R24_SCHEMA = 'mco-native-evidence-freeze/r24-v1';

/** The files the native qualification actually exercises. */
export const R24_TESTED_FILES = Object.freeze([
  'docs/development/tk14-r23-native-qualification-report.md',
  'docs/development/tk14-r23-native-runbook.md',
  'docs/development/tk14-r24-native-qualification-report.md',
  'docs/development/tk14-r24-native-runbook.md',
  'package-lock.json',
  'package.json',
  'packages/mco-adapter-omp/src/tk14-runtime-pin.js',
  'packages/mco-adapter-omp/src/tk12-release-gate.js',
  'packages/mco-adapter-omp/src/tk12-omp-extension.js',
  'packages/mco-adapter-omp/src/tk12-omp-native-contracts.js',
  'packages/mco-adapter-pi/src/index.js',
  'packages/mco-config/src/index.js',
  'packages/mco-core/src/index.js',
  'packages/mco-core/src/platform-home.js',
  'packages/mco-core/src/store-backends.js',
  'packages/mco-core/src/store-paths.js',
  'packages/mco-core/src/store/seam.js',
  'packages/mco-core/src/store/journal.js',
  'scripts/tk12-omp-host-integration.mjs',
  'scripts/tk13-pi-native-contracts.mjs',
  'scripts/tk14-egress-budget.mjs',
  'scripts/tk14-r19-abort-scenarios.mjs',
  'scripts/tk14-r22-isolation.mjs',
  'scripts/tk14-r22-native-acceptance.mjs',
  'scripts/tk14-r23-native-qualification.mjs',
  'scripts/tk14-r24-evidence-freeze.mjs',
]);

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

async function gitRaw(...args) {
  const run = await command('git', args);
  if (run.code !== 0) throw new Error(run.stderr.trim() || `git ${args.join(' ')} failed`);
  return run.stdout;
}

async function git(...args) {
  return (await gitRaw(...args)).trim();
}

async function sha256File(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

async function sha256Text(text) {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

async function fileEntry(relative) {
  const filename = path.join(ROOT, relative);
  try {
    const info = await stat(filename);
    if (!info.isFile()) return Object.freeze({ path: relative, bytes: info.size, sha256: null, present: false });
    return Object.freeze({ path: relative, bytes: info.size, sha256: await sha256File(filename), present: true });
  } catch {
    return Object.freeze({ path: relative, bytes: null, sha256: null, present: false });
  }
}

/**
 * The raw state of the worktree: the status, the changed files and their
 * digests. Untracked files are part of the state and are listed with their
 * own digest; they are **not** part of a Git bundle.
 */
export async function captureWorktreeState() {
  const status = await gitRaw('status', '--porcelain', '-z', '--untracked-files=all');
  const entries = status.split('\0').filter(Boolean);
  const changed = [];
  for (const entry of entries) {
    const code = entry.slice(0, 2);
    const relative = entry.slice(3).replace(/^"|"$/g, '');
    changed.push(Object.freeze({
      status: code,
      path: relative.replaceAll('\\', '/'),
      sha256: (await fileEntry(relative)).sha256,
    }));
  }
  const statusText = entries.join('\n');
  return Object.freeze({
    porcelain: entries,
    statusSha256: await sha256Text(statusText),
    changed: Object.freeze(changed),
    untracked: Object.freeze(changed.filter((entry) => entry.status === '??')),
    unstaged: Object.freeze(changed.filter((entry) => entry.status !== '??')),
  });
}

/** The digest of every file the qualification exercises. */
export async function captureTestedFiles() {
  const files = [];
  for (const relative of R24_TESTED_FILES) files.push(await fileEntry(relative));
  return Object.freeze(files);
}

/**
 * Proves that a bundle reproduces the committed state.
 *
 * The bundle is cloned into a temporary directory and the tracked tree of the
 * clone is compared byte for byte with the tracked tree of the working
 * repository. Only the committed state is compared; the untracked files of
 * the worktree are reported separately by {@link captureWorktreeState}.
 */
export async function proveBundleReconstruction(bundlePath, commit) {
  const bundle = path.resolve(bundlePath);
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r24-reconstruct-'));
  try {
    const clone = path.join(temp, 'clone');
    const cloned = await command('git', ['clone', '--quiet', bundle, clone], { cwd: temp });
    if (cloned.code !== 0) {
      return Object.freeze({ ok: false, code: 'MCO_R24_BUNDLE_CLONE_FAILED', detail: cloned.stderr.trim() });
    }
    const head = (await command('git', ['rev-parse', 'HEAD'], { cwd: clone })).stdout.trim();
    if (head !== commit) {
      return Object.freeze({ ok: false, code: 'MCO_R24_BUNDLE_COMMIT_MISMATCH', detail: `${head} != ${commit}` });
    }
    const tracked = (await git('ls-files', '-z', '--cached')).split('\0').filter(Boolean).sort();
    const differences = [];
    for (const relative of tracked) {
      const original = path.join(ROOT, relative);
      const replica = path.join(clone, relative);
      let originalHash = null;
      let replicaHash = null;
      try { originalHash = await sha256File(original); } catch { originalHash = null; }
      try { replicaHash = await sha256File(replica); } catch { replicaHash = null; }
      if (originalHash !== replicaHash) differences.push(Object.freeze({ path: relative, worktree: originalHash, clone: replicaHash }));
    }
    if (differences.length > 0) {
      return Object.freeze({ ok: false, code: 'MCO_R24_BUNDLE_TREE_MISMATCH', differences: Object.freeze(differences) });
    }
    return Object.freeze({
      ok: true,
      code: null,
      commit: head,
      trackedFiles: tracked.length,
      verifiedFiles: tracked.length,
      differences: Object.freeze([]),
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/**
 * Freezes the evidence of the current source state.
 *
 * @param {object} options
 * @param {string} options.bundle the bundle which shall reconstruct the state
 * @returns {Promise<object>} the freeze record
 */
export async function freezeEvidence({ bundle } = {}) {
  if (typeof bundle !== 'string' || bundle.length === 0) {
    throw new TypeError('the evidence freeze needs a bundle path');
  }
  const commit = await git('rev-parse', 'HEAD');
  const branch = await git('rev-parse', '--abbrev-ref', 'HEAD');
  const worktree = await captureWorktreeState();
  const testedFiles = await captureTestedFiles();
  const lockfiles = [];
  for (const relative of (await git('ls-files')).split(/\r?\n/).filter((entry) => /(^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/.test(entry)).sort()) {
    lockfiles.push(await fileEntry(relative));
  }
  const bundleEntry = await fileEntry(path.relative(ROOT, path.resolve(bundle)));
  const reconstruction = await proveBundleReconstruction(bundle, commit);
  const testedDigest = await sha256Text(testedFiles
    .map((entry) => `${entry.path}\0${entry.sha256 ?? 'absent'}\n`).join(''));
  return Object.freeze({
    schema: R24_SCHEMA,
    at: new Date().toISOString(),
    commit,
    branch,
    worktree,
    lockfiles: Object.freeze(lockfiles),
    testedFiles,
    testedFilesSha256: testedDigest,
    bundle: bundleEntry,
    reconstruction,
    releaseTrustBasis: null,
  });
}

async function main() {
  const args = process.argv.slice(2);
  const bundleIndex = args.indexOf('--bundle');
  const outputIndex = args.indexOf('--output');
  const bundle = bundleIndex < 0 ? null : args[bundleIndex + 1] ?? null;
  if (bundle === null) throw new Error('the evidence freeze needs --bundle <path>');
  const record = await freezeEvidence({ bundle });
  const text = `${JSON.stringify(record, null, 2)}\n`;
  if (outputIndex >= 0) {
    const output = path.resolve(args[outputIndex + 1]);
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, text, { encoding: 'utf8', flag: 'wx' });
  }
  process.stdout.write(text);
  process.exitCode = record.reconstruction.ok ? 0 : 1;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await main();
