import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';

const corpus = JSON.parse(readFileSync('corpus2.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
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
const keyOf = (repo, k) => k.tool === 'read' ? `${repo}|read|${clean(k.args.path)}`
  : k.tool === 'bash' ? `${repo}|bash|${nm(k.args.command)}`
  : k.tool === 'grep' ? `${repo}|grep|${k.args.pattern || ''}|${clean(k.args.path)}`
  : KEYED.has(k.tool) ? `${repo}|${k.tool}|${clean(k.args.path || '')}` : null;
const CHURN = /^(vcs:(status|log|diff|show|rev-parse|branch)|test:run|build:run|lint:run|pkg:install|fs:list|other:(git|docker|sleep|cargo|npm))/;

// per-repo chronological holdout: 60/40, >=3 train sessions
let promoted = 0, testCalls = 0, testCost = 0, hits = 0, hitUsd = 0;
const per = [];
for (const repo of [...new Set(corpus.map((s) => s.repo))]) {
  const seq = corpus.filter((s) => s.repo === repo).sort((a, b) => a.first.localeCompare(b.first));
  if (seq.length < 4) continue;
  const cut = Math.max(3, Math.floor(seq.length * 0.6));
  const train = seq.slice(0, cut), test = seq.slice(cut);
  const seen = new Map();
  for (const s of train) for (const m of s.msgs) for (const k of m.calls) {
    if (k.isError) continue;
    if (k.tool === 'bash' && CHURN.test(k.intent)) continue;
    const key = keyOf(s.repo, k);
    if (!key) continue;
    (seen.get(key) ?? seen.set(key, new Set()).get(key)).add(s.file);
  }
  const policy = new Set([...seen].filter(([, v]) => v.size >= 3).map(([k]) => k));
  let rHit = 0, rUsd = 0;
  for (const s of test) {
    testCalls += s.msgs.length;
    testCost += sum(s.msgs, (m) => m.cost || 0);
    const done = new Set();
    for (const m of s.msgs) for (const k of m.calls) {
      const key = keyOf(s.repo, k);
      if (!key || done.has(key) || k.isError || !policy.has(key)) continue;
      done.add(key); rHit++; rUsd += m.cost || 0;
    }
  }
  promoted += policy.size; hits += rHit; hitUsd += rUsd;
  per.push({ repo, train: train.length, test: test.length, skills: policy.size, hits: rHit, usd: rUsd });
}
console.log(`per-repo holdout: ${promoted} facts promoted, ${hits} test repeats, $${hitUsd.toFixed(3)} = ${(100 * hitUsd / testCost).toFixed(2)}% of test spend $${testCost.toFixed(2)}`);
for (const r of per.sort((a, b) => b.usd - a.usd)) if (r.skills)
  console.log(`  ${r.repo.replace(/--/g, '').slice(0, 24).padEnd(24)} train ${String(r.train).padStart(2)} test ${String(r.test).padStart(2)} facts ${String(r.skills).padStart(3)} hits ${String(r.hits).padStart(3)} $${r.usd.toFixed(3)}`);
console.log(`\n5% gate in these terms: $${(0.05 * testCost).toFixed(2)} = ${(0.05 * testCost / AVG).toFixed(0)} avoided calls; measured ${hits}`);
