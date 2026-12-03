/**
 * TK-14 / R11 — the **provider response contract**.
 *
 * The seventh live test reported "HTTP 200, no answer, no usage" for
 * both arms and could not say why, because the response body was never
 * kept and the parser only knew one shape of body. These tests pin down
 * every shape a route can answer with, so that the next run can say
 * **what** the route answered instead of only **that** it answered.
 *
 * The suite runs **without a host and without a provider**: the local
 * mock only plays the route.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import {
  RESPONSE_CODES,
  RESPONSE_KINDS,
  RESPONSE_OUTCOMES,
  answerFrom,
  classifyResponse,
  finishReasonOf,
  parseProviderBody,
  usageFrom,
} from '../../../scripts/tk14-response-contract.mjs';
import { measurementOf } from '../../../scripts/tk14-controlled-context-replay.mjs';

/**
 * The **local route mock**.
 *
 * It answers with the body it was given, byte for byte, and it records
 * how many requests it received. It never executes a tool.
 *
 * @param {object} options
 * @param {string} options.body the raw body to answer with
 * @param {string} [options.contentType] the content type of the answer
 * @param {number} [options.status] the HTTP status
 * @returns {Promise<object>}
 */
async function startRouteMock({ body, contentType = 'application/json', status = 200 }) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(status, { 'content-type': contentType });
      res.end(body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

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

/* ===================================================================== *
 * The buffered shape.                                                    *
 * ===================================================================== */

test('TK-14-R11: a normal JSON answer is read with its usage', () => {
  const raw = JSON.stringify({
    id: 'chatcmpl-1',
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
  });
  const record = parseProviderBody({ raw });
  assert.equal(record.kind, RESPONSE_KINDS.JSON);
  assert.equal(record.answer, 'the answer');
  assert.equal(record.answerSource, 'message.content');
  assert.equal(record.finishReason, 'stop');
  assert.equal(record.choices, 1);
  assert.equal(record.usage.inputTokens, 100);
  assert.equal(record.usage.outputTokens, 20);
  assert.equal(record.usage.cacheReadTokens, 40);
  assert.equal(record.usage.reportedTotalTokens, 120);
  assert.equal(record.usagePresent, true);
  assert.equal(classifyResponse(record).outcome, RESPONSE_OUTCOMES.ANSWERED);
});

test('TK-14-R11: a separate reasoning field is read when the content is empty', () => {
  // The reasoning model leaves `content` empty and puts its text into
  // `reasoning_content`. A parser which stops at the empty string
  // reports "no answer" for a body which carries text.
  const record = parseProviderBody({
    raw: JSON.stringify({
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '', reasoning_content: 'the reasoning' },
        finish_reason: 'stop',
      }],
    }),
  });
  assert.equal(record.answer, 'the reasoning');
  assert.equal(record.answerSource, 'message.reasoning_content');
  assert.equal(classifyResponse(record).outcome, RESPONSE_OUTCOMES.ANSWERED);
});

test('TK-14-R11: the final content wins over the reasoning field', () => {
  const answer = answerFrom({
    choices: [{ message: { content: 'the final', reasoning_content: 'the thinking' } }],
  });
  assert.equal(answer.text, 'the final');
  assert.equal(answer.source, 'message.content');
});

test('TK-14-R11: empty and missing choices carry no answer', () => {
  const empty = parseProviderBody({ raw: JSON.stringify({ choices: [] }) });
  assert.equal(empty.choices, 0);
  assert.equal(empty.answer, '');
  assert.equal(empty.answerSource, null);
  assert.equal(classifyResponse(empty).outcome, RESPONSE_OUTCOMES.NO_ANSWER);
  const missing = parseProviderBody({ raw: JSON.stringify({ id: 'chatcmpl-2' }) });
  assert.equal(missing.choices, null);
  assert.equal(missing.answer, '');
  assert.equal(classifyResponse(missing).outcome, RESPONSE_OUTCOMES.NO_ANSWER);
});

test('TK-14-R11: an HTTP 200 without a final answer text is named as such', () => {
  const record = parseProviderBody({
    raw: JSON.stringify({
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '' },
        finish_reason: 'length',
      }],
    }),
  });
  const classification = classifyResponse(record);
  assert.equal(classification.outcome, RESPONSE_OUTCOMES.NO_ANSWER);
  assert.equal(classification.code, RESPONSE_CODES.NO_ANSWER_TEXT);
  // The finish reason is the evidence of what happened to the model.
  assert.equal(record.finishReason, 'length');
});

test('TK-14-R11: an error envelope is never read as a silent success', () => {
  const record = parseProviderBody({
    raw: JSON.stringify({ error: { code: 'rate_limit', message: 'slow down' } }),
  });
  const classification = classifyResponse(record);
  assert.equal(classification.outcome, RESPONSE_OUTCOMES.UNUSABLE);
  assert.equal(classification.code, RESPONSE_CODES.PROVIDER_ERROR_ENVELOPE);
  assert.equal(record.error.code, 'rate_limit');
});

/* ===================================================================== *
 * The streaming shape.                                                   *
 * ===================================================================== */

test('TK-14-R11: the content deltas of a stream are assembled', () => {
  const raw = sseBody([
    { choices: [{ index: 0, delta: { content: 'the ' } }] },
    { choices: [{ index: 0, delta: { content: 'answer' } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ]);
  const record = parseProviderBody({ raw });
  assert.equal(record.kind, RESPONSE_KINDS.SSE);
  assert.equal(record.answer, 'the answer');
  assert.equal(record.finishReason, 'stop');
  assert.equal(record.streamComplete, true);
  assert.equal(classifyResponse(record).outcome, RESPONSE_OUTCOMES.ANSWERED);
});

test('TK-14-R11: a separate usage event of a stream carries the usage', () => {
  const raw = sseBody([
    { choices: [{ index: 0, delta: { content: 'the answer' } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    { usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } },
  ]);
  const record = parseProviderBody({ raw });
  assert.equal(record.usagePresent, true);
  assert.equal(record.usage.inputTokens, 100);
  assert.equal(record.usage.reportedTotalTokens, 120);
  assert.equal(record.diagnostics.usageEvents, 1);
});

test('TK-14-R11: a stream without a final usage event keeps the usage UNKNOWN', () => {
  const raw = sseBody([
    { choices: [{ index: 0, delta: { content: 'the answer' } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ]);
  const record = parseProviderBody({ raw });
  assert.equal(record.answer, 'the answer');
  assert.equal(record.usagePresent, false);
  assert.equal(record.usage, null);
  // A missing usage is never a zero.
  assert.equal(usageFrom({ choices: [] }), null);
  const measurement = measurementOf([]);
  assert.equal(measurement.primary.totalTokens, null);
  assert.equal(measurement.secondary.inputTokens, null);
  assert.equal(measurement.secondary.outputTokens, null);
  assert.equal(measurement.secondary.cacheReadTokens, null);
  assert.equal(measurement.secondary.uncachedInputTokens, null);
});

test('TK-14-R11: an aborted stream is named as truncated', () => {
  const raw = sseBody([
    { choices: [{ index: 0, delta: { content: 'the begin' } }] },
  ], { done: false });
  const record = parseProviderBody({ raw });
  const classification = classifyResponse(record);
  assert.equal(record.streamComplete, false);
  assert.equal(classification.outcome, RESPONSE_OUTCOMES.NO_ANSWER);
  assert.equal(classification.code, RESPONSE_CODES.STREAM_TRUNCATED);
});

test('TK-14-R11: a damaged body is named as unusable', () => {
  const broken = parseProviderBody({ raw: '{"choices": [ {"message": ' });
  assert.equal(broken.kind, RESPONSE_KINDS.UNPARSEABLE);
  assert.equal(classifyResponse(broken).outcome, RESPONSE_OUTCOMES.UNUSABLE);
  assert.equal(classifyResponse(broken).code, RESPONSE_CODES.UNPARSEABLE_BODY);
  const empty = parseProviderBody({ raw: '   ' });
  assert.equal(empty.kind, RESPONSE_KINDS.EMPTY);
  assert.equal(classifyResponse(empty).code, RESPONSE_CODES.EMPTY_BODY);
  const truncated = parseProviderBody({ raw: '{"choices":[]}', truncated: true });
  assert.equal(classifyResponse(truncated).code, RESPONSE_CODES.BODY_TRUNCATED);
});

test('TK-14-R11: the finish reason of a body is read as it is', () => {
  assert.equal(finishReasonOf({ choices: [{ finish_reason: 'length' }] }), 'length');
  assert.equal(finishReasonOf({ choices: [{ finish_reason: null }] }), null);
  assert.equal(finishReasonOf({}), null);
});
