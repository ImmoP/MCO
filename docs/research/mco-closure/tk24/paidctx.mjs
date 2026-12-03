import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const paid = new Set(['ollama-cloud/deepseek-v4.1-flash', 'minimax/MiniMax-M3.1-Flash']);
const rows = C.map((s) => {
  const calls = s.msgs.filter((m) => m.k === 'a');
  const pr = {}; for (const m of calls) pr[m.prov + '/' + m.model] = (pr[m.prov + '/' + m.model] || 0) + 1;
  const paidCalls = calls.filter((m) => paid.has(m.prov + '/' + m.model));
  return { repo: s.repo, comps: s.comps.length, routes: pr, n: calls.length, paidN: paidCalls.length,
    maxPrompt: Math.max(0, ...calls.map((m) => m.inp + m.cr)),
    cost: calls.reduce((a, m) => a + m.cost, 0) };
}).filter((r) => r.paidN > 0);
console.log('paid sessions', rows.length);
console.log('with compaction', rows.filter((r) => r.comps > 0).length);
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(a.length * p)] ?? null;
console.log('max prompt/call p50', q(rows.map((r) => r.maxPrompt), 0.5), 'p90', q(rows.map((r) => r.maxPrompt), 0.9), 'max', Math.max(...rows.map((r) => r.maxPrompt)));
console.log('calls p50', q(rows.map((r) => r.paidN), 0.5), 'p90', q(rows.map((r) => r.paidN), 0.9));
console.log('sessions > 100 calls', rows.filter((r) => r.paidN > 100).length, 'of', rows.length);
for (const r of rows.filter((r) => r.comps > 0)) console.log('  paid+compaction', r.repo, 'comps', r.comps, 'paidCalls', r.paidN, 'maxPrompt', r.maxPrompt, r.routes);
console.log('--- paid sessions capped at context: prompt/call histogram ---');
const hist = {};
for (const r of rows) { const b = Math.floor(r.maxPrompt / 50000) * 50; hist[b] = (hist[b] || 0) + 1; }
console.log(hist);
