import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(homedir(), '.omp', 'agent', 'sessions');
const sessions = [];
for (const dir of readdirSync(root)) {
  const full = join(root, dir);
  let names; try { names = readdirSync(full); } catch { continue; }
  for (const f of names) {
    if (!f.endsWith('.jsonl')) continue;
    const p = join(full, f);
    let text; try { text = readFileSync(p, 'utf8'); } catch { continue; }
    const used = new Map();          // toolName -> count
    let calls = 0, promptTokens = 0, schemaSum = 0, nonMsg = 0, total = 0, output = 0;
    let cacheRead = 0, inputTokens = 0, first = null, last = null, model = null, costUsd = 0;
    let costInput = 0, costCacheRead = 0, costOutput = 0, runtime = new Set(), snapCalls = 0, prompts = 0;
    const models = new Set();
    for (const line of text.split('\n')) {
      if (!line) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.type === 'session') { first = r.timestamp ?? first; }
      if (r.type === 'message' && r.message?.role === 'user') prompts++;
      if (r.type === 'message' && r.message?.role === 'assistant') {
        calls++;
        const u = r.message.usage ?? {};
        promptTokens += u.input ?? 0;
        cacheRead += u.cacheRead ?? 0;
        output += u.output ?? 0;
        costUsd += u.cost?.total ?? 0;
        costInput += u.cost?.input ?? 0;
        costCacheRead += u.cost?.cacheRead ?? 0;
        costOutput += u.cost?.output ?? 0;
        if (r.runtime?.version) runtime.add(r.runtime.version);
        total += u.totalTokens ?? ((u.input ?? 0) + (u.cacheRead ?? 0) + (u.output ?? 0));
        if (u.totalTokens) promptTokens += 0;
        const cs = r.message.contextSnapshot;
        if (cs) { schemaSum += cs.toolSchemaTokens ?? 0; nonMsg += cs.nonMessageTokens ?? 0; snapCalls++; }
        if (r.message.model) models.add(r.message.model);
        last = r.timestamp ?? last;
      }
      if (r.type === 'custom' && r.customType === 'tool_execution_start') {
        const n = r.data?.toolName;
        if (n) used.set(n, (used.get(n) ?? 0) + 1);
      }
    }
    if (calls === 0) continue;
    // Exclude journals this study itself is writing: they would make the corpus move.
    if (String(first) >= '2026-12-03') continue;
    sessions.push({
      repo: dir, file: f, first, last, calls, models: [...models],
      used: Object.fromEntries([...used].sort((a, b) => b[1] - a[1])),
      usedCount: used.size,
      schemaSum, schemaPerCall: calls ? Math.round(schemaSum / calls) : 0,
      promptInput: promptTokens, cacheRead, output, total, costUsd,
      costInput, costCacheRead, costOutput, snapCalls, prompts,
      runtime: [...runtime].sort().join(','),
    });
  }
}
sessions.sort((a, b) => String(a.first).localeCompare(String(b.first)));
const out = { generatedAt: new Date().toISOString(), count: sessions.length, sessions };
console.log(JSON.stringify(out, null, 1));
