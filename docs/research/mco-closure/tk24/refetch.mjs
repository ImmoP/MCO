import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
// Re-fetch risk: after any tool result with key K, how often is the SAME key called again later in the
// same epoch, and at what token cost? This is the cost of being wrong under any masking policy.
let total = 0, refetched = 0, withinN = { 1: 0, 3: 0, 5: 0, 10: 0, 20: 0 };
const cost = [];
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const calls = seg.filter((m) => m.k === 'a');
    for (let i = 0; i < calls.length; i++) {
      for (const c of calls[i].calls) {
        if (!c.key || c.chars < 1500) continue;
        total++;
        let hit = -1;
        for (let j = i + 1; j < calls.length; j++) if (calls[j].calls.some((x) => x.key === c.key)) { hit = j - i; break; }
        if (hit > 0) { refetched++; for (const n of Object.keys(withinN)) if (hit <= +n) withinN[n]++; }
      }
    }
  }
}
console.log('large results (>=500 tok)', total, 're-called later in epoch', refetched, (refetched / total * 100).toFixed(1) + '%');
for (const n of Object.keys(withinN)) console.log(`  within ${n} calls`, (withinN[n] / total * 100).toFixed(1) + '%');
