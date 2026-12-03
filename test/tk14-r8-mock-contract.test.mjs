/**
 * TK-14 / R8 — der **Vertrag des Loopback-Mocks** der Multi-Original-
 * Abnahme.
 *
 * Das Mock **spielt das Modell**: es antwortet auf den Zug des Hosts
 * mit einem Werkzeugaufruf. Es antwortet **immer** — jede Anfrage
 * bekommt eine Antwort.
 *
 * Das ist keine Formalie: der Host wartet auf eine Antwort, und eine
 * Anfrage ohne Antwort lässt ihn bis zu seinem Zeitlimit warten. Der
 * Lauf sieht dann wie ein Fehlschlag der Wiederherstellung aus, obwohl
 * die Wiederherstellung nie versucht wurde.
 *
 * Der Test prüft den Vertrag ohne den Host: das Mock antwortet auf
 * jeden Zug, es zählt die Schritte, und es stellt **jede** Referenz
 * **einmal** wieder her.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { startMock } from '../scripts/tk14-r8-native-multi-original.mjs';

/**
 * Sends one request to the mock.
 *
 * @param {object} mock the mock
 * @param {object[]} messages the messages of the request
 * @returns {Promise<string>} the answer of the mock
 */
async function ask(mock, messages) {
  const response = await fetch(`http://127.0.0.1:${mock.port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'fixture',
      messages,
      tools: [{ type: 'function', function: { name: 'bash' } }],
    }),
    // The mock **must** answer. A mock which answers nothing would
    // let this test hang instead of failing, and a hanging test is a
    // test which reports nothing.
    signal: AbortSignal.timeout(5_000),
  });
  return response.text();
}

test('TK-14-R8: the mock answers every agent turn with a tool call', async () => {
  const mock = await startMock({ payloadCount: 2 });
  try {
    const answer = await ask(mock, [{ role: 'user', content: 'read the payloads' }]);
    assert.equal(answer.includes('data: [DONE]'), true, 'the mock answers the turn');
    assert.equal(
      answer.includes('call_mco_r8m_bash_0'),
      true,
      'the first turn asks for the first payload',
    );
  } finally {
    await mock.close();
  }
});

test('TK-14-R8: the mock walks the payloads in order and answers each turn', async () => {
  const mock = await startMock({ payloadCount: 3 });
  try {
    await ask(mock, [{ role: 'user', content: 'read the payloads' }]);
    await ask(mock, [{ role: 'user', content: 'read the payloads' }]);
    await ask(mock, [{ role: 'user', content: 'read the payloads' }]);
    assert.deepEqual(mock.bashIds, [
      'call_mco_r8m_bash_0',
      'call_mco_r8m_bash_1',
      'call_mco_r8m_bash_2',
    ], 'every payload is read exactly once');
    assert.equal(mock.captures.length, 3, 'every turn was answered');
  } finally {
    await mock.close();
  }
});

test('TK-14-R8: the mock answers a request without a tool palette with a plain text', async () => {
  const mock = await startMock({ payloadCount: 1 });
  try {
    const response = await fetch(`http://127.0.0.1:${mock.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'fixture', messages: [{ role: 'user', content: '17 times 23?' }] }),
      signal: AbortSignal.timeout(5_000),
    });
    const answer = await response.text();
    assert.equal(answer.includes('data: [DONE]'), true, 'the probe is answered');
    assert.equal(
      answer.includes('call_mco_r8m_bash_0'),
      false,
      'the probe does not advance the script',
    );
  } finally {
    await mock.close();
  }
});
