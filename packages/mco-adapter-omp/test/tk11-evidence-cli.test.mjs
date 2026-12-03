/**
 * TK-11 evidence CLI: local files only; no network, no real provider.
 * Synthetic proof data does NOT count as native OMP acceptance.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { runTk11EvidenceCli } from '../../../scripts/verify-tk11-omp-evidence.mjs';

const CALL = 'call_mco_stable_0001';
const SECRET = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const BODY = '[mco-log-summary:v1 lines=60 kept=3 omitted=57]\n[mco-omitted: 57 lines]\n';
const BASE = '{"model":"mco-offline-mock","messages":[]}';
function makeEvidence() {
  return {
    session: JSON.stringify({ type: 'message', message: {
      role: 'toolResult', toolCallId: CALL,
      content: [{ type: 'text', text: BODY }],
      details: {
        wallTimeNoticeEmitted: false, wallTimeMs: 25, timeoutSeconds: 30,
        trace: { mco: '[mco-redacted-truncated]', redacted: true, truncated: true },
      },
      isError: false,
    } }) + '\n',
    mutated: JSON.stringify({ model: 'mco-offline-mock',
      messages: [{ role: 'tool', content: BODY }] }),
    baseline: BASE,
    bypass: BASE,
  };
}
async function invoke(files) {
  const dir = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'tk11-evidence-test-'));
  try {
    const args = [];
    for (const [flag, name] of [
      ['session', 'session'], ['mutated-wire', 'mutated'],
      ['baseline-wire', 'baseline'], ['bypass-wire', 'bypass'],
    ]) {
      const file = nodePath.join(dir, name + '.jsonl');
      await writeFile(file, files[name], 'utf8');
      args.push('--' + flag, file);
    }
    args.push('--tool-call-id', CALL, '--sentinel', SECRET);
    const stdout = [];
    const stderr = [];
    const io = {
      stdout: { write: (s) => stdout.push(s) },
      stderr: { write: (s) => stderr.push(s) },
      exitCode: 0,
    };
    const gate = await runTk11EvidenceCli(args, io);
    return { gate, stdout: stdout.join(''), stderr: stderr.join(''), exitCode: io.exitCode };
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

test('TK-11 CLI: valid synthetic artefacts yield a content-free positive verdict', async () => {
  const result = await invoke(makeEvidence());
  assert.equal(result.exitCode, 0);
  assert.equal(result.gate.pass, true);
  assert.match(result.stdout, /C5_C6_C8_VERIFIED/);
  assert.equal(result.stdout.includes(SECRET), false);
});

test('TK-11 CLI: secret on wire yields K3 and a nonzero exit', async () => {
  const evidence = makeEvidence();
  evidence.mutated += SECRET;
  const result = await invoke(evidence);
  assert.equal(result.exitCode, 1);
  assert.equal(result.gate.error_class, 'K3');
  assert.equal(result.stdout.includes(SECRET), false);
  assert.equal(result.stderr.includes(SECRET), false);
});

test('TK-11 CLI: missing artifacts or parse errors are blocked without echoing them', async () => {
  const malformed = await invoke({ ...makeEvidence(), session: '{broken: ' + SECRET });
  assert.equal(malformed.exitCode, 1);
  assert.equal(malformed.gate.pass, false);
  assert.equal(malformed.stdout.includes(SECRET), false);
  const output = [];
  const io = { stdout: { write: (s) => output.push(s) },
    stderr: { write: (s) => output.push(s) }, exitCode: 0 };
  const result = await runTk11EvidenceCli(['--sentinel', SECRET], io);
  assert.equal(result.pass, false);
  assert.equal(io.exitCode, 2);
  assert.equal(output.join('').includes(SECRET), false);
});
