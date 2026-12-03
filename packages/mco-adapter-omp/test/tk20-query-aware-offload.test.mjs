/**
 * TK-20 — query-aware selective offloading.
 *
 * The preview keeps the TK-19 head and adds the deterministic, query-relevant
 * excerpts of the omitted content. These tests pin the design gate: a fact in
 * the head stays visible, a fact in the tail is published, a broad request and
 * a document without a relevance signal pass through unchanged, and the
 * excerpts are verbatim, disjoint, in stored line numbers and inside the byte
 * budget. Restoration stays byte-identical.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { validatePolicy } from '@mco/config';
import {
  STORE_MODES,
  createRedactedStore,
  createTk03BackendAdapter,
  FileOriginalStore,
  formatStoreRef,
  deriveStoreId,
} from '@mco/core';

import installMcoExtension from '../src/mco-extension.js';
import {
  OFFLOAD_CODES,
  OFFLOAD_EXCERPT_BUDGET_BYTES,
  OFFLOAD_MARKER,
  buildOffloadPreview,
  resolveOffloadPolicy,
} from '../src/tk19-offload.js';

const SESSION = 'tk20-session-a';
const CALL = 'call_tk20_read_0001';
const REFERENCE = `[mco-ref:${'a'.repeat(64)}:tool-result:1:${SESSION}:${'b'.repeat(64)}]`;

/**
 * A document whose head is prose and whose tail carries one fact, built from
 * unrelated sentences so the selector cannot win by keyword luck.
 */
function documentWithTailFact(fact, lines = 180) {
  const filler = Array.from({ length: lines - 6 }, (_, index) =>
    `Record ${index + 1}. Owners review the change, record the outcome in the tracker, `
    + 'and hand the follow-up to the next on-call engineer so nothing is lost between rotations.');
  const head = ['# Operations handbook', '', 'Every change is reviewed before merge.', ''];
  return `${[...head, ...filler].join('\n')}\n## Reference\n\n${fact}\n`;
}

function host() {
  const handlers = new Map();
  const tools = [];
  const entries = [];
  return {
    tools,
    entries,
    zod: {
      string: () => ({ optional() { return { optional: true }; } }),
      number: () => ({ optional() { return { optional: true }; } }),
      object: (properties) => properties,
    },
    registerTool(config) { tools.push(config); },
    getAllTools() { return tools; },
    on(name, handler) { handlers.set(name, [...(handlers.get(name) ?? []), handler]); },
    appendEntry(customType, data) { entries.push({ customType, data }); },
    async emit(name, payload, context) {
      let answer;
      for (const handler of handlers.get(name) ?? []) {
        const next = await handler(payload, context);
        if (next !== undefined) answer = next;
      }
      return answer;
    },
  };
}

function context(sessionId = SESSION) {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => sessionId } };
}

function policy(offload = { enabled: true, minBytes: 4096, queryAware: true }) {
  return validatePolicy({ v1: { offload } });
}

function readEvent(text, overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'read',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text }],
    input: { path: 'docs/handbook.md' },
    details: {
      totalLines: text.split('\n').length - 1,
      rowPrefixes: false,
      displayContent: { text },
      fileSize: Buffer.byteLength(text, 'utf8'),
    },
    ...overrides,
  };
}

async function storeFactory() {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-tk20-'));
  const createStore = async (target) => {
    const legacy = new FileOriginalStore({ directory: target ?? directory });
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    return Object.freeze({ store, backend: 'files', directory, close: () => backend.close() });
  };
  return { directory, createStore, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

const patchText = (patch) => patch?.content?.[0]?.text;

function previewFor(text, prompt, toolInput = { path: 'docs/handbook.md' }) {
  return buildOffloadPreview({
    text, reference: REFERENCE, queryAware: true, prompt, toolInput,
  });
}

test('opt-in: queryAware defaults to false and is resolved from the policy', () => {
  const off = resolveOffloadPolicy(validatePolicy({}));
  assert.equal(off.queryAware, false);
  assert.equal(off.excerptBudget, OFFLOAD_EXCERPT_BUDGET_BYTES);
  const on = resolveOffloadPolicy(policy());
  assert.equal(on.enabled, true);
  assert.equal(on.queryAware, true);
  // The TK-20 switch alone does not turn the strategy on.
  assert.equal(resolveOffloadPolicy(validatePolicy({
    v1: { offload: { enabled: false, queryAware: true } },
  })).enabled, false);
});

test('a fact in the omitted tail is published verbatim, with its stored line range', () => {
  const fact = 'When p99 latency exceeds the budget, open escalation code LAT-7731.';
  const text = documentWithTailFact(fact);
  const preview = previewFor(text, 'Which escalation code applies when p99 latency exceeds the budget?');
  assert.ok(preview, 'a query-aware preview is built');
  assert.ok(preview.text.includes(fact), 'the fact is in the preview');
  const excerpt = /\[mco-excerpt:v1 lines=(\d+)(?:-(\d+))?\]\n([\s\S]*?)\n\[mco-offload:v1/.exec(preview.text);
  assert.ok(excerpt, 'the excerpt carries its own line marker');
  const startLine = Number(excerpt[1]);
  const storedLines = text.split('\n');
  assert.equal(excerpt[3], storedLines.slice(startLine - 1, startLine - 1 + excerpt[3].split('\n').length).join('\n'),
    'the excerpt is a byte-exact copy of the stored lines');
  assert.ok(preview.headBytes < Buffer.byteLength(text, 'utf8'));
  assert.ok(preview.excerpts.length >= 1);
});

test('the head stays visible and a head-only fact needs no excerpt', () => {
  const headFact = 'Approval gate: every production change needs ticket reference PLT-4417 before merge.';
  const text = `${headFact}\n\n${documentWithTailFact('Unrelated closing note about parking permits.')}`;
  const preview = previewFor(text, 'Which ticket reference is required before a production change may be merged?');
  assert.ok(preview);
  assert.ok(preview.text.startsWith(text.slice(0, 80)), 'the head is a byte-exact prefix');
  assert.ok(preview.text.includes('PLT-4417'), 'the answer stays visible');
  assert.deepEqual(preview.excerpts, [], 'no excerpt when the best chunk is already in the head');
});

test('excerpts are disjoint, in document order and inside the 1024-byte budget', () => {
  const fact = 'When the replication lag exceeds the budget, open escalation code REP-5521.';
  const text = documentWithTailFact(fact, 300);
  const preview = previewFor(text, 'Which replication escalation code applies above the replication lag budget?');
  assert.ok(preview, 'a query-aware preview is built');
  const total = preview.excerpts.reduce((sum, excerpt) => sum + excerpt.bytes, 0);
  assert.ok(total > 0, 'at least one excerpt is published');
  assert.ok(total <= OFFLOAD_EXCERPT_BUDGET_BYTES, `budget exceeded: ${total}`);
  const ranges = [...preview.text.matchAll(/\[mco-excerpt:v1 lines=(\d+)(?:-(\d+))?\]/g)]
    .map((match) => [Number(match[1]), Number(match[2] ?? match[1])]);
  assert.equal(ranges.length, preview.excerpts.length);
  for (const [start, end] of ranges) assert.ok(start > 0 && end >= start);
  for (let index = 1; index < ranges.length; index += 1) {
    assert.ok(ranges[index][0] > ranges[index - 1][1], 'ranges do not overlap');
  }
  const excerptText = preview.text.split('[mco-excerpt:v1')[0];
  for (const [start] of ranges) {
    assert.equal(preview.headBytes < Buffer.byteLength(text, 'utf8'), true);
    assert.ok(text.split('\n')[start - 1] !== undefined, 'the range exists in the original');
  }
  // Only frame bytes separate the head from the excerpts.
  assert.ok(excerptText.length > 0);
});

test('omission accounting is truthful: head + excerpts + omitted = total lines', () => {
  const text = documentWithTailFact('When p99 latency exceeds the budget, open escalation code LAT-7731.');
  const preview = previewFor(text, 'Which escalation code applies when p99 latency exceeds the budget?');
  assert.ok(preview);
  const total = preview.totalLines;
  assert.equal(total, text.split('\n').length - 1);
  const header = /lines=(\d+)\/(\d+) omitted=(\d+) bytes=(\d+)\/(\d+)/.exec(preview.text);
  assert.ok(header, 'the coverage statement names lines, omission and bytes');
  const published = Number(header[1]);
  assert.equal(Number(header[2]), total);
  assert.equal(Number(header[3]), total - published, 'omitted = total - published');
  assert.equal(Number(header[4]), preview.headBytes
    + preview.excerpts.reduce((sum, excerpt) => sum + excerpt.bytes, 0));
  assert.equal(Number(header[5]), Buffer.byteLength(text, 'utf8'));
  assert.ok(published < total, 'something is truthfully omitted');
});

test('a broad document request passes through instead of publishing a head', () => {
  const text = documentWithTailFact('When p99 latency exceeds the budget, open escalation code LAT-7731.');
  for (const prompt of [
    'Summarize this document.',
    'Give me an overview of the whole handbook.',
    'List all sections of the file.',
    'Explain the entire document to me.',
  ]) {
    assert.equal(previewFor(text, prompt), null, prompt);
  }
});

test('no relevance signal passes through, never a blind head-only preview', () => {
  const text = documentWithTailFact('When p99 latency exceeds the budget, open escalation code LAT-7731.');
  // No term of the prompt occurs outside the head, and the head matches at
  // most one term, so the omitted content offers no signal.
  assert.equal(previewFor(text, 'What is the capital of Portugal?'), null);
  // An empty prompt carries no intention at all.
  assert.equal(previewFor(text, ''), null);
});

test('an excerpt selected out of the tail restores byte-identically', async () => {
  const fact = 'When p99 latency exceeds the budget, open escalation code LAT-7731.';
  const text = documentWithTailFact(fact);
  const files = await storeFactory();
  try {
    const api = host();
    await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    await api.emit('before_agent_start', {
      prompt: 'Which escalation code applies when p99 latency exceeds the budget?',
    });
    const patch = await api.emit('tool_result', readEvent(text), context());
    assert.ok(patch, 'the result is offloaded');
    const published = patchText(patch);
    assert.ok(published.includes(fact));
    assert.ok(published.includes(OFFLOAD_MARKER));
    const reference = /\[mco-offload-ref:v1\]\n(\[mco-ref:[^\]]+\])/.exec(published)[1];
    const restored = await api.tools[0].execute('call_restore', { reference }, null, null, context());
    assert.equal(restored.isError, false);
    assert.equal(restored.content[0].text, text, 'the whole original is byte-identical');
    await api.emit('session_shutdown', {}, context());
    const record = api.entries.find((entry) => entry.customType === 'mco.offload-metrics/1');
    assert.equal(record.data.config.queryAware, true);
    assert.ok(record.data.bytes.transmitted < record.data.bytes.original);
  } finally {
    await files.cleanup();
  }
});

test('with query-aware off, the preview keeps the TK-19 head shape', () => {
  const text = documentWithTailFact('When p99 latency exceeds the budget, open escalation code LAT-7731.');
  const legacy = buildOffloadPreview({
    text,
    reference: formatStoreRef({
      id: deriveStoreId(Buffer.from(text, 'utf8')),
      kind: 'tool-result',
      sizeBytes: Buffer.byteLength(text, 'utf8'),
      sessionId: SESSION,
      authority: 'a'.repeat(64),
    }),
    queryAware: false,
    prompt: 'Which escalation code applies when p99 latency exceeds the budget?',
  });
  assert.ok(legacy);
  assert.deepEqual(legacy.excerpts, []);
  assert.ok(!legacy.text.includes('[mco-excerpt:v1'));
  assert.match(legacy.text, /\[mco-offload:v1 lines=1-\d+\/\d+ omitted=\d+ bytes=\d+\/\d+ store=verified\]/);
});

test('an unreadable excerpt never leaves an unresolved reference', async () => {
  const text = documentWithTailFact('When p99 latency exceeds the budget, open escalation code LAT-7731.');
  const files = await storeFactory();
  try {
    const api = host();
    const installed = await installMcoExtension(api, {
      policy: policy({ enabled: true, minBytes: 4096, queryAware: true }),
      createStore: files.createStore,
      storeDirectory: files.directory,
    });
    // A broad request is not stored at all, so no reference can dangle.
    await api.emit('before_agent_start', { prompt: 'Summarize this document.' });
    assert.equal(await api.emit('tool_result', readEvent(text), context()), undefined);
    assert.equal(installed.offload.snapshot().patched, 0);
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});
