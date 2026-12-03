import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0;
const tk = (c) => (c || 0) / BPT;

const MIN = 500;              // tokens: ignore tiny results
const PLACEHOLDER = 20;       // tokens
const out = {};

function simulate(ageK, onlyLossless) {
  let savesTok = 0, invalidatedTok = 0, events = 0, calls = 0, promptAfter = 0, promptBase = 0;
  const samples = [];
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      // epoch-local token estimate per message, calibrated per call via f
      let live = []; let callsInEpoch = 0;
      const totalCalls = seg.filter((m) => m.k === 'a').length;
      for (const m of seg) {
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        const base = m.inp + m.cr;
        const raw = live.reduce((a, p) => a + p.chars, 0);
        const f = raw > 0 ? Math.max(0, base - m.nonMsg) / raw : 0;
        // mask decision
        let removed = 0; let firstPos = -1;
        for (let i = 0; i < live.length; i++) {
          const p = live[i];
          if (p.kind !== 'tool' || p.masked) continue;
          const toks = p.chars * f / BPT;
          if (toks < MIN) continue;
          const age = callsInEpoch - p.birth;
          const eligible = onlyLossless ? (p.sup === true) : age >= ageK;
          if (!eligible) continue;
          removed += toks - PLACEHOLDER;
          p.masked = true;
          if (firstPos < 0) firstPos = i;
        }
        if (removed > 0) {
          events++;
          let suffix = 0;
          for (let i = firstPos; i < live.length; i++) suffix += live[i].chars * f / BPT;
          invalidatedTok += suffix;
          savesTok += removed * (totalCalls - callsInEpoch); // this call + remaining in epoch
          samples.push([removed, suffix, totalCalls - callsInEpoch]);
        }
        promptBase += base;
        promptAfter += base - removed;
        calls++;
        callsInEpoch++;
        // mark superseded/dup for next round using future knowledge of THIS epoch is not available; use global flags computed later
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, cl: c.cl, hash: c.hash, key: c.key, birth: callsInEpoch });
        // recompute sup flags for live set (result is superseded if a later same-key exists in epoch)
      }
    }
  }
  return { savesTok, invalidatedTok, events, calls, promptBase, promptAfter, samples };
}

for (const [label, K, lossless] of [['P1 age>=10', 10, false], ['P1 age>=20', 20, false], ['P1 age>=40', 40, false], ['P2 superseded-only', 0, true]]) {
  const r = simulate(K, lossless);
  out[label] = r;
  console.log(label.padEnd(20), 'events', r.events, 'removedTokExposure', (r.savesTok / 1e6).toFixed(1) + 'M',
    'invalidated', (r.invalidatedTok / 1e6).toFixed(1) + 'M',
    'netTok', ((r.savesTok - r.invalidatedTok) / 1e6).toFixed(1) + 'M',
    'netPrompt%', (((r.promptBase - r.promptAfter) - 0) / r.promptBase * 100).toFixed(2));
}
