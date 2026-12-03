#!/usr/bin/env node
/**
 * TK-14 / R26 — das **Archiv** der R24/R25-Rohdaten.
 *
 * ## Wozu
 *
 * Der Auftrag verlangt, die Originalaufgaben und die Ergebnisse von R24 und
 * R25 **unverändert** zu archivieren, **bevor** ein neues Task-Set
 * präregistriert wird. Das Archiv hat eine Aufgabe und keine zwei:
 *
 * 1. **Nachweisen**, dass die Rohdaten seit dem R25 **unverändert** sind —
 *    durch einen Digest über jede Datei.
 * 2. **Einfrieren**, was eingefroren werden muss: die Aufgaben-Suite des
 *    R25, die Auswertungsregeln, die Plan-Definition und die Ergebnisse.
 *
 * ## Was dieses Skript **nicht** tut
 *
 * Es schreibt **nichts** in die Originale. Das Archiv liegt in einem
 * eigenen Verzeichnis und besteht aus **Kopien** und **Digests**. Ein
 * Original, das sich ändert, wird dadurch nicht verändert — der Digest
 * zeigt es nur.
 *
 * @module scripts/tk14-r26-archive
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The **schema** of the archive.
 */
export const R26_ARCHIVE_SCHEMA = 'mco-r26-archive/v1';

/**
 * The **originals** which the archive covers.
 *
 * Every entry names a path **relative** to the repository root. The
 * archive records the digest of each file; a file which does not exist is
 * recorded as **missing** — the archive never guesses.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R26_ARCHIVE_SOURCES = Object.freeze([
  // ---- the **results** of R24 ----
  Object.freeze({ id: 'r24-pilot', path: 'artifacts/tk14-r24/pilot.json', kind: 'result' }),
  Object.freeze({ id: 'r24-smoke', path: 'artifacts/tk14-r24/smoke.json', kind: 'result' }),
  Object.freeze({ id: 'r24-smoke2', path: 'artifacts/tk14-r24/smoke2.json', kind: 'result' }),
  Object.freeze({ id: 'r24-analysis', path: 'artifacts/tk14-r24/analysis.json', kind: 'result' }),
  Object.freeze({ id: 'r24-freeze', path: 'artifacts/tk14-r24/evidence-freeze.json', kind: 'result' }),

  // ---- the **results** of R25 ----
  Object.freeze({ id: 'r25-smoke', path: 'artifacts/tk14-r25/smoke.json', kind: 'result' }),

  // ---- the **task suites** (the originals of the tasks) ----
  Object.freeze({ id: 'r25-task-suite', path: 'scripts/tk14-r25-task-suite.mjs', kind: 'task' }),
  Object.freeze({ id: 'r25-task-checkers', path: 'scripts/tk14-r25-task-checkers.mjs', kind: 'task' }),
  Object.freeze({ id: 'r25-stratum-probe', path: 'scripts/tk14-r25-stratum-probe.mjs', kind: 'task' }),
  Object.freeze({ id: 'r14-task-fixtures', path: 'scripts/tk14-r14-task-fixtures.mjs', kind: 'task' }),

  // ---- the **evaluation rules** and the **plan** ----
  Object.freeze({ id: 'r25-benchmark-plan', path: 'scripts/tk14-r25-benchmark-plan.mjs', kind: 'rules' }),
  Object.freeze({ id: 'r25-effectiveness', path: 'scripts/tk14-r25-effectiveness.mjs', kind: 'rules' }),
  Object.freeze({ id: 'r25-consumption', path: 'scripts/tk14-r25-consumption.mjs', kind: 'rules' }),
  Object.freeze({ id: 'r25-reanalysis', path: 'scripts/tk14-r25-reanalysis.mjs', kind: 'rules' }),

  // ---- the **reports** ----
  Object.freeze({ id: 'r24-report', path: 'docs/development/tk14-r24-autonomous-effectiveness-report.md', kind: 'report' }),
  Object.freeze({ id: 'r24-runbook', path: 'docs/development/tk14-r24-autonomous-effectiveness-runbook.md', kind: 'report' }),
  Object.freeze({ id: 'r24-budget', path: 'docs/development/tk14-r24-budget-approval-request.md', kind: 'report' }),
  Object.freeze({ id: 'r25-repair-report', path: 'docs/development/tk14-r25-measurement-repair-report.md', kind: 'report' }),
  Object.freeze({ id: 'r25-recovery-report', path: 'docs/development/tk14-r25-recovery-report.md', kind: 'report' }),
]);

/**
 * The **digest** of one file.
 *
 * @param {string} filePath the path of the file
 * @returns {Promise<string|null>} the digest, or `null` when the file is missing
 */
export async function digestOf(filePath) {
  try {
    const hash = createHash('sha256');
    await new Promise((resolve, reject) => {
      const stream = createReadStream(filePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', resolve);
      stream.on('error', reject);
    });
    return hash.digest('hex');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * The **manifest** of the archive.
 *
 * @param {string} root the repository root
 * @returns {Promise<object>} the manifest
 */
export async function buildManifest(root) {
  const entries = [];
  for (const source of R26_ARCHIVE_SOURCES) {
    const absolute = path.join(root, source.path);
    const exists = await stat(absolute).then(() => true).catch(() => false);
    entries.push({
      id: source.id,
      kind: source.kind,
      path: source.path,
      present: exists,
      bytes: exists ? (await stat(absolute)).size : null,
      sha256: exists ? await digestOf(absolute) : null,
    });
  }
  return {
    schema: R26_ARCHIVE_SCHEMA,
    sources: entries,
    present: entries.filter((entry) => entry.present).length,
    missing: entries.filter((entry) => !entry.present).length,
  };
}

/**
 * Writes the **archive** of the originals.
 *
 * The archive is a **copy** of every present source plus the manifest with
 * the digests. The originals are only **read**.
 *
 * @param {string} root the repository root
 * @param {string} archiveDir the directory of the archive
 * @returns {Promise<object>} the manifest
 */
export async function writeArchive(root, archiveDir) {
  const manifest = await buildManifest(root);
  await mkdir(path.join(archiveDir, 'files'), { recursive: true });
  for (const entry of manifest.sources) {
    if (!entry.present) continue;
    const source = path.join(root, entry.path);
    const target = path.join(archiveDir, 'files', entry.id);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, await readFile(source));
    // The **copy** carries the same digest as the original — the archive
    // is only worth something if it is faithful.
    const copy = await digestOf(target);
    if (copy !== entry.sha256) {
      throw new Error(`the archive copy of ${entry.id} differs from its original`);
    }
  }
  await writeFile(
    path.join(archiveDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  return manifest;
}

/**
 * Compares the archive with the **current** originals.
 *
 * @param {string} root the repository root
 * @param {string} archiveDir the directory of the archive
 * @returns {Promise<object>} the comparison
 */
export async function compareWithArchive(root, archiveDir) {
  const manifest = JSON.parse(await readFile(path.join(archiveDir, 'manifest.json'), 'utf8'));
  const changed = [];
  const unchanged = [];
  for (const entry of manifest.sources) {
    const absolute = path.join(root, entry.path);
    const exists = await stat(absolute).then(() => true).catch(() => false);
    const current = exists ? await digestOf(absolute) : null;
    const same = current === entry.sha256;
    const record = { id: entry.id, path: entry.path, same, archived: entry.sha256, current };
    if (same) unchanged.push(record);
    else changed.push(record);
  }
  return {
    schema: R26_ARCHIVE_SCHEMA,
    total: manifest.sources.length,
    unchanged: unchanged.length,
    changed: changed.length,
    changedEntries: changed,
  };
}
