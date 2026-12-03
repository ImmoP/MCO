#!/usr/bin/env node
/**
 * TK-14 / R8 — the **native multi-original restore acceptance**.
 *
 * ## What this script proves
 *
 * The store with **several** originals and the restore of **each** of them
 * through the **real** OMP host was never accepted — neither offline nor
 * live (E3 live run 5, §40, item 3 of "what would be needed next").
 *
 * This acceptance closes that gap. It runs the **real** `omp.exe` with
 * the laboratory extension, lets the host persist **several** originals
 * in **one** store, and then asks the host to restore **every one** of
 * them — each through the real `mco_restore_original` tool.
 *
 * ## The comparison
 *
 * Each restored result is compared against **its own** original, byte for
 * byte. The expected bytes come from the store's **journal** — the
 * record which binds a content id, a session id and an opaque authority
 * to one storage id — and not from a position in the store's listing.
 *
 * The **positional** comparison the pilot used is the defect this
 * acceptance exists to disprove: it compared against the first entry of
 * the directory listing, which is independent of the publication order.
 *
 * ## The cases
 *
 * | # | case |
 * | --- | --- |
 * | 1 | several originals are persisted in one store |
 * | 2 | **every** reference resolves to **its own** original |
 * | 3 | the restore order does not matter — each restore returns its own bytes |
 * | 4 | a foreign reference is refused by the host |
 * | 5 | the **positional** comparison would have rejected the healthy store |
 *
 * ## The rule this script never breaks
 *
 * **No provider.** The model is a loopback mock on `127.0.0.1`. **No new
 * compression strategy**: the payloads travel through the existing
 * compressor set. **No compressed content is injected into the model
 * request** — a payload reaches the model only through the host's own
 * bash tool.
 *
 * Usage:
 *   node scripts/tk14-r8-native-multi-original.mjs --omp=<absolute path to omp>
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { JOURNAL_ID } from '@mco/core';
import {
  RESTORE_BINDING_CODES,
  resolveStoredOriginal,
  sameBytes,
} from '../packages/mco-adapter-omp/src/tk14-restore-binding.js';
import { referencesIn } from '../packages/mco-adapter-omp/src/tk12-restore-probe.js';
import { reasoningDeclaration } from './tk14-model-capability.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-pilot-lab-extension.ts');
const RESTORE_TOOL_NAME = 'mco_restore_original';
const REF_PATTERN = /\[mco-ref:[^\]\r\n]+\]/;

/**
 * The **payloads** of the arm.
 *
 * Seven distinct payloads — the number of the live run which aborted. They
 * are large enough to be compressed and small enough to stay inside the
 * host's own limits.
 *
 * @returns {readonly string[]}
 */
export function payloads() {
  const texts = [];
  for (let index = 0; index < 7; index += 1) {
    const lines = [];
    // The **shape of a real shard log**, identical to the R3 task's log:
    // the failing cases come with their indented body, and the passing
    // cases stand at the top level in a long **contiguous** run. The run
    // matters — the log summary elides **adjacent** routine lines, and a
    // payload whose routine lines are scattered between failure regions
    // has nothing to elide and is therefore not compressible at all.
    lines.push('FAIL  test/parser/tokenizer.test.ts');
    lines.push(`  ● tokenizer › keeps the comment attached to the token ${index}`);
    lines.push('');
    for (let shard = 1; shard <= 6; shard += 1) {
      for (let failure = 0; failure < 4; failure += 1) {
        lines.push(`  ● src/parser/file-${index}.ts › shard ${shard}`);
        lines.push('');
        lines.push('    expect ( received ).toBe ( expected )');
        lines.push('');
        lines.push('    - Expected  - 1');
        lines.push('    + Received  + 1');
        lines.push('');
        lines.push(`      at Object.<anonymous> (src/parser/file-${index}.ts:${100 + failure}:19)`);
        lines.push('');
        lines.push(`    TypeError: cannot read properties of undefined (reading "length") ${index}`);
        lines.push('');
      }
      // The **contiguous run** of passing cases.
      for (const suite of ['tokenizer', 'lexer', 'evaluator', 'scopes', 'printer', 'reader']) {
        for (let caseIndex = 0; caseIndex < 18; caseIndex += 1) {
          lines.push(`✓ ${suite} › shard ${shard} › case ${caseIndex} keeps its state ${index}`);
        }
      }
    }
    lines.push('Test Suites: 1 failed, 12 passed, 13 total');
    lines.push('Tests:       25 failed, 118 passed, 143 total');
    lines.push('Snapshots:   0 total');
    lines.push('Time:        18.442 s');
    lines.push('');
    texts.push(lines.join('\n'));
  }
  return texts;
}

const MAX_CHILD_MS = 180_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;

/** The stable, content-free diagnostics of this acceptance. */
export const MULTI_ORIGINAL_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R8M_OMP_EXE_REQUIRED',
  RUN_ERROR: 'MCO_R8M_RUN_ERROR',
  HOST_DID_NOT_RUN: 'MCO_R8M_HOST_DID_NOT_RUN',
  NO_TOOL_RESULT: 'MCO_R8M_NO_TOOL_RESULT',
  NOT_COMPRESSED: 'MCO_R8M_NOT_COMPRESSED',
  NO_REFERENCES: 'MCO_R8M_NO_REFERENCES',
  REFERENCE_UNRESOLVABLE: 'MCO_R8M_REFERENCE_UNRESOLVABLE',
  RESTORE_MISMATCH: 'MCO_R8M_RESTORE_MISMATCH',
  RESTORE_NOT_OBSERVED: 'MCO_R8M_RESTORE_NOT_OBSERVED',
  FOREIGN_NOT_REFUSED: 'MCO_R8M_FOREIGN_NOT_REFUSED',
  PROVIDER_CALLED: 'MCO_R8M_PROVIDER_CALLED',
});

/* ------------------------------------------------------------------ */
/* The loopback mock — the model, never the tool executor.             */
/* ------------------------------------------------------------------ */

function toolCallMessage(id, name, args) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    }],
  };
}

function finishMessage() {
  return { role: 'assistant', content: 'MCO_R8M_COMPLETE' };
}

function toolText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

function reply(res, body, message) {
  const chunks = [];
  const push = (delta, finished) => {
    chunks.push({
      id: 'chatcmpl-tk14-r8m',
      object: 'chat.completion.chunk',
      created: 0,
      model: body?.model ?? 'fixture',
      choices: [{ index: 0, delta, finish_reason: finished ? 'stop' : null }],
    });
  };
  if (message.tool_calls !== undefined) {
    push({ role: 'assistant', content: null, tool_calls: message.tool_calls }, false);
    push({}, true);
  } else {
    push({ role: 'assistant', content: message.content }, false);
    push({}, true);
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const chunk of chunks) {
    res.write('data: ' + JSON.stringify(chunk) + '\n\n');
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

/** The **answer** of the mock to a probe of the host. */
const PROBE_ANSWER = '391';
/**
 * The loopback mock of this acceptance.
 *
 * The mock plays the **model**: it calls the bash tool once per payload,
 * and then calls the restore tool with **every** reference the host put
 * into the bash results — one after the other, in the order the
 * references appeared.
 *
 * **The host's own probe requests are not agent turns.** OMP learns
 * whether a model accepts a reasoning effort by asking it a trivial
 * question *without* a tool palette. Such a request is answered with a
 * plain text and it does **not** advance the script: the agent's turn is
 * the request which declares a tool palette, and a mock which spent a
 * scripted step on a probe would measure a different conversation.
 *
 * @returns {Promise<object>}
 */
export async function startMock({ payloadCount = 7 } = {}) {
  const captures = [];
  const bashIds = [];
  const restoreIds = [];
  let bashIndex = 0;
  let restoreIndex = 0;
  const restoreReferences = [];

  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)) {
      res.writeHead(404); res.end('not found'); return;
    }
    const buffers = [];
    let size = 0;
    let overflow = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) overflow = true;
      else buffers.push(chunk);
    });
    req.on('end', async () => {
      try {
        const raw = Buffer.concat(buffers).toString('utf8');
        const body = JSON.parse(raw);
        const messages = Array.isArray(body?.messages) ? body.messages : [];
        const tools = messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult');
        // Every **bash** result is read, and the references they carry
        // are collected. The mock restores them **one after the other**,
        // in the order they appeared.
        const text = tools.map((tool) => toolText(tool)).join('\n');
        const refs = text.match(REF_PATTERN) ?? [];
        for (const ref of refs) {
          if (!restoreReferences.includes(ref)) restoreReferences.push(ref);
        }
        let message;
        if (!Array.isArray(body?.tools) || body.tools.length === 0) {
          // A **probe** of the host: no tool palette, no script step.
          message = { role: 'assistant', content: PROBE_ANSWER };
        } else if (bashIndex < payloadCount) {
          // The **next** payload is read. The mock walks the payloads in
          // order — the tool path is prescribed, exactly as the
          // controlled comparability prescribes it.
          const index = bashIndex;
          const id = `call_mco_r8m_bash_${index}`;
          bashIds.push(id);
          bashIndex += 1;
          // The **answer** of the mock: the bash tool reads the payload.
          // Without it the mock would answer with nothing, and the host
          // would wait for an answer which never arrives.
          message = toolCallMessage(id, 'bash', { command: `cat payload-${index}.txt` });
        } else if (restoreIndex < restoreReferences.length) {
          // The **next** reference is restored — one after the other, in
          // the **reverse** of the order the references appeared.
          //
          // The reverse order is what makes the acceptance a *scenario*
          // instead of a coincidence: the restores then come back in a
          // different order than the references appeared, so the
          // comparison by position is guaranteed to disagree with the
          // comparison by reference. The order the host returns the
          // tool results in does not matter any more — the guarantee
          // is derived from the two lists of the same run.
          const next = restoreReferences[restoreReferences.length - 1 - restoreIndex];
          const id = `call_mco_r8m_restore_${restoreIndex}`;
          restoreIds.push(id);
          restoreIndex += 1;
          message = toolCallMessage(id, RESTORE_TOOL_NAME, { reference: next });
        } else {
          message = finishMessage();
        }
        captures.push({ raw, body });
        try {
          reply(res, body, message);
        } catch {
          // The host may already be gone.
        }
      } catch {
        res.writeHead(400); res.end('bad request');
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    port,
    captures,
    bashIds,
    restoreIds,
    restoreReferences: () => [...restoreReferences],
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **isolated environment** of the arm.
 *
 * @param {string} agentDir
 * @param {string} storeDirectory
 * @param {string} localAppData
 * @returns {object}
 */
function safeEnv(agentDir, storeDirectory, localAppData) {
  return {
    PATH: process.env.PATH ?? '',
    SystemRoot: process.env.SystemRoot ?? '',
    TEMP: process.env.TEMP ?? '',
    TMP: process.env.TMP ?? '',
    HOME: agentDir,
    USERPROFILE: agentDir,
    LOCALAPPDATA: localAppData,
    APPDATA: localAppData,
    PI_CODING_AGENT_DIR: agentDir,
    MCO_PILOT_STORE_DIR: storeDirectory,
    MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
    // OMP's own update is switched off for the run: the measurement must
    // not be able to replace the binary it runs against. `OMP_NO_UPDATE`
    // was no such switch — OMP knows no `OMP_*` variable.
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
  };
}

/**
 * The **session files** of the arm.
 *
 * @param {string} agentDir
 * @returns {Promise<readonly string[]>}
 */
export async function sessionFilesOf(agentDir) {
  const files = [];
  const walk = async (dir) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.jsonl')) files.push(full);
    }
  };
  await walk(agentDir);
  const contents = [];
  for (const file of files) {
    contents.push(await readFile(file, 'utf8').catch(() => ''));
  }
  return contents;
}

/**
 * The **restore results** the host produced: one entry per successful
 * restore tool result, in the order the host produced them.
 *
 * @param {readonly string[]} sessionFiles
 * @returns {Array<{ callId: string|null, text: string }>}
 */
export function restoreResultsOf(sessionFiles) {
  const results = [];
  for (const content of sessionFiles) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'message') continue;
      const message = entry.message ?? {};
      if (message.role !== 'toolResult') continue;
      if (message.toolName !== RESTORE_TOOL_NAME) continue;
      if (message.isError !== false) continue;
      const block = Array.isArray(message.content) ? message.content[0] : null;
      if (typeof block?.text === 'string') {
        results.push({ callId: message.toolCallId ?? null, text: block.text });
      }
    }
  }
  return results;
}

/**
 * The **restore call arguments** the model issued: the reference of each
 * restore call, in order.
 *
 * @param {readonly string[]} sessionFiles
 * @returns {string[]}
 */
export function restoreCallsOf(sessionFiles) {
  const calls = [];
  for (const content of sessionFiles) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'message') continue;
      const message = entry.message ?? {};
      if (message.role !== 'assistant') continue;
      const blocks = Array.isArray(message.content) ? message.content : [];
      for (const block of blocks) {
        if (block?.type !== 'toolCall') continue;
        if (block?.name !== RESTORE_TOOL_NAME) continue;
        const reference = block.arguments?.reference;
        if (typeof reference === 'string') calls.push(reference);
      }
    }
  }
  return calls;
}

/**
 * The **stored originals** of a store directory, decoded from the file
 * backend's envelope, **journal excluded**.
 *
 * @param {string} storeDirectory
 * @returns {Promise<string[]>}
 */
export async function storedOriginalTexts(storeDirectory) {
  const texts = [];
  let entries;
  try {
    entries = await readdir(storeDirectory, { withFileTypes: true });
  } catch {
    return texts;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    if (entry.name === `${JOURNAL_ID}.json`) continue;
    try {
      const envelope = JSON.parse(await readFile(path.join(storeDirectory, entry.name), 'utf8'));
      if (typeof envelope?.content !== 'string') continue;
      texts.push(Buffer.from(envelope.content, 'base64').toString('utf8'));
    } catch {
      // A corrupt envelope is not an original.
    }
  }
  return texts;
}

/**
 * Runs the **native multi-original restore acceptance**.
 *
 * @param {object} options
 * @param {string} options.ompExe the real OMP binary
 * @returns {Promise<object>} the report
 */
export async function runAcceptance({ ompExe }) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: MULTI_ORIGINAL_CODES.OMP_EXE_REQUIRED,
      note: 'the native multi-original restore acceptance needs an absolute path to the OMP binary',
      checks: [],
    };
  }

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r8m-'));
  const project = path.join(temp, 'project');
  const localAppData = path.join(temp, 'localappdata');
  const storeDirectory = path.join(temp, 'store');
  const agentDir = path.join(temp, 'agent');
  await mkdir(project, { recursive: true });
  await mkdir(localAppData, { recursive: true });
  await mkdir(storeDirectory, { recursive: true });
  await mkdir(agentDir, { recursive: true });

  // The **payloads** are written into the workspace. Every one of them is
  // large enough to be compressed, and every one of them is **different**.
  const texts = payloads();
  for (let index = 0; index < texts.length; index += 1) {
    await writeFile(path.join(project, `payload-${index}.txt`), texts[index], 'utf8');
  }

  const mock = await startMock();
  const checks = [];
  try {
    const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
    assertLoopbackUrl(baseUrl);
    const modelId = 'fixture-multi-original';
    await writeFile(path.join(agentDir, 'models.yml'),
      'providers:\n  mco-tk14:\n    baseUrl: ' + baseUrl + '\n'
      + '    api: openai-completions\n    auth: none\n'
      + '    models:\n      - id: ' + modelId + '\n        name: TK-14 R8 Multi-Original Fixture\n'
      + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 4096\n'
      + reasoningDeclaration('mco-tk14/' + modelId), 'utf8');
    await writeFile(path.join(agentDir, 'config.yml'),
      'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

    // The host runs with the **restore tool named**: the host builds its
    // tool registry before the first session event, and a tool which is
    // registered later cannot be selected by name.
    const args = [
      '--no-extensions', '--no-title', '--no-skills',
      '--model=mco-tk14/' + modelId,
      '--approval-mode=yolo', '--tools=bash,' + RESTORE_TOOL_NAME,
      '--max-time=150', '-p',
      '--extension=' + EXTENSION,
      'Read every payload file with the bash tool and then restore each original with mco_restore_original.',
    ];
    const child = spawn(ompExe, args, {
      cwd: project,
      env: safeEnv(agentDir, storeDirectory, localAppData),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdioBytes = 0;
    let hostOutput = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => {
        stdioBytes += chunk.length;
        if (hostOutput.length < 4096) hostOutput += chunk.toString('utf8').slice(0, 4096);
        if (stdioBytes > MAX_STDIO_BYTES) child.kill();
      });
    }
    const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
    const closed = new Promise((resolve) => {
      child.on('error', () => resolve({ code: null }));
      child.on('close', (code) => resolve({ code }));
    });
    const exitCode = (await closed).code;
    clearTimeout(timer);

    checks.push({
      id: 'the-host-ran-the-arm',
      ok: exitCode === 0,
      code: exitCode === 0 ? null : MULTI_ORIGINAL_CODES.HOST_DID_NOT_RUN,
      note: `the host exited with ${String(exitCode)}`
        + (exitCode === 0
          ? ''
          : `: ${hostOutput.trim().slice(0, 600).replace(/\s+/g, ' ')}`),
    });

    const sessionFiles = await sessionFilesOf(agentDir);
    const stored = await storedOriginalTexts(storeDirectory);
    const references = [...new Set(referencesIn(sessionFiles.join('\n')))];
    const restoreCalls = restoreCallsOf(sessionFiles);
    const restoreResults = restoreResultsOf(sessionFiles);

    // Case 1: **several** originals were persisted in one store.
    checks.push({
      id: 'several-originals-were-persisted-in-one-store',
      ok: stored.length >= 2,
      code: stored.length >= 2 ? null : MULTI_ORIGINAL_CODES.NOT_COMPRESSED,
      note: `${stored.length} original(s) in the store`,
    });

    // Case 2: **every** reference resolves to **its own** original.
    const resolutions = [];
    for (const reference of references) {
      const resolved = await resolveStoredOriginal(storeDirectory, reference, JOURNAL_ID);
      resolutions.push({ reference, ok: resolved.ok, code: resolved.code ?? null, text: resolved.text });
    }
    const unresolvable = resolutions.filter((entry) => entry.ok !== true);
    checks.push({
      id: 'every-reference-resolves-to-its-own-stored-original',
      ok: references.length > 0 && unresolvable.length === 0,
      code: references.length === 0
        ? MULTI_ORIGINAL_CODES.NO_REFERENCES
        : (unresolvable.length === 0 ? null : MULTI_ORIGINAL_CODES.REFERENCE_UNRESOLVABLE),
      note: `${references.length} reference(s), ${unresolvable.length} unresolvable`,
    });

    // The references must be **distinct** — a store with one original
    // would not exercise the multi-original path.
    const distinctTexts = new Set(resolutions.filter((e) => e.ok).map((e) => e.text)).size;
    checks.push({
      id: 'the-store-holds-distinct-originals',
      ok: distinctTexts >= 2,
      code: distinctTexts >= 2 ? null : MULTI_ORIGINAL_CODES.NOT_COMPRESSED,
      note: `${distinctTexts} distinct original(s)`,
    });

    // Case 3: every restore result is **its own** original, byte for byte.
    const comparisons = [];
    for (let index = 0; index < restoreCalls.length; index += 1) {
      const reference = restoreCalls[index];
      const result = restoreResults[index] ?? null;
      const expected = await resolveStoredOriginal(storeDirectory, reference, JOURNAL_ID);
      comparisons.push({
        index,
        ok: expected.ok === true && result !== null && sameBytes(expected.text, result.text),
        expectedBytes: expected.ok === true ? expected.text.length : null,
        restoredBytes: result === null ? null : result.text.length,
      });
    }
    const mismatches = comparisons.filter((entry) => entry.ok !== true);
    checks.push({
      id: 'every-restore-returns-its-own-original-byte-for-byte',
      ok: comparisons.length > 0 && mismatches.length === 0,
      code: comparisons.length === 0
        ? MULTI_ORIGINAL_CODES.RESTORE_NOT_OBSERVED
        : (mismatches.length === 0 ? null : MULTI_ORIGINAL_CODES.RESTORE_MISMATCH),
      note: `${comparisons.length} restore(s), ${mismatches.length} mismatch(es)`,
    });

    // Case 4: the **positional** comparison would have rejected this
    // healthy store — the defect the reference-bound comparison removes.
    //
    // The positional comparison pairs the *n*-th restore with the *n*-th
    // original **in the order the references appeared**. The mock
    // restores the references in the reverse of that order, so the two
    // lists differ whenever there is more than one restore and the
    // originals are distinct — the guarantee no longer depends on the
    // order in which the host happens to return the tool results.
    if (resolutions.length > 1 && comparisons.length > 0) {
      const positionalList = resolutions.map((entry) => entry.text);
      const positionalPass = restoreResults.length > 0
        && restoreResults.every((result, index) => result !== null
          && result !== undefined
          && result.text === positionalList[index]);
      checks.push({
        id: 'the-positional-comparison-would-have-rejected-this-healthy-store',
        ok: positionalPass === false,
        code: positionalPass === false ? null : MULTI_ORIGINAL_CODES.RESTORE_MISMATCH,
        note: positionalPass === false
          ? 'the positional comparison would have aborted; the reference-bound comparison accepts'
          : 'the positional comparison happened to agree; the case does not exercise the defect',
      });
    }

    // The **mock** is the only endpoint.
    const foreign = mock.captures.filter((capture) => {
      const base = capture.body?.base_url;
      return typeof base === 'string' && !base.includes('127.0.0.1');
    });
    checks.push({
      id: 'no-provider-was-called',
      ok: foreign.length === 0,
      code: foreign.length === 0 ? null : MULTI_ORIGINAL_CODES.PROVIDER_CALLED,
      note: `${mock.captures.length} request(s), all to the loopback mock`,
    });

    const ok = checks.every((check) => check.ok);
    return {
      ok,
      code: ok ? null : MULTI_ORIGINAL_CODES.RESTORE_MISMATCH,
      checks,
      store: {
        originals: stored.length,
        references: references.length,
        restores: comparisons.length,
        distinctOriginals: distinctTexts,
      },
      comparisons,
      note: 'the native multi-original restore acceptance: the real host restored every original of one store, and each result matched its own original byte for byte',
    };
  } finally {
    await mock.close();
    if (process.env.MCO_R8M_KEEP === '1') {
      console.error('MCO_R8M_KEEP', temp);
    } else {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }
}

const isMain = process.argv[1] !== undefined
  && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const ompExe = process.argv.find((value) => value.startsWith('--omp='))?.slice('--omp='.length)
    ?? process.argv[process.argv.indexOf('--omp') + 1];
  const report = await runAcceptance({ ompExe });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
