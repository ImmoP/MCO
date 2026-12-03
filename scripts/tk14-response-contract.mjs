#!/usr/bin/env node
/**
 * TK-14 / R11 — the **provider response contract**.
 *
 * ## What this file is for
 *
 * A route answers in more than one shape. The gateway speaks the
 * OpenAI chat-completion shape, a streaming route speaks Server-Sent
 * Events, a reasoning model splits its text into a final `content` and a
 * separate `reasoning_content`, and a route which fails may answer with
 * an error envelope, an empty body or a truncated body.
 *
 * The replay of the seventh live test reported "HTTP 200, no answer, no
 * usage" for both arms and **could not say why**, because the response
 * body was never persisted: the parser's only answer was an empty
 * string and an empty usage block. This file is the missing half — it
 * reads **every** shape the route can answer with and it says, in one
 * record, what the body was.
 *
 * ## What it never does
 *
 * - It never invents a figure. A usage block the route did not report
 *   stays `null`; "not reported" is not "zero".
 * - It never claims a cause. The record says **what the body was**, and
 *   the caller decides what that means.
 * - It never stores a body. The record carries the shape, the sizes and
 *   the hashes — never the content.
 *
 * Usage:
 *   import { parseProviderBody } from './tk14-response-contract.mjs';
 */

import { usageOf } from './real-model-pilot.mjs';

/**
 * The shapes a provider route can answer with.
 *
 * `JSON` and `SSE` are the two **complete** shapes: a body of that kind
 * can carry an answer and a usage block. `EMPTY` and `UNPARSEABLE` are
 * the two shapes which carry **nothing** the replay can measure — a
 * body which is empty and a body which is not JSON are different
 * failures and are therefore named differently.
 */
export const RESPONSE_KINDS = Object.freeze({
  JSON: 'json',
  SSE: 'sse',
  EMPTY: 'empty',
  UNPARSEABLE: 'unparseable',
});

/**
 * The diagnostics of one response.
 *
 * The codes are the ones the replay reports; they name **what was
 * observed**, never a cause which was not observed.
 */
export const RESPONSE_CODES = Object.freeze({
  EMPTY_BODY: 'MCO_R11_EMPTY_BODY',
  UNPARSEABLE_BODY: 'MCO_R11_UNPARSEABLE_BODY',
  BODY_TRUNCATED: 'MCO_R11_BODY_TRUNCATED',
  PROVIDER_ERROR_ENVELOPE: 'MCO_R11_PROVIDER_ERROR_ENVELOPE',
  NO_ANSWER_TEXT: 'MCO_R11_NO_ANSWER_TEXT',
  NO_USAGE: 'MCO_R11_NO_USAGE',
  STREAM_TRUNCATED: 'MCO_R11_STREAM_TRUNCATED',
});

/**
 * The four outcomes of a **provider request**.
 *
 * - `ANSWERED` — the route delivered usable text.
 * - `NO_ANSWER` — the route answered, but the answer carries no text.
 * - `UNUSABLE` — the route's body carries nothing the replay can read.
 * - `FAILED` — the request never produced a response at all: the
 *   transport failed, the connection broke or the request timed out.
 *
 * The vocabulary belongs to the request, not to the body: the ledger
 * of the outgoing requests records it, so there is exactly one
 * vocabulary for what happened to a request.
 */
export const RESPONSE_OUTCOMES = Object.freeze({
  ANSWERED: 'answered',
  NO_ANSWER: 'no_answer',
  UNUSABLE: 'unusable',
  FAILED: 'failed',
});

/**
 * The **answer** of a chat-completion-shaped object.
 *
 * The order of the sources is the order of the OpenAI contract: the
 * final `content` first, the reasoning fields second, the legacy
 * `choices[0].text` last.
 *
 * **The empty string does not stop the search.** A reasoning model
 * which runs out of its `max_tokens` budget leaves `content` empty and
 * puts its text into `reasoning_content`; a parser which returns the
 * empty string at that point reports "no answer" for a body which
 * carries text. Every source is therefore searched for **text**, and an
 * empty string counts as "nothing there".
 *
 * @param {object} json the parsed response
 * @returns {{ text: string, source: string|null }} the text and where it came from
 */
export function answerFrom(json) {
  const choice = json?.choices?.[0];
  const message = choice?.message;
  const content = message?.content;
  if (typeof content === 'string' && content.length > 0) {
    return { text: content, source: 'message.content' };
  }
  if (Array.isArray(content)) {
    const parts = content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');
    if (parts.length > 0) return { text: parts, source: 'message.content.parts' };
  }
  for (const field of ['reasoning_content', 'reasoning']) {
    const value = message?.[field];
    if (typeof value === 'string' && value.length > 0) {
      return { text: value, source: `message.${field}` };
    }
    if (Array.isArray(value)) {
      const parts = value
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('');
      if (parts.length > 0) return { text: parts, source: `message.${field}.parts` };
    }
  }
  if (typeof choice?.text === 'string' && choice.text.length > 0) {
    return { text: choice.text, source: 'choices[0].text' };
  }
  return { text: '', source: null };
}

/**
 * The **usage** of a provider response.
 *
 * The provider's own numbers, in the pilot's field names. A figure the
 * provider did not report stays `null` — "not reported" is not "zero".
 *
 * The raw block is normalised into the pilot's canonical names first:
 * the gateway speaks the OpenAI spellings (`prompt_tokens`,
 * `prompt_tokens_details.cached_tokens`, …), and the pilot's own parser
 * speaks the host's names. The normalisation is the only place where the
 * two vocabularies meet.
 *
 * @param {object} json the parsed response
 * @returns {object|null} the usage, or `null` when the route reported none
 */
export function usageFrom(json) {
  const raw = json?.usage ?? null;
  if (raw === null || typeof raw !== 'object') return null;
  const cacheRead = raw.prompt_tokens_details?.cached_tokens
    ?? raw.cache_read_input_tokens
    ?? raw.cache_read_tokens
    ?? raw.cacheRead
    ?? null;
  const cacheCreation = raw.cache_creation_input_tokens
    ?? raw.cache_creation_tokens
    ?? raw.cacheCreation
    ?? raw.prompt_tokens_details?.cache_creation_tokens
    ?? null;
  return usageOf({
    input: raw.prompt_tokens ?? raw.input_tokens ?? raw.inputTokens ?? raw.input ?? null,
    output: raw.completion_tokens ?? raw.output_tokens ?? raw.outputTokens ?? raw.output ?? null,
    cacheRead,
    cacheWrite: cacheCreation,
    totalTokens: raw.total_tokens ?? raw.totalTokens ?? raw.total ?? null,
  });
}

/**
 * The **finish reason** of a response.
 *
 * `length` is the reason a model gives when it ran into its token
 * budget; it is the difference between "the model had nothing to say"
 * and "the model was cut off". It is therefore read and reported, never
 * smoothed away.
 *
 * @param {object} json the parsed response
 * @returns {string|null}
 */
export function finishReasonOf(json) {
  const reason = json?.choices?.[0]?.finish_reason;
  return typeof reason === 'string' && reason.length > 0 ? reason : null;
}

/**
 * The **error envelope** of a response, if the body carries one.
 *
 * Some routes answer with HTTP 200 and an error object in the body.
 * The envelope is read so that such an answer is never mistaken for a
 * silent success.
 *
 * @param {object} json the parsed response
 * @returns {object|null} the envelope, or `null` when the body carries none
 */
export function errorEnvelopeOf(json) {
  const error = json?.error ?? null;
  if (error === null || typeof error !== 'object') return null;
  const pick = (value) => (typeof value === 'string' ? value : null);
  return {
    code: pick(error.code) ?? pick(error.type) ?? null,
    type: pick(error.type),
    message: pick(error.message),
  };
}

/**
 * The **text** of a content part list.
 *
 * @param {unknown} parts the parts
 * @returns {string}
 */
function partsText(parts) {
  if (!Array.isArray(parts)) return '';
  return parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
}

/**
 * The **events** of a Server-Sent-Events body.
 *
 * The events are the `data:` lines, in order. `[DONE]` ends the
 * stream; it is reported as the end marker and not as an event.
 *
 * @param {string} raw the raw body
 * @returns {{ events: object[], done: boolean, malformed: number }} the events
 */
export function sseEvents(raw) {
  const events = [];
  let done = false;
  let malformed = 0;
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data.length === 0) continue;
    if (data.trim() === '[DONE]') {
      done = true;
      continue;
    }
    try {
      events.push(JSON.parse(data));
    } catch {
      malformed += 1;
    }
  }
  return { events, done, malformed };
}

/**
 * The **normalised** object of a streaming body.
 *
 * The deltas of the stream are folded into the shape of a chat
 * completion, so that one reader can read a streamed answer and a
 * buffered one. The usage block of a stream is the one of the **last**
 * event which carried one; a stream whose last event carries no usage
 * keeps its usage at `null` — a missing usage figure is never
 * completed from an earlier event of a different call.
 *
 * @param {object[]} events the parsed events
 * @returns {{ json: object, usageEvents: number, sawFinishReason: boolean }}
 */
export function normalizeStream(events) {
  let content = '';
  let reasoning = '';
  let finishReason = null;
  let usage = null;
  let usageEvents = 0;
  for (const event of events) {
    const choice = event?.choices?.[0];
    const delta = choice?.delta ?? null;
    if (delta !== null) {
      if (typeof delta.content === 'string') content += delta.content;
      else if (Array.isArray(delta.content)) content += partsText(delta.content);
      if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
      else if (Array.isArray(delta.reasoning_content)) reasoning += partsText(delta.reasoning_content);
    }
    // Some routes send the whole message instead of a delta.
    const message = choice?.message ?? null;
    if (message !== null) {
      if (typeof message.content === 'string') content += message.content;
      else if (Array.isArray(message.content)) content += partsText(message.content);
      if (typeof message.reasoning_content === 'string') reasoning += message.reasoning_content;
    }
    if (typeof choice?.finish_reason === 'string' && choice.finish_reason.length > 0) {
      finishReason = choice.finish_reason;
    }
    if (event?.usage !== null && typeof event?.usage === 'object') {
      usageEvents += 1;
      usage = event.usage;
    }
  }
  const message = { role: 'assistant', content };
  if (reasoning.length > 0) message.reasoning_content = reasoning;
  const choices = [{
    index: 0,
    message,
    finish_reason: finishReason ?? 'unknown',
  }];
  const json = { choices };
  if (usage !== null) json.usage = usage;
  return { json, usageEvents, sawFinishReason: finishReason !== null };
}

/**
 * The **shape** of a raw body.
 *
 * @param {string} raw the raw body
 * @returns {string} one of the `RESPONSE_KINDS`
 */
export function kindOfBody(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length === 0) return RESPONSE_KINDS.EMPTY;
  if (text.startsWith('{') || text.startsWith('[')) return RESPONSE_KINDS.JSON;
  if (/^data:/m.test(text)) return RESPONSE_KINDS.SSE;
  return RESPONSE_KINDS.UNPARSEABLE;
}

/**
 * The **record** of one provider response.
 *
 * The record is the evidence the seventh live test did not keep: it
 * says what the body was, how large it was, whether it parsed, whether
 * the route reported a usage block, and what the answer was — with the
 * source of the answer named, so that a text which came out of the
 * reasoning field is never presented as a final answer.
 *
 * The **wire** is the part which came before the body: the bytes as they
 * arrived, their hash and the header allowlist. The eighth live test
 * proved that a body can be unreadable because of the wire and not
 * because of its shape, so the record keeps both.
 *
 * @param {object} options
 * @param {string} options.raw the body as the parser reads it
 * @param {number} [options.bodyBytes] the length of that body in bytes
 * @param {boolean} [options.truncated] whether the capture cut the body short
 * @param {object} [options.wire] the wire evidence of the response
 * @returns {object} the record
 */
export function parseProviderBody({ raw, bodyBytes = null, truncated = false, wire = null } = {}) {
  const text = typeof raw === 'string' ? raw : '';
  const kind = kindOfBody(text);
  const record = {
    kind,
    answer: '',
    answerSource: null,
    usage: null,
    usagePresent: false,
    finishReason: null,
    choices: null,
    error: null,
    truncated: truncated === true,
    streamComplete: null,
    diagnostics: {
      bodyBytes: typeof bodyBytes === 'number' ? bodyBytes : Buffer.byteLength(text, 'utf8'),
      capturedBytes: Buffer.byteLength(text, 'utf8'),
      jsonParsed: false,
      topLevelKeys: [],
      sseEvents: 0,
      sseMalformed: 0,
      usageEvents: 0,
      // The **wire**: the bytes as they arrived, their hash and the
      // header allowlist. It is `null` when the caller has no wire.
      wire: wire === null ? null : {
        bytes: typeof wire.bytes === 'number' ? wire.bytes : null,
        sha256: typeof wire.sha256 === 'string' ? wire.sha256 : null,
        contentEncoding: typeof wire.contentEncoding === 'string' ? wire.contentEncoding : null,
        contentType: typeof wire.contentType === 'string' ? wire.contentType : null,
        contentLength: typeof wire.contentLength === 'number' ? wire.contentLength : null,
      },
    },
  };
  if (kind === RESPONSE_KINDS.EMPTY) return record;
  if (kind === RESPONSE_KINDS.UNPARSEABLE) return record;
  if (kind === RESPONSE_KINDS.JSON) {
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // A body which **looks** like JSON but is not JSON is an
      // unparseable body, not a JSON body: the kind names what the body
      // is, not what it was meant to be.
      record.kind = RESPONSE_KINDS.UNPARSEABLE;
      return record;
    }
    record.diagnostics.jsonParsed = true;
    record.diagnostics.topLevelKeys = json !== null && typeof json === 'object'
      ? Object.keys(json).sort()
      : [];
    record.choices = Array.isArray(json?.choices) ? json.choices.length : null;
    record.error = errorEnvelopeOf(json);
    record.finishReason = finishReasonOf(json);
    const usage = usageFrom(json);
    record.usage = usage;
    record.usagePresent = usage !== null;
    const answer = answerFrom(json);
    record.answer = answer.text;
    record.answerSource = answer.source;
    return record;
  }
  // The streaming shape.
  const { events, done, malformed } = sseEvents(text);
  const normalized = normalizeStream(events);
  record.diagnostics.sseEvents = events.length;
  record.diagnostics.sseMalformed = malformed;
  record.diagnostics.usageEvents = normalized.usageEvents;
  record.diagnostics.jsonParsed = events.length > 0;
  record.diagnostics.topLevelKeys = ['choices'];
  record.streamComplete = done || normalized.sawFinishReason;
  record.choices = normalized.json.choices.length;
  record.error = errorEnvelopeOf(normalized.json);
  record.finishReason = finishReasonOf(normalized.json);
  const usage = usageFrom(normalized.json);
  record.usage = usage;
  record.usagePresent = usage !== null;
  const answer = answerFrom(normalized.json);
  record.answer = answer.text;
  record.answerSource = answer.source;
  return record;
}

/**
 * The **outcome** of a response record.
 *
 * The classification is about **what the body was**; it never names a
 * cause which the body does not show.
 *
 * @param {object} record the record of `parseProviderBody`
 * @returns {{ outcome: string, code: string|null, reason: string }}
 */
export function classifyResponse(record) {
  if (record === null || typeof record !== 'object') {
    return {
      outcome: RESPONSE_OUTCOMES.UNUSABLE,
      code: RESPONSE_CODES.EMPTY_BODY,
      reason: 'there is no response record',
    };
  }
  if (record.truncated === true) {
    return {
      outcome: RESPONSE_OUTCOMES.UNUSABLE,
      code: RESPONSE_CODES.BODY_TRUNCATED,
      reason: 'the capture cut the body short, so it cannot be read as a whole',
    };
  }
  if (record.kind === RESPONSE_KINDS.EMPTY) {
    return {
      outcome: RESPONSE_OUTCOMES.UNUSABLE,
      code: RESPONSE_CODES.EMPTY_BODY,
      reason: 'the route answered with an empty body',
    };
  }
  if (record.kind === RESPONSE_KINDS.UNPARSEABLE) {
    return {
      outcome: RESPONSE_OUTCOMES.UNUSABLE,
      code: RESPONSE_CODES.UNPARSEABLE_BODY,
      reason: 'the body is neither JSON nor a server-sent-event stream',
    };
  }
  if (record.error !== null) {
    return {
      outcome: RESPONSE_OUTCOMES.UNUSABLE,
      code: RESPONSE_CODES.PROVIDER_ERROR_ENVELOPE,
      reason: 'the body carries an error envelope',
    };
  }
  if (record.kind === RESPONSE_KINDS.SSE && record.streamComplete === false) {
    return {
      outcome: RESPONSE_OUTCOMES.NO_ANSWER,
      code: RESPONSE_CODES.STREAM_TRUNCATED,
      reason: 'the stream ended without its end marker',
    };
  }
  if (record.answer.length === 0) {
    return {
      outcome: RESPONSE_OUTCOMES.NO_ANSWER,
      code: RESPONSE_CODES.NO_ANSWER_TEXT,
      reason: 'the response carries no answer text',
    };
  }
  return { outcome: RESPONSE_OUTCOMES.ANSWERED, code: null, reason: 'the response carries an answer' };
}
