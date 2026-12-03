// Refined: episode = first occurrence -> loop end (not first repeat), plus FP probes on mutable sources.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const norm = (c) => String(c || '').replace(/\s+/g, ' ').replace(/^(?:cd [^&;]+ && )+/, '').trim();
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch|Set-Content|Out-File/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const isReadish = (k) => ['read', 'grep', 'find', 'glob'].includes(k.tool) || (k.tool === 'bash' && /^(fs:read|fs:search|fs:list)$/.test(k.intent || ''));
for (const s of C) { for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); } }
const flat = (s) => s.msgs.flatMap((m) => m.calls);

const eps = [];
for (const s of C) {
  const calls = flat(s);
  const seen = new Map();
  calls.forEach((k, i) => {
    if (!(isReadish(k) || isVerify(k) || k.err) || !k.hash) return;
    const key = `${k.tool}|${norm(k.arg)}|${k.hash}`;
    if (!seen.has(key)) { seen.set(key, i); return; }
    const firstOcc = seen.get(key);
    // must be contiguous-ish: no edit between first occurrence and this repeat
    if (calls.slice(firstOcc, i).some(isEdit)) { seen.set(key, i); return; }
    // loop end: next edit or first call of a different signature
    let end = i;
    while (end < calls.length && !isEdit(calls[end]) && `${calls[end].tool}|${norm(calls[end].arg)}` === `${k.tool}|${norm(k.arg)}`) end++;
    eps.push({ sess: s, firstOcc, repeat: i, end, n: end - i, tool: k.tool, arg: norm(k.arg), err: !!k.err });
  });
}
// dedupe overlapping episodes within a transcript (keep the widest)
const bySess = new Map();
for (const e of eps) { const a = bySess.get(e.sess.file) || []; a.push(e); bySess.set(e.sess.file, a); }
const kept = [];
for (const [f, list] of bySess) {
  list.sort((a, b) => a.repeat - b.repeat || b.end - a.end);
  let lastEnd = -1;
  for (const e of list) if (e.repeat >= lastEnd) { kept.push(e); lastEnd = e.end; }
}
const callTs = (e, i) => Date.parse(flat(e.sess)[Math.min(i, flat(e.sess).length - 1)]?.msg?.ts || '');
const dur = (e) => { const a = callTs(e, e.firstOcc), b = callTs(e, Math.max(e.firstOcc, e.end - 1)); return isNaN(a) || isNaN(b) ? 0 : (b - a) / 60000; };
const d = kept.map(dur).sort((a, b) => a - b);
const q = (x) => d[Math.min(d.length - 1, Math.floor(d.length * x))].toFixed(1);
console.log(`episodes (deduped, contiguous): ${kept.length} in ${new Set(kept.map((e) => e.sess.file)).size} transcripts`);
console.log(`calls inside episodes: ${sum(kept, (e) => e.n)} (${(100 * sum(kept, (e) => e.n) / C.flatMap((s) => flat(s)).length).toFixed(2)}% of all calls)`);
console.log(`duration first-occurrence -> loop end: p50=${q(0.5)}m p90=${q(0.9)}m max=${d.at(-1).toFixed(1)}m total=${d.reduce((a, b) => a + b, 0).toFixed(0)}m`);
console.log(`episode length in calls: p50=${kept.map((e) => e.n).sort((a, b) => a - b)[Math.floor(kept.length / 2)]} p90=${kept.map((e) => e.n).sort((a, b) => a - b)[Math.floor(kept.length * 0.1)]} max=${Math.max(...kept.map((e) => e.n))}`);
console.log(`by tool: ${JSON.stringify(kept.reduce((a, e) => (a[e.tool] = (a[e.tool] || 0) + 1, a), {}))}`);
console.log(`episodes in subagents: ${kept.filter((e) => e.sess.parent).length}/${kept.length}`);

// false-positive probes on mutable sources
const MUT = /proc:\/\/|local:\/\/|\/tmp\/|\.log\b|xd:\/\/|agent:\/\/|issue:\/\/|pr:\/\/|git:\/\/|session:\/\/|history:\/\//;
const mut = kept.filter((e) => MUT.test(e.arg));
console.log(`episodes whose target is mutable (job logs, MCP, gh, tmp): ${mut.length} (${(100 * mut.length / kept.length).toFixed(0)}%) covering ${sum(mut, (e) => e.n)} calls`);
// repeated reads where the payload was identical but content could legitimately differ later
console.log(`episodes on test/build/lint commands: ${kept.filter((e) => isVerify({ tool: 'bash', intent: sig(e.arg) })).length}`);

// per-session time share
let tot = 0, inEp = 0;
for (const s of C) {
  const ts = s.msgs.map((m) => Date.parse(m.ts)).filter((x) => !isNaN(x));
  if (ts.length < 2) continue;
  tot += Math.max(...ts) - Math.min(...ts);
  for (const e of kept.filter((x) => x.sess.file === s.file)) {
    const a = callTs(e, e.firstOcc), b = callTs(e, Math.max(e.firstOcc, e.end - 1));
    if (!isNaN(a) && !isNaN(b)) inEp += b - a;
  }
}
console.log(`wall-clock share inside episodes: ${(100 * inEp / tot).toFixed(1)}% of ${(tot / 3.6e6).toFixed(0)} session-hours`);

// "productive" test: did the call right after the episode end differ from the loop's own action?
const afterEdit = kept.filter((e) => { const c = flat(e.sess); return e.end < c.length && isEdit(c[e.end]); });
console.log(`episodes immediately followed by an edit (loop ended productively): ${afterEdit.length}/${kept.length}`);
