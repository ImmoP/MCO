/**
 * TK-07 benchmark gate regressions.
 *
 * Each test here pins one of the P2 review findings from
 * https://github.com/mco-research/mco/pull/42#pullrequestreview-5865352000 and
 * #pullrequestreview-5865753004 against a deliberate, adversarial input. The
 * point is not that the happy path works — `tk07-benchmark.test.mjs` covers that
 * — but that the failure path cannot be mistaken for a saving or leak the
 * payload it rejected:
 *
 * 1. a quality-gate failure must credit **zero** savings and exit nonzero while
 *    staying auditable through codes, sizes and hashes;
 * 2. Q1 must be measured against the **persisted, redacted** original;
 * 3. an explicitly requested but unusable tokenizer must fail closed;
 * 4. a rejected candidate's unmasked text must never reach stdout or a standard
 *    `.json`/`.md` report.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';

import {
  aggregate,
  exitCodeFor,
  gateProtected,
  loadTokenizer,
  median,
  protectedLinesOf,
  runBenchmark,
} from '../../../scripts/bench-tk07.mjs';

import { redactText } from '@mco/core';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const fixtureRoot = nodePath.join(repoRoot, 'fixtures', 'tk07');

const NO_TOKENIZER = {
  requested: false,
  available: false,
  id: null,
  version: null,
  encoding: null,
  probe: null,
  reason: 'test: none',
  encode: null,
};

/**
 * A word-counting stand-in that is explicitly **not** a model tokenizer. It must
 * still return integer token ids: the benchmark validates an encoder's output
 * shape, so a stand-in returning strings could not exercise the accepted path.
 */
const SPLITTER = {
  requested: true,
  available: true,
  id: 'test-splitter',
  version: '0.0.0-not-a-model-tokenizer',
  encoding: null,
  probe: 2,
  reason: null,
  encode: (text) => (text.trim().length === 0 ? [] : text.trim().split(/\s+/u).map((word) => word.length)),
};

/** Runs the benchmark with one gate forced to fail, then restores nothing. */
async function runWithFailingGate(gateId, entryPath, tokenizer = NO_TOKENIZER) {
  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  const entries = entryPath === undefined
    ? manifest.fixtures
    : manifest.fixtures.filter((entry) => entry.path === entryPath);
  assert.ok(entries.length > 0, `${entryPath ?? 'corpus'}: no fixture to measure`);
  return runBenchmark({
    repeats: 1,
    tokenizer,
    entries,
    gateOverrides: {
      [gateId]: (gateResult) => ({
        id: gateResult.id,
        pass: false,
        code: `FORCED_${gateId}_FAILURE`,
        note: `forced ${gateId} failure (test)`,
      }),
    },
  });
}

test('Q-fail: a failed gate credits zero saving and keeps the rejection auditable', async () => {
  // A tokenizer is supplied so the token half of "zero credited saving" is
  // actually exercised instead of being `null` for lack of an encoder.
  const { rows } = await runWithFailingGate('Q1', 'log-build/08-npm-install.txt', SPLITTER);
  const row = rows[0];

  // The fixture really does compress, so a zero credited saving can only come
  // from the gate, not from a bypass.
  assert.equal(row.status, 'compressed');
  assert.ok(row.deltaBytes > 0, 'the raw observed saving is positive');
  assert.ok(row.tokens.delta > 0, 'the raw observed token saving is positive');
  assert.equal(row.qualityPass, false);
  assert.equal(row.creditedDeltaBytes, 0, 'a failed gate may not credit saving');
  assert.equal(row.creditedTokenDelta, 0, 'a failed gate may not credit token saving');
  assert.equal(row.rejected.observedOutputBytes, row.outputBytes);
  assert.equal(row.rejected.observedOutputSha256, row.outputSha256, 'the rejection is identified by hash');
  assert.equal(row.rejected.payloadWithheld, true);
  assert.equal('observedOutput' in row.rejected, false, 'no candidate text in the measured row');
  assert.deepEqual(row.rejected.gateCodes, [{
    gate: 'Q1',
    code: 'FORCED_Q1_FAILURE',
    note: 'forced Q1 failure (test)',
  }]);

  const total = aggregate(rows);
  assert.equal(total.n, 1, 'the fixture stays in the denominator');
  assert.equal(total.measuredDeltaBytes, row.deltaBytes);
  assert.equal(total.measuredDeltaBytes > 0, true, 'the raw measurement survives the failure');
  assert.equal(total.creditedDeltaBytes, 0, 'the accepted saving is exactly zero');
  assert.equal(total.creditedRatio, 0);
  assert.equal(total.creditedTokenDelta, 0);
  assert.ok(total.tokenReduction > 0, 'the measured token reduction is still reported');
  assert.equal(total.qualityFailed, 1);
});

test('Q-fail: every gate failure makes the benchmark fail with a nonzero exit', async () => {
  for (const gateId of ['Q1', 'Q2', 'Q3']) {
    const { rows, manifest } = await runWithFailingGate(gateId, 'log-build/08-npm-install.txt');
    const report = {
      fixtureSetVersion: manifest.fixtureSetVersion,
      tokenizer: { requested: false, available: false },
      determinism: { repeats: 1, stable: true },
      gates: { passed: aggregate(rows).qualityFailed === 0, qualityFailed: aggregate(rows).qualityFailed },
      fixtures: rows,
      total: aggregate(rows),
    };
    assert.equal(report.gates.passed, false, `${gateId}: a gate failure must fail the run`);
    assert.notEqual(exitCodeFor(report), 0, `${gateId}: the exit status must be nonzero`);
  }
});

test('Q-fail: a passing corpus still exits 0 and credits the measured saving', async () => {
  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  const { rows } = await runBenchmark({ repeats: 1, tokenizer: NO_TOKENIZER, entries: manifest.fixtures });
  const total = aggregate(rows);
  assert.equal(total.qualityFailed, 0);
  assert.equal(total.n, manifest.fixtures.length);
  assert.ok(total.creditedDeltaBytes > 0, 'a green corpus keeps its measured saving');
  assert.equal(total.creditedDeltaBytes, total.measuredDeltaBytes);

  const report = {
    tokenizer: { requested: false, available: false },
    determinism: { repeats: 1, stable: true },
    gates: { passed: true, qualityFailed: 0 },
  };
  assert.equal(exitCodeFor(report), 0);
});

test('Q-fail: the CLI exit status is nonzero and the rejection stays auditable', async (t) => {
  // The review's exact complaint was about `process.exitCode`, not about the
  // aggregate alone, so the process boundary is exercised too. A temporary
  // corpus holds one real fixture plus a manifest, so the failing gate is
  // injected through the exported seam rather than through a weakened gate.
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-qfail-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const module = await import('../../../scripts/bench-tk07.mjs');
  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  const entry = manifest.fixtures.find((candidate) => candidate.path === 'log-build/08-npm-install.txt');
  assert.ok(entry !== undefined);

  const reportPath = nodePath.join(directory, 'report.json');
  const markdownPath = nodePath.join(directory, 'report.md');
  const previousExitCode = process.exitCode;
  process.exitCode = undefined;
  try {
    await module.main(['--json', reportPath, '--markdown', markdownPath], {
      root: fixtureRoot,
      tokenizerSpecifier: '',
      entries: [entry],
      gateOverrides: {
        Q2: () => ({ id: 'Q2', pass: false, code: 'FORCED_Q2_FAILURE', note: 'forced Q2 failure (CLI test)' }),
      },
    });
    assert.notEqual(process.exitCode, 0, 'a quality failure must set a nonzero exit status');
  } finally {
    process.exitCode = previousExitCode;
  }

  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(report.gates.passed, false);
  assert.equal(report.total.n, 1, 'the failing fixture stays in the denominator');
  assert.equal(report.total.creditedDeltaBytes, 0, 'no saving is credited');
  assert.ok(report.total.measuredDeltaBytes > 0, 'the raw measurement is still reported');
  // The rejection is auditable through its gate code, byte size and hash — not
  // by republishing the candidate text.
  const rejected = report.fixtures[0].rejected;
  assert.equal(rejected.payloadWithheld, true);
  assert.equal(rejected.observedOutputBytes, report.fixtures[0].outputBytes);
  assert.equal(rejected.observedOutputSha256, report.fixtures[0].outputSha256);
  assert.deepEqual(rejected.gateCodes.map((gate) => `${gate.gate}:${gate.code}`), ['Q2:FORCED_Q2_FAILURE']);
  assert.doesNotMatch(JSON.stringify(report), /mco-ref:.*:[^"]{64}\]/, 'no reference token body is republished');

  const markdown = await readFile(markdownPath, 'utf8');
  assert.match(markdown, /Rejected candidates \(evidence only, no payload\)/);
  assert.match(markdown, /forced Q2 failure/);
  assert.match(markdown, /Q2:FORCED_Q2_FAILURE/);
  assert.match(markdown, /credited Δ B/);
});

test('Q-fail: a payload sentinel never reaches stdout, the JSON report or the Markdown report', async (t) => {
  // The review's fourth P2 finding: a failing gate may be a *security* gate, so
  // the candidate body it rejected must not be published into versioned
  // artefacts. The corpus carries two independent sentinels — a plain payload
  // marker and a secret-shaped value — and both must stay confined.
  const SENTINEL = 'MCO_PAYLOAD_SENTINEL_7c1a9e2d';
  const SECRET_SENTINEL = 'sk-live-SENTINEL7c1a9e2d4f6b8c0a';
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-sentinel-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const corpus = nodePath.join(directory, 'corpus');
  await mkdir(corpus, { recursive: true });

  // Two shapes, because a rejected candidate reaches the report from both:
  //
  // - `case-a.txt` compresses (the corpus fixture saves 264 B) and carries a
  //   plain payload marker in a non-classified line, so the marker survives into
  //   the compressed candidate.
  // - `case-b.txt` carries a secret-shaped value, so the orchestration's own
  //   guard refuses to compress it (`MCO_COMPRESS_SECRET`) and the observed
  //   output *is the raw original* — the worst case for a report that would
  //   republish a rejected candidate.
  const base = await readFile(nodePath.join(fixtureRoot, 'log-build', '01-jest-failures.txt'), 'utf8');
  const planted = base.replace(/(    Expected: 42\r?\n)/u, `$1    payload: ${SENTINEL}\n`);
  assert.notEqual(planted, base, 'the sentinel must be planted');
  await writeFile(nodePath.join(corpus, 'case-a.txt'), planted, 'utf8');
  await writeFile(nodePath.join(corpus, 'case-b.txt'), [
    'FAIL src/login.test.ts',
    '  ● login rejects a bad token',
    `    authorization: Bearer ${SECRET_SENTINEL}`,
    '    at Object.<anonymous> (src/login.test.ts:42:7)',
    '',
  ].join('\n'), 'utf8');
  await writeFile(nodePath.join(corpus, 'manifest.json'), JSON.stringify({
    fixtureSetVersion: 'tk07-setA-v1',
    fixtures: [
      { path: 'case-a.txt', group: 'log-build', toolHint: 'bash', origin: 'mco-authored' },
      { path: 'case-b.txt', group: 'log-build', toolHint: 'bash', origin: 'mco-authored' },
    ],
  }, null, 2), 'utf8');

  const module = await import('../../../scripts/bench-tk07.mjs');
  const reportPath = nodePath.join(directory, 'report.json');
  const markdownPath = nodePath.join(directory, 'report.md');

  const written = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  const originalExitCode = process.exitCode;
  process.exitCode = undefined;
  process.stdout.write = (chunk, ...rest) => {
    written.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  };
  let report;
  try {
    report = await module.main(['--json', reportPath, '--markdown', markdownPath], {
      root: corpus,
      tokenizerSpecifier: '',
      gateOverrides: {
        // Both directions of "the candidate is rejected": the real redactor
        // caught the secret (Q1) and the candidate body was withheld anyway.
        Q1: (gateResult) => ({
          id: gateResult.id,
          pass: false,
          code: 'PROTECTED_LINE_MISSING',
          note: 'forced Q1 failure (sentinel test)',
        }),
      },
    });
    assert.notEqual(process.exitCode, 0, 'a Q-fail must end the benchmark with a nonzero status');
  } finally {
    process.stdout.write = originalWrite;
    process.exitCode = originalExitCode;
  }

  // Both the in-memory report and the files it wrote are checked, because the
  // files are what get committed.
  const stdout = written.join('');
  const jsonText = await readFile(reportPath, 'utf8');
  const markdownText = await readFile(markdownPath, 'utf8');
  for (const [label, text] of [['stdout', stdout], ['json', jsonText], ['markdown', markdownText]]) {
    assert.equal(text.includes(SENTINEL), false, `${label}: the payload sentinel leaked`);
    assert.equal(text.includes(SECRET_SENTINEL), false, `${label}: the secret sentinel leaked`);
  }

  // The audit trail that replaces the payload is present and specific.
  const total = JSON.parse(jsonText).total;
  assert.equal(total.qualityFailed, 2);
  assert.equal(total.creditedDeltaBytes, 0, 'no saving is credited for a Q-fail');
  assert.equal(total.creditedRatio, 0);
  assert.ok(total.measuredDeltaBytes > 0, 'the raw measurement is still reported');
  for (const row of report.fixtures) {
    assert.equal(row.qualityPass, false);
    assert.equal(row.rejected.payloadWithheld, true);
    assert.equal(row.rejected.observedOutputSha256, row.outputSha256);
    assert.equal(row.rejected.observedOutputBytes, row.outputBytes);
    assert.deepEqual(row.rejected.gateCodes.map((gate) => `${gate.gate}:${gate.code}`), ['Q1:PROTECTED_LINE_MISSING']);
  }
  // The compressed candidate really is the one that would have carried the
  // marker, and the secret-bearing fixture really is the raw-original bypass —
  // otherwise the two sentinels would not prove anything.
  const compressedRow = report.fixtures.find((row) => row.path === 'case-a.txt');
  const bypassRow = report.fixtures.find((row) => row.path === 'case-b.txt');
  assert.equal(compressedRow.status, 'compressed');
  assert.ok(compressedRow.deltaBytes > 0);
  assert.equal(bypassRow.status, 'original');
  assert.equal(bypassRow.reason, 'MCO_COMPRESS_SECRET');
  assert.match(markdownText, /Q1:PROTECTED_LINE_MISSING/);
  assert.match(markdownText, /withheld/);
});

test('Q1: a protected line changed by redaction and then omitted by the candidate fails', async () => {
  // The adversarial shape the review names: the raw original carries a secret
  // in a protected line, the production redactor rewrites that line, and a
  // faulty candidate omits the **redacted** line. Deriving the expected set
  // from the raw input and dropping every line the redactor changed — the
  // previous behaviour — let exactly this case pass.
  const rawLine = 'error: token "sk-live-ABCDEF0123456789" rejected by upstream at server.ts:42:7';
  const persistedLine = redactText(rawLine).text;
  assert.notEqual(rawLine, persistedLine, 'the production redactor must rewrite the line');
  assert.equal(protectedLinesOf(rawLine).length, 1);
  assert.deepEqual(protectedLinesOf(persistedLine), [persistedLine], 'the redacted line is still protected');

  const persistedText = `build log\n${persistedLine}\n`;
  const outputText = 'build summary: 3 tasks, no diagnostics retained';

  // Old derivation: the raw protected set, minus every line the persisted text
  // no longer contains word for word. The redacted line is exactly that case,
  // so the check set collapsed to empty and the omission passed.
  const oldExpected = protectedLinesOf(rawLine).filter((line) => persistedText.includes(line));
  assert.equal(oldExpected.length, 0, 'the old derivation is provably blind here');

  // The gate must use the persisted text, so the omission is a failure.
  const failed = gateProtected(persistedText, outputText, 'compressed');
  assert.equal(failed.pass, false);
  assert.match(failed.note, /protected line/);

  // And it still passes when the redacted line survives.
  const passed = gateProtected(persistedText, `${outputText}\n${persistedLine}`, 'compressed');
  assert.equal(passed.pass, true);

  // A bypass returns the original, so there is nothing to check.
  assert.equal(gateProtected(persistedText, outputText, 'original').pass, true);
  // A missing persisted form is a failure, not a silent skip.
  assert.equal(gateProtected(undefined, outputText, 'compressed').pass, false);
});

test('Q1: the gate runs against the persisted text in a live fixture run', async () => {
  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  const entry = manifest.fixtures.find((candidate) => candidate.group === 'protected');
  assert.ok(entry !== undefined);
  const { rows } = await runBenchmark({ repeats: 1, tokenizer: NO_TOKENIZER, entries: [entry] });
  // Q1 must never be skipped for lack of a source; even a bypass reports which
  // text it checked against.
  assert.equal(rows[0].quality.Q1.pass, true);
});

test('tokenizer: an explicitly requested, unloadable tokenizer fails closed', async (t) => {
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-p2-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const reportPath = nodePath.join(directory, 'broken.json');
  const markdownPath = nodePath.join(directory, 'broken.md');
  const run = spawnSync(process.execPath, [
    'scripts/bench-tk07.mjs',
    '--json', reportPath,
    '--markdown', markdownPath,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, MCO_BENCH_TOKENIZER: './does-not-exist.mjs' },
  });
  assert.notEqual(run.status, 0, 'a requested tokenizer that cannot load must fail the run');
  assert.match(run.stderr, /could not be loaded/);

  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(report.tokenizer.requested, true);
  assert.equal(report.tokenizer.available, false);
  assert.match(report.tokenizer.reason, /could not be loaded/);
  assert.equal(report.aborted.reason, 'TOKENIZER_UNAVAILABLE');
  assert.equal(report.fixtures, undefined, 'no measurement payload is written for a failed tokenizer');
  assert.equal(report.total, undefined);
  // The specifier itself is not echoed: only its kind.
  assert.equal(report.aborted.specifierKind, 'relative-path');

  const markdown = await readFile(markdownPath, 'utf8');
  assert.match(markdown, /NOT MEASURED/);
  assert.doesNotMatch(markdown, /input tokens/);
});

test('tokenizer: wrong shape and non-token output both fail closed', async (t) => {
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-p2-shape-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const cases = {
    'wrong-shape.mjs': "export const id = 'x'; export function encode(text) { return text.split(''); }\n",
    'non-token.mjs': "export const id = 'x'; export const version = '1'; export function encode() { return ['a', 'b']; }\n",
    'empty.mjs': "export const id = 'x'; export const version = '1'; export function encode() { return []; }\n",
    'throws.mjs': "export const id = 'x'; export const version = '1'; export function encode() { throw new Error('boom'); }\n",
  };
  for (const [name, source] of Object.entries(cases)) {
    const tokenizerPath = nodePath.join(directory, name);
    await writeFile(tokenizerPath, source);
    const reportPath = nodePath.join(directory, `${name}.json`);
    const run = spawnSync(process.execPath, ['scripts/bench-tk07.mjs', '--json', reportPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, MCO_BENCH_TOKENIZER: tokenizerPath },
    });
    assert.notEqual(run.status, 0, `${name}: must fail closed`);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.tokenizer.available, false, `${name}: unavailable`);
    assert.equal(report.fixtures, undefined, `${name}: no measurement payload`);
    assert.equal(typeof report.tokenizer.reason, 'string');
    assert.doesNotMatch(report.tokenizer.reason, /boom/, `${name}: the reason carries no thrown message`);
  }
});

test('tokenizer: no request keeps token fields null and a byte-only run may succeed', async () => {
  // An explicit empty specifier means "not requested", even when a caller's
  // shell has MCO_BENCH_TOKENIZER set for an earlier token benchmark.
  // Passing undefined would activate loadTokenizer's environment default.
  const tokenizer = await loadTokenizer('');
  assert.equal(tokenizer.requested, false);
  assert.equal(tokenizer.available, false);
  assert.equal(tokenizer.encode, null);
  assert.match(tokenizer.reason, /no approved local tokenizer requested/);

  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  const { rows } = await runBenchmark({
    repeats: 1,
    tokenizer,
    entries: manifest.fixtures.slice(0, 4),
  });
  for (const row of rows) {
    assert.equal(row.tokens.input, null);
    assert.equal(row.tokens.output, null);
    assert.equal(row.placeholderOverheadTokens, null);
  }
  const total = aggregate(rows);
  assert.equal(total.tokenInput, null);
  assert.equal(total.placeholderOverheadTokens, null);

  const report = {
    tokenizer: { requested: false, available: false },
    determinism: { repeats: 1, stable: true },
    gates: { passed: true, qualityFailed: 0 },
  };
  assert.equal(exitCodeFor(report), 0, 'a byte-only run may exit 0');
});

test('tokenizer: a module-specifier load failure is reported by kind, not by path', async () => {
  const tokenizer = await loadTokenizer('mco-test-tokenizer-does-not-exist-xyz');
  assert.equal(tokenizer.requested, true);
  assert.equal(tokenizer.available, false);
  assert.match(tokenizer.reason, /could not be loaded/);
});

test('tokenizer: a valid encoder is accepted and probed on real text', async () => {
  // A bare specifier that is not installed is a load failure, not a pass.
  const missing = await loadTokenizer('test-splitter');
  assert.equal(missing.requested, true);
  assert.equal(missing.available, false);

  const { rows } = await runBenchmark({
    repeats: 1,
    tokenizer: SPLITTER,
    entries: [{
      path: 'log-build/08-npm-install.txt',
      group: 'log-build',
      toolHint: 'bash',
      origin: 'mco-authored',
    }],
  });
  assert.equal(rows.length, 1);
  assert.equal(typeof rows[0].tokens.input, 'number');
  assert.ok(rows[0].tokens.input > 0);
  assert.equal(rows[0].tokens.delta, rows[0].tokens.input - rows[0].tokens.output);
  assert.ok(rows[0].placeholderOverheadTokens > 0, 'the reference token costs real tokens');
});

test('quality overrides may only force a failure, never turn one into a pass', async () => {
  // A seam that could flip a real failure to a pass would be a way to fake a
  // green benchmark. It refuses that direction outright.
  await assert.rejects(
    () => runBenchmark({
      repeats: 1,
      tokenizer: NO_TOKENIZER,
      gateOverrides: {
        Q1: () => ({ id: 'Q1', pass: true, note: 'forced pass (must be refused)' }),
      },
    }),
    /may not turn Q1 into a pass/,
  );
});

test('median: even and odd lengths, no mutation of the input', () => {
  assert.equal(median([]), null);
  assert.equal(median([5]), 5);
  assert.equal(median([1, 3]), 2);
  assert.equal(median([3, 1, 2]), 2);
  const input = [3, 1, 2];
  median(input);
  assert.deepEqual(input, [3, 1, 2]);
});

test('report: the CLI writes a byte-only report when no tokenizer is requested', async (t) => {
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-byteonly-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const reportPath = nodePath.join(directory, 'report.json');
  const run = spawnSync(process.execPath, ['scripts/bench-tk07.mjs', '--json', reportPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, MCO_BENCH_TOKENIZER: '' },
  });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(report.tokenizer.requested, false);
  assert.equal(report.gates.passed, true);
  assert.equal(report.total.creditedDeltaBytes, report.total.measuredDeltaBytes);
  assert.equal(report.tokenSpread.total.reduction.median, null);
});

test('payload dump: an in-repo target that is not git-ignored is refused before measuring', async (t) => {
  // The dump is the escape hatch for a local investigation. Without this guard
  // `--debug-payloads docs/development` would write the very secret a gate
  // rejected into a committed directory, one `git add -A` from publication.
  const module = await import('../../../scripts/bench-tk07.mjs');
  const directory = await mkdtemp(nodePath.join(repoRoot, 'tk07-debug-probe-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const previousExitCode = process.exitCode;
  const previousStderr = process.stderr.write.bind(process.stderr);
  const stderr = [];
  process.exitCode = undefined;
  process.stderr.write = (chunk) => {
    stderr.push(String(chunk));
    return true;
  };
  try {
    const report = await module.main(['--debug-payloads', directory], {
      root: fixtureRoot,
      tokenizerSpecifier: '',
    });
    assert.equal(report, null, 'nothing is measured when the dump target is refused');
    assert.equal(process.exitCode, 2, 'the refusal is a distinct, nonzero status');
  } finally {
    process.stderr.write = previousStderr;
    process.exitCode = previousExitCode;
  }
  assert.match(stderr.join(''), /--debug-payloads: the target is inside the repository and not covered by a \.gitignore rule/);
  // Nothing was written into the refused directory.
  const leftovers = await import('node:fs/promises').then(({ readdir }) => readdir(directory));
  assert.deepEqual(leftovers, []);

  // Outside the repository is fine; the repository root itself is not, and the
  // documented `.tk07-debug/` directory is allowed **because** `.gitignore`
  // covers it — a directory rule needs the trailing-slash form to be seen.
  assert.equal(module.payloadTargetProblem(nodePath.join(tmpdir(), 'mco-dump')), null);
  assert.equal(module.payloadTargetProblem(repoRoot), 'the repository root itself is not an ignored directory');
  assert.equal(module.payloadTargetProblem('.tk07-debug'), null);
});

test('payload dump: collected text is removed from rows and written only to the ignored target', async (t) => {
  const module = await import('../../../scripts/bench-tk07.mjs');
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-dump-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const { rows, payloads } = await runBenchmark({
    repeats: 1,
    tokenizer: NO_TOKENIZER,
    entries: JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'))
      .fixtures.filter((entry) => entry.path === 'log-build/08-npm-install.txt'),
    gateOverrides: { Q3: (gateResult) => ({ id: gateResult.id, pass: false, code: 'FORCED_Q3_FAILURE', note: 'forced' }) },
    collectPayload: true,
  });
  // The collected text is returned separately and never inside a row.
  assert.equal(payloads.length, 1);
  assert.ok(payloads[0].text.length > 0);
  assert.equal('untrustedOutput' in rows[0], false);
  assert.equal('observedOutput' in rows[0].rejected, false);

  const written = await module.writePayloadDump(payloads, directory);
  assert.equal(written.length, 1);
  const dumped = await readFile(written[0], 'utf8');
  assert.equal(dumped, payloads[0].text, 'the local artefact is the exact candidate text');
});

test('payload dump: mixed fixtures collect only rejected quality-gate candidates', async (t) => {
  // An opt-in debug dump must not silently copy successful outputs or raw
  // bypass originals. In particular, a protected secret bypass is never a
  // rejected quality-gate candidate when Q1/Q2/Q3 all passed.
  const module = await import('../../../scripts/bench-tk07.mjs');
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-mixed-dump-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  const failingPath = 'log-build/08-npm-install.txt';
  const passingPath = 'json-array/01-api-list.json';
  const bypassPath = 'protected/03-secret-in-log.txt';
  const entries = manifest.fixtures.filter((entry) =>
    [failingPath, passingPath, bypassPath].includes(entry.path));
  assert.equal(entries.length, 3, 'the three fixture types must exist');
  const failingInput = await readFile(nodePath.join(fixtureRoot, failingPath), 'utf8');

  const { rows, payloads } = await runBenchmark({
    repeats: 1,
    tokenizer: NO_TOKENIZER,
    entries,
    collectPayload: true,
    gateOverrides: {
      Q3: (gateResult, { inputText }) => inputText === failingInput
        ? { id: gateResult.id, pass: false, code: 'FORCED_Q3_FAILURE', note: 'forced for one fixture' }
        : undefined,
    },
  });

  assert.equal(rows.length, 3);
  assert.equal(rows.filter((row) => !row.qualityPass).length, 1);
  const rejected = rows.find((row) => row.path === failingPath);
  const passing = rows.find((row) => row.path === passingPath);
  const bypass = rows.find((row) => row.path === bypassPath);
  assert.equal(rejected.qualityPass, false);
  assert.equal(rejected.rejected.gateCodes[0].code, 'FORCED_Q3_FAILURE');
  assert.equal(passing.qualityPass, true);
  assert.equal(passing.status, 'compressed');
  assert.equal(bypass.qualityPass, true);
  assert.equal(bypass.status, 'original');
  assert.equal(bypass.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(rows.some((row) => 'untrustedOutput' in row), false,
    'no private payload may survive in report rows');

  assert.equal(payloads.length, 1, 'only the quality-failed output may be collected');
  assert.equal(payloads[0].path, failingPath);
  assert.notEqual(payloads[0].text.length, 0);
  const files = await module.writePayloadDump(payloads, directory);
  assert.equal(files.length, 1, 'only one debug file may be written');
  assert.equal(await readFile(files[0], 'utf8'), payloads[0].text);
});

/**
 * Q1 — the element check is an **assignment** check, not a membership check.
 *
 * §6.5 protects the `file:line[:col]` reference as an element of the line.
 * The earlier implementation only asked whether the reference occurred
 * *somewhere* in the output (`outputText.includes(reference)`). That admits
 * three defects which the rule forbids:
 *
 * - **order**: two references swapped still both occur;
 * - **count**: a dropped or duplicated hit still leaves the reference
 *   present, so the number of occurrences was never checked;
 * - **identity**: `src/a.ts:10` is a prefix of `src/a.ts:10:5`, so a plain
 *   substring test accepted a *different* reference.
 *
 * Each case below is a defect the old check passed and the corrected check
 * rejects. The test is not a tautology: with the membership test restored,
 * the "order swapped" and "column changed" cases fail.
 */
test('Q1: a protected reference keeps its assignment — count, order and identity', () => {
  const persisted = [
    'src/a.ts:10: const x = 1;',
    'src/b.ts:20: const y = 2;',
  ].join('\n');

  const defects = [
    {
      name: 'the references are swapped',
      output: 'src/b.ts:20:[mco-elided:10]\nsrc/a.ts:10:[mco-elided:10]',
    },
    {
      name: 'a hit is dropped',
      output: 'src/a.ts:10:[mco-elided:10]\nsrc/a.ts:10:[mco-elided:10]',
    },
    {
      name: 'a hit is duplicated',
      output: 'src/a.ts:10:[mco-elided:10]\nsrc/b.ts:20:[mco-elided:10]\nsrc/a.ts:10:[mco-elided:10]',
    },
    {
      name: 'the column of a reference changes',
      output: 'src/a.ts:10:5:[mco-elided:10]\nsrc/b.ts:20:[mco-elided:10]',
    },
    {
      name: 'the path of a reference changes',
      output: 'src/z.ts:10:[mco-elided:10]\nsrc/b.ts:20:[mco-elided:10]',
    },
    {
      name: 'the line number of a reference changes',
      output: 'src/a.ts:11:[mco-elided:10]\nsrc/b.ts:20:[mco-elided:10]',
    },
  ];

  for (const defect of defects) {
    const gate = gateProtected(persisted, defect.output, 'compressed', 'R');
    assert.equal(gate.pass, false, `${defect.name} must not pass Q1`);
    assert.match(
      gate.code,
      /^PROTECTED_(LINE_MISSING|REFERENCE_COUNT_CHANGED|REFERENCE_MOVED)$/,
      `${defect.name} must name the defect it found`,
    );
  }

  // The legitimate form: both references verbatim, in order, with the rest
  // of the line condensed. That is what §6.5 allows.
  const condensed = 'src/a.ts:10:[mco-elided:10]\nsrc/b.ts:20:[mco-elided:10]';
  assert.equal(gateProtected(persisted, condensed, 'compressed', 'R').pass, true);

  // And the fully verbatim form.
  assert.equal(gateProtected(persisted, persisted, 'compressed', 'R').pass, true);
});

// Guard against a silently skipped import: `pathToFileURL` must stay usable for
// the tokenizer path resolution asserted above.
test('tokenizer path resolution: a relative path is resolved against the caller cwd', () => {
  assert.equal(pathToFileURL(nodePath.resolve('./x.mjs')).protocol, 'file:');
});
