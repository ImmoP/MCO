import { readFileSync, writeFileSync } from 'node:fs';
const sessions = JSON.parse(readFileSync('sessions.json', 'utf8')).sessions;
const cat = readFileSync('catalog/wire.jsonl', 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l)).find((r) => r.perTool.length > 0);
const B = Object.fromEntries(cat.perTool.map((t) => [t.name, t.bytes]));
const TOK = (b) => Math.round(b / ((cat.toolsBytes + 421) / 6039));
const MAND = ['read', 'bash', 'edit', 'write'];
const is19 = (s) => s.runtime.startsWith('19.');
const byRepo = {};
for (const s of sessions) (byRepo[s.repo] ??= []).push(s);
for (const v of Object.values(byRepo)) v.sort((a, b) => String(a.first).localeCompare(String(b.first)));

function run({ minTrainSessions, minTrainPrompts, frac, list = sessions }) {
  const rows = [];
  const groups = {};
  for (const s of list) (groups[s.repo] ??= []).push(s);
  for (const [repo, seqAll] of Object.entries(groups)) {
    const seq = [...seqAll].sort((a, b) => String(a.first).localeCompare(String(b.first)));
    if (seq.length < minTrainSessions + 1) continue;
    const cut = Math.max(minTrainSessions, Math.floor(seq.length * frac));
    const train = seq.slice(0, cut), test = seq.slice(cut);
    const trainPrompts = train.reduce((a, s) => a + (s.prompts ?? 0), 0);
    if (train.length < minTrainSessions || trainPrompts < minTrainPrompts) continue;
    // TokenEconomizer evidence: never used in this repo's history
    const cand = Object.keys(B).filter((t) => !MAND.includes(t) && train.every((s) => !s.used[t]));
    const removed = cand.reduce((a, t) => a + TOK(B[t]), 0);
    const hits = {}; let hitS = 0, hitC = 0, saved = 0;
    for (const s of test) {
      const h = cand.filter((t) => s.used[t]);
      if (h.length) { hitS++; for (const t of h) { hits[t] = (hits[t] ?? 0) + 1; hitC += s.used[t]; } }
      if (s.costUsd > 0) {
        const rate = ((s.costInput ?? 0) + (s.costCacheRead ?? 0)) / (((s.promptInput ?? 0) + (s.cacheRead ?? 0)) || 1);
        saved += removed * s.calls * rate;
      }
    }
    rows.push({ repo, train: train.length, trainPrompts, test: test.length, removed, hitS, hitC, hits, savedUsd: +saved.toFixed(4),
      risk: +(100 * hitS / test.length).toFixed(1) });
  }
  return rows;
}

const variants = {
  teEvidence_all: run({ minTrainSessions: 2, minTrainPrompts: 10, frac: 0.6 }),
  teEvidence_19: run({ minTrainSessions: 2, minTrainPrompts: 10, frac: 0.6, list: sessions.filter(is19) }),
  strict5x2_all: run({ minTrainSessions: 5, minTrainPrompts: 50, frac: 0.6 }),
};

// mid-session invalidation break-even
const priced = sessions.filter((s) => s.costUsd > 0);
const avgPrefixTokens = priced.reduce((a, s) => a + (s.calls ? s.schemaPerCall : 0), 0) / (priced.length || 1);
const P = { input: 0.15 / 1e6, cacheRead: 0.003 / 1e6 };
const removedScenario = 3241; // minimal 6-tool palette
const invalidateCost = 12618 * P.input;              // nonMessageTokens re-billed once at input price
const savePerCall = removedScenario * P.cacheRead;
const callsToPayBack = invalidateCost / savePerCall;
const sessionStartSaveFor = (calls) => removedScenario * calls * P.cacheRead;

const out = { variants, invalidation: {
  invalidateCostUsd: +invalidateCost.toFixed(6), savePerCallUsd: +savePerCall.toFixed(6),
  callsToPayBack: Math.round(callsToPayBack),
  savedAt20Calls: +sessionStartSaveFor(20).toFixed(6),
  savedAt100Calls: +sessionStartSaveFor(100).toFixed(6),
  note: 'prefix re-billed at input price once; savings accrue at cacheRead price',
}};
writeFileSync('evidence.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
