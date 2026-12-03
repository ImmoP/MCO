/**
 * TK-14-R6 — the **regression test** of the offline acceptances against the
 * host's wall-time notice.
 *
 * ## What this test is for
 *
 * The R4 offline acceptance failed in **one** of twelve runs:
 *
 * ```
 * the restored original has 39350 bytes, the payload has 39325
 * ```
 *
 * The difference was **25 bytes**: the OMP host's own
 * `Wall time: N.NN seconds` notice, which the host appends to a bash
 * result whenever the command took **1000 ms** or longer. The acceptance
 * compared the restored original with the **file** on disk, and the host's
 * notice broke the comparison.
 *
 * The spec (`docs/spec/mco-mvp-spec.md`, "Original-Fassung") defines the
 * original as *"der unveränderte, vollständige Inhalt eines Tool-Results,
 * **wie ihn der Agent vor jeder Bearbeitung durch MCO erzeugt hat**"* — so
 * persisting the notice verbatim is **correct**, and the acceptance's
 * reference was the wrong one.
 *
 * These tests drive the acceptances' **own** `acceptArm` with a session
 * which carries the notice, and they assert that:
 *
 * | # | what is asserted |
 * | --- | --- |
 * | 1 | the arm **passes** when the host added its notice |
 * | 2 | the notice is **named** in the acceptance's own report |
 * | 3 | the arm still **fails** when the bytes differ for another reason |
 * | 4 | the **round trip** is checked with no tolerance |
 *
 * **No test in this file calls a provider.** The session and the store are
 * written by hand; the host is not started.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { acceptArm as acceptR3Arm } from '../../../scripts/tk14-r3-offline-acceptance.mjs';
import { acceptArm as acceptR4Arm } from '../../../scripts/tk14-r4-offline-acceptance.mjs';
import { buildByteManifest, buildTestLog } from '../../../scripts/build-tk14-r3-tasks.mjs';
import { TK14_R3_FAILURES } from '../../../scripts/tk14-r4-task-set.mjs';
import { PILOT_ARMS } from '../../../scripts/real-model-pilot.mjs';

/** The **notice** the host appends. */
const NOTICE = '\n\nWall time: 1.23 seconds';

/**
 * A **session** which carries one bash result and one restore result.
 *
 * The host's own transcript is written by hand here: the point of the
 * test is the **bytes**, not the host.
 *
 * @param {object} options
 * @returns {string} the session file's content
 */
function aSession({ bashText, restoreText }) {
  const lines = [
    { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'read it' }] } },
    {
      type: 'message',
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', name: 'bash', id: 'call_bash_1', arguments: { command: 'cat payload.txt' } }],
      },
    },
    {
      type: 'message',
      message: { role: 'toolResult', toolCallId: 'call_bash_1', content: [{ type: 'text', text: bashText }] },
    },
    {
      type: 'message',
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', name: 'mco_restore_original', id: 'call_restore_1', arguments: { reference: '[mco-ref:x]' } }],
      },
    },
    {
      type: 'message',
      message: { role: 'toolResult', toolCallId: 'call_restore_1', content: [{ type: 'text', text: restoreText }] },
    },
    {
      type: 'message',
      message: { role: 'assistant', content: [{ type: 'text', text: theAnswer() }] },
    },
  ];
  return lines.map((line) => JSON.stringify(line)).join('\n');
}

/**
 * The **model's answer**, which names every failure of the task.
 *
 * The acceptance's task-success check reads the model's **own** answer
 * text, so a hand-written session has to carry one.
 *
 * @returns {string}
 */
function theAnswer() {
  return [
    'The test run has four failing cases:',
    ...TK14_R3_FAILURES.map((failure) => `${failure.file}:${failure.line} — ${failure.message}`),
  ].join('\n');
}

/**
 * A **store** which holds one original.
 *
 * @param {string} text the original's bytes
 * @returns {Promise<string>} the store directory
 */
async function aStore(text) {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r6-store-'));
  await writeFile(path.join(directory, 'original.json'), JSON.stringify({
    kind: 'tool-result',
    contentId: 'content-1',
    format: 'text',
    content: text,
  }), 'utf8');
  return directory;
}

/**
 * The **task** the arms read.
 *
 * @returns {object}
 */
function aTask() {
  const content = buildTestLog();
  return {
    kind: 'answer',
    name: 'test-run.log',
    file: 'test-run.log',
    content,
    prompt: 'read it',
    criterion: 'the answer names the failure',
  };
}

/**
 * The **compressed** bash result the MCO arm receives.
 *
 * A real compression carries every failure location and message, and the
 * acceptance's information check reads exactly that.
 */
const COMPRESSED = [
  '[mco-log-summary:v1 lines=4 kept=4 omitted=0]',
  '[mco-ref:x]',
  ...TK14_R3_FAILURES.map((failure) => `${failure.file}:${failure.line} — ${failure.message}`),
].join('\n');

test('the R4 restore arm passes when the host appended its wall-time notice', async () => {
  const payload = buildTestLog();
  const original = payload + NOTICE;
  const storeDirectory = await aStore(original);
  try {
    const session = aSession({ bashText: COMPRESSED, restoreText: original });
    const accepted = await acceptR4Arm({
      armName: 'mco-restore',
      arm: PILOT_ARMS.MCO,
      task: aTask(),
      payload,
      restore: true,
      storeDirectory,
      sessionFiles: [session],
    });
    const failed = accepted.checks.filter((check) => !check.ok);
    assert.deepEqual(failed.map((check) => check.id), []);
    assert.equal(accepted.ok, true);
  } finally {
    await rm(storeDirectory, { recursive: true, force: true }).catch(() => {});
  }
});

test('the R4 restore arm names the host\'s wall-time notice in its report', async () => {
  const payload = 'FAIL  test/parser/tokenizer.test.ts\n  at src/parser/tokenizer.ts:148\n';
  const original = payload + NOTICE;
  const storeDirectory = await aStore(original);
  try {
    const session = aSession({ bashText: COMPRESSED, restoreText: original });
    const accepted = await acceptR4Arm({
      armName: 'mco-restore',
      arm: PILOT_ARMS.MCO,
      task: aTask(),
      payload,
      restore: true,
      storeDirectory,
      sessionFiles: [session],
    });
    const notice = accepted.checks.find((check) => check.id === 'the-host-added-no-wall-time-notice-to-the-original');
    assert.notEqual(notice, undefined);
    assert.match(notice.note, /wall-time notice/);
    const persisted = accepted.checks.find((check) => check.id === 'the-persisted-original-is-the-payload');
    assert.equal(persisted.ok, true);
  } finally {
    await rm(storeDirectory, { recursive: true, force: true }).catch(() => {});
  }
});

test('the R4 restore arm still fails when the bytes differ for another reason', async () => {
  const payload = 'FAIL  test/parser/tokenizer.test.ts\n  at src/parser/tokenizer.ts:148\n';
  const original = `${payload}something else entirely\n`;
  const storeDirectory = await aStore(original);
  try {
    const session = aSession({ bashText: COMPRESSED, restoreText: original });
    const accepted = await acceptR4Arm({
      armName: 'mco-restore',
      arm: PILOT_ARMS.MCO,
      task: aTask(),
      payload,
      restore: true,
      storeDirectory,
      sessionFiles: [session],
    });
    assert.equal(accepted.ok, false);
    const persisted = accepted.checks.find((check) => check.id === 'the-persisted-original-is-the-payload');
    assert.equal(persisted.ok, false);
  } finally {
    await rm(storeDirectory, { recursive: true, force: true }).catch(() => {});
  }
});

test('the R4 restore arm fails when the restore differs from the store', async () => {
  const payload = 'FAIL  test/parser/tokenizer.test.ts\n  at src/parser/tokenizer.ts:148\n';
  const storeDirectory = await aStore(payload);
  try {
    const session = aSession({ bashText: COMPRESSED, restoreText: `${payload}tampered\n` });
    const accepted = await acceptR4Arm({
      armName: 'mco-restore',
      arm: PILOT_ARMS.MCO,
      task: aTask(),
      payload,
      restore: true,
      storeDirectory,
      sessionFiles: [session],
    });
    assert.equal(accepted.ok, false);
    const roundTrip = accepted.checks.find((check) => check.id === 'the-restore-returns-the-stored-original-byte-for-byte');
    assert.equal(roundTrip.ok, false);
  } finally {
    await rm(storeDirectory, { recursive: true, force: true }).catch(() => {});
  }
});

test('the R3 restore arm passes when the host appended its wall-time notice', async () => {
  const payload = buildByteManifest();
  const original = payload + NOTICE;
  const storeDirectory = await aStore(original);
  const agentDir = await mkdtemp(path.join(tmpdir(), 'mco-r6-agent-'));
  try {
    const session = aSession({ bashText: COMPRESSED, restoreText: original });
    await writeFile(path.join(agentDir, 'session.jsonl'), session, 'utf8');
    const accepted = await acceptR3Arm({
      armName: 'restore-bare',
      arm: { agentDir },
      task: 'restore-regression',
      payload,
      restore: true,
      referenceShape: 'bare',
      storeDirectory,
    });
    const failed = accepted.checks.filter((check) => !check.ok);
    assert.deepEqual(failed.map((check) => check.id), []);
    assert.equal(accepted.ok, true);
  } finally {
    await rm(agentDir, { recursive: true, force: true }).catch(() => {});
    await rm(storeDirectory, { recursive: true, force: true }).catch(() => {});
  }
});
