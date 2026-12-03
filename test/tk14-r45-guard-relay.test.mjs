/**
 * TK-14/R45 — die **Tests** des Guard-Relay.
 *
 * ## Was hier bewiesen wird
 *
 * R45 ist die **Korrektur** des R39-v1-Live-Laufs. Der R39-Guard hatte
 * vier Mängel, und dieser Test deckt jeden davon ab:
 *
 * | # | Mangel | Prüfung |
 * |---|---|---|
 * | 1 | die Usage wurde nur aus `message_start` gelesen — `message_delta.usage.input_tokens` und `cache_creation_input_tokens` wurden **nie** gelesen | R45/2, R45/3, R45/4 |
 * | 2 | eine gemessene **Null** war von einem **fehlenden** Feld nicht unterscheidbar | R45/1, R45/5, R45/6 |
 * | 3 | ein **abgewiesener** Request (Budget) wurde wie ein weitergeleiteter klassifiziert | R45/8 |
 * | 4 | die Bytezahl des Rahmens war von der Bytezahl des **ganzen** Werkzeugergebnisses nicht unterscheidbar | R45/11 |
 *
 * ## Die Regeln
 *
 * - **Kein Netz.** Jeder Upstream ist ein SSE-Mock auf `127.0.0.1`.
 * - **Nichts im Repository wird geschrieben.** Das Journal liegt in einem
 *   temporären Verzeichnis unter `os.tmpdir()`.
 * - Der **echte** Rahmen wird mit dem **Produktcode** gebaut
 *   (`createV1Selection` / `referenceLengthOf` aus
 *   `packages/mco-core/src/selection/index.js`) — eine synthetische
 *   Annäherung ist **kein** Ersatz: die Bytezahl ist der Gegenstand der
 *   Prüfung.
 *
 * @module test/tk14-r45-guard-relay.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { formatStoreRef } from '../packages/mco-core/src/compression/contracts.js';
import { createV1Selection, referenceLengthOf } from '../packages/mco-core/src/selection/index.js';
import { fixtureText } from '../scripts/tk14-r38-fixture.mjs';
import {
  R45_GUARD_CODES,
  R45_GUARD_MAX_UPSTREAM_REQUESTS,
  startGuardRelay,
} from '../scripts/tk14-r45-guard-relay.mjs';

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
 * @returns {Promise<{ status: number|null, headers: object, body: Buffer, text: string }>}
 */
function postToGuard(port, { body = '{}', headers = {}, path: requestPath = '/anthropic/v1/messages' } = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path: requestPath,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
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
    request.end(body);
  });
}

/**
 * Baut einen SSE-Strom aus **beliebigen** `data:`-Zeilen. Der Test
 * schreibt die Zeilen selbst — so kann jeder Fall (Null, Zwischenwert,
 * Cache-Felder) **exakt** beschrieben werden.
 *
 * @param {object[]} events die Ereignisse: `{ type, usage?, messageUsage? }`
 * @returns {string}
 */
function sse(events) {
  const lines = [];
  for (const event of events) {
    const payload = { type: event.type };
    if (event.messageUsage !== undefined) {
      payload.message = { id: 'msg_r45', type: 'message', role: 'assistant', model: 'MiniMax-M3', usage: event.messageUsage };
    }
    if (event.usage !== undefined) payload.usage = event.usage;
    lines.push(`event: ${event.type}`);
    lines.push(`data: ${JSON.stringify(payload)}`);
    lines.push('');
  }
  lines.push('event: message_stop');
  lines.push('data: {"type":"message_stop"}');
  lines.push('');
  lines.push('');
  return lines.join('\n');
}

/**
 * Startet den Guard und räumt ihn **immer** weg.
 *
 * @param {object} options
 * @param {(relay: object) => Promise<void>} after
 */
async function withGuard(options, after) {
  const relay = await startGuardRelay(options);
  try {
    return await after(relay);
  } finally {
    await relay.close();
  }
}

/**
 * Der Wirtssuffix auf **exakt** die geforderte Länge bringen.
 *
 * Der Zeitvermerk des Hosts ist der **Realfall**; seine Länge hängt vom
 * gemessenen Wert ab. Für den Test wird der Rest mit einem Füllzeichen
 * auf die **exakte** Länge gebracht, damit die Byte-Arithmetik des
 * R39-v1-Laufs (957 − 734 = 223) **nachvollziehbar** bleibt.
 *
 * @param {string} text
 * @param {number} bytes
 * @returns {string}
 */
function padSuffix(text, bytes) {
  const current = Buffer.byteLength(text, 'utf8');
  if (current > bytes) {
    throw new Error(`the suffix is longer than ${bytes} bytes: ${current}`);
  }
  return `${text}${' '.repeat(bytes - current)}`;
}

/**
 * Der Rahmen ist 734 Byte lang: der Header, der Auszug und der Fuß mit der
 * Referenz. Die **Session-Id** geht in die Länge des Referenztokens ein
 * (`[mco-ref:<id>:<kind>:<size>:<session>:<authority>]`) — deshalb ist sie
 * hier **36** Zeichen lang. Das ist die Form, die der Lauf im R39-v1-Lauf
 * gemessen hat: 734 Byte Rahmen, 223 Byte Wirtssuffix, 957 Byte
 * Werkzeugergebnis.
 *
 * @returns {{ frame: string, frameBytes: number, suffixBytes: number, suffix: string, toolResult: string, toolResultBytes: number, originalBytes: number }}
 */
function realFrameFixture() {
  const original = fixtureText();
  // 36 Zeichen: eine ULID (26) plus ein 10-stelliger Suffix. Die Länge geht
  // in die Länge des Referenztokens ein — und damit in die Rahmengröße.
  const sessionId = '01JQ8Z5R3K9W6P2N4T7Y8X0B2C4D6E8F9G00';
  const originalBytes = Buffer.byteLength(original, 'utf8');
  const selection = createV1Selection();
  const plan = selection.plan({
    text: original,
    intent: {
      prompt: 'Read metrics.txt and name every service whose ERROR_RATE is above 2 percent.',
      toolInput: { command: 'cat metrics.txt' },
    },
    referenceLength: referenceLengthOf({ sessionId, sizeBytes: originalBytes }),
  });
  assert.equal(plan.status, 'selected', 'the fixture must be publishable');
  // Die Referenz entsteht mit der **Produktfunktion** `formatStoreRef` —
  // dieselbe Form, die der Store schreibt.
  const reference = formatStoreRef({
    id: 'a'.repeat(64),
    kind: 'tool-result',
    sizeBytes: originalBytes,
    sessionId,
    authority: 'b'.repeat(64),
  });
  const frame = selection.render(plan, reference);
  const frameBytes = Buffer.byteLength(frame, 'utf8');
  assert.equal(frameBytes, 734, 'the real product frame of the 2026-byte fixture is 734 bytes');
  // Der **Wirtssuffix**: der Host hängt an ein bash-Ergebnis seinen eigenen
  // Zeitvermerk. Er ist **nicht** MCO — und genau deshalb muss er von der
  // Rahmengröße getrennt sein.
  //
  // Die Länge ist **223** Byte: das ist der Rest, den der R39-v1-Lauf
  // gemessen hat (957 Werkzeugergebnis − 734 Rahmen = 223). Der Suffix
  // wird hier **exakt** so lang gemacht, damit der Test die **gleiche
  // Rechnung** nachvollzieht, die im R39-v1-Lauf nicht möglich war.
  const suffix = padSuffix('\n\nWall time: 1.23 seconds\n', 223);
  const toolResult = `${frame}${suffix}`;
  return {
    frame,
    frameBytes,
    suffix,
    suffixBytes: Buffer.byteLength(suffix, 'utf8'),
    toolResult,
    toolResultBytes: Buffer.byteLength(toolResult, 'utf8'),
    originalBytes,
  };
}

// --------------------------------------------------------------- 1: SSE

test('R45/1: eine gemessene Null ist eine Messung — `input_tokens: 0` ist nicht dasselbe wie ein fehlendes Feld', async () => {
  const stream = sse([
    { type: 'message_start', messageUsage: { input_tokens: 0, output_tokens: 1 } },
  ]);
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(stream);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      const answer = await postToGuard(relay.port);
      assert.equal(answer.status, 200);
      assert.equal(upstream.hits(), 1);

      const usage = relay.records[0].usage;
      assert.equal(usage.known, true, 'die Usage wurde gemessen');
      assert.equal(usage.inputTokens, 0, 'eine gemessene Null ist eine Null — nicht `null`');
      assert.notEqual(usage.inputTokens, null, 'die Null ist **kein** "nicht gemessen"');
      assert.equal(usage.outputTokens, 1);
      assert.equal(usage.reason, null, 'eine gemessene Usage hat keinen Grund');
      // Die Quelle wird **benannt**: der Wert kam aus `message_start`.
      assert.equal(typeof usage.sources, 'object', 'die Usage führt ihre Quellen');
      assert.equal(usage.sources.inputTokens, 'message_start');
    });
  } finally {
    await upstream.close();
  }
});

// ---------------------------------------------- 2: der spätere Endwert

test('R45/2: der spätere Endwert im `message_delta` gewinnt — der Zwischenwert aus `message_start` ist nicht die Gesamtsumme', async () => {
  const stream = sse([
    { type: 'message_start', messageUsage: { input_tokens: 0, output_tokens: 1 } },
    { type: 'message_delta', usage: { input_tokens: 4242, output_tokens: 7 } },
  ]);
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(stream);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      await postToGuard(relay.port);
      const usage = relay.records[0].usage;
      assert.equal(usage.known, true);
      assert.equal(usage.inputTokens, 4242, 'der Endwert aus `message_delta` ist der Endwert');
      assert.equal(usage.sources.inputTokens, 'message_delta', 'die Quelle wird benannt');
      assert.equal(usage.outputTokens, 7);
    });
  } finally {
    await upstream.close();
  }
});

// --------------------------------------- 3: `message_delta` ohne input

test('R45/3: ein `message_delta` **ohne** `input_tokens` löscht einen zuvor gesehenen Eingangswert nicht', async () => {
  const stream = sse([
    { type: 'message_start', messageUsage: { input_tokens: 111, output_tokens: 1 } },
    { type: 'message_delta', usage: { output_tokens: 42 } },
  ]);
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(stream);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      await postToGuard(relay.port);
      const usage = relay.records[0].usage;
      assert.equal(usage.known, true);
      assert.equal(usage.inputTokens, 111, 'der Eingangswert bleibt 111 — er wird nicht gelöscht');
      assert.equal(usage.sources.inputTokens, 'message_start', 'die Quelle bleibt die des letzten Wertes');
      assert.equal(usage.outputTokens, 42, 'der Ausgangswert kommt aus `message_delta`');
      assert.equal(usage.sources.outputTokens, 'message_delta');
    });
  } finally {
    await upstream.close();
  }
});

// ---------------------------------------------------------- 4: Cache

test('R45/4: die Cache-Felder werden gelesen — `cache_creation_input_tokens` zählt, und ein späterer Wert überschreibt', async () => {
  // (a) beide Cache-Felder in `message_start`.
  const withBoth = sse([
    { type: 'message_start', messageUsage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 56, cache_creation_input_tokens: 78 } },
  ]);
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(withBoth);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      await postToGuard(relay.port);
      const usage = relay.records[0].usage;
      assert.equal(usage.known, true);
      assert.equal(usage.cacheReadTokens, 56, 'der Cache-Lesezähler ist belegt');
      assert.equal(usage.cacheWriteTokens, 78, 'der Cache-Schreibzähler ist belegt');
      assert.equal(usage.sources.cacheReadTokens, 'message_start');
      assert.equal(usage.sources.cacheWriteTokens, 'message_start');
      // Und die **Präsenz**: der Provider **hat** beide Felder gemeldet —
      // die Werte sind gemessene Zahlen, auch `0`.
      assert.equal(usage.present.cacheReadTokens, true,
        'the provider reported the cache read');
      assert.equal(usage.present.cacheWriteTokens, true,
        'the provider reported the cache write');
    });
  } finally {
    await upstream.close();
  }

  // (b) ein `message_delta` mit `cache_creation_input_tokens` überschreibt.
  const withDelta = sse([
    { type: 'message_start', messageUsage: { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 78 } },
    { type: 'message_delta', usage: { output_tokens: 5, cache_creation_input_tokens: 99 } },
  ]);
  const upstream2 = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(withDelta);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream2.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      await postToGuard(relay.port);
      const usage = relay.records[0].usage;
      assert.equal(usage.cacheWriteTokens, 99, 'der spätere Cache-Schreibzähler gewinnt');
      assert.equal(usage.sources.cacheWriteTokens, 'message_delta');
    });
  } finally {
    await upstream2.close();
  }
});

// ----------------------------------------------- 5: Cache fehlt ⇒ null

test('R45/5: fehlende Cache-Felder sind **unbekannt**, nicht null — `null` und `0` sind zwei verschiedene Aussagen', async () => {
  const stream = sse([
    { type: 'message_start', messageUsage: { input_tokens: 10, output_tokens: 1 } },
  ]);
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(stream);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      await postToGuard(relay.port);
      const usage = relay.records[0].usage;
      assert.equal(usage.known, true);
      assert.equal(usage.cacheReadTokens, null, 'ein fehlendes Cache-Feld ist `null`, nicht 0');
      assert.notEqual(usage.cacheReadTokens, 0);
      assert.equal(usage.cacheWriteTokens, null, 'ein fehlendes Cache-Feld ist `null`, nicht 0');
      assert.notEqual(usage.cacheWriteTokens, 0);
      // Und die **Quelle** wird nicht erfunden.
      const sources = usage.sources ?? {};
      assert.notEqual(sources.cacheReadTokens, 'message_start', 'eine nicht gelesene Quelle wird nicht behauptet');
      assert.notEqual(sources.cacheWriteTokens, 'message_start');
      // Die **Präsenz** trennt „nicht gemeldet" von „gemessene Null" — ohne
      // sie ist ein fehlendes Feld von einem gemessenen `0` nicht zu
      // unterscheiden, und der Vergleich mit dem Host-Journal meldet
      // dann fälschlich einen Widerspruch.
      const present = usage.present ?? {};
      assert.equal(present.cacheReadTokens, null,
        'der Provider hat das Cache-Lesefeld nicht gemeldet');
      assert.equal(present.cacheWriteTokens, null,
        'der Provider hat das Cache-Schreibfeld nicht gemeldet');
      assert.equal(present.inputTokens, true,
        'der Provider hat den Eingang gemeldet');
      assert.equal(present.outputTokens, true,
        'der Provider hat den Ausgang gemeldet');
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------ 6: keine Usage im Strom

test('R45/6: ein Strom **ohne** `usage` ist unbekannt — `known: false`, alle Felder `null`, der Grund wird genannt', async () => {
  const stream = sse([
    { type: 'message_start' },
  ]);
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(stream);
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      await postToGuard(relay.port);
      const usage = relay.records[0].usage;
      assert.equal(usage.known, false, 'ohne `usage` ist die Usage unbekannt');
      assert.equal(usage.reason, 'no_usage_in_stream', 'der Grund wird **benannt**');
      assert.equal(usage.inputTokens, null);
      assert.equal(usage.outputTokens, null);
      assert.equal(usage.cacheReadTokens, null);
      assert.equal(usage.cacheWriteTokens, null);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------- 7: Upstream 429

test('R45/7: ein Upstream-Fehler 429 — der Socket **war** geöffnet, aber es gibt keine Usage', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3' });
    response.end(JSON.stringify({ error: { type: 'rate_limit_error', code: 'rate_limit_exceeded' } }));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      const answer = await postToGuard(relay.port);
      assert.equal(answer.status, 400, 'der Guard antwortet mit 400');
      assert.ok(answer.text.includes(R45_GUARD_CODES.UPSTREAM), 'der Marker steht im Body');
      assert.equal(upstream.hits(), 1, 'genau **ein** Forward — kein Retry');

      const record = relay.records[0];
      assert.equal(record.upstreamStatus, 429, 'der Upstream-Status bleibt als Zahl erhalten');
      assert.equal(record.refusal, R45_GUARD_CODES.UPSTREAM);
      assert.equal(record.forwarded, true, 'der Socket **war** geöffnet');
      assert.equal(record.usage.known, false, 'ein Fehlerkörper ist keine Usage');
      assert.equal(record.usage.inputTokens, null, 'keine Usage-Zahlen');
      assert.equal(record.usage.outputTokens, null);
      assert.equal(record.usage.cacheReadTokens, null);
      assert.equal(record.usage.cacheWriteTokens, null);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------ 8: das Budget

test('R45/8: das Budget wird **vor** dem Socket geprüft — der dritte Request erzeugt **keinen** Socket und keine Usage', async () => {
  const stream = sse([
    { type: 'message_start', messageUsage: { input_tokens: 10, output_tokens: 1 } },
  ]);
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(stream);
  });
  try {
    await withGuard({
      upstreamBaseUrl: upstream.baseUrl,
      apiKey: 'sk-r45-test',
      maxUpstreamRequests: 2,
    }, async (relay) => {
      for (let index = 0; index < 3; index += 1) await postToGuard(relay.port);

      assert.equal(upstream.hits(), 2, 'der Mock hat **genau zwei** Requests gesehen — kein dritter Socket');
      assert.equal(relay.forwardedCount, 2);
      assert.equal(relay.records.length, 3);

      const third = relay.records[2];
      assert.equal(third.forwarded, false, 'der dritte Request wurde **nicht** weitergeleitet');
      assert.equal(third.refusal, R45_GUARD_CODES.BUDGET);
      assert.equal(third.requestBytes, null, 'ein abgewiesener Request hat keine Wire-Größe');
      assert.equal(third.upstreamStatus, null, 'es gab keinen Upstream-Kontakt');
      assert.equal(third.usage.known, false);
      assert.equal(third.usage.reason, 'not_forwarded', 'der Grund ist `not_forwarded`');
      // **Alle** Usage-Zahlen sind `null` — eine Null wäre eine Behauptung.
      assert.equal(third.usage.inputTokens, null);
      assert.equal(third.usage.outputTokens, null);
      assert.equal(third.usage.cacheReadTokens, null);
      assert.equal(third.usage.cacheWriteTokens, null);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------ 9: der erste Fehler beendet

test('R45/9: nach dem ersten Providerfehler endet der Arm — der zweite Request wird **vor** dem Socket abgewiesen', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(429, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { code: 'rate_limit_exceeded' } }));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      await postToGuard(relay.port);
      assert.equal(upstream.hits(), 1);

      const second = await postToGuard(relay.port);
      assert.equal(second.status, 400);
      assert.ok(second.text.includes(R45_GUARD_CODES.UPSTREAM));

      assert.equal(upstream.hits(), 1, 'der Mock hat **keinen** zweiten Request gesehen');
      assert.equal(relay.forwardedCount, 1, 'der zweite Request zählt **nicht** als Forward');

      const record = relay.records[1];
      assert.equal(record.forwarded, false);
      assert.equal(record.refusal, R45_GUARD_CODES.UPSTREAM);
      assert.equal(record.upstreamStatus, null, 'es gab **keinen** zweiten Upstream-Kontakt');
      assert.equal(record.requestBytes, null);
      assert.equal(record.usage.known, false);
      assert.equal(record.usage.inputTokens, null);
    });
  } finally {
    await upstream.close();
  }
});

// ---------------------------------------------------------- 10: kein Key

test('R45/10: ohne Key gibt es keinen Forward — der Mock sieht **null** Requests', async () => {
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(sse([{ type: 'message_start', messageUsage: { input_tokens: 1, output_tokens: 1 } }]));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: null }, async (relay) => {
      const answer = await postToGuard(relay.port);
      assert.equal(answer.status, 400);
      assert.equal(upstream.hits(), 0, 'kein Forward ohne Key');
      assert.equal(relay.forwardedCount, 0);

      const record = relay.records[0];
      assert.equal(record.forwarded, false);
      assert.equal(record.requestBytes, null);
      assert.equal(record.upstreamStatus, null);
      assert.equal(record.usage.known, false);
      assert.equal(record.usage.inputTokens, null);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------ 11: die Bytes

test('R45/11: die Bytezahl trennt den MCO-Rahmen vom Wirtssuffix — `toolResultBytes - frameBytes` ist genau der Rest', async () => {
  const fixture = realFrameFixture();
  const body = JSON.stringify({
    model: 'minimax/MiniMax-M3',
    tools: [{ name: 'bash' }, { name: 'mco_restore_original' }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Hallo' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Denktext des Modells' },
          { type: 'tool_use', id: 'toolu_r45_1', name: 'mco_restore_original', input: { path: 'metrics.txt' } },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_r45_1', content: fixture.toolResult }],
      },
    ],
  });

  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(sse([{ type: 'message_start', messageUsage: { input_tokens: 10, output_tokens: 1 } }]));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      const answer = await postToGuard(relay.port, { body });
      assert.equal(answer.status, 200);
      assert.equal(upstream.hits(), 1);

      const record = relay.records[0];

      // (a) Die **Gesamtgröße** des Werkzeugergebnisses: Rahmen **plus**
      // Suffix. Das ist die Zahl, die R39 als `publishedBytes` gemeldet hat.
      assert.equal(record.toolResultBytes, fixture.toolResultBytes,
        'die Bytezahl des gesamten Werkzeugergebnisses');
      assert.equal(record.toolResultBytes, 957,
        'das Werkzeugergebnis ist 957 Byte — wie im R39-v1-Lauf');

      // (b) Die **Rahmengröße**: nur der MCO-Frame, **ohne** den Rest.
      // Die Rahmengröße muss **kleiner** sein als die Gesamtgröße — genau
      // das war im R39-v1-Lauf nicht unterscheidbar.
      assert.equal(typeof record.frameBytes, 'number', 'der Guard weist die Rahmengröße aus');
      assert.ok(record.frameBytes > 0, 'der Rahmen wurde gemessen');
      assert.ok(record.frameBytes < record.toolResultBytes,
        'die Rahmengröße ist kleiner als die Gesamtgröße — der Rest ist getrennt');

      // (c) Die **Invariante** des Vertrags: `toolResultBytes - frameBytes`
      // ist **genau** der Wirtssuffix — nicht mehr, nicht weniger. Der
      // Rahmen ist der Produktcode (734 Byte, `]`-Abschluss); der Rest
      // gehört dem **Host**.
      assert.equal(record.toolResultBytes - record.frameBytes, fixture.suffixBytes,
        'der Residual (toolResultBytes − frameBytes) ist genau der Wirtssuffix');
      assert.equal(record.residualBytes, fixture.suffixBytes,
        'der Guard weist den Residual auch einzeln aus');

      // (d) Und die **Rahmengröße** selbst: der MCO-Frame der Fixture.
      assert.equal(record.frameBytes, fixture.frameBytes,
        'die Bytezahl des MCO-Rahmens allein');
      assert.equal(fixture.frameBytes, 734,
        'der echte Produktrahmen der 2026-Byte-Fixture ist 734 Byte');

      // (e) `publishedBytes` ist die Bytezahl der **veröffentlichten**
      // `tool_result`-Blöcke — also der **ganze** Block, Rahmen **plus**
      // Wirtssuffix. Das ist die Zahl, die R39 als `publishedBytes` gemeldet
      // hat; entscheidend ist, dass der **Rahmen** davon **getrennt** ist.
      assert.equal(record.publishedBytes, fixture.toolResultBytes,
        'die veröffentlichte Größe ist die Größe des veröffentlichten Blocks');
      assert.notEqual(record.publishedBytes, record.frameBytes,
        'die veröffentlichte Größe und die Rahmengröße sind zwei verschiedene Größen');
      assert.ok(record.publishedBytes > record.frameBytes,
        'der veröffentlichte Block ist größer als der Rahmen — der Rest gehört dem Host');
      assert.equal(record.frameSeen, true);
      assert.equal(record.referenceSeen, true);
    });
  } finally {
    await upstream.close();
  }
});

// ------------------------------------------------------ 12: das Journal

test('R45/12: das Journal trägt keinen Body, keinen Header und keinen Key', async () => {
  const secret = 'sk-r45-super-secret-key-0001';
  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(sse([{ type: 'message_start', messageUsage: { input_tokens: 10, output_tokens: 1 } }]));
  });
  const dir = await mkdtemp(path.join(tmpdir(), 'mco-r45-guard-'));
  const journalPath = path.join(dir, 'journal.jsonl');
  try {
    await withGuard({
      upstreamBaseUrl: upstream.baseUrl,
      apiKey: secret,
      journalPath,
    }, async (relay) => {
      const body = JSON.stringify({
        model: 'minimax/MiniMax-M3',
        messages: [{
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_r45_1', content: 'GEHEIMER_INHALT_4711' }],
        }],
      });
      const answer = await postToGuard(relay.port, {
        body,
        headers: { 'x-sonder-header': 'sonderwert-0815' },
      });
      assert.equal(answer.status, 200);

      const journal = await readFile(journalPath, 'utf8');
      assert.equal(journal.includes(secret), false, 'der Key steht nicht im Journal');
      assert.equal(journal.includes('GEHEIMER_INHALT_4711'), false, 'der Body steht nicht im Journal');
      assert.equal(journal.includes('toolu_r45_1'), false, 'keine Body-Ids im Journal');
      assert.equal(journal.includes('sonderwert-0815'), false, 'kein Header-Wert im Journal');
      assert.equal(journal.includes('x-sonder-header'), false, 'kein Header-Name im Journal');
      assert.equal(journal.includes('authorization'), false, 'keine Header-Namen im Journal');
      assert.equal(journal.includes('x-api-key'), false, 'keine Header-Namen im Journal');
      assert.equal(journal.includes('Bearer'), false, 'kein Header-Wert im Journal');

      // Die **Zahlen** stehen im Journal — die Fakten, nicht der Inhalt.
      const entry = JSON.parse(journal.split('\n').filter((line) => line.length > 0)[0]);
      assert.equal(entry.requestBytes, Buffer.byteLength(body, 'utf8'));
      assert.equal(entry.usage.known, true);
      assert.equal(entry.usage.inputTokens, 10);
    });
  } finally {
    await upstream.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------- 12a: das Aggregat (R45)

test('R45/12a: das Aggregat ist **kein** Rahmen — der Guard zählt seine Bytes getrennt', async () => {
  // Das Aggregat steht mit `[mco-aggregate v1]` auf dem Draht. Es ist
  // **kein** V1-Rahmen: es trägt keine Referenz, es schreibt nichts in den
  // Store, und es kostet keinen Restore-Turn. Der Guard muss es deshalb
  // **getrennt** messen — sonst wäre der Rahmenzähler ein Maß für zwei
  // verschiedene Veröffentlichungen.
  const aggregate = [
    '[mco-aggregate v1]',
    'Derived aggregate: computed by MCO from the listed rows. The individual rows and the original table are NOT included.',
    'Records: 180',
    'Sum(ERRORS): 365',
    'Validation: complete',
    'Transformation: deterministic, task-specific',
    '',
  ].join('\n');
  const body = JSON.stringify({
    model: 'minimax/MiniMax-M3',
    messages: [{
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'toolu_r45_1', content: aggregate }],
    }],
  });

  const upstream = await startMockUpstream((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(sse([{ type: 'message_start', messageUsage: { input_tokens: 10, output_tokens: 1 } }]));
  });
  try {
    await withGuard({ upstreamBaseUrl: upstream.baseUrl, apiKey: 'sk-r45-test' }, async (relay) => {
      const answer = await postToGuard(relay.port, { body });
      assert.equal(answer.status, 200);
      assert.equal(upstream.hits(), 1);

      const record = relay.records[0];

      // (a) Das Aggregat wurde **gesehen** und **gemessen**.
      assert.equal(record.aggregateSeen, true, 'der Guard hat das Aggregat gesehen');
      assert.equal(typeof record.aggregateBytes, 'number', 'der Guard weist die Aggregatgröße aus');
      assert.equal(record.aggregateBytes, Buffer.byteLength(aggregate, 'utf8'),
        'die Aggregatgröße ist die Bytezahl des Aggregats');

      // (b) Es ist **kein** Rahmen: `frameSeen` bleibt falsch, und es gibt
      // keine Referenz — das Aggregat kostet keinen Restore-Turn.
      assert.equal(record.frameSeen, false, 'das Aggregat ist kein V1-Rahmen');
      assert.equal(record.frameBytes, 0, 'das Aggregat trägt keine Rahmenbytes');
      assert.equal(record.referenceSeen, false, 'das Aggregat trägt keine Referenz');

      // (c) Und es ist auch kein Rest: die veröffentlichte Größe **ist**
      // die Aggregatgröße.
      assert.equal(record.publishedBytes, record.aggregateBytes,
        'das veröffentlichte Aggregat ist die ganze Veröffentlichung');
      assert.equal(record.toolResultBytes, record.aggregateBytes,
        'das Werkzeugergebnis trägt genau das Aggregat');
      assert.equal(record.residualBytes, 0, 'es bleibt kein Rest');
    });
  } finally {
    await upstream.close();
  }
});

// --------------------------------------------------- 13: die Konstanten

test('R45/13: die Codes sind `MCO_R45_`-präfixiert, und das Default-Budget ist eine Zahl', async () => {
  assert.equal(typeof R45_GUARD_MAX_UPSTREAM_REQUESTS, 'number');
  assert.ok(R45_GUARD_MAX_UPSTREAM_REQUESTS > 0, 'das Default-Budget ist positiv');
  for (const key of ['BUDGET', 'UPSTREAM', 'BAD_REQUEST']) {
    const code = R45_GUARD_CODES[key];
    assert.equal(typeof code, 'string', `der Code ${key} ist ein String`);
    assert.ok(code.startsWith('MCO_R45_'), `der Code ${key} trägt das R45-Präfix: ${code}`);
  }
  // Die drei Codes sind **verschieden**.
  const codes = Object.values(R45_GUARD_CODES);
  assert.equal(new Set(codes).size, codes.length, 'die Codes sind paarweise verschieden');
});
