#!/usr/bin/env node
/**
 * TK-14/R29 — Step 0: the immutable analysis snapshot of the R27-QF1 run.
 *
 * **Why.** The R28 report looked for the R27-QF1 result under the old path
 * (`/work/mco-R27-results/smoke.json`), found only the aborted S5 run and
 * recorded the R27-QF1 numbers as unverified. The R29 assignment names the
 * right path (`/work/mco-R27QF1-results/smoke.json`) and asks for the result to
 * be secured in a **separate, immutable analysis snapshot** with SHA-256
 * manifests.
 *
 * **What this script does.**
 *
 * 1. It reads the R27-QF1 result file, the R27 result file, the ledger
 *    (permits + policy) and the recovery checkpoints — **read only**.
 * 2. It verifies the numbers the assignment names: arm A 11 956 total
 *    tokens and SOLVED, arm B 15 401 total tokens and SOLVED, two applied
 *    compressions in arm B, and the S2 stop in the second pair.
 * 3. It copies the evidence into a fresh snapshot directory, writes a
 *    SHA-256 manifest, and marks the snapshot read-only.
 *
 * **What it never does.** It never writes to, moves or deletes a historical
 * original. The copy is a copy; the source stays where it is, with its own
 * digest in the manifest.
 *
 * Usage:
 *   node scripts/tk14-r29-snapshot.mjs [--root <snapshot directory>] [--json]
 */

import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The sources of the snapshot.
 *
 * The **stored originals** of the two MCO arms are part of it: they are the
 * recorded tool outputs the offline comparison runs on, and they are small.
 */
export const R27QF1_SOURCES = Object.freeze({
  result: '/work/mco-R27QF1-results/smoke.json',
  audit: '/work/mco-R27QF1-results/offline-audit-r27-qf1.md',
  ledgerPolicy: '/work/mco-R27QF1-ledger/smoke/policy.json',
  ledgerPermits: '/work/mco-R27QF1-ledger/smoke/permits',
  checkpoints: '/work/mco-R27QF1-state/smoke/checkpoints',
  storeB0: '/work/mco-R27QF1-workspaces/smoke/r24-B0-vs9lJG/store',
  storeB1: '/work/mco-R27QF1-workspaces/smoke/r24-B1-HlUUuF/store',
});

/** The earlier, aborted S5 run — read for the difference, never changed. */
export const R27_SOURCES = Object.freeze({
  result: '/work/mco-R27-results/smoke.json',
});

/**
 * The numbers the assignment names. A deviation is an abort: the snapshot
 * would document a run which is not the one the assignment describes.
 */
export const EXPECTED = Object.freeze({
  pairIndex: 0,
  armATotalTokens: 11956,
  armBTotalTokens: 15401,
  armAStatus: 'solved',
  armBStatus: 'solved',
  armBCompressions: 2,
  stopId: 'S2',
  stopArm: 'B',
});

/**
 * The digest of a file.
 *
 * @param {string} file
 * @returns {Promise<string>}
 */
export async function digestOf(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

/**
 * The digest of a directory: the sorted list of its files with their
 * digests, hashed as one document. The order is stable, so the digest is
 * reproducible.
 *
 * @param {string} directory
 * @returns {Promise<{ digest: string, files: { path: string, bytes: number, sha256: string }[] }>}
 */
export async function digestOfDirectory(directory) {
  const files = [];
  async function walk(current, prefix) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const full = path.join(current, entry.name);
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(full, relative);
        continue;
      }
      const info = await stat(full);
      files.push({ path: relative, bytes: info.size, sha256: await digestOf(full) });
    }
  }
  await walk(directory, '');
  const document = files.map((file) => `${file.sha256}  ${file.bytes}  ${file.path}`).join('\n');
  return {
    digest: createHash('sha256').update(document, 'utf8').digest('hex'),
    files,
  };
}

/**
 * Reads the R27-QF1 result and checks the numbers the assignment names.
 *
 * @param {string} file
 * @returns {Promise<object>} the check
 */
export async function verifyR27QF1(file) {
  const result = JSON.parse(await readFile(file, 'utf8'));
  const problems = [];
  const pair = (result.pairs ?? []).find((entry) => entry.index === EXPECTED.pairIndex);
  if (pair === undefined) {
    return { ok: false, problems: ['MCO_R29_PAIR_MISSING'], result };
  }
  const armA = pair.arms?.A;
  const armB = pair.arms?.B;
  if (armA === undefined || armB === undefined) {
    return { ok: false, problems: ['MCO_R29_ARM_MISSING'], result };
  }
  if (armA.tokens?.total !== EXPECTED.armATotalTokens) {
    problems.push(`MCO_R29_ARM_A_TOKENS:${armA.tokens?.total}`);
  }
  if (armB.tokens?.total !== EXPECTED.armBTotalTokens) {
    problems.push(`MCO_R29_ARM_B_TOKENS:${armB.tokens?.total}`);
  }
  if (armA.quality?.taskStatus !== EXPECTED.armAStatus) {
    problems.push(`MCO_R29_ARM_A_STATUS:${armA.quality?.taskStatus}`);
  }
  if (armB.quality?.taskStatus !== EXPECTED.armBStatus) {
    problems.push(`MCO_R29_ARM_B_STATUS:${armB.quality?.taskStatus}`);
  }
  const compressions = armB.agentSteps?.compressions;
  if (compressions !== EXPECTED.armBCompressions) {
    problems.push(`MCO_R29_ARM_B_COMPRESSIONS:${compressions}`);
  }
  if (result.stopped?.id !== EXPECTED.stopId) {
    problems.push(`MCO_R29_STOP_ID:${result.stopped?.id}`);
  }
  if (result.stopped?.arm !== EXPECTED.stopArm) {
    problems.push(`MCO_R29_STOP_ARM:${result.stopped?.arm}`);
  }
  const secondPair = (result.pairs ?? []).find((entry) => entry.index === 1);
  if (secondPair === undefined) problems.push('MCO_R29_SECOND_PAIR_MISSING');
  return { ok: problems.length === 0, problems, result };
}

/**
 * Copies a file or a directory into the snapshot.
 *
 * @param {string} source
 * @param {string} destination
 * @returns {Promise<void>}
 */
async function copyInto(source, destination) {
  const info = await stat(source);
  if (info.isDirectory()) {
    await mkdir(destination, { recursive: true });
    for (const entry of await readdir(source)) {
      await copyInto(path.join(source, entry), path.join(destination, entry));
    }
    return;
  }
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(source, destination);
}

/**
 * Creates the snapshot.
 *
 * @param {object} [options]
 * @param {string} [options.root] the snapshot directory
 * @param {boolean} [options.write] whether the snapshot may be written
 * @returns {Promise<object>} the manifest
 */
export async function createSnapshot(options = {}) {
  const root = options.root ?? '/work/mco-R29-snapshot';
  const write = options.write !== false;

  const check = await verifyR27QF1(R27QF1_SOURCES.result);
  if (!check.ok) {
    return { ok: false, problems: check.problems, root };
  }

  const sources = [
    ['r27-qf1/smoke.json', R27QF1_SOURCES.result],
    ['r27-qf1/offline-audit-r27-qf1.md', R27QF1_SOURCES.audit],
    ['r27-qf1/ledger/policy.json', R27QF1_SOURCES.ledgerPolicy],
    ['r27-qf1/ledger/permits', R27QF1_SOURCES.ledgerPermits],
    ['r27-qf1/checkpoints', R27QF1_SOURCES.checkpoints],
    ['workspace/r24-B0-vs9lJG/store', R27QF1_SOURCES.storeB0],
    ['workspace/r24-B1-HlUUuF/store', R27QF1_SOURCES.storeB1],
    ['r27/smoke.json', R27_SOURCES.result],
  ];

  if (write) {
    await mkdir(root, { recursive: true });
    for (const [relative, source] of sources) {
      await copyInto(source, path.join(root, relative));
    }
  }

  const copied = [];
  for (const [relative, source] of sources) {
    const info = await stat(source);
    copied.push({
      path: relative,
      origin: source,
      bytes: info.isDirectory() ? null : info.size,
      originSha256: info.isDirectory() ? null : await digestOf(source),
      originDigest: info.isDirectory() ? (await digestOfDirectory(source)).digest : null,
    });
  }

  const manifest = {
    schema: 'mco-r29-analysis-snapshot/v1',
    createdAt: new Date().toISOString(),
    root,
    releaseTrustBasis: null,
    verified: {
      armATotalTokens: EXPECTED.armATotalTokens,
      armBTotalTokens: EXPECTED.armBTotalTokens,
      armAStatus: EXPECTED.armAStatus,
      armBStatus: EXPECTED.armBStatus,
      armBCompressions: EXPECTED.armBCompressions,
      stopId: EXPECTED.stopId,
      stopArm: EXPECTED.stopArm,
    },
    sources: copied,
  };

  if (write) {
    await writeFile(
      path.join(root, 'MANIFEST.json'),
      JSON.stringify(manifest, null, 2) + '\n',
      'utf8',
    );
    const snapshotDigest = await digestOfDirectory(root);
    await writeFile(
      path.join(root, 'MANIFEST.sha256'),
      snapshotDigest.files
        .map((file) => `${file.sha256}  ${file.path}`)
        .join('\n') + '\n',
      'utf8',
    );
    // The snapshot is immutable: the files are read-only from here on. The
    // manifest itself is written last and then locked as well.
    for (const file of snapshotDigest.files) {
      await chmod(path.join(root, file.path), 0o444).catch(() => undefined);
    }
    await chmod(path.join(root, 'MANIFEST.json'), 0o444).catch(() => undefined);
    await chmod(path.join(root, 'MANIFEST.sha256'), 0o444).catch(() => undefined);
    manifest.snapshotDigest = snapshotDigest.digest;
    manifest.snapshotFiles = snapshotDigest.files.length;
  }

  return { ok: true, problems: [], manifest };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const rootIndex = process.argv.indexOf('--root');
  const root = rootIndex >= 0 ? process.argv[rootIndex + 1] : undefined;
  const outcome = await createSnapshot({ root });
  if (!outcome.ok) {
    console.error('[r29-snapshot] ABORT: the run does not carry the assigned numbers:');
    for (const problem of outcome.problems) console.error('  ' + problem);
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(outcome.manifest, null, 2));
  }
}
