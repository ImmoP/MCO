/**
 * TK-14/R29 — offline intent probe.
 *
 * **Question this fixture answers.** Which task intention is *actually*
 * available at the moment the OMP `tool_result` hook runs?
 *
 * The probe records **shapes, never payload**: the key set of the event, the
 * key set of the tool input, the key set of the extension context, and the
 * length/digest of the prompt the host handed over. The prompt itself is
 * synthetic — this file is the only author of it — so a bounded prefix is
 * recorded as well; it makes the answer readable instead of merely
 * countable.
 *
 * **No store, no mutation, no network.** The probe registers no tool and
 * returns `undefined` from every handler, so the host's tool result stays
 * byte-identical. The only endpoint is the loopback mock of the runner.
 */

import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import path from 'node:path';

const RECORD_FILE = 'tk14-r29-intent-probe.jsonl';

interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

/** One own property of an untrusted object, read without a cast. */
function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  return Reflect.get(value, key);
}

/** The key set of an object, sorted. Never the values. */
function keysOf(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return [];
  return Object.keys(value).sort();
}

/** The type of every own key, sorted by key. Never the values. */
function shapeOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};
  const out: Record<string, string> = {};
  for (const key of Object.keys(value).sort()) {
    const inner = Reflect.get(value, key);
    out[key] = inner === null ? 'null' : Array.isArray(inner) ? 'array' : typeof inner;
  }
  return out;
}

/** The length of every string-valued own key, sorted by key. */
function stringValueLengths(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null) return {};
  const out: Record<string, number> = {};
  for (const key of Object.keys(value).sort()) {
    const inner = Reflect.get(value, key);
    if (typeof inner === 'string') out[key] = inner.length;
  }
  return out;
}

/**
 * The enumerable key set of an object, **including inherited** accessors.
 * The host's extension context exposes `agent` and `sessionManager` as
 * prototype getters, so `Object.keys()` alone would hide them.
 */
function enumerableKeys(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return [];
  const keys: string[] = [];
  for (const key in value) keys.push(key);
  return [...new Set(keys)].sort();
}

/** The text of a single text block, or the empty string. */
function singleText(content: unknown): string {
  if (!Array.isArray(content) || content.length !== 1) return '';
  const text = field(content[0], 'text');
  return typeof text === 'string' ? text : '';
}

function record(payload: Record<string, unknown>): void {
  try {
    const dir = process.env.PI_CODING_AGENT_DIR;
    if (!dir) return;
    appendFileSync(
      path.join(dir, RECORD_FILE),
      JSON.stringify(payload) + '\n',
      'utf8',
    );
  } catch {
    // The probe is an observation instrument: it never fails the host.
  }
}

/**
 * Records the shape of the host's own schema builder. The restore tool's
 * schema decides whether an optional parameter can be expressed at all, and
 * that is a fact about the host, not an assumption.
 */
function recordZod(api: OmpHost): void {
  const zod: unknown = Reflect.get(api as unknown as Record<string, unknown>, 'zod');
  const stringBuilder = typeof Reflect.get(zod as object, 'string') === 'function'
    ? (Reflect.get(zod as object, 'string') as () => unknown)()
    : null;
  record({
    kind: 'zod',
    zodKeys: keysOf(zod),
    hasObject: typeof Reflect.get(zod as object, 'object') === 'function',
    hasString: typeof Reflect.get(zod as object, 'string') === 'function',
    hasNumber: typeof Reflect.get(zod as object, 'number') === 'function',
    stringBuilderKeys: keysOf(stringBuilder),
    stringBuilderHasOptional: typeof Reflect.get(stringBuilder as object, 'optional') === 'function',
    apiKeys: keysOf(api),
  });
}

export default async function tk14R29IntentProbe(omp: OmpHost): Promise<void> {
  recordZod(omp);
  let beforeAgentStartCount = 0;

  omp.on('before_agent_start', (event: unknown) => {
    beforeAgentStartCount += 1;
    const raw = field(event, 'prompt');
    const prompt = typeof raw === 'string' ? raw : '';
    record({
      kind: 'before_agent_start',
      count: beforeAgentStartCount,
      eventKeys: keysOf(event),
      reason: field(event, 'reason') ?? null,
      promptType: typeof raw,
      promptLength: prompt.length,
      promptSha256: createHash('sha256').update(prompt, 'utf8').digest('hex').slice(0, 16),
      promptPrefix: prompt.slice(0, 120),
      hasSystemPrompt: field(event, 'systemPrompt') !== undefined,
    });
    return undefined;
  });

  omp.on('tool_result', (event: unknown, ctx: unknown) => {
    const content = field(event, 'content');
    record({
      kind: 'tool_result',
      beforeAgentStartCount,
      eventKeys: keysOf(event),
      eventShape: shapeOf(event),
      toolName: field(event, 'toolName') ?? null,
      toolCallId: field(event, 'toolCallId') ?? null,
      inputShape: shapeOf(field(event, 'input')),
      inputStringValueLengths: stringValueLengths(field(event, 'input')),
      contentBlockCount: Array.isArray(content) ? content.length : null,
      contentBytes: Buffer.byteLength(singleText(content), 'utf8'),
      detailsKeys: keysOf(field(event, 'details')),
      ctxKeys: enumerableKeys(ctx),
      ctxOwnKeys: keysOf(ctx),
      ctxAgentKind: (() => {
        const kind = field(field(ctx, 'agent'), 'kind');
        return typeof kind === 'string' ? kind : null;
      })(),
      ctxSessionManager: (() => {
        const manager = field(ctx, 'sessionManager');
        const getter = field(manager, 'getSessionId');
        if (typeof getter !== 'function') return 'absent';
        try {
          const id = (getter as () => unknown).call(manager);
          return typeof id === 'string' ? 'string:' + id.length : typeof id;
        } catch {
          return 'throws';
        }
      })(),
    });
    return undefined;
  });
}
