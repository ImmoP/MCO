/**
 * TK-19 / E2E-01 — one reversible offloading path for large `read` results.
 *
 * **What this module is.** The decision and the host patch for a single
 * strategy: an eligible `read` result is persisted in the existing
 * `OriginalStore`, a verified reference is published in a compact head
 * preview, and the original can be read back — whole or by line range —
 * through `mco_restore_original`.
 *
 * **What it is not.** It stores nothing itself. It composes `createCoreE2E`
 * (which owns the redaction, the write, the read-back verification and the
 * restore), the durable store seam, and the host's own tool registration. No
 * second journal, no second reference format and no second redaction
 * catalogue exist here.
 *
 * **The patch boundary.** TK-11 required the exact OMP 18.x `details` key set
 * (`wallTimeNoticeEmitted`, `timeoutSeconds`, `wallTimeMs`, `trace`) and
 * replaced `details` wholesale with a redacted trace marker. OMP 19.4.1 sends
 * other shapes: a `read` result carries `displayContent`, `fileSize`, `meta`,
 * `rowPrefixes`, `totalLines` and optionally `truncation`, `raw`, `summary`;
 * a bash result carries `cwd`, `access`, `exitCode` and `meta`. A wholesale
 * `details` replacement therefore either refuses every event (the exact-key
 * gate) or destroys host metadata this module does not understand.
 *
 * This module instead **never drops or rewrites a field it does not have to
 * touch**: it walks plain objects to a bounded depth and replaces only a
 * string value that is **byte-identical to the text being replaced**. That is
 * exactly the duplicated original (`details.displayContent.text` in a read
 * result) and nothing else. Every other field — including fields this module
 * has never seen — is carried through by identity. A `details` value that is
 * not a plain object is not patched at all: the event passes through.
 *
 * **Fail-open, always.** A refused eligibility, a failed store write, an
 * unverifiable reference, a rejected patch or an exception all answer
 * `undefined`, which is OMP's native pass-through: the host's own result
 * reaches the model byte for byte.
 *
 * @module @mco/adapter-omp/tk19-offload
 */

import {
  buildIntent,
  chunkBytes,
  createCompressorRegistry,
  createCoreE2E,
  formatStoreRef,
  resolveV1Slice,
  splitByteLines,
  termsOf,
} from '@mco/core';
import { containsSecretOutsideMarkers, redactTextForStore } from '@mco/core';
import { loadConfig } from '@mco/config';

import { createDurableStore, createDurableStoreLifecycle } from './tk12-durable-store.js';
import {
  createOmpRestoreToolDefinition,
  createRestoreToolRegistration,
  parseOmpStoreRef,
} from './tk12-reference-adapter.js';

/** The marker which opens the published preview. */
export const OFFLOAD_MARKER = '[mco-offload:v1';

/** The tool the host must execute to read an original back. */
export const OFFLOAD_RESTORE_TOOL = 'mco_restore_original';

/** The product default: results below this many bytes are never offloaded. */
export const OFFLOAD_DEFAULT_MIN_BYTES = 4096;

/** The bytes of the original published verbatim in the preview. */
export const OFFLOAD_PREVIEW_BYTES = 2048;

/**
 * TK-20: the byte budget of the query-relevant excerpts appended to the head.
 *
 * The excerpts are *omitted* content only — the head already carries its own
 * bytes — and they are selected deterministically from the stored original by
 * the V1 selector. 1024 bytes is the initial budget of the design gate.
 */
export const OFFLOAD_EXCERPT_BUDGET_BYTES = 1024;

/**
 * The share of the task's uncovered terms the excerpts must carry.
 *
 * Below half the document has not located the answer, and a preview would
 * invite a restore for a guess; the original is the safer publication.
 */
const OFFLOAD_MIN_COVERAGE = 0.5;

/**
 * A request for the whole document. A head plus excerpts is the one preview
 * shape which cannot serve it: the answer may live in any omitted line, so the
 * original stays whole.
 */
const BROAD_DOCUMENT_REQUEST = /\b(?:summari[sz]e|summary|overview|outline|walk\s+me\s+through|list\s+(?:all|every)|all\s+(?:sections|headings|tickets|entries|items|changes)|every\s+(?:section|entry|item)|(?:explain|describe)\s+the\s+(?:whole|entire))\b|\b(?:zusammenfass|ueberblick|\u00fcberblick)\b/i;

/** The smallest byte advantage a preview must offer, in absolute bytes. */
export const OFFLOAD_MIN_ADVANTAGE_BYTES = 512;

/** The smallest byte advantage a preview must offer, as a share of the original. */
export const OFFLOAD_MIN_ADVANTAGE_RATIO = 0.25;

/**
 * The stable codes. Every code is a decision, not an error: a bypass is a
 * correct outcome.
 */
export const OFFLOAD_CODES = Object.freeze({
  TOOL_NOT_READ: 'MCO_OFFLOAD_TOOL_NOT_READ',
  NO_TEXT: 'MCO_OFFLOAD_NO_TEXT',
  ERROR_RESULT: 'MCO_OFFLOAD_ERROR_RESULT',
  BELOW_MINIMUM_SIZE: 'MCO_OFFLOAD_BELOW_MINIMUM_SIZE',
  HOST_TRUNCATED: 'MCO_OFFLOAD_HOST_TRUNCATED',
  SOURCE_CODE: 'MCO_OFFLOAD_SOURCE_CODE',
  FULL_CONTENT_REQUESTED: 'MCO_OFFLOAD_FULL_CONTENT_REQUESTED',
  PRECISION_CRITICAL: 'MCO_OFFLOAD_PRECISION_CRITICAL',
  NO_ADVANTAGE: 'MCO_OFFLOAD_NO_ADVANTAGE',
  SECRET_REFUSED: 'MCO_OFFLOAD_SECRET_REFUSED',
  PERSIST_FAILED: 'MCO_OFFLOAD_PERSIST_FAILED',
  REFERENCE_UNVERIFIED: 'MCO_OFFLOAD_REFERENCE_UNVERIFIED',
  PATCH_REJECTED: 'MCO_OFFLOAD_PATCH_REJECTED',
  SESSION_UNBOUND: 'MCO_OFFLOAD_SESSION_UNBOUND',
  DISABLED: 'MCO_OFFLOAD_DISABLED',
});


/**
 * A path which needs its bytes intact to be edited. A preview of source code
 * is the one content whose truncation plausibly causes a wrong edit, so this
 * strategy does not touch it at all: the original stays the answer.
 */
const SOURCE_CODE_PATH = /\.(?:js|mjs|cjs|jsx|ts|tsx|mts|cts|py|go|rs|java|c|h|cpp|hpp|cs|rb|php|swift|kt|kts|scala|sh|bash|zsh|ps1|sql|vue|svelte)$/i;

/** A prompt which asks for the whole result verbatim bypasses every strategy. */
const FULL_CONTENT_REQUEST = /\b(?:raw|original|verbatim|exactly|unchanged|full\s+(?:content|file|text|output|source)|complete\s+(?:content|file|text|output|source)|whole\s+(?:file|content|text|output)|entire\s+(?:file|content|text|output)|no\s+(?:truncation|preview))\b|\b(?:vollst(?:a|\u00e4)ndig(?:e|es|en)?\s+(?:inhalt|datei|text|ausgabe|quelle)|unver(?:a|\u00e4)ndert|originaldatei|rohausgabe)\b/i;

/** `details` is walked no deeper than this; anything below is carried unchanged. */
const DETAILS_MAX_DEPTH = 3;

const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function ownData(object, key) {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

function plain(object) {
  return object !== null && typeof object === 'object'
    && !Array.isArray(object)
    && (Object.getPrototypeOf(object) === Object.prototype
      || Object.getPrototypeOf(object) === null);
}

function bytesOf(text) {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * The effective switch of this strategy.
 *
 * `v1.offload.enabled` is the switch. `v1.enabled` is **not**: the unified
 * entry has never consulted it, and turning it into a master switch here
 * would silently change every existing installation. The metrics record
 * carries both so the effective state cannot be read two ways.
 *
 * `v1.offload.queryAware` is the TK-20 policy, opt-in and independent: it
 * changes *which* bytes a preview carries, never whether offloading happens.
 * Its excerpt budget is fixed by the design gate, not by configuration.
 *
 * @param {object} [policy] a validated policy
 * @returns {{ enabled: boolean, minBytes: number, queryAware: boolean,
 *   excerptBudget: number, legacyEnabled: boolean }}
 */
export function resolveOffloadPolicy(policy) {
  const offload = ownData(ownData(policy, 'v1'), 'offload');
  const enabled = ownData(offload, 'enabled') === true;
  const minBytes = ownData(offload, 'minBytes');
  return Object.freeze({
    enabled,
    minBytes: Number.isSafeInteger(minBytes) && minBytes >= 0
      ? minBytes
      : OFFLOAD_DEFAULT_MIN_BYTES,
    queryAware: ownData(offload, 'queryAware') === true,
    excerptBudget: OFFLOAD_EXCERPT_BUDGET_BYTES,
    legacyEnabled: ownData(ownData(policy, 'v1'), 'enabled') === true,
  });
}

/**
 * Whether this event may be offloaded, and why not when it may not.
 *
 * The order is deliberate: cheap structural facts first, then the content,
 * then the request, then the size. The threshold alone is configurable.
 *
 * @param {object} input
 * @param {object} input.event the native `tool_result` event
 * @param {string|null} input.prompt the current run's prompt
 * @param {number} input.minBytes
 * @returns {{ ok: true, text: string } | { ok: false, code: string }}
 */
export function inspectReadResult({ event, prompt, minBytes }) {
  try {
    if (!plain(event)) return { ok: false, code: OFFLOAD_CODES.NO_TEXT };
    if (ownData(event, 'toolName') !== 'read') {
      return { ok: false, code: OFFLOAD_CODES.TOOL_NOT_READ };
    }
    if (ownData(event, 'isError') !== false) {
      return { ok: false, code: OFFLOAD_CODES.ERROR_RESULT };
    }
    const blocks = ownData(event, 'content');
    if (!Array.isArray(blocks) || blocks.length !== 1) {
      return { ok: false, code: OFFLOAD_CODES.NO_TEXT };
    }
    const block = blocks[0];
    if (!plain(block) || ownData(block, 'type') !== 'text') {
      return { ok: false, code: OFFLOAD_CODES.NO_TEXT };
    }
    const text = ownData(block, 'text');
    if (typeof text !== 'string' || text.length === 0) {
      return { ok: false, code: OFFLOAD_CODES.NO_TEXT };
    }
    if (bytesOf(text) < (Number.isSafeInteger(minBytes) ? minBytes : OFFLOAD_DEFAULT_MIN_BYTES)) {
      return { ok: false, code: OFFLOAD_CODES.BELOW_MINIMUM_SIZE };
    }
    const details = ownData(event, 'details');
    // The host already cut this result. Storing the cut form and calling the
    // remainder restorable would be a false promise.
    if (ownData(ownData(details, 'truncation'), 'truncated') === true) {
      return { ok: false, code: OFFLOAD_CODES.HOST_TRUNCATED };
    }
    const path = ownData(ownData(event, 'input'), 'path');
    if (typeof path === 'string' && SOURCE_CODE_PATH.test(path)) {
      return { ok: false, code: OFFLOAD_CODES.SOURCE_CODE };
    }
    if (typeof prompt === 'string' && FULL_CONTENT_REQUEST.test(prompt)) {
      return { ok: false, code: OFFLOAD_CODES.FULL_CONTENT_REQUESTED };
    }
    return { ok: true, text };
  } catch {
    return { ok: false, code: OFFLOAD_CODES.NO_TEXT };
  }
}

/**
 * The head of the original: a byte-exact prefix cut back to a line boundary.
 *
 * A cut inside a multi-byte code point yields U+FFFD; cutting back to the last
 * complete line removes both that and any half line.
 */
function headOf(text, previewBytes) {
  const head = Buffer.from(text, 'utf8').subarray(0, Math.max(0, previewBytes));
  let headText = head.toString('utf8');
  if (headText.endsWith('\uFFFD')) headText = headText.slice(0, -1);
  const cut = headText.lastIndexOf('\n');
  if (cut < 0) return null;
  headText = headText.slice(0, cut + 1);
  return headText.length === 0 ? null : headText;
}

/** The 1-based line range a chunk covers, as it is printed in the preview. */
function chunkRange(chunk) {
  return chunk.startLine === chunk.endLine
    ? String(chunk.startLine)
    : `${chunk.startLine}-${chunk.endLine}`;
}

/**
 * The excerpts to publish, or `null` when the preview must not be published.
 *
 * The question is not "which chunk scores highest" but "which passage carries
 * what the task asks that the head does not already show". So the selector
 * works on **coverage**: every term of the task which occurs in the document
 * but not in the head is a gap, and the chunks are chosen greedily to close
 * gaps, highest IDF first, inside the byte budget. Coverage is exact — the
 * terms are literally present in the published bytes — so the footer's
 * coverage statement cannot overstate what the reader sees.
 *
 * Three outcomes:
 *
 * - `[]` — the head already carries every task term. Nothing is added.
 * - `[...]` — at least half of the gaps are closed by chunks inside the
 *   budget.
 * - `null` — the task's terms do not occur in the document, or they cannot be
 *   covered. The caller keeps the original; a head-only preview of a document
 *   whose answer was never located is exactly the blind publication TK-20
 *   exists to prevent.
 *
 * Only whole, non-split chunks are candidates: a chunk which cuts a line in
 * two cannot be published with a truthful line range. Salience is switched
 * off for the candidates — the head already carries the document's opening,
 * and a salient diagnostic elsewhere is not what the task asked for.
 */
function chooseExcerpts({ bytes, promptIntent, headBytes, budget }) {
  const headText = bytes.subarray(0, headBytes).toString('utf8').toLowerCase();
  const wholeText = bytes.toString('utf8').toLowerCase();
  const terms = promptIntent.terms.filter((term) => wholeText.includes(term));
  // Nothing the task names occurs in this document: it cannot answer the
  // question, and a preview would only invite a restore.
  if (terms.length === 0) return null;
  const missing = terms.filter((term) => !headText.includes(term));
  if (missing.length === 0) return Object.freeze([]);
  const chunks = chunkBytes(bytes);
  const candidates = chunks
    .filter((chunk) => !chunk.split && chunk.startByte >= headBytes)
    .map((chunk) => ({
      chunk,
      text: bytes.subarray(chunk.startByte, chunk.endByte).toString('utf8').toLowerCase(),
    }));
  const documentFrequency = new Map();
  for (const term of missing) {
    documentFrequency.set(term, candidates.filter((entry) => entry.text.includes(term)).length);
  }
  const weight = (term) => Math.log((chunks.length + 1) / ((documentFrequency.get(term) ?? 0) + 1)) + 1;
  const uncovered = new Set(missing);
  const picked = [];
  let used = 0;
  while (uncovered.size > 0) {
    let best = null;
    let bestGain = 0;
    for (const entry of candidates) {
      if (picked.includes(entry.chunk)) continue;
      if (used + entry.chunk.bytes > budget) continue;
      let gain = 0;
      for (const term of uncovered) if (entry.text.includes(term)) gain += weight(term);
      if (gain > bestGain) {
        best = entry;
        bestGain = gain;
      }
    }
    if (best === null) break;
    picked.push(best.chunk);
    used += best.chunk.bytes;
    for (const term of uncovered) if (best.text.includes(term)) uncovered.delete(term);
  }
  // A preview which closes less than half of the gaps has not located the
  // answer; the original is the safer publication.
  const coverage = (missing.length - uncovered.size) / missing.length;
  if (picked.length === 0 || coverage < OFFLOAD_MIN_COVERAGE) return null;
  // Document order, so the published blocks are disjoint and never repeat.
  return Object.freeze(picked.sort((left, right) => left.startByte - right.startByte)
    .map((chunk) => Object.freeze({ ...chunk })));
}

/**
 * Builds the published preview.
 *
 * **TK-19 mode (default).** A byte-exact head cut at a line boundary, plus a
 * footer which names the omitted line range and the one reference that
 * returns it.
 *
 * **TK-20 mode (`queryAware`).** The same head, plus deterministic excerpts of
 * the *omitted* content selected against the task's own intention, and a
 * coverage statement instead of an imperative. Every published byte is a copy
 * of the stored original, every excerpt carries its own stored line range, and
 * the excerpts are disjoint, in document order and inside the byte budget.
 *
 * In TK-20 mode a request for the whole document, or a document whose omitted
 * content yields no relevance signal, returns `null`: the caller keeps the
 * original rather than publishing a head-only preview the task may not be
 * answerable from.
 *
 * @param {object} input
 * @param {string} input.text the stored (redacted) original
 * @param {string} input.reference the canonical reference token
 * @param {number} [input.previewBytes]
 * @param {boolean} [input.queryAware] the TK-20 policy
 * @param {string} [input.prompt] the current run's prompt
 * @param {unknown} [input.toolInput] the tool's own input
 * @param {number} [input.excerptBudget]
 * @returns {{ text: string, omittedLines: number, totalLines: number, headBytes: number,
 *   excerpts: readonly object[], publishedLines: number }|null}
 */
export function buildOffloadPreview({
  text, reference, previewBytes = OFFLOAD_PREVIEW_BYTES, queryAware = false,
  prompt, toolInput, excerptBudget = OFFLOAD_EXCERPT_BUDGET_BYTES,
}) {
  try {
    if (typeof text !== 'string' || text.length === 0) return null;
    if (typeof reference !== 'string' || !reference.startsWith('[mco-ref:')) return null;
    const bytes = Buffer.from(text, 'utf8');
    const total = bytes.length;
    const headText = headOf(text, previewBytes);
    // A preview which holds no complete line cannot name an omitted line
    // range, and a line number in it would be a lie. The result stays whole.
    if (headText === null) return null;
    const headBytes = bytesOf(headText);
    if (headBytes >= total) return null;
    const totalLines = splitByteLines(bytes).length;
    const shownLines = headText.split('\n').length - 1;

    if (queryAware !== true) {
      const omittedLines = Math.max(0, totalLines - shownLines);
      const footer = [
        `${OFFLOAD_MARKER} lines=1-${shownLines}/${totalLines} omitted=${omittedLines} bytes=${headBytes}/${total} store=verified]`,
        '[mco-offload-info:v1 The remainder is stored and can be read with the '
          + `\`${OFFLOAD_RESTORE_TOOL}\` tool using this reference and optional startLine/endLine. `
          + 'Retrieve it before relying on content you cannot see here.]',
        '[mco-offload-ref:v1]',
        reference,
      ].join('\n');
      return Object.freeze({
        text: `${headText}${footer}\n`,
        omittedLines,
        totalLines,
        headBytes,
        excerpts: Object.freeze([]),
        publishedLines: shownLines,
      });
    }

    // A request for the whole document cannot be served by a head: the answer
    // may live in any omitted line, so the original stays whole.
    if (typeof prompt === 'string' && BROAD_DOCUMENT_REQUEST.test(prompt)) return null;
    // The excerpts answer the task, so the intention is the prompt alone: the
    // tool input names the file, and a file name shared with the head would
    // look like relevance to a question the document does not answer.
    const promptIntent = buildIntent({ prompt: prompt ?? '' });
    const excerpts = chooseExcerpts({
      bytes, promptIntent, headBytes, budget: excerptBudget,
    });
    if (excerpts === null) return null;
    const blocks = excerpts.map((chunk) => ({
      chunk,
      body: bytes.subarray(chunk.startByte, chunk.endByte).toString('utf8'),
      range: chunkRange(chunk),
    }));
    const excerptLines = excerpts.reduce(
      (sum, chunk) => sum + (chunk.endLine - chunk.startLine + 1), 0,
    );
    const publishedLines = Math.min(totalLines, shownLines + excerptLines);
    const omittedLines = Math.max(0, totalLines - publishedLines);
    const excerptBytes = excerpts.reduce((sum, chunk) => sum + chunk.bytes, 0);
    const coverage = `head=1-${shownLines}`
      + ` excerpts=${blocks.length > 0 ? blocks.map((block) => block.range).join(',') : 'none'}`
      + ` lines=${publishedLines}/${totalLines} omitted=${omittedLines}`;
    const footer = [
      `${OFFLOAD_MARKER} ${coverage} bytes=${headBytes + excerptBytes}/${total} store=verified]`,
      '[mco-offload-info:v1 The head and the marked excerpts are verbatim copies; the excerpts are '
        + 'the passages matching this task. The complete original is stored and can be read with the '
        + `\`${OFFLOAD_RESTORE_TOOL}\` tool using this reference and optional startLine/endLine, `
        + 'if information you need is missing.]',
      '[mco-offload-ref:v1]',
      reference,
    ].join('\n');
    const excerptText = blocks
      .map((block) => `[mco-excerpt:v1 lines=${block.range}]\n${block.body}`)
      .join('');
    return Object.freeze({
      text: `${headText}${excerptText}${footer}\n`,
      omittedLines,
      totalLines,
      headBytes,
      excerpts: Object.freeze(excerpts.map((chunk) => Object.freeze({
        startLine: chunk.startLine, endLine: chunk.endLine, bytes: chunk.bytes,
      }))),
      publishedLines,
    });
  } catch {
    return null;
  }
}

/**
 * Whether the preview is worth publishing.
 *
 * Both a ratio and an absolute floor must hold: a preview which saves a few
 * bytes costs a restore turn and buys nothing.
 *
 * @param {number} originalBytes
 * @param {number} previewBytes
 * @returns {boolean}
 */
export function hasOffloadAdvantage(originalBytes, previewBytes) {
  if (!Number.isSafeInteger(originalBytes) || !Number.isSafeInteger(previewBytes)) return false;
  if (previewBytes >= originalBytes) return false;
  const saved = originalBytes - previewBytes;
  return saved >= OFFLOAD_MIN_ADVANTAGE_BYTES
    && saved >= Math.ceil(originalBytes * OFFLOAD_MIN_ADVANTAGE_RATIO);
}

/**
 * Replaces every string in a plain-object tree which is byte-identical to the
 * replaced text. Every other value — and every array — is carried through by
 * identity, so host metadata this module has never seen survives untouched.
 */
function redactDuplicates(value, original, replacement, depth) {
  if (depth > DETAILS_MAX_DEPTH || !plain(value)) return value;
  let changed = false;
  const next = {};
  for (const key of Object.keys(value)) {
    const current = ownData(value, key);
    const replaced = current === original ? replacement
      : plain(current) ? redactDuplicates(current, original, replacement, depth + 1)
        : current;
    if (replaced !== current) changed = true;
    next[key] = replaced;
  }
  return changed ? next : value;
}

/**
 * The host-compatible patch for one offload.
 *
 * The acceptance conditions are the validated boundary of this strategy, not
 * a structural guess: the event is a single text block, the candidate carries
 * this strategy's marker, it carries no secret outside a redaction marker and
 * the redactor leaves it unchanged, it is strictly smaller, and every
 * reference token it carries is the canonical bracketed shape.
 *
 * @param {object} event the native `tool_result` event
 * @param {string} candidate the preview text
 * @returns {{ content: object[], details?: object }|undefined}
 */
export function patchOffloadResult(event, candidate) {
  try {
    if (!plain(event) || !Array.isArray(event.content) || event.content.length !== 1) {
      return undefined;
    }
    if (typeof event.toolCallId !== 'string' || event.toolCallId.length === 0) return undefined;
    // The preview is a head copy of the original, so the marker is in its
    // footer, not at byte zero. The marker is still mandatory: a candidate
    // without it is not this strategy's patch.
    if (typeof candidate !== 'string' || !candidate.includes(OFFLOAD_MARKER)) return undefined;
    if (!candidate.includes('[mco-offload-ref:v1]\n[mco-ref:')) return undefined;

    if (containsSecretOutsideMarkers(candidate) || redactTextForStore(candidate) !== candidate) {
      return undefined;
    }
    const block = event.content[0];
    if (!plain(block) || ownData(block, 'type') !== 'text') return undefined;
    const original = ownData(block, 'text');
    if (typeof original !== 'string' || bytesOf(candidate) >= bytesOf(original)) return undefined;

    const details = ownData(event, 'details');
    if (details === undefined || details === null) {
      return Object.freeze({ content: Object.freeze([Object.freeze({ type: 'text', text: candidate })]) });
    }
    // An unmodelled `details` is not guessed at: the event passes through.
    if (!plain(details)) return undefined;
    const patchedDetails = redactDuplicates(details, original, candidate, 0);
    if (patchedDetails === details) {
      // Nothing in `details` duplicated the original, so nothing needs to
      // change and the host's own metadata is simply carried along.
      return Object.freeze({ content: Object.freeze([Object.freeze({ type: 'text', text: candidate })]) });
    }
    return Object.freeze({
      content: Object.freeze([Object.freeze({ type: 'text', text: candidate })]),
      details: Object.freeze(patchedDetails),
    });
  } catch {
    return undefined;
  }
}

/** The counters of this strategy. Content-free names only. */
export function createOffloadCounters() {
  const reasons = Object.create(null);
  const calls = new Set();
  const counter = {
    observedEvents: 0,
    observedUnique: 0,
    eligible: 0,
    eligibleBytes: 0,
    candidates: 0,
    patched: 0,
    originalBytes: 0,
    transmittedBytes: 0,
    restoreCalls: 0,
    restoreBytes: 0,
    restoreFailures: 0,
    storeFailures: 0,
    patchFailures: 0,
    reasons,
    note(code) {
      if (typeof code !== 'string') return;
      reasons[code] = (reasons[code] ?? 0) + 1;
    },
    /**
     * A switch or a branch starts a different session in the same process, so
     * the counts would otherwise be attributed to the wrong session record.
     * The published call ids die with the session they belonged to.
     */
    reset() {
      counter.observedEvents = 0;
      counter.observedUnique = 0;
      counter.eligible = 0;
      counter.eligibleBytes = 0;
      counter.candidates = 0;
      counter.patched = 0;
      counter.originalBytes = 0;
      counter.transmittedBytes = 0;
      counter.restoreCalls = 0;
      counter.restoreBytes = 0;
      counter.restoreFailures = 0;
      counter.storeFailures = 0;
      counter.patchFailures = 0;
      calls.clear();
      for (const key of Object.keys(reasons)) delete reasons[key];
    },
    observe(callId) {
      counter.observedEvents += 1;
      if (typeof callId !== 'string' || callId.length === 0) {
        counter.observedUnique += 1;
      } else if (!calls.has(callId)) {
        calls.add(callId);
        counter.observedUnique += 1;
      }
    },
    snapshot() {
      return Object.freeze({
        observedEvents: counter.observedEvents,
        observedUnique: counter.observedUnique,
        eligible: counter.eligible,
        eligibleBytes: counter.eligibleBytes,
        candidates: counter.candidates,
        patched: counter.patched,
        originalBytes: counter.originalBytes,
        transmittedBytes: counter.transmittedBytes,
        restoreCalls: counter.restoreCalls,
        restoreBytes: counter.restoreBytes,
        restoreFailures: counter.restoreFailures,
        storeFailures: counter.storeFailures,
        patchFailures: counter.patchFailures,
        rejections: Object.freeze({ ...reasons }),
      });
    },
  };
  return counter;
}

/**
 * Installs the strategy and its restore tool.
 *
 * The restore tool is registered at **factory** time: the host validates the
 * tool catalogue before any session event is dispatched, so a tool registered
 * later would never be advertised. Nothing is stored before the first
 * eligible result, and a store that cannot be opened disables the strategy for
 * the session instead of publishing a reference which cannot resolve.
 *
 * @param {object} api the OMP ExtensionAPI
 * @param {object} options
 * @param {object} options.policy a validated policy
 * @param {string} [options.directory] the store directory; defaults to the
 *   platform's per-user originals directory
 * @param {Function} [options.createStore] injection seam for tests
 * @returns {{ active: boolean, snapshot: () => object, flush: () => Promise<void> }}
 */
export function installReadOffload(api, options = {}) {
  const policy = resolveOffloadPolicy(options.policy);
  const counters = options.counters ?? createOffloadCounters();
  const directory = typeof options.directory === 'string' && options.directory.length > 0
    ? options.directory
    : undefined;
  const makeStore = typeof options.createStore === 'function'
    ? options.createStore
    : (target) => createDurableStore({ directory: target, preference: 'files' });

  const inactive = Object.freeze({
    active: false,
    counters,
    snapshot: () => Object.freeze({
      policy: Object.freeze({ ...policy }),
      ...counters.snapshot(),
    }),
    flush: async () => {},
  });
  if (policy.enabled !== true || typeof api?.on !== 'function') return inactive;

  let prompt = null;
  let storeState = null; // { sessionId, lifecycle, core, restore }
  let registering = null;
  const registration = createRestoreToolRegistration();

  const sessionIdOf = (ctx) => {
    try {
      if (ctx?.agent?.kind !== 'main') return null;
      if (typeof ctx?.sessionManager?.getSessionId !== 'function') return null;
      const id = ctx.sessionManager.getSessionId();
      return typeof id === 'string' && SESSION_RE.test(id) ? id : null;
    } catch {
      return null;
    }
  };

  /** Opens the store for the session, at most once per session id. */
  async function ensureSession(sessionId) {
    if (storeState !== null && storeState.sessionId === sessionId) return storeState;
    if (registering !== null) {
      await registering;
      if (storeState !== null && storeState.sessionId === sessionId) return storeState;
    }
    registering = (async () => {
      if (storeState !== null) await closeSession();
      let handle = null;
      try {
        handle = await makeStore(directory);
      } catch {
        counters.storeFailures += 1;
        return;
      }
      if (handle === null || typeof handle?.store?.purge !== 'function') {
        counters.storeFailures += 1;
        return;
      }
      const lifecycle = createDurableStoreLifecycle({ store: handle.store, handle });
      const opened = await lifecycle.open();
      if (opened?.ok !== true) {
        counters.storeFailures += 1;
        await lifecycle.close().catch(() => false);
        return;
      }
      storeState = {
        sessionId,
        lifecycle,
        store: handle.store,
        // Analyse-only registry: no compressor is consulted on this path. The
        // core still owns redaction, persistence, read-back verification and
        // restore, which is exactly what is reused here.
        core: createCoreE2E({
          store: handle.store,
          registry: createCompressorRegistry([]),
          policy: { mode: 'apply' },
        }),
      };
    })();
    try {
      await registering;
    } finally {
      registering = null;
    }
    return storeState;
  }

  /**
   * Drops a copy which no published frame names. A failed removal is not
   * fatal: the session purge at shutdown retries it, and the store keeps a
   * durable pending-deletion record for the next open.
   */
  async function discardPersisted(state, ref) {
    try {
      if (state?.store !== null && typeof state.store?.remove === 'function') {
        await state.store.remove(ref);
      }
    } catch {
      // A pending deletion is the store's own durable work.
    }
  }

  async function closeSession() {
    const current = storeState;
    storeState = null;
    if (current === null) return;
    try {
      await current.lifecycle.purge();
    } catch {
      // A failed purge is durable work for the next open; it is not reported
      // as a confirmed deletion.
    }
    await current.lifecycle.close().catch(() => false);
  }

  const executeRestore = async (_toolCallId, args, _signal, _onUpdate, ctx) => {
    counters.restoreCalls += 1;
    const sessionId = sessionIdOf(ctx);
    const request = ownData(args, 'reference');
    const range = {
      ...(ownData(args, 'chunkId') === undefined ? {} : { chunkId: ownData(args, 'chunkId') }),
      ...(ownData(args, 'startLine') === undefined ? {} : { startLine: ownData(args, 'startLine') }),
      ...(ownData(args, 'endLine') === undefined ? {} : { endLine: ownData(args, 'endLine') }),
      ...(ownData(args, 'offset') === undefined ? {} : { offset: ownData(args, 'offset') }),
      ...(ownData(args, 'limit') === undefined ? {} : { limit: ownData(args, 'limit') }),
    };
    const ranged = Object.keys(range).length > 0;
    if (sessionId === null || storeState === null || storeState.sessionId !== sessionId) {
      counters.restoreFailures += 1;
      return { content: [{ type: 'text', text: '[mco-restore-error: unavailable or unauthorized]' }], isError: true };
    }
    let restored;
    try {
      // The token is decoded with the host's own strict decoder: the bare
      // transcription shape is normalised, and a token of another session or
      // with a manipulated field is refused before the store is touched.
      const ref = parseOmpStoreRef(request, sessionId);
      if (ref === null) {
        counters.restoreFailures += 1;
        return {
          content: [{ type: 'text', text: '[mco-restore-error: reference invalid]' }],
          isError: true,
        };
      }
      restored = await storeState.core.restore(ref, sessionId);
    } catch {
      counters.restoreFailures += 1;
      return { content: [{ type: 'text', text: '[mco-restore-error: original unavailable; reason=unknown]' }], isError: true };
    }
    if (restored?.ok !== true || typeof restored.text !== 'string') {
      counters.restoreFailures += 1;
      return {
        content: [{
          type: 'text',
          text: typeof restored?.text === 'string'
            ? restored.text
            : '[mco-restore-error: original unavailable; reason=unknown]',
        }],
        isError: true,
      };
    }
    if (!ranged) {
      counters.restoreBytes += bytesOf(restored.text);
      return { content: [{ type: 'text', text: restored.text }], isError: false };
    }
    const bytes = Buffer.from(restored.text, 'utf8');
    const slice = resolveV1Slice({ bytes, chunks: chunkBytes(bytes), ...range });
    if (slice.ok !== true) {
      counters.restoreFailures += 1;
      return { content: [{ type: 'text', text: `[mco-restore-error: range invalid; reason=${slice.reason}]` }], isError: true };
    }
    const text = Buffer.from(bytes.subarray(slice.start, slice.end)).toString('utf8');
    counters.restoreBytes += bytesOf(text);
    return { content: [{ type: 'text', text }], isError: false };
  };

  const definition = createOmpRestoreToolDefinition(api, executeRestore, { v1: true });
  if (definition === null) {
    // Without the tool the published reference would be a dead end, so the
    // strategy does not activate at all.
    return inactive;
  }
  try {
    api.registerTool(definition);
    registration.confirm(definition);
  } catch {
    return inactive;
  }

  api.on('before_agent_start', (event) => {
    const next = ownData(event, 'prompt');
    prompt = typeof next === 'string' ? next : null;
    return undefined;
  });
  for (const name of ['session_switch', 'session_branch']) {
    api.on(name, () => {
      prompt = null;
      counters.reset();
      closeSession().catch(() => undefined);
      return undefined;
    });
  }
  api.on('tool_result', async (event, ctx) => {
    const toolCallId = ownData(event, 'toolCallId');
    counters.observe(toolCallId);
    try {
      const sessionId = sessionIdOf(ctx);
      if (sessionId === null) {
        counters.note(OFFLOAD_CODES.SESSION_UNBOUND);
        return undefined;
      }
      const inspected = inspectReadResult({ event, prompt, minBytes: policy.minBytes });
      if (inspected.ok !== true) {
        counters.note(inspected.code);
        return undefined;
      }
      counters.eligible += 1;
      counters.eligibleBytes += bytesOf(inspected.text);

      const state = await ensureSession(sessionId);
      if (state === null || state.sessionId !== sessionId) {
        counters.note(OFFLOAD_CODES.PERSIST_FAILED);
        return undefined;
      }
      // The redacted form is the only form that is stored, and it is the form
      // the preview must quote. The core's `persistOriginal` returns it.
      const persisted = await state.core.persistOriginal(inspected.text, {
        sessionId,
        kind: 'tool-result',
        ...(ownData(event, 'toolName') === undefined ? {} : { toolName: ownData(event, 'toolName') }),
        ...(toolCallId === undefined ? {} : { toolCallId }),
      });
      if (persisted?.ok !== true) {
        counters.storeFailures += 1;
        counters.note(OFFLOAD_CODES.PERSIST_FAILED);
        return undefined;
      }
      // Reversibility is a property of the **stored** bytes, not of the
      // preview. `persisted.text` is what the store actually holds and what
      // restore will return. If redaction changed a single byte, the original
      // is not restorable: a marker claiming otherwise would be a false
      // promise, so the result passes through unchanged and the copy is
      // dropped. This is the one check that cannot be made from the preview.
      if (typeof persisted.text !== 'string' || persisted.text !== inspected.text) {
        await discardPersisted(state, persisted.ref);
        counters.note(OFFLOAD_CODES.SECRET_REFUSED);
        return undefined;
      }
      // The reference is verified before it is published: the core's own
      // write path re-reads the bytes under the same session-bound reference.
      let reference;
      try {
        reference = formatStoreRef(persisted.ref);
      } catch {
        counters.note(OFFLOAD_CODES.REFERENCE_UNVERIFIED);
        return undefined;
      }
      // `persisted.text === inspected.text` was just established, so the
      // preview quotes the same bytes the caller showed and restore returns.
      const preview = buildOffloadPreview({
        text: inspected.text,
        reference,
        queryAware: policy.queryAware,
        prompt: prompt ?? '',
        toolInput: ownData(event, 'input'),
        excerptBudget: policy.excerptBudget,
      });
      const publishable = preview !== null
        && hasOffloadAdvantage(bytesOf(inspected.text), bytesOf(preview.text));
      if (!publishable) {
        // Nothing will quote this reference, so the copy is dropped again: an
        // original no published frame names is storage waste, and a reference
        // nobody can act on is exactly the dead end this path must not create.
        await discardPersisted(state, persisted.ref);
        counters.note(OFFLOAD_CODES.NO_ADVANTAGE);
        return undefined;
      }
      counters.candidates += 1;
      const patch = patchOffloadResult(event, preview.text);
      if (patch === undefined) {
        await discardPersisted(state, persisted.ref);
        counters.patchFailures += 1;
        counters.note(OFFLOAD_CODES.PATCH_REJECTED);
        return undefined;
      }
      counters.patched += 1;
      counters.originalBytes += bytesOf(inspected.text);
      counters.transmittedBytes += bytesOf(preview.text);
      return patch;
    } catch {
      counters.note(OFFLOAD_CODES.PATCH_REJECTED);
      return undefined;
    }
  });

  const flush = async () => {
    if (registering !== null) await registering.catch(() => undefined);
    await closeSession();
  };
  // `session_shutdown` is notification-only with a concurrent 2-second budget:
  // the store teardown is started, never awaited by the host.
  api.on('session_shutdown', () => {
    flush().catch(() => undefined);
    return undefined;
  });

  return Object.freeze({
    active: true,
    counters,
    restoreRegistered: registration.confirmed === true,
    snapshot: () => Object.freeze({ policy: Object.freeze({ ...policy }), ...counters.snapshot() }),
    flush,
  });
}

export default installReadOffload;
