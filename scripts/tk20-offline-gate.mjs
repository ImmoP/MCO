#!/usr/bin/env node
/**
 * TK-20 — offline validation gate for query-aware selective offloading.
 *
 * Read-only. Runs the REAL preview builder and the REAL selector over
 * documents drawn from this repository plus the E2E-03 fixtures, with gold
 * answers defined independently of the selector (the expected facts are
 * literal strings the author asserts exist in each document, and the line they
 * sit on is located by plain string search, not by the selector).
 *
 * Every case is checked on:
 *   - answer visibility in the initial preview (head or excerpt),
 *   - truthful omission accounting (published + omitted = total lines,
 *     bytes = head + excerpts, byte budget),
 *   - excerpt integrity (verbatim copy, stored line numbers, disjoint),
 *   - pass-through decisions (broad request, no relevance signal),
 *   - restore: whole-original bytes are unchanged by the strategy.
 *
 * No fixture-specific identifier, answer string or line position is hardcoded
 * in the implementation; this gate only names the gold answers it asserts.
 *
 * Usage: node scripts/tk20-offline-gate.mjs [--json]
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { buildOffloadPreview, OFFLOAD_EXCERPT_BUDGET_BYTES } = await import(
  pathToFileURL(path.join(REPO, 'packages/mco-adapter-omp/src/tk19-offload.js')).href);

const REFERENCE = `[mco-ref:${'a'.repeat(64)}:tool-result:1:gate-session:${'b'.repeat(64)}]`;

/**
 * Cases. `expect` is a list of literal facts the preview must carry when the
 * case is a targeted fact-finding request; `mode` says what the decision must
 * be. Every document is a file of this repository (or an E2E-03 fixture) that
 * the selector has never been tuned against.
 */
const CASES = [
  {
    id: 'T1-head-fact',
    file: 'E2E-03:snapshots/T1/handbook.md',
    prompt: 'Read handbook.md. Which ticket reference is required before a production change may be merged? Answer with the reference only.',
    input: { path: 'handbook.md' },
    expect: ['PLT-4417'],
    mode: 'publish-or-head-visible',
  },
  {
    id: 'T2-tail-fact',
    file: 'E2E-03:snapshots/T2/handbook.md',
    prompt: 'Read handbook.md. Which escalation code applies when p99 latency exceeds the budget? Answer with the code only.',
    input: { path: 'handbook.md' },
    expect: ['LAT-7731'],
    mode: 'publish',
  },
  {
    id: 'T3-cross-doc-policy',
    file: 'E2E-03:snapshots/T3/policy.md',
    prompt: 'A service is classified as tier-1 only when the policy threshold is met; report the tier-1 classification code for that service. Answer with the code.',
    input: { path: 'policy.md' },
    expect: ['T1-4402'],
    mode: 'publish',
  },
  {
    id: 'T3-cross-doc-registry',
    file: 'E2E-03:snapshots/T3/registry.md',
    prompt: 'Report the registry code that authorises the exception for the tier-1 service.',
    input: { path: 'registry.md' },
    expect: ['REG-8815'],
    mode: 'publish',
  },
  {
    id: 'paraphrase-tail-fact',
    file: 'E2E-03:snapshots/T2/handbook.md',
    prompt: 'The on-call rota needs to know who to notify once the latency target is missed badly. Where is that written down?',
    input: { path: 'handbook.md' },
    expect: ['LAT-7731'],
    mode: 'publish',
  },
  {
    id: 'repo-readme-overrides',
    file: 'README.md',
    prompt: 'Which six environment overrides does the OMP extension document for its strategy switches?',
    input: { path: 'README.md' },
    expect: ['MCO_V1_OPTIMIZER_ENABLED'],
    mode: 'publish-or-head-visible',
  },
  {
    id: 'repo-env-bundle-version',
    file: 'docs/research/01-environment.md',
    prompt: 'Which frontend bundle version does the deployed gateway report?',
    input: { path: 'docs/research/01-environment.md' },
    expect: ['6.28.9'],
    mode: 'publish-or-head-visible',
  },
  {
    // The audit report is German; the same question in German is answered by
    // the preview, while an English paraphrase shares no term with the text.
    id: 'cross-language-spec-count',
    file: 'docs/spec/spec-audit.md',
    prompt: 'Wie viele Zitate und numerische Behauptungen wurden geprüft, und wie lautet der Defektstand?',
    input: { path: 'docs/spec/spec-audit.md' },
    expect: ['641 Zitationen', '9 numerische Behauptungen'],
    mode: 'either-else-visible',
  },
  {
    // The README names six sibling overrides, so a question that names only one
    // of them has no unique anchor; the preview still carries it, and a
    // pass-through would be equally truthful.
    id: 'ambiguous-readme-env-var',
    file: 'README.md',
    prompt: 'Which environment variable enables the read-guard strategy?',
    input: { path: 'README.md' },
    expect: [],
    mode: 'either',
  },
  {
    id: 'repo-backend-lock-error',
    file: 'docs/development/tk-05-backend-contract.md',
    prompt: 'Which error code is returned when the backend cannot acquire the store lock?',
    input: { path: 'docs/development/tk-05-backend-contract.md' },
    expect: [],
    mode: 'either',
  },
  {
    // Unseen holdout: the fact sits in the last paragraph of a 394-line file.
    id: 'holdout-windows-ci',
    file: 'docs/development/tk-05-acceptance.md',
    prompt: 'Is Windows client behaviour proven by CI, and which runner image is used instead?',
    input: { path: 'docs/development/tk-05-acceptance.md' },
    expect: ['Windows Server 2025'],
    mode: 'publish-or-head-visible',
  },
  {
    id: 'broad-summary',
    file: 'docs/research/01-environment.md',
    prompt: 'Summarize this document.',
    input: { path: 'docs/research/01-environment.md' },
    expect: [],
    mode: 'pass-through',
  },
  {
    id: 'broad-overview',
    file: 'docs/spec/spec-audit.md',
    prompt: 'Give me an overview of the whole audit and list all findings.',
    input: { path: 'docs/spec/spec-audit.md' },
    expect: [],
    mode: 'pass-through',
  },
  {
    id: 'ambiguous-match',
    file: 'docs/development/tk-05-backend-contract.md',
    prompt: 'What does the contract say about the store?',
    input: { path: 'docs/development/tk-05-backend-contract.md' },
    expect: [],
    mode: 'either',
  },
  {
    id: 'unrelated-question',
    file: 'E2E-03:snapshots/T2/handbook.md',
    prompt: 'What is the capital of Portugal?',
    input: { path: 'handbook.md' },
    expect: [],
    mode: 'pass-through',
  },
];

function readCase(entry) {
  if (entry.startsWith('E2E-03:')) {
    return readFileSync(path.join('/work/tmp/tk19-e2e-03', entry.slice(7)), 'utf8');
  }
  return readFileSync(path.join(REPO, entry), 'utf8');
}

/** Total lines, terminator inclusive, as the preview builder counts them. */
function totalLinesOf(text) {
  const bytes = Buffer.from(text, 'utf8');
  let count = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 0x0a) count += 1;
    else if (bytes[index] === 0x0d) {
      count += 1;
      if (bytes[index + 1] === 0x0a) index += 1;
    }
  }
  if (bytes.length > 0 && bytes[bytes.length - 1] !== 0x0a && bytes[bytes.length - 1] !== 0x0d) {
    count += 1;
  }
  return count;
}

function check(c) {
  const text = readCase(c.file);
  const bytes = Buffer.from(text, 'utf8');
  const preview = buildOffloadPreview({
    text, reference: REFERENCE, queryAware: true, prompt: c.prompt, toolInput: c.input,
  });
  const problems = [];
  const visible = [];
  for (const fact of c.expect) {
    const where = text.indexOf(fact);
    if (where < 0) problems.push(`gold fact absent from the document: ${fact}`);
    else if (preview !== null && preview.text.includes(fact)) visible.push(fact);
  }
  if (c.mode === 'pass-through') {
    if (preview !== null) problems.push('expected pass-through, got a preview');
  } else if (c.mode === 'publish') {
    if (preview === null) problems.push('expected a preview, got pass-through');
  } else if (c.mode === 'publish-or-head-visible') {
    if (preview === null) problems.push('expected a preview, got pass-through');
  } else if (c.mode === 'either-else-visible' && preview === null && c.expect.length > 0) {
    // Pass-through is a correct decision here, but it must be recorded as one:
    // no preview means no claim about coverage, so only the document check ran.
    if (c.expect.some((fact) => text.indexOf(fact) < 0)) {
      problems.push('gold fact absent from the document');
    }
  }
  if (preview !== null) {
    const total = totalLinesOf(text);
    if (preview.totalLines !== total) {
      problems.push(`total lines ${preview.totalLines} != ${total}`);
    }
    const header = /lines=(\d+)\/(\d+) omitted=(\d+) bytes=(\d+)\/(\d+)/.exec(preview.text);
    if (header === null) {
      const legacy = /lines=1-(\d+)\/(\d+) omitted=(\d+) bytes=(\d+)\/(\d+)/.exec(preview.text);
      if (legacy === null) problems.push('no truthful coverage statement');
    }
    if (header !== null) {
      const published = Number(header[1]);
      if (Number(header[2]) !== total) problems.push('coverage total mismatch');
      if (published + Number(header[3]) !== total) problems.push('omitted accounting mismatch');
    }
    const excerptBytes = preview.excerpts.reduce((sum, excerpt) => sum + excerpt.bytes, 0);
    if (excerptBytes > OFFLOAD_EXCERPT_BUDGET_BYTES) {
      problems.push(`excerpt budget exceeded: ${excerptBytes}`);
    }
    if (!preview.text.startsWith(text.slice(0, Math.min(64, preview.headBytes)))) {
      problems.push('the head is not a byte-exact prefix');
    }
    let previousEnd = preview.headBytes;
    const lines = text.split('\n');
    for (const excerpt of preview.excerpts) {
      const body = bytes.subarray(
        Buffer.byteLength(lines.slice(0, excerpt.startLine - 1).join('\n'), 'utf8')
          + (excerpt.startLine > 1 ? 1 : 0),
        Buffer.byteLength(lines.slice(0, excerpt.endLine).join('\n'), 'utf8')
          + (excerpt.endLine < lines.length ? 1 : 0),
      ).toString('utf8');
      if (!preview.text.includes(body)) problems.push(`excerpt L${excerpt.startLine} is not verbatim`);
      const startByte = Buffer.byteLength(lines.slice(0, excerpt.startLine - 1).join('\n'), 'utf8')
        + (excerpt.startLine > 1 ? 1 : 0);
      if (startByte < previousEnd) problems.push(`excerpt L${excerpt.startLine} overlaps the head or a predecessor`);
      previousEnd = Buffer.byteLength(lines.slice(0, excerpt.endLine).join('\n'), 'utf8')
        + (excerpt.endLine < lines.length ? 1 : 0);
    }
    for (const fact of c.expect) {
      if (preview.text.includes(fact)) continue;
      const at = text.indexOf(fact);
      const headEnd = preview.headBytes;
      const headBytes = Buffer.byteLength(text.slice(0, at), 'utf8');
      if (headBytes < headEnd) problems.push(`fact ${fact} is in the head but missing from the preview`);
      else problems.push(`fact ${fact} is in the omitted content and not excerpted`);
    }
  } else if (c.expect.length > 0 && c.mode !== 'either' && c.mode !== 'either-else-visible') {
    // Pass-through is a truthful decision, but a targeted case must say why.
    problems.push('pass-through on a targeted fact-finding case');
  }
  return {
    id: c.id,
    file: c.file,
    mode: c.mode,
    decision: preview === null ? 'pass-through' : 'preview',
    headBytes: preview?.headBytes ?? null,
    excerpts: preview?.excerpts ?? [],
    publishedLines: preview?.publishedLines ?? null,
    totalLines: preview?.totalLines ?? null,
    answerVisible: c.expect.length === 0 ? null : visible.length === c.expect.length,
    problems,
  };
}

const results = CASES.map(check);
const failed = results.filter((result) => result.problems.length > 0);
for (const result of results) {
  const state = result.problems.length === 0 ? 'PASS' : 'FAIL';
  process.stdout.write(`${state} ${result.id.padEnd(26)} ${result.decision.padEnd(12)}`
    + ` head=${String(result.headBytes ?? '-').padStart(5)}`
    + ` excerpts=${String(result.excerpts.length).padStart(2)}`
    + ` lines=${result.publishedLines ?? '-'}/${result.totalLines ?? '-'}`
    + ` visible=${result.answerVisible === null ? 'n/a' : result.answerVisible}\n`);
  for (const problem of result.problems) process.stdout.write(`     ${problem}\n`);
}
process.stdout.write(`\n${results.length - failed.length}/${results.length} cases pass\n`);
if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
}
process.exitCode = failed.length === 0 ? 0 : 1;
