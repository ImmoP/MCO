// Context composition per provider-visible call, in token-equivalents.
import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.6; // bytes/token, calibrated below
const TOK = (chars) => chars / BPT;

const acc = { calls: 0, prompt: 0, schema: 0, user: 0, asstText: 0, asstThink: 0, tool: 0, byClass: {}, dupTool: 0, dupCalls: 0 };
const perRoute = {};

for (const s of C) {
  // walk messages, maintaining what is in context at each assistant call
  const present = []; // { k, chars, cl, hash, i }
  const seen = new Set();
  const dupHash = new Set();
  for (const m of s.msgs) {
    if (m.k === 'u') { present.push({ k: 'u', chars: m.chars }); continue; }
    // assistant call: snapshot
    const promptTok = m.inp + m.cr;
    acc.calls++; acc.prompt += promptTok; acc.schema += m.schema; acc.nonMsg = (acc.nonMsg || 0) + m.nonMsg;
    let u = 0, at = 0, ak = 0, tl = 0; const bc = {};
    for (const p of present) {
      if (p.k === 'u') u += p.chars;
      else if (p.k === 't') { tl += p.chars; bc[p.cl] = (bc[p.cl] || 0) + p.chars; }
      else if (p.k === 'at') at += p.chars;
    }
    const rk = m.prov + '/' + m.model;
    const r = perRoute[rk] ??= { calls: 0, prompt: 0, schema: 0 };
    r.calls++; r.prompt += promptTok; r.schema += m.schema;
    // append assistant's own text for subsequent calls
    present.push({ k: 'at', chars: m.txt + m.think });
    for (const c of m.calls) { present.push({ k: 't', chars: c.chars, cl: c.cl, hash: c.hash, i: m.i }); }
  }
}
console.log('calls', acc.calls, 'promptTok', (acc.prompt / 1e6).toFixed(1) + 'M');
console.log('schema share', ((acc.schema / acc.prompt) * 100).toFixed(2) + '%', 'schemaTok', (acc.schema / 1e6).toFixed(1) + 'M');
console.log('nonMessage share', (((acc.nonMsg || 0) / acc.prompt) * 100).toFixed(2) + '%');
for (const [k, r] of Object.entries(perRoute)) console.log(k, r.calls, 'schema%', ((r.schema / r.prompt) * 100).toFixed(2));
