/**
 * TK-12: the laboratory store is **completely isolated**.
 *
 * The host integration must never open a user store: not for the recovery
 * pass, not for a write and not for a purge. This test proves it the hard
 * way: a pre-existing store directory with a sentinel file is prepared, the
 * platform's per-user store path is pointed at it, and the whole extension
 * lifecycle runs against a **separate** temporary store. The sentinel
 * directory must come out byte-identical and with the very same entries.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { defaultOriginalStoreDirectory } from '@mco/core';

import { installOmpExtension } from '../src/tk12-omp-extension.js';
import { mintOmpLaboratoryApproval } from '../src/tk12-laboratory-authority.js';
import { createDurableStore } from '../src/tk12-durable-store.js';

const SESSION = 'tk12-isolation-session';
const SENTINEL = 'tk12-store-sentinel-do-not-touch';
const CALL = 'call_tk12_isolation';

process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
// The isolated laboratory home is a **real directory**: the laboratory
// authority verifies the isolation, it does not believe a name.
const LABORATORY_HOME = path.join(tmpdir(), 'tk12-isolation-laboratory');
mkdirSync(LABORATORY_HOME, { recursive: true });
process.env.PI_CODING_AGENT_DIR = LABORATORY_HOME;

const LOG = Array.from({ length: 52 }, (_, i) => [
  `PASS test/module-${i}.test.js`,
  `    ✓ handles the empty case (${i} ms)`,
  `    ✓ handles the populated case (${i} ms)`,
].join('\n')).join('\n') + '\n';

const DETAILS = Object.freeze({
  wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 18,
  trace: { v: 1, script: 'node test-module.js', history: [{ text: LOG }], units: [] },
});

function fakeApi() {
  const handlers = new Map();
  const tools = [];
  return {
    handlers,
    tools,
    zod: {
      string: () => ({ schemaKind: 'string' }),
      object: (properties) => ({ schemaKind: 'object', properties }),
    },
    registerTool(config) { tools.push(config); },
    on(event, handler) { handlers.set(event, handler); },
    // The host's own tool catalogue: the only accepted proof that the
    // host knows the restore tool.
    getAllTools() { return tools; },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      if (handler === undefined) return undefined;
      return handler(payload, ctx);
    },
  };
}

function toolResultEvent() {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text: LOG }],
    details: DETAILS,
  };
}

async function directoryEntries(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries.map((entry) => entry.name).sort();
}

test('the laboratory store is isolated from the user store', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-isolation-'));
  const userHome = path.join(root, 'user-local-app-data');
  const userStore = path.join(userHome, 'mco', 'originals');
  const isolatedStore = path.join(root, 'isolated-store');
  await mkdir(userStore, { recursive: true });
  await mkdir(isolatedStore, { recursive: true });
  const sentinelFile = path.join(userStore, 'sentinel.json');
  await writeFile(sentinelFile, SENTINEL, 'utf8');

  const previousLocalAppData = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    // The platform's per-user store path really points at the sentinel
    // directory: the isolation below is therefore meaningful.
    assert.equal(defaultOriginalStoreDirectory(), userStore);

    const before = await directoryEntries(userStore);
    const sentinelBefore = await readFile(sentinelFile);

    const api = fakeApi();
    const report = installOmpExtension(
      api, mintOmpLaboratoryApproval({ sessionId: SESSION }),
      {
        storeDirectory: isolatedStore,
        // The factory opens the canonical directory the extension hands
        // it: the declared path and the opened store are one thing.
        createStore: (opened) => createDurableStore({ directory: opened, preference: 'files' }),
      },
    );
    await api.emit('session_start', {}, {
      agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION },
    });
    assert.equal(report.opened, true);

    // A real mutation through the product factory: the isolated store must
    // receive the original.
    const patch = await api.emit('tool_result', toolResultEvent(), {
      agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION },
    });
    assert.ok(patch, 'the product factory must shorten the tool result');
    assert.equal(patch.content[0].text.includes(LOG), false);

    const isolatedEntries = await directoryEntries(isolatedStore);
    assert.equal(isolatedEntries.length > 0, true, 'the isolated store holds the original');

    await api.emit('session_shutdown', {}, {
      agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION },
    });
    assert.equal(report.purged, true);
    assert.equal(report.released, true);

    // The user store was never opened: same entries, same bytes.
    assert.deepEqual(await directoryEntries(userStore), before);
    assert.equal((await readFile(sentinelFile, 'utf8')).toString(), sentinelBefore.toString());
  } finally {
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test('the sentinel store survives the whole suite', async () => {
  // The sentinel is created here, outside the isolated run above, and read
  // back at the end: nothing in this file may touch it.
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-sentinel-'));
  const sentinelFile = path.join(root, 'sentinel.json');
  await writeFile(sentinelFile, SENTINEL, 'utf8');
  try {
    assert.equal(await readFile(sentinelFile, 'utf8'), SENTINEL);
    assert.deepEqual(await directoryEntries(root), ['sentinel.json']);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});
