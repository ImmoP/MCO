import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';

const corpus = JSON.parse(readFileSync('corpus2.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const tok = (n) => Math.round((n || 0) / 3.57);
for (const s of corpus) for (const m of s.msgs) {
  m.cr = m.cacheRead ? m.costCacheRead / m.cacheRead : 0;
  m.inr = m.promptTokens ? m.costInput / m.promptTokens : 0;
  for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(k.args.command || ''); }
}
const TOTAL = sum(corpus, (s) => sum(s.msgs, (m) => m.cost || 0));
const CALLS = sum(corpus, (s) => s.msgs.length);
const AVG = TOTAL / CALLS;
const clean = (p) => (p || '').replace(/\\/g, '/').replace(/^[A-Za-z]:\//, '').replace(/^(\.\/)+/, '').toLowerCase();
const nm = (cmd) => (cmd || '').replace(/^(?:cd [^&;]+ && )+/, '').replace(/\s+/g, ' ').trim();
const KEYED = new Set(['read', 'grep', 'find', 'glob', 'web_search']);
function keyOf(repo, k) {
  if (k.tool === 'read') return `${repo}|read|${clean(k.args.path)}`;
  if (k.tool === 'bash') return `${repo}|bash|${nm(k.args.command)}`;
  if (k.tool === 'grep') return `${repo}|grep|${k.args.pattern || ''}|${clean(k.args.path)}`;
  if (KEYED.has(k.tool)) return `${repo}|${k.tool}|${clean(k.args.path || '')}`;
  return null;
}
const CHURN = /^(vcs:(status|log|diff|show|rev-parse|branch)|test:run|build:run|lint:run|pkg:install|fs:list|other:(git|docker|sleep|cargo|npm))/;

const first = new Map();
let n = 0, ownUsd = 0, carryUsd = 0;
for (const s of corpus) for (const m of s.msgs) for (const k of m.calls) {
  const key = keyOf(s.repo, k);
  if (!key) continue;
  if (!first.has(key)) { first.set(key, 1); continue; }
  if (k.isError) continue;
  if (k.tool === 'bash' && CHURN.test(k.intent)) continue;
  n++; ownUsd += m.cost || 0;
  carryUsd += tok(k.resultChars) * (m.inr || 0) + tok(k.resultChars) * Math.max(0, s.msgs.length - m.idx - 1) * (m.cr || 0);
}
console.log(`stable keyed repeats: ${n} calls`);
console.log(`  own call        $${ownUsd.toFixed(3)} = ${(100 * ownUsd / TOTAL).toFixed(2)}%`);
console.log(`  payload carry   $${carryUsd.toFixed(3)} = ${(100 * carryUsd / TOTAL).toFixed(2)}%`);
console.log(`  combined        $${(ownUsd + carryUsd).toFixed(3)} = ${(100 * (ownUsd + carryUsd) / TOTAL).toFixed(2)}% of $${TOTAL.toFixed(2)}`);
console.log(`  marginal call $${(1000 * AVG).toFixed(3)}m; 5% gate = ${(0.05 * TOTAL / AVG).toFixed(0)} avoided calls`);
