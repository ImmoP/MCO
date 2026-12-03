import { createServer } from 'node:http';

const TOOL_ID = 'call_mco_stable_0001';
export const SYNTHETIC_SECRET = 'sk-live-AAAABBBBCCCCDDDDEEEEFFFF00001111';

export function assertLoopbackUrl(input) {
  const parsed = new URL(input);
  if (!['127.0.0.1', '[::1]'].includes(parsed.hostname) ||
      !['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Non-loopback endpoints are forbidden in MCO offline tests');
  }
  return parsed;
}

function outputContent() {
  const rows = Array.from({ length: 40 }, (_, i) => ({ id: i, blob: 'x'.repeat(120) }));
  return JSON.stringify({ rows }) + '\nError: boom while resolving dependency graph\n' +
    'at resolve (/src/tool.ts:44)\nFAIL tests/parser.spec.ts\nExpected: true\nReceived: false\n' +
    'Tests: 1 failed, 12 passed, 13 total\n--- a/src/parser.ts\n+++ b/src/parser.ts\n' +
    '@@ -12,7 +12,7 @@\n' + SYNTHETIC_SECRET;
}
export const SYNTHETIC_TOOL_OUTPUT = outputContent();

export function createMockResponse(messages) {
  const hasTool = messages.some(item => item.role === 'tool');
  const usage = {
    prompt_tokens: 55, completion_tokens: 10, total_tokens: 65,
    prompt_tokens_details: { cached_tokens: 11 },
    cache_read_input_tokens: 11,
  };
  return {
    id: 'chatcmpl-mco-offline',
    object: 'chat.completion',
    model: 'mco-offline-mock',
    choices: [{
      index: 0,
      message: hasTool ? { role: 'assistant', content: 'MOCK DONE' } : {
        role: 'assistant', content: null,
        tool_calls: [{ id: TOOL_ID, type: 'function',
          function: { name: 'bash', arguments: '{"command":"printf mock"}' } }],
      },
      finish_reason: hasTool ? 'stop' : 'tool_calls',
    }],
    usage,
  };
}

/**
 * Local-only OpenAI-shaped mock. There is intentionally no fetch(), proxy,
 * DNS lookup or upstream forwarding. Request bodies are never logged to disk.
 */
export async function startOfflineMockProvider() {
  const server = createServer((request, response) => {
    if (request.method !== 'POST' ||
        !['/v1/chat/completions', '/chat/completions'].includes(request.url)) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!Array.isArray(body.messages)) throw new Error('bad messages');
      } catch {
        response.writeHead(400);
        response.end('invalid request');
        return;
      }
      const result = createMockResponse(body.messages);
      if (body.stream) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.write('data: ' + JSON.stringify(result) + '\n\n');
        response.end('data: [DONE]\n\n');
      } else {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(result));
      }
    });
  });
  // Binding is fixed, never accepts host from user-controlled configuration.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return {
    baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}
