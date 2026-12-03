/**
 * TK-14/R39 — die **Tests** des Guard-Relay.
 *
 * ## Was hier bewiesen wird
 *
 * | Frage | Prüfung |
 * |---|---|
 * | Kommt der SSE-Stream bytegleich an? | ein MiniMax-artiger Stream, Bytevergleich |
 * | Wird die Usage **gemessen**? | `message_start`/`message_delta`, drei Zahlen |
 * | Ist "unbekannt" von "null" zu unterscheiden? | SSE ohne `usage`, `known === false` |
 * | Bricht ein Upstream-Fehler **sofort** ab? | 429, **ein** Socket, HTTP 400 + Marker |
 * | Endet der Arm nach dem ersten Providerfehler? | ein 429, danach ein zweiter Request: **kein** zweiter Socket, `forwarded === false`, `upstreamStatus === null` |
 * | gilt das für 503 genauso? | 503, ein Socket, `upstreamStatus` 503 |
 * | Sind höchstens vier echte Requests möglich? | fünf Requests, vier Sockets, Budget-Marker |
 * | Ohne Key kein Forward? | `apiKey: null`, **null** Sockets |
 * | Kommt der Key nirgends an? | Journal **und** `records`, `JSON.stringify` |
 * | Folgt der Guard einem Redirect? | 302, **ein** Socket, HTTP 400 |
 * | Ist `close()` deterministisch? | offene Verbindung, `close()`, `ECONNREFUSED` danach |
 *
 * ## Kein Providerrequest
 *
 * Jeder Upstream ist ein **Loopback-Mock** auf `127.0.0.1`. Es wird keine
 * externe Adresse kontaktiert, kein Key gebraucht (außer dem erfundenen für
 * die Redaktionsprüfung) und kein E3-Token angefasst.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import net from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  R39_GUARD_CODES,
  R39_GUARD_MAX_UPSTREAM_REQUESTS,
  startGuardRelay,
} from '../scripts/tk14-r39-guard-relay.mjs';

/**
 * Ein **Loopback-Upstream** auf `127.0.0.1`. Er zählt jeden Request — die
 * Zahl der Requests ist die Zahl der **echten** Upstream-Sockets.
 *
 * @param {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, hits: number) => void} handler
 * @returns {Promise<{ port: number, baseUrl: string, hits: () => number, requests: object[], close: () => Promise<void> }>}
 */
async function startMockUpstream(handler) {
  let total = 0;
  /** @type {object[]} */
  const requests = [];
  const server = createServer((request, response) => {
    total += 1;
    const hits = total;
    const chunks = [];
    // Der Body wird gelesen, damit der Upstream nicht zurücksetzt.
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      handler(request, response, hits);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    hits: () => total,
    requests,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

/**
 * Ein POST gegen den Guard — ohne `fetch`, damit der Test die Bytes selbst
 * einsammelt.
 *
 * @param {number} port
 * @param {object} [options]
 * @param {string} [options.body]
 * @param {Record<string, string>} [options.headers]
 * @param {string} [options.path]
 * @param {boolean} [options.chunked] ohne `content-length` senden (chunked)
 * @returns {Promise<{ status: number|null, headers: object, body: Buffer, text: string }>}
 */
function postToGuard(port, { body = '{}', headers = {}, path: requestPath = '/anthropic/v1/messages', chunked = false } = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path: requestPath,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(chunked === true ? {} : { 'content-length': Buffer.byteLength(body) }),
        ...headers,
      },
      agent: false,
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({
          status: response.statusCode ?? null,
          headers: response.headers,
          body: buffer,
          text: buffer.toString('utf8'),
        });
      });
      response.on('error', reject);
    });
    request.on('error', reject);
    if (chunked === true) {
      // Ohne `content-length`: der eingehende Request bringt **keine**
      // Längenangabe mit, und der Guard muss sie neu berechnen.
      const half = Math.floor(body.length / 2);
      request.write(body.slice(0, half));
      request.end(body.slice(half));
      return;
    }
    request.end(body);
  });
}

/** Der MiniMax-artige Anthropic-SSE-Stream mit Usage. */
const SSE_WITH_USAGE = [
  'event: message_start',
  'data: {"type":"message_start","message":{"id":"msg_r39","model":"MiniMax-M3","usage":{"input_tokens":1234,"cache_read_input_tokens":56,"output_tokens":1}}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hallo"}}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":42}}',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
  '',
].join('\n');

/** Derselbe Stream **ohne** Usage. */
const SSE_WITHOUT_USAGE = [
  'event: message_start',
  'data: {"type":"message_start","message":{"id":"msg_r39","model":"MiniMax-M3"}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hallo"}}',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
  '',
].join('\n');

/**
 * Startet den Guard und räumt ihn **immer** weg.
 *
 * @param {object} options
 * @param {() => Promise<void>} [options.after]
 */
async function withGuard(options, after) {
  const relay = await startGuardRelay(options);
  try {
    return await after(relay);
  } finally {
    await relay.close();
  }
}

// --------------------------------------------------------------- 1: SSE

test('R39/1 SSE-Durchleitung: Status, Header und Bytes kommen unverändert an', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    // **Zwei** Chunks: der Guard darf den Strom nicht puffern, sondern muss
    // ihn weitergeben, während er ankommt.
    const half = Math.floor(SSE_WITH_USAGE.length / 2);
    response.write(SSE_WITH_USAGE.slice(0, half));
    setImmediate(() => response.end(SSE_WITH_USAGE.slice(half)));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const body = JSON.stringify({
        model: 'minimax/MiniMax-M3',
        messages: [{ role: 'user', content: 'Hallo' }],
      });
      const answer = await postToGuard(relay.port, {
        body,
        headers: {
          // Der eingehende Key darf **nicht** ankommen.
          authorization: 'Bearer incoming-key-must-be-replaced',
          'x-api-key': 'incoming-x-api-key',
          'x-omp-extra': 'nicht-weiterleiten',
          host: 'spoofed.example',
        },
      });

      assert.equal(answer.status, 200, 'der Upstream-Status wird durchgereicht');
      assert.equal(answer.headers['content-type'], 'text/event-stream', 'der Content-Type wird durchgereicht');
      assert.equal(upstream.hits(), 1, 'genau ein Upstream-Request');
      assert.equal(
        answer.body.equals(Buffer.from(SSE_WITH_USAGE, 'utf8')),
        true,
        'der Body ist bytegleich zum Mock-Stream',
      );

      // Die **Forward-Header**: alle nicht ausgeschlossenen Header plus die
      // **beiden** Authentifizierungsformen — beide aus dem Guard-Key.
      const forwarded = upstream.requests[0];
      assert.equal(forwarded.url, '/anthropic/v1/messages', 'das Ziel ist der gepinnte Pfad');
      assert.equal(forwarded.headers.authorization, 'Bearer sk-r39-test', 'der authorization-Header wird ersetzt');
      assert.equal(forwarded.headers['x-api-key'], 'sk-r39-test', 'der x-api-key-Header wird gesetzt');
      assert.notEqual(forwarded.headers['x-api-key'], 'incoming-x-api-key', 'der eingehende x-api-key kommt nicht an');
      assert.equal(forwarded.headers['x-omp-extra'], 'nicht-weiterleiten', 'ein nicht ausgeschlossener Header kommt an');
      assert.notEqual(forwarded.headers.host, 'spoofed.example', 'der host-Header wird nicht weitergereicht');
      assert.equal(forwarded.headers['anthropic-version'], '2023-06-01', 'die Anthropic-Version wird übernommen');

      const record = relay.records[0];
      assert.equal(relay.forwardedCount, 1);
      assert.equal(record.forwarded, true);
      assert.equal(record.refusal, null);
      assert.equal(record.upstreamStatus, 200);
      // Die **Wire-Größe** des weitergeleiteten Bodies — eine Zahl, nie der Body.
      assert.equal(record.requestBytes, Buffer.byteLength(body, 'utf8'), 'requestBytes ist die Body-Bytezahl');
      assert.equal(
        Buffer.byteLength(forwarded.body, 'utf8'),
        record.requestBytes,
        'die gemeldete Größe ist die Größe, die der Upstream bekommen hat',
      );
      assert.equal(record.usage.known, true, 'die Usage wurde gemessen');
      assert.equal(record.usage.inputTokens, 1234);
      assert.equal(record.usage.cacheReadTokens, 56);
      assert.equal(record.usage.outputTokens, 42);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------- 2: Usage unknown

test('R39/2 Usage UNKNOWN: ein Stream ohne usage meldet known=false und keine Nullwerte', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(SSE_WITHOUT_USAGE);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const answer = await postToGuard(relay.port);
      assert.equal(answer.status, 200);
      assert.equal(answer.body.equals(Buffer.from(SSE_WITHOUT_USAGE, 'utf8')), true);

      const usage = relay.records[0].usage;
      assert.equal(usage.known, false, 'ohne usage-Objekt ist die Usage unbekannt');
      assert.equal(typeof usage.reason, 'string');
      assert.ok(usage.reason.length > 0, 'der Grund wird genannt');
      assert.equal(usage.inputTokens, null, 'kein 0 als Messwert');
      assert.equal(usage.outputTokens, null, 'kein 0 als Messwert');
      assert.equal(usage.cacheReadTokens, null, 'kein 0 als Messwert');
    });
  } finally {
    await upstream.close();
  }
});

// --------------------------------------------------------- 3: Upstream 429

test('R39/3 Upstream-Fehler 429: genau ein Forward, HTTP 400 mit Marker, kein Body-Echo', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3' });
    response.end(JSON.stringify({ error: { type: 'rate_limit_error', code: 'rate_limit_exceeded' }, body: 'UPSTREAM_SECRET_BODY' }));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const answer = await postToGuard(relay.port);

      assert.equal(upstream.hits(), 1, 'genau **ein** Forward — kein Retry');
      assert.equal(answer.status, 400, 'der Guard antwortet mit 400');
      assert.ok(answer.text.includes(R39_GUARD_CODES.UPSTREAM), 'der Marker steht im Body');
      assert.equal(answer.text.includes('UPSTREAM_SECRET_BODY'), false, 'der Upstream-Body wird nicht weitergereicht');

      const record = relay.records[0];
      assert.equal(record.forwarded, true);
      assert.equal(record.refusal, R39_GUARD_CODES.UPSTREAM);
      assert.equal(record.upstreamStatus, 429, 'der Upstream-Status bleibt als Zahl erhalten');
      assert.equal(record.upstreamErrorCode, 'rate_limit_exceeded');
      assert.equal(relay.forwardedCount, 1);
    });
  } finally {
    await upstream.close();
  }
});

// --------------------------------------------------------- 4: Upstream 503

test('R39/4 Upstream-Fehler 503: kein Forward-Retry, upstreamStatus 503, Marker gesetzt', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(503, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { code: 'service_unavailable' } }));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const answer = await postToGuard(relay.port);

      assert.equal(upstream.hits(), 1, 'genau **ein** Forward — kein Retry');
      assert.equal(answer.status, 400);
      assert.ok(answer.text.includes(R39_GUARD_CODES.UPSTREAM));
      assert.equal(relay.records[0].upstreamStatus, 503);
      assert.equal(relay.records[0].refusal, R39_GUARD_CODES.UPSTREAM);
      assert.equal(relay.forwardedCount, 1);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------------ 5: Budget

test('R39/5 Request-Limit: fünf eingehende Requests, genau vier Forwards, der fünfte wird abgewiesen', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(SSE_WITH_USAGE);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const answers = [];
      for (let index = 0; index < 5; index += 1) {
        answers.push(await postToGuard(relay.port));
      }

      assert.equal(upstream.hits(), R39_GUARD_MAX_UPSTREAM_REQUESTS, 'genau vier echte Sockets');
      assert.equal(relay.forwardedCount, 4);
      assert.equal(answers.slice(0, 4).every((answer) => answer.status === 200), true);
      assert.equal(answers[4].status, 400, 'der fünfte Request wird abgewiesen');
      assert.ok(answers[4].text.includes(R39_GUARD_CODES.BUDGET), 'der Budget-Marker steht im Body');
      assert.equal(upstream.hits(), 4, 'kein fünfter Socket zum Mock');

      assert.equal(relay.records.length, 5);
      const fifth = relay.records[4];
      assert.equal(fifth.forwarded, false);
      assert.equal(fifth.refusal, R39_GUARD_CODES.BUDGET);
      assert.equal(fifth.upstreamStatus, null);
      assert.equal(fifth.requestBytes, null, 'ein abgewiesener Request hat keine Wire-Größe');
      // Ein abgewiesener Request hat **neutrale** Fakten.
      assert.equal(fifth.model, null);
      assert.deepEqual(fifth.toolNames, []);
      assert.equal(fifth.assistantToolUseCount, 0);
      assert.equal(fifth.toolResultCount, 0);
      assert.equal(fifth.toolResultBytes, 0);
      assert.equal(fifth.assistantTextBytes, 0);
      assert.equal(fifth.publishedBytes, 0);
      assert.equal(fifth.frameSeen, false);
      assert.equal(fifth.referenceSeen, false);
      assert.equal(fifth.restoreCalls, 0);
      // Die vier **weitergeleiteten** Requests haben eine.
      for (const record of relay.records.slice(0, 4)) {
        assert.equal(typeof record.requestBytes, 'number', 'ein weitergeleiteter Request hat eine Wire-Größe');
      }
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------------ 6: kein Key

test('R39/6 Kein Key: null bedeutet null Forwards und HTTP 400', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(SSE_WITH_USAGE);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: null }, async (relay) => {
      // Ein **falscher Pfad**: nie weitergeleitet, deshalb ohne Wire-Größe.
      const wrongPath = await postToGuard(relay.port, { path: '/anthropic/v1/complete' });
      const answer = await postToGuard(relay.port);

      assert.equal(wrongPath.status, 400);
      assert.ok(wrongPath.text.includes(R39_GUARD_CODES.BAD_REQUEST), 'der Bad-Request-Marker steht im Body');
      assert.equal(upstream.hits(), 0, 'kein Forward ohne Key');
      assert.equal(relay.forwardedCount, 0);
      assert.equal(answer.status, 400);
      assert.equal(relay.records.length, 2);
      assert.equal(relay.records[0].forwarded, false);
      assert.equal(relay.records[0].refusal, R39_GUARD_CODES.BAD_REQUEST);
      assert.equal(relay.records[0].requestBytes, null, 'ein abgewiesener Request hat keine Wire-Größe');
      assert.equal(relay.records[1].forwarded, false);
      assert.equal(relay.records[1].upstreamStatus, null);
      assert.equal(relay.records[1].requestBytes, null, 'ein Request ohne Key hat keine Wire-Größe');
      assert.equal(relay.records[1].model, null, 'ein Request ohne Key hat keine Fakten');
      assert.deepEqual(relay.records[1].toolNames, []);
      assert.equal(relay.records[1].assistantToolUseCount, 0);
      assert.equal(relay.records[1].toolResultCount, 0);
      assert.equal(relay.records[1].toolResultBytes, 0);
      assert.equal(relay.records[1].assistantTextBytes, 0);
      assert.equal(relay.records[1].publishedBytes, 0);
      assert.equal(relay.records[1].frameSeen, false);
      assert.equal(relay.records[1].referenceSeen, false);
      assert.equal(relay.records[1].restoreCalls, 0);
    });
  } finally {
    await upstream.close();
  }
});

// -------------------------------------------------------------- 7: Key

test('R39/7 Der Key wird nirgends protokolliert: Journal und records bleiben sauber', async () => {
  const secret = 'sk-r39-super-secret-key-0001';
  const upstream = await startMockUpstream((request, response) => {
    // Der Upstream **nennt** den Key in seiner Fehlermeldung: das ist der
    // Pfad, auf dem der Key sonst in das Journal gelangen könnte.
    response.writeHead(400, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      type: 'error',
      error: {
        type: 'invalid_request_error',
        code: 'invalid_request_error',
        message: `cache_control is not supported for this model. key=${secret}`,
      },
    }));
  });
  const dir = await mkdtemp(path.join(tmpdir(), 'mco-r39-guard-'));
  const journalPath = path.join(dir, 'journal.jsonl');
  try {
    await withGuard({
      upstreamBaseUrl: upstream.baseUrl,
      apiKey: secret,
      journalPath,
    }, async (relay) => {
      const body = JSON.stringify({ model: 'minimax/MiniMax-M3', messages: [{ role: 'user', content: 'Hallo' }] });
      const answer = await postToGuard(relay.port, { body });
      assert.equal(answer.status, 400, 'der Upstream-Fehler wird mit 400 beantwortet');

      // Der Upstream **bekommt** beide Header — mit dem echten Key.
      const forwarded = upstream.requests[0];
      assert.equal(forwarded.headers.authorization, `Bearer ${secret}`, 'der Upstream bekommt den authorization-Header');
      assert.equal(forwarded.headers['x-api-key'], secret, 'der Upstream bekommt den x-api-key-Header');

      const journal = await readFile(journalPath, 'utf8');
      assert.equal(journal.includes(secret), false, 'der Key steht nicht im Journal');
      assert.equal(JSON.stringify(relay.records).includes(secret), false, 'der Key steht nicht in den records');
      assert.equal(journal.includes('authorization'), false, 'keine Header im Journal');
      assert.equal(journal.includes('x-api-key'), false, 'keine Header im Journal');
      assert.equal(journal.includes('Bearer'), false, 'kein Header-Wert im Journal');

      // Die Fehlermeldung **ist** im Journal — aber **redigiert**.
      assert.equal(journal.includes('[redacted]'), true, 'der Key ist in der Meldung ersetzt');
      assert.equal(
        journal.includes('cache_control is not supported for this model. key=[redacted]'),
        true,
        'die Meldung steht redigiert im Journal',
      );

      const lines = journal.split('\n').filter((line) => line.length > 0);
      assert.equal(lines.length, 1, 'eine Zeile pro Record');
      const entry = JSON.parse(lines[0]);
      for (const field of ['n', 'at', 'method', 'path', 'requestBytes', 'model', 'toolNames', 'assistantToolUseCount', 'toolResultCount', 'toolResultBytes', 'assistantTextBytes', 'publishedBytes', 'frameSeen', 'referenceSeen', 'restoreCalls', 'forwarded', 'refusal', 'upstreamStatus', 'upstreamErrorCode', 'upstreamErrorMessage', 'usage']) {
        assert.ok(Object.hasOwn(entry, field), `das Journal führt "${field}"`);
      }
      assert.equal(entry.requestBytes, Buffer.byteLength(body, 'utf8'), 'das Journal führt die Wire-Größe');
      assert.equal(entry.upstreamStatus, 400);
      assert.equal(entry.upstreamErrorCode, 'invalid_request_error');
      assert.equal(
        entry.upstreamErrorMessage,
        'cache_control is not supported for this model. key=[redacted]',
        'die Meldung steht redigiert im Journal',
      );
      assert.equal(entry.usage.known, false, 'ein Fehlerkörper ist keine Usage');
    });
  } finally {
    await upstream.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// ----------------------------------------------------------- 8: Redirect

test('R39/8 Keine Redirects: ein 302 wird nicht gefolgt, der Guard antwortet mit 400', async () => {
  const upstream = await startMockUpstream((request, response) => {
    if (request.url === '/anthropic/v1/messages') {
      response.writeHead(302, { location: '/redirected/target', 'content-type': 'text/plain' });
      response.end('moved');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('REDIRECT_TARGET_BODY');
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const answer = await postToGuard(relay.port);

      assert.equal(upstream.hits(), 1, 'genau ein Request — der Redirect wird nicht gefolgt');
      assert.equal(answer.status, 400);
      assert.ok(answer.text.includes(R39_GUARD_CODES.UPSTREAM));
      assert.equal(answer.text.includes('REDIRECT_TARGET_BODY'), false);
      assert.equal(relay.records[0].upstreamStatus, 302);
      assert.equal(relay.forwardedCount, 1);
    });
  } finally {
    await upstream.close();
  }
});

// -------------------------------------------------------------- 9: close

test('R39/9 close() beendet offene Verbindungen deterministisch', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(SSE_WITH_USAGE);
  });
  try {
    const relay = await startGuardRelay({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' });

    // Eine offene Verbindung zum Guard, die nichts sendet.
    const socket = net.connect(relay.port, '127.0.0.1');
    await once(socket, 'connect');
    const socketClosed = once(socket, 'close');

    await relay.close();
    await socketClosed;

    // Der Guard nimmt keine neuen Verbindungen mehr an.
    await assert.rejects(
      () => postToGuard(relay.port),
      (error) => error?.code === 'ECONNREFUSED',
      'nach close() ist der Port geschlossen',
    );

    // `close()` ist idempotent.
    await relay.close();
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------ 10: Header-Fidelity

test('R39/10 Header-Fidelity: alle Header außer den ausgeschlossenen kommen unverändert an', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(SSE_WITH_USAGE);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const body = JSON.stringify({
        model: 'minimax/MiniMax-M3',
        messages: [{ role: 'user', content: 'Hallo' }],
      });
      // Die Header des **erfolgreich getesteten Direktzugangs** über OMP.
      const incoming = {
        'anthropic-beta': 'interleaved-thinking-2025-05-14,context-management-2025-06-27',
        'x-app': 'cli',
        'user-agent': 'omp/18.22.0',
        'anthropic-dangerous-direct-browser-access': 'true',
        'x-claude-code-session-id': 'session-r39-0001',
        'accept-encoding': 'gzip, deflate, br, zstd',
        authorization: 'Bearer incoming-key-must-be-replaced',
        'x-api-key': 'incoming-x-api-key',
        host: 'spoofed.example',
      };
      // **Chunked**: der eingehende Request bringt keine `content-length` mit.
      const answer = await postToGuard(relay.port, { body, headers: incoming, chunked: true });
      assert.equal(answer.status, 200);
      assert.equal(upstream.hits(), 1);

      const forwarded = upstream.requests[0];

      // **Unverändert** weitergereicht.
      assert.equal(forwarded.headers['anthropic-beta'], incoming['anthropic-beta'], 'anthropic-beta kommt an');
      assert.equal(forwarded.headers['x-app'], 'cli', 'x-app kommt an');
      assert.equal(forwarded.headers['user-agent'], 'omp/18.22.0', 'user-agent kommt an');
      assert.equal(
        forwarded.headers['anthropic-dangerous-direct-browser-access'],
        'true',
        'anthropic-dangerous-direct-browser-access kommt an',
      );
      assert.equal(forwarded.headers['x-claude-code-session-id'], 'session-r39-0001', 'die Session-Id kommt an');

      // **Ersetzt** durch den Guard-Key.
      assert.equal(forwarded.headers.authorization, 'Bearer sk-r39-test', 'der authorization-Header ist der Guard-Key');
      assert.equal(forwarded.headers['x-api-key'], 'sk-r39-test', 'der x-api-key-Header ist der Guard-Key');

      // **Entfernt**: der Guard dekodiert keinen Upstream-Body.
      assert.equal(forwarded.headers['accept-encoding'], undefined, 'accept-encoding kommt nicht an');

      // **Neu berechnet**: der eingehende Request hatte keine Länge.
      assert.equal(
        forwarded.headers['content-length'],
        String(Buffer.byteLength(body, 'utf8')),
        'die content-length ist neu berechnet',
      );
      assert.notEqual(forwarded.headers.host, 'spoofed.example', 'der host-Header kommt nicht aus dem Eingang');
      assert.equal(forwarded.headers.host, `127.0.0.1:${upstream.port}`, 'der host-Header gehört zum Upstream');
      assert.equal(forwarded.headers['transfer-encoding'], undefined, 'die Hop-by-hop-Header kommen nicht an');

      // Der **Body** ist unverändert — die Header-Fidelity ändert nichts an
      // den Bytes.
      assert.equal(forwarded.body, body, 'der Body ist unverändert');
      assert.equal(relay.records[0].requestBytes, Buffer.byteLength(body, 'utf8'), 'die Wire-Größe stimmt');
    });
  } finally {
    await upstream.close();
  }
});

// --------------------------------------------------------- 11: Body-Fakten

test('R39/11 Request-Fakten: aus dem Body werden belegbare Zahlen, Namen und Flags', async () => {
  const secret = 'sk-r39-super-secret-key-0002';
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(SSE_WITH_USAGE);
  });
  const dir = await mkdtemp(path.join(tmpdir(), 'mco-r39-facts-'));
  const journalPath = path.join(dir, 'journal.jsonl');
  try {
    await withGuard({
      upstreamBaseUrl: upstream.baseUrl,
      apiKey: secret,
      journalPath,
    }, async (relay) => {
      const frame = '[mco-v1 chunks=c0 ... [mco-ref:abc]';
      const body = JSON.stringify({
        model: 'minimax/MiniMax-M3',
        tools: [{ name: 'bash' }, { name: 'mco_restore_original' }],
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'Hallo' }] },
          {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Denktext des Modells' },
              {
                type: 'tool_use',
                id: 'toolu_r39_1',
                name: 'mco_restore_original',
                input: { path: 'notes.txt' },
              },
            ],
          },
          {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 'toolu_r39_1', content: frame }],
          },
        ],
      });
      const answer = await postToGuard(relay.port, { body });
      assert.equal(answer.status, 200);
      assert.equal(upstream.hits(), 1);

      const record = relay.records[0];
      assert.equal(record.model, 'minimax/MiniMax-M3', 'das Modell ist belegt');
      assert.deepEqual(record.toolNames, ['bash', 'mco_restore_original'], 'die Werkzeugnamen sind belegt');
      assert.equal(record.assistantToolUseCount, 1, 'ein strukturierter Werkzeugaufruf ist belegt');
      assert.equal(record.toolResultCount, 1, 'ein Werkzeugresultat ist belegt');
      assert.equal(record.publishedBytes, Buffer.byteLength(frame, 'utf8'), 'die Frame-Bytezahl ist belegt');
      assert.equal(
        record.toolResultBytes,
        Buffer.byteLength(frame, 'utf8'),
        'die Nutzlast der Ergebnisse ist belegt',
      );
      assert.equal(
        record.assistantTextBytes,
        Buffer.byteLength('Denktext des Modells', 'utf8'),
        'der Antworttext des Modells ist belegt',
      );
      assert.equal(record.frameSeen, true, 'der Frame ist belegt');
      assert.equal(record.referenceSeen, true, 'die Referenz ist belegt');
      assert.equal(record.restoreCalls, 1, 'der Restore-Aufruf ist belegt');
      assert.equal(record.requestBytes, Buffer.byteLength(body, 'utf8'), 'die Wire-Größe ist belegt');
      assert.equal(record.upstreamErrorCode, null, 'bei 2xx gibt es keinen Fehlercode');
      assert.equal(record.upstreamErrorMessage, null, 'bei 2xx gibt es keine Fehlermeldung');

      // Der Journal-Eintrag enthält **keinen** Body und **keinen** Key.
      const journal = await readFile(journalPath, 'utf8');
      assert.equal(journal.includes(secret), false, 'der Key steht nicht im Journal');
      assert.equal(journal.includes('toolu_r39_1'), false, 'keine Body-Ids im Journal');
      assert.equal(journal.includes('chunks=c0'), false, 'kein Frame-Inhalt im Journal');
      assert.equal(journal.includes('Hallo'), false, 'kein Nachrichtentext im Journal');
      assert.equal(journal.includes('notes.txt'), false, 'keine Werkzeug-Eingaben im Journal');

      const entry = JSON.parse(journal.split('\n').filter((line) => line.length > 0)[0]);
      assert.equal(entry.model, 'minimax/MiniMax-M3', 'das Journal führt das Modell');
      assert.deepEqual(entry.toolNames, ['bash', 'mco_restore_original']);
      assert.equal(entry.assistantToolUseCount, 1);
      assert.equal(entry.publishedBytes, Buffer.byteLength(frame, 'utf8'));
      assert.equal(entry.frameSeen, true);
      assert.equal(entry.referenceSeen, true);
      assert.equal(entry.restoreCalls, 1);
    });
  } finally {
    await upstream.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------- 12: kaputter Body

test('R39/12 Kaputter JSON-Body: neutrale Fakten, kein Fehler, kein Abbruch, kein Retry', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(SSE_WITH_USAGE);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const body = '{"model": "minimax/MiniMax-M3", "tools": [';
      const answer = await postToGuard(relay.port, { body });

      assert.equal(answer.status, 200, 'der Guard bricht nicht ab');
      assert.equal(upstream.hits(), 1, 'kein Abbruch, kein Retry');
      assert.equal(upstream.requests[0].body, body, 'der Body kommt unverändert an');

      const record = relay.records[0];
      assert.equal(record.forwarded, true);
      assert.equal(record.requestBytes, Buffer.byteLength(body, 'utf8'), 'die Wire-Größe ist trotzdem belegt');
      assert.equal(record.model, null, 'ohne JSON kein Modell');
      assert.deepEqual(record.toolNames, [], 'ohne JSON keine Werkzeugnamen');
      assert.equal(record.assistantToolUseCount, 0);
      assert.equal(record.toolResultCount, 0);
      assert.equal(record.toolResultBytes, 0);
      assert.equal(record.assistantTextBytes, 0);
      assert.equal(record.publishedBytes, 0);
      assert.equal(record.frameSeen, false);
      assert.equal(record.referenceSeen, false);
      assert.equal(record.restoreCalls, 0);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------- 13: Upstream-Fehlermeldung

test('R39/13 Upstream-Fehlermeldung: die Meldung wird übernommen, der Upstream-Body nicht', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(400, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'cache_control is not supported for this model.' },
    }));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      const answer = await postToGuard(relay.port);
      assert.equal(answer.status, 400, 'der Guard antwortet mit 400');
      assert.ok(answer.text.includes(R39_GUARD_CODES.UPSTREAM), 'der Marker steht im Body');
      assert.equal(
        answer.text.includes('cache_control is not supported'),
        false,
        'der Upstream-Body wird nicht weitergereicht',
      );

      const record = relay.records[0];
      assert.equal(record.upstreamStatus, 400);
      assert.equal(record.upstreamErrorCode, 'invalid_request_error', 'der Fehlercode ist belegt');
      assert.equal(
        record.upstreamErrorMessage,
        'cache_control is not supported for this model.',
        'die Meldung ist wörtlich belegt',
      );
      assert.equal(record.refusal, R39_GUARD_CODES.UPSTREAM);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------ 14: Meldung kürzen

test('R39/14 Upstream-Fehlermeldung: eine Meldung über 240 Zeichen wird auf 240 gekürzt', async () => {
  const long = `cache_control ist nicht erlaubt. ${'x'.repeat(300)}`;
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(400, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      type: 'error',
      error: { type: 'invalid_request_error', message: long },
    }));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      await postToGuard(relay.port);

      const message = relay.records[0].upstreamErrorMessage;
      assert.equal(typeof message, 'string');
      assert.equal(message.length, 240, 'die Meldung ist auf 240 Zeichen gekürzt');
      assert.equal(message, long.slice(0, 240), 'die Meldung ist der gekürzte Anfang');
    });
  } finally {
    await upstream.close();
  }
});

// --------------------------------------------- 15: Abbruch nach dem Fehler

test('R39/15 Nach dem ersten Providerfehler: der zweite Request wird vor dem Socket abgewiesen — genau ein Upstream-Socket', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3' });
    response.end(JSON.stringify({ error: { type: 'rate_limit_error', code: 'rate_limit_exceeded' } }));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r39-test' }, async (relay) => {
      // (a) der **erste** Request: ein Forward, ein Socket, ein Fehler.
      const first = await postToGuard(relay.port);
      assert.equal(first.status, 400, 'der Upstream-Fehler wird mit 400 beantwortet');
      assert.ok(first.text.includes(R39_GUARD_CODES.UPSTREAM), 'der Marker steht im Body');
      assert.equal(upstream.hits(), 1, 'genau **ein** Socket zum Mock');

      const firstRecord = relay.records[0];
      assert.equal(firstRecord.forwarded, true, 'der erste Request war ein Forward');
      assert.equal(firstRecord.refusal, R39_GUARD_CODES.UPSTREAM);
      assert.equal(firstRecord.upstreamStatus, 429, 'der Upstream-Status bleibt als Zahl erhalten');

      // (b) der **zweite** Request: **kein** Forward, **kein** Socket.
      const second = await postToGuard(relay.port);
      assert.equal(second.status, 400, 'der zweite Request wird abgewiesen');
      assert.ok(second.text.includes(R39_GUARD_CODES.UPSTREAM), 'der Marker steht im Body');

      assert.equal(upstream.hits(), 1, 'der Mock hat **keinen** zweiten Request gesehen');
      assert.equal(relay.forwardedCount, 1, 'der zweite Request zählt **nicht** als Forward');

      const secondRecord = relay.records[1];
      assert.equal(secondRecord.forwarded, false, 'der zweite Request wurde **nicht** weitergeleitet');
      assert.equal(secondRecord.refusal, R39_GUARD_CODES.UPSTREAM, 'der Marker ist gesetzt');
      assert.equal(secondRecord.upstreamStatus, null, 'es gab **keinen** zweiten Upstream-Kontakt');
      assert.equal(secondRecord.requestBytes, null, 'ein abgewiesener Request hat keine Wire-Größe');
      assert.equal(secondRecord.model, null, 'ein abgewiesener Request hat keine Fakten');
    });
  } finally {
    await upstream.close();
  }
});
