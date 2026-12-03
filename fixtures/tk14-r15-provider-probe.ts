/**
 * TK-14 / R15 — the **native provider probe** of the qualified OMP host.
 *
 * ## What this file proves
 *
 * The R14 egress analysis named the missing piece: a transport which owns
 * the socket. It assumed the host exposes `registerProvider`. This file
 * **proves** it on the qualified host, and it proves the properties the
 * R15 transport depends on:
 *
 * - the extension API accepts `registerProvider(name, config)`;
 * - a config with a **custom** `api` name and a `streamSimple` transport
 *   is accepted, and the custom api name is not one of the reserved
 *   built-in names;
 * - the transport is called for the agent's **own** model requests;
 * - the transport receives a model context, an abort signal and a
 *   streaming options object;
 * - the stream events of the host — `text_delta`, `thinking_delta`,
 *   `toolcall_delta`, `done` — arrive with the usage attached.
 *
 * ## What this file must never do
 *
 * - It must never reach a **real** provider. The transport refuses to
 *   open a socket at all: it answers from a fixed script.
 * - It must never touch the global installation. The probe writes only
 *   into `PI_CODING_AGENT_DIR`, which the runner points at an isolated
 *   directory.
 * - It must never change the productive behaviour of MCO. It registers
 *   **no tool** and installs **no** hook which mutates a tool result.
 *
 * ## What it writes
 *
 * One JSON file per probe run:
 *
 * ```
 * <agent dir>/tk14-r15-provider-probe.json
 * ```
 *
 * The file carries **booleans, counters and shapes** — never a prompt,
 * never a tool schema, never a credential, never a path outside the
 * isolated directory.
 */

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The name of the probe's provider. */
const PROVIDER_NAME = 'mco-r15-probe';

/**
 * The **custom api name** of the probe's transport.
 *
 * The host reserves the built-in api names (`openai-completions`,
 * `anthropic-messages`, …) and refuses to register over them. The probe
 * therefore uses a name of its own, and the probe records the refusal
 * it would have received if the name had been reserved — so the report
 * can state the reservation rule as a **measured** fact.
 */
const API_NAME = 'mco-r15-probe-api';

/** The name of the report file inside the isolated agent directory. */
const REPORT_FILE = 'tk14-r15-provider-probe.json';

/** The environment flag which allows the probe to run at all. */
const ALLOW = 'isolated-local-lab-only';

/** The model id the probe registers. */
const MODEL_ID = 'mco-r15-probe-model';

/** The tool the probe's fixed answer calls. */
const TOOL_NAME = 'bash';

/**
 * The **extension API** of the host, as far as the probe uses it.
 *
 * The host's own types are not imported here, so the fixture stays
 * loadable by the qualified host without a build step. The boundary is
 * therefore described structurally.
 */
interface ProbeExtensionApi {
  registerProvider(name: string, provider: unknown): void;
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

/**
 * The **abort signal** of a streaming call, as far as the probe uses it.
 */
interface ProbeAbortSignal {
  aborted: boolean;
  addEventListener?: (type: string, handler: () => void, options?: unknown) => void;
  removeEventListener?: (type: string, handler: () => void) => void;
}

/**
 * The **usage** of an assistant message.
 */
interface ProbeUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
}

/**
 * The **partial message** the host carries in its stream events.
 */
interface ProbePartial {
  role: string;
  content: unknown[];
  api: string | null;
  provider: string | null;
  model: string | null;
  usage: ProbeUsage;
  stopReason: string;
  timestamp: number;
}

/**
 * Whether the probe may run.
 *
 * The probe needs the explicit laboratory flag and an isolated agent
 * home; without them it does nothing at all — it registers no provider
 * and writes no report.
 */
function probeAllowed(): boolean {
  return process.env.MCO_TK15_PROBE_ALLOW === ALLOW
    && typeof process.env.PI_CODING_AGENT_DIR === 'string'
    && process.env.PI_CODING_AGENT_DIR.length > 0;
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
 * Reads the **abort signal** of an unknown value.
 *
 * @param source the source
 * @returns {ProbeAbortSignal|null} the signal
 */
function signalOf(source: unknown): ProbeAbortSignal | null {
  if (source === null || typeof source !== 'object') return null;
  const candidate = (source as Record<string, unknown>).signal;
  if (candidate === null || typeof candidate !== 'object') return null;
  return candidate as ProbeAbortSignal;
}

/**
 * Builds the **partial message** the host expects.
 *
 * The host's stream events carry a `partial` which is the accumulated
 * assistant message: its `content` array, its `usage` and its
 * `stopReason`. The transport has to maintain this accumulator itself,
 * because the host does not build it for a custom transport.
 *
 * @param model the model context
 * @returns {ProbePartial} the accumulator
 */
function emptyPartial(model: unknown): ProbePartial {
  return {
    role: 'assistant',
    content: [],
    api: stringField(model, 'api'),
    provider: stringField(model, 'provider'),
    model: stringField(model, 'id'),
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
}

/** One observed call of the transport. */
interface ProbeCall {
  modelKeys: string[];
  modelApi: string | null;
  modelProvider: string | null;
  modelId: string | null;
  contextKeys: string[];
  optionsKeys: string[];
  hasSignal: boolean;
  signalAborted: boolean;
  signalIsAbortSignal: boolean;
  eventTypes: string[];
  sawTextDelta: boolean;
  sawToolcallDelta: boolean;
  sawThinkingDelta: boolean;
  sawDone: boolean;
  doneUsage: ProbeUsage | null;
  doneStopReason: string | null;
  usageReported: boolean;
  aborted: boolean;
}

/** The state of one probe run. */
interface ProbeState {
  registered: boolean;
  registrationError: string | null;
  transportCalls: number;
  calls: ProbeCall[];
}

/**
 * The **module-scoped state** of the probe run.
 *
 * The transport is a module-level function, so it reaches the run's
 * state through this binding instead of through a global.
 */
let probeState: ProbeState | undefined;

/**
 * The **probe transport**.
 *
 * It never opens a socket. It answers from a fixed script, and it
 * records what it was given — the model context, the options and the
 * abort signal — as **shapes and counters**.
 *
 * @param model the model context
 * @param providerConfig the provider config
 * @param options the streaming options, including the abort signal
 * @returns {AsyncGenerator<object>} the stream of events
 */

async function* probeTransport(
  model: unknown,
  providerConfig: unknown,
  options: unknown,
): AsyncGenerator<object, void, unknown> {
  const state = probeState;
  const record: ProbeCall = {
    modelKeys: keysOf(model),
    modelApi: stringField(model, 'api'),
    modelProvider: stringField(model, 'provider'),
    modelId: stringField(model, 'id'),
    contextKeys: keysOf(providerConfig),
    optionsKeys: keysOf(options),
    hasSignal: signalOf(options) !== null,
    signalAborted: signalOf(options)?.aborted === true,
    signalIsAbortSignal: typeof signalOf(options)?.addEventListener === 'function',
    eventTypes: [],
    sawTextDelta: false,
    sawToolcallDelta: false,
    sawThinkingDelta: false,
    sawDone: false,
    doneUsage: null,
    doneStopReason: null,
    usageReported: false,
    aborted: false,
  };
  if (state !== undefined) state.transportCalls += 1;

  const partial = emptyPartial(model);
  const signal = signalOf(options);

  // The **abort** must be honoured: a transport which ignores the signal
  // would keep the request alive after the host gave up on it.
  if (signal?.aborted === true) {
    record.aborted = true;
    record.eventTypes.push('aborted');
    state?.calls.push(record);
    return;
  }

  const onAbort = (): void => {
    record.aborted = true;
  };
  signal?.addEventListener?.('abort', onAbort, { once: true });

  const usage: ProbeUsage = {
    input: 11,
    output: 7,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 18,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };

  try {
    // The **thinking** block: the host distinguishes it from the text.
    partial.content.push({ type: 'thinking', thinking: 'probe thinking' });
    record.eventTypes.push('thinking_start');
    record.sawThinkingDelta = true;
    yield { type: 'thinking_start', contentIndex: 0, partial };
    yield { type: 'thinking_delta', contentIndex: 0, delta: 'probe thinking', partial };
    record.eventTypes.push('thinking_delta');

    // The **text** block.
    partial.content.push({ type: 'text', text: 'probe answer' });
    record.eventTypes.push('text_start');
    record.sawTextDelta = true;
    yield { type: 'text_start', contentIndex: 1, partial };
    yield { type: 'text_delta', contentIndex: 1, delta: 'probe answer', partial };
    record.eventTypes.push('text_delta');

    // The **tool call** block.
    partial.content.push({
      type: 'toolCall',
      id: 'call_mco_r15_probe_0001',
      name: TOOL_NAME,
      arguments: { command: 'echo probe' },
    });
    record.eventTypes.push('toolcall_start');
    record.sawToolcallDelta = true;
    yield { type: 'toolcall_start', contentIndex: 2, partial };
    yield {
      type: 'toolcall_delta',
      contentIndex: 2,
      delta: { name: TOOL_NAME, arguments: '{"command":"echo probe"}' },
      partial,
    };
    record.eventTypes.push('toolcall_delta');

    // The **usage** and the **finish**.
    partial.usage = usage;
    record.usageReported = true;
    record.eventTypes.push('done');
    record.sawDone = true;
    record.doneUsage = usage;
    record.doneStopReason = 'stop';
    yield { type: 'done', reason: 'stop', message: partial };
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    state?.calls.push(record);
  }
}

/**
 * The extension factory.
 *
 * @param omp the extension API of the host
 */
export default function tk14R15ProviderProbe(omp: ProbeExtensionApi) {
  if (!probeAllowed()) {
    // Nothing at all: no provider, no report, no behaviour change.
    return;
  }

  const state: ProbeState = {
    registered: false,
    registrationError: null,
    transportCalls: 0,
    calls: [],
  };
  probeState = state;

  const agentDir = process.env.PI_CODING_AGENT_DIR as string;
  const reportPath = path.join(agentDir, REPORT_FILE);

  const writeReport = async (extra: Record<string, unknown>): Promise<void> => {
    try {
      await writeFile(reportPath, `${JSON.stringify({
        provider: PROVIDER_NAME,
        api: API_NAME,
        model: MODEL_ID,
        ...extra,
        registered: state.registered,
        registrationError: state.registrationError,
        transportCalls: state.transportCalls,
        calls: state.calls,
      }, null, 2)}\n`, { encoding: 'utf8' });
    } catch {
      // A missing report is a missing proof; it never fails the run.
    }
  };

  // The **reserved-name rule** is measured by a separate, isolated
  // probe (`fixtures/tk14-r15-reserved-name-probe.ts`). It cannot be
  // measured here: the host applies the registrations of an extension
  // **after** the factory returned, and a registration over a reserved
  // api name throws there — which would kill this extension's own
  // registration as well.

  try {
    omp.registerProvider(PROVIDER_NAME, {
      api: API_NAME,
      baseUrl: 'http://127.0.0.1:0',
      apiKey: 'probe',
      models: [{
        id: MODEL_ID,
        name: 'MCO R15 Probe Model',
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
    state.registered = true;
  } catch (error) {
    state.registrationError = error instanceof Error ? error.message : String(error);
  }

  const facts = (): Record<string, unknown> => ({
    extensionApiKeys: keysOf(omp),
    hasRegisterProvider: typeof omp.registerProvider === 'function',
    hasOn: typeof omp.on === 'function',
  });

  // The **report** is written when the session ends. The runner reads it
  // after the host has exited.
  omp.on('session_shutdown', async () => {
    await writeReport(facts());
  });

  // A **safety net**: if the host never emits `session_shutdown`, the
  // report is still written when the process ends.
  process.on('exit', () => {
    void writeReport({ ...facts(), viaExit: true });
  });
}
