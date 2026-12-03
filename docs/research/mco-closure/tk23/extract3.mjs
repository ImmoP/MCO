// TK23 light extraction: per-call timestamps, result hashes, token fields, compaction signal.
// No result text retained (episode detection needs identity, not content).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(homedir(), '.omp', 'agent', 'sessions');
const out = [];
const h = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
for (const dir of readdirSync(root)) {
  let names; try { names = readdirSync(join(root, dir)); } catch { continue; }
  for (const f of names) {
    if (!f.endsWith('.jsonl')) continue;
    let text; try { text = readFileSync(join(root, dir, f), 'utf8'); } catch { continue; }
    const msgs = []; const byCall = new Map();
    let first = null, types = new Set(), prompts = 0, cwd = null, version = null;
    for (const line of text.split('\n')) {
      if (!line) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      types.add(r.type);
      if (r.type === 'session') { first = r.timestamp ?? first; cwd = r.cwd ?? cwd; version = r.version ?? version; }
      if (r.type === 'message' && r.message?.role === 'user') prompts++;
      if (r.type === 'message' && r.message?.role === 'assistant') {
        const u = r.message.usage ?? {};
        const m = { ts: r.timestamp, promptTokens: u.input ?? 0, cacheRead: u.cacheRead ?? 0,
                    outTokens: u.output ?? 0, cost: u.cost?.total ?? 0,
                    costCacheRead: u.cost?.cacheRead ?? 0, costInput: u.cost?.input ?? 0,
                    costOutput: u.cost?.output ?? 0,
                    ctx: r.message.contextSnapshot?.totalTokens ?? null, calls: [] };
        for (const part of r.message.content ?? []) {
          if (part.type !== 'toolCall') continue;
          const c = { tool: part.name, arg: '', err: null, chars: 0, hash: '', msg: msgs.length };
          const a = part.arguments ?? {};
          if (part.name === 'bash') c.arg = String(a.command ?? '');
          else if (a.path) c.arg = String(a.path);
          else if (a.pattern) c.arg = String(a.pattern) + '|' + String(a.path ?? a.glob ?? '');
          m.calls.push(c); byCall.set(part.id, c);
        }
        msgs.push(m);
      }
      if (r.type === 'message' && r.message?.role === 'toolResult') {
        const c = byCall.get(r.message.toolCallId);
        if (c) {
          c.err = r.message.isError === true;
          const parts = r.message.content ?? [];
          const t = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
          c.chars = parts.reduce((a, p) => a + (p.type === 'text' ? p.text.length : 0), 0);
          c.hash = h(t);
        }
      }
    }
    if (!msgs.length) continue;
    if (String(first) >= '2026-12-03') continue;
    out.push({ repo: dir, file: f, first, cwd, version, prompts, types: [...types], msgs });
  }
}
out.sort((a, b) => String(a.first).localeCompare(String(b.first)));
writeFileSync('corpus3.json', JSON.stringify(out));
console.log(`sessions ${out.length} msgs ${out.reduce((a, s) => a + s.msgs.length, 0)} bytes ${JSON.stringify(out).length}`);
const tc = new Set(); for (const s of out) for (const t of s.types) tc.add(t);
console.log('record types:', [...tc].join(','));
