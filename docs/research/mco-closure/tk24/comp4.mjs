import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(a.length * p)] ?? null;
// firstKeptEntryId: what fraction of pre-compaction messages survive?
const rows = [];
for (const s of C) {
  for (const c of s.comps) {
    rows.push({ ...c, total: s.msgs.length, fromKept: c.kept !== null ? s.msgs.length - c.kept : null });
  }
}
console.log('compactions', rows.length);
console.log('summary chars p50', q(rows.map((r) => r.sumChars), 0.5), 'shortSummary p50', q(rows.map((r) => r.shortChars), 0.5));
console.log('before p50', q(rows.map((r) => r.before), 0.5), 'after p50', q(rows.map((r) => r.after), 0.5));
console.log('before p10', q(rows.map((r) => r.before), 0.1), 'after p90', q(rows.map((r) => r.after), 0.9));
console.log('ratio after/before p50', q(rows.map((r) => r.after / r.before), 0.5).toFixed(3));
// compaction cost in dollars and tokens for the summariser calls (model_usage purpose compaction:*)
