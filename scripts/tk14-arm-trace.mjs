#!/usr/bin/env node
/**
 * TK-14-R7 — the **structured trace** of one agent arm.
 *
 * ## Why this module exists
 *
 * The fourth live run (15.11.2026) lost its diagnosis. The pilot read the
 * arm's session, published the arm's entry **after** the compression gate
 * and deleted the arm's directory — so an abort at that gate took the
 * per-arm evidence with it, and the transcript was gone before anybody
 * could read it. The token balance survived (the usage is accounted
 * before the abort checks); the **reason** did not.
 *
 * A full transcript is not the answer: it carries the model's own content
 * and the host's decoration of it, and it is far too large to keep as a
 * diagnostic artifact. What a run needs is a **data-sparing structured
 * trace**: the facts which answer "what did the agent do, what did the
 * hook see, and why did nothing get compressed".
 *
 * ## What the trace carries
 *
 * | section | source | answers |
 * | --- | --- | --- |
 * | `calls` | the session | which tool, which argument **key names**, how large the result the agent received, whether it was compressed, whether the host shook it away |
 * | `turns` | the session | the provider's usage per turn and whether it is complete |
 * | `usage` | the session | the completeness status of the arm's usage |
 * | `compaction` | the session | the host's own context management, when it left a mark |
 * | `hook` | the extension's counters | what the hook saw, which strategy the core chose, why it declined, whether the store confirmed a write, whether a reference was published |
 * | `restore` | the extension's counters | the restore calls and their outcome |
 *
 * ## The rule this module never breaks
 *
 * **No content, ever.** The trace carries names, numbers and codes:
 *
 * - a **tool name** is a capability name, not content;
 * - an **argument key name** is the model's vocabulary, not its content —
 *   the **values** never enter the trace;
 * - a **command summary** carries the program and the flags, never the
 *   arguments, never the paths, never the text;
 * - a **result length** is a number, not the result;
 * - a **store reference** is a capability and is never recorded — not even
 *   in part;
 * - a **marker family** is a fixed word out of a whitelist, never the
 *   marker's payload.
 *
 * @module scripts/tk14-arm-trace
 */

/**
 * The **marker families** the trace may name.
 *
 * The list is a whitelist on purpose. A free pattern would also match
 * the store reference (`[mco-ref:…]`), and a reference is a capability:
 * a trace which carried one would hand the reader the original's address.
 *
 * @type {readonly string[]}
 */
export const TRACE_MARKER_FAMILIES = Object.freeze([
  'mco-log-summary:v1',
  'mco-dense-summary:v1',
  'mco-diff-summary:v1',
  'mco-search-summary:v1',
  'mco-tabular-summary:v1',
  'mco-restore-error',
  'shaken',
]);

/**
 * The **unknown** marker: a fact which the remaining evidence does not
 * carry is named, never guessed.
 *
 * @type {string}
 */
export const TRACE_UNKNOWN = 'unknown';

/**
 * A **program name**: a plain command name, at most 24 characters.
 */
const PROGRAM_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,23}$/;

/**
 * A **flag**: a dash, a name, at most 24 characters, no value.
 */
const FLAG_RE = /^--?[A-Za-z0-9_-]{1,24}$/;

/**
 * An **argument key name**: at most 32 characters of plain vocabulary.
 */
const KEY_RE = /^[A-Za-z0-9_.-]{1,32}$/;

/**
 * The host's **shake marker**: the host replaces a large tool result with
 * it when its own context management kicks in.
 */
const SHAKEN_RE = /\[shaken\s+~(\d+)\s+tokens/;

/**
 * The MCO **summary markers**: the compressed result's own head.
 */
const SUMMARY_RE = /\[(mco-(?:log|dense|diff|search|tabular)-summary:v1)/;

/**
 * The MCO **restore error** marker.
 */
const RESTORE_ERROR_RE = /\[mco-restore-error/;

/**
 * Reads the **entries** of a session file.
 *
 * A line which does not parse is skipped: a transcript which was cut in
 * half by a crashed host must still yield the turns it did record.
 *
 * @param {readonly string[]} sessionFiles the raw session files
 * @returns {object[]} the entries
 */
function entriesOf(sessionFiles) {
  const entries = [];
  for (const content of sessionFiles) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        entries.push(JSON.parse(trimmed));
      } catch {
        continue;
      }
    }
  }
  return entries;
}

/**
 * The **usage numbers** of one message, or `null` when it carries none.
 *
 * A figure which the provider did not report stays `null`: "not
 * reported" is not "zero".
 *
 * @param {object} usage the usage block
 * @returns {object|null} the numbers
 */
function usageNumbers(usage) {
  if (usage === null || typeof usage !== 'object') return null;
  const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  return {
    input: number(usage.input),
    output: number(usage.output),
    cacheRead: number(usage.cacheRead),
    cacheWrite: number(usage.cacheWrite),
    totalTokens: number(usage.totalTokens),
  };
}

/**
 * The **argument key names** of a tool call — the names only.
 *
 * @param {object} args the arguments of the call
 * @returns {string[]} the sorted key names
 */
function argumentKeys(args) {
  if (args === null || typeof args !== 'object') return [];
  return Object.keys(args)
    .filter((key) => KEY_RE.test(key))
    .sort();
}

/**
 * The **command summary** of a tool call.
 *
 * The summary names the **program** and the **flags**. The arguments are
 * not carried: they are the model's content, and the model decides what a
 * command says.
 *
 * @param {object} args the arguments of the call
 * @returns {object|null} the summary
 */
function commandSummary(args) {
  const command = args?.command;
  if (typeof command !== 'string' || command.trim().length === 0) return null;
  const tokens = command.trim().split(/\s+/);
  const program = PROGRAM_RE.test(tokens[0] ?? '') ? tokens[0] : null;
  const flags = tokens.filter((token) => FLAG_RE.test(token)).slice(0, 8);
  return {
    program,
    flags,
    bytes: Buffer.byteLength(command, 'utf8'),
  };
}

/**
 * The **marker family** of a tool result, or `null`.
 *
 * @param {string} text the text of the result
 * @returns {string|null} the family
 */
function markerFamily(text) {
  if (RESTORE_ERROR_RE.test(text)) return 'mco-restore-error';
  const summary = SUMMARY_RE.exec(text);
  if (summary !== null) return summary[1];
  if (SHAKEN_RE.test(text)) return 'shaken';
  return null;
}

/**
 * The **tool calls** of a session, with the result each one received.
 *
 * @param {object[]} entries the session entries
 * @returns {object[]} the calls
 */
function callsOf(entries) {
  const calls = [];
  const results = new Map();
  for (const entry of entries) {
    const message = entry?.message;
    if (message === null || typeof message !== 'object') continue;
    if (message.role === 'assistant') {
      for (const part of message.content ?? []) {
        if (part?.type !== 'toolCall') continue;
        calls.push({
          id: typeof part.id === 'string' ? part.id : null,
          tool: typeof part.name === 'string' ? part.name : null,
          args: part.arguments ?? {},
        });
      }
    }
    if (message.role === 'toolResult') {
      const text = (message.content ?? [])
        .filter((part) => part?.type === 'text')
        .map((part) => part.text ?? '')
        .join('\n');
      results.set(message.toolCallId, text);
    }
  }
  return calls.map((call, index) => {
    const text = results.get(call.id) ?? '';
    const family = markerFamily(text);
    const shaken = SHAKEN_RE.exec(text);
    return {
      index: index + 1,
      tool: call.tool,
      argumentKeys: argumentKeys(call.args),
      // A call which carries a **name** is a **supervised service** for
      // the host: it waits for the service and answers with its
      // readiness placeholder. The distinction is the whole reason two
      // identical reads can return two completely different things.
      supervised: Object.prototype.hasOwnProperty.call(call.args ?? {}, 'name'),
      command: commandSummary(call.args),
      resultBytes: Buffer.byteLength(text, 'utf8'),
      marker: family,
      compressed: family !== null && family.startsWith('mco-') && family.endsWith('-summary:v1'),
      shaken: shaken !== null,
      shakenTokens: shaken === null ? null : Number(shaken[1]),
    };
  });
}

/**
 * The **turns** of a session: the provider's usage per assistant turn.
 *
 * @param {object[]} entries the session entries
 * @returns {object[]} the turns
 */
function turnsOf(entries) {
  const turns = [];
  for (const entry of entries) {
    const message = entry?.message;
    if (message === null || typeof message !== 'object') continue;
    if (message.role !== 'assistant') continue;
    const usage = usageNumbers(message.usage);
    if (usage === null) continue;
    turns.push({
      index: turns.length + 1,
      input: usage.input,
      output: usage.output,
      cacheRead: usage.cacheRead,
      cacheWrite: usage.cacheWrite,
      totalTokens: usage.totalTokens,
      stopReason: typeof message.stopReason === 'string' ? message.stopReason : null,
      // A turn is **complete** when the provider reported both the input
      // and the output. A turn without one of them is not a zero — it is
      // an unreported figure.
      complete: usage.input !== null && usage.output !== null,
      errorMessage: typeof message.errorMessage === 'string' ? message.errorMessage : null,
      retryAttempt: message.retryRecovery?.attempt ?? null,
      retryStatus: message.retryRecovery?.status ?? null,
    });
  }
  return turns;
}

/**
 * The **completeness** of the usage of a set of turns.
 *
 * @param {object[]} turns the turns
 * @returns {object} the completeness status
 */
function usageStatus(turns) {
  const withoutInput = turns.filter((turn) => turn.input === null).length;
  const withoutOutput = turns.filter((turn) => turn.output === null).length;
  const sum = (field) => turns.reduce((total, turn) => total + (turn[field] ?? 0), 0);
  return {
    observations: turns.length,
    withoutInput,
    withoutOutput,
    complete: withoutInput === 0 && withoutOutput === 0,
    inputTokens: sum('input'),
    outputTokens: sum('output'),
    cacheReadTokens: sum('cacheRead'),
    cacheCreationTokens: sum('cacheWrite'),
    totalTokens: sum('totalTokens'),
  };
}

/**
 * The **host's context management** of a session.
 *
 * The host leaves a mark when it shakes a tool result away. The host's
 * **threshold** and the **context size** at the time are **not** part of
 * the session, so they are reported as unknown — never reconstructed.
 *
 * @param {object[]} calls the calls
 * @returns {object} the compaction events
 */
function compactionOf(calls) {
  const shaken = calls.filter((call) => call.shaken);
  return {
    events: shaken.length,
    methods: shaken.length === 0 ? [] : ['shake'],
    shakenTokens: shaken.map((call) => call.shakenTokens),
    thresholdTokens: null,
    contextTokens: null,
    note: 'the host records neither its threshold nor its context size in the session; both are unknown',
  };
}

/**
 * The **hook's own counters** of an arm.
 *
 * @param {object|null} extensionReport the extension's lifecycle report
 * @returns {object|null} the counters
 */
function hookOf(extensionReport) {
  const counters = extensionReport?.diagnosis ?? null;
  if (counters === null || typeof counters !== 'object') return null;
  return {
    toolResultsObserved: counters.toolResultsObserved ?? 0,
    compressionEligible: counters.compressionEligible ?? 0,
    compressionAttempted: counters.compressionAttempted ?? 0,
    compressionApplied: counters.compressionApplied ?? 0,
    bypassReasons: { ...(counters.bypassReasons ?? {}) },
    coreReasons: { ...(counters.coreReasons ?? {}) },
    strategyIds: [...(counters.strategyIds ?? [])],
    storeWritesConfirmed: counters.storeWritesConfirmed ?? 0,
    referencesPublished: counters.referencesPublished ?? 0,
    restoreCalls: counters.restoreCalls ?? 0,
    restoreSuccesses: counters.restoreSuccesses ?? 0,
    restoreFailures: counters.restoreFailures ?? 0,
    events: (counters.events ?? []).map((event) => ({
      tool: event.tool ?? null,
      bytes: event.bytes ?? null,
    })),
    eventsDropped: counters.eventsDropped ?? 0,
  };
}

/**
 * The **restore behaviour** of an arm.
 *
 * @param {object|null} hook the hook's counters
 * @returns {object} the restore behaviour
 */
function restoreOf(hook) {
  if (hook === null) {
    return {
      calls: null,
      successes: null,
      failures: null,
      status: TRACE_UNKNOWN,
      note: 'the extension reported no counters: the restore behaviour is unknown',
    };
  }
  const calls = hook.restoreCalls;
  const status = calls === 0
    ? 'not_called'
    : (hook.restoreSuccesses > 0 ? 'restored' : 'refused');
  return {
    calls,
    successes: hook.restoreSuccesses,
    failures: hook.restoreFailures,
    status,
  };
}

/**
 * Builds the **structured trace** of one arm.
 *
 * The trace is built from the two sources which see different halves of
 * the arm: the **session** (what the agent did and what it was given) and
 * the **extension's counters** (what the hook did with it). Neither source
 * carries content into the trace.
 *
 * @param {object} options
 * @param {string} options.arm the arm
 * @param {readonly string[]} options.sessionFiles the raw session files
 * @param {object|null} [options.extensionReport] the extension's report
 * @param {object|null} [options.task] the task of the pair
 * @returns {object} the trace
 */
export function buildArmTrace({ arm, sessionFiles = [], extensionReport = null, task = null }) {
  const entries = entriesOf(sessionFiles);
  const calls = callsOf(entries);
  const turns = turnsOf(entries);
  const usage = usageStatus(turns);
  const hook = hookOf(extensionReport);
  const compaction = compactionOf(calls);
  const restore = restoreOf(hook);
  return {
    arm: typeof arm === 'string' ? arm : null,
    task: task?.name ?? null,
    calls,
    turns,
    usage,
    compaction,
    hook,
    restore,
    /**
     * The **coverage** of the hook: how many of the agent's tool results
     * the hook actually saw. A hook which saw fewer results than the
     * agent made calls is the difference between "MCO declined the
     * result" and "MCO never saw the result".
     */
    coverage: {
      sessionCalls: calls.length,
      hookObserved: hook?.toolResultsObserved ?? null,
      allObserved: hook === null
        ? null
        : (hook.toolResultsObserved >= calls.length),
    },
    note: 'counts, names and codes only: no content, no store reference, no argument value',
  };
}
