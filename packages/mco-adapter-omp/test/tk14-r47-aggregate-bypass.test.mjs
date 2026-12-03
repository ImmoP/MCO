/**
 * TK-14/R47 — the **targeted security fix** after R46.
 *
 * ## What is pinned here
 *
 * When the task aggregation is enabled but **no safe aggregate** can be
 * published, MCO must not make the answer worse. The V1 excerpt path is
 * **not** consulted in that mode: a V1 frame carries a reference to a stored
 * original the aggregate path deliberately avoided writing, and it answers a
 * *different* question than the task asked. The original passes through
 * byte-identical instead.
 *
 * The tests cover:
 *
 * 1. the **positive** case — a valid prompt and a valid table still publish
 *    the 233-byte aggregate with 180 records and a sum of 365;
 * 2. the **bypass** cases — a missing or invalid prompt, an invalid table
 *    and a result below the window all leave the original byte-identical,
 *    publish no reference, and write nothing to the store;
 * 3. the **no-compression** case — a small tool output is not compressed;
 * 4. the **productive store** — it is never touched;
 * 5. the **diagnostic artefact** — the counters and the bypass reasons
 *    survive the purge, and carry no content.
 *
 * Everything here is offline and deterministic. No provider request is made.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { validatePolicy } from '@mco/config';
import { defaultOriginalStoreDirectory } from '@mco/core';
import { fixtureText, R44_EXPECTED_ERROR_TOTAL, R44_TASK } from '../../../scripts/tk14-r44-fixture.mjs';
import { AGGREGATE_CODES, AGGREGATE_MARKER } from '../src/tk14-task-aggregate.js';
import {
  AGGREGATE_DIAGNOSTIC_CODES,
  AGGREGATE_DIAGNOSTIC_SCHEMA,
} from '../src/tk14-aggregate-diagnostic.js';
import { installLocalBeta } from '../src/tk14-local-beta-entry.js';
import { resetV1RuntimeSwitch } from '../src/tk14-v1-runtime-switch.js';

const SESSION = 'tk47-bypass-session';
const CALL = 'call_tk47_bypass';

const AGGREGATE_POLICY = validatePolicy({
  v1: { enabled: true, mode: 'local-beta', aggregate: { enabled: true } },
});

function fakeApi() {
  const handlers = new Map();
  const tools = [];
  return {
    handlers,
    tools,
    zod: {
      string: () => ({ optional() { return { optional: true }; } }),
      number: () => ({ optional() { return { optional: true }; } }),
      object: (properties) => properties,
    },
    registerTool(config) { tools.push(config); },
    on(event, handler) { handlers.set(event, handler); },
    getAllTools() { return tools; },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      return handler === undefined ? undefined : handler(payload, ctx);
    },
  };
}

function context(sessionId = SESSION) {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => sessionId } };
}

function toolEvent(text) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text }],
    details: {
      wallTimeNoticeEmitted: false, timeoutSeconds: 120, wallTimeMs: 12, trace: {},
    },
    input: { command: 'cat metrics.txt' },
  };
}

function storedOriginals(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => name.endsWith('.json') && !name.startsWith('.'));
}

/**
 * Installs a beta on a throw-away store and returns it together with the
 * API stub and the root, so the caller can clean up.
 */
async function withBeta(run, { options = {} } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r47-'));
  try {
    const api = fakeApi();
    const beta = await installLocalBeta(api, {
      policy: AGGREGATE_POLICY,
      storeDirectory: path.join(root, 'store'),
      ...options,
    });
    try {
      return await run({ api, beta, root });
    } finally {
      beta.dispose();
      resetV1RuntimeSwitch();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * The store's **session originals** — the entries the store holds for a
 * session. The store's own journal is infrastructure and is not one.
 */
function sessionOriginals(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => {
    if (!name.endsWith('.json') || name.startsWith('.')) return false;
    const raw = readFileSync(path.join(directory, name), 'utf8');
    return /"kind":"(?!store-journal)[^"]+"/.test(raw);
  });
}

// --------------------------------------------------------------- the positive

test('R47/1: a valid prompt and a valid table still publish the 233-byte aggregate', async () => {
  await withBeta(async ({ api, beta }) => {
    await api.emit('session_start', {}, context());
    await api.emit('before_agent_start', { prompt: R44_TASK.prompt }, context());
    const patch = await api.emit('tool_result', toolEvent(fixtureText()), context());

    assert.ok(patch, 'the aggregate must be published');
    assert.equal(patch.content.length, 1);
    assert.ok(patch.content[0].text.startsWith(AGGREGATE_MARKER));
    // The measured size of the R44 aggregate.
    assert.equal(Buffer.byteLength(patch.content[0].text, 'utf8'), 233);
    assert.match(patch.content[0].text, /Records: 180/);
    assert.match(patch.content[0].text, new RegExp(`Sum\\(ERRORS\\): ${R44_EXPECTED_ERROR_TOTAL}`));
    // No reference: the aggregate carries none, so nothing has to be restored.
    assert.doesNotMatch(patch.content[0].text, /\[mco-ref:/);
    assert.equal(beta.aggregateCounters.observed, 1);
    assert.equal(beta.aggregateCounters.aggregated, 1);
    assert.equal(beta.aggregateCounters.bypassed, 0);
    assert.equal(beta.counters.observed, 0, 'the V1 path was not asked');
  });
});

// ----------------------------------------------------------------- the bypass

/**
 * The shared proof of a bypass: the original is the answer, byte-identical,
 * and nothing was written.
 */
async function assertBypassed({ api, beta, prompt, text, reason }) {
  await api.emit('session_start', {}, context());
  if (prompt !== undefined) {
    await api.emit('before_agent_start', { prompt }, context());
  }
  const before = storedOriginals(beta.storeDirectory);
  const event = toolEvent(text);
  const originalBytes = Buffer.byteLength(text, 'utf8');
  const patch = await api.emit('tool_result', event, context());

  // `undefined` is OMP's native pass-through: the host's own tool result
  // stays byte-identical.
  assert.equal(patch, undefined, 'the original passes through unchanged');
  // The byte proof: the event the host holds is the event it sent, and the
  // text is the same string, byte for byte.
  assert.equal(event.content[0].text, text, 'the event text is unchanged');
  assert.equal(Buffer.byteLength(event.content[0].text, 'utf8'), originalBytes);
  // No reference anywhere: a V1 frame would have published one.
  assert.doesNotMatch(event.content[0].text, /\[mco-ref:/);
  assert.equal(beta.aggregateCounters.aggregated, 0, 'nothing was aggregated');
  assert.equal(beta.aggregateCounters.bypassed, 1);
  assert.equal(beta.aggregateCounters.reasons[reason], 1);
  // The bypass did **not** fall through to the V1 path — that is the fix.
  assert.equal(beta.counters.observed, 0, 'the V1 path was not asked');
  assert.equal(beta.counters.published, 0, 'nothing was published');
  assert.equal(beta.counters.restoreCalls, 0, 'nothing has to be restored');
  assert.deepEqual(storedOriginals(beta.storeDirectory), before, 'the store was not written');
  assert.deepEqual(sessionOriginals(beta.storeDirectory), [], 'no original was stored');
}

test('R47/2: a missing prompt leaves the original byte-identical and writes nothing', async () => {
  await withBeta(async ({ api, beta }) => {
    await assertBypassed({
      api,
      beta,
      text: fixtureText(),
      reason: AGGREGATE_CODES.BYPASS_NO_TASK,
    });
    assert.equal(
      existsSync(path.join(beta.storeDirectory, 'index.json')),
      false,
      'the store was not written at all',
    );
  });
});

test('R47/3: an invalid prompt leaves the original byte-identical and writes nothing', async () => {
  await withBeta(async ({ api, beta }) => {
    await assertBypassed({
      api,
      beta,
      prompt: 'Describe metrics.txt briefly.',
      text: fixtureText(),
      reason: AGGREGATE_CODES.BYPASS_NO_TASK,
    });
    assert.equal(
      existsSync(path.join(beta.storeDirectory, 'index.json')),
      false,
      'the store was not written at all',
    );
  });
});

test('R47/4: an invalid table leaves the original byte-identical', async () => {
  await withBeta(async ({ api, beta }) => {
    // A table whose summed column carries a decimal: the aggregate would be
    // a different number, so the whole result is refused.
    const lines = fixtureText().split('\n');
    const row = lines.findIndex((line) => line.startsWith('svc-001 '));
    assert.ok(row > 0, 'the fixture has a second row');
    // `svc-001  1001  1  0.1000  stable` → the ERRORS cell becomes `1.5`.
    lines[row] = lines[row].replace(/^(\S+\s+\S+\s+)(\d+)(\s+)/, '$1$2.5$3');
    const broken = lines.join('\n');
    await assertBypassed({
      api,
      beta,
      prompt: R44_TASK.prompt,
      text: broken,
      reason: AGGREGATE_CODES.BYPASS_UNSUPPORTED_TYPES,
    });
  });
});

test('R47/5: a result below the window is not compressed', async () => {
  await withBeta(async ({ api, beta }) => {
    const small = 'NAME  COUNT\nalpha  3\nbeta  4\n';
    await assertBypassed({
      api,
      beta,
      prompt: 'How many names are listed, and what is the total number of COUNT?',
      text: small,
      reason: AGGREGATE_CODES.BYPASS_TOO_SMALL,
    });
  });
});

// ------------------------------------------------------------- the isolation

test('R47/6: the productive store is never touched', async () => {
  const productive = defaultOriginalStoreDirectory();
  const before = existsSync(productive) ? statSync(productive).mtimeMs : null;

  await withBeta(async ({ api, beta }) => {
    await api.emit('session_start', {}, context());
    await api.emit('before_agent_start', { prompt: R44_TASK.prompt }, context());
    await api.emit('tool_result', toolEvent(fixtureText()), context());
    await api.emit('session_shutdown', {}, context());
    await beta.settled;

    // The beta's own store is a different directory. It holds the store's
    // own journal — infrastructure, not a session original — and **no**
    // original: the aggregate carried none.
    assert.notEqual(beta.storeDirectory, productive);
    assert.deepEqual(sessionOriginals(beta.storeDirectory), []);
  });

  const after = existsSync(productive) ? statSync(productive).mtimeMs : null;
  assert.equal(after, before, 'the productive store was not written');
});

// ------------------------------------------------------- the diagnostic artefact

test('R47/7: the diagnostic artefact survives the purge and carries no content', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r47-diag-'));
  try {
    const diagnosticPath = path.join(root, 'aggregate-diagnostic.json');
    const api = fakeApi();
    const beta = await installLocalBeta(api, {
      policy: AGGREGATE_POLICY,
      storeDirectory: path.join(root, 'store'),
      aggregateDiagnosticPath: diagnosticPath,
    });
    try {
      await api.emit('session_start', {}, context());
      // The first result has no task yet: it bypasses.
      await api.emit('tool_result', toolEvent(fixtureText()), context());
      // The second one has the task: it aggregates.
      await api.emit('before_agent_start', { prompt: R44_TASK.prompt }, context());
      await api.emit('tool_result', toolEvent(fixtureText()), context());
      await api.emit('session_shutdown', {}, context());
      await beta.settled;

      assert.equal(beta.diagnosticCode, AGGREGATE_DIAGNOSTIC_CODES.OK);
      assert.ok(beta.diagnosticBytes > 0);

      const artefact = JSON.parse(readFileSync(diagnosticPath, 'utf8'));
      assert.equal(artefact.schema, AGGREGATE_DIAGNOSTIC_SCHEMA);
      assert.equal(artefact.aggregate.observed, 2);
      assert.equal(artefact.aggregate.aggregated, 1);
      assert.equal(artefact.aggregate.bypassed, 1);
      assert.equal(artefact.aggregate.reasons[AGGREGATE_CODES.BYPASS_NO_TASK], 1);
      // The V1 path was never asked — the proof that the bypass did not
      // fall through.
      assert.equal(artefact.v1.observed, 0);

      // The artefact carries **no content**: no prompt, no table, no bytes
      // of the original, no reference.
      const raw = readFileSync(diagnosticPath, 'utf8');
      assert.doesNotMatch(raw, /\[mco-ref:/);
      assert.doesNotMatch(raw, /svc-\d/);
      assert.doesNotMatch(raw, /ERRORS/);
      assert.doesNotMatch(raw, /Describe|metrics\.txt/);
    } finally {
      beta.dispose();
      resetV1RuntimeSwitch();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R47/8: without a diagnostic path there is no artefact and no behaviour change', async () => {
  await withBeta(async ({ api, beta, root }) => {
    await api.emit('session_start', {}, context());
    await api.emit('before_agent_start', { prompt: R44_TASK.prompt }, context());
    await api.emit('tool_result', toolEvent(fixtureText()), context());
    await api.emit('session_shutdown', {}, context());
    await beta.settled;

    assert.equal(beta.diagnosticCode, AGGREGATE_DIAGNOSTIC_CODES.NO_PATH);
    assert.equal(beta.diagnosticBytes, 0);
    assert.deepEqual(readdirSync(root), ['store']);
  });
});
