import { readFileSync, writeFileSync } from 'node:fs';

const sessions = JSON.parse(readFileSync('sessions.json', 'utf8')).sessions;
const cat = readFileSync('catalog/wire.jsonl', 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l)).find((r) => r.perTool.length > 0);
const PER_TOOL = Object.fromEntries(cat.perTool.map((t) => [t.name, t.bytes]));
const SCHEMA_BYTES = cat.toolsBytes + 421;       // + report_issue (always registered)
const SCHEMA_TOKENS = 6039;                      // journal contextSnapshot.toolSchemaTokens, 19.4.1
const BPT = SCHEMA_BYTES / SCHEMA_TOKENS;
const tok = (b) => Math.round(b / BPT);
const MANDATORY = ['read', 'bash', 'edit', 'write'];
const is19 = (s) => s.runtime.startsWith('19.');
const priced = sessions.filter((s) => s.costUsd > 0.0005);
const sum = (l, f) => l.reduce((a, s) => a + f(s), 0);

// measured palette effect on one request (catalog/*.json from the live 19.4.1)
const MEASURED = {
  full: { tools: 21136, system: 13933 },
  read_bash: { tools: 5630, system: 10185 },
  six: { tools: 9469, system: 10489 },
  seven_toggle_off: { tools: 15868, system: 12858 },
};

const toolTable = [];
const seen = {};
for (const s of sessions) for (const [t, n] of Object.entries(s.used)) {
  seen[t] ??= { sessions: 0, calls: 0, repos: new Set(), s19: 0 };
  seen[t].sessions++; seen[t].calls += n; seen[t].repos.add(s.repo);
  if (is19(s)) seen[t].s19++;
}
for (const t of Object.keys(PER_TOOL)) {
  const v = seen[t] ?? { sessions: 0, calls: 0, repos: new Set(), s19: 0 };
  toolTable.push({
    tool: t, schemaBytes: PER_TOOL[t], schemaTokens: tok(PER_TOOL[t]),
    sessionsUsed: v.sessions, calls: v.calls, repos: v.repos.size, sessions19: v.s19,
    sessionsPct: +(100 * v.sessions / sessions.length).toFixed(1),
    mandatory: MANDATORY.includes(t),
  });
}
toolTable.sort((a, b) => b.sessionsUsed - a.sessionsUsed);

// fixed-overhead arithmetic on priced sessions (their own usage/cost fields)
const promptTokens = sum(priced, (s) => (s.promptInput ?? 0) + (s.cacheRead ?? 0));
const promptCost = sum(priced, (s) => (s.costInput ?? 0) + (s.costCacheRead ?? 0));
const calls = sum(priced, (s) => s.calls);
const spend = sum(priced, (s) => s.costUsd);
const cacheShare = promptTokens ? sum(priced, (s) => s.cacheRead) / promptTokens : 0;
const schemaTokenCalls = sum(priced, (s) => s.schemaPerCall * s.calls);
const effectiveRate = promptTokens ? promptCost / promptTokens : 0;
const schemaCost = schemaTokenCalls * effectiveRate;

// chronological per-repo holdout, two policies
function byRepoChrono(list) {
  const m = {};
  for (const s of list) (m[s.repo] ??= []).push(s);
  for (const v of Object.values(m)) v.sort((a, b) => String(a.first).localeCompare(String(b.first)));
  return m;
}
function holdout(list, { minTrain = 3, frac = 0.6, everProtects = false } = {}) {
  const rows = [];
  for (const [repo, seq] of Object.entries(byRepoChrono(list))) {
    if (seq.length < minTrain + 1) continue;
    const cut = Math.max(minTrain, Math.floor(seq.length * frac));
    const train = seq.slice(0, cut), test = seq.slice(cut);
    const candidates = Object.values(PER_TOOL).length && Object.keys(PER_TOOL).filter((t) =>
      !MANDATORY.includes(t)
      && train.every((s) => !(s.used[t]))                       // not used in this repo's train
      && !(everProtects && sessions.some((s) => s.used[t])));   // optional: ever-used anywhere protects
    const removed = candidates.reduce((a, t) => a + tok(PER_TOOL[t]), 0);
    const hits = {};
    let hitSessions = 0, hitCalls = 0, savedUsd = 0, savedTokens = 0, testCalls = 0;
    for (const s of test) {
      testCalls += s.calls;
      const usedHits = candidates.filter((t) => s.used[t]);
      if (usedHits.length) { hitSessions++; for (const t of usedHits) { hits[t] = (hits[t] ?? 0) + 1; hitCalls += s.used[t]; } }
      if (s.costUsd > 0) {
        const rate = ((s.costInput ?? 0) + (s.costCacheRead ?? 0)) / ((s.promptInput ?? 0) + (s.cacheRead ?? 0) || 1);
        savedUsd += removed * s.calls * rate;
      }
      savedTokens += removed * s.calls;
    }
    rows.push({
      repo, trainSessions: train.length, testSessions: test.length, testCalls,
      candidates, removedTokensPerCall: removed,
      hitSessions, hitCalls, hits,
      riskPctSessions: +(100 * hitSessions / test.length).toFixed(1),
      savedTokens, savedUsd: +savedUsd.toFixed(4),
    });
  }
  return rows;
}

const holdoutRepo = holdout(sessions);
const holdoutRepo19 = holdout(sessions.filter(is19), { minTrain: 2 });
const holdoutEverProtected = holdout(sessions, { everProtects: true });

// absolute ceiling: fixed minimal palette everywhere, on priced sessions only
function paletteCeiling(target) {
  const deltaTokens = Math.round(
    ((MEASURED.full.tools + MEASURED.full.system) - (target.tools + target.system)) / BPT);
  const tokens = deltaTokens * calls;
  return { deltaTokensPerCall: deltaTokens, tokens, usd: +(tokens * effectiveRate).toFixed(4),
    pctOfSpend: +(100 * tokens * effectiveRate / spend).toFixed(2) };
}
const ceilings = {
  schemaOnly: { tokensPerCall: SCHEMA_TOKENS, tokens: SCHEMA_TOKENS * calls,
    usd: +(SCHEMA_TOKENS * calls * effectiveRate).toFixed(4),
    pctOfSpend: +(100 * SCHEMA_TOKENS * calls * effectiveRate / spend).toFixed(2) },
  toReadBash: paletteCeiling(MEASURED.read_bash),
  toSix: paletteCeiling(MEASURED.six),
  toggleOffSeven: paletteCeiling(MEASURED.seven_toggle_off),
};

const out = {
  corpus: {
    sessions: sessions.length, calls: sum(sessions, (s) => s.calls),
    sessions19: sessions.filter(is19).length,
    calls19: sum(sessions.filter(is19), (s) => s.calls),
    pricedSessions: priced.length, pricedCalls: calls, spendUsd: +spend.toFixed(2),
    promptTokens, cacheSharePct: +(100 * cacheShare).toFixed(2),
    effectivePromptRateUsdPerMTok: +(effectiveRate * 1e6).toFixed(4),
    schemaTokensPerCall: SCHEMA_TOKENS, schemaBytesPerCall: SCHEMA_BYTES,
    bytesPerToken: +BPT.toFixed(2),
    schemaTokenCalls, schemaCostUsd: +schemaCost.toFixed(2),
    schemaPctOfPromptTokens: +(100 * schemaTokenCalls / promptTokens).toFixed(2),
    schemaPctOfSpend: +(100 * schemaCost / spend).toFixed(2),
  },
  measuredPalette: MEASURED,
  toolTable: toolTable.map((t) => ({ ...t, reposInTool: t.repos })),
  holdout: { repo: holdoutRepo, repo19: holdoutRepo19, everProtected: holdoutEverProtected },
  ceilings,
};
writeFileSync('final.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
