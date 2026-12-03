import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const PAID = new Set(['ollama-cloud/deepseek-v4.1-flash', 'minimax/MiniMax-M3.1-Flash']);
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
const IN = { 'ollama-cloud/deepseek-v4.1-flash': 0.15, 'minimax/MiniMax-M3.1-Flash': 0.15 };
// Policy 3: mask only in the first request after a compaction (cache already cold).
let ev = 0, cut = 0, gain = 0, loss = 0, coldN = 0;
for (const s of C) {
  for (let ci = 0; ci < s.comps.length; ci++) {
    const c = s.comps[ci];
    const hi = ci + 1 < s.comps.length ? s.comps[ci + 1].at : s.msgs.length;
    let idx = -1; for (let i = c.at; i < hi; i++) if (s.msgs[i].k === 'a') { idx = i; break; }
    if (idx < 0) continue;
    const m0 = s.msgs[idx]; const rk = m0.prov + '/' + m0.model;
    if (!PAID.has(rk)) continue;
    const cold = m0.cr < 0.05 * (m0.inp + m0.cr);
    const kept = c.kept ?? c.at;
    const live = [];
    for (let i = kept; i < idx; i++) { const m = s.msgs[i];
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const cc of m.calls) live.push({ kind: 'tool', chars: cc.chars || 0 }); }
    const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
    const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
    const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
    let acc = 0; const keep = new Set();
    for (let j = tIdx.length - 1; j >= 0; j--) { acc += live[tIdx[j]].chars * f; keep.add(tIdx[j]); if (acc >= 8000) break; }
    let cutH = 0;
    for (const i of tIdx) if (!keep.has(i)) { const t = live[i].chars * f; if (t >= MIN) cutH += t - PH; }
    if (cutH <= 0) continue;
    const rest = s.msgs.slice(idx, hi).filter((m) => m.k === 'a').length - 1;
    ev++; cut += cutH; gain += cutH * rest; if (cold) coldN++;
    // if cold, no invalidation loss
    if (!cold) loss += cutH;
    console.log(` event ${rk.split('/')[1]} cold ${cold} cut ${cutH.toFixed(0)} rest ${rest} base ${b}`);
  }
}
console.log(`\nP3 paid: events ${ev} cold ${coldN} cut ${(cut / 1e6).toFixed(2)}M tokenCalls +${(gain / 1e6).toFixed(1)}M loss(if warm) ${(loss / 1e6).toFixed(2)}M`);
let usd = 0;
for (const r of PAID) usd += 0;
// crude: use minimax price for the single event
console.log('paid sessions with any call >=100k:');
let n = 0, tot = 0;
for (const s of C) { const cs = s.msgs.filter((m) => m.k === 'a' && PAID.has(m.prov + '/' + m.model)); if (!cs.length) continue; tot++; if (cs.some((m) => m.inp + m.cr >= 100000)) n++; }
console.log(` ${n} / ${tot} paid sessions reach 100k on some call`);
