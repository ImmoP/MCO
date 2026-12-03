import { readFileSync, writeFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0;
const tok = (c) => (c || 0) / BPT;

// age = number of assistant calls since the result appeared
const rows = [];     // per call aggregates
const cand = [];     // per tool result: age/position/exposure
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const lo = bounds[e], hi = bounds[e + 1];
    let live = [];   // {kind,chars,cl,hash,key,birthCall,epochStart}
    let calls = 0;   // calls elapsed in this epoch
    const epochStartCall = rows.length;
    for (const m of s.msgs.slice(lo, hi)) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const t = m.inp + m.cr;
      const raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, t - m.nonMsg) / raw : 0;
      // duplicate + superseded identification on live set
      const seen = new Map(); const lastKey = new Map();
      for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool' && p.key) { if (lastKey.has(p.key)) p.sup = true; else lastKey.set(p.key, i); } }
      for (let i = 0; i < live.length; i++) { const p = live[i]; if (p.kind === 'tool' && p.hash) { if (seen.has(p.hash)) p.dup = true; else seen.set(p.hash, i); } }
      const byAge = {}; let toolTok = 0, supTok = 0, dupTok = 0, preComp = 0;
      for (const p of live) {
        if (p.kind !== 'tool') continue;
        const tk = p.chars * f / BPT;
        toolTok += tk;
        const age = calls - p.birthCall;
        const b = age <= 5 ? 5 : age <= 10 ? 10 : age <= 20 ? 20 : age <= 40 ? 40 : age <= 80 ? 80 : 1e9;
        byAge[b] = (byAge[b] || 0) + tk;
        if (p.sup) supTok += tk;
        if (p.dup) dupTok += tk;
      }
      rows.push({ repo: s.repo, prov: m.prov, model: m.model, t, inp: m.inp, cr: m.cr, cost: m.cost,
        nonMsg: m.nonMsg, toolTok, supTok, dupTok, byAge, e, idx: m.i, liveN: live.length });
      for (const p of live) if (p.kind === 'tool') cand.push({ i: m.i, e, age: calls - p.birthCall, chars: p.chars, f, key: p.key, hash: p.hash, sup: !!p.sup, prov: m.prov });
      calls++;
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, cl: c.cl, hash: c.hash, key: c.key, birthCall: calls });
    }
  }
}
const sum = (f) => rows.reduce((a, r) => a + f(r), 0);
const prompt = sum((r) => r.t);
console.log('calls', rows.length, 'prompt', (prompt / 1e6).toFixed(0) + 'M');
console.log('tool exposure', (sum((r) => r.toolTok) / 1e6).toFixed(1) + 'M', (sum((r) => r.toolTok) / prompt * 100).toFixed(2) + '%');
console.log('sup exposure', (sum((r) => r.supTok) / 1e6).toFixed(1) + 'M', (sum((r) => r.supTok) / prompt * 100).toFixed(3) + '%');
console.log('dup exposure', (sum((r) => r.dupTok) / 1e6).toFixed(1) + 'M', (sum((r) => r.dupTok) / prompt * 100).toFixed(3) + '%');
const ageTot = {};
for (const r of rows) for (const [k, v] of Object.entries(r.byAge)) ageTot[k] = (ageTot[k] || 0) + v;
console.log('--- exposure by age bucket (calls since result) ---');
for (const k of Object.keys(ageTot).sort((a, b) => a - b)) console.log('age>' + String(k).padStart(4), (ageTot[k] / 1e6).toFixed(1).padStart(7) + 'M', (ageTot[k] / prompt * 100).toFixed(2) + '%');
writeFileSync('rows.json', JSON.stringify({ rows, prompt }));
writeFileSync('cand.json', JSON.stringify(cand));
