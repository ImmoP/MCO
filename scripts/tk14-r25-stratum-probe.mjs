#!/usr/bin/env node
/**
 * TK-14 / R25 — die **Komprimierbarkeits-Sonde** der Strata.
 *
 * ## Wozu
 *
 * Der R24 hat die Wirkung von MCO an einem Task-Set gemessen, dessen
 * **Komprimierbarkeit unbekannt** war. Zwei der drei Aufgaben enthielten
 * Werkzeugausgaben von 34–1 047 Byte — unterhalb der Mindestgröße von
 * 1 024 Zeichen — und die dritte enthielt ein 37-Byte-Log. Die Folge war,
 * dass der Pilot auf zwei Dritteln seiner Paare **nur die Streuung des
 * Modells** messen konnte.
 *
 * Das R25 dreht die Reihenfolge um: **vor** der Registrierung der
 * Aufgaben wird jede Stratum-Aufgabe **probenweise** komprimiert, und die
 * Stratum-Zuordnung folgt aus dem **gemessenen** Verhalten der
 * Kompression, nicht aus einer Vermutung.
 *
 * ## Die Sonde
 *
 * Die Sonde benutzt den **produktiven** Kompressionskern — dieselben
 * Strategien (`createCompressorSetA()` + `createCompressorSetB()`), dieselbe
 * Policy, denselben Dispatcher — und meldet:
 *
 * | Feld | Bedeutung |
 * |---|---|
 * | `compressed` | die Kompression hat das Ergebnis echt verkleinert |
 * | `strategyId` | die Strategie, die es getan hat |
 * | `originalBytes` / `compressedBytes` | die Größen **vor** und **nach** der Kompression |
 * | `ratio` | das Verhältnis der beiden Größen |
 *
 * Die Sonde ist **offline**: sie ruft keinen Provider, sie startet keinen
 * Host, und sie schreibt **nichts** außerhalb des Speichers.
 *
 * @module scripts/tk14-r25-stratum-probe
 */

import { deriveStoreId } from '../packages/mco-core/src/store/ref.js';
import {
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA,
  createCompressorSetB,
} from '../packages/mco-core/src/index.js';

/**
 * The **strata** of the R25 benchmark.
 *
 * The names are stable and never change meaning.
 */
export const R25_STRATUM = Object.freeze({
  /** The tool output is a **log** — long, repetitive, structured by lines. */
  LOG_INTENSIVE: 'log-intensive',
  /** The tool output is a **large structured document** — a JSON array, a diff, a table. */
  STRUCTURED_LARGE: 'structured-large',
  /** The tool output is **small** — below the minimum size of the compression. */
  NON_COMPRESSIBLE: 'non-compressible-coding',
});

/**
 * The **authority** of the probe's references.
 *
 * A reference carries the store-issued opaque authority, and the core
 * validates its shape. The probe uses a fixed, non-secret value: it
 * writes nothing and resolves nothing.
 */
const PROBE_AUTHORITY = 'b'.repeat(64);

/**
 * The **reference token** of the probe.
 *
 * The real path embeds a reference into the compressed output, and the
 * token costs bytes. The probe uses a token of the same length, so the
 * profitability decision of the strategies is the same as the one of the
 * product path.
 */
const PROBE_TOKEN = `[mco-ref:sha256:${'a'.repeat(64)}]`;

const TOKEN_BYTES = Buffer.byteLength(PROBE_TOKEN, 'utf8');

/**
 * The **persistence gate** of the probe.
 *
 * A class-R strategy cannot synthesise the store-issued opaque
 * authority: the core asks the gate to persist the original and hands
 * the confirmed reference to the strategy. The probe needs the same
 * handshake, otherwise the core declines every class-R strategy and the
 * probe would measure **nothing** — which is exactly the mistake the
 * first version of the probe made.
 *
 * The gate of the probe keeps the original **in memory** and issues a
 * reference of the same shape as the product path. It writes nothing.
 *
 * @param {string} text the text of the tool result
 * @returns {Promise<object>} the acknowledged reference
 */
async function acknowledge(input) {
  const text = input.text;
  return {
    ok: true,
    // The **confirmation binds the reference to those bytes**: the id is
    // the content id of the persisted text and the size is its byte
    // length. The core verifies both — a reference for other content
    // would publish a placeholder resolving to the wrong original.
    ref: {
      id: deriveStoreId(text),
      kind: 'tool-result',
      sizeBytes: Buffer.byteLength(text, 'utf8'),
      sessionId: input.sessionId,
      authority: PROBE_AUTHORITY,
    },
    persistedText: text,
  };
}

/**
 * The **core** of the probe: the same strategies and the same policy as
 * the product path.
 *
 * @returns {object} the compression core
 */
function coreOf() {
  return createCompressionCore({
    registry: createCompressorRegistry([
      ...createCompressorSetA(),
      ...createCompressorSetB(),
    ]),
    persistence: { persist: acknowledge },
    // The **apply** mode: the default of the core is `analyze`, which
    // measures without ever compressing. The product adapter sets
    // `policy: { mode: 'apply' }` (see `tk12-reference-adapter.js`), and
    // the probe must use the same mode — otherwise it would measure
    // `MCO_COMPRESS_ANALYZE_ONLY` and report "nothing compressible" for
    // every content, including the ones the product compresses.
    policy: { mode: 'apply' },
  });
}

/**
 * The **probe** of one text.
 *
 * The probe asks the product's compression core whether it can compress
 * the text, and it measures the result. A strategy which refuses — because
 * the output would not be strictly smaller — is **not** a failure: the
 * profitability guard of the strategy is working.
 *
 * @param {string} text the text of the tool result
 * @returns {Promise<object>} the probe
 */
export async function probeText(text) {
  const core = coreOf();
  const originalBytes = Buffer.byteLength(text, 'utf8');
  const result = await core.compress(text, {
    // The **signals** of the product path: without a `sessionId` the
    // persistence gate is refused and the core declines every class-R
    // strategy — the probe would then measure nothing.
    sessionId: 'r25-probe',
    kind: 'tool-result',
    toolHint: 'bash',
    toolName: 'bash',
    toolCallId: 'r25-probe',
  });
  const compressedText = typeof result?.text === 'string' ? result.text : null;
  const compressedBytes = compressedText === null
    ? null
    : Buffer.byteLength(compressedText, 'utf8');
  const profitable = compressedBytes !== null && compressedBytes < originalBytes;
  return {
    originalBytes,
    compressedBytes,
    ratio: compressedBytes === null ? null : compressedBytes / originalBytes,
    compressed: profitable,
    profitable,
    strategyId: result?.strategyId ?? result?.appliedStrategyId ?? null,
    // The **token cost**: the reference token is part of the output and
    // is therefore part of the decision.
    tokenBytes: TOKEN_BYTES,
    diagnostic: result?.diagnostic ?? null,
    note:
      'the probe measures the strategy behaviour on this text; it does not run a host and does '
      + 'not contact a provider',
  };
}

/**
 * The **probe** of a workspace: every file which the agent would read
 * through a shell.
 *
 * The probe reports the **best** strategy per file and the sum over the
 * files. A workspace whose biggest file is below the minimum size cannot
 * be compressed, no matter which strategy is tried.
 *
 * @param {Readonly<Record<string, string>>} files the workspace files
 * @returns {Promise<object>} the probe of the workspace
 */
export async function probeWorkspace(files) {
  const entries = Object.entries(files ?? {});
  const probes = [];
  for (const [filePath, content] of entries) {
    probes.push({ filePath, ...(await probeText(content)) });
  }
  const compressible = probes.filter((probe) => probe.compressed === true);
  const totalOriginal = probes.reduce((sum, probe) => sum + probe.originalBytes, 0);
  const totalCompressed = probes.reduce(
    (sum, probe) => sum + (probe.compressed ? probe.compressedBytes : probe.originalBytes),
    0,
  );
  const largest = probes.reduce(
    (largest, probe) => (probe.originalBytes > largest.originalBytes ? probe : largest),
    { originalBytes: 0, compressedBytes: 0, compressed: false },
  );
  return {
    files: probes,
    fileCount: probes.length,
    compressibleFiles: compressible.length,
    totalOriginalBytes: totalOriginal,
    totalCompressedBytes: totalCompressed,
    ratio: totalOriginal > 0 ? totalCompressed / totalOriginal : null,
    largestFileBytes: largest.originalBytes,
    largestFileCompressed: largest.compressed === true,
    compressible: compressible.length > 0,
  };
}

/**
 * The **stratum** of a workspace probe.
 *
 * The assignment follows the **measurement**:
 *
 * | Befund | Stratum |
 * |---|---|
 * | mindestens eine Datei wird komprimiert **und** die Aufgabe ist vom Typ „log" | `log-intensive` |
 * | mindestens eine Datei wird komprimiert, Aufgabe ist vom anderen Typ | `structured-large` |
 * | keine Datei wird komprimiert | `non-compressible-coding` |
 *
 * @param {object} probe the probe of the workspace
 * @param {string} kind the declared kind of the task
 * @returns {string} the stratum
 */
export function stratumOf(probe, kind) {
  if (probe?.compressible !== true) return R25_STRATUM.NON_COMPRESSIBLE;
  if (kind === 'log' || kind === 'log-intensive') return R25_STRATUM.LOG_INTENSIVE;
  return R25_STRATUM.STRUCTURED_LARGE;
}
