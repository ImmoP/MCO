/**
 * TK-14 / R12 — the **HTTP response**: ten local fixtures of the wire.
 *
 * The eighth live test received an HTTP 200 whose body was neither JSON
 * nor a server-sent-event stream (`MCO_R11_UNPARSEABLE_BODY`, 558 bytes
 * on the wire). The transport had handed the parser the bytes of the
 * response **as they arrived**, without removing the content coding, and
 * had decoded them with the lossy `Buffer.toString('utf8')`.
 *
 * These fixtures pin down the wire end to end: every shape a route can
 * answer with is either a **valid answer** or a **named failure**. A
 * missing usage stays UNKNOWN in every case; a body is never guessed.
 *
 * The suite runs **without a host and without a provider**: the local
 * mock only plays the route, on the loopback interface.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import {
  REPLAY_ARMS,
  REPLAY_CODES,
  replayRequest,
  runReplay,
} from '../../../scripts/tk14-controlled-context-replay.mjs';
import {
  HTTP_BODY_CODES,
  decodeHttpBody,
} from '../../../scripts/tk14-http-body.mjs';
import {
  RESPONSE_CODES,
  RESPONSE_KINDS,
  RESPONSE_OUTCOMES,
  classifyResponse,
  parseProviderBody,
} from '../../../scripts/tk14-response-contract.mjs';
import { EgressBudget } from '../../../scripts/tk14-egress-budget.mjs';

/**
 * The **answer** of the mock.
 *
 * The envelope carries a marker in its `id`, so that a test can prove
 * that the raw body never reaches an artefact.
 */
const JSON_ANSWER = {
  id: 'chatcmpl-r12-envelope-marker',
  object: 'chat.completion',
  model: 'MiniMax-M3',
  choices: [{
    index: 0,
    message: { role: 'assistant', content: 'the answer' },
    finish_reason: 'stop',
  }],
  usage: {
    prompt_tokens: 100,
    completion_tokens: 20,
    total_tokens: 120,
    prompt_tokens_details: { cached_tokens: 40 },
  },
};

/**
 * A **server-sent-events** body.
 *
 * @param {object[]} events the events, in order
 * @param {boolean} [done] whether the stream carries its end marker
 * @returns {string}
 */
function sseBody(events, { done = true } = {}) {
  const parts = events.map((event) => `data: ${JSON.stringify(event)}\n\n`);
  if (done) parts.push('data: [DONE]\n\n');
  return parts.join('');
}

/**
 * The **local route mock**.
 *
 * It answers exactly as the fixture says and it never executes a tool.
 *
 * @param {Function} respond the answer of the route
 * @returns {Promise<object>}
 */
async function startRouteMock(respond) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => respond(req, res, Buffer.concat(chunks)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Sends one response.
 *
 * @param {object} res the server response
 * @param {object} options the status, the headers and the body
 */
function send(res, { status = 200, headers = {}, body = '' }) {
  res.writeHead(status, headers);
  res.end(body);
}

/**
 * A **released** egress budget.
 *
 * @param {number} [maxRequests] the limit
 * @returns {EgressBudget}
 */
function releasedBudget(maxRequests = 2) {
  return new EgressBudget({
    maxRequests,
    e3Approval: 'a-token',
    humanE3Approved: true,
  });
}

/**
 * Sends one request through the replay transport.
 *
 * @param {string} endpoint the route
 * @param {object} [options] the timeout of the request
 * @returns {Promise<{ response: object, budget: EgressBudget }>}
 */
async function requestRoute(endpoint, { timeoutMs = 5000 } = {}) {
  const budget = releasedBudget();
  const response = await replayRequest({
    endpoint,
    model: 'MiniMax-M3',
    apiKey: 'test-key',
    body: {
      model: 'MiniMax-M3',
      messages: [{ role: 'user', content: 'ping' }],
      stream: false,
    },
    budget,
    timeoutMs,
  });
  return { response, budget };
}

/**
 * The two **contexts** of a replay run.
 *
 * The test does not measure the compression; it measures the wire. The
 * contexts are therefore the two smallest ones which the run accepts.
 *
 * @returns {object}
 */
function minimalContexts() {
  const arm = () => ({
    body: { model: 'MiniMax-M3', messages: [{ role: 'user', content: 'ping' }], stream: false },
    meta: {
      requestSha256: 'a'.repeat(64),
      requestBytes: 64,
      messages: [{ contentBytes: 4 }],
    },
    toolIndex: 0,
  });
  return {
    model: 'MiniMax-M3',
    placement: 'tool',
    arms: { [REPLAY_ARMS.NATIVE]: arm(), [REPLAY_ARMS.MCO]: arm() },
  };
}

/* ===================================================================== *
 * 1 — a correct JSON body.                                             *
 * ===================================================================== */

test('TK-14-R12: a correct JSON body with content and usage is a valid answer', async () => {
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(JSON_ANSWER),
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(response.status, 200);
    assert.equal(response.decode.ok, true);
    assert.equal(response.record.kind, RESPONSE_KINDS.JSON);
    assert.equal(response.record.answer, 'the answer');
    assert.equal(response.record.answerSource, 'message.content');
    assert.equal(response.record.usagePresent, true);
    assert.equal(response.record.usage.reportedTotalTokens, 120);
    assert.equal(response.record.usage.cacheReadTokens, 40);
    // Without a content coding the wire and the body are the same bytes.
    assert.equal(response.wireBytes, response.bodyBytes);
    assert.equal(response.wireSha256, response.bodySha256);
    assert.equal(response.contentEncoding, null);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 2 — a correct server-sent-events body.                               *
 * ===================================================================== */

test('TK-14-R12: a correct SSE body with a final usage is a valid answer', async () => {
  const body = sseBody([
    { choices: [{ index: 0, delta: { content: 'the ' } }] },
    { choices: [{ index: 0, delta: { content: 'answer' } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    { usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } },
  ]);
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'text/event-stream' },
    body,
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(response.record.kind, RESPONSE_KINDS.SSE);
    assert.equal(response.record.answer, 'the answer');
    assert.equal(response.record.usagePresent, true);
    assert.equal(response.record.usage.reportedTotalTokens, 120);
    assert.equal(response.record.streamComplete, true);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 3 — a gzip-compressed body.                                          *
 * ===================================================================== */

test('TK-14-R12: a gzip-compressed JSON body is decoded and read', async () => {
  const plain = Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8');
  const coded = gzipSync(plain);
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-encoding': 'gzip' },
    body: coded,
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(response.decode.ok, true);
    assert.equal(response.record.answer, 'the answer');
    assert.equal(response.record.usagePresent, true);
    assert.equal(response.contentEncoding, 'gzip');
    // The wire and the body are two different byte sequences.
    assert.equal(response.wireBytes, coded.length);
    assert.equal(response.bodyBytes, plain.length);
    assert.notEqual(response.wireSha256, response.bodySha256);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 4 — a brotli-compressed body.                                        *
 * ===================================================================== */

test('TK-14-R12: a brotli-compressed JSON body is decoded and read', async () => {
  const plain = Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8');
  const coded = brotliCompressSync(plain);
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-encoding': 'br' },
    body: coded,
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(response.decode.ok, true);
    assert.equal(response.record.answer, 'the answer');
    assert.equal(response.contentEncoding, 'br');
    assert.equal(response.wireBytes, coded.length);
    assert.equal(response.bodyBytes, plain.length);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 5 — a binary body with HTTP 200.                                     *
 * ===================================================================== */

test('TK-14-R12: a binary body with HTTP 200 is a named failure, not an answer', async () => {
  const binary = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xfe, 0x00, 0x01]);
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: binary,
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(response.status, 200);
    assert.equal(response.decode.ok, false);
    assert.equal(response.code, HTTP_BODY_CODES.INVALID_UTF8);
    assert.equal(response.record, null);
    assert.equal(response.wireBytes, binary.length);
    assert.equal(response.bodyBytes, null);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 6 — an invalid UTF-8 body.                                           *
 * ===================================================================== */

test('TK-14-R12: an invalid UTF-8 body is named, never silently repaired', async () => {
  const body = Buffer.concat([
    Buffer.from('{"choices":[{"message":{"content":"', 'utf8'),
    Buffer.from([0xff, 0xfe]),
    Buffer.from('"}}]}', 'utf8'),
  ]);
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body,
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(response.code, HTTP_BODY_CODES.INVALID_UTF8);
    assert.equal(response.record, null);
    // The evidence names the bytes, not their content.
    assert.equal(response.wireBytes, body.length);
    assert.equal(typeof response.wireSha256, 'string');
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 7 — a truncated JSON body.                                           *
 * ===================================================================== */

test('TK-14-R12: a truncated JSON body is an unusable body, not an answer', async () => {
  const body = '{"choices":[{"index":0,"message":{"content":"part';
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body,
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(classifyResponse(response.record).code, RESPONSE_CODES.UNPARSEABLE_BODY);
    assert.equal(response.decode.ok, true);
    assert.equal(response.record.kind, RESPONSE_KINDS.UNPARSEABLE);
    assert.equal(response.record.answer, '');
    assert.equal(response.record.usagePresent, false);
    assert.equal(response.record.usage, null);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 8 — an aborted stream.                                               *
 * ===================================================================== */

test('TK-14-R12: an aborted stream is named and never hangs the run', async () => {
  const mock = await startRouteMock((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
    res.write('{"choices":[');
    setTimeout(() => { res.socket?.destroy(); }, 20);
  });
  try {
    const settled = await Promise.race([
      requestRoute(mock.endpoint),
      new Promise((resolve) => { setTimeout(() => resolve(null), 3000); }),
    ]);
    assert.notEqual(settled, null, 'a body which never arrives must not hang the run');
    assert.equal(settled.response.code, HTTP_BODY_CODES.BODY_ABORTED);
    assert.equal(settled.response.decode.ok, false);
    assert.equal(settled.response.record, null);
    assert.equal(settled.response.ok, false);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 9 — an error envelope with HTTP 200.                                 *
 * ===================================================================== */

test('TK-14-R12: an error envelope with HTTP 200 is a named failure', async () => {
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ error: { code: 'rate_limit', message: 'slow down' } }),
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(classifyResponse(response.record).code, RESPONSE_CODES.PROVIDER_ERROR_ENVELOPE);
    assert.equal(response.decode.ok, true);
    assert.equal(response.record.kind, RESPONSE_KINDS.JSON);
    assert.equal(response.record.error.code, 'rate_limit');
    assert.equal(response.record.usagePresent, false);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * 10 — missing and contradictory content headers.                       *
 * ===================================================================== */

test('TK-14-R12: a missing content type does not decide the body', async () => {
  const mock = await startRouteMock((req, res) => send(res, {
    headers: {},
    body: JSON.stringify(JSON_ANSWER),
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    // The shape of the body decides, not the header.
    assert.equal(response.record.answer, 'the answer');
    assert.equal(response.contentType, null);
    assert.equal(response.contentEncoding, null);
  } finally {
    await mock.close();
  }
});

test('TK-14-R12: a content coding which contradicts the bytes is a named failure', async () => {
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
    body: JSON.stringify(JSON_ANSWER),
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    // The header says gzip and the bytes are not gzip: the body is
    // refused by name instead of being decoded into garbage.
    assert.equal(response.code, HTTP_BODY_CODES.CONTENT_DECODE_FAILED);
    assert.equal(response.record, null);
    assert.equal(response.contentEncoding, 'gzip');
  } finally {
    await mock.close();
  }
});

test('TK-14-R12: a declared length which does not match the bytes is a named failure', async () => {
  const raw = Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8');
  const decoded = await decodeHttpBody({
    raw,
    headers: { 'content-type': 'application/json', 'content-length': String(raw.length + 7) },
  });
  assert.equal(decoded.ok, false);
  assert.equal(decoded.code, HTTP_BODY_CODES.CONTENT_LENGTH_MISMATCH);
  // The bytes and their hash are still the evidence.
  assert.equal(decoded.wire.bytes, raw.length);
  assert.equal(typeof decoded.wire.sha256, 'string');
});


test('TK-14-R12: the declared length is checked against the bytes before the coding is removed', async () => {
  // The framing is checked on the **wire**, before the content coding
  // is removed: a declared length belongs to the bytes which arrived,
  // not to the body they decode into.
  const plain = Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8');
  const coded = gzipSync(plain);
  const decoded = await decodeHttpBody({
    raw: coded,
    headers: {
      'content-type': 'application/json',
      'content-encoding': 'gzip',
      'content-length': String(plain.length),
    },
  });
  assert.equal(decoded.ok, false);
  assert.equal(decoded.code, HTTP_BODY_CODES.CONTENT_LENGTH_MISMATCH);
  assert.equal(decoded.wire.bytes, coded.length);
});

test('TK-14-R12: a body which grows past the decoded limit is a named failure', async () => {
  // The limit on the bytes which arrive is a limit on the **wire**. A
  // coded body is a different thing: a few kilobyte on the wire can be
  // hundreds of megabytes once the coding is removed. The decoded size
  // is therefore bounded **inside** the decoder.
  const plain = Buffer.alloc(4 * 1024 * 1024 + 1024, 0x41);
  const coded = gzipSync(plain);
  // The wire is far below the capture limit of the replay: the body
  // would pass every check which only looks at the bytes which arrived.
  assert.ok(coded.length < 1024 * 1024, 'the coded body stays below a megabyte');
  const decoded = await decodeHttpBody({
    raw: coded,
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
  });
  assert.equal(decoded.ok, false);
  assert.equal(decoded.code, HTTP_BODY_CODES.DECODED_TOO_LARGE);
  assert.equal(decoded.text, null);
  assert.equal(decoded.bytes, null);
  // The wire evidence survives the refusal.
  assert.equal(decoded.wire.bytes, coded.length);
  assert.equal(typeof decoded.wire.sha256, 'string');
});

test('TK-14-R12: a body below the decoded limit is read as before', async () => {
  const plain = Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8');
  const coded = gzipSync(plain);
  const decoded = await decodeHttpBody({
    raw: coded,
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
  });
  assert.equal(decoded.ok, true);
  assert.equal(decoded.bytes, plain.length);
  assert.equal(decoded.text, plain.toString('utf8'));
});

/* ===================================================================== *
 * The signature of the eighth live test.                               *
 * ===================================================================== */

test('TK-14-R12: the eighth live test signature is a coded body read as UTF-8', () => {
  const plain = Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8');
  const coded = gzipSync(plain);
  // What the transport of the eighth live test did: it decoded the bytes
  // as they arrived with the **lossy** `Buffer.toString('utf8')`.
  const lossy = coded.toString('utf8');
  const record = parseProviderBody({ raw: lossy, bodyBytes: coded.length });
  // The exact signature of the eighth live test.
  assert.equal(record.kind, RESPONSE_KINDS.UNPARSEABLE);
  assert.equal(record.diagnostics.jsonParsed, false);
  assert.deepEqual(record.diagnostics.topLevelKeys, []);
  assert.equal(record.diagnostics.sseEvents, 0);
  assert.equal(record.usagePresent, false);
  assert.equal(record.answer, '');
  // The proof that the body was not valid UTF-8: the wire carried fewer
  // bytes than the text which was read out of it.
  assert.equal(record.diagnostics.capturedBytes > record.diagnostics.bodyBytes, true);
});

test('TK-14-R12: the core http client does not decode a content coding', async () => {
  // The root cause, as a fact of the runtime: the core `http` module
  // hands the coded bytes to the caller. Only `fetch` decodes them, and
  // the replay transport is the core module.
  const plain = Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8');
  const coded = gzipSync(plain);
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
    body: coded,
  }));
  try {
    const { response } = await requestRoute(mock.endpoint);
    assert.equal(response.wireBytes, coded.length);
    assert.equal(response.bodyBytes, plain.length);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * The run and the artefact.                                             *
 * ===================================================================== */

test('TK-14-R12: a missing usage stays UNKNOWN and ends the run after the first arm', async () => {
  const payload = { ...JSON_ANSWER };
  delete payload.usage;
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }));
  try {
    const run = await runReplay({
      contexts: minimalContexts(),
      endpoint: mock.endpoint,
      model: 'MiniMax-M3',
      apiKey: 'test-key',
      budget: releasedBudget(),
    });
    assert.equal(run.ok, false);
    assert.equal(run.abort.code, REPLAY_CODES.USAGE_UNREPORTED);
    assert.equal(run.abort.arm, REPLAY_ARMS.NATIVE);
    const native = run.arms[REPLAY_ARMS.NATIVE];
    assert.equal(native.usage, null);
    assert.equal(native.measurement.primary.totalTokens, null);
    assert.equal(native.measurement.secondary.inputTokens, null);
    assert.equal(native.response.usagePresent, false);
  } finally {
    await mock.close();
  }
});

test('TK-14-R12: a coded body ends the run by name and keeps the wire evidence', async () => {
  const coded = gzipSync(Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8'));
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-encoding': 'gzip' },
    body: coded,
  }));
  try {
    const run = await runReplay({
      contexts: minimalContexts(),
      endpoint: mock.endpoint,
      model: 'MiniMax-M3',
      apiKey: 'test-key',
      budget: releasedBudget(),
    });
    // The comparison happened: the arm has an answer and a usage.
    assert.equal(run.arms[REPLAY_ARMS.NATIVE].response.kind, RESPONSE_KINDS.JSON);
    assert.equal(run.arms[REPLAY_ARMS.NATIVE].response.contentEncoding, 'gzip');
    assert.equal(run.arms[REPLAY_ARMS.NATIVE].response.wireBytes, coded.length);
    assert.equal(run.arms[REPLAY_ARMS.NATIVE].response.bodyBytes, Buffer.byteLength(JSON.stringify(JSON_ANSWER), 'utf8'));
  } finally {
    await mock.close();
  }
});

test('TK-14-R12: the artefact carries the wire evidence and never the body', async () => {
  const mock = await startRouteMock((req, res) => send(res, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(JSON_ANSWER),
  }));
  try {
    const run = await runReplay({
      contexts: minimalContexts(),
      endpoint: mock.endpoint,
      model: 'MiniMax-M3',
      apiKey: 'test-key',
      budget: releasedBudget(),
    });
    const serialised = JSON.stringify(run);
    // The envelope never reaches the artefact — only its sizes, its
    // hashes and its shape.
    assert.equal(serialised.includes(JSON_ANSWER.id), false);
    assert.equal(serialised.includes('"object":"chat.completion"'), false);
    assert.equal(serialised.includes('test-key'), false);
    const native = run.arms[REPLAY_ARMS.NATIVE];
    assert.equal(typeof native.response.bodySha256, 'string');
    assert.equal(typeof native.response.wireSha256, 'string');
    assert.equal(native.response.contentType, 'application/json; charset=utf-8');
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * The classification of the outcomes.                                  *
 * ===================================================================== */

test('TK-14-R12: every fixture ends in exactly one outcome', async () => {
  const plain = Buffer.from(JSON.stringify(JSON_ANSWER), 'utf8');
  const fixtures = [
    { name: 'json', headers: { 'content-type': 'application/json' }, body: plain },
    { name: 'gzip', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' }, body: gzipSync(plain) },
    { name: 'br', headers: { 'content-type': 'application/json', 'content-encoding': 'br' }, body: brotliCompressSync(plain) },
    { name: 'binary', headers: { 'content-type': 'application/json' }, body: Buffer.from([0xff, 0xfe]) },
    { name: 'lying coding', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' }, body: plain },
  ];
  for (const fixture of fixtures) {
    const mock = await startRouteMock((req, res) => send(res, {
      headers: fixture.headers,
      body: fixture.body,
    }));
    try {
      const { response } = await requestRoute(mock.endpoint);
      const outcome = response.decode.ok === false
        ? RESPONSE_OUTCOMES.UNUSABLE
        : response.record.kind === RESPONSE_KINDS.JSON
          ? RESPONSE_OUTCOMES.ANSWERED
          : RESPONSE_OUTCOMES.UNUSABLE;
      assert.equal(typeof outcome, 'string');
      assert.equal(outcome === RESPONSE_OUTCOMES.ANSWERED || outcome === RESPONSE_OUTCOMES.UNUSABLE, true);
      if (outcome === RESPONSE_OUTCOMES.ANSWERED) {
        assert.equal(response.record.answer, 'the answer');
        assert.equal(response.record.usagePresent, true);
      } else {
        // A failure is always **named**.
        assert.equal(typeof response.code, 'string');
        assert.equal(response.record, null);
      }
    } finally {
      await mock.close();
    }
  }
});
