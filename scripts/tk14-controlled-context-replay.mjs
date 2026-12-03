#!/usr/bin/env node
/**
 * TK-14 / R10 — the **controlled context replay**.
 *
 * ## What this file is for
 *
 * The autonomous pilot (`scripts/real-model-pilot.mjs`) measures the
 * **end-to-end** effect of the MCO compression: an agent decides which
 * tools to call, how often it calls them and when it reads the original
 * again. Every figure it reports therefore mixes the compression with the
 * agent's own behaviour — and the live runs of the 15.11.2026 showed how
 * far that mixture can go: one run reported a token figure for an arm in
 * which **no** tool result was compressed at all.
 *
 * This file measures the **immediate** effect instead. It prepares **two**
 * model contexts which are identical except for **one** position — the
 * tool output — and sends both to the **same** route. The model never
 * chooses a tool path, because the path is already in the context.
 *
 * ## The two contexts
 *
 * | arm | the tool output |
 * | --- | --- |
 * | **native** | the uncompressed tool output of the **native OMP host** |
 * | **mco** | the **same** tool output after the **existing MCO extension** processed it — the version the host actually published |
 *
 * The compressed arm is **not** a summary which this file wrote. It is the
 * output of the product's own compression path: on the authoritative path
 * (`--source=host`) the **real OMP host** runs the **real laboratory
 * extension** and the bytes are read out of the request the host really
 * sent; on the hermetic path (`--source=hook`) the product's own core and
 * the product's own safe-patch producer produce the published text. When
 * both paths are available, the preflight compares them byte for byte.
 *
 * ## What it refuses
 *
 * - **No provider call without an E3 release.** The default mode is the
 *   offline preflight. A live run needs `--e3-approval` **and**
 *   `--human-e3-approved`, exactly like the pilot, and the E3 release of
 *   the pilot's A/B pairs does **not** cover this setup: R10 is a changed
 *   experimental design and needs its own release.
 * - **No loopback model for a token measurement.** The live path inherits
 *   the pilot's endpoint gates, so a loopback endpoint is refused there
 *   (`PILOT_ENDPOINT_IS_LOOPBACK`). A loopback mock is used by the
 *   **tests**, never by a measurement.
 * - **No second HTTP allowlist.** The one documented exception (the
 *   tailnet gateway) is inherited unchanged, together with its active
 *   Tailscale proof.
 * - **No reclassification of the pilot's results.** This file writes its
 *   own artefacts (`artifacts/tk14-r10/*.json`), never touches the
 *   pilot's artefacts and carries an explicit **separation** block.
 *
 * ## What it never claims
 *
 * A successful context replay is **not** evidence of a saving by an
 * autonomous agent. It isolates the immediate token effect of the
 * compression and nothing else. The two measurements are reported
 * separately and are never merged.
 *
 * ## What is never persisted
 *
 * The **request bodies** and every **secret**. The artefact carries
 * hashes, byte lengths and structural metadata instead: the shape of the
 * two contexts, the size of the tool output in each arm, the provider's
 * own usage figures and the quality check of the two answers.
 *
 * Usage:
 *   node scripts/tk14-controlled-context-replay.mjs --omp <absolute path to omp>
 *   node scripts/tk14-controlled-context-replay.mjs --omp <path> \
 *     --model manifest/minimax/MiniMax-M3-subscription \
 *     --endpoint http://100.64.0.10:2100/v1 \
 *     --e3-approval <token> --human-e3-approved --access-model flat_rate
 */

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createCompressorRegistry,
  createCompressorSetA,
  createCompressorSetB,
  createCoreE2E,
  DENSE_LINE_SUMMARY_MARKER,
  LOG_SUMMARY_MARKER,
  SEARCH_SUMMARY_MARKER,
  TABULAR_SUMMARY_MARKER,
} from '@mco/core';

import {
  createDurableStore,
  createDurableStoreLifecycle,
} from '../packages/mco-adapter-omp/src/tk12-durable-store.js';
import {
  prepareOmpSafePatch,
  stripWallTimeNotice,
} from '../packages/mco-adapter-omp/src/tk11-safe-mode.js';
import { buildTestLog } from './build-tk14-r3-tasks.mjs';
import {
  checkR3CompressionSufficiency,
  checkTaskSuccess,
} from './tk14-r4-task-set.mjs';
import { carriesWallTimeNotice } from '../packages/mco-adapter-omp/src/tk14-tool-result-bytes.js';
import {
  PRESCRIBED_PATH,
  receivedTextOf,
  runArm,
  sessionFilesOf,
  startMock,
} from './tk14-r8-controlled-comparability.mjs';
import {
  ACCESS_MODELS,
  PILOT_ARMS,
  E3_VARIABLE,
  PILOT_CODES,
  PILOT_PROVIDER_KEY_VARIABLE,
  checkPreconditions,
  checkTailscaleRoute,
  extensionReport,
  httpExceptionFor,
  tailscaleProbe,
  tokenStructure,
} from './real-model-pilot.mjs';
import {
  RESPONSE_OUTCOMES,
  classifyResponse,
  parseProviderBody,
} from './tk14-response-contract.mjs';
import { EgressBudget } from './tk14-egress-budget.mjs';
import {
  HTTP_BODY_CODES,
  decodeHttpBody,
  sha256Of,
  wireEvidence,
} from './tk14-http-body.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The R3 log fixture: the payload both arms carry. */
export const R3_FIXTURE = Object.freeze({
  path: 'fixtures/tk14-r3/task1-test-log.txt',
  bytes: 39_325,
});

/** The two arms of the replay. */
export const REPLAY_ARMS = Object.freeze({ NATIVE: 'native', MCO: 'mco' });

/** The arm order. The native arm runs first: it is the reference. */
export const REPLAY_ARM_ORDER = Object.freeze([REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO]);

/**
 * The **prescribed** tool path of the prepared contexts.
 *
 * The path is fixed, because the model must not choose it: the whole
 * point of the replay is that the difference between the two contexts is
 * the compression and nothing else. The call id is a **fresh, prescribed**
 * token — the replay rebuilds the *context*, it does not resume a host
 * session, and the id is opaque.
 */
export const REPLAY_TOOL = Object.freeze({
  name: 'bash',
  command: PRESCRIBED_PATH.command,
  file: PRESCRIBED_PATH.file,
  callId: 'call_mco_r10_bash_0001',
});

/**
 * The **system instructions** of both arms.
 *
 * Identical in both arms, and free of any hint about the answer: it names
 * no file, no line and no message.
 */
export const REPLAY_SYSTEM = [
  'You are a meticulous software engineer who reads the output of a test run.',
  'Answer with a list, one line per failing test case.',
  'Use only the tool output in the conversation; do not guess and do not invent failures.',
].join(' ');

/**
 * The **task** of both arms.
 *
 * It asks for the four failure locations **and** their messages, and it
 * names neither a file, nor a line, nor a message. The payload reaches the
 * model only through the tool output, which is the one position where the
 * two arms differ.
 */
export const REPLAY_TASK = [
  `The tool output below is the complete content of \`${REPLAY_TOOL.file}\`, the output of a test run.`,
  'Report every failing test case: for each one, give the file, the line number and the error message.',
  'Answer as a list, one line per failure, in the form `file:line — message`.',
].join(' ');

/**
 * The **generation parameters** of both arms.
 *
 * They are part of the measurement: a comparison in which the two arms
 * were generated differently would measure the difference of the
 * parameters and not the difference of the compression.
 */
export const REPLAY_GENERATION = Object.freeze({
  temperature: 0,
  top_p: 1,
  max_tokens: 1024,
  stream: false,
});

/**
 * The **placements** of the tool output in the context.
 *
 * - `tool` — the faithful shape: an assistant message with the prescribed
 *   tool call, followed by the tool result. This is what the host sends.
 * - `text` — the fallback shape: the tool output as a second user
 *   message. It exists because a route which refuses a tool-role message
 *   would otherwise block the measurement entirely. Both placements put
 *   the tool output in **one** position, and the position is the same in
 *   both arms.
 */
export const REPLAY_PLACEMENTS = Object.freeze(['tool', 'text']);

/**
 * The **summary markers** the laboratory may publish.
 *
 * The same list the laboratory extension uses (`fixtures/tk14-pilot-lab-extension.ts`):
 * the product's own two markers plus the three which the TK-14
 * admissibility measurement admitted.
 */
export const REPLAY_SUMMARY_MARKERS = Object.freeze([
  LOG_SUMMARY_MARKER,
  DENSE_LINE_SUMMARY_MARKER,
  SEARCH_SUMMARY_MARKER,
  TABULAR_SUMMARY_MARKER,
]);

/** The route a later live run is pinned to. */
export const REPLAY_ROUTE = Object.freeze({
  model: 'manifest/minimax/MiniMax-M3-subscription',
  accessModel: ACCESS_MODELS.FLAT_RATE,
  fallback: 'none',
  note: 'the pinned subscription route; no automatic fallback, no second route',
});

/**
 * The **diagnostics** of this acceptance.
 *
 * The codes the pilot already owns are reused verbatim (the E3 gate, the
 * loopback refusal, the route drift); the codes below are the ones which
 * are specific to the replay.
 */
export const REPLAY_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R10_OMP_EXE_REQUIRED',
  PREPARATION_FAILED: 'MCO_R10_PREPARATION_FAILED',
  NATIVE_REFERENCE_MISMATCH: 'MCO_R10_NATIVE_REFERENCE_MISMATCH',
  COMPRESSION_NOT_PUBLISHED: 'MCO_R10_COMPRESSION_NOT_PUBLISHED',
  CONTEXTS_DIFFER: 'MCO_R10_CONTEXTS_DIFFER',
  COMPRESSION_INSUFFICIENT: 'MCO_R10_COMPRESSION_INSUFFICIENT',
  GENERATION_DIFFERS: 'MCO_R10_GENERATION_DIFFERS',
  REQUEST_LIMIT_TOO_LOW: 'MCO_R10_REQUEST_LIMIT_TOO_LOW',
  PROVIDER_ERROR: 'MCO_R10_PROVIDER_ERROR',
  USAGE_UNREPORTED: 'MCO_R10_USAGE_UNREPORTED',
  SOURCES_DISAGREE: 'MCO_R10_SOURCES_DISAGREE',
  HOST_CAPTURE_FAILED: 'MCO_R10_HOST_CAPTURE_FAILED',
  NO_ANSWER: 'MCO_R10_NO_ANSWER',
  EGRESS_BUDGET_MISSING: 'MCO_R10_EGRESS_BUDGET_MISSING',
});

/** The limits of the replay. */
export const REPLAY_LIMITS = Object.freeze({
  maxRequests: 2,
  timeoutMs: 120_000,
  maxBodyBytes: 4 * 1024 * 1024,
  maxAnswerBytes: 256 * 1024,
});

/* ------------------------------------------------------------------ */
/* The context builder.                                                 */
/* ------------------------------------------------------------------ */

/**
 * The sha256 of a string or a buffer, as the hex digest.
 *
 * The helper lives in the wire module, because the wire is what is
 * hashed: the body as the parser read it and the bytes as they arrived
 * are two different hashes of two different byte sequences. It is
 * re-exported here so that the callers of the replay keep one import
 * path and there is only one implementation.
 */
export { sha256Of };

/**
 * The **messages** of one arm.
 *
 * The tool output sits in exactly one position, and the position is the
 * same in both arms. Nothing else differs: the system instructions, the
 * task and the prescribed tool call are literals.
 *
 * @param {object} options
 * @param {string} options.toolOutput the tool output of the arm
 * @param {'tool'|'text'} [options.placement] where the tool output sits
 * @returns {object[]}
 */
export function buildReplayMessages({ toolOutput, placement = 'tool' } = {}) {
  if (typeof toolOutput !== 'string') {
    throw new TypeError('the tool output must be a string');
  }
  if (placement === 'tool') {
    return [
      { role: 'system', content: REPLAY_SYSTEM },
      { role: 'user', content: REPLAY_TASK },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: REPLAY_TOOL.callId,
          type: 'function',
          function: {
            name: REPLAY_TOOL.name,
            arguments: JSON.stringify({ command: REPLAY_TOOL.command }),
          },
        }],
      },
      { role: 'tool', tool_call_id: REPLAY_TOOL.callId, content: toolOutput },
    ];
  }
  if (placement === 'text') {
    return [
      { role: 'system', content: REPLAY_SYSTEM },
      { role: 'user', content: REPLAY_TASK },
      { role: 'user', content: toolOutput },
    ];
  }
  throw new TypeError(`the placement ${String(placement)} is unknown`);
}

/**
 * The **metadata** of one request body.
 *
 * It carries the hashes, the lengths and the structure — never the body
 * itself. The body would contain the whole payload, and the artefact must
 * not persist it.
 *
 * @param {object} body the request body
 * @param {number} toolIndex the index of the message which carries the tool output
 * @returns {object}
 */
export function contextMeta(body, toolIndex) {
  const raw = JSON.stringify(body);
  return {
    requestSha256: createHash('sha256').update(raw, 'utf8').digest('hex'),
    requestBytes: Buffer.byteLength(raw, 'utf8'),
    model: body.model ?? null,
    generation: { ...REPLAY_GENERATION },
    toolIndex,
    messages: body.messages.map((message, index) => ({
      index,
      role: message.role,
      contentBytes: typeof message.content === 'string'
        ? Buffer.byteLength(message.content, 'utf8')
        : 0,
      hasToolCalls: Array.isArray(message.tool_calls) ? message.tool_calls.length : 0,
    })),
  };
}

/**
 * Builds the **two contexts** of the replay.
 *
 * The two bodies are built from the same literals; only the tool output
 * differs. The comparison which proves it is `compareReplayContexts`.
 *
 * @param {object} options
 * @param {string} options.nativeText the uncompressed tool output
 * @param {string} options.mcoText the published, compressed tool output
 * @param {string} options.model the wire model id
 * @param {'tool'|'text'} [options.placement]
 * @returns {{ model: string, placement: string, arms: Record<string, object> }}
 */
export function buildReplayContexts({ nativeText, mcoText, model, placement = 'tool' } = {}) {
  const texts = { [REPLAY_ARMS.NATIVE]: nativeText, [REPLAY_ARMS.MCO]: mcoText };
  const arms = {};
  for (const arm of REPLAY_ARM_ORDER) {
    const messages = buildReplayMessages({ toolOutput: texts[arm], placement });
    const body = { model, messages, ...REPLAY_GENERATION };
    const toolIndex = messages.length - 1;
    arms[arm] = {
      arm,
      body,
      toolIndex,
      toolOutput: texts[arm],
      meta: contextMeta(body, toolIndex),
    };
  }
  return { model, placement, arms };
}

/**
 * Compares the **two contexts**.
 *
 * The comparison masks the one position which is allowed to differ and
 * compares everything else byte for byte. A difference anywhere else —
 * a message, a parameter, the model — is reported, never smoothed over.
 *
 * @param {{ arms: Record<string, object> }} contexts
 * @returns {{ identicalExceptToolOutput: boolean, differences: object[],
 *   toolOutputsDiffer: boolean, model: string|null, generation: object|null }}
 */
export function compareReplayContexts(contexts) {
  const native = contexts?.arms?.[REPLAY_ARMS.NATIVE];
  const mco = contexts?.arms?.[REPLAY_ARMS.MCO];
  const differences = [];
  if (native === undefined || mco === undefined) {
    return {
      identicalExceptToolOutput: false,
      differences: [{ id: 'both-arms-present', detail: 'one of the two arms is missing' }],
      toolOutputsDiffer: false,
      model: null,
      generation: null,
    };
  }
  const mask = (arm) => {
    const clone = JSON.parse(JSON.stringify(arm.body));
    clone.messages[arm.toolIndex].content = '<tool-output>';
    return JSON.stringify(clone);
  };
  if (mask(native) !== mask(mco)) {
    differences.push({
      id: 'the-contexts-are-identical-outside-the-tool-output',
      detail: 'the two bodies differ outside the tool output',
    });
  }
  if (native.toolIndex !== mco.toolIndex) {
    differences.push({
      id: 'the-tool-output-sits-in-the-same-position',
      detail: `${native.toolIndex} against ${mco.toolIndex}`,
    });
  }
  const generationNative = JSON.stringify(native.meta.generation);
  const generationMco = JSON.stringify(mco.meta.generation);
  if (generationNative !== generationMco) {
    differences.push({
      id: 'the-generation-settings-are-identical',
      detail: `${generationNative} against ${generationMco}`,
    });
  }
  if (native.meta.model !== mco.meta.model) {
    differences.push({
      id: 'the-model-is-identical',
      detail: `${String(native.meta.model)} against ${String(mco.meta.model)}`,
    });
  }
  const toolOutputsDiffer = native.toolOutput !== mco.toolOutput;
  if (!toolOutputsDiffer) {
    differences.push({
      id: 'the-two-tool-outputs-differ',
      detail: 'the two arms carry the same tool output: the comparison would measure nothing',
    });
  }
  return {
    identicalExceptToolOutput: differences.length === 0,
    differences,
    toolOutputsDiffer,
    model: native.meta.model,
    generation: native.meta.generation,
  };
}

/* ------------------------------------------------------------------ */
/* The preparation — the two tool-output variants.                     */
/* ------------------------------------------------------------------ */

/**
 * The **tool-result event** of the native OMP host.
 *
 * The shape is the one the host produces (`details` with exactly four
 * keys, one text block) — it is what the product's own patchability check
 * demands, and a shape it refuses is a shape the host does not have.
 *
 * @param {string} text the tool result's text
 * @returns {object}
 */
export function toolResultEvent(text) {
  return {
    toolName: REPLAY_TOOL.name,
    toolCallId: REPLAY_TOOL.callId,
    isError: false,
    content: [{ type: 'text', text }],
    details: {
      wallTimeNoticeEmitted: false,
      timeoutSeconds: 30,
      wallTimeMs: 1,
      trace: { script: 'cat test-run.log', history: [], units: 'ms' },
    },
  };
}

/**
 * The **published** text of a compressed tool result.
 *
 * The product's own path: the core compresses, the safe-patch producer
 * validates the candidate against the event and returns the change the
 * host publishes. The text which comes out of this function is the text
 * the model receives — not a summary this file wrote.
 *
 * @param {object} options
 * @param {string} options.text the uncompressed tool output
 * @param {string} options.storeDirectory the isolated store of the run
 * @param {string} [options.sessionId]
 * @returns {Promise<object>}
 */
export async function publishThroughHook({ text, storeDirectory, sessionId = 'tk14-r10-replay' }) {
  const handle = await createDurableStore({ directory: storeDirectory, preference: 'files' });
  const lifecycle = createDurableStoreLifecycle({ store: handle.store, handle });
  try {
    const opened = await lifecycle.open();
    if (opened.ok !== true) {
      return { ok: false, code: opened.code ?? 'MCO_R10_STORE_OPEN_FAILED', published: null };
    }
    const registry = createCompressorRegistry([
      ...createCompressorSetA(),
      ...createCompressorSetB(),
    ]);
    const core = createCoreE2E({ store: handle.store, registry, policy: { mode: 'apply' } });
    const result = await core.compress(text, {
      sessionId,
      kind: 'tool-result',
      toolHint: REPLAY_TOOL.name,
      toolName: REPLAY_TOOL.name,
      toolCallId: REPLAY_TOOL.callId,
    });
    if (result?.status !== 'compressed' || result?.reversibility !== 'R'
        || typeof result.text !== 'string') {

      return {
        ok: false,
        code: 'MCO_R10_COMPRESSION_REFUSED',
        published: null,
        reason: result?.reason ?? 'the core did not compress the payload',
      };
    }
    const patch = prepareOmpSafePatch(toolResultEvent(text), result.text, REPLAY_SUMMARY_MARKERS);
    if (patch === undefined) {
      return {
        ok: false,
        code: 'MCO_R10_PATCH_REFUSED',
        published: null,
        reason: 'the safe-patch producer refused the compressed candidate',
      };
    }
    return {
      ok: true,
      code: null,
      published: patch.content[0].text,
      strategy: result.strategyId ?? null,
      reversibility: result.reversibility,
      originalBytes: Buffer.byteLength(text, 'utf8'),
      publishedBytes: Buffer.byteLength(patch.content[0].text, 'utf8'),
    };
  } finally {
    await lifecycle.close().catch(() => undefined);
    await handle.close().catch(() => undefined);
  }
}

/**
 * The **compression sufficiency** of the compressed tool output.
 *
 * It is the R3 check, unchanged: it reads the bytes the model receives and
 * asks whether every failure location and every failure message survived.
 * It never reads a sentence the model wrote — that is the task-success
 * check's job.
 *
 * @param {string} received the published, compressed tool output
 * @param {string} original the uncompressed tool output
 * @returns {{ status: string, reason: string }}
 */
export function checkCompressionSufficiency(received, original) {
  return checkR3CompressionSufficiency(received, original);
}

/**
 * The **tool output** of a wire body.
 *
 * The body is the request the host really sent. The tool message in it is
 * what the model really received — the strongest evidence of what the host
 * published.
 *
 * @param {object} body the parsed request body
 * @returns {string|null}
 */
export function wireToolOutput(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  for (const message of messages) {
    if (message?.role !== 'tool' && message?.role !== 'toolResult') continue;
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('');
    }
  }
  return null;
}

/**
 * The **tool output** of the last wire body which carried one.
 *
 * The host sends more than one request per arm: the agent's own turns
 * and the host's auxiliary calls. Only the request which carries the tool
 * message is the evidence, so the captures are walked **backwards** and
 * the last one with a tool message wins.
 *
 * @param {readonly object[]} captures the captured requests
 * @returns {string|null}
 */
export function wireToolOutputOf(captures) {
  for (let index = captures.length - 1; index >= 0; index -= 1) {
    const text = wireToolOutput(captures[index]?.body);
    if (text !== null) return text;
  }
  return null;
}

/**
 * The preparation from the **real host**.
 *
 * The authoritative path: the real OMP binary runs twice — once without
 * any extension, once with the laboratory extension — with the prescribed
 * tool path. The loopback mock plays the **model**; no provider is
 * contacted. The two tool outputs are read out of the requests the host
 * really sent.
 *
 * @param {object} options
 * @param {string} options.ompExe the absolute path to the OMP binary
 * @param {string} options.payload the payload both arms read
 * @returns {Promise<object>}
 */
export async function prepareFromHost({ ompExe, payload }) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return { ok: false, code: REPLAY_CODES.OMP_EXE_REQUIRED, arms: null };
  }
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r10-'));
  const project = path.join(temp, 'project');
  const localAppData = path.join(temp, 'localappdata');
  const storeDirectory = path.join(temp, 'store');
  await mkdir(project, { recursive: true });
  await mkdir(localAppData, { recursive: true });
  await mkdir(storeDirectory, { recursive: true });
  await writeFile(path.join(project, REPLAY_TOOL.file), payload, 'utf8');

  const mock = await startMock();
  try {
    const arms = {};
    const evidence = {};
    for (const arm of REPLAY_ARM_ORDER) {
      // The **pilot's** arm names: the bypass arm is the native reference
      // and the mco arm loads the laboratory extension. The switch is the
      // pilot's, not a second one written here.
      const pilotArm = arm === REPLAY_ARMS.NATIVE ? PILOT_ARMS.BYPASS : PILOT_ARMS.MCO;
      const armStore = path.join(storeDirectory, arm);
      await mkdir(armStore, { recursive: true });
      const before = mock.captures.length;
      const run = await runArm({
        ompExe,
        temp,
        project,
        armName: arm,
        arm: pilotArm,
        mock,
        storeDirectory: armStore,
        localAppData,
      });
      const sessionFiles = await sessionFilesOf(run.agentDir);
      const sessionText = receivedTextOf(sessionFiles);
      const wireText = wireToolOutputOf(mock.captures.slice(before));
      const published = wireText ?? sessionText;
      arms[arm] = {
        arm,
        text: published,
        bytes: Buffer.byteLength(published, 'utf8'),
        chars: published.length,
        sha256: sha256Of(published),
        exitCode: run.exitCode,
        wireMatchesSession: wireText !== null && wireText === sessionText,
        // The host's wall-time notice depends on the machine's load, not
        // on the payload. It is **named**, never silently normalised away.
        carriesWallTimeNotice: carriesWallTimeNotice(published),
        hostOutput: String(run.hostOutput ?? '').slice(0, 400),
      };
      evidence[arm] = {
        capturedRequests: mock.captures.length - before,
        sessionBytes: Buffer.byteLength(sessionText, 'utf8'),
        wireBytes: wireText === null ? null : Buffer.byteLength(wireText, 'utf8'),
      };
      if (arm === REPLAY_ARMS.MCO) {
        evidence.extension = await extensionReport(run.agentDir);
        // The length the **hook** saw. It is counted in characters, not in
        // bytes, and it is the proof that the compressed arm started from
        // the same tool output as the native arm.
        evidence.observedInputChars = evidence.extension?.diagnosis?.events?.[0]?.bytes ?? null;
        // The strategy the core chose — a name, never a payload.
        arms[arm].strategy = evidence.extension?.diagnosis?.strategyIds?.[0] ?? null;
      }
    }
    return {
      ok: true,
      code: null,
      source: 'host',
      arms,
      evidence,
      directories: { project, storeDirectory, agentHome: temp },
    };
  } catch (error) {
    return {
      ok: false,
      code: REPLAY_CODES.HOST_CAPTURE_FAILED,
      arms: null,
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await mock.close();
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The preparation through the **product's own hook**.
 *
 * The hermetic path: the product's core compresses and the product's
 * safe-patch producer publishes. It needs no host and no provider, which
 * makes it the path the tests use — and the cross-check of the host path.
 *
 * @param {object} options
 * @param {string} options.text the uncompressed tool output
 * @param {string} options.storeDirectory the isolated store of the run
 * @returns {Promise<object>}
 */
export async function prepareFromHook({ text, storeDirectory }) {
  const published = await publishThroughHook({ text, storeDirectory });
  if (published.ok !== true) {
    return { ok: false, code: published.code, arms: null, reason: published.reason ?? null };
  }
  return {
    ok: true,
    code: null,
    source: 'hook',
    arms: {
      [REPLAY_ARMS.NATIVE]: {
        arm: REPLAY_ARMS.NATIVE,
        text,
        bytes: Buffer.byteLength(text, 'utf8'),
        sha256: sha256Of(text),
      },
      [REPLAY_ARMS.MCO]: {
        arm: REPLAY_ARMS.MCO,
        text: published.published,
        bytes: published.publishedBytes,
        sha256: sha256Of(published.published),
        strategy: published.strategy ?? null,
      },
    },
    evidence: {
      strategy: published.strategy ?? null,
      reversibility: published.reversibility ?? null,
    },
  };
}

/**
 * Removes the **store reference** from a published tool result.
 *
 * The reference is bound to the session which created it, so two runs of
 * the same compression carry two different references. The comparison of
 * two published texts therefore looks at the text **beside** the
 * reference — and it names the difference instead of hiding it.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripStoreReference(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/^\[mco-ref:[^\]\r\n]*\]\r?\n?/gm, '');
}

/**
 * Compares the two **preparations** with each other.
 *
 * The host path and the hermetic path are two ways to reach the same
 * product path. When both are available, they must agree — otherwise one
 * of them is not the product's compression, and the measurement would be
 * built on a summary which this repository did not produce.
 *
 * @param {object} host the host preparation
 * @param {object} hook the hermetic preparation
 * @returns {{ available: boolean, identical: boolean|null,
 *   identicalWithoutTheReference: boolean|null, difference: string|null }}
 */
export function comparePreparations(host, hook) {
  const hostText = host?.arms?.[REPLAY_ARMS.MCO]?.text ?? null;
  const hookText = hook?.arms?.[REPLAY_ARMS.MCO]?.text ?? null;
  if (hostText === null || hookText === null) {
    return {
      available: false,
      identical: null,
      identicalWithoutTheReference: null,
      difference: null,
    };
  }
  const identical = hostText === hookText;
  const withoutReference = stripStoreReference(hostText) === stripStoreReference(hookText);
  return {
    available: true,
    identical,
    identicalWithoutTheReference: withoutReference,
    difference: identical
      ? null
      : 'the two published texts differ in the session-bound store reference',
    hostBytes: Buffer.byteLength(hostText, 'utf8'),
    hookBytes: Buffer.byteLength(hookText, 'utf8'),
    hostSha256: sha256Of(hostText),
    hookSha256: sha256Of(hookText),
  };
}

/* ------------------------------------------------------------------ */
/* The preflight.                                                       */
/* ------------------------------------------------------------------ */

/**
 * The **offline preflight**.
 *
 * It proves the comparability of the two contexts **before** a provider
 * is contacted, and it names every property it could not prove.
 *
 * @param {object} options
 * @param {object} options.contexts the two contexts
 * @param {object} options.preparation the preparation's result
 * @param {string} options.payload the R3 payload the arms read
 * @param {number} [options.providerCalls]
 * @returns {{ ok: boolean, checks: object[], separation: object }}
 */
export function runPreflight({ contexts, preparation, payload, providerCalls = 0 } = {}) {
  const checks = [];
  const add = (id, ok, code, note) => {
    checks.push({ id, ok: ok === true, code: ok === true ? null : code, note });
  };
  const native = preparation?.arms?.[REPLAY_ARMS.NATIVE];
  const mco = preparation?.arms?.[REPLAY_ARMS.MCO];

  // 1. The native tool output is the native reference.
  const nativeStripped = native === undefined ? null : stripWallTimeNotice(native.text);
  const payloadStripped = stripWallTimeNotice(payload);
  add(
    'the-native-tool-output-is-the-native-reference',
    nativeStripped !== null && nativeStripped === payloadStripped,
    REPLAY_CODES.NATIVE_REFERENCE_MISMATCH,
    nativeStripped === null
      ? 'the native arm carries no tool output'
      : `${Buffer.byteLength(nativeStripped, 'utf8')} byte(s) against the payload's ${Buffer.byteLength(payloadStripped, 'utf8')} byte(s)`,
  );

  // 1b. Both arms started from the **same** tool output. The hook counts
  // the payload it saw in characters; the native arm's published text is
  // the same payload. The host's wall-time notice is the only thing which
  // could make them differ, and the notice is named when it appears.
  const observedInputChars = preparation?.evidence?.observedInputChars ?? null;
  const nativeChars = native?.chars ?? (typeof native?.text === 'string' ? native.text.length : null);
  const sameInput = observedInputChars === null || nativeChars === null
    ? null
    : observedInputChars === nativeChars;
  add(
    'both-arms-started-from-the-same-tool-output',
    sameInput !== false,
    REPLAY_CODES.NATIVE_REFERENCE_MISMATCH,
    sameInput === null
      ? 'the hook did not report the length of the payload it saw'
      : `the hook saw ${observedInputChars} character(s); the native arm published ${nativeChars}`,
  );

  // 2. The compressed tool output came out of the product's own path.
  const extension = preparation?.evidence?.extension ?? null;
  const diagnosis = extension?.diagnosis ?? null;
  const hookPublished = typeof mco?.text === 'string'
    && REPLAY_SUMMARY_MARKERS.some((marker) => mco.text.startsWith(marker));
  const hostPublished = diagnosis !== null
    && (diagnosis.compressionApplied ?? 0) > 0
    && hookPublished;
  const hookPathPublished = preparation?.source === 'hook' && hookPublished;
  add(
    'the-compressed-tool-output-came-out-of-the-mco-hook',
    hookPathPublished || hostPublished,
    REPLAY_CODES.COMPRESSION_NOT_PUBLISHED,
    preparation?.source === 'host'
      ? `the host arm applied ${String(diagnosis?.compressionApplied ?? 0)} compression(s); strategy ${String(diagnosis?.strategyIds?.[0] ?? 'none')}`
      : `the product's hook published ${String(mco?.bytes ?? 0)} byte(s); strategy ${String(preparation?.evidence?.strategy ?? 'none')}`,
  );

  // 3. The two variants differ only at the defined position.
  const comparison = compareReplayContexts(contexts);
  add(
    'the-variants-differ-only-at-the-defined-context-position',
    comparison.identicalExceptToolOutput,
    REPLAY_CODES.CONTEXTS_DIFFER,
    comparison.differences.length === 0
      ? 'the two bodies are identical outside the tool output'
      : comparison.differences.map((difference) => difference.id).join(', '),
  );

  // 4. The four failures survive the compression.
  const sufficiency = checkCompressionSufficiency(mco?.text ?? '', payload);
  add(
    'the-four-failures-and-their-messages-survive-the-compression',
    sufficiency.status === 'sufficient',
    REPLAY_CODES.COMPRESSION_INSUFFICIENT,
    sufficiency.reason,
  );

  // 5. Same model, same generation settings.
  const generationNative = JSON.stringify(contexts?.arms?.[REPLAY_ARMS.NATIVE]?.meta?.generation ?? null);
  const generationMco = JSON.stringify(contexts?.arms?.[REPLAY_ARMS.MCO]?.meta?.generation ?? null);
  add(
    'the-model-and-the-generation-settings-are-identical',
    comparison.model !== null && generationNative === generationMco,
    REPLAY_CODES.GENERATION_DIFFERS,
    `model ${String(comparison.model)}; generation ${generationNative}`,
  );

  // 6. No hidden additional model or tool calls.
  const carriesTools = REPLAY_ARM_ORDER.some((arm) => {
    const body = contexts?.arms?.[arm]?.body;
    return body !== undefined && Array.isArray(body.tools) && body.tools.length > 0;
  });
  add(
    'no-hidden-additional-model-or-tool-calls',
    carriesTools === false && providerCalls <= REPLAY_LIMITS.maxRequests,
    REPLAY_CODES.REQUEST_LIMIT_TOO_LOW,
    `neither body offers a tool; ${providerCalls} provider call(s) so far`,
  );

  // 7. Isolated sessions and artefacts.
  const isolated = preparation?.directories === undefined
    ? true
    : Object.values(preparation.directories).every((directory) => typeof directory === 'string'
      && path.isAbsolute(directory));
  add(
    'the-sessions-and-the-artefacts-are-isolated',
    isolated,
    REPLAY_CODES.PREPARATION_FAILED,
    'the preparation ran in its own temporary directories; the artefact is this replay\'s own file',
  );

  // 8. The separation from the autonomous benchmark.
  add(
    'the-context-replay-is-separate-from-the-autonomous-agent-benchmark',
    true,
    null,
    'the replay prescribes the tool path and writes its own artefacts; the pilot\'s results stay untouched',
  );

  return {
    ok: checks.every((check) => check.ok),
    checks,
    comparison,
    sufficiency,
    separation: separationBlock(),
  };
}

/**
 * The **separation** block.
 *
 * The two measurements answer different questions and are never merged.
 *
 * @returns {object}
 */
export function separationBlock() {
  return {
    measurement: 'controlled context replay (the tool path is prescribed; the model never chooses it)',
    autonomousBenchmark: 'the autonomous agent benchmark (scripts/real-model-pilot.mjs; the model chooses the tool path)',
    merged: false,
    artefacts: {
      replay: 'artifacts/tk14-r10/*.json',
      pilot: 'artifacts/e3-live-run-*.json',
    },
    note: 'a successful context replay is not evidence of a saving by an autonomous agent',
  };
}

/* ------------------------------------------------------------------ */
/* The transport — the two requests to the route.                       */
/* ------------------------------------------------------------------ */

/**
 * The **route headers** of a response.
 *
 * Only the `X-Manifest-*` headers are kept: they are the route evidence
 * which the gateway puts on the wire. They are headers, never bodies.
 *
 * @param {object} headers
 * @returns {object}
 */
export function manifestHeaders(headers) {
  const found = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    const key = String(name).toLowerCase();
    if (!key.startsWith('x-manifest-')) continue;
    found[key] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return found;
}

/**
 * The **wire fields** of a response: the header allowlist and the size
 * and the hash of the bytes as they arrived.
 *
 * @param {object} wire the wire evidence
 * @returns {object}
 */
function wireFields(wire) {
  return {
    contentType: wire.contentType,
    contentEncoding: wire.contentEncoding,
    contentLength: wire.contentLength,
    wireBytes: wire.bytes,
    wireSha256: wire.sha256,
  };
}

/**
 * A response whose body was **cut off**.
 *
 * A body which never arrives completely is not a body: the run must say
 * so instead of waiting for an `end` which will never come.
 *
 * @param {object} options
 * @returns {object}
 */
function abortedResponse({ response, captured, elapsed }) {
  const wire = wireEvidence(captured, response.headers);
  const reason = 'the connection was closed before the body was complete';
  return {
    status: response.statusCode ?? null,
    ok: false,
    blocked: false,
    code: HTTP_BODY_CODES.BODY_ABORTED,
    record: null,
    latencyMs: elapsed(),
    headers: manifestHeaders(response.headers),
    ...wireFields(wire),
    bodyBytes: null,
    bodySha256: null,
    decode: { ok: false, code: HTTP_BODY_CODES.BODY_ABORTED, reason },
    error: reason,
  };
}

/**
 * Reads a response which arrived completely.
 *
 * The bytes are decoded **before** the parser sees them: the content
 * coding is removed and the character set is decoded strictly. A body
 * which cannot be read is named; it is never handed to the parser as
 * garbage.
 *
 * @param {object} options
 * @returns {Promise<void>}
 */
async function readResponse({ response, chunks, size, permit, budget, elapsed, settle }) {
  const status = response.statusCode ?? null;
  const captured = Buffer.concat(chunks);
  const captureTruncated = size > REPLAY_LIMITS.maxBodyBytes;
  const ok = (status ?? 0) >= 200 && (status ?? 0) < 300;
  const base = {
    status,
    ok,
    blocked: false,
    latencyMs: elapsed(),
    headers: manifestHeaders(response.headers),
  };
  // A capture which was cut short is not a body: it cannot be decoded
  // and it cannot be parsed. It is named as a truncated body.
  if (captureTruncated === true) {
    const wire = wireEvidence(captured, response.headers, { bytes: size, sha256: null });
    const record = parseProviderBody({
      raw: '',
      bodyBytes: size,
      truncated: true,
      wire,
    });
    const classification = classifyResponse(record);
    await budget.settle(permit.index, { outcome: RESPONSE_OUTCOMES.UNUSABLE, status });
    settle({
      ...base,
      code: classification.code,
      record,
      ...wireFields(wire),
      bodyBytes: size,
      bodySha256: null,
      decode: {
        ok: false,
        code: classification.code,
        reason: 'the capture cut the body short, so it cannot be read as a whole',
      },
      error: 'the capture cut the body short, so it cannot be read as a whole',
    });
    return;
  }
  const decoded = await decodeHttpBody({ raw: captured, headers: response.headers });
  if (decoded.ok !== true) {
    await budget.settle(permit.index, { outcome: RESPONSE_OUTCOMES.UNUSABLE, status });
    settle({
      ...base,
      code: decoded.code,
      record: null,
      ...wireFields(decoded.wire),
      bodyBytes: null,
      bodySha256: null,
      decode: { ok: false, code: decoded.code, reason: decoded.reason },
      error: decoded.reason,
    });
    return;
  }
  const record = parseProviderBody({
    raw: decoded.text,
    bodyBytes: decoded.bytes,
    truncated: false,
    wire: decoded.wire,
  });
  const classification = classifyResponse(record);
  const outcome = ok ? classification.outcome : RESPONSE_OUTCOMES.UNUSABLE;
  await budget.settle(permit.index, { outcome, status });
  settle({
    ...base,
    code: null,
    record,
    ...wireFields(decoded.wire),
    bodyBytes: decoded.bytes,
    // The **hash of the body**: the evidence that two responses are the
    // same without keeping the body itself. The hash of the bytes on the
    // wire is a second, separate hash: the two are different sequences.
    bodySha256: decoded.sha256,
    decode: { ok: true, code: null, reason: null },
  });
}

/**
 * Sends **one** prepared context to the route.
 *
 * The transport is deliberately thin: one POST, one response, the
 * provider's own usage block and the latency which the harness measured.
 *
 * ## The egress gate
 *
 * The **budget is mandatory** and the permit is taken **here**, in the
 * function which creates the socket. A caller without a budget gets no
 * request at all, and a caller whose budget is spent is refused before
 * the transport is touched. There is therefore no code path from this
 * script to the route which does not pass the ledger.
 *
 * The transport **never retries and never follows a redirect**: a 3xx
 * is reported as the status it is, and a failed request stays a failed
 * request. The count on the ledger is the count of the attempts.
 *
 * ## The wire
 *
 * The body is read the way HTTP says it is read: the content coding is
 * removed and the character set is decoded **strictly**. The eighth
 * live test received an HTTP 200 whose body was neither JSON nor a
 * stream, because the coding was never removed and the coded bytes were
 * decoded with a lossy replacement. A body which cannot be read is
 * named by that failure, and a body whose stream was cut off is named
 * as well — it never becomes a silent success and it never hangs.
 *
 * @param {object} options
 * @param {string} options.endpoint the pinned endpoint
 * @param {string} options.model the wire model id
 * @param {string} options.apiKey the provider key (never persisted)
 * @param {object} options.body the prepared request body
 * @param {object} options.budget the central egress budget (mandatory)
 * @param {number} [options.timeoutMs]
 * @returns {Promise<object>}
 */
export async function replayRequest({
  endpoint, model, apiKey, body, timeoutMs = REPLAY_LIMITS.timeoutMs, budget,
} = {}) {
  // The **central egress gate**. No budget, no request.
  if (budget === null || budget === undefined || typeof budget.reserve !== 'function') {
    return {
      status: null,
      ok: false,
      blocked: true,
      code: REPLAY_CODES.EGRESS_BUDGET_MISSING,
      record: null,
      latencyMs: 0,
      headers: {},
      error: 'no egress budget: the replay sends no request without one',
    };
  }
  // The permit may come from the **in-memory** budget (synchronous) or
  // from the **persistent** one (a write to the disk). `await` accepts
  // both, so the transport does not have to know which ledger it is
  // talking to.
  const permit = await budget.reserve(`replay:${String(model)}`);
  if (permit.ok !== true) {
    return {
      status: null,
      ok: false,
      blocked: true,
      code: permit.code,
      record: null,
      latencyMs: 0,
      headers: {},
      error: `the egress budget refused the request: ${permit.code}`,
      detail: permit.detail,
    };
  }
  const url = new URL(`${String(endpoint).replace(/\/+$/, '')}/chat/completions`);
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  const transport = url.protocol === 'https:' ? https : http;
  const started = process.hrtime.bigint();
  const elapsed = () => Number(process.hrtime.bigint() - started) / 1e6;
  return await new Promise((resolve) => {
    // A request settles **once**. An aborted stream, a socket error and
    // a completed body can all arrive, and the first of them is the truth.
    let settled = false;
    const settle = (value) => {
      if (settled === true) return;
      settled = true;
      resolve(value);
    };
    const request = transport.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port === '' ? undefined : url.port,
      path: `${url.pathname}${url.search}`,
      method: 'POST',
      // **No `Accept-Encoding`.** The transport has to be able to read
      // what the route sends, and the request itself must not change
      // the measured path. The coding of a body is therefore removed
      // when it arrives — never asked for and never assumed away.
      headers: {
        'content-type': 'application/json',
        'content-length': String(payload.length),
        authorization: `Bearer ${apiKey}`,
      },
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size <= REPLAY_LIMITS.maxBodyBytes) chunks.push(chunk);
      });
      response.on('end', () => {
        void readResponse({ response, chunks, size, permit, budget, elapsed, settle });
      });
      // A body which is cut off never emits `end`: it emits `aborted`.
      // Without this listener the promise would never settle and the run
      // would wait for a body which will not arrive.
      response.on('aborted', () => {
        settle(abortedResponse({ response, captured: Buffer.concat(chunks), elapsed }));
      });
      response.on('error', (error) => {
        settle({
          status: response.statusCode ?? null,
          ok: false,
          blocked: false,
          code: null,
          record: null,
          latencyMs: elapsed(),
          headers: manifestHeaders(response.headers),
          error: error instanceof Error ? error.message : String(error),
        });
      });
    });
    request.on('error', (error) => {
      // The request left the machine and failed: it stays on the ledger.
      const failure = {
        status: null,
        ok: false,
        blocked: false,
        code: null,
        record: null,
        latencyMs: elapsed(),
        headers: {},
        error: error instanceof Error ? error.message : String(error),
      };
      const written = budget.settle(permit.index, { outcome: RESPONSE_OUTCOMES.FAILED, status: null });
      // The in-memory ledger settles synchronously, the persistent one
      // writes to the disk. The response is released **after** the
      // ledger was written, so the report never misses an attempt.
      if (written instanceof Promise) {
        void written.then(() => settle(failure), () => settle(failure));
        return;
      }
      settle(failure);
    });
    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error(`the replay request timed out after ${timeoutMs} ms`));
    });
    request.end(payload);
  });
}


/**
 * The **measurement** of one arm.
 *
 * The primary figure is the provider's own total, which contains the cache
 * read. Whether it does is **proven** by the reconciliation of the
 * provider's own numbers and not assumed; when it cannot be proven, the
 * report says so and the primary figure is not upgraded to a claim.
 *
 * **A missing usage block stays UNKNOWN.** An arm whose route reported
 * no usage gets `null` for every token figure and not a zero: a zero
 * would be a measurement which was never made. The same holds for the
 * uncached input tokens, which cannot be derived from a usage block
 * which is not there.
 *
 * @param {object[]} observations the provider's usage blocks
 * @param {object} [options]
 * @param {number|null} [options.latencyMs] the latency the harness measured
 * @param {object|null} [options.quality] the quality check of the answer
 * @returns {object}
 */
export function measurementOf(observations, { latencyMs = null, quality = null } = {}) {
  const structure = tokenStructure(observations);
  const basis = structure.totalsReported === false
    ? 'unreported'
    : structure.cacheIncludedInInput === null ? 'unproven' : 'reconciled';
  const uncachedInputTokens = structure.cacheIncludedInInput === true
    ? Math.max(0, structure.inputTokens - structure.cacheReadTokens)
    : structure.cacheIncludedInInput === false
      ? structure.inputTokens
      : null;
  // No usage block, no observation, no figures: the figures stay
  // UNKNOWN instead of becoming zeros.
  const reported = structure.calls > 0;
  return {
    primary: {
      metric: 'provider_reported_total_tokens_including_cache_read',
      totalTokens: structure.providerTotalTokens,
      cacheReadIncludedInTotal: basis === 'reconciled' ? true : null,
      cacheInclusionBasis: basis,
      note: 'the provider\'s own total; it is never estimated and never completed from an estimate',
    },
    secondary: {
      inputTokens: reported ? structure.inputTokens : null,
      outputTokens: reported ? structure.outputTokens : null,
      cacheReadTokens: reported ? structure.cacheReadTokens : null,
      cacheCreationTokens: reported ? structure.cacheCreationTokens : null,
      uncachedInputTokens: reported ? uncachedInputTokens : null,
      latencyMs,
      quality,
      calls: structure.calls,
    },
    structure: {
      sumWithoutCache: reported ? structure.sumWithoutCache : null,
      sumWithCache: reported ? structure.sumWithCache : null,
      totalsReported: structure.totalsReported,
      cacheIncludedInInput: structure.cacheIncludedInInput,
    },
  };
}

/**
 * The **route check** of one response.
 *
 * The pinned route must be the route which answered, and the fallback
 * index must be zero. A route drift invalidates the run: the two arms
 * would not have run on the same route.
 *
 * The **response mode** and the **output modality** of the gateway are
 * part of the detail: they say whether the route answered buffered or
 * streamed and in which modality. The seventh live test could not use
 * them, because they were never read; they are the difference between
 * "the route answered" and "the route answered in a shape the parser
 * did not read".
 *
 * @param {object} headers the `X-Manifest-*` headers of the response
 * @param {string} model the wire model id
 * @returns {{ ok: boolean, code: string|null, detail: object }}
 */
export function checkRoute(headers, model) {
  const detail = {
    requestedModel: model,
    resolvedModel: headers?.['x-manifest-model'] ?? null,
    provider: headers?.['x-manifest-provider'] ?? null,
    tier: headers?.['x-manifest-tier'] ?? null,
    reason: headers?.['x-manifest-reason'] ?? null,
    responseMode: headers?.['x-manifest-response-mode'] ?? null,
    outputModality: headers?.['x-manifest-output-modality'] ?? null,
    fallbackIndex: headers?.['x-manifest-fallback-index'] ?? null,
    fallbackFrom: headers?.['x-manifest-fallback-from'] ?? null,
  };
  const fallbackIndex = detail.fallbackIndex === null ? null : Number(detail.fallbackIndex);
  if (fallbackIndex !== null && fallbackIndex !== 0) {
    return { ok: false, code: PILOT_CODES.ROUTE_FALLBACK_REJECTED, detail };
  }
  // The gateway resolves the pinned subscription alias to the provider's
  // concrete model id. `minimax/MiniMax-M3-subscription` is therefore
  // expected to resolve to `MiniMax-M3`; the provider and direct tier
  // still have to match the pinned route.
  const resolved = detail.resolvedModel;
  const expectedProvider = model.includes('/') ? model.split('/')[0] : null;
  const routeMatches = resolved === model
    || (expectedProvider === 'minimax' && resolved === 'MiniMax-M3');
  if (resolved !== null && !routeMatches) {
    return { ok: false, code: PILOT_CODES.ROUTE_DRIFT, detail };
  }
  if (expectedProvider !== null && detail.provider !== null && detail.provider !== expectedProvider) {
    return { ok: false, code: PILOT_CODES.ROUTE_DRIFT, detail };
  }
  if (detail.tier !== null && detail.tier !== 'direct') {
    return { ok: false, code: PILOT_CODES.ROUTE_DRIFT, detail };
  }
  return { ok: true, code: null, detail };
}

/* ------------------------------------------------------------------ */
/* The live run.                                                        */
/* ------------------------------------------------------------------ */

/**
 * The **live run**: both prepared contexts to the same route.
 *
 * The arms run one after the other (parallelity 1), each with exactly one
 * request. The run stops after the first arm which fails: a second arm of
 * a comparison which never happened would only spend more tokens without
 * measuring anything.
 *
 * ## What ends a run
 *
 * An arm which produced **no answer text** ends the run, and so does an
 * arm whose route reported **no usage**. Both mean that the comparison
 * cannot happen: a second arm would spend a request for a figure which
 * cannot be formed. The seventh live test ran its second arm after an
 * arm which had neither an answer nor a usage, because "HTTP 2xx and the
 * right route" was the only thing the run knew to check.
 *
 * @param {object} options
 * @param {object} options.contexts the two prepared contexts
 * @param {string} options.endpoint the pinned endpoint
 * @param {string} options.model the wire model id
 * @param {string} options.apiKey the provider key
 * @param {object} options.budget the central egress budget (mandatory)
 * @returns {Promise<object>}
 */
export async function runReplay({ contexts, endpoint, model, apiKey, budget } = {}) {
  const arms = {};
  let abort = null;
  for (const arm of REPLAY_ARM_ORDER) {
    const prepared = contexts.arms[arm];
    const response = await replayRequest({
      endpoint,
      model,
      apiKey,
      body: prepared.body,
      budget,
    });
    if (response.blocked === true) {
      abort = {
        code: response.code,
        arm,
        status: null,
        detail: response.error ?? 'the egress budget refused the request',
      };
      break;
    }
    const record = response.record;
    // A body which could not be read is **named**: the wire failure is
    // the reason, and it is not a provider error.
    const wireFailure = response.decode !== undefined && response.decode.ok === false
      ? { code: response.decode.code, reason: response.decode.reason }
      : null;
    const classification = record === null
      ? {
        outcome: RESPONSE_OUTCOMES.UNUSABLE,
        code: wireFailure === null ? null : wireFailure.code,
        reason: wireFailure === null
          ? (response.error ?? 'the route answered with a body which cannot be read')
          : wireFailure.reason,
      }
      : classifyResponse(record);
    const usage = record === null ? null : record.usage;
    const answer = record === null ? '' : record.answer;
    const route = checkRoute(response.headers, model);
    const quality = checkTaskSuccess(answer);
    arms[arm] = {
      arm,
      status: response.ok === true ? 'completed' : 'failed',
      requestSha256: prepared.meta.requestSha256,
      requestBytes: prepared.meta.requestBytes,
      toolOutputBytes: prepared.meta.messages[prepared.toolIndex].contentBytes,
      latencyMs: response.latencyMs,
      usage,
      measurement: measurementOf(usage === null ? [] : [usage], {
        latencyMs: response.latencyMs,
        quality,
      }),
      route,
      // The **response evidence**: what the route answered with. The body
      // itself is never persisted; its shape, its sizes and its hashes
      // are — and the **wire** beside it: the bytes as they arrived, the
      // content coding and the header allowlist.
      response: {
        status: response.status,
        contentType: response.contentType ?? null,
        contentEncoding: response.contentEncoding ?? null,
        contentLength: response.contentLength ?? null,
        wireBytes: response.wireBytes ?? null,
        wireSha256: response.wireSha256 ?? null,
        bodyBytes: response.bodyBytes ?? null,
        bodySha256: response.bodySha256 ?? null,
        kind: record === null ? null : record.kind,
        outcome: classification.outcome,
        code: classification.code,
        reason: classification.reason,
        answerSource: record === null ? null : record.answerSource,
        finishReason: record === null ? null : record.finishReason,
        choices: record === null ? null : record.choices,
        usagePresent: record === null ? false : record.usagePresent,
        truncated: record === null ? false : record.truncated,
        streamComplete: record === null ? null : record.streamComplete,
        error: record === null ? null : record.error,
        diagnostics: record === null ? null : record.diagnostics,
      },
      answer: {
        bytes: Buffer.byteLength(answer, 'utf8'),
        sha256: sha256Of(answer),
        text: answer.slice(0, REPLAY_LIMITS.maxAnswerBytes),
        truncated: Buffer.byteLength(answer, 'utf8') > REPLAY_LIMITS.maxAnswerBytes,
      },
      quality,
    };
    if (wireFailure !== null) {
      abort = {
        code: wireFailure.code,
        arm,
        status: response.status,
        detail: wireFailure.reason,
      };
      break;
    }
    if (!response.ok) {
      abort = {
        code: REPLAY_CODES.PROVIDER_ERROR,
        arm,
        status: response.status,
        detail: response.error ?? 'the provider refused the request',
      };
      break;
    }
    if (route.ok !== true) {
      abort = { code: route.code, arm, detail: route.detail };
      break;
    }
    if (classification.outcome !== RESPONSE_OUTCOMES.ANSWERED) {
      abort = {
        code: classification.code ?? REPLAY_CODES.NO_ANSWER,
        arm,
        status: response.status,
        detail: classification.reason,
      };
      break;
    }
    if (usage === null) {
      abort = {
        code: REPLAY_CODES.USAGE_UNREPORTED,
        arm,
        status: response.status,
        detail: 'the route reported no usage block, so the token figures stay UNKNOWN',
      };
      break;
    }
  }
  return {
    providerCalls: budget === null || budget === undefined ? 0 : budget.reserved,
    arms,
    abort,
    ok: abort === null && Object.keys(arms).length === REPLAY_ARM_ORDER.length,
  };
}

/**
 * The **comparison** of the two arms.
 *
 * The immediate effect of the compression on the provider's own token
 * count. It is **not** an end-to-end figure and it is **not** a cost
 * figure.
 *
 * @param {object} arms the arms of the run
 * @returns {object}
 */
export function comparisonOfArms(arms) {
  const native = arms?.[REPLAY_ARMS.NATIVE];
  const mco = arms?.[REPLAY_ARMS.MCO];
  if (native === undefined || mco === undefined) {
    return { available: false, note: 'the run did not complete both arms' };
  }
  const nativeTotal = native.measurement?.primary?.totalTokens ?? null;
  const mcoTotal = mco.measurement?.primary?.totalTokens ?? null;
  const saved = nativeTotal !== null && mcoTotal !== null ? nativeTotal - mcoTotal : null;
  return {
    available: nativeTotal !== null && mcoTotal !== null,
    nativeTotalTokens: nativeTotal,
    mcoTotalTokens: mcoTotal,
    totalTokensSaved: saved,
    totalTokensSavedPercent: saved !== null && nativeTotal !== null && nativeTotal > 0
      ? Number(((saved / nativeTotal) * 100).toFixed(2))
      : null,
    nativeToolOutputBytes: native.toolOutputBytes ?? null,
    mcoToolOutputBytes: mco.toolOutputBytes ?? null,
    scope: 'the immediate effect of the compression on the provider\'s own token count; it is not an end-to-end figure and it is not a cost figure',
  };
}

/* ------------------------------------------------------------------ */
/* The command line.                                                    */
/* ------------------------------------------------------------------ */

/**
 * The **options** of the replay.
 *
 * @returns {object}
 */
function defaultOptions() {
  return {
    e3Approval: null,
    humanE3Approved: false,
    budgetUsd: null,
    maxRequests: REPLAY_LIMITS.maxRequests,
    ompExe: null,
    model: REPLAY_ROUTE.model,
    endpoint: null,
    accessModel: null,
    source: 'host',
    placement: 'tool',
    dryRun: true,
    out: null,
  };
}

/**
 * Parses the command line and runs the replay.
 *
 * The **dry-run is the default**: the safe mode has to be the default.
 * The live run is requested by the flags which describe it, and `--dry-run`
 * is honoured wherever it appears, so a descriptive flag after it cannot
 * turn the run into a live one.
 *
 * @param {string[]} argv
 * @returns {Promise<{ code: number, report: object }>}
 */
export async function runCli(argv) {
  const options = defaultOptions();
  let liveRequested = false;
  let dryRunRequested = false;
  // Both spellings are accepted: `--flag value` and `--flag=value`. A
  // flag which is written in the other form must not be **silently
  // ignored** — that would look like a refusal of the gate which never
  // happened.
  let index = 0;
  while (index < argv.length) {
    const argument = argv[index];
    index += 1;
    const separator = argument.indexOf('=');
    const name = separator === -1 ? argument : argument.slice(0, separator);
    const inline = separator === -1 ? null : argument.slice(separator + 1);
    const next = () => {
      if (inline !== null) return inline;
      const value = argv[index];
      index += 1;
      return value;
    };
    if (name === '--dry-run') { options.dryRun = true; dryRunRequested = true; continue; }
    if (name === '--e3-approval') { options.e3Approval = next(); liveRequested = true; continue; }
    if (name === '--human-e3-approved') { options.humanE3Approved = true; liveRequested = true; continue; }
    if (name === '--access-model') { options.accessModel = next(); continue; }
    if (name === '--budget-usd') { options.budgetUsd = Number(next()); liveRequested = true; continue; }
    if (name === '--max-requests') { options.maxRequests = Number(next()); liveRequested = true; continue; }
    if (name === '--omp') { options.ompExe = next(); continue; }
    if (name === '--model') { options.model = next(); liveRequested = true; continue; }
    if (name === '--endpoint') { options.endpoint = next(); liveRequested = true; continue; }
    if (name === '--source') { options.source = next(); continue; }
    if (name === '--tool-output-placement') { options.placement = next(); continue; }
    if (name === '--out') { options.out = next(); continue; }
  }
  if (options.e3Approval === null && typeof process.env[E3_VARIABLE] === 'string'
    && process.env[E3_VARIABLE].length > 0) {
    options.e3Approval = process.env[E3_VARIABLE];
    liveRequested = true;
  }
  options.dryRun = liveRequested !== true || dryRunRequested;

  // The **known options only**. An unknown placement or an unknown
  // preparation source is refused **before** anything runs: a mistyped
  // flag must never fall back silently to another measurement.
  if (!REPLAY_PLACEMENTS.includes(options.placement)) {
    return {
      code: 1,
      report: {
        mode: options.dryRun === true ? 'offline-preflight' : 'live',
        started: false,
        ok: false,
        code: REPLAY_CODES.PREPARATION_FAILED,
        providerCalls: 0,
        detail: { reason: `the placement ${String(options.placement)} is unknown`, placements: REPLAY_PLACEMENTS },
        separation: separationBlock(),
      },
    };
  }
  if (!['host', 'hook'].includes(options.source)) {
    return {
      code: 1,
      report: {
        mode: options.dryRun === true ? 'offline-preflight' : 'live',
        started: false,
        ok: false,
        code: REPLAY_CODES.PREPARATION_FAILED,
        providerCalls: 0,
        detail: { reason: `the preparation source ${String(options.source)} is unknown`, sources: ['host', 'hook'] },
        separation: separationBlock(),
      },
    };
  }

  const report = options.dryRun === true
    ? await offlinePreflight(options)
    : await liveRun(options);
  return {
    code: report.started === false && report.code !== null ? 1 : (report.ok === false ? 1 : 0),
    report,
  };
}

/**
 * The **offline preflight**: prepare the two contexts and prove their
 * comparability. No provider is contacted.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function offlinePreflight(options = {}) {
  const payload = buildTestLog();
  const fixture = await readFile(path.join(ROOT, R3_FIXTURE.path), 'utf8').catch(() => null);
  const preparation = await prepare({
    ...options,
    payload,
  });
  if (preparation.ok !== true) {
    return {
      mode: 'offline-preflight',
      started: false,
      ok: false,
      code: preparation.code,
      providerCalls: 0,
      detail: preparation.reason ?? null,
      separation: separationBlock(),
    };
  }
  const wireModel = wireModelOf(options.model);
  const contexts = buildReplayContexts({
    nativeText: preparation.arms[REPLAY_ARMS.NATIVE].text,
    mcoText: preparation.arms[REPLAY_ARMS.MCO].text,
    model: wireModel,
    placement: options.placement ?? 'tool',
  });
  const preflight = runPreflight({ contexts, preparation, payload, providerCalls: 0 });
  const fixtureMatches = fixture !== null && stripWallTimeNotice(fixture) === stripWallTimeNotice(payload);
  // The **cross-check** of the two preparation paths. The host path and
  // the hermetic path are two ways to reach the product's own path; when
  // both are available they must agree.
  const crossCheck = preparation.source === 'host'
    ? comparePreparations(preparation, await prepareFromHookInTemporaryStore(payload))
    : { available: false, identical: null, identicalWithoutTheReference: null, difference: null };
  const report = {
    mode: 'offline-preflight',
    started: true,
    ok: preflight.ok && fixtureMatches && crossCheck.identicalWithoutTheReference !== false,
    code: preflight.ok && fixtureMatches && crossCheck.identicalWithoutTheReference !== false
      ? null
      : crossCheck.identicalWithoutTheReference === false
        ? REPLAY_CODES.SOURCES_DISAGREE
        : REPLAY_CODES.PREPARATION_FAILED,
    providerCalls: 0,
    source: preparation.source,
    preparation: {
      source: preparation.source,
      fixture: {
        path: R3_FIXTURE.path,
        bytes: fixture === null ? null : Buffer.byteLength(fixture, 'utf8'),
        sha256: fixture === null ? null : sha256Of(fixture),
        matchesThePayload: fixtureMatches,
      },
      payload: {
        bytes: Buffer.byteLength(payload, 'utf8'),
        sha256: sha256Of(payload),
      },
      arms: {
        [REPLAY_ARMS.NATIVE]: {
          bytes: preparation.arms[REPLAY_ARMS.NATIVE].bytes,
          sha256: preparation.arms[REPLAY_ARMS.NATIVE].sha256,
        },
        [REPLAY_ARMS.MCO]: {
          bytes: preparation.arms[REPLAY_ARMS.MCO].bytes,
          sha256: preparation.arms[REPLAY_ARMS.MCO].sha256,
          strategy: preparation.arms[REPLAY_ARMS.MCO].strategy ?? null,
        },
      },
      evidence: preparation.evidence ?? null,
    },
    crossCheck,
    contexts: {
      model: contexts.model,
      placement: contexts.placement,
      arms: Object.fromEntries(REPLAY_ARM_ORDER.map((arm) => [arm, contexts.arms[arm].meta])),
    },
    comparison: preflight.comparison,
    quality: { compressionSufficiency: preflight.sufficiency },
    checks: preflight.checks,
    usage: null,
    measurement: null,
    separation: preflight.separation,
    note: 'no provider was contacted: the offline preflight prepares the two contexts and proves their comparability',
  };
  await writeReport(report, options);
  return report;
}

/**
 * The **live run**: prepare the two contexts and send them to the route.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function liveRun(options = {}) {
  const preconditions = checkPreconditions({
    mode: 'live',
    e3Approval: options.e3Approval,
    humanE3Approved: options.humanE3Approved,
    budgetUsd: options.budgetUsd,
    maxRequests: options.maxRequests,
    ompExe: options.ompExe,
    model: options.model,
    endpoint: options.endpoint,
    accessModel: options.accessModel,
  });
  if (preconditions.ok !== true) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: preconditions.code,
      providerCalls: 0,
      detail: preconditions.detail,
      separation: separationBlock(),
    };
  }
  if (options.maxRequests < REPLAY_ARM_ORDER.length) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: REPLAY_CODES.REQUEST_LIMIT_TOO_LOW,
      providerCalls: 0,
      detail: { maxRequests: options.maxRequests, needed: REPLAY_ARM_ORDER.length },
      separation: separationBlock(),
    };
  }
  // The **central egress budget** of this run. Its limit is the release's
  // limit: a larger number on the command line does not widen the
  // release, and the declared number is reported next to the effective
  // one so that the difference is visible and not silent.
  const budget = new EgressBudget({
    maxRequests: Math.min(options.maxRequests, REPLAY_LIMITS.maxRequests),
    declaredMaxRequests: options.maxRequests,
    e3Approval: options.e3Approval,
    humanE3Approved: options.humanE3Approved,
    label: 'replay-provider',
  });
  // The **one** documented HTTP exception, with an active Tailscale proof.
  const httpException = httpExceptionFor(options.endpoint);
  if (httpException !== null) {
    const tailscale = await checkTailscaleRoute({ endpoint: options.endpoint, probe: tailscaleProbe() });
    if (tailscale.ok !== true) {
      return {
        mode: 'live',
        started: false,
        ok: false,
        code: PILOT_CODES.TAILSCALE_UNVERIFIED,
        providerCalls: 0,
        detail: tailscale,
        egress: budget.report(),
        separation: separationBlock(),
      };
    }
    // The route proof is an outbound operation too: it is counted, by
    // name, next to the requests.
    await budget.recordProbe('tailscale-route-proof');
  }
  const apiKey = process.env[PILOT_PROVIDER_KEY_VARIABLE] ?? null;
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: REPLAY_CODES.PROVIDER_ERROR,
      providerCalls: 0,
      detail: { reason: `the environment variable ${PILOT_PROVIDER_KEY_VARIABLE} is empty` },
      separation: separationBlock(),
    };
  }

  const payload = buildTestLog();
  const preparation = await prepare({ ...options, payload });
  if (preparation.ok !== true) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: preparation.code,
      providerCalls: 0,
      detail: preparation.reason ?? null,
      separation: separationBlock(),
    };
  }
  const wireModel = wireModelOf(options.model);
  const contexts = buildReplayContexts({
    nativeText: preparation.arms[REPLAY_ARMS.NATIVE].text,
    mcoText: preparation.arms[REPLAY_ARMS.MCO].text,
    model: wireModel,
    placement: options.placement ?? 'tool',
  });
  const preflight = runPreflight({ contexts, preparation, payload, providerCalls: 0 });
  const crossCheck = preparation.source === 'host'
    ? comparePreparations(preparation, await prepareFromHookInTemporaryStore(payload))
    : { available: false, identical: null, identicalWithoutTheReference: null, difference: null };
  const run = await runReplay({
    contexts,
    endpoint: options.endpoint,
    model: wireModel,
    apiKey,
    budget,
  });
  const report = {
    mode: 'live',
    started: true,
    ok: preflight.ok && run.ok && crossCheck.identicalWithoutTheReference !== false,
    code: preflight.ok
      ? (run.ok ? null : run.abort?.code ?? REPLAY_CODES.PROVIDER_ERROR)
      : REPLAY_CODES.PREPARATION_FAILED,
    providerCalls: run.providerCalls,
    // The **egress ledger** of the run: every attempt, its outcome and the
    // requests which were refused.
    egress: budget.report(),
    source: preparation.source,
    route: {
      requested: options.model,
      wireModel,
      endpoint: options.endpoint,
      accessModel: preconditions.detail.accessModel,
      fallback: 'none',
      httpException: preconditions.detail.httpException ?? null,
      tailscale: httpException === null ? null : { verified: true },
    },
    preparation: {
      source: preparation.source,
      payload: { bytes: Buffer.byteLength(payload, 'utf8'), sha256: sha256Of(payload) },
      arms: Object.fromEntries(REPLAY_ARM_ORDER.map((arm) => [arm, {
        bytes: preparation.arms[arm].bytes,
        sha256: preparation.arms[arm].sha256,
        strategy: preparation.arms[arm].strategy ?? null,
      }])),
      evidence: preparation.evidence ?? null,
    },
    crossCheck,
    contexts: {
      model: contexts.model,
      placement: contexts.placement,
      arms: Object.fromEntries(REPLAY_ARM_ORDER.map((arm) => [arm, contexts.arms[arm].meta])),
    },
    comparison: preflight.comparison,
    quality: { compressionSufficiency: preflight.sufficiency },
    checks: preflight.checks,
    usage: Object.fromEntries(Object.entries(run.arms).map(([arm, entry]) => [arm, entry.usage])),
    measurement: Object.fromEntries(Object.entries(run.arms).map(([arm, entry]) => [arm, entry.measurement])),
    arms: Object.fromEntries(Object.entries(run.arms).map(([arm, entry]) => [arm, {
      status: entry.status,
      latencyMs: entry.latencyMs,
      requestSha256: entry.requestSha256,
      requestBytes: entry.requestBytes,
      toolOutputBytes: entry.toolOutputBytes,
      usage: entry.usage,
      route: entry.route,
      quality: entry.quality,
      answer: entry.answer,
      response: entry.response,
    }])),
    result: comparisonOfArms(run.arms),
    abort: run.abort,
    separation: separationBlock(),
    note: 'the provider reported its own token counts; the replay\'s own figures are never estimated',
  };
  await writeReport(report, options);
  return report;
}

/**
 * The **preparation**, whichever source the caller named.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
async function prepare(options = {}) {
  const payload = options.payload ?? buildTestLog();
  if (options.source === 'hook') {
    const directory = await mkdtemp(path.join(tmpdir(), 'mco-r10-store-'));
    try {
      return await prepareFromHook({ text: payload, storeDirectory: directory });
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }
  return await prepareFromHost({ ompExe: options.ompExe, payload });
}

/**
 * The hermetic preparation in a **throwaway store**.
 *
 * The cross-check needs the product's own path without a host; the store
 * it writes into is created for this call and removed with it.
 *
 * @param {string} payload the uncompressed tool output
 * @returns {Promise<object>}
 */
async function prepareFromHookInTemporaryStore(payload) {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r10-crosscheck-'));
  try {
    return await prepareFromHook({ text: payload, storeDirectory: directory });
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The **wire model id** of a pinned route.
 *
 * The route is `provider/model`; the gateway expects the model part. The
 * split is the pilot's own (`writeProviderConfig`), so both write the same
 * route the same way.
 *
 * @param {string} route the pinned route
 * @returns {string}
 */
export function wireModelOf(route) {
  const separator = typeof route === 'string' ? route.indexOf('/') : -1;
  return separator === -1 ? String(route) : route.slice(separator + 1);
}

/**
 * Writes the **report** of the run.
 *
 * The report carries hashes, lengths and structure — never a request body
 * and never a secret. The key is named by its variable, not by its value.
 *
 * @param {object} report
 * @param {object} options
 * @returns {Promise<string|null>} the path of the artefact
 */
async function writeReport(report, options = {}) {
  const target = options.out ?? path.join(ROOT, 'artifacts', 'tk14-r10', `${report.mode}.json`);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return target;
}

/**
 * The **command-line entry point**.
 *
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv) {
  const { code, report } = await runCli(argv);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return code;
}

const isMain = process.argv[1] !== undefined
  && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  process.exitCode = await main(process.argv.slice(2));
}
