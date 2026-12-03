import { readFileSync, writeFileSync } from 'node:fs';

const sessions = JSON.parse(readFileSync('sessions.json', 'utf8')).sessions;
const catalogLine = readFileSync('catalog/wire.jsonl', 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l)).find((r) => r.perTool.length > 0);
const PER_TOOL_BYTES = Object.fromEntries(catalogLine.perTool.map((t) => [t.name, t.bytes]));
const REPORT_ISSUE_BYTES = 421;
const SCHEMA_BYTES = catalogLine.toolsBytes + REPORT_ISSUE_BYTES;
const SCHEMA_TOKENS = 6039;              // journal contextSnapshot.toolSchemaTokens, 19.4.1
const BPT = SCHEMA_BYTES / SCHEMA_TOKENS;
const tok = (bytes) => Math.round(bytes / BPT);
const MANDATORY = ['read', 'bash', 'edit', 'write'];

const tools = [...Object.keys(PER_TOOL_BYTES)];
const is19 = (s) => s.runtime.startsWith('19.');

// ---- per-tool table ----------------------------------------------------------
const perTool = {};
for (const t of tools) perTool[t] = { tool: t, bytes: PER_TOOL_BYTES[t], tokens: tok(PER_TOOL_BYTES[t]), sessions: 0, calls: 0, repos: new Set(), s19: 0, calls19: 0 };
for (const s of sessions) {
  for (const [t, n] of Object.entries(s.used)) {
    if (!perTool[t]) continue;
    perTool[t].sessions++; perTool[t].calls += n; perTool[t].repos.add(s.repo);
    if (is19(s)) { perTool[t].s19++; perTool[t].calls19 += n; }
  }
}
const toolTable = Object.values(perTool)
  .map((t) => ({ ...t, repos: t.repos.size }))
  .sort((a, b) => b.sessions - a.sessions);

// ---- sessions used for cost accounting --------------------------------------
const costed = sessions.filter((s) => s.snapCalls > 0);
const costedCalls = costed.reduce((a, s) => a + s.calls, 0);
const costedCostUsd = costed.reduce((a, s) => a + s.costUsd, 0);
const allCalls = sessions.reduce((a, s) => a + s.calls, 0);
const allCostUsd = sessions.reduce((a, s) => a + s.costUsd, 0);

// effective paid price per prompt token, per session, from its own cost fields
function rateFor(s) {
  const promptTokens = (s.promptInput ?? 0) + (s.cacheRead ?? 0);
  const promptCost = (s.costInput ?? 0) + (s.costCacheRead ?? 0);
  return promptTokens > 0 ? promptCost / promptTokens : 0;
}
const schemaTokenCalls = costed.reduce((a, s) => a + s.schemaPerCall * s.calls, 0);
const schemaCostUsd = costed.reduce((a, s) => a + s.schemaPerCall * s.calls * rateFor(s), 0);

// ---- chronological per-repo holdout -----------------------------------------
function holdout(list, { minTrain = 3, frac = 0.6, minStreak = 1 } = {}) {
  const byRepo = {};
  for (const s of list) (byRepo[s.repo] ??= []).push(s);
  const rows = [];
  for (const [repo, all] of Object.entries(byRepo)) {
    const seq = [...all].sort((a, b) => String(a.first).localeCompare(String(b.first)));
    if (seq.length < minTrain + 1) continue;
    const cut = Math.max(minTrain, Math.floor(seq.length * frac));
    const train = seq.slice(0, cut), test = seq.slice(cut);
    // candidate = optional tool never used in ANY prior session of this repo
    const candidates = tools.filter((t) => !MANDATORY.includes(t) && train.every((s) => !(s.used[t])));
    const removedTokens = candidates.reduce((a, t) => a + tok(PER_TOOL_BYTES[t]), 0);
    let hitSessions = 0, hitCalls = 0, testCalls = 0, savedUsd = 0, savedTokens = 0;
    const hits = {};
    for (const s of test) {
      testCalls += s.calls;
      const used = candidates.filter((t) => s.used[t]);
      if (used.length) {
        hitSessions++;
        for (const t of used) { hits[t] = (hits[t] ?? 0) + 1; hitCalls += s.used[t]; }
      }
      if (s.snapCalls > 0) { savedTokens += removedTokens * s.calls; savedUsd += removedTokens * s.calls * rateFor(s); }
    }
    rows.push({
      repo, train: train.length, test: test.length, candidates, removedTokens,
      testCalls, hitSessions, hitCalls, hits,
      riskPct: +(100 * hitSessions / test.length).toFixed(1),
      savedTokens, savedUsd: +savedUsd.toFixed(4),
      savedPctOfSchema: +(100 * removedTokens / SCHEMA_TOKENS).toFixed(1),
    });
  }
  return rows;
}
const repoHoldoutAll = holdout(sessions);
const repoHoldout19 = holdout(sessions.filter(is19));

// ---- what a "never used here" rule costs per tool ---------------------------
const perToolHoldout = {};
for (const t of tools) {
  if (MANDATORY.includes(t)) continue;
  let trainSeen = 0, missedRepos = 0, missedTestSessions = 0, missedTestCalls = 0, testSessions = 0;
  const byRepo = {};
  for (const s of sessions) (byRepo[s.repo] ??= []).push(s);
  for (const [repo, all] of Object.entries(byRepo)) {
    const seq = [...all].sort((a, b) => String(a.first).localeCompare(String(b.first)));
    if (seq.length < 3) continue;
    const cut = Math.max(2, Math.floor(seq.length * 0.6));
    const train = seq.slice(0, cut), test = seq.slice(cut);
    if (train.some((s) => s.used[t])) { trainSeen++; continue; }
    if (!test.length) continue;
    missedRepos++;
    testSessions += test.length;
    missedTestSessions += test.filter((s) => s.used[t]).length;
    missedTestCalls += test.reduce((a, s) => a + (s.used[t] ?? 0), 0);
  }
  perToolHoldout[t] = { tool: t, tokens: tok(PER_TOOL_BYTES[t]), trainSeen, missedRepos, testSessions, missedTestSessions, missedTestCalls };
}

// ---- savings scenarios ------------------------------------------------------
function scenario(removed, label, list = costed) {
  const calls = list.reduce((a, s) => a + s.calls, 0);
  const tokens = removed * calls;
  const usd = list.reduce((a, s) => a + removed * s.calls * rateFor(s), 0);
  const totalTokens = list.reduce((a, s) => a + s.total, 0);
  return { label, removedTokensPerCall: removed, calls, tokensRemoved: tokens, pctOfPromptTokens: +(100 * tokens / totalTokens).toFixed(2), usd: +usd.toFixed(4) };
}
const neverUsedAnywhere = tools.filter((t) => !MANDATORY.includes(t) && perTool[t].sessions === 0);
const neverUsedAnywhereTokens = neverUsedAnywhere.reduce((a, t) => a + tok(PER_TOOL_BYTES[t]), 0);
const minimalPalette = ['read', 'bash', 'edit', 'write', 'grep', 'glob'];
const minimalTokens = tools.filter((t) => !minimalPalette.includes(t)).reduce((a, t) => a + tok(PER_TOOL_BYTES[t]), 0);
const scenarios = [
  scenario(neverUsedAnywhereTokens, `never used anywhere (${neverUsedAnywhere.join('+') || 'none'})`),
  scenario(tok(PER_TOOL_BYTES.eval), 'prune eval only'),
  scenario(tok(PER_TOOL_BYTES.task + PER_TOOL_BYTES.web_search), 'prune task+web_search'),
  scenario(tok(PER_TOOL_BYTES.eval + PER_TOOL_BYTES.task + PER_TOOL_BYTES.find + PER_TOOL_BYTES.web_search), 'prune eval+task+find+web_search'),
  scenario(minimalTokens, 'minimal 6-tool palette (read,bash,edit,write,grep,glob)'),
  scenario(SCHEMA_TOKENS - tok(PER_TOOL_BYTES.read + PER_TOOL_BYTES.bash + PER_TOOL_BYTES.edit + PER_TOOL_BYTES.write), 'absolute ceiling: work surface only'),
];

const out = {
  corpus: {
    sessions: sessions.length, calls: allCalls, costUsd: +allCostUsd.toFixed(4),
    sessions19: sessions.filter(is19).length, calls19: sessions.filter(is19).reduce((a, s) => a + s.calls, 0),
    costedSessions: costed.length, costedCalls, costedCostUsd: +costedCostUsd.toFixed(4),
    schemaBytes: SCHEMA_BYTES, schemaTokens: SCHEMA_TOKENS, bytesPerToken: +BPT.toFixed(2),
    schemaTokenCalls, schemaCostUsd: +schemaCostUsd.toFixed(4),
    schemaPctOfCostedCost: +(100 * schemaCostUsd / costedCostUsd).toFixed(2),
    schemaPctOfCostedTokens: +(100 * schemaTokenCalls / costed.reduce((a, s) => a + s.total, 0)).toFixed(2),
  },
  toolTable,
  perToolHoldout,
  repoHoldoutAll,
  repoHoldout19,
  scenarios,
};
writeFileSync('analysis.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify({ corpus: out.corpus, scenarios, repoHoldoutAll }, null, 1));
