#!/usr/bin/env node
/**
 * TK-14 / R2 — the **compression effectiveness** of the first live A/B run.
 *
 * Sources: `docs/development/e3-live-ab-run.md` (the run and its result),
 * `docs/planning/external-approvals.md` (the E3 release), and the run's
 * own session transcript and surviving store.
 *
 * ## What this file decides
 *
 * The run ended with **six refused restores** and a **+78,9 %** token
 * overhead. The restore refusals had a proven cause (the model
 * transcribed the reference without its outer brackets — see
 * `packages/mco-adapter-omp/src/tk12-reference-adapter.js`). The
 * *overhead* had a different cause, and this file measures it:
 *
 * 1. **Which** tool results were compressed, and which were not.
 * 2. **What** the agent could not take from the compressed result.
 * 3. Whether the six repeated accesses of the original are
 *    *repetitions of one original*, *legitimate restore calls*, or
 *    *new file operations*.
 * 4. Whether the compression was **used** by the agent at all — and, if
 *    it was not, that fact is reported **next to** the end-to-end metric,
 *    never instead of it.
 *
 * ## The rule this file never breaks
 *
 * The primary end-to-end metric of the run stays what it is: **+78,9 %**,
 * a **negative** result. This analysis **adds** a diagnosis; it does not
 * reclassify the run. A compression which was applied and never used is
 * a **finding about the compression's effectiveness**, not a reason to
 * discount the tokens the agent spent on the repeated accesses.
 *
 * ## The offline A/B
 *
 * The last section measures, **offline**, what a different presentation
 * or a selective bypass would have changed. It reports the measured
 * numbers and it does not ship a new compressor: a compressor without a
 * measurement is not a compressor, it is a guess.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  STORE_REF_TOKEN_PREFIX,
  DENSE_LINE_SUMMARY_MARKER,
  DIFF_SUMMARY_MARKER,
  LOG_SUMMARY_MARKER,
  SEARCH_SUMMARY_MARKER,
  TABULAR_SUMMARY_MARKER,
  createCompressorRegistry,
  createCompressorSetA,
  createCompressorSetB,
} from '@mco/core';

/**
 * The **compression markers** the analysis recognises (R7).
 *
 * The analysis used to know **one** marker — the dense-line summary —
 * and it hard-coded the **listing task's** file as the target. Both
 * assumptions were true for the first live run and false for the log
 * task: a compressed test log carries the *log* marker, and the log task
 * reads `test-run.log`. The analysis therefore never saw a compressed
 * result for the log task, reported `compressionUsed: false` and made
 * the pilot's compression gate refuse a **working** compression with
 * `PILOT_COMPRESSION_UNUSED`.
 *
 * The markers are the **product's own** — the core's constants, not a
 * second list which could drift away from them.
 *
 * @type {readonly string[]}
 */
export const COMPRESSION_MARKERS = Object.freeze([
  LOG_SUMMARY_MARKER,
  DENSE_LINE_SUMMARY_MARKER,
  DIFF_SUMMARY_MARKER,
  SEARCH_SUMMARY_MARKER,
  TABULAR_SUMMARY_MARKER,
]);

/**
 * Whether a tool result carries a **compression marker**.
 *
 * @param {string} text the text of the result
 * @returns {boolean} whether the result is a compressed one
 */
export function isCompressedResult(text) {
  return COMPRESSION_MARKERS.some((marker) => text.includes(marker));
}
/**
 * The prefix of a restoration reference **without** its outer brackets.
 * It is derived from the core's own canonical prefix — the bracketed
 * form is the store's, the bare form is that string without its
 * opening bracket — so the two shapes are never a second, divergent
 * spelling of the token.
 */
const BARE_REF_PREFIX = STORE_REF_TOKEN_PREFIX.slice(1);

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SRC_DIR, '..');
const FIXTURE_DIR = path.join(ROOT, 'fixtures/tk14');

/**
 * The **shape** of the restoration reference a call carried.
 *
 * A model transcribes the reference by hand, and the first live run
 * showed that it drops the outer square brackets. The shape is taken
 * from the tool call's own argument — what the model actually
 * transmitted — and never from the compressed text, which always
 * carries the canonical bracketed form.
 *
 * @param {{ tool: string, args: object, text: string }} call
 * @returns {'bracketed'|'bare'|'other'}
 */
export function referenceShapeOf(call) {
  const reference = typeof call?.args?.reference === 'string' ? call.args.reference : '';
  if (reference.startsWith(STORE_REF_TOKEN_PREFIX)) return 'bracketed';
  if (reference.startsWith(BARE_REF_PREFIX)) return 'bare';
  return 'other';
}

/**
 * The session transcript of the run, in the shape the analysis needs.
 *
 * The transcript is the run's **own record**: it is not a reconstruction
 * and not a mock. The analysis reads it as JSON lines and links a tool
 * result to its tool call through the tool call id, which is the link
 * the host itself writes.
 *
 * @param {string} file
 * @returns {readonly { tool: string, args: object, text: string }[]}
 */
export function readTranscript(file) {
  const entries = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const calls = [];
  const results = new Map();
  for (const entry of entries) {
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'assistant') {
      for (const part of message.content ?? []) {
        if (part.type === 'toolCall') {
          calls.push({ tool: part.name, args: part.arguments ?? {}, callId: part.id });
        }
      }
    }
    if (message.role === 'toolResult') {
      const text = (message.content ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text ?? '')
        .join('\n');
      results.set(message.toolCallId, text);
    }
  }
  return calls.map((call) => ({
    tool: call.tool,
    args: call.args,
    text: results.get(call.callId) ?? '',
  }));
}

/**
 * The classification of one tool call against the compressed original.
 *
 * The kinds are **mutually exclusive** and are decided by what the call
 * asks for, not by what it produced:
 *
 * | kind | meaning |
 * | --- | --- |
 * | `restore` | a call to the restore tool — a **legitimate** attempt to get the original back |
 * | `first` | the **first** read of the target — the read the task asked for |
 * | `repeat` | a **further** read of the same original, after MCO had already published it |
 * | `new` | a call which does something else — a new file, a new question, the edit itself |
 *
 * The distinction between `first` and `repeat` is the whole point of the
 * analysis: a **first** read is the task's own cost, a **repeat** is the
 * cost the compression caused.
 *
 * @param {{ tool: string, args: object, text: string }} call
 * @param {string} target the file the analysis is about
 * @param {boolean} seen whether the target was already read before
 * @returns {'restore'|'first'|'repeat'|'new'}
 */
export function classifyAccess(call, target, seen = false) {
  if (call.tool === 'mco_restore_original') return 'restore';
  const command = String(call.args?.command ?? '');
  if (!command.includes(target)) return 'new';
  // A call which **writes** the target is not a read of the original: it
  // is the edit the task asked for.
  const reads = /open\([^)]*['\"]rb?['\"]/.test(command)
    || /\bcat\b/.test(command)
    || /\bawk\b/.test(command)
    || /\bsed\b/.test(command)
    || /\bhead\b/.test(command)
    || /\btail\b/.test(command);
  const writes = /open\([^)]*['\"]w[a-z]*['\"]/.test(command)
    || /\bwrite\b/.test(command)
    || />>?\s*['\"]?[A-Za-z0-9_.\-/]*\.ts['\"]?\s*$/.test(command);
  // A call which **writes** the target is not a read of the original: it
  // is the edit the task asked for. It wins over the read: the edit
  // reads the file in order to change it.
  if (writes) return 'new';
  // A call which only **locates** the file has not read it: the listing
  // of a directory says the file exists, not what is in it.
  if (!reads) return 'new';
  return seen ? 'repeat' : 'first';
}

/**
 * The classification of **every** call, in order.
 *
 * The state (`seen`) is carried from one call to the next: a call which
 * reads the target marks it as seen, and every later read of it is a
 * repetition. The sequence is the analysis's unit of evidence.
 *
 * @param {readonly { tool: string, args: object, text: string }[]} calls
 * @param {string} target
 * @returns {readonly { tool: string, kind: string, bytes: number, command: string }[]}
 */
export function classifyAll(calls, target) {
  let seen = false;
  return calls.map((call) => {
    const kind = classifyAccess(call, target, seen);
    if (kind === 'first') seen = true;
    return {
      tool: call.tool,
      kind,
      bytes: Buffer.byteLength(call.text),
      command: String(call.args?.command ?? call.args?.reference ?? '').slice(0, 120),
    };
  });
}

/**
 * The **evidence** of one compressed tool result.
 *
 * The two facts are independent: the result was compressed, and the
 * agent used it. The second one is decided by the **next** call: an
 * agent which used the compressed result does not read the same original
 * again.
 *
 * @param {readonly { tool: string, args: object, text: string }[]} calls
 * @param {number} index the index of the compressed call
 * @param {string} target the file the analysis is about
 * @returns {{ compressed: boolean, used: boolean, repeatedAfter: number }}
 */
export function useOfCompressedResult(calls, index, target) {
  const kinds = classifyAll(calls, target);
  const after = kinds.slice(index + 1);
  const repeats = after.filter((kind) => kind.kind === 'repeat');
  return {
    compressed: true,
    used: repeats.length === 0,
    repeatedAfter: repeats.length,
  };
}

/**
 * The **offline A/B**: what a different presentation would have changed.
 *
 * The measurement is deliberately narrow and offline:
 *
 * - **bypass** — the original is passed through unchanged. The agent
 *   reads it once and has everything.
 * - **current** — the dense-line summary, as the run produced it.
 * - **candidate** — a summary which keeps the **lines the agent needs**
 *   and marks the rest.
 *
 * The candidate is measured on the **same** input and with the **same**
 * tool result; only the presentation differs. The number which decides
 * is the **bytes the agent has to read** to answer the task — the
 * compressed payload plus the bytes of every repeated access the
 * presentation causes.
 *
 * @param {string} original the tool result the agent read
 * @param {readonly { tool: string, args: object, text: string }[]} calls
 * @param {string} target
 * @param {(original: string) => string} present the presentation
 * @returns {{ payloadBytes: number, repeatedAccessBytes: number, totalBytes: number }}
 */
export function measurePresentation(original, calls, target, present) {
  const payload = present(original);
  const kinds = classifyAll(calls, target);
  // The repeated accesses are counted from the transcript: they are the
  // accesses the agent made **after** it had the presentation in hand.
  const firstRead = kinds.findIndex((kind) => kind.kind === 'first');
  const after = firstRead < 0 ? [] : kinds.slice(firstRead + 1);
  const repeats = after.filter((kind) => kind.kind === 'repeat');
  const repeatedAccessBytes = repeats.reduce(
    (sum, kind) => sum + kind.bytes, 0,
  );
  return {
    payloadBytes: Buffer.byteLength(payload),
    repeatedAccessBytes,
    repeatedAccesses: repeats.length,
    totalBytes: Buffer.byteLength(payload) + repeatedAccessBytes,
  };
}

/**
 * The **summary** the analysis reports.
 *
 * Every number is counted, not estimated. The fields are counted in the
 * transcript and in the run's own store.
 *
 * @param {readonly { tool: string, args: object, text: string }[]} calls
 * @param {string} target
 * @returns {object}
 */
export function summarise(calls, target) {
  const kinds = classifyAll(calls, target);
  const bashCalls = calls.filter((call) => call.tool === 'bash');
  const restoreCalls = calls.filter((call) => call.tool === 'mco_restore_original');
  const compressed = bashCalls.filter((call) => isCompressedResult(call.text));
  const successfulRestores = restoreCalls.filter((call) => !call.text.includes('[mco-restore-error'));
  const compressedIndexes = calls
    .map((call, index) => (isCompressedResult(call.text) ? index : -1))
    .filter((index) => index >= 0);
  const used = compressedIndexes.length > 0
    && useOfCompressedResult(calls, compressedIndexes[0], target).used;
  // The **shape** of every reference the model transmitted, counted from
  // the tool call's own argument.
  const restoreReferenceShapes = { bracketed: 0, bare: 0, other: 0 };
  for (const call of restoreCalls) {
    restoreReferenceShapes[referenceShapeOf(call)] += 1;
  }
  return {
    bashCalls: bashCalls.length,
    compressedResults: compressed.length,
    firstReads: kinds.filter((kind) => kind.kind === 'first').length,
    repeatAccesses: kinds.filter((kind) => kind.kind === 'repeat').length,
    restoreCalls: restoreCalls.length,
    successfulRestores: successfulRestores.length,
    /**
     * The restore calls which did **not** deliver the original. It is
     * the complement of `successfulRestores` and is stated explicitly,
     * because a failed restore is the fact the diagnosis turns on.
     */
    failedRestores: restoreCalls.length - successfulRestores.length,
    /**
     * The shapes of the references the model transmitted. A `bare`
     * count above zero means the model dropped the outer brackets
     * again — the case the parser now accepts.
     */
    restoreReferenceShapes,
    /**
     * Whether the agent used the compressed result. **False** means the
     * compression was applied and never used: the agent read the original
     * again instead. This is a finding about the compression, not a
     * correction of the end-to-end metric.
     */
    compressionUsed: used,
  };
}


/**
 * The **candidate** presentation.
 *
 * It is the current dense-line summary with **one** addition: the
 * summary states that the payload is a **summary of a tool result** and
 * not the file itself, and that the original is available through the
 * restore tool — whose reference is already in the payload.
 *
 * The addition is the smallest possible one, because the smallest
 * possible addition is the only one whose bytes can be weighed against
 * the bytes it might save.
 *
 * @param {string} compressed the current compressed payload
 * @returns {string}
 */
export function candidatePresentation(compressed) {
  const marker = '[mco-dense-summary:v1';
  const at = compressed.indexOf(marker);
  if (at < 0) return compressed;
  const lineEnd = compressed.indexOf('\n', at);
  const head = compressed.slice(0, lineEnd);
  const rest = compressed.slice(lineEnd);
  return `${head}\n[mco-summary-note: this is a summary of a tool result, not the file itself; restore the original with mco_restore_original if you need its exact bytes]${rest}`;
}

/**
 * The **bypass** measurement.
 *
 * The question the task asks: could a better structured representation
 * or a selective bypass have reduced the six repeated accesses?
 *
 * The **bypass** arm is measured directly from the transcript: the
 * first read delivered the whole original, and the agent read it **again**
 * five times anyway. The bypass therefore does **not** stop the
 * repetitions on its own — the agent repeated the read because it needed
 * the **exact bytes**, not because it lacked the content.
 *
 * The **restore** arm is the one the TK-14-R1 fix enables: one working
 * restore call replaces the repeated reads with the exact bytes, once.
 *
 * @param {readonly { tool: string, args: object, text: string }[]} calls
 * @param {string} target
 * @param {string} original the original the agent had to read
 * @returns {object}
 */
export function bypassAnalysis(calls, target, original) {
  const kinds = classifyAll(calls, target);
  const first = kinds.findIndex((kind) => kind.kind === 'first');
  const after = first < 0 ? [] : kinds.slice(first + 1);
  const repeats = after.filter((kind) => kind.kind === 'repeat');
  const restoreAttempts = after.filter((kind) => kind.kind === 'restore').length;
  const repeatBytes = repeats.reduce((sum, kind) => sum + kind.bytes, 0);
  const originalBytes = Buffer.byteLength(original);
  return {
    /** The repeated reads the transcript shows — measured, not modelled. */
    bypassReads: repeats.length,
    bypassBytes: repeatBytes,
    /** The restore attempts the transcript shows — measured. */
    restoreCalls: restoreAttempts,
    /** What one working restore would have cost: the original, once. */
    restoreBytes: originalBytes,
    /**
     * What a working restore would have saved against the repeated reads
     * it replaces: a difference between two **counted** quantities.
     */
    savedBytes: repeatBytes - originalBytes,
  };
}

/**
 * The whole offline analysis.
 *
 * @param {object} options
 * @param {string} options.transcript the run's session transcript
 * @param {string} [options.target] the file the analysis is about
 * @returns {object}
 */
export function analyse({ transcript, target = 'add100.ts' }) {
  const calls = readTranscript(transcript);
  const summary = summarise(calls, target);
  const kinds = classifyAll(calls, target);
  const original = readFileSync(path.join(FIXTURE_DIR, 'e3-add100-listing.txt'), 'utf8');
  const registry = createCompressorRegistry([...createCompressorSetA(), ...createCompressorSetB()]);
  const dense = registry.get('text-lines');
  // The strategy needs the shape the dispatcher gives it: the text, its
  // byte length and the **canonical** reference token it embeds.
  const token = `[mco-ref:${'0'.repeat(64)}:tool-result:0:session:0]`;
  const compressed = dense?.compress?.({
    text: original,
    byteLength: Buffer.byteLength(original),
    storeRefToken: token,
  }) ?? null;
  const current = compressed?.kind === 'ok' ? compressed.text : original;
  const candidate = candidatePresentation(current);

  /**
   * The **behaviour model**.
   *
   * The model's one assumption: the agent re-read the file because it
   * could not tell from the payload **that the payload was a summary**
   * and **that the original was retrievable**. The transcript supports
   * this: the agent's own words after the payload were "the file's
   * actual on-disk content is a *rendered listing*", and all six restore
   * attempts came **after** the agent had the payload in hand.
   *
   * The model is a **model**, not a measurement. It says what the
   * candidate would have changed **if** the agent had read the note. It
   * is reported as such, and it is never counted as a token saving.
   */
  const afterPayload = kinds.slice(kinds.findIndex((kind) => kind.kind === 'first') + 1);
  const repeats = afterPayload.filter((kind) => kind.kind === 'repeat');
  const restoreAttempts = afterPayload.filter((kind) => kind.kind === 'restore').length;
  const repeatedBytes = repeats.reduce((sum, kind) => sum + kind.bytes, 0);
  const payloadBytes = Buffer.byteLength(current);
  const noteBytes = Buffer.byteLength(candidate) - payloadBytes;

  return {
    summary,
    accessKinds: kinds,
    originalBytes: Buffer.byteLength(original),
    compressedBytes: payloadBytes,
    presentations: {
      bypass: measurePresentation(original, calls, target, (text) => text),
      current: measurePresentation(original, calls, target, () => current),
      candidate: measurePresentation(original, calls, target, () => candidate),
    },
    /**
     * The **bypass** arm, measured from the transcript.
     *
     * It is the answer to the task's last question: a selective bypass
     * does **not** stop the repetitions on its own — the agent read the
     * original five more times in a run where the payload **was** the
     * whole original. What stops them is the **restore**, which hands
     * the exact bytes once.
     */
    bypass: bypassAnalysis(calls, target, original),
    /**
     * The **model**, reported as a model.
     *
     * `savedBytes` is what the note would have saved **if** the agent had
     * read it and had used the restore tool instead of re-reading the
     * file: the bytes of the repeated accesses, minus the bytes of the
     * note, minus the bytes of the one restore the agent would have made
     * instead.
     */
    model: {
      assumption: 'the agent re-read because the payload did not say that it was a summary and that the original was retrievable',
      payloadBytes,
      noteBytes,
      repeatedAccesses: repeats.length,
      repeatedBytes,
      restoreAttempts,
      restoreBytes: Buffer.byteLength(original),
      savedBytes: repeatedBytes - noteBytes - Buffer.byteLength(original),
    },
  };
}

/* ------------------------------------------------------------------ */
/* The command-line entry point                                         */
/* ------------------------------------------------------------------ */

export function main(argv) {
  const transcript = argv.find((value) => value.startsWith('--transcript='))?.slice('--transcript='.length);
  if (transcript === undefined || transcript.length === 0) {
    process.stdout.write(`${JSON.stringify({
      ok: false,
      code: 'MCO_TK14_TRANSCRIPT_REQUIRED',
      note: 'the effectiveness analysis needs the transcript of the run',
    })}\n`);
    return 1;
  }
  const report = analyse({ transcript });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  process.exitCode = await main(process.argv.slice(2));
}
