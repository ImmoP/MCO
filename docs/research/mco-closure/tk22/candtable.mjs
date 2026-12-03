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
const flat = (s) => s.msgs.flatMap((m) => m.calls);

// per-repo chronological split, facts from train only
const splits = {};
for (const repo of new Set(corpus.map((s) => s.repo))) {
  const seq = corpus.filter((s) => s.repo === repo).sort((a, b) => a.first.localeCompare(b.first));
  if (seq.length < 4) continue;
  const cut = Math.max(3, Math.floor(seq.length * 0.6));
  splits[repo] = { train: seq.slice(0, cut), test: seq.slice(cut) };
}

const cands = [];
for (const [repo, { train, test }] of Object.entries(splits)) {
  const ev = (pred, name) => {
    const ss = new Set();
    let n = 0;
    for (const s of train) for (const k of flat(s)) if (pred(k)) { ss.add(s.file); n++; }
    return { ss: ss.size, n };
  };
  // test fires + whether a discovery probe preceded the productive work
  const fire = (pred) => {
    let f = 0, probeFirst = 0;
    for (const s of test) {
      const fs = flat(s);
      if (!fs.some(pred)) continue;
      f++;
      const lead = fs.findIndex((k) => !(k.tool === 'read' || k.tool === 'grep' || k.tool === 'glob' || k.tool === 'find' || (k.tool === 'bash' && /^(fs:(list|read|search)|vcs:)/.test(k.intent))));
      if (lead > 0) probeFirst++;
    }
    return { f, probeFirst, n: test.length };
  };
  const mk = (id, claim, pred, minEv) => {
    const e = ev(pred, id);
    if (e.ss < minEv) return;
    const f = fire(pred);
    if (!f.f) return;
    cands.push({ id, repo, claim, trainSessions: e.ss, trainCalls: e.n, testFires: f.f, testSessions: f.n, probeFirst: f.probeFirst });
  };
  const testCmd = (() => {
    const c = {};
    for (const s of train) for (const k of flat(s)) {
      if (k.tool !== 'bash' || k.intent !== 'test:run' || k.isError) continue;
      const f = (k.args.command || '').replace(/^(?:cd [^&;]+ && )+/, '').split(/\s+/).slice(0, 3).join(' ');
      c[f] = (c[f] || 0) + 1;
    }
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  })();
  if (testCmd && testCmd[1] >= 4) {
    const pred = (k) => k.tool === 'bash' && k.intent === 'test:run' && !k.isError;
    mk('T1', `tests: \`${testCmd[0]}\``, pred, 4);
  }
  const guard = (() => {
    const c = {};
    for (const s of train) for (const k of flat(s)) {
      if (k.tool !== 'bash' || k.isError) continue;
      const mm = (k.args.command || '').match(/\b(npm run [\w:-]+)/);
      if (mm) c[mm[1]] = (c[mm[1]] || 0) + 1;
    }
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  })();
  if (guard && guard[1] >= 8) mk('T2', `check: \`${guard[0]}\``, (k) => (k.args.command || '').includes(guard[0]), 8);
  const docs = (() => {
    const c = {};
    for (const s of train) for (const k of flat(s)) {
      if (k.tool !== 'read' || k.isError || !k.args.path) continue;
      const mm = clean(k.args.path).match(/(?:^|\/)(docs?\/[\w-]+)\//);
      if (mm) c[mm[1]] = (c[mm[1]] || 0) + 1;
    }
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  })();
  if (docs && docs[1] >= 8) mk('T3', `notes: \`${docs[0]}/\``, (k) => k.tool === 'read' && clean(k.args.path).includes(docs[0]), 8);
  mk('T4', 'orientation: `package.json`', (k) => k.tool === 'read' && /package\.json$/.test(clean(k.args.path)), 4);
  mk('T5', 'orientation: `context.md`', (k) => k.tool === 'read' && /context\.md$/.test(clean(k.args.path)), 4);
}

// selection uses TRAIN evidence only; test columns are evaluation, not ranking input
const top = cands.sort((a, b) => (b.trainCalls - a.trainCalls) || (b.trainSessions - a.trainSessions)).slice(0, 10);
console.log('# | repo | claim | train sess/calls | test fires | fires with a leading probe | est $ (1 call each)');
let gross = 0;
for (const c of top) {
  const usd = c.probeFirst * AVG;
  gross += usd;
  console.log(`${c.id} | ${c.repo.replace(/--/g, '').slice(0, 22)} | ${c.claim.padEnd(34)} | ${String(c.trainSessions).padStart(2)}/${String(c.trainCalls).padStart(3)} | ${String(c.testFires).padStart(2)}/${c.testSessions} | ${String(c.probeFirst).padStart(2)} | $${usd.toFixed(4)}`);
}
console.log(`\ngross from leading-probe firings: $${gross.toFixed(4)} = ${(100 * gross / TOTAL).toFixed(2)}% of corpus spend`);
console.log(`marginal call $${(1000 * AVG).toFixed(3)}m`);
