/**
 * TK-14 / R8 — the **evidence completeness** of an aborted arm.
 *
 * ## The gap this module closes
 *
 * The restore gate runs **before** the quality checks and **before** the
 * compression validation (`scripts/real-model-pilot.mjs`: the restore gate
 * precedes the `qualityChecks` / `diagnosis` / `compressionGate` block).
 * An arm which aborted there therefore carried:
 *
 * ```json
 * { "quality": null, "solution": null, "diagnosis": null, "compressionGate": null }
 * ```
 *
 * — the values the artifact was **promised** to carry were gone, even
 * though the transcript which determines them was already on disk. The
 * task quality of the other arm was UNKNOWN for a reason which had
 * nothing to do with the data: the check never ran.
 *
 * This module computes the evidence of an arm **from the transcript**,
 * independently of where the arm aborted. It answers one question: *which
 * of the promised values can be determined from what was recorded?*
 *
 * ## The rule
 *
 * A value is **determined** when it can be computed from the session
 * files and the extension's counters. A value which cannot be computed is
 * reported as **`UNKNOWN`** — an explicit marker, never `null` and never a
 * guess. The distinction matters: `null` reads as "not measured", and
 * `UNKNOWN` reads as "not determinable from what was recorded", which is
 * a different and weaker claim.
 *
 * The **measured** tokens are never touched here. This module adds
 * evidence; it never removes a figure the provider already reported.
 *
 * ## What is determined, and from where
 *
 * | evidence | source | determinable without the gate |
 * | --- | --- | --- |
 * | provider usage | the session's usage entries | yes |
 * | task quality | the model's own answer | yes |
 * | compression diagnosis | the extension's counters | yes |
 * | restore diagnosis | the transcript's restore calls | yes |
 * | abort cause | the abort itself | yes |
 */

/**
 * The explicit marker for a value which cannot be determined.
 *
 * It is a **string**, not `null`: a reader must be able to tell "the
 * artifact does not know" apart from "the artifact measured zero".
 */
export const UNKNOWN = 'UNKNOWN';

/**
 * The **promised** evidence of one arm — the fields the artifact must
 * carry whatever happened to the arm.
 */
export const PROMISED_EVIDENCE = Object.freeze([
  'providerUsage',
  'taskQuality',
  'compressionDiagnosis',
  'restoreDiagnosis',
  'agentTurns',
  'toolCalls',
  'route',
  'fallback',
  'abortCause',
]);

/**
 * The **route observation** of an arm: which models the session saw and
 * whether any of them was a fallback.
 *
 * @param {readonly string[]} sessionFiles the raw session file contents
 * @returns {{ models: string[], fallbacks: Array<{ model: string|null }>, observed: boolean }}
 */
export function routeEvidence(sessionFiles) {
  const models = [];
  const fallbacks = [];
  for (const content of sessionFiles ?? []) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'model_change') continue;
      const model = typeof entry.model === 'string' ? entry.model : null;
      if (model !== null && !models.includes(model)) models.push(model);
      if (entry.resolvedModelIsFallback === true) fallbacks.push({ model });
    }
  }
  return { models, fallbacks, observed: models.length > 0 };
}

/**
 * The **tool calls** of an arm: how many calls the agent made, and by
 * which tool.
 *
 * The count is read from the session's tool-call messages, so it is a
 * **measurement** of the transcript and not a model of it.
 *
 * @param {readonly string[]} sessionFiles the raw session file contents
 * @returns {{ total: number, byTool: Record<string, number> }}
 */
export function toolCallEvidence(sessionFiles) {
  const byTool = {};
  let total = 0;
  for (const content of sessionFiles ?? []) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'message') continue;
      const message = entry.message ?? {};
      if (message.role !== 'assistant') continue;
      const blocks = Array.isArray(message.content) ? message.content : [];
      for (const block of blocks) {
        if (block?.type !== 'toolCall') continue;
        const name = typeof block.name === 'string' ? block.name : UNKNOWN;
        byTool[name] = (byTool[name] ?? 0) + 1;
        total += 1;
      }
    }
  }
  return { total, byTool };
}

/**
 * The **restore diagnosis** of an arm, read from the transcript.
 *
 * The transcript records every restore call the agent made and the host's
 * answer. The counts are therefore **measured**, even when the pilot's
 * own restore gate never ran.
 *
 * @param {readonly string[]} sessionFiles the raw session file contents
 * @returns {{ calls: number, successes: number, failures: number,
 *   restoreToolCalls: number }}
 */
export function restoreEvidence(sessionFiles) {
  let calls = 0;
  let successes = 0;
  let failures = 0;
  let restoreToolCalls = 0;
  for (const content of sessionFiles ?? []) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'message') continue;
      const message = entry.message ?? {};
      if (message.role === 'assistant') {
        const blocks = Array.isArray(message.content) ? message.content : [];
        for (const block of blocks) {
          if (block?.type === 'toolCall' && block?.name === 'mco_restore_original') {
            restoreToolCalls += 1;
          }
        }
      }
      if (message.role !== 'toolResult') continue;
      if (message.toolName !== 'mco_restore_original') continue;
      calls += 1;
      if (message.isError === false) successes += 1;
      else failures += 1;
    }
  }
  return { calls, successes, failures, restoreToolCalls };
}

/**
 * The **agent turns** of an arm: how many assistant turns the transcript
 * records.
 *
 * @param {readonly string[]} sessionFiles the raw session file contents
 * @returns {number}
 */
export function agentTurnEvidence(sessionFiles) {
  let turns = 0;
  for (const content of sessionFiles ?? []) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type === 'message' && entry?.message?.role === 'assistant') turns += 1;
    }
  }
  return turns;
}

/**
 * The **evidence completeness** of one arm.
 *
 * The function answers: *which of the promised values can be determined
 * from what was recorded?* Every entry is either the determined value or
 * the explicit `UNKNOWN` marker.
 *
 * The values are taken from the **already computed** diagnostics wherever
 * they exist, and computed here otherwise. Nothing is estimated: a value
 * which cannot be derived from the transcript is `UNKNOWN`.
 *
 * @param {object} options
 * @param {readonly string[]} options.sessionFiles the raw session file contents
 * @param {object|null} [options.extensionReport] the extension's lifecycle report
 * @param {object|null} [options.usage] the arm's usage report
 * @param {object|null} [options.quality] the quality checks, when they ran
 * @param {object|null} [options.diagnosis] the compression diagnosis, when it ran
 * @param {object|null} [options.restoreChecks] the restore diagnosis, when it ran
 * @param {object|null} [options.abort] the arm's abort, when it ended in one
 * @param {'bypass'|'mco'} [options.arm]
 * @param {((sessionFiles: readonly string[], arm: string) => object|null)} [options.qualityOf]
 *   the pilot's quality computation, injected to keep the dependency one-way
 * @returns {{ complete: boolean, gaps: string[], evidence: object }}
 */
export function evidenceCompleteness({
  sessionFiles = [],
  extensionReport = null,
  usage = null,
  quality = null,
  diagnosis = null,
  restoreChecks = null,
  abort = null,
  arm = 'mco',
  qualityOf = null,
} = {}) {
  const gaps = [];
  const evidence = {};

  // The **provider usage**: the ledger's own report, when it ran. It is
  // the measured figure and it is never replaced.
  if (usage !== null && usage !== undefined) {
    evidence.providerUsage = usage;
  } else {
    evidence.providerUsage = UNKNOWN;
    gaps.push('providerUsage');
  }

  // The **task quality**: the two checks are independent of the restore
  // gate, and the model's own answer is in the transcript. The quality is
  // therefore computable even when the gate aborted before the check ran.
  if (quality !== null && quality !== undefined) {
    evidence.taskQuality = quality;
  } else {
    evidence.taskQuality = taskQualityFromTranscript(sessionFiles, arm, qualityOf);
    if (evidence.taskQuality === UNKNOWN) gaps.push('taskQuality');
  }

  // The **compression diagnosis**: the extension's counters plus the
  // transcript's own analysis. Both are on disk before the gate runs.
  if (diagnosis !== null && diagnosis !== undefined) {
    evidence.compressionDiagnosis = diagnosis;
  } else {
    evidence.compressionDiagnosis = extensionReport?.diagnosis ?? UNKNOWN;
    if (evidence.compressionDiagnosis === UNKNOWN) gaps.push('compressionDiagnosis');
  }

  // The **restore diagnosis**: the pilot's own per-reference entries when
  // the gate ran, otherwise the transcript's restore calls. The counts
  // are measured; they are not a verdict on the bytes.
  if (restoreChecks !== null && restoreChecks !== undefined) {
    evidence.restoreDiagnosis = restoreChecks;
  } else {
    const counts = restoreEvidence(sessionFiles);
    evidence.restoreDiagnosis = counts.calls === 0
      ? { calls: 0, successes: 0, failures: 0, restoreToolCalls: 0 }
      : counts;
    if (evidence.restoreDiagnosis === UNKNOWN) gaps.push('restoreDiagnosis');
  }

  // The **turns** and the **tool calls**: counted from the transcript.
  const turns = agentTurnEvidence(sessionFiles);
  const calls = toolCallEvidence(sessionFiles);
  evidence.agentTurns = turns;
  evidence.toolCalls = calls.total;
  evidence.toolCallsByTool = calls.byTool;

  // The **route** and the **fallback**: the session's model changes.
  const route = routeEvidence(sessionFiles);
  evidence.route = route.models.length === 0 ? UNKNOWN : route.models;
  evidence.fallback = route.fallbacks;

  // The **abort cause**: the abort itself, when the arm ended in one.
  evidence.abortCause = abort === null || abort === undefined
    ? UNKNOWN
    : { code: abort.code ?? null, at: abort.at ?? null, detail: abort.detail ?? null };

  return {
    complete: gaps.length === 0,
    gaps,
    evidence,
  };
}

/**
 * The **task quality** computed from the transcript alone.
 *
 * The check is the same one the pilot runs at the end of an arm: the
 * model's **own** answer is read, never the tool output. It is computed
 * here so that an arm which aborted at the restore gate still carries the
 * quality the transcript determines.
 *
 * The computation is **injected by the caller**: the pilot owns the
 * quality checks and passes them in, so the dependency stays one-way —
 * the pilot knows this module, this module does not know the pilot.
 *
 * @param {readonly string[]} sessionFiles the raw session file contents
 * @param {'bypass'|'mco'} arm
 * @param {((sessionFiles: readonly string[], arm: string) => object|null)} qualityOf
 * @returns {object|string} the quality checks, or `UNKNOWN`
 */
export function taskQualityFromTranscript(sessionFiles, arm, qualityOf) {
  if (typeof qualityOf !== 'function') return UNKNOWN;
  const checks = qualityOf(sessionFiles, arm);
  return checks === null || checks === undefined ? UNKNOWN : checks;
}
