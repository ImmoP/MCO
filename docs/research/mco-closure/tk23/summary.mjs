import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const all = C.flatMap((s) => s.msgs);
console.log(`sessions(main) ${C.filter((s) => !s.parent).length} sub ${C.filter((s) => s.parent).length} calls ${all.length}`);
console.log(`prompt tokens ${(sum(all, (m) => (m.promptTokens || 0) + (m.cacheRead || 0)) / 1e6).toFixed(0)}M out ${(sum(all, (m) => m.outTokens || 0) / 1e6).toFixed(1)}M`);
console.log(`priced ${all.filter((m) => m.cost > 0).length} calls / 47 sessions / $${sum(all, (m) => m.cost || 0).toFixed(2)}`);
// tokens per session distribution for the gate
const per = C.map((s) => sum(s.msgs, TOK)).sort((a, b) => a - b);
console.log(`tokens/session p50 ${(per[Math.floor(per.length / 2)] / 1e6).toFixed(1)}M p90 ${(per[Math.floor(per.length * 0.9)] / 1e6).toFixed(1)}M`);
console.log(`session-hours ${(sum(C, (s) => { const t = s.msgs.map((m) => Date.parse(m.ts)).filter((x) => !isNaN(x)); return t.length > 1 ? Math.max(...t) - Math.min(...t) : 0; }) / 3.6e6).toFixed(0)}`);
