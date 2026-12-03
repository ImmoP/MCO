/**
 * TK-19 regression fixtures — the measured OMP 19.4.1 `tool_result` shapes,
 * as frozen synthetic events.
 *
 * Every string here is synthetic prose; nothing from a real corpus or session
 * is reproduced. The shapes (key sets and nesting) are the ones measured on
 * OMP 19.4.1: a `read` result carries `details` with `totalLines`,
 * `rowPrefixes`, `displayContent`, `fileSize`, `meta` and optionally
 * `truncation`, `raw`, `summary`; a `bash` result carries `cwd`, `access`,
 * `timeoutSeconds`, `wallTimeMs`, `wallTimeNoticeEmitted` and a `trace` that
 * holds the full script and history.
 */

const SESSION = 'tk19-shapes';

/** Synthetic prose large enough to clear the 4 KiB default minimum. */
export function proseBody(lines = 200) {
  return Array.from({ length: lines }, (_, i) =>
    `line ${i + 1}: the fixture keeps this sentence because it is prose, not noise.`).join('\n') + '\n';
}

/** Synthetic prose for a `read` body, distinct from `proseBody`. */
export function urlBody(lines = 180) {
  return Array.from({ length: lines }, (_, i) =>
    `entry ${i + 1}: a page of notes kept for the fixture, nothing else.`).join('\n') + '\n';
}

function readEvent(toolCallId, text, input, details) {
  return Object.freeze({
    type: 'tool_result',
    toolName: 'read',
    toolCallId,
    isError: false,
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    input: Object.freeze(input),
    details: Object.freeze(details),
  });
}

/**
 * The plain 19.4.1 `read` result: the exact measured `details` key set.
 */
export function readFile(text = proseBody()) {
  const details = {
    totalLines: text.split('\n').length - 1,
    rowPrefixes: false,
    displayContent: { text },
    fileSize: Buffer.byteLength(text, 'utf8'),
    meta: { source: { type: 'path', value: 'docs/notes.md' } },
  };
  return readEvent('call_shape_read', text, { path: 'docs/notes.md' }, details);
}

/** `read` with the raw flag set on the host side. */
export function readFileRaw(text = proseBody()) {
  return readEvent('call_shape_read_raw', text, { path: 'docs/notes.md' }, {
    ...readFile().details,
    raw: true,
  });
}

/** `read` with the host's own truncation notice attached. */
export function readFileTruncated(text = proseBody()) {
  const details = readFile().details;
  return readEvent('call_shape_read_truncated', text, { path: 'docs/notes.md' }, {
    ...details,
    truncation: {
      truncated: true,
      truncatedBy: 'lines',
      totalLines: details.totalLines,
      totalBytes: details.fileSize,
      outputLines: 100,
      outputBytes: 7652,
      lastLinePartial: false,
      firstLineExceedsLimit: false,
    },
  });
}

/** `read` with a host-generated summary. */
export function readFileSummary(text = proseBody()) {
  return readEvent('call_shape_read_summary', text, { path: 'docs/notes.md' }, {
    ...readFile().details,
    summary: 'A file of prose; the fixture keeps no other claim about it.',
  });
}

const URL_HEADER = 'URL: https://notes.example/fixture-page\nContent-Type: text/markdown\n\n---\n\n';

/**
 * The 19.4.1 `read` result for a URL: no `displayContent`, and the header
 * `URL: …\nContent-Type: …\n\n---\n\n` precedes the body.
 */
export function readUrl(text = urlBody()) {
  return Object.freeze({
    type: 'tool_result',
    toolName: 'read',
    toolCallId: 'call_shape_read_url',
    isError: false,
    content: Object.freeze([Object.freeze({ type: 'text', text: URL_HEADER + text })]),
    input: Object.freeze({ url: 'https://notes.example/fixture-page' }),
    details: Object.freeze({
      kind: 'url',
      url: 'https://notes.example/fixture-page',
      finalUrl: 'https://notes.example/fixture-page/',
      contentType: 'text/markdown',
      method: 'GET',
      notes: Object.freeze([]),
      truncated: false,
      meta: Object.freeze({ source: Object.freeze({ type: 'url', value: 'https://notes.example/fixture-page' }) }),
    }),
  });
}

/** The synthetic script the trace holds; large on purpose. */
export function bashTraceScript() {
  const lines = Array.from({ length: 64 }, (_, i) =>
    `step ${i + 1}: a line of the recorded fixture script, kept to bulk the trace up.`);
  return lines.join('\n');
}

/**
 * The 19.4.1 `bash` result. `details.trace` deliberately holds a large string
 * (~4 KB) so a test can prove the patch never touches it.
 */
export function bashResult(traceScript = bashTraceScript()) {
  const output = proseBody(120);
  return Object.freeze({
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: 'call_shape_bash',
    isError: false,
    content: Object.freeze([Object.freeze({ type: 'text', text: output })]),
    input: Object.freeze({ command: 'fixture --run' }),
    details: Object.freeze({
      cwd: null,
      access: null,
      timeoutSeconds: 120,
      wallTimeMs: 900,
      wallTimeNoticeEmitted: false,
      trace: Object.freeze({
        v: 1,
        seq: 1,
        script: traceScript,
        history: Object.freeze([]),
        units: Object.freeze({}),
        rootVpid: 1,
        t_ns: 1,
        status: 0,
      }),
    }),
  });
}

/** The 19.4.1 `bash` result for a non-zero exit. */
export function bashExitCode(text = 'fixture finished with a non-zero exit\n') {
  return Object.freeze({
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: 'call_shape_bash_exit',
    isError: false,
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    input: Object.freeze({ command: 'fixture --fail' }),
    details: Object.freeze({
      cwd: null,
      access: null,
      exitCode: 2,
      timeoutSeconds: 120,
      wallTimeMs: 40,
      wallTimeNoticeEmitted: false,
      meta: Object.freeze({ source: Object.freeze({ type: 'command', value: 'fixture --fail' }) }),
    }),
  });
}

/** A 19.x `write` result: plain `details` with `path` and `bytes`. */
export function writeResult(text = 'wrote 1234 bytes to fixture.txt\n') {
  return Object.freeze({
    type: 'tool_result',
    toolName: 'write',
    toolCallId: 'call_shape_write',
    isError: false,
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    input: Object.freeze({ path: 'fixture.txt', content: 'x' }),
    details: Object.freeze({
      path: 'fixture.txt',
      bytes: 1234,
      created: true,
      meta: Object.freeze({ source: Object.freeze({ type: 'path', value: 'fixture.txt' }) }),
    }),
  });
}

/** A 19.x `edit` result: plain `details` with `path`, `replacements` and `bytes`. */
export function editResult(text = 'applied 2 replacements to fixture.txt\n') {
  return Object.freeze({
    type: 'tool_result',
    toolName: 'edit',
    toolCallId: 'call_shape_edit',
    isError: false,
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    input: Object.freeze({ path: 'fixture.txt', old_string: 'a', new_string: 'b' }),
    details: Object.freeze({
      path: 'fixture.txt',
      replacements: 2,
      bytes: 1240,
      meta: Object.freeze({ source: Object.freeze({ type: 'path', value: 'fixture.txt' }) }),
    }),
  });
}

/** A 19.x `eval` result: plain `details` with the run metadata. */
export function evalResult(text = 'cell finished without error\n') {
  return Object.freeze({
    type: 'tool_result',
    toolName: 'eval',
    toolCallId: 'call_shape_eval',
    isError: false,
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    input: Object.freeze({ language: 'py', code: 'print(1)' }),
    details: Object.freeze({
      language: 'py',
      exitCode: 0,
      wallTimeMs: 12,
      meta: Object.freeze({ source: Object.freeze({ type: 'eval', value: 'py' }) }),
    }),
  });
}

/** A `tool_result` from a tool this module has never seen. */
export function unknownToolResult(text = 'the fixture tool answered once\n') {
  return Object.freeze({
    type: 'tool_result',
    toolName: 'fixture_tool',
    toolCallId: 'call_shape_unknown',
    isError: false,
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    input: Object.freeze({ action: 'ping' }),
    details: Object.freeze({
      hostField: 'kept',
      nested: Object.freeze({ counter: 3 }),
      meta: Object.freeze({ source: Object.freeze({ type: 'unknown', value: 'fixture_tool' }) }),
    }),
  });
}

export { SESSION };
