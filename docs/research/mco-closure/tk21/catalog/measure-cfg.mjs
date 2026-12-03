import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const name = process.argv[2];
const config = process.argv[3] ?? '';
const tools = process.argv[4] ?? null;
const root = join(process.cwd(), 'cfg-' + name);
rmSync(root, { recursive: true, force: true });
for (const d of ['agent', 'proj', 'home']) mkdirSync(join(root, d), { recursive: true });
const wire = join(root, 'wire.jsonl');

const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
    const ts = Array.isArray(body.tools) ? body.tools : [];
    const sys = (body.messages ?? []).filter((m) => m.role === 'system');
    writeFileSync(wire, JSON.stringify({
      n: ts.length,
      toolsBytes: Buffer.byteLength(JSON.stringify(ts), 'utf8'),
      requestBytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
      systemBytes: sys.reduce((a, m) => a + Buffer.byteLength(typeof m.content === 'string' ? m.content : JSON.stringify(m.content), 'utf8'), 0),
      names: ts.map((t) => t?.function?.name ?? t?.name),
      perTool: ts.map((t) => ({ name: t?.function?.name ?? t?.name, bytes: Buffer.byteLength(JSON.stringify(t), 'utf8') })),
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
writeFileSync(join(root, 'agent', 'config.yml'), 'tools:\n  format: native\n  approvalMode: yolo\n' + config);
const args = ['--no-extensions', '--no-title', '--no-skills', '--no-rules',
  '--no-context-files', '--model=tk21/fixture', '--approval-mode=yolo'];
if (tools) args.push(`--tools=${tools}`);
args.push('-p', 'say ok');
const child = spawn('omp', args, {
  cwd: join(root, 'proj'), stdio: ['ignore', 'ignore', 'pipe'],
  env: { ...process.env, PI_CODING_AGENT_DIR: join(root, 'agent'), HOME: join(root, 'home'), USERPROFILE: join(root, 'home') },
});
let stderr = '';
child.stderr.on('data', (d) => { stderr += String(d); });
const code = await new Promise((r) => child.on('close', r));
server.close();
const out = existsSync(wire) ? JSON.parse(readFileSync(wire, 'utf8')) : { n: 0, toolsBytes: 0 };
console.log(JSON.stringify({ name, exit: code, ...out, err: out.n ? undefined : stderr.slice(0, 200) }));
