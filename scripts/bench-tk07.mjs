#!/usr/bin/env node
/**
 * TK-07 offline efficiency benchmark — **no network, no provider, no runtime
 * dependency**.
 *
 * Sources: `docs/development/tk-07-implementation.md § Benchmark`,
 * `docs/spec/mco-mvp-spec.md §10.5.4` (Q1–Q3), `§10.5.5` (aggregation),
 * `docs/spec/mco-mvp-spec.md §5.3`–`§5.6`, Issue #20 comment 6805561277,
 * `docs/development/tk-07-token-measurement-runbook.md`.
 *
 * **What it measures.** For every frozen fixture it runs the **real** TK-06
 * orchestration over the **real** TK-05 store seam (in-memory backend, the
 * production redactor attached), so the number it reports is the byte length of
 * the text an agent would actually receive: summary markers, omission markers
 * and the **complete** `[mco-ref:…]` placeholder included. Nothing is
 * subtracted, normalised or re-rendered for the report.
 *
 * **Two byte numbers per group, never one ambiguous one** (review finding 1):
 *
 * - `measuredOutputBytes` / `measuredDeltaBytes` are the **raw observed** bytes
 *   of `result.text` for every fixture. They stay auditable even when a quality
 *   gate failed.
 * - `creditedDeltaBytes` is the **quality-adjusted accepted saving**: a fixture
 *   that failed Q1/Q2/Q3 is kept in the denominator (`n` unchanged) but
 *   contributes **exactly zero** credited bytes. Any quality failure makes the
 *   whole benchmark fail: `process.exitCode` becomes 1.
 *
 * **A failed gate never publishes its payload** (review finding 4). Q1 failing
 * means protected content is missing or a secret survived; Q3 failing means the
 * candidate dropped content. The standard `.json`/`.md` reports are committed to
 * the repository, so they carry **no candidate text at all**: a rejected
 * candidate is described by its failing gates, stable gate codes, diagnostic
 * code, byte size and content hashes. Raw text is written only by an explicit
 * `--debug-payloads <dir>` run, and only into a directory a `.gitignore` rule
 * already covers — the run fails closed otherwise.
 *
 * **What it refuses to invent.**
 *
 * - A bypass or a failed quality gate stays in the denominator with **zero**
 *   *credited* saving.
 * - `bytes` are exact UTF-8 lengths and SHA-256 hashes of the real strings.
 * - `tokens` are reported **only** when a versioned, explicitly identified
 *   local tokenizer was requested and validated. An explicitly requested but
 *   unusable tokenizer is fail-closed (review finding 3): the run reports
 *   `available: false` with a static reason, writes **no** measurement payload
 *   and exits nonzero. With no request, every token field is `null`. No
 *   heuristic token estimate is ever produced.
 *
 * **Determinism and token spread.** The store issues a random opaque authority,
 * so the reference token differs between runs. `--repeat N` proves that status,
 * byte counts and the placeholder-normalised output hash are stable. Token
 * counts are **not** claimed to be identical: two 64-hex authorities of equal
 * byte length can encode to a different number of BPE tokens, so the report
 * carries token totals **per repeat** plus median/min/max, labelled with that
 * variance source.
 *
 * Usage:
 *   node scripts/bench-tk07.mjs                # human summary
 *   node scripts/bench-tk07.mjs --json <file>  # machine-readable report
 *   node scripts/bench-tk07.mjs --markdown <f> # Markdown tables
 *   node scripts/bench-tk07.mjs --debug-payloads <ignored-dir>  # local raw dump
 *   node scripts/bench-tk07.mjs --repeat 5     # determinism + token spread
 */

import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import nodePath from 'node:path';
import os from 'node:os';

import {
  byteLengthOf,
  containsSecret,
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA,
  createMemoryBackend,
  createRedactedStore,
  formatStoreRef,
} from '@mco/core';
import { ansiSgrView } from '../packages/mco-core/src/compression/ansi-sgr.js';
import { lineVerdict } from '../packages/mco-core/src/compression/strategies/line-rules.js';
import { splitDelimitedRow } from '../packages/mco-core/src/compression/strategies/tabular-config.js';
import { classifyTk09Q2 } from './tk09-q2-evidence.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const fixtureRoot = nodePath.join(repoRoot, 'fixtures', 'tk07');
const SESSION = 'bench-session';
const BENCH_POLICY = Object.freeze({
  enabled: true,
  mode: 'apply',
  minBytes: 0,
  minimumConfidence: 0.5,
  allowedReversibility: Object.freeze(['L', 'R']),
  compressorIds: null,
  protectedPatterns: Object.freeze([]),
});

/**
 * A tokenizer that was requested and then rejected. The message is static: a
 * module path may name a file whose contents must never be echoed, so only the
 * fact of the failure is reported.
 */
export class TokenizerError extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'TokenizerError';
    this.reason = reason;
  }
}

const sha256 = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

/**
 * Rejects a claimed encoder that does not return token ids. The runbook requires
 * a real `encode(text)` probe on a known string: a shape check alone would let a
 * module that returns a character offset, a string or `undefined` pass as a
 * tokenizer and silently produce a fake token count.
 */
export function assertTokenIds(value, label) {
  if (!Array.isArray(value)) {
    throw new TokenizerError(`${label}: encode() did not return an array`);
  }
  for (const id of value) {
    if (!Number.isSafeInteger(id) || id < 0) {
      throw new TokenizerError(`${label}: encode() returned a value that is not a token id`);
    }
  }
  return value;
}

/**
 * The tokenizer contract: `{ id, version, encode(text) -> number[] }`, loaded
 * from `MCO_BENCH_TOKENIZER` (module specifier or path).
 *
 * Three distinct outcomes, because they have three distinct fixes:
 *
 * - **not requested** → `available: false`, no token figure, byte-only run may
 *   succeed;
 * - **requested and valid** → `available: true` after a real encode probe;
 * - **requested and unusable** (unloadable, wrong shape, non-token output) →
 *   `requested: true, available: false` plus a static reason, and the caller
 *   **must** fail closed.
 *
 * A relative path resolves against the **caller's** cwd, not against this
 * script, so `node scripts/bench.mjs` and an absolute invocation load the same
 * file.
 */
export async function loadTokenizer(specifier = process.env.MCO_BENCH_TOKENIZER) {
  if (specifier === undefined || specifier === null || specifier.length === 0) {
    return {
      requested: false,
      available: false,
      id: null,
      version: null,
      encoding: null,
      probe: null,
      reason: 'no approved local tokenizer requested; installing one is a separate dependency decision',
      encode: null,
    };
  }
  const target = specifier.startsWith('.') || nodePath.isAbsolute(specifier)
    ? pathToFileURL(nodePath.resolve(specifier)).href
    : specifier;

  let module;
  try {
    module = await import(target);
  } catch {
    return {
      requested: true,
      available: false,
      id: null,
      version: null,
      encoding: null,
      probe: null,
      reason: 'MCO_BENCH_TOKENIZER could not be loaded',
      encode: null,
    };
  }
  if (
    typeof module.encode !== 'function'
    || typeof module.id !== 'string'
    || typeof module.version !== 'string'
  ) {
    return {
      requested: true,
      available: false,
      id: null,
      version: null,
      encoding: null,
      probe: null,
      reason: 'MCO_BENCH_TOKENIZER must export { id, version, encode(text) -> number[] }',
      encode: null,
    };
  }
  let probe;
  try {
    // A known non-empty string: an encoder that returns `[]` for real text is
    // not a tokenizer, and an empty probe would not detect that.
    probe = assertTokenIds(module.encode('hello world'), 'probe').length;
  } catch (error) {
    return {
      requested: true,
      available: false,
      id: null,
      version: null,
      encoding: null,
      probe: null,
      reason: error instanceof TokenizerError ? error.reason : 'MCO_BENCH_TOKENIZER threw during the probe',
      encode: null,
    };
  }
  if (probe === 0) {
    return {
      requested: true,
      available: false,
      id: null,
      version: null,
      encoding: null,
      probe: null,
      reason: 'MCO_BENCH_TOKENIZER returned no tokens for a non-empty probe',
      encode: null,
    };
  }
  return {
    requested: true,
    available: true,
    id: module.id,
    version: module.version,
    encoding: typeof module.encoding === 'string' ? module.encoding : null,
    probe,
    reason: null,
    encode: module.encode,
  };
}

/**
 * Counts tokens with the declared encoder. There is no `null` fallback here: a
 * validated tokenizer that fails mid-run must abort the measurement instead of
 * reporting a partial sum as a total.
 */
export function tokenCount(tokenizer, text) {
  if (!tokenizer.available) return null;
  const encoded = assertTokenIds(tokenizer.encode(text), `encode(${text.length} chars)`);
  return encoded.length;
}

/**
 * Replaces the opaque authority in a canonical reference token with a fixed
 * sentinel, so an output hash can be compared across runs. The authority is
 * opaque by contract (§5.3), so this is a comparison aid, not a rewrite of the
 * measured text — the measured byte and token counts use the real token.
 */
export function normalisePlaceholder(text) {
  return text.replace(/\[mco-ref:([0-9a-f]{64}:[^:\]]+:\d+:[^:\]]+):[0-9a-f]{64}\]/g, '[mco-ref:$1:AUTHORITY]');
}

/**
 * The §6 protected line shapes that must survive a transform.
 *
 * **This is the production classifier, not a copy of it.** The gate used to
 * re-implement a smaller subset of §6 here, which made a whole class of defect
 * invisible: a line the strategy protects but the gate does not is absent from
 * the expected set, so a candidate that deleted it still passed Q1 and was
 * credited with the saving. Measured divergences before this change include
 * `panic:`, `Caused by:`, `tool_call_id`, `BUILD FAILED`, `--- FAIL:`,
 * `file(line,col): error CSxxxx` and every commit id.
 *
 * A second, hand-maintained copy of a closed rule set is the artefact that
 * drifted; importing the one definition removes the failure mode instead of
 * documenting it. The returned strings are still the **prefix-stripped**
 * original line, because that is the form a candidate's output is compared
 * against.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function protectedLinesOf(text) {
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.length === 0) continue;
    if (lineVerdict(line).protected) {
      lines.push(line.replace(/^\s*#\d+ /, '').replace(/^\s*\d{4}-\d{2}-\d{2}T\S+\s+/, ''));
    }
  }
  return lines;
}

/**
 * Q1 — protected-content integrity (§10.5.4, review finding 2).
 *
 * The expected set is `protectedLinesOf(persistedText)`: the **persisted,
 * redacted** original. That is the form §10.5.4 names, and it is the only form
 * a candidate can be held to. Deriving the set from the raw input and then
 * dropping every line the redactor changed (the previous behaviour) made a
 * protected line that redaction had rewritten unverifiable: a faulty candidate
 * could omit the redacted line and still pass.
 *
 * The second clause of Q1 is also checked: the compressed text must not contain
 * a secret value.
 *
 * **Line retention only applies to class R.** A class-L result is a different
 * *rendering* of the same content — minifying a JSON array merges every line by
 * definition — so "the protected line is still present as a line" is not a
 * property an L candidate can satisfy, and asking it was a gate that could only
 * fail. Q2 is the stronger statement for L: `decode(output) === persisted`.
 * The secret clause still runs for every class, because §6.6 is unconditional.
 *
 * @param {string} persistedText
 * @param {string} outputText
 * @param {string} status
 * @param {'L'|'R'} [reversibility] the class the result claims
 */
export function gateProtected(persistedText, outputText, status, reversibility) {
  if (status !== 'compressed') {
    return { id: 'Q1', pass: true, code: null, note: 'bypass returns the original byte-for-byte' };
  }
  if (typeof persistedText !== 'string') {
    return {
      id: 'Q1',
      pass: false,
      code: 'NO_PERSISTED_ORIGINAL',
      note: 'no persisted original to check protected retention against',
    };
  }
  const expected = reversibility === 'L' ? [] : protectedLinesOf(persistedText);
  // §6.5 protects the **`file:line` reference as an element**, not the
  // whole line it sits in. A compressor which legitimately shortens the
  // *rest* of a line — the search compressor condensing a match payload,
  // for example — still satisfies §6.5 as long as the reference itself is
  // byte-exact and in the same order. Checking the whole line there would
  // be a gate that could only fail, and would reject a candidate which
  // broke no rule.
  //
  // The element check therefore runs **in addition** to the line check:
  // every protected line which is not present verbatim must have its
  // `file:line[:col]` reference present verbatim.
  //
  // **The element check is an assignment check, not a membership check.**
  // "The reference occurs somewhere in the output" is not what §6.5
  // protects. A membership test admits three defects that the rule
  // forbids:
  //
  // - **order**: two references swapped still both occur, so a
  //   reordering of the hits would pass;
  // - **count**: a hit that was dropped, or one that was duplicated,
  //   still leaves the reference present, so the *number* of occurrences
  //   is unchecked — and the number is the quantity a search result is
  //   read for;
  // - **identity**: `src/a.ts:10` is a prefix of `src/a.ts:10:5`, so a
  //   plain substring test accepts a *different* reference.
  //
  // The corrected check therefore compares the **ordered list of
  // references** of the protected lines against the ordered list of
  // references in the output: same length, same element at every
  // position, byte for byte.
  const missing = expected.filter((line) => !outputText.includes(line));
  const missingElements = [];
  for (const line of missing) {
    const references = pathReferencesOf(line);
    if (references.length === 0) {
      // A protected line without a path reference — a stack frame's
      // exception type, a test failure's message — must survive verbatim.
      missingElements.push(line);
      continue;
    }
    // The line did not survive verbatim. Whether that is a legitimate
    // **condensation** or a plain **omission** depends on the reference:
    //
    // - the reference is present in the output ⇒ the compressor shortened
    //   the rest of the line and kept the reference. That is allowed, and
    //   the assignment check below decides whether the reference kept its
    //   path, line number, column, count and order.
    // - the reference is **absent** ⇒ the line was dropped, not condensed.
    //   §6.5 protects the reference as an element of the line; a line
    //   whose protected element is gone is not a shortened line.
    const present = references.some((reference) => outputText.includes(reference));
    if (!present) missingElements.push(line);
  }
  if (missingElements.length > 0) {
    return {
      id: 'Q1',
      pass: false,
      code: 'PROTECTED_LINE_MISSING',
      note: `${missingElements.length} protected line(s) of the persisted original are not present in the output`,
    };
  }

  // The **assignment** check over the path references.
  //
  // The reference list of the **persisted original** is the yardstick: the
  // output has to reproduce that list, in the same order, with the same
  // length and byte for byte. Comparing against a *subset* of the
  // protected lines would be off by the number of lines that happened to
  // survive verbatim — the output carries the references of those lines
  // too, so a subset comparison would report a count that never matches.
  //
  // The output's own reference list is therefore reduced to the references
  // that **correspond to a protected line**, so that a reference the
  // compressor legitimately introduced elsewhere (in a summary header, for
  // instance) cannot be counted as a protected one. A protected reference
  // is one the persisted original also carries.
  const expectedReferences = expected.flatMap((line) => pathReferencesOf(line));
  if (expectedReferences.length > 0) {
    const expectedSet = new Set(expectedReferences);
    const outputReferences = pathReferencesOf(outputText).filter((reference) => expectedSet.has(reference));
    if (outputReferences.length !== expectedReferences.length) {
      return {
        id: 'Q1',
        pass: false,
        code: 'PROTECTED_REFERENCE_COUNT_CHANGED',
        note: `the protected path references changed: ${expectedReferences.length} expected, ${outputReferences.length} in the output`,
      };
    }
    const moved = expectedReferences.filter((reference, index) => reference !== outputReferences[index]);
    if (moved.length > 0) {
      return {
        id: 'Q1',
        pass: false,
        code: 'PROTECTED_REFERENCE_MOVED',
        note: `${moved.length} protected path reference(s) changed or moved`,
      };
    }
  }
  const outputView = ansiSgrView(outputText);
  if (outputView === null
      || containsSecret(outputText)
      || (outputView !== outputText && containsSecret(outputView))) {
    return { id: 'Q1', pass: false, code: 'SECRET_IN_OUTPUT', note: 'the compressed output contains a secret value' };
  }
  return {
    id: 'Q1',
    pass: true,
    code: null,
    note: `${expected.length} protected line(s) of the persisted original retained`,
  };
}

/**
 * The `file:line[:col]` references a text carries (§6.5).
 *
 * The scan runs **line by line**, so a reference can never straddle a line
 * boundary, and the lookbehind keeps a reference which is part of a
 * longer token from being counted as a reference of its own. The result
 * is an **ordered list**, because the assignment of the references to
 * their positions is exactly what the gate has to check.
 *
 * @param {string} text
 * @returns {readonly string[]}
 */
export function pathReferencesOf(text) {
  const references = [];
  for (const line of text.split(/\r?\n/)) {
    const pattern = /(?<![A-Za-z0-9_./\\-])[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]+:\d+(?::\d+)?/g;
    for (const match of line.matchAll(pattern)) {
      references.push(match[0]);
    }
  }
  return references;
}

/** Q2 — class-conditional round trip: L decode, or R resolvable reference. */
export async function gateRoundTrip({ status, reason, reversibility, strategyId, originalText, persistedText, outputText, store, storeRef }) {
  if (status !== 'compressed') {
    // TC-F6: a safe fallback is still evidence that an attempted class-L
    // round trip failed. The output is unmodified, but the *product-quality*
    // result must not be greenwashed by the successful fallback.
    if (reason === 'MCO_COMPRESS_ROUNDTRIP_FAILED') {
      return { id: 'Q2', pass: false, code: 'ROUNDTRIP_REFUSED_BEFORE_PUBLISH',
        note: 'attempted lossless compression failed the byte-exact round trip' };
    }
    return { id: 'Q2', pass: true, code: null, note: 'bypass: the original is the answer' };
  }
  if (reversibility === 'L') {
    const strategy = createCompressorSetA().find((entry) => entry.id === strategyId);
    if (strategy === undefined || typeof strategy.decode !== 'function') {
      return { id: 'Q2', pass: false, code: 'L_WITHOUT_INVERSE', note: 'L result without an inverse' };
    }
    let decoded;
    try {
      decoded = strategy.decode(outputText);
    } catch {
      return { id: 'Q2', pass: false, code: 'DECODE_THREW', note: 'decode threw' };
    }
    const stored = await store.get(storeRef ?? { id: '', sessionId: '', authority: '' });
    const resolved = stored.ok ? new TextDecoder().decode(stored.content) : null;
    if (decoded !== persistedText) {
      return { id: 'Q2', pass: false, code: 'DECODE_MISMATCH', note: 'decode(output) !== persisted original' };
    }
    if (resolved !== null && resolved !== originalText && resolved !== persistedText) {
      return { id: 'Q2', pass: false, code: 'STORE_RESTORE_MISMATCH', note: 'store restore disagrees with the decoded form' };
    }
    return { id: 'Q2', pass: true, code: null, note: 'decode(output) === persisted original, byte-exact' };
  }
  const restored = await store.get(storeRef);
  if (!restored.ok) {
    const lostCode = ['L1', 'L2', 'L3', 'L4'].includes(restored?.lost?.code)
      ? restored.lost.code : null;
    return { id: 'Q2', pass: false, code: 'STORE_REF_UNRESOLVED',
      ...(lostCode === null ? {} : { lostCode }),
      note: 'store reference does not resolve' };
  }
  const resolved = new TextDecoder().decode(restored.content);
  if (resolved !== persistedText) {
    return { id: 'Q2', pass: false, code: 'STORE_RESTORE_DIFFERS', note: 'restored bytes differ from the persisted original' };
  }
  if (!outputText.includes(formatStoreRef(storeRef))) {
    return { id: 'Q2', pass: false, code: 'NO_REFERENCE_TOKEN', note: 'output carries no canonical reference token' };
  }
  return { id: 'Q2', pass: true, code: null, note: 'reference resolves to the persisted original' };
}

/**
 * Q3 — behaviour equivalence per fixture type, as decided in §10.5.4 and
 * Issue #10.
 */
export function gateBehaviour(type, inputText, outputText, status) {
  if (status !== 'compressed') {
    return { id: 'Q3', pass: true, code: null, note: 'bypass returns the original byte-for-byte' };
  }
  if (type === 'json-array') {
    let parseable = false;
    try {
      JSON.parse(outputText);
      parseable = true;
    } catch {
      parseable = false;
    }
    const ids = [...inputText.matchAll(/"id"\s*:\s*"?(\d+)"?/g)].map((match) => match[1]);
    const findable = ids.every((id) => outputText.includes(id));
    if (!parseable) {
      return { id: 'Q3', pass: false, code: 'NOT_JSON', note: 'the compressed form is not JSON-parseable' };
    }
    return {
      id: 'Q3',
      pass: findable,
      code: findable ? null : 'ELEMENT_ID_MISSING',
      note: findable ? 'parseable, every element findable' : 'an element id is missing',
    };
  }
  if (type === 'log-build') {
    // "A failure line" is §6.3's own rule, so the predicate is the production
    // one: `test-failure` in the strategy's verdict, or a line the view refuses
    // outright. Q3 stays a *different* question from Q1 (failure evidence vs.
    // the whole protected set), but it can no longer disagree with the
    // classifier about what a failure is.
    const failed = inputText.split(/\r?\n/).filter((line) => {
      if (ansiSgrView(line) === null) return true;
      return lineVerdict(line).rules.includes('test-failure');
    });
    const missing = failed.filter((line) => !outputText.includes(line));
    return {
      id: 'Q3',
      pass: missing.length === 0,
      code: missing.length === 0 ? null : 'FAILURE_LINE_ELIDED',
      note: missing.length === 0 ? 'every failure line still present and recognisable' : `${missing.length} failure line(s) elided`,
    };
  }
  if (type === 'diff') {
    const hunks = [...inputText.matchAll(/^@@ .*$/gm)].map((match) => match[0]);
    const missingHunks = hunks.filter((line) => !outputText.includes(line));
    const inputChanged = inputText.split('\n').filter((line) => /^[+-]/.test(line) && !line.startsWith('+++') && !line.startsWith('---'));
    const outputChanged = outputText.split('\n').filter((line) => /^[+-]/.test(line) && !line.startsWith('+++') && !line.startsWith('---'));
    const same = inputChanged.length === outputChanged.length
      && inputChanged.every((line, index) => line === outputChanged[index]);
    if (missingHunks.length > 0) {
      return { id: 'Q3', pass: false, code: 'HUNK_HEADER_CHANGED', note: `${missingHunks.length} hunk header(s) changed` };
    }
    return {
      id: 'Q3',
      pass: same,
      code: same ? null : 'CHANGED_LINES_DIFFER',
      note: same ? 'all hunk headers and every changed line unchanged' : 'changed lines differ',
    };
  }
  // TK-10 fixture types (Issue #23, §10.5.4): each type has a **fixed,
  // wired** assertion — never a model judgement, never a score.
  if (type === 'search') {
    // Every hit present, the **hit count unchanged**, and the line numbers
    // and file paths exact (§6.5). A vanished line is a quality defect
    // (K2), not a measurement error.
    const inputLocations = searchLocations(inputText);
    const outputLocations = searchLocations(outputText);
    if (inputLocations.length === 0) {
      return { id: 'Q3', pass: true, code: null, note: 'no search location to check' };
    }
    if (outputLocations.length !== inputLocations.length) {
      return {
        id: 'Q3',
        pass: false,
        code: 'HIT_COUNT_CHANGED',
        note: `the hit count changed: ${inputLocations.length} in, ${outputLocations.length} out`,
      };
    }
    const moved = inputLocations.filter((location, index) => location !== outputLocations[index]);
    if (moved.length > 0) {
      return {
        id: 'Q3',
        pass: false,
        code: 'HIT_LOCATION_CHANGED',
        note: `${moved.length} hit location(s) changed or moved`,
      };
    }
    return {
      id: 'Q3',
      pass: true,
      code: null,
      note: `${inputLocations.length} hit(s), count unchanged, every path and line number exact`,
    };
  }
  if (type === 'tabular-config') {
    // Every key present, value changes visible as changes, and the **key
    // order** of a machine-readable format preserved (§10.5.4 Q3).
    const inputKeys = configKeys(inputText);
    const outputKeys = configKeys(outputText);
    if (inputKeys.length === 0) {
      return { id: 'Q3', pass: true, code: null, note: 'no key to check' };
    }
    if (outputKeys.length !== inputKeys.length) {
      return {
        id: 'Q3',
        pass: false,
        code: 'KEY_COUNT_CHANGED',
        note: `the key count changed: ${inputKeys.length} in, ${outputKeys.length} out`,
      };
    }
    const changed = inputKeys.filter((key, index) => key !== outputKeys[index]);
    if (changed.length > 0) {
      return {
        id: 'Q3',
        pass: false,
        code: 'KEY_CHANGED',
        note: `${changed.length} key(s) changed or moved`,
      };
    }
    return {
      id: 'Q3',
      pass: true,
      code: null,
      note: `${inputKeys.length} key(s) present, order preserved`,
    };
  }
  if (type === 'dense-lines') {
    // **No line disappears silently**: every condensed region is marked,
    // and the marked line counts add up to the input (§10.5.4 Q3).
    const inputLines = inputText.split('\n').filter((line) => line.length > 0).length;
    const marked = [...outputText.matchAll(/\[mco-condensed: (\d+) lines:/g)]
      .map((match) => Number(match[1]));
    const kept = outputText.split('\n')
      .filter((line) => line.length > 0)
      .filter((line) => !line.startsWith('[mco-dense-summary:')
        && !line.startsWith('[mco-condensed:')
        && !line.startsWith('[mco-ref:')).length;
    const accounted = kept + marked.reduce((sum, count) => sum + count, 0);
    if (accounted !== inputLines) {
      return {
        id: 'Q3',
        pass: false,
        code: 'LINE_COUNT_UNACCOUNTED',
        note: `${inputLines} input line(s), ${accounted} accounted for`,
      };
    }
    return {
      id: 'Q3',
      pass: true,
      code: null,
      note: `${inputLines} line(s) accounted for; ${marked.length} condensed region(s), all marked`,
    };
  }
  return { id: 'Q3', pass: true, code: null, note: 'no type-specific assertion' };
}

/**
 * The `path:line[:column]` locations of a search result.
 *
 * The summary header and the reference token are **not** hits and are
 * excluded, so the count is the count of the hits.
 *
 * @param {string} text
 * @returns {readonly string[]}
 */
export function searchLocations(text) {
  const locations = [];
  for (const line of text.split('\n')) {
    if (line.length === 0) continue;
    if (line.startsWith('[mco-search-summary:')) continue;
    if (line.startsWith('[mco-ref:')) continue;
    const match = /^(.+?):(\d+)(?::(\d+))?(?::|$)/.exec(line);
    if (match === null) continue;
    locations.push(match[3] === undefined ? `${match[1]}:${match[2]}` : `${match[1]}:${match[2]}:${match[3]}`);
  }
  return locations;
}

/**
 * The keys of a tabular or config payload.
 *
 * For a **table** the key is the header row; for an **INI** block it is the
 * section header or the entry key. The order is what the assertion checks.
 *
 * A **table** is recognised by a consistent delimiter across its rows. A
 * text whose first line merely *looks* like a row — a grep result, whose
 * payload may contain a colon — is **not** a table, so it contributes no
 * keys at all rather than a wrong set.
 *
 * @param {string} text
 * @returns {readonly string[]}
 */
export function configKeys(text) {
  const keys = [];
  const lines = text.split('\n').filter((line) => line.length > 0);
  for (const line of lines) {
    if (line.startsWith('[mco-tabular-summary:') || line.startsWith('[mco-ref:')) continue;
    const section = /^\s*\[([^\]\r\n]+)\]\s*$/.exec(line);
    if (section !== null) {
      keys.push(`[${section[1]}]`);
      continue;
    }
    const entry = /^\s*([^=\r\n]+?)\s*=\s*(.*?)\s*$/.exec(line);
    if (entry !== null) {
      keys.push(entry[1]);
      continue;
    }
    keys.push(line);
  }
  // A table's keys are its **header cells**; a config block's keys are
  // every section and entry. The two are told apart by the shape of the
  // text: a table's rows share one delimiter, a config block's entries do
  // not.
  //
  // A header cell is compared by its **value** — the cell without its
  // alignment padding. The padding is exactly what the tabular compressor
  // removes, so comparing the padded text would make the gate reject the
  // very transform it is supposed to allow.
  if (keys.length > 1 && !keys.some((key) => key.includes('='))) {
    const commas = keys.map((key) => (key.match(/,/g) ?? []).length);
    const tabs = keys.map((key) => (key.match(/\t/g) ?? []).length);
    const uniformCommas = commas.every((count) => count === commas[0]) && commas[0] >= 1;
    const uniformTabs = tabs.every((count) => count === tabs[0]) && tabs[0] >= 1;
    if (uniformCommas || uniformTabs) {
      const delimiter = uniformCommas ? ',' : '\t';
      return splitDelimitedRow(keys[0], delimiter).map((cell) => cell.trim());
    }
  }
  return keys;
}

/** One measured fixture run, against a fresh store. */
export async function runFixture(entry, tokenizer, options = {}) {
  const root = options.root ?? fixtureRoot;
  const overrides = options.gateOverrides ?? {};
  const inputPath = nodePath.join(root, entry.path);
  const inputBuffer = await readFile(inputPath);
  const inputText = inputBuffer.toString('utf8');

  const store = createRedactedStore({
    mode: 'apply',
    backend: createMemoryBackend(),
    now: () => 1_700_000_000_000,
    timestamp: () => '2026-11-11T00:00:00.000Z',
  });
  let storeRef;
  let persistedText;
  const diagnostics = [];
  const gate = {
    async persist({ text, sessionId, kind }) {
      const ref = await store.put(text, { kind: kind ?? 'tool-result', sessionId });
      const restored = await store.get(ref);
      if (!restored.ok) return { ok: false };
      storeRef = ref;
      persistedText = new TextDecoder().decode(restored.content);
      return { ok: true, ref, persistedText };
    },
  };
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: BENCH_POLICY,
    persistence: gate,
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic.code),
  });

  const started = process.hrtime.bigint();
  const result = await core.compress(inputText, {
    sessionId: SESSION,
    toolHint: entry.toolHint,
    kind: 'tool-result',
    toolName: entry.toolHint === 'read' ? 'read' : 'bash',
    toolCallId: 'call_bench_0001',
  });
  const elapsedNs = Number(process.hrtime.bigint() - started);

  const outputText = result.text;
  const before = byteLengthOf(inputText);
  const after = byteLengthOf(outputText);

  const gates = [
    gateProtected(persistedText, outputText, result.status, result.reversibility),
    await gateRoundTrip({
      status: result.status,
      reason: result.reason,
      reversibility: result.reversibility,
      strategyId: result.strategyId,
      originalText: inputText,
      persistedText: persistedText ?? inputText,
      outputText,
      store,
      storeRef,
    }),
    gateBehaviour(entry.group, inputText, outputText, result.status),
  ];
  // A test seam for the failure path. Its only legal use is forcing a gate to
  // **fail**: an override that returns `pass: true` could turn a real failure
  // into a green benchmark, so it is refused outright rather than compared
  // against the real result (which would silently allow it on a passing gate).
  const quality = {};
  for (const gateResult of gates) {
    const override = overrides[gateResult.id];
    if (typeof override !== 'function') {
      quality[gateResult.id] = gateResult;
      continue;
    }
    const overridden = override(gateResult, { inputText, persistedText, outputText, status: result.status });
    if (overridden?.pass === true) {
      throw new TypeError(`benchmark gate override may not turn ${gateResult.id} into a pass`);
    }
    quality[gateResult.id] = overridden ?? gateResult;
  }
  const qualityPass = Object.values(quality).every((gateResult) => gateResult.pass);
  const tk09Q2Evidence = classifyTk09Q2({
    q2: quality.Q2,
    coreResult: result,
    storeStats: store.stats(),
  });

  const placeholder = result.storeRef === undefined ? null : formatStoreRef(result.storeRef);
  const inputTokens = tokenCount(tokenizer, inputText);
  const outputTokens = tokenCount(tokenizer, outputText);
  // The reference token is not free in tokens either: it is a 64-hex string and
  // a session id, which an BPE encoder spends real tokens on. Reported so the
  // overhead is visible per fixture instead of being inferred from bytes.
  const placeholderTokens = !tokenizer.available
    ? null
    : placeholder === null ? 0 : tokenCount(tokenizer, placeholder);
  // A failed gate is evidence about the **candidate**, not a licence to copy it
  // into a versioned file. Q1 failing can mean a secret survived redaction; Q3
  // failing can mean the candidate dropped a protected line and kept the rest.
  // So the report names the failure (codes, sizes, hashes) and the text goes
  // nowhere unless a caller asked for `--debug-payloads` in an ignored dir.
  const rejected = qualityPass ? undefined : {
    gateCodes: Object.entries(quality)
      .filter(([, gateResult]) => !gateResult.pass)
      .map(([gateId, gateResult]) => ({ gate: gateId, code: gateResult.code ?? 'UNCLASSIFIED', note: gateResult.note })),
    observedOutputBytes: after,
    observedOutputSha256: sha256(outputText),
    payloadWithheld: true,
  };

  return {
    path: entry.path,
    group: entry.group,
    toolHint: entry.toolHint,
    origin: entry.origin,
    inputBytes: before,
    inputSha256: sha256(inputText),
    status: result.status,
    strategyId: result.strategyId ?? null,
    reversibility: result.reversibility ?? null,
    reason: result.reason ?? null,
    diagnostics,
    // Raw observed result: always the literal `result.text` length.
    outputBytes: after,
    outputSha256: sha256(outputText),
    normalisedOutputSha256: sha256(normalisePlaceholder(outputText)),
    deltaBytes: before - after,
    ratio: before === 0 ? null : (before - after) / before,
    // Quality-adjusted accepted saving: a gate failure credits nothing.
    qualityPass,
    creditedDeltaBytes: qualityPass ? before - after : 0,
    placeholderOverheadBytes: placeholder === null ? 0 : byteLengthOf(placeholder),
    placeholderOverheadTokens: placeholderTokens,
    referenceResolved: quality.Q2.pass,
    quality,
    // K2 product-failure evidence is retained in the row, not dropped from
    // the denominator or relabelled an invalid measurement. Final validity
    // is deliberately deferred to the later TK-14 harness.
    ...(tk09Q2Evidence === null ? {} : { tk09Q2Evidence }),
    tokens: { input: inputTokens, output: outputTokens, delta: inputTokens === null ? null : inputTokens - outputTokens },
    creditedTokenDelta: inputTokens === null || !qualityPass ? (inputTokens === null ? null : 0) : inputTokens - outputTokens,
    elapsedNs,
    ...(rejected === undefined ? {} : { rejected }),
    ...(options.collectPayload === true && !qualityPass ? { untrustedOutput: outputText } : {}),
  };
}

/** Median of a numeric list, or null for an empty list. */
export function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted.length % 2 === 1
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
}

/**
 * Aggregates one group over **all** its fixtures.
 *
 * `n` never shrinks. `measuredOutputBytes`/`measuredDeltaBytes` are the raw
 * observed result for every fixture; `creditedDeltaBytes` counts only fixtures
 * that passed every gate, so a Q-fail contributes exactly zero accepted saving.
 */
export function aggregate(rows) {
  const compressed = rows.filter((row) => row.status === 'compressed');
  const accepted = rows.filter((row) => row.qualityPass);
  const inputBytes = rows.reduce((sum, row) => sum + row.inputBytes, 0);
  const measuredOutputBytes = rows.reduce((sum, row) => sum + row.outputBytes, 0);
  const measuredDeltaBytes = rows.reduce((sum, row) => sum + row.deltaBytes, 0);
  const creditedDeltaBytes = rows.reduce((sum, row) => sum + row.creditedDeltaBytes, 0);
  const deltas = rows.map((row) => row.deltaBytes);

  const tokenRows = rows.filter((row) => row.tokens.input !== null);
  const tokenInput = tokenRows.length === 0 ? null : tokenRows.reduce((sum, row) => sum + row.tokens.input, 0);
  const tokenOutput = tokenRows.length === 0 ? null : tokenRows.reduce((sum, row) => sum + row.tokens.output, 0);
  const creditedTokenDelta = tokenRows.length === 0
    ? null
    : rows.reduce((sum, row) => sum + (row.creditedTokenDelta ?? 0), 0);
  const tokenDeltas = tokenRows.map((row) => row.tokens.delta);
  const compressedTokenDeltas = tokenRows.filter((row) => row.status === 'compressed').map((row) => row.tokens.delta);
  // A fixture whose tokens did **not** fall is a measured miss, not a rounding
  // detail: it is counted and named instead of being averaged away.
  const noTokenGain = tokenRows.filter((row) => row.tokens.delta <= 0);
  const worstTokenRow = tokenRows.reduce(
    (worst, row) => (worst === null || row.tokens.delta < worst.tokens.delta ? row : worst),
    null,
  );
  const worstCompressedTokenRow = tokenRows
    .filter((row) => row.status === 'compressed')
    .reduce((worst, row) => (worst === null || row.tokens.delta < worst.tokens.delta ? row : worst), null);

  return {
    n: rows.length,
    compressed: compressed.length,
    bypassed: rows.length - compressed.length,
    qualityFailed: rows.length - accepted.length,
    inputBytes,
    measuredOutputBytes,
    measuredDeltaBytes,
    measuredRatio: inputBytes === 0 ? null : measuredDeltaBytes / inputBytes,
    creditedOutputBytes: inputBytes - creditedDeltaBytes,
    creditedDeltaBytes,
    creditedRatio: inputBytes === 0 ? null : creditedDeltaBytes / inputBytes,
    medianDeltaBytes: median(deltas),
    worstDeltaBytes: deltas.length === 0 ? null : Math.min(...deltas),
    bestDeltaBytes: deltas.length === 0 ? null : Math.max(...deltas),
    // A growth is reported as growth: the minimum delta over **compressed**
    // rows only, so a losing transform is visible even when the group averages
    // a saving.
    worstCompressedDeltaBytes: compressed.length === 0
      ? null
      : Math.min(...compressed.map((row) => row.deltaBytes)),
    placeholderOverheadBytes: rows.reduce((sum, row) => sum + row.placeholderOverheadBytes, 0),
    placeholderOverheadTokens: tokenRows.length === 0
      ? null
      : tokenRows.reduce((sum, row) => sum + row.placeholderOverheadTokens, 0),
    tokenInput,
    tokenOutput,
    tokenReduction: tokenInput === null ? null : tokenInput - tokenOutput,
    creditedTokenDelta,
    tokenReductionRatio: tokenInput === null || tokenInput === 0 ? null : (tokenInput - tokenOutput) / tokenInput,
    medianTokenDelta: median(tokenDeltas),
    worstTokenDelta: worstTokenRow === null ? null : worstTokenRow.tokens.delta,
    worstTokenPath: worstTokenRow === null ? null : worstTokenRow.path,
    worstCompressedTokenDelta: worstCompressedTokenRow === null ? null : worstCompressedTokenRow.tokens.delta,
    worstCompressedTokenPath: worstCompressedTokenRow === null ? null : worstCompressedTokenRow.path,
    // `<= 0` rather than `< 0`: a fixture whose token count did not move is a
    // zero-effect case, and §10.5.5's sign rule wants those named. The two
    // kinds are separated, because a bypass has a delta of 0 by definition
    // while a *compressed* fixture at 0 or below is a real measured miss.
    nonSavingTokenPaths: noTokenGain.map((row) => row.path),
    compressedNonSavingTokenPaths: noTokenGain
      .filter((row) => row.status === 'compressed')
      .map((row) => row.path),
    bypassTokenPaths: rows
      .filter((row) => row.tokens.input !== null && row.status !== 'compressed')
      .map((row) => row.path),
  };
}

/**
 * The commit the measurement belongs to, plus whether the tree was dirty when it
 * ran. A report whose `gitHead` was captured with uncommitted changes describes a
 * tree that no SHA names — recording `gitDirty` makes that visible instead of
 * letting a reader assume the SHA is exact.
 */
export async function gitState() {
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' });
    return { head, dirty: status.trim().length > 0 };
  } catch {
    return { head: null, dirty: null };
  }
}

/** Spread of one metric across repeats: median, minimum, maximum. */
function spread(values) {
  const present = values.filter((value) => value !== null);
  if (present.length === 0) return { median: null, min: null, max: null, values };
  return { median: median(present), min: Math.min(...present), max: Math.max(...present), values };
}

function markdown(report) {
  const lines = [];
  lines.push('# TK-07 offline benchmark — measured result', '');
  lines.push(`- Fixture set: \`${report.fixtureSetVersion}\` (${report.fixtures.length} fixtures, SHA-256 per fixture below)`);
  lines.push(`- Head: \`${report.environment.gitHead ?? 'unknown'}\`${report.environment.gitDirty === true
    ? ' (**working tree was dirty** — this SHA does not describe the measured tree exactly)'
    : report.environment.gitDirty === false ? ' (clean tree)' : ''}`);
  lines.push(`- Node ${report.environment.node} · ${report.environment.platform}/${report.environment.arch} · ${report.environment.osRelease}`);
  lines.push(`- Policy: \`${JSON.stringify(report.policy)}\``);
  lines.push(`- Tokenizer: ${report.tokenizer.available
    ? `\`${report.tokenizer.id}@${report.tokenizer.version}\`${report.tokenizer.encoding === null ? '' : ` (encoding \`${report.tokenizer.encoding}\`)`}`
    : `**unavailable** — ${report.tokenizer.reason}; token fields are \`null\`, not estimated`}`);
  lines.push('');
  lines.push('## Byte result per group (all fixtures in the denominator)', '');
  lines.push('`measured` = raw observed `result.text` bytes. `credited` = accepted saving: a fixture that');
  lines.push('failed Q1/Q2/Q3 keeps its bytes in `n` but contributes `0` credited bytes.');
  lines.push('');
  lines.push('| Group | N | compressed | bypass | Q-fail | input B | measured output B | measured Δ B | credited Δ B | credited Δ % | median Δ B | worst Δ B (compressed) | R placeholder B |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const byteRow = (group, label) => [
    label,
    group.n,
    group.compressed,
    group.bypassed,
    group.qualityFailed,
    group.inputBytes,
    group.measuredOutputBytes,
    group.measuredDeltaBytes,
    group.creditedDeltaBytes,
    group.creditedRatio === null ? '—' : `${(group.creditedRatio * 100).toFixed(2)} %`,
    group.medianDeltaBytes ?? '—',
    group.worstCompressedDeltaBytes ?? '—',
    group.placeholderOverheadBytes,
  ].join(' | ').replace(/^/, '| ').concat(' |');
  for (const group of report.groups) lines.push(byteRow(group, group.group));
  lines.push(byteRow(report.total, '**total**'));
  lines.push('');
  lines.push('## Token result', '');
  if (report.tokenizer.available) {
    lines.push('Counted on the **exact** returned strings, complete `[mco-ref:…]` text included. Bypasses and');
    lines.push('quality failures stay in the denominator; a quality failure credits zero token saving.');
    lines.push('');
    lines.push('| Group | N | input tokens | output tokens | measured Δ tokens | measured Δ % | credited Δ tokens | median row Δ | worst row Δ | worst compressed row Δ |'); 
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    const tokenRow = (group, label) => [
      label,
      group.n,
      group.tokenInput,
      group.tokenOutput,
      group.tokenReduction,
      group.tokenReductionRatio === null ? '—' : `${(group.tokenReductionRatio * 100).toFixed(2)} %`,
      group.creditedTokenDelta,
      group.medianTokenDelta ?? '—',
      group.worstTokenDelta ?? '—',
      group.worstCompressedTokenDelta ?? '—',
    ].join(' | ').replace(/^/, '| ').concat(' |');
    for (const group of report.groups) lines.push(tokenRow(group, group.group));
    lines.push(tokenRow(report.total, '**total**'));
    lines.push('');
    lines.push('### Worst and zero-effect cases (tokens)', '');
    lines.push(`- Worst row overall: \`${report.total.worstTokenPath ?? '—'}\` at ${report.total.worstTokenDelta ?? '—'} tokens.`);
    lines.push(`- Worst row among successful compressions: \`${report.total.worstCompressedTokenPath ?? '—'}\` at ${report.total.worstCompressedTokenDelta ?? '—'} tokens.`);
    lines.push(report.total.compressedNonSavingTokenPaths.length === 0
      ? '- Every compressed fixture reduced its token count.'
      : `- **Compressed fixtures whose token delta is ≤ 0** (a real measured miss; the byte saving did not survive tokenisation): ${report.total.compressedNonSavingTokenPaths.map((path) => `\`${path}\``).join(', ')}`);
    lines.push(`- Bypasses (delta 0 by definition, kept in the denominator): ${report.total.bypassTokenPaths.length === 0
      ? 'none'
      : report.total.bypassTokenPaths.map((path) => `\`${path}\``).join(', ')}`);
    lines.push('');
    lines.push('### Token spread over repeats', '');
    lines.push(report.tokenSpread.note);
    lines.push('');
    lines.push('| Repeat | input tokens | output tokens | Δ tokens |');
    lines.push('| --- | --- | --- | --- |');
    for (const run of report.tokenSpread.perRepeat) {
      lines.push(`| ${run.repeat} | ${run.total.tokenInput} | ${run.total.tokenOutput} | ${run.total.tokenReduction} |`);
    }
    const spreadTotal = report.tokenSpread.total;
    lines.push(`| **median** | ${spreadTotal.input.median} | ${spreadTotal.output.median} | ${spreadTotal.reduction.median} |`);
    lines.push(`| **min** | ${spreadTotal.input.min} | ${spreadTotal.output.min} | ${spreadTotal.reduction.min} |`);
    lines.push(`| **max** | ${spreadTotal.input.max} | ${spreadTotal.output.max} | ${spreadTotal.reduction.max} |`);
    lines.push('');
    lines.push('| Group | input tokens (median/min/max) | output tokens (median/min/max) | Δ tokens (median/min/max) |');
    lines.push('| --- | --- | --- | --- |');
    const spreadCell = (entry) => `${entry.median} / ${entry.min} / ${entry.max}`;
    for (const [group, entry] of Object.entries(report.tokenSpread.groups)) {
      lines.push(`| ${group} | ${spreadCell(entry.input)} | ${spreadCell(entry.output)} | ${spreadCell(entry.reduction)} |`);
    }
    lines.push(`| **total** | ${spreadCell(spreadTotal.input)} | ${spreadCell(spreadTotal.output)} | ${spreadCell(spreadTotal.reduction)} |`);
    lines.push('');
  } else {
    lines.push('`tokenCount: null`, `tokenReduction: unavailable`. No local, versioned tokenizer was requested,');
    lines.push('and installing one is a separate dependency decision. No character- or word-based estimate is');
    lines.push('reported in its place, and no byte saving is presented as a token or cost saving.');
    lines.push('');
  }
  lines.push('## Per fixture', '');
  const tokenAvailable = report.tokenizer.available;
  lines.push(tokenAvailable
    ? '| Fixture | status | strategy | class | input B | output B | Δ B | credited Δ B | input tok | output tok | Δ tok | ref tok | Q1 | Q2 | Q3 | placeholder B |'
    : '| Fixture | status | strategy | class | input B | output B | Δ B | credited Δ B | Q1 | Q2 | Q3 | placeholder B |');
  lines.push(tokenAvailable
    ? '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
    : '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const row of report.fixtures) {
    const bytes = [
      `\`${row.path}\``,
      row.status,
      row.strategyId ?? '—',
      row.reversibility ?? '—',
      row.inputBytes,
      row.outputBytes,
      row.deltaBytes,
      row.creditedDeltaBytes,
    ];
    const tokens = tokenAvailable
      ? [row.tokens.input, row.tokens.output, row.tokens.delta, row.placeholderOverheadTokens]
      : [];
    lines.push([...bytes, ...tokens,
      row.quality.Q1.pass ? 'pass' : 'FAIL',
      row.quality.Q2.pass ? 'pass' : 'FAIL',
      row.quality.Q3.pass ? 'pass' : 'FAIL',
      row.placeholderOverheadBytes,
    ].join(' | ').replace(/^/, '| ').concat(' |'));
  }
  lines.push('');
  lines.push('## Per fixture quality notes', '');
  const failures = report.fixtures.filter((row) => !row.qualityPass);
  if (failures.length === 0) {
    lines.push('Every fixture passed Q1, Q2 and Q3.');
  } else {
    for (const row of failures) {
      lines.push(`- \`${row.path}\`: ${['Q1', 'Q2', 'Q3']
        .filter((gateId) => !row.quality[gateId].pass)
        .map((gateId) => `${gateId} — ${row.quality[gateId].code ?? 'UNCLASSIFIED'} — ${row.quality[gateId].note}`)
        .join('; ')}`);
    }
  }
  lines.push('');
  lines.push('## Rejected candidates (evidence only, no payload)', '');
  lines.push('A failed gate is never published as text: Q1 failing can mean a secret survived redaction,');
  lines.push('so the candidate body stays out of every standard report. The table below is what remains.');
  lines.push('');
  if (failures.length === 0) {
    lines.push('None.');
  } else {
    lines.push('| Fixture | failing gates | observed B | observed SHA-256 | payload |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const row of failures) {
      const codes = row.rejected.gateCodes.map((entry) => `${entry.gate}:${entry.code}`).join(', ');
      lines.push(`| \`${row.path}\` | ${codes} | ${row.rejected.observedOutputBytes} | \`${row.rejected.observedOutputSha256}\` | withheld |`);
    }
  }
  lines.push('');
  lines.push('The raw body can be written locally with `--debug-payloads <dir>`, but only into a directory');
  lines.push('already covered by a `.gitignore` rule; the run fails closed otherwise. Nothing is uploaded.');
  lines.push('');
  lines.push('## Determinism', '');
  lines.push(report.determinism.note);
  return lines.join('\n') + '\n';
}

function humanSummary(report) {
  const lines = [];
  lines.push(`TK-07 benchmark — ${report.fixtures.length} fixtures, head ${report.environment.gitHead ?? 'unknown'}`);
  lines.push('');
  lines.push('group         N  comp  skip  qfail   inputB  measuredB creditedD    credRatio');
  for (const group of [...report.groups, { ...report.total, group: 'TOTAL' }]) {
    lines.push([
      String(group.group).padEnd(11),
      String(group.n).padStart(2),
      String(group.compressed).padStart(5),
      String(group.bypassed).padStart(5),
      String(group.qualityFailed).padStart(6),
      String(group.inputBytes).padStart(8),
      String(group.measuredOutputBytes).padStart(10),
      String(group.creditedDeltaBytes).padStart(9),
      group.creditedRatio === null ? '         —' : `${(group.creditedRatio * 100).toFixed(2).padStart(7)} %`,
    ].join(' '));
  }
  lines.push('');
  if (report.tokenizer.available) {
    lines.push(`tokenizer: ${report.tokenizer.id}@${report.tokenizer.version}`
      + `${report.tokenizer.encoding === null ? '' : ` (${report.tokenizer.encoding})`}`);
    lines.push(`tokens:    ${report.total.tokenInput} → ${report.total.tokenOutput}`
      + ` (measured Δ ${report.total.tokenReduction}, credited Δ ${report.total.creditedTokenDelta})`);
  } else {
    lines.push('tokenizer: unavailable (token fields null, not estimated)');
  }
  lines.push(`determinism: ${report.determinism.note}`);
  lines.push(`status: ${report.gates.passed ? 'all quality gates passed' : `FAILED — ${report.gates.qualityFailed} fixture(s) failed a quality gate`}`);
  return lines.join('\n') + '\n';
}

/**
 * Benchmarks every fixture in the manifest once per repeat.
 *
 * Exported so the quality-failure path can be exercised without weakening a
 * real gate: the only thing an override may do is force a gate to fail.
 *
 * `collectPayload` exists only for the explicit local debug dump. Collected
 * text is returned in `payloads` and **removed** from the rows, so it cannot
 * reach the report through a caller that forgot to strip it.
 */
export async function runBenchmark({
  root = fixtureRoot,
  repeats = 1,
  tokenizer,
  entries,
  gateOverrides = {},
  collectPayload = false,
} = {}) {
  const manifest = JSON.parse(await readFile(nodePath.join(root, 'manifest.json'), 'utf8'));
  const fixtures = entries ?? manifest.fixtures;
  const runs = [];
  const payloads = [];
  for (let run = 0; run < Math.max(1, repeats); run += 1) {
    const rows = [];
    for (const entry of fixtures) {
      const row = await runFixture(entry, tokenizer, { root, gateOverrides, collectPayload });
      if (row.untrustedOutput !== undefined) {
        if (run === 0) payloads.push({ path: row.path, text: row.untrustedOutput });
        delete row.untrustedOutput;
      }
      rows.push(row);
    }
    runs.push(rows);
  }
  return { manifest, runs, rows: runs[0], payloads };
}

/** Builds the report object from measured runs. */
export function buildReport({ manifest, runs, rows, repeats, tokenizer, git }) {
  const groupNames = [...new Set(rows.map((row) => row.group))];
  const groups = groupNames.map((group) => ({ group, ...aggregate(rows.filter((row) => row.group === group)) }));
  const total = { group: 'TOTAL', ...aggregate(rows) };

  // Determinism: every run must produce the same counts and the same
  // placeholder-normalised hash. The real output hash differs only in the
  // store-issued authority, which is reported separately as overhead bytes.
  const fingerprint = (run) => run
    .map((row) => `${row.path}:${row.normalisedOutputSha256}:${row.outputBytes}:${row.status}`);
  const baseline = fingerprint(runs[0]);
  const stable = runs.every((run) => {
    const current = fingerprint(run);
    return current.length === baseline.length && current.every((token, index) => token === baseline[index]);
  });

  const perRepeat = runs.map((run, index) => {
    const repeatTotal = aggregate(run);
    return {
      repeat: index + 1,
      total: {
        tokenInput: repeatTotal.tokenInput,
        tokenOutput: repeatTotal.tokenOutput,
        tokenReduction: repeatTotal.tokenReduction,
        creditedTokenDelta: repeatTotal.creditedTokenDelta,
      },
      groups: Object.fromEntries(groupNames.map((group) => {
        const groupAggregate = aggregate(run.filter((row) => row.group === group));
        return [group, {
          tokenInput: groupAggregate.tokenInput,
          tokenOutput: groupAggregate.tokenOutput,
          tokenReduction: groupAggregate.tokenReduction,
          creditedTokenDelta: groupAggregate.creditedTokenDelta,
        }];
      })),
    };
  });
  const tokenSpread = {
    note: tokenizer.available
      ? `${Math.max(1, repeats)} run(s). Token counts are reported per repeat, not as a single deterministic `
        + 'number: `storeRef.authority` is random per stored reference, and two 64-hex authorities of equal '
        + 'byte length can encode to a different number of BPE tokens. The spread below therefore measures the '
        + 'store authority, not compressor behaviour; `--repeat 1` would hide it.'
      : 'No tokenizer was requested, so there is no token spread to report.',
    authorityVarianceSource: 'storeRef.authority (random 64-hex per stored reference)',
    perRepeat,
    total: {
      input: spread(perRepeat.map((run) => run.total.tokenInput)),
      output: spread(perRepeat.map((run) => run.total.tokenOutput)),
      reduction: spread(perRepeat.map((run) => run.total.tokenReduction)),
      creditedReduction: spread(perRepeat.map((run) => run.total.creditedTokenDelta)),
    },
    groups: Object.fromEntries(groupNames.map((group) => [group, {
      input: spread(perRepeat.map((run) => run.groups[group].tokenInput)),
      output: spread(perRepeat.map((run) => run.groups[group].tokenOutput)),
      reduction: spread(perRepeat.map((run) => run.groups[group].tokenReduction)),
      creditedReduction: spread(perRepeat.map((run) => run.groups[group].creditedTokenDelta)),
    }])),
  };

  const qualityFailed = total.qualityFailed;
  return {
    benchmark: 'tk07-setA-v1',
    fixtureSetVersion: manifest.fixtureSetVersion,
    policy: BENCH_POLICY,
    tokenizer: {
      requested: tokenizer.requested,
      available: tokenizer.available,
      id: tokenizer.id,
      version: tokenizer.version,
      encoding: tokenizer.encoding,
      probeTokens: tokenizer.probe,
      reason: tokenizer.reason,
      note: tokenizer.available
        ? 'counted with the named encoder on both arms; the authority-dependent spread is reported per repeat'
        : 'no token figure is reported; bytes are the only measured metric',
    },
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      gitHead: git.head,
      gitDirty: git.dirty,
      session: SESSION,
    },
    determinism: {
      repeats: Math.max(1, repeats),
      stable,
      note: stable
        ? `${Math.max(1, repeats)} run(s): identical status, byte counts and placeholder-normalised output hash for every fixture (the real authority is random per store and its byte cost is reported as placeholderOverheadBytes)`
        : 'FAILED: repeated runs disagree',
    },
    gates: {
      passed: qualityFailed === 0,
      qualityFailed,
      creditedBytesRule: 'a fixture that fails Q1/Q2/Q3 stays in the denominator and contributes 0 credited bytes',
    },
    groups,
    total,
    tokenSpread,
    fixtures: rows,
  };
}

/**
 * The benchmark's exit status. A quality failure is a **failed benchmark**
 * (review finding 1): it must not exit 0 just because the run completed. An
 * unusable explicitly requested tokenizer fails closed (review finding 3).
 */
export function exitCodeFor(report) {
  if (report.tokenizerError !== undefined) return 1;
  if (report.gates?.passed !== true) return 1;
  if (report.determinism?.stable !== true) return 1;
  if (report.tokenizer?.requested === true && report.tokenizer?.available !== true) return 1;
  return 0;
}

async function writeOutputs(report, jsonTarget, markdownTarget) {
  if (jsonTarget !== null) {
    await mkdir(nodePath.dirname(nodePath.resolve(jsonTarget)), { recursive: true });
    await writeFile(jsonTarget, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    process.stdout.write(`\nreport: ${jsonTarget}\n`);
  }
  if (markdownTarget !== null) {
    if (report.fixtures === undefined) {
      await mkdir(nodePath.dirname(nodePath.resolve(markdownTarget)), { recursive: true });
      await writeFile(markdownTarget, [
        '# TK-07 offline benchmark — NOT MEASURED',
        '',
        `The run aborted before any fixture was measured: \`${report.aborted.reason}\`.`,
        '',
        `- Tokenizer requested: \`${report.tokenizer.requested}\``,
        `- Tokenizer available: \`${report.tokenizer.available}\``,
        `- Reason: ${report.tokenizer.reason ?? report.aborted.reason}`,
        '',
        'No token figure and no byte figure is reported. Nothing here is a partially successful measurement.',
        '',
      ].join('\n'), 'utf8');
    } else {
      await mkdir(nodePath.dirname(nodePath.resolve(markdownTarget)), { recursive: true });
      await writeFile(markdownTarget, markdown(report), 'utf8');
    }
    process.stdout.write(`markdown: ${markdownTarget}\n`);
  }
}

/**
 * The debug dump is the **only** place a rejected candidate's raw text may
 * leave the process (review finding 4). Two conditions make it safe:
 *
 * - it is opt-in (`--debug-payloads <dir>`), never a default;
 * - the target must be outside the repository, or inside it **and** already
 *   covered by a `.gitignore` rule, so `git add -A` cannot sweep it into a
 *   commit. A directory named on a command line is otherwise one `commit -a`
 *   away from publishing exactly the payload a failing gate was about.
 *
 * Returns `null` when the target is acceptable, or a static problem string.
 */
export function payloadTargetProblem(target, root = repoRoot) {
  if (typeof target !== 'string' || target.length === 0) return 'no target directory given';
  const absolute = nodePath.resolve(target);
  const relative = nodePath.relative(root, absolute);
  const insideRepo = relative === '' || (!relative.startsWith('..') && !nodePath.isAbsolute(relative));
  if (!insideRepo) return null;
  if (relative === '') return 'the repository root itself is not an ignored directory';
  // A trailing slash makes git match a **directory** rule (`.tk07-debug/`);
  // without it `check-ignore` reports the directory itself as un-ignored while
  // every file inside it would in fact be ignored.
  const gitPath = `${relative.split(nodePath.sep).join('/')}/`;
  try {
    execFileSync('git', ['check-ignore', '-q', '--', gitPath], { cwd: root, stdio: 'ignore' });
    return null;
  } catch {
    return 'the target is inside the repository and not covered by a .gitignore rule';
  }
}

/**
 * Writes the withheld candidate bodies of one measured run into an ignored,
 * local directory. File names are derived from the fixture path, so the dump
 * stays traceable, and the warning is on stderr because this text may contain
 * the very content a gate rejected.
 */
export async function writePayloadDump(payloads, target) {
  await mkdir(target, { recursive: true });
  const written = [];
  for (const [index, payload] of payloads.entries()) {
    const stem = payload.path.replace(/[^A-Za-z0-9._-]+/g, '-');
    const file = nodePath.join(target, `${String(index + 1).padStart(2, '0')}-${stem}`);
    await writeFile(file, payload.text, 'utf8');
    written.push(file);
  }
  process.stderr.write(`WARNING: wrote ${written.length} unmasked rejected candidate payload(s) to ${target}\n`);
  process.stderr.write('WARNING: local debug artefact — git-ignored, never uploaded, delete it after the investigation\n');
  return written;
}

/**
 * Fails closed when a tokenizer was explicitly requested and cannot be used.
 * The payload is deliberately absent: a report that carries byte tables next to
 * `tokenizer.available: false` looks like a completed token measurement.
 */
function tokenizerFailureReport(tokenizer, git, requestedSpecifier) {
  return {
    benchmark: 'tk07-setA-v1',
    tokenizer: {
      requested: tokenizer.requested,
      available: false,
      id: null,
      version: null,
      encoding: null,
      probeTokens: null,
      reason: tokenizer.reason,
      note: 'MCO_BENCH_TOKENIZER was explicitly requested; the run is aborted instead of reporting bytes as if tokens had been measured',
    },
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      gitHead: git.head,
      gitDirty: git.dirty,
      session: SESSION,
    },
    aborted: {
      reason: 'TOKENIZER_UNAVAILABLE',
      specifierKind: nodePath.isAbsolute(requestedSpecifier ?? '') ? 'absolute-path'
        : (requestedSpecifier ?? '').startsWith('.') ? 'relative-path' : 'module-specifier',
    },
    fixtures: undefined,
    groups: undefined,
    total: undefined,
    tokenizerError: tokenizer.reason,
  };
}

export async function main(argv, options = {}) {
  const jsonTarget = argv.includes('--json') ? argv[argv.indexOf('--json') + 1] : null;
  const markdownTarget = argv.includes('--markdown') ? argv[argv.indexOf('--markdown') + 1] : null;
  const debugIndex = argv.indexOf('--debug-payloads');
  const debugTarget = debugIndex === -1
    ? (options.debugPayloads ?? null)
    : argv[debugIndex + 1];
  const repeatIndex = argv.indexOf('--repeat');
  const repeats = repeatIndex === -1 ? 1 : Number.parseInt(argv[repeatIndex + 1], 10);
  const tokenizerSpecifier = options.tokenizerSpecifier ?? process.env.MCO_BENCH_TOKENIZER;

  // Checked before any fixture runs: an unacceptable debug target must not
  // produce a partially written artefact, and it must not be silently ignored
  // (a caller who asked for the dump and got none would misread the silence).
  const debugProblem = debugTarget === null ? null : payloadTargetProblem(debugTarget);
  if (debugProblem !== null) {
    process.stderr.write(`benchmark refused: --debug-payloads: ${debugProblem}\n`);
    process.exitCode = 2;
    return null;
  }

  const tokenizer = await loadTokenizer(tokenizerSpecifier);
  const git = await gitState();

  if (tokenizer.requested && !tokenizer.available) {
    const report = tokenizerFailureReport(tokenizer, git, tokenizerSpecifier);
    process.stderr.write(`benchmark aborted: ${report.tokenizer.reason}\n`);
    await writeOutputs(report, jsonTarget, markdownTarget);
    process.exitCode = exitCodeFor(report);
    return report;
  }

  let measured;
  try {
    measured = await runBenchmark({
      root: options.root ?? fixtureRoot,
      repeats,
      tokenizer,
      entries: options.entries,
      gateOverrides: options.gateOverrides ?? {},
      collectPayload: debugTarget !== null,
    });
  } catch (error) {
    // A validated encoder that fails mid-run must not yield a partial total.
    const reason = error instanceof TokenizerError ? error.reason : 'measurement failed';
    const report = tokenizerFailureReport(
      { requested: tokenizer.requested, available: false, reason },
      git,
      tokenizerSpecifier,
    );
    report.aborted.reason = error instanceof TokenizerError ? 'TOKENIZER_FAILED_DURING_RUN' : 'MEASUREMENT_FAILED';
    process.stderr.write(`benchmark aborted: ${reason}\n`);
    await writeOutputs(report, jsonTarget, markdownTarget);
    process.exitCode = 1;
    return report;
  }

  const report = buildReport({ ...measured, repeats, tokenizer, git });
  process.stdout.write(humanSummary(report));
  await writeOutputs(report, jsonTarget, markdownTarget);
  if (debugTarget !== null && measured.payloads.length > 0) {
    await writePayloadDump(measured.payloads, debugTarget);
  }
  process.exitCode = exitCodeFor(report);
  return report;
}

const isMain = process.argv[1] !== undefined
  && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1]);
if (isMain) await main(process.argv.slice(2));
