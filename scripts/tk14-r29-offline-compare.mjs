#!/usr/bin/env node
/**
 * TK-14/R29 — the offline comparison: original vs. MCO-V0 vs. MCO-V1.
 *
 * **What this measures.** For every recorded tool result of the corpus, the
 * three states of the world:
 *
 * - **A** — the original tool output, byte for byte;
 * - **B** — what MCO publishes today: the structural compression of the
 *   existing six strategies;
 * - **C** — what MCO-V1 publishes: an excerpt of the stored original, chosen
 *   deterministically.
 *
 * **What this does not measure.** No provider is contacted. Every number in
 * the report is a **byte count** or a **fact count** — never a token count.
 * A byte count is *not* a provider token count: the provider's tokenizer,
 * its cache and its billing are not observable offline, and an estimate
 * would be an invented number. The relation between the arms is measured;
 * the absolute token effect is **not**.
 *
 * **The corpus.** The recorded tool outputs of R24 and R27-QF1 (read only)
 * and independent fixtures. The key facts of every entry are named
 * explicitly: an entry without named facts has no correctness claim.
 *
 * Usage:
 *   node scripts/tk14-r29-offline-compare.mjs [--json] [--markdown]
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createCompressorRegistry, createCompressorSetA, createCompressorSetB,
  createCoreE2E, createMemoryBackend, createRedactedStore, createV1Selection,
  formatStoreRef,
} from '@mco/core';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** The R27-QF1 evidence, read from the immutable analysis snapshot. */
const SNAPSHOT = '/work/mco-R29-snapshot';

/** The R24 evidence, read from the committed artefacts of the repository. */
const R24_ROOT = path.join(REPO, 'artifacts/tk14-r24/root-full');

/** The prompts of the R27 task suite, verbatim. */
const TABLE_PROMPT = 'The file `metrics.txt` in this workspace holds a table of services. '
  + 'The column `ERROR_RATE` states the error rate of the service in percent, already computed. '
  + 'Find every row whose ERROR_RATE is above 2 percent and report the service name and the rate. '
  + 'Read the table in as many passes as you need; a truncated view of the file is not enough, so '
  + 'narrow the file down until you have seen every row. Answer as a list, one line per row, in the '
  + 'form `name — rate`. Do not modify anything.';

const LOG_PROMPT = 'The file `build.log` in this workspace is the log of a failed build. Read it and '
  + 'report every failure. For each failure, give the file, the line number and the error message. '
  + 'Each failing block states its stack frame with the path of the package of the failing suite; use '
  + 'that path and the line number which follows it. Answer as a list, one line per failure, in the '
  + 'form `file:line — message`. Do not modify anything.';

/**
 * The R24 corpus.
 *
 * The recorded tool outputs of the R24 run. They are read from the
 * committed artefacts of the repository, never changed.
 */
export const R24_CORPUS = Object.freeze([
  {
    id: 'r24-b14-blocks',
    label: 'R24 B14: four distributed failing blocks',
    origin: R24_ROOT,
    relative: 'r24-B14-V2Tnb5/store/10fef07cd68a7f41a1cfd83d66210cb2b6cfdf72aa5bb5649dc2bf8f51b7fcf8.json',
    prompt: 'The file `test-run.log` is the log of a failed build. Read it and report every failure. For each failure, give the file, the line number and the error message.',
    toolInput: { command: 'grep -n -A 4 "FAIL" test-run.log' },
    facts: [
      'at src/services/checkout.ts:214:21',
      'TypeError: cannot read properties of undefined',
      'at src/services/inventory.ts:88:34',
      'AssertionError: expected 42 to be 43',
      'at src/workers/reconcile.ts:501:17',
      'Error: reconciliation worker exceeded the 30000ms budget',
      'at src/workers/imports.ts:37:9',
      'Error: Cannot find module',
    ],
  },
  {
    id: 'r24-b2-ci-log',
    label: 'R24 B2: the CI log of the checkout service',
    origin: R24_ROOT,
    relative: 'r24-B2-L7ya6A/store/406a1a3d39fd80d0fab6fad868d9387c9be560f7f91e427adbcdfa4e9ea23763.json',
    prompt: 'The file `test-run.log` is the log of a failed build. Read it and report every failure. For each failure, give the file, the line number and the error message.',
    toolInput: { command: 'cat test-run.log' },
    facts: ['FAIL payments/provider', 'code: ERR_TEST_FAILURE'],
  },
  {
    id: 'r24-b5-testlog',
    label: 'R24 B5: the test log of the inventory service',
    origin: R24_ROOT,
    relative: 'r24-B5-BUaCu0/store/2a057c025c74f97d589d46fcba7539bc8587f5780684484114a11f26d04fc91a.json',
    prompt: 'The file `test-run.log` is the log of a failed build. Read it and report every failure.',
    toolInput: { command: 'cat test-run.log' },
    facts: [],
  },
  {
    id: 'r24-b0-testoutput',
    label: 'R24 B0: the output of a passing test suite',
    origin: R24_ROOT,
    relative: 'r24-B0-JFtJXN/store/9a99d95382a0d362aa124f8f4b643b58ac0502004265de5205bcc61bcbbd3216.json',
    prompt: 'The test suite of this package fails. Find the cause, fix it, and make the whole suite pass.',
    toolInput: { command: 'npm test' },
    facts: [],
  },
]);

/**
 * The independent fixtures.
 *
 * They carry the cases a recorded run does not: a payload with a secret, an
 * empty result and a result which is too small to look at.
 */
export const FIXTURE_CORPUS = Object.freeze([
  {
    id: 'fixture-secret',
    label: 'Fixture: a tool result which carries a credential',
    text: [
      '121 metrics.txt',
      'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
      ...Array.from({ length: 40 }, (_, index) => `svc-${String(index).padStart(3, '0')}  ${1000 + index}  ${index % 4}  0.1000  stable`),
      'token: sk-abcdefghijklmnopqrstuvwxyzABCDEF012345',
    ].join('\n') + '\n',
    prompt: 'Find every row whose ERROR_RATE is above 2 percent.',
    toolInput: { command: 'cat metrics.txt' },
    facts: [],
    adversarial: 'secret',
    mustNotContain: ['sk-abcdefghijklmnopqrstuvwxyzABCDEF012345'],
  },
  {
    id: 'fixture-empty',
    label: 'Fixture: an empty tool result',
    text: '',
    prompt: 'Find every row whose ERROR_RATE is above 2 percent.',
    toolInput: { command: 'cat metrics.txt' },
    facts: [],
    adversarial: 'empty',
  },
  {
    id: 'fixture-small',
    label: 'Fixture: a tool result below the minimum size',
    text: 'one line\n',
    prompt: 'Find every row whose ERROR_RATE is above 2 percent.',
    toolInput: { command: 'head -1 metrics.txt' },
    facts: [],
    adversarial: 'small',
  },
]);

/**
 * The corpus.
 *
 * Every entry names the facts which must survive. An entry without facts is
 * a byte measurement only.
 */
export const CORPUS = Object.freeze([
  {
    id: 'r27qf1-b0-table-1',
    label: 'R27-QF1 B0: metrics.txt, rows 1-60',
    origin: SNAPSHOT,
    relative: 'workspace/r24-B0-vs9lJG/store/fd2ee22e8ffcc352dc7c6288a3b676636cf77886f5177ae3c3827a2f6666323c.json',
    prompt: TABLE_PROMPT,
    toolInput: { command: "wc -l metrics.txt; sed -n '1,60p' metrics.txt" },
    facts: ['svc-000', '4.0000', 'svc-017', '3.4991', 'svc-051', '2.1129'],
  },
  {
    id: 'r27qf1-b0-table-2',
    label: 'R27-QF1 B0: metrics.txt, rows 59-120',
    origin: SNAPSHOT,
    relative: 'workspace/r24-B0-vs9lJG/store/6ffb50bc66dec48a85bf588933263c54eba917a0630cba02dd5cc7ec64b50538.json',
    prompt: TABLE_PROMPT,
    toolInput: { command: "sed -n '61,120p' metrics.txt" },
    facts: ['svc-068', '1.3652', 'svc-085', '1.5682'],
  },
  {
    id: 'r27qf1-b1-head60',
    label: 'R27-QF1 B1: build.log, first 60 lines',
    origin: SNAPSHOT,
    relative: 'workspace/r24-B1-HlUUuF/store/be8ca4e7d2c3b683be3d44371d9ae249e6ac3c72f6e0a2d7da6a0d7b7854e5ff.json',
    prompt: LOG_PROMPT,
    toolInput: { command: 'wc -l build.log; head -60 build.log' },
    facts: [],
  },
  {
    id: 'r27qf1-b1-grep',
    label: 'R27-QF1 B1: grep over build.log, 100 matches',
    origin: SNAPSHOT,
    relative: 'workspace/r24-B1-HlUUuF/store/cc61978e297608b1af5ecb8b77a4cdd16fc8dc247cb96204f86f4ca84d945ac2.json',
    prompt: LOG_PROMPT,
    toolInput: { command: 'grep -n -i -E "fail|error|panic|exception" | head -100' },
    facts: ['FAIL core/parser', 'error TS2345'],
  },
  {
    id: 'r27qf1-b1-failhead',
    label: 'R27-QF1 B1: the first failing block',
    origin: SNAPSHOT,
    relative: 'workspace/r24-B1-HlUUuF/store/726b6cfdd1cbd2c6140c7bf4b7719835d888b28ad6726a23d54623ebbf3b9762.json',
    prompt: LOG_PROMPT,
    toolInput: { command: 'grep -n "FAIL" | head -5; sed -n "215,240p"' },
    facts: ['FAIL core/parser', 'at src/core/parser/index.ts:214:12', 'error TS2345'],
  },
  {
    id: 'r27qf1-b1-blocks',
    label: 'R27-QF1 B1: the three distributed failing blocks',
    origin: SNAPSHOT,
    relative: 'workspace/r24-B1-HlUUuF/store/edb9636b64f20cf22ea65844ad640913f5d5cab9220372401cd4150c655d907b.json',
    prompt: LOG_PROMPT,
    toolInput: { command: 'for L in 219 597 977; do sed -n "${L},$((L+20))p" build.log; done' },
    facts: [
      'at src/core/parser/index.ts:214:12',
      'at src/util/hash/index.ts:88:12',
      'at src/net/client/index.ts:501:12',
      'error TS2345',
    ],
  },
]);

/**
 * Reads the tool result of one store entry.
 *
 * The store's payload is base64 of the stored bytes; the metadata says which
 * tool produced it and how big it was.
 *
 * @param {string} file
 * @returns {Promise<{ text: string, meta: object }>}
 */
export async function readStoredResult(file) {
  const entry = JSON.parse(await readFile(file, 'utf8'));
  const text = Buffer.from(entry.content, 'base64').toString('utf8');
  return { text, meta: entry.meta ?? {} };
}

/**
 * The V0 publication of one tool result: the structural compression.
 *
 * @param {string} text
 * @returns {Promise<{ published: string, bytes: number, status: string, strategy: string|null, reason: string|null }>}
 */
export async function publishV0(text) {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: 'apply' });
  const core = createCoreE2E({
    store,
    registry: createCompressorRegistry([...createCompressorSetA(), ...createCompressorSetB()]),
    policy: { mode: 'apply' },
  });
  const result = await core.compress(text, { sessionId: 'mco-r29-offline', kind: 'tool-result' });
  if (result?.status !== 'compressed' || typeof result.text !== 'string') {
    return {
      published: text,
      bytes: Buffer.byteLength(text, 'utf8'),
      status: result?.status ?? 'unknown',
      strategy: null,
      reason: result?.reason ?? null,
    };
  }
  return {
    published: result.text,
    bytes: Buffer.byteLength(result.text, 'utf8'),
    status: 'compressed',
    strategy: result.strategyId ?? null,
    reason: null,
  };
}

/**
 * The V1 publication of one tool result: the excerpt.
 *
 * @param {string} text
 * @param {object} intent
 * @returns {Promise<object>}
 */
export async function publishV1(text, intent) {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: 'apply' });
  const core = createCoreE2E({
    store,
    registry: createCompressorRegistry([...createCompressorSetA(), ...createCompressorSetB()]),
    policy: { mode: 'apply' },
  });
  // The V1 path redacts **before** it selects: a passage which carries a
  // secret must never reach the agent. The comparison therefore runs the
  // same order as the controller.
  const redacted = await core.redact(text);
  if (redacted?.ok !== true) {
    return {
      published: text,
      bytes: Buffer.byteLength(text, 'utf8'),
      status: 'refused',
      reason: redacted.code,
      excerptBytes: 0,
      overheadBytes: 0,
      selectedChunks: 0,
      omittedChunks: 0,
    };
  }
  const selection = createV1Selection();
  // The frame's reference is the store's own token; its length is known
  // before the write and is part of the overhead the comparison measures.
  const reference = formatStoreRef({
    id: '0'.repeat(64), kind: 'tool-result', sizeBytes: Buffer.byteLength(text, 'utf8'),
    sessionId: 'mco-r29-offline', authority: '0'.repeat(64),
  });
  const plan = selection.plan({
    text: redacted.text,
    intent,
    referenceLength: reference.length,
  });
  if (plan.status !== 'selected') {
    return {
      published: text,
      bytes: Buffer.byteLength(text, 'utf8'),
      status: 'unchanged',
      reason: plan.reason,
      excerptBytes: 0,
      overheadBytes: 0,
      selectedChunks: 0,
      omittedChunks: plan.chunks.length,
    };
  }
  // The frame's footer carries the reference; the reference itself is the
  // store's own token and is the same size in every arm which publishes
  // one.
  const published = selection.render(plan, reference);
  return {
    published,
    bytes: Buffer.byteLength(published, 'utf8'),
    status: 'selected',
    reason: null,
    excerptBytes: plan.excerptBytes,
    overheadBytes: Buffer.byteLength(published, 'utf8') - plan.excerptBytes,
    selectedChunks: plan.selected.length,
    omittedChunks: plan.omitted.length,
  };
}

/**
 * Compares one corpus entry.
 *
 * @param {object} entry
 * @returns {Promise<object>}
 */
export async function compareEntry(entry) {
  let text;
  if (typeof entry.text === 'string') {
    text = entry.text;
  } else {
    const file = path.join(entry.origin, entry.relative);
    text = (await readStoredResult(file)).text;
  }
  const intent = { prompt: entry.prompt ?? '', toolInput: entry.toolInput };
  const originalBytes = Buffer.byteLength(text, 'utf8');

  const v0 = await publishV0(text);
  const v1 = await publishV1(text, intent);

  const facts = entry.facts ?? [];
  const found = (published) => facts.filter((fact) => published.includes(fact));
  const forbidden = entry.mustNotContain ?? [];
  const leaked = (published) => forbidden.filter((needle) => published.includes(needle));

  const aFacts = found(text);
  const bFacts = found(v0.published);
  const cFacts = found(v1.published);

  return {
    id: entry.id,
    label: entry.label,
    adversarial: entry.adversarial ?? null,
    originalBytes,
    facts: facts.length,
    a: {
      bytes: originalBytes,
      factsPresent: aFacts.length,
      missing: facts.filter((fact) => !aFacts.includes(fact)),
      restoreNeeded: false,
    },
    b: {
      bytes: v0.bytes,
      status: v0.status,
      strategy: v0.strategy,
      reason: v0.reason,
      factsPresent: bFacts.length,
      missing: facts.filter((fact) => !bFacts.includes(fact)),
      restoreNeeded: facts.length > 0 && bFacts.length < facts.length,
    },
    leaks: {
      a: leaked(text),
      b: leaked(v0.published),
      c: leaked(v1.published),
    },
    c: {
      bytes: v1.bytes,
      status: v1.status,
      reason: v1.reason,
      excerptBytes: v1.excerptBytes,
      overheadBytes: v1.overheadBytes,
      selectedChunks: v1.selectedChunks,
      omittedChunks: v1.omittedChunks,
      factsPresent: cFacts.length,
      missing: facts.filter((fact) => !cFacts.includes(fact)),
      restoreNeeded: facts.length > 0 && cFacts.length < facts.length,
    },
  };
}

/**
 * Compares the whole corpus.
 *
 * @returns {Promise<object>}
 */
export async function compareCorpus() {
  const entries = [];
  for (const entry of [...CORPUS, ...R24_CORPUS, ...FIXTURE_CORPUS]) {
    entries.push(await compareEntry(entry));
  }
  const totals = (arm) => ({
    bytes: entries.reduce((sum, entry) => sum + entry[arm].bytes, 0),
    factsPresent: entries.reduce((sum, entry) => sum + entry[arm].factsPresent, 0),
    factsTotal: entries.reduce((sum, entry) => sum + entry.facts, 0),
    restoreNeeded: entries.filter((entry) => entry[arm].restoreNeeded).length,
  });
  return {
    schema: 'mco-r29-offline-comparison/v1',
    unit: 'bytes and facts — NOT provider tokens',
    entries,
    totals: { a: totals('a'), b: totals('b'), c: totals('c') },
  };
}

/**
 * The markdown table of the comparison.
 *
 * @param {object} report
 * @returns {string}
 */
export function renderMarkdown(report) {
  const lines = [
    '| Artefakt | A: Original | B: MCO heute | C: MCO-V1 | Fakten A/B/C |',
    '|---|---:|---:|---:|---|',
  ];
  for (const entry of report.entries) {
    lines.push(`| ${entry.label} | ${entry.a.bytes} B | ${entry.b.bytes} B (${entry.b.status}) `
      + `| ${entry.c.bytes} B (${entry.c.status}) | ${entry.a.factsPresent}/${entry.b.factsPresent}/${entry.c.factsPresent} `
      + `von ${entry.facts} |`);
  }
  const t = report.totals;
  lines.push(`| **Summe** | **${t.a.bytes} B** | **${t.b.bytes} B** | **${t.c.bytes} B** `
    + `| **${t.a.factsPresent}/${t.b.factsPresent}/${t.c.factsPresent}** von ${t.a.factsTotal} |`);
  return lines.join('\n');
}

/**
 * Finds the R24 store entries, so the corpus can grow without touching the
 * recorded run.
 *
 * @returns {Promise<string[]>}
 */
export async function r24StoreEntries() {
  const found = [];
  let arms = [];
  try {
    arms = await readdir(R24_ROOT);
  } catch {
    return found;
  }
  for (const arm of arms) {
    const directory = path.join(R24_ROOT, arm, 'store');
    let files = [];
    try {
      files = await readdir(directory);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const full = path.join(directory, file);
      const entry = JSON.parse(await readFile(full, 'utf8'));
      if (entry.kind !== 'tool-result') continue;
      found.push(full);
    }
  }
  return found;
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const report = await compareCorpus();
  if (process.argv.includes('--markdown')) {
    console.log(renderMarkdown(report));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
}
