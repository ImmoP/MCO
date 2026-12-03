import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(homedir(), '.omp', 'agent', 'sessions');
const out = [];
for (const dir of readdirSync(root)) {
  let names; try { names = readdirSync(join(root, dir)); } catch { continue; }
  for (const f of names) {
    if (!f.endsWith('.jsonl')) continue;
    let text; try { text = readFileSync(join(root, dir, f), 'utf8'); } catch { continue; }
    const msgs = [];                 // one entry per assistant message = one model call
    const byCall = new Map();
    let first = null, runtime = null, prompts = 0;
    for (const line of text.split('\n')) {
      if (!line) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.type === 'session') first = r.timestamp ?? first;
      if (r.runtime?.version) runtime = r.runtime.version;
      if (r.type === 'message' && r.message?.role === 'user') prompts++;
      if (r.type === 'message' && r.message?.role === 'assistant') {
        const u = r.message.usage ?? {};
        const m = { idx: msgs.length, promptTokens: u.input ?? 0, cacheRead: u.cacheRead ?? 0,
                    outTokens: u.output ?? 0, cost: u.cost?.total ?? 0, costInput: u.cost?.input ?? 0,
                    costCacheRead: u.cost?.cacheRead ?? 0, costOutput: u.cost?.output ?? 0, calls: [] };
        for (const part of r.message.content ?? []) {
          if (part.type !== 'toolCall') continue;
          const c = { tool: part.name, args: part.arguments ?? {}, isError: null, resultChars: 0, resultText: '', msg: m.idx };
          m.calls.push(c); byCall.set(part.id, c);
        }
        msgs.push(m);
      }
      if (r.type === 'message' && r.message?.role === 'toolResult') {
        const c = byCall.get(r.message.toolCallId);
        if (c) {
          c.isError = r.message.isError === true;
          const parts = r.message.content ?? [];
          c.resultChars = parts.reduce((a, p) => a + (p.type === 'text' ? p.text.length : 0), 0);
          c.resultText = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n').slice(0, 4000);
        }
      }
    }
    if (!msgs.length) continue;
    if (String(first) >= '2026-12-03') continue;
    out.push({ repo: dir, file: f, first, runtime, prompts, msgs });
  }
}
out.sort((a, b) => String(a.first).localeCompare(String(b.first)));
console.log(JSON.stringify(out));
