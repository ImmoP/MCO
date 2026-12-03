/**
 * TK-19/E2E-01 — the reversible read offload: real host event shapes, the
 * patch boundary, store/restore, session isolation, failure pass-through and
 * the metrics ledger.
 *
 * The events are the shapes measured in the OMP 19.4.1 Windows corpus, not the
 * OMP 18 `details` shape the TK-11 gate required.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { validatePolicy } from '@mco/config';
import {
  STORE_MODES,
  createMemoryBackend,
  createRedactedStore,
  createTk03BackendAdapter,
  deriveStoreId,
  formatStoreRef,
} from '@mco/core';

import installMcoExtension from '../src/mco-extension.js';
import {
  OFFLOAD_CODES,
  OFFLOAD_MARKER,
  OFFLOAD_RESTORE_TOOL,
  buildOffloadPreview,
  hasOffloadAdvantage,
  inspectReadResult,
  patchOffloadResult,
  resolveOffloadPolicy,
} from '../src/tk19-offload.js';

const SESSION = 'tk19-session-a';
const SESSION_B = 'tk19-session-b';
const CALL = 'call_tk19_read_0001';

/** A large Markdown read result, as OMP 19.4.1 shapes it. */
function markdown(lines = 220) {
  return Array.from({ length: lines }, (_, index) =>
    `line ${index + 1}: the parser keeps this sentence because it is prose, not noise.`).join('\n') + '\n';
}

/** A read event with the measured OMP 19.4.1 `details` shape. */
function readEvent(text, overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'read',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text }],
    input: { path: 'docs/notes.md' },
    details: {
      totalLines: text.split('\n').length - 1,
      rowPrefixes: false,
      displayContent: { text },
      fileSize: Buffer.byteLength(text, 'utf8'),
      meta: { source: { type: 'path', value: 'docs/notes.md' } },
    },
    ...overrides,
  };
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

function policy(offload = { enabled: true, minBytes: 4096 }) {
  return validatePolicy({ v1: { offload } });
}

/** A store factory over the file backend in a temporary directory. */
async function storeFactory() {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-tk19-'));
  const { FileOriginalStore } = await import('@mco/core');
  const createStore = async (target) => {
    const legacy = new FileOriginalStore({ directory: target ?? directory });
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    return Object.freeze({ store, backend: 'files', directory, close: () => backend.close() });
  };
  return { directory, createStore, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

/** A patch whose content is the model-visible text. */
function patchText(patch) {
  return patch?.content?.[0]?.text;
}

test('a large read result is offloaded, its reference resolves, and restore is byte-identical', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    const original = markdown();
    const patch = await api.emit('tool_result', readEvent(original), context());

    assert.ok(patch, 'a preview is published');
    const preview = patchText(patch);
    assert.ok(preview.length < original.length);
    assert.ok(preview.includes(OFFLOAD_MARKER), 'the preview is marked');
    assert.ok(preview.includes('omitted='), 'the omitted range is stated');
    // `details` keeps every measured field; only the duplicated text changes.
    assert.equal(patch.details.fileSize, Buffer.byteLength(original, 'utf8'));
    assert.equal(patch.details.rowPrefixes, false);
    assert.deepEqual(patch.details.meta, { source: { type: 'path', value: 'docs/notes.md' } });
    assert.equal(patch.details.displayContent.text, preview);
    assert.ok(Object.keys(patch.details).length >= 5, 'no host metadata is dropped');

    const reference = /\[mco-offload-ref:v1\]\n(\[mco-ref:[^\]]+\])/.exec(preview)?.[1];
    assert.ok(reference, 'the preview carries a canonical reference');

    const restored = await api.tools[0].execute('call_restore', { reference }, null, null, context());
    assert.equal(restored.isError, false);
    assert.equal(restored.content[0].text, original, 'restore returns the stored bytes');

    await api.emit('session_shutdown', {}, context());
    const record = api.entries.find((entry) => entry.customType === 'mco.offload-metrics/1');
    assert.ok(record, 'the offload metrics are written');
    assert.equal(record.data.schema, 'mco.offload-metrics/1');
    assert.equal(record.data.patches, 1);
    assert.equal(record.data.bytes.original, Buffer.byteLength(original, 'utf8'));
    assert.equal(record.data.bytes.transmitted, Buffer.byteLength(preview, 'utf8'));
    assert.ok(record.data.bytes.transmitted < record.data.bytes.original);
    assert.equal(record.data.observed.events, 1);
    assert.equal(record.data.observed.unique, 1);
    assert.equal(record.data.config.enabled, true);
  } finally {
    await files.cleanup();
  }
});

test('restoring a line range returns exactly those stored lines, and the preview states the omission', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    const original = markdown(400);
    const patch = await api.emit('tool_result', readEvent(original), context());
    const preview = patchText(patch);
    const shown = Number(/lines=1-(\d+)\//.exec(preview)?.[1]);
    const total = Number(/\/(\d+) omitted=/.exec(preview)?.[1]);
    assert.ok(shown > 0 && total === 400);
    const omitted = Number(/omitted=(\d+)/.exec(preview)?.[1]);
    assert.equal(omitted, total - shown);

    const reference = /\[mco-offload-ref:v1\]\n(\[mco-ref:[^\]]+\])/.exec(preview)[1];
    const ranged = await api.tools[0].execute(
      'call_range', { reference, startLine: shown + 1, endLine: total }, null, null, context(),
    );
    assert.equal(ranged.isError, false);
    const originalLines = original.split('\n').slice(shown, total);
    assert.equal(ranged.content[0].text, `${originalLines.join('\n')}\n`);
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('disabled offload never alters a result and registers nothing', async () => {
  const api = host();
  const installed = await installMcoExtension(api, { policy: policy({ enabled: false, minBytes: 4096 }) });
  assert.equal(installed.active, false);
  assert.equal(installed.offload.active, false);
  assert.equal(api.tools.length, 0, 'no restore tool without the strategy');
  const original = markdown();
  assert.equal(await api.emit('tool_result', readEvent(original), context()), undefined);
  assert.equal(api.entries.length, 0);
});

test('v1.enabled alone does not activate the offload, and its absence does not disable it', async () => {
  const files = await storeFactory();
  try {
    const legacy = validatePolicy({ v1: { enabled: true, offload: { enabled: false } } });
    assert.equal(resolveOffloadPolicy(legacy).enabled, false);
    assert.equal(resolveOffloadPolicy(legacy).legacyEnabled, true);

    const api = host();
    await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    assert.equal(resolveOffloadPolicy(policy()).legacyEnabled, false);
    assert.ok(await api.emit('tool_result', readEvent(markdown()), context()));
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('source files, host-truncated results, error results and tiny results pass through unchanged', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    const installed = await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    const cases = [
      [{ input: { path: 'src/parser.ts' } }, OFFLOAD_CODES.SOURCE_CODE],
      [{ details: { ...readEvent(markdown()).details, truncation: { truncated: true } } },
        OFFLOAD_CODES.HOST_TRUNCATED],
      [{ isError: true }, OFFLOAD_CODES.ERROR_RESULT],
      [{}, OFFLOAD_CODES.BELOW_MINIMUM_SIZE, 'short\n'],
      [{ toolName: 'bash', input: { command: 'ls' } }, OFFLOAD_CODES.TOOL_NOT_READ],
    ];
    for (const [overrides, code, text] of cases) {
      const event = readEvent(text ?? markdown(), overrides);
      assert.equal(await api.emit('tool_result', event, context()), undefined, code);
    }
    const snapshot = installed.offload.snapshot();
    for (const [, code] of cases) assert.ok(snapshot.rejections[code] >= 1, code);
    assert.equal(snapshot.patched, 0);
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('a prompt which asks for the whole file leaves the result untouched', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    const installed = await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    await api.emit('before_agent_start', { prompt: 'Show me the full content of that file, verbatim.' });
    assert.equal(await api.emit('tool_result', readEvent(markdown()), context()), undefined);
    assert.equal(installed.offload.snapshot().rejections[OFFLOAD_CODES.FULL_CONTENT_REQUESTED], 1);
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('unknown host metadata survives the patch, and an unknown details container is never guessed at', async () => {
  const original = markdown();
  const event = readEvent(original, {
    details: {
      ...readEvent(original).details,
      futureHostField: { nested: [1, 2, 3] },
      exitCode: 0,
    },
  });
  const preview = `x`.repeat(64) + `\n${OFFLOAD_MARKER} lines=1-2/220 omitted=218 bytes=64/1 store=verified]\n`
    + '[mco-offload-ref:v1]\n[mco-ref:' + 'a'.repeat(64) + ':tool-result:1:' + SESSION + ':'
    + 'b'.repeat(64) + ']\n';
  const patch = patchOffloadResult(event, preview);
  assert.ok(patch);
  assert.deepEqual(patch.details.futureHostField, { nested: [1, 2, 3] });
  assert.equal(patch.details.exitCode, 0);
  assert.equal(patch.details.displayContent.text, preview);

  // A `details` which is not a plain object cannot be patched field by field.
  assert.equal(patchOffloadResult({ ...event, details: new Map() }, preview), undefined);
  // A candidate without this strategy's marker is not this strategy's patch.
  assert.equal(patchOffloadResult(event, 'plain text'), undefined);
  // A candidate which is not smaller is refused.
  assert.equal(patchOffloadResult(readEvent('short'), preview), undefined);
});

test('a secret in the result is never stored or published, and the original passes through', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    const installed = await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    const secret = 'sk-live-AAAABBBBCCCCDDDDEEEEFFFF00001111';
    const text = `${markdown()}\nexport const token = '${secret}';\n`;
    const patch = await api.emit('tool_result', readEvent(text), context());
    // The redacted form is stored; the preview never carries the raw secret.
    assert.equal(patchText(patch ?? { content: [{ text: '' }] }).includes(secret), false);
    const snapshot = installed.offload.snapshot();
    assert.equal(snapshot.patched + (snapshot.rejections[OFFLOAD_CODES.SECRET_REFUSED] ?? 0) >= 1, true);
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('a reference from another session does not resolve', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    const installed = await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    const patch = await api.emit('tool_result', readEvent(markdown()), context());
    const reference = /\[mco-offload-ref:v1\]\n(\[mco-ref:[^\]]+\])/.exec(patchText(patch))[1];

    const foreign = await api.tools[0].execute('call_x', { reference }, null, null, context(SESSION_B));
    assert.equal(foreign.isError, true);
    assert.match(foreign.content[0].text, /unavailable or unauthorized/);
    assert.equal(installed.offload.snapshot().restoreFailures, 1);
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('invalid and malformed references are refused with an error result, never a guessed original', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    await api.emit('tool_result', readEvent(markdown()), context());
    for (const reference of ['', 'not-a-reference', '[mco-ref:' + 'a'.repeat(64) + ':tool-result:1:'
      + SESSION + ':' + 'b'.repeat(64) + ']']) {
      const answer = await api.tools[0].execute('call_y', { reference }, null, null, context());
      assert.equal(answer.isError, true, reference.slice(0, 12));
      assert.match(answer.content[0].text, /mco-restore-error/);
    }
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('a store that cannot open fails open: no preview, no reference, original intact', async () => {
  const api = host();
  const installed = await installMcoExtension(api, {
    policy: policy(),
    storeDirectory: path.join(tmpdir(), 'mco-tk19-unopenable'),
    createStore: async () => { throw new Error('backend unavailable'); },
  });
  const original = markdown();
  assert.equal(await api.emit('tool_result', readEvent(original), context()), undefined);
  const snapshot = installed.offload.snapshot();
  assert.equal(snapshot.patched, 0);
  assert.equal(snapshot.storeFailures, 1);
  await api.emit('session_shutdown', {}, context());
});

test('a patch which cannot carry a verified reference publishes nothing', async () => {
  // The persisted form is what the preview quotes; a store whose read-back
  // fails cannot produce one, so `persistOriginal` refuses and the path stops.
  const backend = createMemoryBackend();
  const failing = {
    ...backend,
    async write(entry) {
      await backend.write(entry);
      throw new Error('write acknowledged, journal lost');
    },
  };
  const store = createRedactedStore({ backend: failing, mode: STORE_MODES.APPLY });
  const api = host();
  const installed = await installMcoExtension(api, {
    policy: policy(),
    storeDirectory: path.join(tmpdir(), 'mco-tk19-failing'),
    createStore: async () => Object.freeze({ store, backend: 'memory', close: async () => true }),
  });
  assert.equal(await api.emit('tool_result', readEvent(markdown()), context()), undefined);
  assert.equal(installed.offload.snapshot().patched, 0);
  await api.emit('session_shutdown', {}, context());
});

test('eligibility and the preview helpers are pure, bounded and line preserving', () => {
  const text = markdown(200);
  const reference = formatStoreRef({
    id: deriveStoreId(Buffer.from(text, 'utf8')),
    kind: 'tool-result',
    sizeBytes: Buffer.byteLength(text, 'utf8'),
    sessionId: SESSION,
    authority: 'a'.repeat(64),
  });
  const preview = buildOffloadPreview({ text, reference });
  assert.ok(preview);
  assert.ok(preview.text.startsWith(text.slice(0, 100)), 'the head is a byte-exact prefix');
  assert.equal(preview.totalLines, 200);
  assert.ok(hasOffloadAdvantage(Buffer.byteLength(text), Buffer.byteLength(preview.text)));
  assert.equal(hasOffloadAdvantage(4096, 4000), false);
  assert.equal(inspectReadResult({ event: readEvent(text), prompt: null, minBytes: 4096 }).ok, true);
  assert.equal(
    inspectReadResult({ event: readEvent(text), prompt: null, minBytes: 10 * 1024 * 1024 }).code,
    OFFLOAD_CODES.BELOW_MINIMUM_SIZE,
  );
  assert.equal(buildOffloadPreview({ text, reference: 'nope' }), null);
});


test('a result with no complete line in the preview window is never offloaded', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    const installed = await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    const oneLine = 'x'.repeat(5000);
    assert.equal(await api.emit('tool_result', readEvent(oneLine), context()), undefined);
    assert.equal(installed.offload.snapshot().patched, 0);
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('a session switch drops the previous session counters and its store', async () => {
  const files = await storeFactory();
  try {
    const api = host();
    const installed = await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    await api.emit('tool_result', readEvent(markdown()), context());
    assert.equal(installed.offload.snapshot().patched, 1);
    await api.emit('session_switch', {}, context());
    const after = installed.offload.snapshot();
    assert.equal(after.patched, 0);
    assert.equal(after.observedEvents, 0);
    assert.deepEqual(after.rejections, {});
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

test('the patch boundary refuses accessor-backed, exotic-prototype and cyclic details', () => {
  const text = markdown();
  const preview = buildOffloadPreview({
    text,
    reference: `[mco-ref:${'a'.repeat(64)}:tool-result:1:${SESSION}:${'b'.repeat(64)}]`,
  }).text;
  const base = { content: [{ type: 'text', text }], toolCallId: CALL };

  // A getter for `details` must not be invoked into a patch: the host's own
  // metadata is not this strategy's to read or replace.
  const accessor = { ...base };
  Object.defineProperty(accessor, 'details', { get() { throw new Error('boom'); } });
  const patchedAccessor = patchOffloadResult(accessor, preview);
  assert.ok(patchedAccessor, 'content is still patched');
  assert.equal(patchedAccessor.details, undefined, 'details are left to the host');

  // A non-plain prototype is not walked: a field-by-field patch would copy an
  // inherited property into the host's result.
  const exotic = Object.create({ inherited: true });
  exotic.totalLines = 1;
  assert.equal(patchOffloadResult({ ...base, details: exotic }, preview), undefined);

  // A cycle terminates at the depth bound and changes nothing, so the host's
  // details are carried whole rather than rebuilt.
  const cyclic = { totalLines: 1 };
  cyclic.self = cyclic;
  const patchedCyclic = patchOffloadResult({ ...base, details: cyclic }, preview);
  assert.ok(patchedCyclic);
  assert.equal(patchedCyclic.details, undefined);
});

test('a result that redaction would change is not published as reversible', async () => {
  // The acceptance criterion is exact-original restoration **or** unchanged
  // pass-through. `persisted.text` is what restore returns; when it differs
  // from the inspected text by even one byte, a reversible marker would lie.
  const secret = 'sk-live-AAAABBBBCCCCDDDDEEEEFFFF00001111';
  const text = `${markdown()}\nexport const token = '${secret}';\n`;
  const files = await storeFactory();
  try {
    const api = host();
    const installed = await installMcoExtension(api, {
      policy: policy(), createStore: files.createStore, storeDirectory: files.directory,
    });
    const patch = await api.emit('tool_result', readEvent(text), context());
    assert.equal(patch, undefined, 'the original passes through unchanged');
    const snapshot = installed.offload.snapshot();
    assert.equal(snapshot.patched, 0);
    assert.equal(snapshot.rejections[OFFLOAD_CODES.SECRET_REFUSED], 1);
    assert.equal(snapshot.originalBytes, 0);
    // No reference was published, so nothing may be restorable from it.
    await api.emit('session_shutdown', {}, context());
  } finally {
    await files.cleanup();
  }
});

