// TK23: light extraction INCLUDING subagent transcripts (nested dirs), timestamps, result hashes.
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(homedir(), '.omp', 'agent', 'sessions');
const h = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
const out = [];

function readJournal(file) {
  let text; try { text = readFileSync(file, 'utf8'); } catch { return null; }
  const msgs = []; const byCall = new Map();
  let first = null, cwd = null, parent = null, compactions = 0, id = null, version = null; const cpos = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.type === 'session') { first = r.timestamp ?? first; cwd = r.cwd ?? cwd; parent = r.parentSession ?? null; }
    if (r.type === 'compaction') { compactions++; cpos.push(msgs.length); }
    if (r.type === 'message' && r.message?.role === 'assistant') {
      const u = r.message.usage ?? {};
      const m = { idx: msgs.length, ts: r.timestamp, promptTokens: u.input ?? 0, cacheRead: u.cacheRead ?? 0,
                  outTokens: u.output ?? 0, cost: u.cost?.total ?? 0, costInput: u.cost?.input ?? 0,
                  costCacheRead: u.cost?.cacheRead ?? 0, costWrite: u.cost?.cacheWrite ?? 0, costOutput: u.cost?.output ?? 0, calls: [] };
      for (const part of r.message.content ?? []) {
        if (part.type !== 'toolCall') continue;
        const a = part.arguments ?? {};
        const c = { tool: part.name, arg: '', err: null, chars: 0, hash: '', msg: msgs.length };
        if (part.name === 'bash') c.arg = String(a.command ?? '');
        else if (part.name === 'grep' || part.name === 'find' || part.name === 'glob' || part.name === 'web_search')
          c.arg = [a.pattern, a.path, a.glob, a.query, a.url].filter((x) => x !== undefined && x !== null && x !== '').join('|');
        else if (a.path) c.arg = String(a.path);
        else if (a.i) c.arg = 'i:' + String(a.i);
        else c.arg = JSON.stringify(a).slice(0, 200);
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
        c.chars = t.length;
        c.hash = h(t);
      }
    }
  }
  if (!msgs.length) return null;
  return { first, cwd, parent, compactions, id, version, cpos, msgs };
}

const walk = (dir, depth) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st; try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) { if (depth < 2) walk(p, depth + 1); }
    else if (name.endsWith('.jsonl') && name !== 'changes.jsonl') {
      const j = readJournal(p);
      if (j && String(j.first) < '2026-12-03') out.push({ repo: p.split(/[\\/]/).slice(-(depth + 2), -(depth + 1))[0] ?? '?', file: p, ...j });
    }
  }
};
walk(root, 0);
out.sort((a, b) => String(a.first).localeCompare(String(b.first)));
writeFileSync('corpus4.json', JSON.stringify(out));
const main = out.filter((s) => !s.parent).length;
console.log(`transcripts ${out.length} (main ${main}, sub ${out.length - main})  msgs ${out.reduce((a, s) => a + s.msgs.length, 0)}`);
console.log(`msgs with cost>0 ${out.reduce((a, s) => a + s.msgs.filter((m) => m.cost > 0).length, 0)}`);
