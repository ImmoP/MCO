// TK24: adds assistant text/thinking sizes + coarse tool-result class; no text retained.
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(homedir(), '.omp', 'agent', 'sessions');
const h = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
const out = [];

const classOf = (name, key) => {
  if (name === 'read') return 'read';
  if (name !== 'bash') return name;
  const c = key.slice(5).trim();
  if (/^(node --test|npm (run )?(test|guard)|npx|pytest|vitest|jest|node -e|node --check)/.test(c)) return 'bash:test';
  if (/^(npm|pnpm|yarn|npx) /.test(c)) return 'bash:build';
  if (/^git /.test(c)) return 'bash:git';
  if (/^(ls|dir|fd|rg|findstr|where|which)\b/.test(c)) return 'bash:probe';
  if (/^(cat|head|tail|sed|awk|type)\b/.test(c)) return 'bash:cat';
  return 'bash:other';
};

function readJournal(file) {
  let text; try { text = readFileSync(file, 'utf8'); } catch { return null; }
  const msgs = []; const byCall = new Map();
  let first = null, cwd = null, parent = null, epoch = 0; const comps = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.type === 'session') { first = r.timestamp ?? first; cwd = r.cwd ?? cwd; parent = r.parentSession ?? null; }
    if (r.type === 'compaction') { comps.push({ at: msgs.length, ts: r.timestamp, before: r.tokensBefore ?? null, after: r.tokensAfter ?? null, method: r.method ?? null }); epoch++; }
    if (r.type === 'message' && r.message?.role === 'user') {
      const t = Array.isArray(r.message.content) ? r.message.content.filter((p) => p.type === 'text').map((p) => p.text).join('\n') : '';
      msgs.push({ k: 'u', i: msgs.length, ts: r.timestamp, chars: t.length, epoch });
    }
    if (r.type === 'message' && r.message?.role === 'assistant') {
      const u = r.message.usage ?? {}; const cs = r.message.contextSnapshot ?? {};
      let think = 0, txt = 0;
      for (const part of r.message.content ?? []) {
        if (part.type === 'thinking') think += (part.thinking || '').length;
        if (part.type === 'text') txt += (part.text || '').length;
      }
      const m = { k: 'a', i: msgs.length, ts: r.timestamp, prov: r.message.provider, model: r.message.model,
        inp: u.input ?? 0, cr: u.cacheRead ?? 0, cw: u.cacheWrite ?? 0, out: u.output ?? 0,
        cost: u.cost?.total ?? 0, cIn: u.cost?.input ?? 0, cCr: u.cost?.cacheRead ?? 0,
        schema: cs.toolSchemaTokens ?? 0, nonMsg: cs.nonMessageTokens ?? 0, epoch: cs.compactionEpoch ?? epoch,
        think, txt, calls: [] };
      for (const part of r.message.content ?? []) {
        if (part.type !== 'toolCall') continue;
        const a = part.arguments ?? {};
        const c = { id: part.id, t: part.name, key: '', chars: 0, hash: '', err: null, cl: '' };
        if (part.name === 'bash') c.key = 'bash:' + String(a.command ?? '');
        else if (['grep', 'find', 'glob', 'web_search'].includes(part.name)) c.key = part.name + ':' + [a.pattern, a.path, a.glob, a.query].filter((x) => x != null && x !== '').join('|');
        else if (a.path) c.key = part.name + ':' + String(a.path);
        else c.key = part.name + ':' + String(a.i ?? '');
        c.cl = classOf(part.name, c.key);
        m.calls.push(c); byCall.set(part.id, c);
      }
      msgs.push(m);
    }
    if (r.type === 'message' && r.message?.role === 'toolResult') {
      const c = byCall.get(r.message.toolCallId);
      if (c) {
        c.err = r.message.isError === true;
        const t = Array.isArray(r.message.content) ? r.message.content.filter((p) => p.type === 'text').map((p) => p.text).join('\n') : '';
        c.chars = t.length; c.hash = h(t);
      }
    }
  }
  if (!msgs.length) return null;
  return { first, cwd, parent, comps, msgs };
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
writeFileSync('corpus6.json', JSON.stringify(out));
const all = out.flatMap((s) => s.msgs.filter((m) => m.k === 'a'));
console.log(`sessions ${out.length} calls ${all.length} compactions ${out.reduce((a, s) => a + s.comps.length, 0)}`);
