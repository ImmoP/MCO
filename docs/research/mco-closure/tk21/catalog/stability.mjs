import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const mode = process.argv[2] ?? 'start';   // start | mid | none
const root = join(process.cwd(), 'stab-' + mode);
rmSync(root, { recursive: true, force: true });
for (const d of ['agent', 'proj', 'home']) mkdirSync(join(root, d), { recursive: true });

writeFileSync(join(root, 'agent', 'ext.ts'), `
import { appendFileSync } from 'node:fs';
export default function ext(pi: any) {
  const log = (why: string) => {
    try {
      appendFileSync(process.env.TK21_LOG!, JSON.stringify({ why, active: pi.getActiveTools() }) + '\\n');
    } catch {}
  };
  pi.on('session_start', async () => {
    log('before');
    if (process.env.TK21_MODE === 'start') {
      await pi.setActiveTools(["read","bash"]);
    }
    log('after_start');
  });
  pi.on('tool_result', async () => {
    if (process.env.TK21_MODE === 'mid') {
      log('mid_before');
      await pi.setActiveTools(["read","bash"]);
      log('mid_after');
    }
  });
}
`);

const requests = [];
let n = 0;
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
    const tools = Array.isArray(body.tools) ? body.tools : [];
    requests.push({
      n: ++n,
      names: tools.map((t) => t?.function?.name ?? t?.name),
      toolsBytes: Buffer.byteLength(JSON.stringify(tools), 'utf8'),
      systemBytes: (body.messages ?? []).filter((m) => m.role === 'system')
        .reduce((a, m) => a + Buffer.byteLength(typeof m.content === 'string' ? m.content : JSON.stringify(m.content)), 0),
      requestBytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
    });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const first = requests.length === 1;
    const toolCall = first ? {
      role: 'assistant', content: null,
      tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'bash', arguments: '{"command":"echo hi"}' } }],
    } : { role: 'assistant', content: 'ok' };
    const chunk = (delta, finish) => JSON.stringify({
      id: 'x', object: 'chat.completion.chunk', created: 0, model: 'fixture',
      choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }],
      ...(finish ? { usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 } } : {}),
    });
    if (first) {
      res.write('data: ' + chunk({ role: 'assistant', tool_calls: toolCall.tool_calls }, 'tool_calls') + '\n\n');
    } else {
      res.write('data: ' + chunk({ role: 'assistant', content: 'ok' }, 'stop') + '\n\n');
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
writeFileSync(join(root, 'agent', 'models.yml'), `providers:
  tk21:
    baseUrl: http://127.0.0.1:${port}/v1
    api: openai-completions
    auth: none
    models:
      - id: fixture
        name: TK21 Fixture
        supportsTools: true
        contextWindow: 32768
        maxTokens: 256
        reasoning: false
`);
writeFileSync(join(root, 'agent', 'config.yml'), 'tools:\n  format: native\n  approvalMode: yolo\n');
writeFileSync(join(root, 'agent', 'empty.ts'), 'export default function () {}');

const child = spawn('omp', ['--no-extensions', '--no-title', '--no-skills', '--no-rules',
  '--no-context-files', '--model=tk21/fixture', '--approval-mode=yolo',
  '-e', join(root, 'agent', 'ext.ts'),
  '-p', 'say ok'], {
  cwd: join(root, 'proj'), stdio: ['ignore', 'ignore', 'pipe'],
  env: {
    ...process.env, PI_CODING_AGENT_DIR: join(root, 'agent'),
    HOME: join(root, 'home'), USERPROFILE: join(root, 'home'),
    TK21_MODE: mode, TK21_LOG: join(root, 'log.jsonl'),
  },
});
let stderr = '';
child.stderr.on('data', (d) => { stderr += String(d); });
const code = await new Promise((r) => child.on('close', r));
server.close();
const log = existsSync(join(root, 'log.jsonl')) ? readFileSync(join(root, 'log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : [];
console.log(JSON.stringify({ mode, exit: code, requests, log, err: requests.length ? undefined : stderr.slice(0, 300) }, null, 1));
