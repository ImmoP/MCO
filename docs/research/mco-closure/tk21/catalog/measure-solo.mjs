import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const tool = process.argv[2];
const extra = process.argv.slice(3);
const root = join(process.cwd(), 'solo-' + tool);
rmSync(root, { recursive: true, force: true });
for (const d of ['agent', 'proj', 'home']) mkdirSync(join(root, d), { recursive: true });
const wire = join(root, 'wire.jsonl');

const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
    const tools = Array.isArray(body.tools) ? body.tools : [];
    writeFileSync(wire, JSON.stringify({
      n: tools.length,
      bytes: Buffer.byteLength(JSON.stringify(tools), 'utf8'),
      messages: (body.messages ?? []).length,
      requestBytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
      perTool: tools.map((t) => ({
        name: t?.function?.name ?? t?.name,
        bytes: Buffer.byteLength(JSON.stringify(t), 'utf8'),
      })),
    }, null, 1));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"id":"x","object":"chat.completion.chunk","created":0,"model":"fixture","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n');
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

const args = ['--no-extensions', '--no-title', '--no-skills', '--no-rules',
  '--no-context-files', '--model=tk21/fixture', '--approval-mode=yolo',
  `--tools=${tool}`, ...extra, '-p', 'say ok'];
const child = spawn('omp', args, {
  cwd: join(root, 'proj'),
  env: { ...process.env, PI_CODING_AGENT_DIR: join(root, 'agent'), HOME: join(root, 'home'), USERPROFILE: join(root, 'home') },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (d) => { stderr += String(d); });
const code = await new Promise((resolve) => child.on('close', resolve));
server.close();
const out = existsSync(wire) ? JSON.parse(readFileSync(wire, 'utf8')) : { n: 0, bytes: 0, perTool: [] };
console.log(JSON.stringify({ tool, exit: code, ...out, err: out.n ? undefined : stderr.slice(0, 300) }));
