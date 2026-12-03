#!/usr/bin/env node
/**
 * TK-14 / R22 — the **native acceptance entry point** of MCO V1.
 *
 * ## What it is
 *
 * **One** command which executes the ten platform-relevant functions of the
 * product **on the host it runs on** and reports what was proved. It is the
 * counterpart of the compatibility matrix: the matrix states the evidence,
 * this runner produces it.
 *
 * ## What it is not
 *
 * - it never talks to a **provider**: the only endpoint is the loopback
 *   interface (`127.0.0.1`) and the loopback mock;
 * - it never **installs** anything and never writes into a user's per-user
 *   directory: every artefact lives in a temporary directory which is
 *   removed afterwards;
 * - it never **simulates** a platform. A check which cannot run on this
 *   host reports `NOT_EXECUTED` with a reason — it is never reported as a
 *   pass.
 *
 * ## The ten checks
 *
 * | # | check                    | what it proves                                    |
 * | - | ------------------------ | ------------------------------------------------- |
 * | 1 | `compression-and-bypass` | the compression classifies and the bypass is exact |
 * | 2 | `original-byte-identity` | the restore returns the persisted bytes byte for byte |
 * | 3 | `store-session-isolation`| two sessions never see each other's originals      |
 * | 4 | `multi-original-restore` | several originals restore independently              |
 * | 5 | `authority-and-ttl`      | a foreign authority and an expired TTL are refused  |
 * | 6 | `persistent-budgets`     | the arm and the total budget survive a restart      |
 * | 7 | `parallel-processes`     | exactly one of two processes wins the writer lock   |
 * | 8 | `abort-and-cancellation` | an aborted request keeps its permit and ends clean  |
 * | 9 | `provider-transport`     | a request without a permit never opens a socket     |
 * | 10 | `omp-host-integration`   | the real OMP host loads the extension (needs `--omp`) |
 *
 * ## Usage
 *
 * ```bash
 * node scripts/tk14-r22-native-acceptance.mjs            # human readable
 * node scripts/tk14-r22-native-acceptance.mjs --json     # machine readable
 * node scripts/tk14-r22-native-acceptance.mjs --omp /path/to/omp
 * ```
 *
 * @module scripts/tk14-r22-native-acceptance
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  STORE_MODES,
  createCompressorRegistry,
  createCompressorSetA,
  createCoreE2E,
  createRedactedStore,
  deriveStoreId,
} from '../packages/mco-core/src/index.js';
import { createTk03BackendAdapter } from '../packages/mco-core/src/store/backends/tk03.js';
import { FileOriginalStore } from '../packages/mco-core/src/store-backends.js';
import {
  R15_API_NAME,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import { runAbortScenarios } from './tk14-r19-abort-scenarios.mjs';
import {
  assertSandboxPaths,
  isolatedProductiveStoreDirectory,
  isolatedRunEnvironment,
} from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/** The ten checks of the native acceptance. */
export const R22_CHECKS = Object.freeze([
  'compression-and-bypass',
  'original-byte-identity',
  'store-session-isolation',
  'multi-original-restore',
  'authority-and-ttl',
  'persistent-budgets',
  'parallel-processes',
  'abort-and-cancellation',
  'provider-transport',
  'omp-host-integration',
]);

/** The outcomes a check may report. */
export const R22_OUTCOME = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  NOT_EXECUTED: 'NOT_EXECUTED',
  BLOCKED: 'BLOCKED',
});

/** The sessions of the run. */
const SESSION_A = 'tk14-r22-session-a';
const SESSION_B = 'tk14-r22-session-b';
const STAMP = '2026-11-18T00:00:00.000Z';

/** A deterministic log payload the log strategy classifies (class R). */
const LOG_PAYLOAD = Array.from({ length: 28 }, (_, index) => [
  `PASS test/module-${index}.test.js`,
  `    ✓ handles the empty case (${index} ms)`,
  `    ✓ handles the populated case (${index} ms)`,
].join('\n')).join('\n') + '\n';

/** A deterministic JSON payload the JSON-array strategy classifies (class L). */
const JSON_PAYLOAD = JSON.stringify(
  Array.from({ length: 20 }, (_, index) => ({ id: index, name: `fixture-${index}`, ok: true })),
  null,
  2,
) + '\n';

/** A payload no strategy classifies: the bypass has to return it unchanged. */
const UNCLASSIFIED_PAYLOAD = 'a single plain line which no strategy classifies\n';

/** The registry of the product: compressor set A. */
const REGISTRY = createCompressorRegistry(createCompressorSetA());

function pass(id, note) {
  return Object.freeze({ id, outcome: R22_OUTCOME.PASS, code: null, note });
}

/** A second log payload: the same shape, a different content. */
const LOG_PAYLOAD_ALT = Array.from({ length: 33 }, (_, index) => [
  `PASS test/other/module-${index}.test.js`,
  `    ✓ handles the empty case (${index} ms)`,
  `    ✓ handles the populated case (${index} ms)`,
].join('\n')).join('\n') + '\n';

/** A third log payload: a different size, a different content. */
const LOG_PAYLOAD_LARGE = Array.from({ length: 40 }, (_, index) => [
  `PASS test/third/module-${index}.test.js`,
  `    ✓ handles the empty case (${index} ms)`,
  `    ✓ handles the populated case (${index} ms)`,
].join('\n')).join('\n') + '\n';

function fail(id, code, note) {
  return Object.freeze({ id, outcome: R22_OUTCOME.FAIL, code, note });
}

function skipped(id, note) {
  return Object.freeze({ id, outcome: R22_OUTCOME.NOT_EXECUTED, code: null, note });
}

/**
 * Opens the **real** file backend and the redacted store on top of it.
 *
 * @param {string} directory
 * @param {object} [options]
 * @returns {Promise<{ store: object, legacy: object }>}
 */
async function openStore(directory, options = {}) {
  const legacy = new FileOriginalStore({ directory });
  const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
  const store = createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    timestamp: () => STAMP,
    ...options,
  });
  return { store, legacy };
}

/**
 * The pipeline over a store: the core E2E path with the product's registry.
 *
 * @param {object} store
 * @returns {object}
 */
function pipeline(store) {
  return createCoreE2E({ store, registry: REGISTRY, policy: { mode: 'apply' } });
}

/**
 * Check 1 — the compression classifies, and the bypass returns the input
 * byte for byte.
 *
 * @param {object} core
 * @returns {object} the check record
 */
async function checkCompressionAndBypass(core) {
  const compressed = await core.compress(LOG_PAYLOAD, {
    sessionId: SESSION_A, kind: 'tool-result', toolHint: 'bash', toolName: 'bash',
  });
  if (compressed.status !== 'compressed') {
    return fail('compression-and-bypass', 'MCO_R22_NOT_COMPRESSED',
      `the log payload was not compressed (${compressed.status})`);
  }
  if (compressed.reversibility !== 'R') {
    return fail('compression-and-bypass', 'MCO_R22_NOT_REVERSIBLE',
      'the log payload is not reversible');
  }
  if (!compressed.text.includes('[mco-ref:')) {
    return fail('compression-and-bypass', 'MCO_R22_NO_REFERENCE',
      'the compressed result carries no reference');
  }
  const bypassed = await core.compress(UNCLASSIFIED_PAYLOAD, {
    sessionId: SESSION_A, kind: 'tool-result', toolHint: 'other',
  });
  if (bypassed.status !== 'original') {
    return fail('compression-and-bypass', 'MCO_R22_BYPASS_NOT_EXACT',
      `an unclassified payload was not bypassed (${bypassed.status})`);
  }
  if (bypassed.text !== UNCLASSIFIED_PAYLOAD) {
    return fail('compression-and-bypass', 'MCO_R22_BYPASS_CHANGED',
      'the bypass changed the payload');
  }
  return pass('compression-and-bypass', 'the log payload compressed, the unclassified payload was bypassed unchanged');
}

/**
 * Check 2 — the restore returns the persisted bytes byte for byte.
 *
 * @param {object} core
 * @param {object} compressed the result of check 1
 * @returns {object} the check record
 */
async function checkOriginalByteIdentity(core, compressed) {
  const restored = await core.restore(compressed.storeRef, SESSION_A);
  if (restored.ok !== true) {
    return fail('original-byte-identity', 'MCO_R22_RESTORE_REFUSED',
      'the original could not be restored');
  }
  if (restored.text !== LOG_PAYLOAD) {
    return fail('original-byte-identity', 'MCO_R22_RESTORE_DIFFERS',
      'the restored text differs from the original');
  }
  const bytes = Buffer.from(restored.text, 'utf8');
  if (deriveStoreId(bytes) !== compressed.storeRef.id) {
    return fail('original-byte-identity', 'MCO_R22_RESTORE_HASH_MISMATCH',
      'the restored bytes do not hash to the reference');
  }
  if (bytes.byteLength !== compressed.storeRef.sizeBytes) {
    return fail('original-byte-identity', 'MCO_R22_RESTORE_SIZE_MISMATCH',
      'the restored size differs from the reference');
  }
  return pass('original-byte-identity', 'the restored bytes are identical to the original');
}

/**
 * Check 3 — two sessions never see each other's originals.
 *
 * @param {object} core
 * @param {object} store
 * @returns {object} the check record
 */
async function checkStoreSessionIsolation(core, store) {
  const first = await core.compress(LOG_PAYLOAD, {
    sessionId: SESSION_A, kind: 'tool-result', toolHint: 'bash', toolName: 'bash',
  });
  const second = await core.compress(LOG_PAYLOAD, {
    sessionId: SESSION_B, kind: 'tool-result', toolHint: 'bash', toolName: 'bash',
  });
  if (first.status !== 'compressed' || second.status !== 'compressed') {
    return fail('store-session-isolation', 'MCO_R22_NOT_COMPRESSED',
      'the payload was not compressed in both sessions');
  }
  if (first.storeRef.id !== second.storeRef.id) {
    return fail('store-session-isolation', 'MCO_R22_CONTENT_ID_DIFFERS',
      'the same content produced two content ids');
  }
  // The reference of the first session must not resolve under the second.
  const crossed = await core.restore(first.storeRef, SESSION_B);
  if (crossed.ok === true) {
    return fail('store-session-isolation', 'MCO_R22_CROSS_SESSION_RESOLVED',
      'a reference resolved under a foreign session');
  }
  // The purge of the first session must not touch the second one.
  const purged = await store.purge({ sessionId: SESSION_A });
  if (purged.ok !== true) {
    return fail('store-session-isolation', 'MCO_R22_PURGE_FAILED',
      'the purge of the first session failed');
  }
  const gone = await core.restore(first.storeRef, SESSION_A);
  if (gone.ok === true) {
    return fail('store-session-isolation', 'MCO_R22_PURGE_INCOMPLETE',
      'the original of the purged session is still readable');
  }
  const survivor = await core.restore(second.storeRef, SESSION_B);
  if (survivor.ok !== true || survivor.text !== LOG_PAYLOAD) {
    return fail('store-session-isolation', 'MCO_R22_PURGE_CROSSED',
      'the purge of the first session removed the original of the second');
  }
  return pass('store-session-isolation', 'the sessions are isolated and a purge stays inside its session');
}

/**
 * Check 4 — several originals restore independently.
 *
 * @param {object} core
 * @returns {object} the check record
 */
async function checkMultiOriginalRestore(core) {
  // Only a **class R** payload publishes a reference; a class L result is
  // self-contained and carries none.
  const payloads = [LOG_PAYLOAD, LOG_PAYLOAD_ALT, LOG_PAYLOAD_LARGE];
  const restored = [];
  for (const payload of payloads) {
    const compressed = await core.compress(payload, {
      sessionId: SESSION_B, kind: 'tool-result', toolHint: 'bash', toolName: 'bash',
    });
    if (compressed.status !== 'compressed') {
      return fail('multi-original-restore', 'MCO_R22_NOT_COMPRESSED',
        `a payload was not compressed (${compressed.status})`);
    }
    if (compressed.storeRef === undefined) {
      return fail('multi-original-restore', 'MCO_R22_NO_REFERENCE',
        'a reversible payload published no reference');
    }
    const read = await core.restore(compressed.storeRef, SESSION_B);
    if (read.ok !== true || read.text !== payload) {
      return fail('multi-original-restore', 'MCO_R22_RESTORE_DIFFERS',
        'a restored original differs from its payload');
    }
    restored.push(compressed.storeRef.id);
  }
  if (new Set(restored).size !== restored.length) {
    return fail('multi-original-restore', 'MCO_R22_REFERENCE_COLLISION',
      'two originals share one reference');
  }
  return pass('multi-original-restore', `${restored.length} originals restored independently`);
}

/**
 * Check 5 — a foreign authority and an expired deadline are refused.
 *
 * @param {object} store the store of the session
 * @param {string} ttlDirectory a directory of its own for the deadline check
 * @returns {object} the check record
 */
async function checkAuthorityAndTtl(store, ttlDirectory) {
  const ref = await store.put('an original with a deadline', {
    sessionId: SESSION_A, kind: 'tool-result', ttlSeconds: 60,
  });
  const read = await store.get(ref);
  if (read.ok !== true) {
    return fail('authority-and-ttl', 'MCO_R22_AUTHORITY_REFUSED',
      'the store refused its own reference');
  }
  // A **foreign** authority: the shape is valid, the authority is not ours.
  const forged = { ...ref, authority: 'f'.repeat(64) };
  const foreign = await store.get(forged);
  if (foreign.ok === true) {
    return fail('authority-and-ttl', 'MCO_R22_FOREIGN_AUTHORITY_ACCEPTED',
      'a forged authority was accepted');
  }
  // A **foreign** session: the reference must not resolve under it.
  const crossed = await store.get({ ...ref, sessionId: SESSION_B });
  if (crossed.ok === true) {
    return fail('authority-and-ttl', 'MCO_R22_FOREIGN_SESSION_ACCEPTED',
      'a foreign session resolved the reference');
  }
  // The **deadline** is a bound, not a suggestion: it is enforced on the
  // read path, even when the sweep has not run.
  let clock = Date.parse(STAMP);
  const opened = await openStore(ttlDirectory, { now: () => clock });
  try {
    const shortLived = await opened.store.put('an original with a short deadline', {
      sessionId: SESSION_A, kind: 'tool-result', ttlSeconds: 1,
    });
    const before = await opened.store.get(shortLived);
    if (before.ok !== true) {
      return fail('authority-and-ttl', 'MCO_R22_TTL_REFUSED_EARLY',
        'the original was refused before its deadline');
    }
    clock += 2000;
    const after = await opened.store.get(shortLived);
    if (after.ok === true) {
      return fail('authority-and-ttl', 'MCO_R22_TTL_NOT_ENFORCED',
        'an expired original was still readable');
    }
  } finally {
    await opened.legacy.close();
  }
  return pass('authority-and-ttl',
    'a foreign authority, a foreign session and an expired deadline are refused');
}

/**
 * Check 6 — the arm budget and the total budget survive a restart.
 *
 * @param {string} root
 * @returns {object} the check record
 */
async function checkPersistentBudgets(root) {
  const directory = path.join(root, 'ledger');
  assertSandboxPaths({ root, paths: { ledger: directory } });
  const open = async (arm) => {
    const ledger = new PersistentEgressBudget({
      ledgerPath: directory,
      maxRequests: 3,
      armLimits: { 'arm-a': 1, 'arm-b': 1 },
      arm,
      experimentId: 'tk14-r22',
      e3Approval: 'tk14-r22-offline',
      humanE3Approved: true,
      label: 'mco-r22',
    });
    const opened = await ledger.open();
    if (opened.ok !== true) {
      throw new Error(`the ledger did not open: ${opened.code}`);
    }
    return ledger;
  };
  const first = await open('arm-a');
  const firstGrant = await first.reserve('agent-turn');
  if (firstGrant.ok !== true) {
    return fail('persistent-budgets', 'MCO_R22_BUDGET_REFUSED',
      'the first request of the arm was refused');
  }
  // A **second process** over the same ledger: the count survives.
  const second = await open('arm-a');
  if (second.spent() !== 1) {
    return fail('persistent-budgets', 'MCO_R22_BUDGET_NOT_PERSISTENT',
      `the second process found ${second.spent()} request(s) instead of 1`);
  }
  // The arm budget of one request is spent: the arm gets no second permit.
  const armRefusal = await second.reserve('agent-turn');
  if (armRefusal.ok === true) {
    return fail('persistent-budgets', 'MCO_R22_ARM_BUDGET_IGNORED',
      'the arm exceeded its own budget');
  }
  // The **other** arm has its own permit, and the total budget is untouched.
  const other = await open('arm-b');
  const otherGrant = await other.reserve('agent-turn');
  if (otherGrant.ok !== true) {
    return fail('persistent-budgets', 'MCO_R22_OTHER_ARM_REFUSED',
      'the second arm was refused although it had its own permit');
  }
  // The total budget of three permits: the third request is refused.
  const third = await open(null);
  const thirdGrant = await third.reserve('owner');
  if (thirdGrant.ok === true) {
    return fail('persistent-budgets', 'MCO_R22_TOTAL_BUDGET_IGNORED',
      'the total budget was exceeded');
  }
  return pass('persistent-budgets', 'the arm budget and the total budget survive a process restart');
}

/**
 * Check 7 — exactly one of two processes wins the writer lock.
 *
 * @param {string} root
 * @returns {object} the check record
 */
async function checkParallelProcesses(root, childEnv) {
  const directory = path.join(root, 'lock-store');
  const releaseFile = path.join(directory, 'release');
  assertSandboxPaths({ root, paths: { store: directory, release: releaseFile } });
  await mkdir(directory, { recursive: true });
  // The child imports the backend through a **file URL**: the ESM loader
  // rejects a bare Windows path as a specifier.
  const backendUrl = pathToFileURL(
    path.join(SRC_DIR, '../packages/mco-core/src/store-backends.js'),
  ).href;
  // The child **holds** the lock until the parent releases it and writes its
  // verdict into its own file. Without the handshake the two processes would
  // run one after the other, and the second one would find a free lock — a
  // run which would prove nothing.
  const script = `
    import { FileOriginalStore } from ${JSON.stringify(backendUrl)};
    import { existsSync, writeFileSync } from 'node:fs';
    const store = new FileOriginalStore({ directory: ${JSON.stringify(directory)} });
    const resultFile = ${JSON.stringify(directory)} + '/result-' + process.argv[1] + '.txt';
    let acquired = false;
    try {
      await store.acquireLock('owner-' + process.argv[1]);
      acquired = true;
      writeFileSync(resultFile, 'ACQUIRED', 'utf8');
      const deadline = Date.now() + 30000;
      while (!existsSync(${JSON.stringify(releaseFile)}) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    } catch (error) {
      writeFileSync(resultFile, 'REFUSED:' + (error?.code ?? 'UNKNOWN'), 'utf8');
    } finally {
      if (acquired) await store.close().catch(() => undefined);
    }
  `;
  const children = ['a', 'b'].map((tag) => ({
    resultFile: path.join(directory, `result-${tag}.txt`),
    child: spawn(process.execPath, ['--input-type=module', '-e', script, tag], {
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  }));
  const exited = children.map(({ child }) => new Promise((resolve) => {
    child.on('error', () => resolve());
    child.on('close', () => resolve());
  }));
  // The parent waits for the two verdicts, then releases the holders.
  const deadline = Date.now() + 30_000;
  const seen = new Set();
  while (seen.size < children.length && Date.now() < deadline) {
    for (const { resultFile } of children) {
      if (seen.has(resultFile)) continue;
      const content = await readFile(resultFile, 'utf8').catch(() => null);
      if (content !== null) seen.add(resultFile);
    }
    if (seen.size < children.length) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  await writeFile(releaseFile, 'release', 'utf8');
  await Promise.all(exited);
  const results = [];
  for (const { resultFile } of children) {
    results.push((await readFile(resultFile, 'utf8').catch(() => 'MISSING')).trim());
  }
  const acquired = results.filter((result) => result === 'ACQUIRED').length;
  const refused = results.filter((result) => result.startsWith('REFUSED:MCO_STORE_LOCKED')).length;
  if (acquired !== 1 || refused !== 1) {
    return fail('parallel-processes', 'MCO_R22_LOCK_NOT_EXCLUSIVE',
      `the two processes reported ${acquired} acquisition(s) and ${refused} refusal(s)`);
  }
  return pass('parallel-processes', 'exactly one of two processes acquired the writer lock');
}

/**
 * The loopback route mock of check 9.
 *
 * @returns {Promise<{ route: string, requests: string[], close: () => Promise<void> }>}
 */
async function startRouteMock() {
  const { createServer } = await import('node:http');
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        id: 'chatcmpl-mco-r22',
        object: 'chat.completion',
        created: 0,
        model: 'mco-r22-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'the answer' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Check 9 — a request without a permit never opens a socket.
 *
 * @param {string} root
 * @returns {object} the check record
 */
async function checkProviderTransport(root) {
  const mock = await startRouteMock();
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: (() => {
        const target = path.join(root, 'transport-ledger');
        assertSandboxPaths({ root, paths: { transportLedger: target } });
        return target;
      })(),
      maxRequests: 1,
      e3Approval: 'tk14-r22-offline',
      humanE3Approved: true,
      label: 'mco-r22-transport',
    });
    const opened = await ledger.open();
    if (opened.ok !== true) {
      return fail('provider-transport', 'MCO_R22_LEDGER_NOT_OPENED',
        `the ledger did not open (${opened.code})`);
    }
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r22-model', providerName: 'mco-r22',
    });
    const context = {
      systemPrompt: 'a system prompt',
      messages: [{ role: 'user', content: 'a question' }],
      tools: [{ type: 'function', function: { name: 'bash' } }],
    };
    const call = () => owned.transport({ id: 'mco-r22-model', api: R15_API_NAME }, context, {});
    const first = [];
    for await (const event of await call()) first.push(event);
    if (mock.requests.length !== 1) {
      return fail('provider-transport', 'MCO_R22_NO_REQUEST',
        `the mock served ${mock.requests.length} request(s) instead of one`);
    }
    const done = first.find((event) => event.type === 'done');
    if (done === undefined) {
      return fail('provider-transport', 'MCO_R22_NO_DONE_EVENT',
        'the transport did not finish with a done event');
    }
    // The second request is over the budget: it must not reach the socket.
    const second = [];
    for await (const event of await call()) second.push(event);
    if (mock.requests.length !== 1) {
      return fail('provider-transport', 'MCO_R22_REQUEST_WITHOUT_PERMIT',
        'a request without a permit reached the socket');
    }
    const refusal = second.find((event) => event.type === 'error');
    if (refusal === undefined) {
      return fail('provider-transport', 'MCO_R22_NO_REFUSAL',
        'the refused request did not answer with an error event');
    }
    return pass('provider-transport', 'the permit is taken before the socket and the refusal never opens one');
  } finally {
    await mock.close();
  }
}

/**
 * Check 8 — an aborted request keeps its permit and every generator ends.
 *
 * @param {string} root
 * @returns {object} the check record
 */
async function checkAbortAndCancellation(root) {
  // The abort scenarios create their own directories below the root: the
  // root has to exist before they run.
  const abortRoot = path.join(root, 'abort');
  assertSandboxPaths({ root, paths: { abort: abortRoot } });
  await mkdir(abortRoot, { recursive: true });
  const report = await runAbortScenarios({ root: abortRoot });
  if (report.ok !== true) {
    const failed = report.scenarios.filter((scenario) => scenario.ok !== true)
      .map((scenario) => scenario.id);
    return fail('abort-and-cancellation', 'MCO_R22_ABORT_SCENARIO_FAILED',
      `the abort scenarios failed: ${failed.join(', ')}`);
  }
  return pass('abort-and-cancellation',
    `${report.scenarios.length} abort scenarios kept the budget fail-closed and ended cleanly`);
}

/**
 * Check 10 — the real OMP host loads the production extension.
 *
 * @param {string|null} ompExe
 * @returns {object} the check record
 */
async function checkOmpHostIntegration(ompExe) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return skipped('omp-host-integration',
      'no OMP binary was supplied; the check needs a natively installed OMP');
  }
  const { runHostIntegration } = await import('./tk12-omp-host-integration.mjs');
  const report = await runHostIntegration({ ompExe });
  if (report.overall === 'PASS') {
    return pass('omp-host-integration', 'the production extension loaded in the real OMP host');
  }
  if (report.overall === 'BLOCKED') {
    return Object.freeze({
      id: 'omp-host-integration',
      outcome: R22_OUTCOME.BLOCKED,
      code: report.code ?? 'MCO_R22_HOST_INTEGRATION_BLOCKED',
      note: `the host integration was blocked: ${report.code ?? 'unknown reason'}`,
    });
  }
  return fail('omp-host-integration', report.code ?? 'MCO_R22_HOST_INTEGRATION_FAILED',
    `the host integration reported ${report.overall}`);
}

/**
 * Runs the native acceptance on **this** host.
 *
 * @param {object} [options]
 * @param {string|null} [options.ompExe] the absolute path of an OMP binary
 * @param {string|null} [options.root] the directory of the artefacts
 * @returns {Promise<object>} the report
 */
export async function runNativeAcceptance({ ompExe = null, root = null } = {}) {
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-r22-'));
  const created = root === null;
  const checks = [];
  const isolationRoot = path.join(parent, 'isolated-user');
  await mkdir(isolationRoot, { recursive: true });
  const childEnvironment = isolatedRunEnvironment({ root: isolationRoot });
  const childPaths = {
    home: childEnvironment.USERPROFILE ?? childEnvironment.HOME,
    config: process.platform === 'win32'
      ? childEnvironment.APPDATA
      : process.platform === 'linux'
        ? childEnvironment.XDG_CONFIG_HOME
        : path.join(childEnvironment.HOME, 'Library', 'Application Support'),
    store: isolatedProductiveStoreDirectory({ root: isolationRoot }),
    ledger: path.join(parent, 'ledger'),
  };
  const sandbox = assertSandboxPaths({ root: parent, paths: childPaths });
  try {
    /* --- 1, 2, 3, 4, 5 ------------------------------------------------- */
    const storeDirectory = path.join(parent, 'store');
    assertSandboxPaths({ root: parent, paths: { store: storeDirectory } });
    const { store, legacy } = await openStore(storeDirectory);
    try {
      const core = pipeline(store);
      const compressed = await core.compress(LOG_PAYLOAD, {
        sessionId: SESSION_A, kind: 'tool-result', toolHint: 'bash', toolName: 'bash',
      });
      checks.push(compressed.status === 'compressed'
        ? await checkCompressionAndBypass(core)
        : fail('compression-and-bypass', 'MCO_R22_NOT_COMPRESSED',
          `the log payload was not compressed (${compressed.status})`));
      checks.push(compressed.status === 'compressed'
        ? await checkOriginalByteIdentity(core, compressed)
        : fail('original-byte-identity', 'MCO_R22_NOT_COMPRESSED',
          'the payload was not compressed'));
      checks.push(await checkStoreSessionIsolation(core, store));
      checks.push(await checkMultiOriginalRestore(core));
      const ttlDirectory = path.join(parent, 'ttl-store');
      assertSandboxPaths({ root: parent, paths: { ttlStore: ttlDirectory } });
      checks.push(await checkAuthorityAndTtl(store, ttlDirectory));
    } finally {
      await legacy.close();
    }

    /* --- 6, 7, 8, 9 ---------------------------------------------------- */
    checks.push(await checkPersistentBudgets(parent));
    checks.push(await checkParallelProcesses(parent, childEnvironment));
    checks.push(await checkAbortAndCancellation(parent));
    checks.push(await checkProviderTransport(parent));

    /* --- 10 ------------------------------------------------------------ */
    checks.push(await checkOmpHostIntegration(ompExe));
  } catch (error) {
    checks.push(fail('runner', 'MCO_R22_RUNNER_ERROR',
      `the acceptance runner failed: ${error?.message ?? 'unknown error'}`));
  } finally {
    if (created) await rm(parent, { recursive: true, force: true });
  }
  const executed = checks.filter((check) => check.outcome !== R22_OUTCOME.NOT_EXECUTED);
  return Object.freeze({
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    at: new Date().toISOString(),
    paths: Object.freeze({
      root: sandbox.root,
      home: sandbox.paths.home,
      config: sandbox.paths.config,
      store: sandbox.paths.store,
      ledger: sandbox.paths.ledger,
    }),
    checks: Object.freeze(checks),
    overall: checks.some((check) => check.outcome === R22_OUTCOME.FAIL) ? 'FAIL' : 'PASS',
    executed: executed.length,
    notExecuted: checks.length - executed.length,
  });
}

/**
 * The command line entry point.
 */
async function main() {
  const ompIndex = process.argv.indexOf('--omp');
  const ompExe = ompIndex >= 0 ? process.argv[ompIndex + 1] ?? null : null;
  const report = await runNativeAcceptance({ ompExe });
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`MCO R22 native acceptance — ${report.platform}/${report.arch} — ${report.node}\n`);
    for (const check of report.checks) {
      process.stdout.write(`  ${check.outcome.padEnd(13)} ${check.id}${check.note ? ' — ' + check.note : ''}\n`);
    }
    process.stdout.write(`  overall: ${report.overall}\n`);
  }
  process.exitCode = report.overall === 'PASS' ? 0 : 1;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await main();
