// TK24: per-call extract with route, compaction epoch, schema size; no journal text retained.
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
  let first = null, cwd = null, parent = null, epoch = 0; const comps = [];

  for (const line of text.split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.type === 'session') { first = r.timestamp ?? first; cwd = r.cwd ?? cwd; parent = r.parentSession ?? null; }
    if (r.type === 'compaction') {
      comps.push({ at: msgs.length, ts: r.timestamp, summaryChars: (r.summary || '').length, keys: Object.keys(r).join(','), runtime: r.runtime?.version });
      epoch++;
    }
    if (r.type === 'message' && r.message?.role === 'assistant') {
      const u = r.message.usage ?? {}; const cs = r.message.contextSnapshot ?? {};
      const m = {
        i: msgs.length, ts: r.timestamp, prov: r.message.provider, model: r.message.model,
        inp: u.input ?? 0, cr: u.cacheRead ?? 0, cw: u.cacheWrite ?? 0, out: u.output ?? 0,
        cost: u.cost?.total ?? 0, cIn: u.cost?.input ?? 0, cCr: u.cost?.cacheRead ?? 0, cOut: u.cost?.output ?? 0,
        schema: cs.toolSchemaTokens ?? 0, nonMsg: cs.nonMessageTokens ?? 0, epoch: cs.compactionEpoch ?? epoch,
        calls: [],
      };
      for (const part of r.message.content ?? []) {
        if (part.type !== 'toolCall') continue;
        const a = part.arguments ?? {};
        const c = { id: part.id, t: part.name, key: '', chars: 0, hash: '', err: null };
        if (part.name === 'bash') c.key = 'bash:' + String(a.command ?? '');
        else if (['grep', 'find', 'glob', 'web_search'].includes(part.name))
          c.key = part.name + ':' + [a.pattern, a.path, a.glob, a.query].filter((x) => x != null && x !== '').join('|');
        else if (a.path) c.key = part.name + ':' + String(a.path);
        else c.key = part.name + ':' + String(a.i ?? '');
        m.calls.push(c); byCall.set(part.id, c);
      }
      msgs.push(m);
    }
    if (r.type === 'message' && r.message?.role === 'toolResult') {
      const c = byCall.get(r.message.toolCallId);
      if (c) {
        c.err = r.message.isError === true;
        const t = (r.message.content ?? []).filter((p) => p.type === 'text').map((p) => p.text).join('\n');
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
writeFileSync('corpus5.json', JSON.stringify(out));
const all = out.flatMap((s) => s.msgs);
console.log(`sessions ${out.length} calls ${all.length} compactions ${out.reduce((a, s) => a + s.comps.length, 0)}`);
console.log(`compaction keys ${[...new Set(out.flatMap((s) => s.comps.map((c) => c.keys)))].join(' | ')}`);
console.log(`routes ${[...new Set(all.map((m) => `${m.prov}/${m.model}`))].join(', ')}`);
