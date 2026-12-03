/**
 * TK-14 / R15 — the **auxiliary call probe** of the qualified OMP host.
 *
 * ## What this file proves
 *
 * The host compresses the **skill descriptions** before the agent's
 * first request. Those compressions are **separate model calls** on a
 * **separate model** — the `smol` role — and R14 measured them as
 * *uncontrolled*: they never fire the pre-send hook.
 *
 * This probe answers the question that matters: **do they reach the
 * registered transport?**
 *
 * The answer depends on the `smol` model role. When the role points at
 * the registered provider, the compressions resolve to the registered
 * api, and they therefore go through the registered transport. The
 * probe records the **shape** of every call it receives, so the
 * auxiliary calls (a `messages` array without a system prompt and
 * without tools) can be told apart from the agent's own turns.
 *
 * ## What it never does
 *
 * It never opens a socket, never touches the global installation and
 * never writes outside the isolated agent directory.
 */

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The environment flag which allows the probe to run at all. */
const ALLOW = 'isolated-local-lab-only';

/** The name of the report file inside the isolated agent directory. */
const REPORT_FILE = 'tk14-r15-auxiliary-probe.json';

/** The **custom api name** of the probe's transport. */
const API_NAME = 'mco-r15-probe-api';

/** The name of the probe's provider. */
const PROVIDER_NAME = 'mco-r15-probe';

/** The model id the probe registers. */
const MODEL_ID = 'mco-r15-probe-model';

/**
 * The **extension API** of the host, as far as the probe uses it.
 */
interface AuxProbeApi {
  registerProvider(name: string, provider: unknown): void;
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

/**
 * The **shape** of a value, without its content.
 *
 * @param value the value
 * @returns {string} the shape
 */
function shapeOf(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * The **keys** of an object, sorted.
 *
 * @param value the value
 * @returns {string[]} the keys
 */
function keysOf(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return [];
  return Object.keys(value as Record<string, unknown>).sort();
}

/**
 * Reads a **string** field of an unknown value.
 *
 * @param source the source
 * @param key the key
 * @returns {string|null} the value
 */
function stringField(source: unknown, key: string): string | null {
  if (source === null || typeof source !== 'object') return null;
  const candidate = (source as Record<string, unknown>)[key];
  return typeof candidate === 'string' ? candidate : null;
}

/**
 * Whether the probe may run.
 */
function probeAllowed(): boolean {
  return process.env.MCO_TK15_AUX_PROBE_ALLOW === ALLOW
    && typeof process.env.PI_CODING_AGENT_DIR === 'string'
    && process.env.PI_CODING_AGENT_DIR.length > 0;
}

/**
 * The **probe transport**.
 *
 * It never opens a socket. It records the **shape** of every call and
 * answers with a fixed text, so the host completes its turn.
 *
 * @param model the model context
 * @param context the provider context
 * @param options the streaming options
 * @returns {AsyncGenerator<object>} the events
 */
async function* probeTransport(
  model: unknown,
  context: unknown,
  options: unknown,
): AsyncGenerator<object, void, unknown> {
  const state = (globalThis as { __mcoR15AuxState?: { calls: number; shapes: string[] } }).__mcoR15AuxState;
  const source = (context ?? {}) as Record<string, unknown>;
  const keys = keysOf(source);
  const opts = (options ?? {}) as Record<string, unknown>;
  const compaction = opts.codexCompaction === true;
  // An **auxiliary** call carries only the messages: no system prompt
  // and no tools. The agent's own turn carries both.
  const auxiliary = keys.includes('messages') && !keys.includes('tools');
  const shape = `${keys.join(',')}|${compaction ? 'compaction' : (auxiliary ? 'auxiliary' : 'turn')}`;
  if (state !== undefined) {
    state.calls += 1;
    state.shapes.push(shape);
  }

  const partial = {
    role: 'assistant',
    content: [],
    api: stringField(model, 'api') ?? API_NAME,
    provider: PROVIDER_NAME,
    model: MODEL_ID,
    usage: {
      input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
  yield { type: 'text_start', contentIndex: 0, partial };
  yield { type: 'text_delta', contentIndex: 0, delta: 'ok', partial };
  yield { type: 'done', reason: 'stop', message: partial };
}

/**
 * The extension factory.
 *
 * @param omp the extension API of the host
 */
export default function tk14R15AuxiliaryProbe(omp: AuxProbeApi) {
  if (!probeAllowed()) return;

  const state = { calls: 0, shapes: [] as string[] };
  (globalThis as { __mcoR15AuxState?: { calls: number; shapes: string[] } }).__mcoR15AuxState = state;

  const agentDir = process.env.PI_CODING_AGENT_DIR as string;
  const reportPath = path.join(agentDir, REPORT_FILE);

  omp.registerProvider(PROVIDER_NAME, {
    api: API_NAME,
    baseUrl: 'http://127.0.0.1:0',
    apiKey: 'probe',
    models: [{
      id: MODEL_ID,
      name: 'MCO R15 Auxiliary Probe Model',
      api: API_NAME,
      provider: PROVIDER_NAME,
      baseUrl: 'http://127.0.0.1:0',
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 32768,
      maxTokens: 4096,
    }],
    streamSimple: probeTransport,
  });

  const writeReport = async (): Promise<void> => {
    const auxiliary = state.shapes.filter((shape) => shape.endsWith('|auxiliary')).length;
    const compaction = state.shapes.filter((shape) => shape.endsWith('|compaction')).length;
    const turn = state.shapes.filter((shape) => shape.endsWith('|turn')).length;
    try {
      await writeFile(reportPath, `${JSON.stringify({
        provider: PROVIDER_NAME,
        model: MODEL_ID,
        calls: state.calls,
        auxiliary,
        compaction,
        turn,
        shapes: state.shapes,
      }, null, 2)}\n`, { encoding: 'utf8' });
    } catch {
      // A missing report is a missing proof; it never fails the run.
    }
  };

  omp.on('session_shutdown', async () => {
    await writeReport();
  });

  process.on('exit', () => {
    void writeReport();
  });
}
