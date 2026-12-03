#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests der **Messinfrastruktur**.
 *
 * Der R24-Lauf hat **vier** Defekte der Messumgebung aufgedeckt. Jeder
 * hat den Lauf entweder **verfälscht** (die falschen Zahlen geliefert)
 * oder **abgebrochen** (den Lauf vorzeitig beendet). Diese Tests sichern
 * alle vier ab:
 *
 * | # | Defekt | Die Regel, die jetzt gilt |
 * |---|---|---|
 * | H1 | die Werkzeugpalette war **asymmetrisch** und der Host verweigerte den Bypass-Arm | die Palette ist in **beiden** Armen identisch, und die Erweiterung registriert das Restore-Werkzeug in **beiden** |
 * | H2 | das Arm-Budget war **kumulativ** und lief nach dem ersten Slot ab | jedes Arm-Budget gehört **einem Slot** |
 * | H3 | die Stoppbedingung S6 verwechselte „nichts zu komprimieren" mit „defekte Behandlung" | die unprofitabele Ablehnung der Strategie ist **kein** Fehler der Kompressionsstrecke |
 * | H4 | der Discover-Lauf zählte die **Aufgaben-Workspaces** als Repository-Tests | der Discover-Lauf bekommt **dieselbe Dateiliste** wie die Datei-Läufe |
 *
 * @module test/tk14-r25-harness.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R24_APPROVAL,
  R24_EXPERIMENT_LIMIT,
  armIdOf,
  armLimitsOf,
  measureArmOf,
  runPilot,
  stopConditionOf,
  symmetricPaletteOf,
} from '../scripts/tk14-r24-pilot.mjs';
import { R14_TASK_IDS, R14_TASKS } from '../scripts/tk14-r14-task-fixtures.mjs';
import {
  R25_RUN_CODES,
  isInsideRepository,
  validateStudyPaths,
} from '../scripts/tk14-r25-runner.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The **discovery** of the test files of the repository.
 *
 * The function mirrors the one of `scripts/verify.mjs`: the tests live in
 * the packages and in the repository-level `test/` directory, and
 * nowhere else. A file below `artifacts/` is **never** a repository test,
 * no matter how it is named.
 *
 * @returns {Promise<string[]>} the absolute paths of the test files
 */
async function repositoryTestFiles() {
  const files = [];
  const packages = await readdir(path.join(ROOT, 'packages'), { withFileTypes: true });
  for (const entry of packages) {
    if (!entry.isDirectory()) continue;
    const directory = path.join(ROOT, 'packages', entry.name, 'test');
    let items = [];
    try {
      items = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      if (item.isFile() && item.name.endsWith('.test.mjs')) {
        files.push(path.join(directory, item.name));
      }
    }
  }
  const repository = path.join(ROOT, 'test');
  let items = [];
  try {
    items = await readdir(repository, { withFileTypes: true });
  } catch {
    items = [];
  }
  for (const item of items) {
    if (item.isFile() && item.name.endsWith('.test.mjs')) {
      files.push(path.join(repository, item.name));
    }
  }
  return files.sort();
}

// --- H1: the symmetric tool palette -------------------------------------

test('TK-14-R25-H1: the tool palette is identical in both arms', () => {
  for (const taskId of R14_TASK_IDS) {
    const palette = symmetricPaletteOf(taskId).split(',');
    // The restore tool belongs into **both** arms.
    assert.ok(palette.includes('mco_restore_original'), `${taskId} carries the restore tool`);
    // Every tool of the task is in both arms as well.
    for (const name of R14_TASKS[taskId].toolPalette.split(',')) {
      assert.ok(palette.includes(name), `${taskId} carries ${name}`);
    }
  }
});

test('TK-14-R25-H1: the R24 extension registers the restore tool in both arms', async () => {
  const source = await readFile(
    path.join(ROOT, 'fixtures/tk14-r24-symmetric-extension.ts'),
    'utf8',
  );
  // The extension installs the MCO half in **both** arms; the bypass
  // arm is put into its inert state by **not** minting an approval.
  assert.match(source, /const treatment = process\.env\.MCO_TK15_TREATMENT === '1';/);
  assert.match(source, /const approval = treatment === true \? createOmpLaboratoryApproval\(\) : null;/);
  // The transport is installed in **both** arms.
  assert.match(source, /omp\.registerProvider\(PROVIDER_NAME/);
  // The report states the isolation of the arm.
  assert.match(source, /approvalMinted/);
  assert.match(source, /admitted/);
});

test('TK-14-R25-H1: the bypass arm must not admit a mutation', async () => {
  const source = await readFile(
    path.join(ROOT, 'fixtures/tk14-r24-symmetric-extension.ts'),
    'utf8',
  );
  // Without an approval the factory registers the tool and keeps every
  // mutation in bypass — the documented behaviour of the extension.
  assert.match(source, /installOmpExtension\(omp, approval/);
});

// --- H2: the per-slot arm budgets ---------------------------------------

test('TK-14-R25-H2: every slot carries its own pair of arm budgets', () => {
  const limits = armLimitsOf(15);
  assert.equal(Object.keys(limits).length, 30);
  assert.equal(limits.A0, 12);
  assert.equal(limits.B0, 12);
  assert.equal(limits.A14, 12);
  assert.equal(limits.B14, 12);
  // The sum of the arm budgets is the hard maximum of the experiment.
  const sum = Object.values(limits).reduce((total, limit) => total + limit, 0);
  assert.equal(sum, 360);
  assert.equal(sum, R24_EXPERIMENT_LIMIT);
});

test('TK-14-R25-H4: the task fixtures are named like tests and must stay out', async () => {
  const { taskFiles } = await import('../scripts/tk14-r14-task-fixtures.mjs');
  // The workspaces of the benchmark tasks contain files whose **names**
  // match the discovery rules of `node --test`. That is exactly why the
  // discovery has to be bounded to an explicit list.
  const names = new Set();
  for (const taskId of R14_TASK_IDS) {
    for (const filePath of Object.keys(taskFiles(taskId))) names.add(filePath);
  }
  const testLike = [...names].filter((name) => name.split('/').pop().endsWith('.test.js'));
  assert.ok(testLike.length >= 2, 'the fixtures carry files which are named like tests');
  // They live inside the workspace of a task — never in the repository's
  // own `test/` directory.
  for (const name of testLike) assert.ok(name.startsWith('test/'), `${name} lives in the workspace`);
});

test('TK-14-R25-H2: two slots never share an arm id', () => {
  // The ledger charges an arm budget **cumulatively**: a shared id would
  // exhaust the budget of the first slot and refuse every later arm.
  assert.notEqual(armIdOf('A', 0), armIdOf('A', 1));
  assert.notEqual(armIdOf('B', 0), armIdOf('B', 1));
  assert.equal(armIdOf('A', 7), 'A7');
});

// --- H3: the stop condition S6 ------------------------------------------

test('TK-14-R25-H3: nothing compressible is not a failed treatment', () => {
  const fired = stopConditionOf({
    cells: [{
      arms: {
        A: { requestsSpent: 4, withoutUsage: 0, answered: 4, aborted: 0, agentSteps: { compressions: 0, compressionEligible: 0, toolCalls: 4 } },
        B: { requestsSpent: 4, withoutUsage: 0, answered: 4, aborted: 0, agentSteps: { compressions: 0, compressionEligible: 0, toolCalls: 4 } },
      },
    }],
    maxRequests: 360,
    spent: 8,
  });
  assert.equal(fired, null);
});

test('TK-14-R25-H3: the unprofitable refusal of the strategy is not a failure', () => {
  // The log strategy answers `MCO_COMPRESS_RESULT_ERROR` when the
  // compressed output would not have been strictly smaller. That is the
  // conservative profitability guard, not a broken mechanism.
  const fired = stopConditionOf({
    cells: [{
      arms: {
        A: { requestsSpent: 4, withoutUsage: 0, answered: 4, aborted: 0, agentSteps: { compressions: 0, compressionEligible: 0, toolCalls: 4 } },
        B: {
          requestsSpent: 4,
          withoutUsage: 0,
          answered: 4,
          aborted: 0,
          agentSteps: { compressions: 0, compressionEligible: 1, toolCalls: 4 },
          record: { diagnosis: { coreReasons: { MCO_COMPRESS_RESULT_ERROR: 1 } } },
        },
      },
    }],
    maxRequests: 360,
    spent: 8,
  });
  assert.equal(fired, null);
});

test('TK-14-R25-H3: a genuine failure of the compression path stops the pilot', () => {
  const fired = stopConditionOf({
    cells: [{
      arms: {
        A: { requestsSpent: 4, withoutUsage: 0, answered: 4, aborted: 0, agentSteps: { compressions: 0, compressionEligible: 0, toolCalls: 4 } },
        B: {
          requestsSpent: 4,
          withoutUsage: 0,
          answered: 4,
          aborted: 0,
          agentSteps: { compressions: 0, compressionEligible: 1, toolCalls: 4 },
          record: { diagnosis: { coreReasons: { MCO_COMPRESS_CLASS_MISMATCH: 1 } } },
        },
      },
    }],
    maxRequests: 360,
    spent: 8,
  });
  assert.ok(fired !== null);
  assert.equal(fired.id, 'S6-compression-path-failed');
});

// --- H4: the bounded test discovery -------------------------------------

test('TK-14-R25-H4: a task workspace is never a repository test', async () => {
  const files = await repositoryTestFiles();
  // No file below `artifacts/` may be in the list — the workspaces of
  // the benchmark arms contain `test/pricing.test.js` and
  // `test/format.test.js`, which the bare `node --test` would run.
  const offenders = files.filter((file) => file.includes(`${path.sep}artifacts${path.sep}`));
  assert.deepEqual(offenders, []);
  // Every file of the list is really a `*.test.mjs`.
  for (const file of files) assert.ok(file.endsWith('.test.mjs'));
});

test('TK-14-R25-H4: the aggregate run of the gate receives the explicit file list', async () => {
  const source = await readFile(path.join(ROOT, 'scripts/verify.mjs'), 'utf8');
  // The aggregate run must receive the **same** list as the per-file
  // runs — otherwise `node --test` discovers by its own rules.
  assert.match(source, /runNodeTest\(allFiles\)/);
  // And it must not fall back to the unbounded discovery.
  assert.ok(!/runNodeTest\(\[\]\)/.test(source), 'the aggregate run must not run without a file list');
});

test('TK-14-R25-RECOVERY: durable state is separate from external workspaces', async () => {
  const external = await mkdtemp(path.join(path.dirname(ROOT), 'mco-r25-offline-test-'));
  try {
    const checked = validateStudyPaths({
      workspaceRoot: path.join(external, 'workspaces'),
      stateDir: path.join(external, 'state'),
      ledgerDir: path.join(external, 'ledger'),
      outputPath: path.join(external, 'results', 'study.json'),
    });
    assert.equal(checked.ok, true);
    assert.equal(isInsideRepository(checked.workspaceRoot), false);
    assert.notEqual(checked.workspaceRoot, checked.stateDir);
    assert.notEqual(checked.workspaceRoot, checked.ledgerDir);

    const inRepository = validateStudyPaths({
      workspaceRoot: path.join(ROOT, 'artifacts', 'tk14-r25', 'workspaces'),
      stateDir: path.join(external, 'state'),
      ledgerDir: path.join(external, 'ledger'),
      outputPath: path.join(external, 'results', 'study.json'),
    });
    assert.equal(inRepository.ok, false);
    assert.equal(inRepository.code, R25_RUN_CODES.WORKSPACE_INSIDE_REPOSITORY);

    const shared = validateStudyPaths({
      workspaceRoot: path.join(external, 'shared'),
      stateDir: path.join(external, 'shared'),
      ledgerDir: path.join(external, 'ledger'),
      outputPath: path.join(external, 'results', 'study.json'),
    });
    assert.equal(shared.ok, false);
    assert.equal(shared.code, R25_RUN_CODES.STATE_INSIDE_WORKSPACE);
  } finally {
    await rm(external, { recursive: true, force: true });
  }
});

