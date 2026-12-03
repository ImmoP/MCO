/**
 * TK-14 / E3 Nr. 14 — die **Bindung** des Live-Einstiegs.
 *
 * Die vierzehnte Freigabe deckt **genau ein** Paar. Der Live-Einstieg
 * muss das erzwingen und nicht dem Aufrufer überlassen:
 *
 * - der Lauf startet **nur** mit dem Preflight-Artefakt **dieser**
 *   Freigabe — ein Artefakt einer früheren Freigabe wird abgewiesen,
 * - ein **wiederaufgenommener** Arm allein ist kein Teil dieser
 *   Freigabe und wird abgewiesen, und
 * - die Grenzen, das Ledger und die Identität sind verdrahtet, nicht
 *   konfigurierbar.
 *
 * Diese Tests sind deterministisch und offline: sie starten **keinen**
 * Lauf und öffnen **keinen** Socket.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  E3_14_ARTIFACT,
  E3_14_LIVE_CODES,
  isolationProofOf,
  preflightVerdict,
  runE3_14Live,
} from '../scripts/tk14-e3-14-live.mjs';
import {
  E3_14_APPROVAL,
  E3_14_ARM_LIMITS,
  E3_14_EXPERIMENT,
  E3_14_EXPERIMENT_LIMIT,
  E3_14_LEDGER,
} from '../scripts/tk14-e3-14-preflight.mjs';
import { R15_RUN_CODES } from '../scripts/tk14-r15-controlled-run.mjs';

/**
 * A preflight artifact of this release.
 *
 * @param {object} [overrides] the fields to override
 * @returns {object} the artifact
 */
function preflightOf(overrides = {}) {
  return {
    ok: true,
    release: {
      approval: E3_14_APPROVAL,
      experimentId: E3_14_EXPERIMENT,
      armLimits: E3_14_ARM_LIMITS,
      experimentLimit: E3_14_EXPERIMENT_LIMIT,
      ledger: E3_14_LEDGER,
    },
    host: { sha256: 'a'.repeat(64), version: '18.22.0' },
    isolation: {
      bypass: { transportLoaded: true, mcoInstalled: false },
      mco: { transportLoaded: true, mcoInstalled: true },
    },
    negative: { detected: true, refused: true, externalRequests: 0 },
    ...overrides,
  };
}

/**
 * Writes a preflight artifact into a temporary directory.
 *
 * @param {object} artifact the artifact
 * @returns {Promise<string>} the path of the artifact
 */
async function writeArtifact(artifact) {
  const parent = await mkdtemp(path.join(tmpdir(), 'mco-e3-14-live-'));
  const file = path.join(parent, 'preflight.json');
  await writeFile(file, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  return file;
}

test('the live entry names the identity, the limits and the ledger of the release', () => {
  assert.equal(E3_14_APPROVAL, 'e3-2026-11-17-autonomous-live-replication-ab-2');
  assert.equal(E3_14_EXPERIMENT, E3_14_APPROVAL);
  assert.deepEqual(E3_14_ARM_LIMITS, { A: 12, B: 12 });
  assert.equal(E3_14_EXPERIMENT_LIMIT, 24);
  assert.match(E3_14_LEDGER, /artifacts[/\\]tk14-e3-14[/\\]egress-ledger$/);
  assert.match(E3_14_ARTIFACT, /artifacts[/\\]tk14-e3-14[/\\]controlled-run\.json$/);
});

test('the live entry refuses a preflight of another release', async () => {
  const foreign = preflightOf({
    release: {
      approval: 'e3-2026-11-16-autonomous-live-isolated-ab',
      experimentId: 'e3-2026-11-16-autonomous-live-isolated-ab',
      ledger: path.resolve('artifacts/tk14-e3-12/egress-ledger'),
    },
  });
  const file = await writeArtifact(foreign);
  try {
    const verdict = await preflightVerdict(file);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, E3_14_LIVE_CODES.FOREIGN_PREFLIGHT);
  } finally {
    await rm(path.dirname(file), { recursive: true, force: true });
  }
});

test('the live entry refuses a red preflight and a missing one', async () => {
  const red = await writeArtifact(preflightOf({ ok: false }));
  try {
    const verdict = await preflightVerdict(red);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, E3_14_LIVE_CODES.PREFLIGHT_NOT_GREEN);
  } finally {
    await rm(path.dirname(red), { recursive: true, force: true });
  }
  const missing = await preflightVerdict(
    path.join(tmpdir(), 'mco-e3-14-live-absent', 'preflight.json'),
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.code, E3_14_LIVE_CODES.PREFLIGHT_MISSING);
});

test('the live entry refuses a resumed arm', async () => {
  const report = await runE3_14Live({
    ompExe: path.resolve('.runtime/omp/18.22.0/omp.exe'),
    resume: true,
  });
  assert.equal(report.ok, false);
  assert.equal(report.code, E3_14_LIVE_CODES.RESUME_FORBIDDEN);
});

test('the live entry needs the absolute path of the qualified host', async () => {
  const report = await runE3_14Live({ ompExe: '' });
  assert.equal(report.ok, false);
  assert.equal(report.code, R15_RUN_CODES.OMP_EXE_REQUIRED);
});

test('the isolation proof carries the arms and the negative test of the preflight', () => {
  const proof = isolationProofOf(preflightOf());
  assert.equal(proof.ok, true);
  assert.equal(proof.ompSha256, 'a'.repeat(64));
  assert.equal(proof.ompVersion, '18.22.0');
  assert.equal(proof.arms.bypass.transportLoaded, true);
  assert.equal(proof.arms.mco.mcoInstalled, true);
  assert.equal(proof.negative.detected, true);
  assert.equal(proof.negative.externalRequests, 0);
});
