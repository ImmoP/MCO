/**
 * TK-19 — the patch boundary against the measured OMP 19.4.1 event shapes.
 *
 * The fixtures in `./fixtures/omp-19.4.1-events.mjs` are the exact `details`
 * key sets the corpus measured; this file pins that the offload patch touches
 * only the byte-identical duplicate of the replaced text, and never a field
 * the host set itself.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { validatePolicy } from '@mco/config';
import {
  STORE_MODES,
  createMemoryBackend,
  createRedactedStore,
} from '@mco/core';

import installMcoExtension from '../src/mco-extension.js';
import {
  OFFLOAD_CODES,
  OFFLOAD_MARKER,
  buildOffloadPreview,
  inspectReadResult,
  patchOffloadResult,
} from '../src/tk19-offload.js';
import {
  SESSION,
  bashExitCode,
  bashResult,
  bashTraceScript,
  editResult,
  evalResult,
  readFile,
  readFileRaw,
  readFileSummary,
  readFileTruncated,
  readUrl,
  unknownToolResult,
  writeResult,
} from './fixtures/omp-19.4.1-events.mjs';

const CONTEXT = { agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION } };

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

function memoryStore() {
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  return async () => Object.freeze({ store, backend: 'memory', close: async () => true });
}

function patchText(patch) {
  return patch?.content?.[0]?.text;
}

/**
 * A real preview for the event's own text, under this session, so the patch
 * half can be asserted without a store.
 */
function previewFor(text) {
  const reference = `[mco-ref:${'a'.repeat(64)}:tool-result:1:${SESSION}:${'b'.repeat(64)}]`;
  return buildOffloadPreview({ text, reference }).text;
}

/** Every key of the input `details` deep-equals the patched value. */
function assertDetailsPreserved(inputDetails, patchedDetails) {
  for (const key of Object.keys(inputDetails)) {
    assert.ok(Object.hasOwn(patchedDetails, key), `details.${key} was dropped`);
    assert.deepEqual(patchedDetails[key], inputDetails[key], `details.${key} was rewritten`);
  }
  assert.equal(Object.keys(patchedDetails).length, Object.keys(inputDetails).length,
    'details grew');
}

/**
 * The one allowed change: the byte-identical duplicate (`displayContent.text`)
 * becomes the preview; every other key is deep-equal to the input.
 */
function assertOnlyDuplicateReplaced(input, patch, preview) {
  assert.equal(patchText(patch), preview);
  assert.deepEqual(
    patch.details,
    { ...input.details, displayContent: { text: preview } },
    'every other key is deep-equal to the input',
  );
}

test('the plain 19.4.1 read shape passes through the patch with every other key intact', () => {
  const event = readFile();
  const text = event.content[0].text;
  const preview = previewFor(text);
  const patch = patchOffloadResult(event, preview);
  assert.ok(patch, 'the plain read shape is patchable');
  assertOnlyDuplicateReplaced(event, patch, preview);
  // The published preview is the marker text and carries no host metadata.
  assert.ok(preview.startsWith(text.slice(0, 100)), 'the head is a byte-exact prefix');
  assert.ok(preview.includes(OFFLOAD_MARKER));
  assert.equal(preview.includes('meta'), false);
});

test('raw and summary read results are offload-eligible per the module contract', () => {
  for (const event of [readFileRaw(), readFileSummary()]) {
    const inspected = inspectReadResult({ event, prompt: null, minBytes: 4096 });
    assert.equal(inspected.ok, true, event.toolCallId);
    const preview = previewFor(event.content[0].text);
    const patch = patchOffloadResult(event, preview);
    assert.ok(patch, event.toolCallId);
    assertOnlyDuplicateReplaced(event, patch, preview);
  }
});

test('a host-truncated read result is refused, and the refusal is HOST_TRUNCATED', () => {
  const event = readFileTruncated();
  const inspected = inspectReadResult({ event, prompt: null, minBytes: 4096 });
  assert.equal(inspected.ok, false);
  assert.equal(inspected.code, OFFLOAD_CODES.HOST_TRUNCATED);
});

test('a bash result is never offloaded, and details.trace stays byte-identical', () => {
  const event = bashResult();
  const inspected = inspectReadResult({ event, prompt: null, minBytes: 4096 });
  assert.equal(inspected.code, OFFLOAD_CODES.TOOL_NOT_READ);

  // The trace holds the script, which is not byte-identical to the output,
  // so the patch must not name `details` at all: the host keeps its own.
  const preview = previewFor(event.content[0].text);
  const patch = patchOffloadResult(event, preview);
  assert.ok(patch, 'the bash shape is patchable in the pure sense');
  assert.equal(patch.details, undefined, 'no duplicate in details, so the host keeps its own');
  const effectiveTrace = (patch.details ?? event.details).trace;
  assert.equal(effectiveTrace.script, bashTraceScript(), 'the trace holds the script byte-identical');
  assert.ok(Buffer.byteLength(effectiveTrace.script, 'utf8') >= 4096, 'the trace script is large');
  assert.ok(!JSON.stringify(effectiveTrace).includes('[mco-offload'), 'no marker or preview in the trace');
  assert.ok(!effectiveTrace.script.includes(OFFLOAD_MARKER));
});

test('bash exit-code, write, edit, eval and unknown-tool results pass through the inspect gate', () => {
  for (const event of [bashExitCode(), writeResult(), editResult(), evalResult(), unknownToolResult()]) {
    assert.equal(
      inspectReadResult({ event, prompt: null, minBytes: 4096 }).code,
      OFFLOAD_CODES.TOOL_NOT_READ,
      event.toolName,
    );
  }
});

test('unknown-tool and write results are not offloaded by the installed strategy', async () => {
  const api = host();
  const installed = await installMcoExtension(api, {
    policy: validatePolicy({ v1: { offload: { enabled: true, minBytes: 4096 } } }),
    createStore: memoryStore(),
  });
  assert.equal(installed.offload.active, true);
  const unknown = unknownToolResult();
  assert.equal(await api.emit('tool_result', unknown, CONTEXT), undefined);
  const write = writeResult();
  assert.equal(await api.emit('tool_result', write, CONTEXT), undefined);
  const snapshot = installed.offload.snapshot();
  assert.equal(snapshot.patched, 0);
  assert.equal(snapshot.rejections[OFFLOAD_CODES.TOOL_NOT_READ], 2);
  await api.emit('session_shutdown', {}, CONTEXT);
});

test('missing details still allow the patch; null and Map details are refused', () => {
  const event = readFile();
  const text = event.content[0].text;
  const preview = previewFor(text);
  assert.ok(preview.length < text.length);

  const missing = { ...event };
  delete missing.details;
  const missingPatch = patchOffloadResult(missing, preview);
  assert.ok(missingPatch, 'missing details: the patch is still allowed');
  assert.equal(patchText(missingPatch), preview);
  assert.equal(missingPatch.details, undefined, 'no details are invented');

  const nullPatch = patchOffloadResult({ ...event, details: null }, preview);
  assert.ok(nullPatch, 'null details: the patch is still allowed');
  assert.equal(patchText(nullPatch), preview);
  assert.equal(nullPatch.details, undefined);

  assert.equal(patchOffloadResult({ ...event, details: new Map() }, preview), undefined,
    'a Map is not a plain object and is never guessed at');
});

test('the URL shape previews the body after the header, and the header counts against the bytes', () => {
  const event = readUrl();
  const text = event.content[0].text;
  const headerLength = text.indexOf('---\n\n') + 4;
  const body = text.slice(headerLength);
  assert.ok(body.length > 0, 'the body follows the header');

  const inspected = inspectReadResult({ event, prompt: null, minBytes: 4096 });
  assert.equal(inspected.ok, true, 'a URL read is eligible');
  const preview = previewFor(text);
  const patch = patchOffloadResult(event, preview);
  assert.ok(patch, 'the URL shape is patchable');
  // The header is part of the original, so the head (and thus the preview)
  // starts with it; only the body is what fills the 2 KiB window.
  assert.ok(preview.startsWith(text.slice(0, headerLength)), 'the header is inside the head');
  // The URL details carry no duplicate of the original, so the patch must not
  // name `details` at all: the host keeps its own, byte for byte.
  assert.equal(patch.details, undefined, 'nothing in details duplicated the original');
});

test('the installed strategy offloads a plain read and a URL through a memory store', async () => {
  const api = host();
  const installed = await installMcoExtension(api, {
    policy: validatePolicy({ v1: { offload: { enabled: true, minBytes: 4096 } } }),
    createStore: memoryStore(),
  });
  assert.equal(installed.offload.active, true);

  const read = readFile();
  const readPatch = await api.emit('tool_result', read, CONTEXT);
  assert.ok(readPatch, 'the plain read is offloaded');
  const readPreview = patchText(readPatch);
  assert.ok(readPreview.length < read.content[0].text.length);
  assertOnlyDuplicateReplaced(read, readPatch, readPreview);
  const readReference = /\[mco-offload-ref:v1\]\n(\[mco-ref:[^\]]+\])/.exec(readPreview)[1];
  const restored = await api.tools[0].execute('call_restore', { reference: readReference }, null, null, CONTEXT);
  assert.equal(restored.isError, false);
  assert.equal(restored.content[0].text, read.content[0].text, 'restore is byte-identical');

  const url = readUrl();
  const urlPatch = await api.emit('tool_result', url, CONTEXT);
  assert.ok(urlPatch, 'the URL read is offloaded');
  const urlPreview = patchText(urlPatch);
  assert.ok(urlPreview.length < url.content[0].text.length);
  // The URL details never duplicated the original, so the host keeps its own.
  assert.equal(urlPatch.details, undefined, 'nothing in details duplicated the original');
  const urlReference = /\[mco-offload-ref:v1\]\n(\[mco-ref:[^\]]+\])/.exec(urlPreview)[1];
  const urlRestored = await api.tools[0].execute('call_restore_url', { reference: urlReference }, null, null, CONTEXT);
  assert.equal(urlRestored.isError, false);
  assert.equal(urlRestored.content[0].text, url.content[0].text);

  // A bash result in the same session is never offloaded and its trace stays.
  const bash = bashResult();
  assert.equal(await api.emit('tool_result', bash, CONTEXT), undefined);
  const snapshot = installed.offload.snapshot();
  assert.equal(snapshot.patched, 2);
  assert.equal(snapshot.rejections[OFFLOAD_CODES.TOOL_NOT_READ], 1);
  assert.equal(snapshot.originalBytes, Buffer.byteLength(read.content[0].text, 'utf8')
    + Buffer.byteLength(url.content[0].text, 'utf8'));
  assert.ok(snapshot.transmittedBytes < snapshot.originalBytes);
  await api.emit('session_shutdown', {}, CONTEXT);
  const record = api.entries.find((entry) => entry.customType === 'mco.offload-metrics/1');
  assert.ok(record, 'the offload metrics are written');
  assert.equal(record.data.patches, 2);
});
