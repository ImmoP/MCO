import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(process.cwd(), 'projtest');
rmSync(root, { recursive: true, force: true });
for (const d of ['agent', 'proj/.omp', 'home']) mkdirSync(join(root, d), { recursive: true });
writeFileSync(join(root, 'proj', '.omp', 'config.yml'),
  'todo:\n  enabled: false\nglob:\n  enabled: false\ngrep:\n  enabled: false\nweb_search:\n  enabled: false\n');
let captured = null;
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
    const ts = Array.isArray(body.tools) ? body.tools : [];
    captured ??= {
      names: ts.map((t) => t?.function?.name ?? t?.name),
      toolsBytes: Buffer.byteLength(JSON.stringify(ts), 'utf8'),
      systemBytes: (body.messages ?? []).filter((m) => m.role === 'system')
        .reduce((a, m) => a + Buffer.byteLength(typeof m.content === 'string' ? m.content : JSON.stringify(m.content)), 0),
    };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"id":"x","object":"chat.completion.chunk","created":0,"model":"fixture","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n');
    res.write('data: [DONE]\n\n');
    res.end();
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
writeFileSync(join(root, 'agent', 'models.yml'), `providers:
  tk21:
    baseUrl: http://127.0.0.1:${server.address().port}/v1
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
const child = spawn('omp', ['--no-extensions', '--no-title', '--no-skills', '--no-rules',
  '--no-context-files', '--model=tk21/fixture', '--approval-mode=yolo', '-p', 'say ok'], {
  cwd: join(root, 'proj'), stdio: ['ignore', 'ignore', 'pipe'],
  env: { ...process.env, PI_CODING_AGENT_DIR: join(root, 'agent'), HOME: join(root, 'home'), USERPROFILE: join(root, 'home') },
});
let err = '';
child.stderr.on('data', (d) => { err += String(d); });
const code = await new Promise((r) => child.on('close', r));
server.close();
console.log(JSON.stringify({ exit: code, ...(captured ?? { err: err.slice(0, 200) }) }));
