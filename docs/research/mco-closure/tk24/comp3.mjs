import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
// Cost of compaction itself: the summarizer call appears where? Check calls around the event and
// any assistant call whose content is a summary (no tool calls, high output) right before the record.
const rows = [];
for (const s of C) {
  for (const c of s.comps) {
    const at = c.at;
    const before = s.msgs.slice(Math.max(0, at - 3), at).filter((m) => m.k === 'a');
    const after = s.msgs.slice(at, at + 3).filter((m) => m.k === 'a');
    const last = before[before.length - 1];
    rows.push({ method: c.method, before: c.before, after: c.after,
      preOut: last?.out ?? null, preCost: last?.cost ?? null, preCr: last?.cr ?? null, preInp: last?.inp ?? null,
      postOut: after[0]?.out ?? null });
  }
}
const num = (a) => a.filter((x) => typeof x === 'number');
const q = (a, p) => num(a).sort((x, y) => x - y)[Math.floor(num(a).length * p)] ?? null;
console.log('pre-compaction call: output p50', q(rows.map((r) => r.out ?? r.preOut), 0.5));
console.log('pre call out p50/p90', q(rows.map((r) => r.preOut), 0.5), q(rows.map((r) => r.preOut), 0.9));
console.log('pre call cost sum', num(rows.map((r) => r.preCost)).reduce((a, b) => a + b, 0).toFixed(4));
console.log('pre call inp+cache p50', q(rows.map((r) => (r.preInp || 0) + (r.preCr || 0)), 0.5));
// how many sessions have >1 compaction
const multi = C.filter((s) => s.comps.length > 1).length;
const dist = {};
for (const s of C) dist[s.comps.length] = (dist[s.comps.length] || 0) + 1;
console.log('sessions by compaction count', dist, 'multi', multi);
// post-compaction redundancy: tool results present in the first post call
