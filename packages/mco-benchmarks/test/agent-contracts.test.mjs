import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertAgentContract, verifyAgentContract, CONTRACT_IDS } from '../src/agent-contracts.js';
import {
  assertLoopbackUrl, createMockResponse, startOfflineMockProvider,
  SYNTHETIC_SECRET, SYNTHETIC_TOOL_OUTPUT,
} from '../src/loopback-mock.js';

const structuredCloneMessage = value => structuredClone(value);
function toolCall(name = 'bash') {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{ id: 'call_mco_stable_0001', type: 'function',
      function: { name, arguments: '{"command":"mock"}' } }],
  };
}

function request(text) {
  return {
    model: 'mco-offline-mock',
    messages: [
      { role: 'system', content: 'mock system' },
      { role: 'user', content: 'synthetic fixture' },
      toolCall(),
      { role: 'tool', tool_call_id: 'call_mco_stable_0001', name: 'bash', content: text },
    ],
  };
}

function fixture(agent) {
  const mutateText = '[MCO] redacted and compressed';
  const baseline = request(SYNTHETIC_TOOL_OUTPUT);
  return {
    agent,
    originalText: SYNTHETIC_TOOL_OUTPUT,
    secretSentinel: SYNTHETIC_SECRET,
    baseline,
    passthrough: structuredCloneMessage(baseline),
    mutate: request(mutateText),
    session: { role: 'toolResult', content: mutateText, details: agent === 'omp'
      ? { trace: '[redacted]' } : null },
    unknownTool: {
      messages: [{ role: 'tool', tool_call_id: 'call_mco_stable_0001',
        content: 'Tool mco_restore_original not found' }],
    },
    restore: { ok: true, loops: 0, transport: 'tool', registeredName: 'mco_restore_original', content: '[REDACTED] original' },
    lost: { lost: true, error: 'original unavailable', fallback: false },
  };
}

test('C1-C11: identical contract IDs and passing assertions for synthetic OMP and Pi', () => {
  for (const agent of ['omp', 'pi']) {
    const result = assertAgentContract(fixture(agent));
    assert.deepEqual(result.map(x => x.id), CONTRACT_IDS);
    assert.equal(result.length, 11);
    assert.equal(result.every(x => x.passed), true);
  }
});

test('C5 regression: unredacted OMP details.trace fails instead of greenwashing', () => {
  const original = fixture('omp');
  original.session.details.trace = SYNTHETIC_TOOL_OUTPUT;
  const result = verifyAgentContract(original);
  assert.equal(result.find(item => item.id === 'C5').passed, false);
  assert.throws(() => assertAgentContract(original), /C5/);
});

test('C6 catches secret in mutated wire content', () => {
  const snapshot = fixture('pi');
  snapshot.mutate.messages[3].content += SYNTHETIC_SECRET;
  assert.equal(verifyAgentContract(snapshot).find(x => x.id === 'C6').passed, false);
});

test('C1 catches tool-call ID drift independently of compression success', () => {
  const snapshot = fixture('omp');
  snapshot.mutate.messages[3].tool_call_id = 'changed';
  assert.equal(verifyAgentContract(snapshot).find(x => x.id === 'C1').passed, false);
});

test('C8 catches passthrough mutation even if text looks similar', () => {
  const snapshot = fixture('pi');
  snapshot.passthrough.messages[3].content += ' ';
  assert.equal(verifyAgentContract(snapshot).find(x => x.id === 'C8').passed, false);
});

test('C10/C11 fail without explicit retrieval and lost-original handling', () => {
  const snapshot = fixture('omp');
  snapshot.restore = { ok: true, loops: 2 };
  snapshot.lost = { lost: false };
  const results = verifyAgentContract(snapshot);
  assert.equal(results.find(x => x.id === 'C10').passed, false);
  assert.equal(results.find(x => x.id === 'C11').passed, false);
});

test('loopback guards reject public, LAN, DNS and localhost aliases', () => {
  assert.equal(assertLoopbackUrl('http://127.0.0.1:8080/v1').hostname, '127.0.0.1');
  for (const uri of ['https://example.com', 'http://192.168.1.2:8000',
    'http://localhost:8080', 'http://10.0.0.1:8080']) {
    assert.throws(() => assertLoopbackUrl(uri), /Non-loopback/);
  }
});

test('offline provider speaks OpenAI chat completions without secrets or credentials', async () => {
  const mock = await startOfflineMockProvider();
  try {
    const response = await fetch(mock.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'mco-offline-mock', messages: [{ role: 'user', content: 'test' }],
      }),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.choices[0].message.tool_calls[0].id, 'call_mco_stable_0001');
    assert.equal(data.usage.prompt_tokens_details.cached_tokens, 11);
    assert.equal(data.usage.cache_read_input_tokens, 11);

    const streamed = await fetch(mock.baseUrl + '/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        stream: true, model: 'mco-offline-mock',
        messages: [{ role: 'user', content: 'test' }],
      }),
    });
    assert.match(streamed.headers.get('content-type'), /text\/event-stream/);
    assert.match(await streamed.text(), /data: \[DONE\]/);
    const other = await fetch(mock.baseUrl + '/invalid', { method: 'POST' });
    assert.equal(other.status, 404);
  } finally {
    await mock.close();
  }
});

test('mock produces stable responses from fixed input and has no upstream dependency', () => {
  const input = [{ role: 'user', content: 'fixture' }];
  assert.deepEqual(createMockResponse(input), createMockResponse(input));
  assert.deepEqual(createMockResponse([...input, { role: 'tool', content: 'done' }])
    .choices[0].message, { role: 'assistant', content: 'MOCK DONE' });
});
