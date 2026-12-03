import {
  LOG_SUMMARY_MARKER,
  createLogBuildStrategy,
} from '@mco/core';

import { createOmpSafePatchProducer } from './tk11-safe-mode.js';

const NODE_SPEC_INTEGER_KEYS = Object.freeze([
  'tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo',
]);
const NODE_SPEC_TOTAL_KEYS = Object.freeze([
  'pass', 'fail', 'cancelled', 'skipped', 'todo',
]);
const NODE_SPEC_KEYS = Object.freeze([...NODE_SPEC_INTEGER_KEYS, 'duration_ms']);
const NODE_SPEC_LINE = /^\s*\u2139\s+(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\s+(\S+)\s*$/;
const NODE_SPEC_PASS = /^\s*(?:\u2714|\u2713)\s+\S/m;
const NODE_SPEC_FAILURE = /^\s*(?:\u2716|\u00d7|\u2717|FAIL\b|FAILED\b|not ok\s+\d+\b)/m;
const TEST_LOG_WARNING = /\b(?:warning|warn|deprecated|deprecation|experimentalwarning)\b/i;
const TEST_DETAIL_REQUEST = /\b(?:raw|original|verbatim|exact(?:ly)?|unchanged|full\s+(?:test\s+)?log|full\s+output|all\s+tests?|test\s+names?|individual\s+tests?)\b|\b(?:vollst(?:a|\u00e4)ndig(?:e|es|en)?\s+(?:testprotokoll|log|ausgabe)|alle\s+tests?|testnamen|einzeltests?|unver(?:a|\u00e4)ndert|originalausgabe|rohausgabe)\b/i;

/** Explicitly states that controlled lossy compression has no stored original. */
export const TEST_LOG_ORIGINAL_MARKER =
  '[mco-original-unavailable:v1 reason=lossy-test-log-compression store=none]';

const PROCESS_EXIT_MARKER = '[mco-process-exit:v1 code=0 source=details.trace.status]';
const LOG_STRATEGY = createLogBuildStrategy();

function ownData(object, key) {
  const descriptor = object !== null && typeof object === 'object'
    ? Object.getOwnPropertyDescriptor(object, key)
    : undefined;
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

/** Whether the one format-aware test-log strategy may run. */
export function resolveTestLogPolicy(policy) {
  return { enabled: policy?.v1?.testLog?.enabled === true };
}

/** Fail-closed gate for complete successful native Node.js Spec output. */
export function isSuccessfulNativeNodeSpecResult(event, prompt, text) {
  try {
    if (typeof prompt !== 'string' || prompt.trim().length === 0
        || ownData(event, 'toolName') !== 'bash' || ownData(event, 'isError') !== false
        || typeof text !== 'string' || !NODE_SPEC_PASS.test(text)
        || TEST_LOG_WARNING.test(text) || NODE_SPEC_FAILURE.test(text)
        || TEST_DETAIL_REQUEST.test(prompt)) return false;

    const details = ownData(event, 'details');
    const trace = ownData(details, 'trace');
    if (ownData(trace, 'status') !== 0) return false;

    const summary = new Map();
    for (const line of text.split(/\r?\n/)) {
      const match = NODE_SPEC_LINE.exec(line);
      if (match === null) continue;
      if (summary.has(match[1])) return false;
      summary.set(match[1], match[2]);
    }
    if (NODE_SPEC_KEYS.some((key) => !summary.has(key))) return false;

    const counts = Object.fromEntries(NODE_SPEC_INTEGER_KEYS.map((key) => {
      const value = summary.get(key);
      return [key, /^\d+$/.test(value) ? Number(value) : Number.NaN];
    }));
    const duration = Number(summary.get('duration_ms'));
    return !Object.values(counts).some((value) => !Number.isSafeInteger(value))
      && Number.isFinite(duration) && duration >= 0
      && counts.tests === NODE_SPEC_TOTAL_KEYS.reduce((total, key) => total + counts[key], 0)
      && counts.fail === 0 && counts.cancelled === 0;
  } catch {
    return false;
  }
}

/**
 * Builds the model-facing candidate with the existing log strategy. No store
 * reference is minted: the explicit marker records that the original is gone.
 */
export function buildTestLogCompression(event, prompt) {
  try {
    const blocks = ownData(event, 'content');
    if (!Array.isArray(blocks) || blocks.length !== 1) return null;
    const block = blocks[0];
    if (ownData(block, 'type') !== 'text') return null;
    const original = ownData(block, 'text');
    if (!isSuccessfulNativeNodeSpecResult(event, prompt, original)
        || LOG_STRATEGY.detect(original) <= 0) return null;

    const originalBytes = Buffer.byteLength(original, 'utf8');
    const compressed = LOG_STRATEGY.compress({
      text: original,
      byteLength: originalBytes,
      storeRef: null,
      storeRefToken: TEST_LOG_ORIGINAL_MARKER,
      toolHint: 'bash',
    });
    if (compressed?.kind !== 'ok' || compressed.reversibility !== 'R'
        || typeof compressed.text !== 'string') return null;

    const candidate = `${compressed.text}${compressed.text.endsWith('\n') ? '' : '\n'}`
      + `${PROCESS_EXIT_MARKER}\n`;
    if (!candidate.startsWith(LOG_SUMMARY_MARKER)
        || candidate.includes('[mco-ref:')
        || Buffer.byteLength(candidate, 'utf8') >= originalBytes) return null;
    return candidate;
  } catch {
    return null;
  }
}

/** Installs only the independent test-log policy. */
export function installTestLogCompression(api, options = {}) {
  if (options.enabled !== true || typeof api?.on !== 'function') {
    return Object.freeze({
      active: false,
      transform: () => undefined,
      snapshot: () => Object.freeze({
        observed: 0,
        compressed: 0,
        passed: 0,
        patchRejected: 0,
        originalBytes: 0,
        transmittedBytes: 0,
      }),
    });
  }

  const patcher = createOmpSafePatchProducer({ supportedSummaries: [LOG_SUMMARY_MARKER] });
  let prompt = null;
  const counters = {
    observed: 0, compressed: 0, passed: 0, patchRejected: 0,
    originalBytes: 0, transmittedBytes: 0,
  };
  const resetCounters = () => {
    counters.observed = 0;
    counters.compressed = 0;
    counters.passed = 0;
    counters.patchRejected = 0;
    counters.originalBytes = 0;
    counters.transmittedBytes = 0;
  };

  api.on('before_agent_start', (event) => {
    prompt = ownData(event, 'prompt');
    return undefined;
  });
  api.on('tool_result', (event) => {
    counters.observed += 1;
    const candidate = buildTestLogCompression(event, prompt);
    if (candidate === null) {
      counters.passed += 1;
      return undefined;
    }
    const patch = patcher.transform(event, candidate);
    if (patch === undefined) {
      counters.patchRejected += 1;
      counters.passed += 1;
      return undefined;
    }
    counters.compressed += 1;
    counters.originalBytes += Buffer.byteLength(event.content[0].text);
    counters.transmittedBytes += Buffer.byteLength(patch.content[0].text);
    return patch;
  });
  // A switch or branch starts a different session in the same process, so the
  // counts would otherwise be attributed to the wrong session record.
  for (const event of ['session_switch', 'session_branch']) {
    api.on(event, () => {
      prompt = null;
      resetCounters();
      return undefined;
    });
  }
  api.on('session_shutdown', () => {
    prompt = null;
    return undefined;
  });

  return Object.freeze({
    active: true,
    transform(event, taskPrompt = prompt) {
      const candidate = buildTestLogCompression(event, taskPrompt);
      return candidate === null ? undefined : patcher.transform(event, candidate);
    },
    snapshot: () => Object.freeze({ ...counters }),
  });
}
