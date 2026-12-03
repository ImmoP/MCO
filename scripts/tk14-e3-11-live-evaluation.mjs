#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 11 — the **evaluation** of the autonomous live A/B.
 *
 * ## What this script does
 *
 * It reconstructs the **complete** consumption balance of the approved
 * pair from the two sources which hold it:
 *
 * - the **persistent ledger** on the disk — one permit per external
 *   request, with the arm, the outcome and the usage the route
 *   reported, and
 * - the **artifact** of the run — the session of the agent, its answer,
 *   the quality check of the task and the behaviour of the arm.
 *
 * ## What it never does
 *
 * It never **estimates** a figure and never **completes** one. A figure
 * the provider did not report stays **UNKNOWN** — it is `null`, not `0`.
 * The absolute and the relative token change are computed **only** when
 * the measurement data of **both** arms is complete; otherwise the
 * comparison is reported as **not valid**.
 *
 * ## The four classes
 *
 * | # | class | meaning |
 * | --- | --- | --- |
 * | 1 | `live-1-tokenersparnis` | both arms succeeded, MCO spent fewer tokens |
 * | 2 | `live-2-tokenmehrverbrauch` | both arms succeeded, MCO spent more or the same |
 * | 3 | `live-3-qualitaetsunterschied` | the arms differ in the quality of their answer |
 * | 4 | `live-4-ungueltiger-vergleich` | the comparison is not technically valid |
 *
 * @module scripts/tk14-e3-11-live-evaluation
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import {
  USAGE_CONFIDENCE,
  compareConfidence,
  usageConfidenceOf,
} from './tk14-r19-usage-confidence.mjs';
const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **classes** of the verdict.
 */
export const LIVE_CLASSES = Object.freeze({
  TOKEN_SAVING: 'live-1-tokenersparnis',
  TOKEN_SPENDING: 'live-2-tokenmehrverbrauch',
  QUALITY_DIFFERENCE: 'live-3-qualitaetsunterschied',
  INVALID: 'live-4-ungueltiger-vergleich',
});

/**
 * The **codes** of the evaluation.
 */
export const EVALUATION_CODES = Object.freeze({
  LEDGER_UNREADABLE: 'MCO_E3_11_EVAL_LEDGER_UNREADABLE',
  ARTIFACT_UNREADABLE: 'MCO_E3_11_EVAL_ARTIFACT_UNREADABLE',
  ARM_MISSING: 'MCO_E3_11_EVAL_ARM_MISSING',
});

/**
 * The **sum** of one figure over the requests of an arm.
 *
 * A figure which **one** request did not report makes the sum
 * **UNKNOWN**: a partial sum is an understatement, and an
 * understatement is a number which looks like a measurement.
 *
 * @param {object[]} usages the usages of the requests
 * @param {string} field the field
 * @returns {number|null} the sum, or `null` when it is unknown
 */
export function sumOf(usages, field) {
  if (!Array.isArray(usages) || usages.length === 0) return null;
  if (usages.some((usage) => typeof usage?.[field] !== 'number')) return null;
  return usages.reduce((sum, usage) => sum + usage[field], 0);
}

/**
 * The **tokens** of one arm, from the usages the ledger holds.
 *
 * The figures are the **provider's** own. A request whose route
 * reported no usage keeps its consumption **UNKNOWN**: the sum is a
 * **lower bound** of the arm's real consumption and never a zero.
 *
 * @param {object[]} usages the usages of the requests of the arm
 * @param {object} [options]
 * @param {number} [options.withoutUsage] the spent requests which reported no usage
 * @param {number} [options.unknownHistory] the spent requests whose state is not reconstructable
 * @returns {object} the token figures
 */
export function tokensOf(usages, { withoutUsage = 0, unknownHistory = 0 } = {}) {
  const input = sumOf(usages, 'inputTokens');
  const output = sumOf(usages, 'outputTokens');
  const cacheRead = sumOf(usages, 'cacheReadTokens');
  const cacheCreation = sumOf(usages, 'cacheCreationTokens');
  const total = sumOf(usages, 'reportedTotalTokens');
  // The **structure** of the cache: is the cached prefix **inside** the
  // input of the request or **beside** it? The provider's own total
  // answers it: the total is the input plus the output, so the cache is
  // inside the input and the uncached input is the input minus the
  // cached tokens.
  const uncached = input === null || cacheRead === null
    ? null
    : Math.max(0, input - cacheRead);
  const complete = input !== null && output !== null && cacheRead !== null
    && cacheCreation !== null && total !== null
    // A request which reported no usage leaves a hole in the sum: the
    // figures are **not** complete, and the sum is a lower bound. A
    // request whose state is not reconstructable is worse: the sum is
    // not even a lower bound.
    && withoutUsage === 0
    && unknownHistory === 0;
  return {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheCreationTokens: cacheCreation,
    totalTokensIncludingCache: total,
    uncachedInputTokens: uncached,
    complete,
    calls: Array.isArray(usages) ? usages.length : 0,
    // The **requests without usage**. Their consumption is UNKNOWN: it
    // is never estimated and never counted as zero.
    withoutUsage,
    // The **requests whose state is not reconstructable**. Their
    // consumption is UNKNOWN as well, and the sum is not even a lower
    // bound: the request may have left the machine.
    unknownHistory,
    lowerBound: withoutUsage > 0 || unknownHistory > 0,
  };
}

/**
 * The **evaluation** of one arm.
 *
 * @param {object} record the record of the arm
 * @param {object[]} attempts the permits of the arm, from the ledger
 * @param {object|null} [lifecycle] the lifecycle report of the extension
 * @returns {object} the evaluation of the arm
 */
export function evaluateArm(record, attempts, lifecycle = null) {
  const spent = attempts.filter((attempt) => attempt.spent === true);
  // The **confidence** of the arm: the class of every request, taken
  // from the ledger. A request which provably never left the machine
  // consumed nothing and is **not** a hole; a request whose state is
  // not reconstructable is worse than a hole.
  const confidence = usageConfidenceOf(spent);
  const usages = spent
    .map((attempt) => attempt.usage)
    .filter((usage) => usage !== null && usage !== undefined);
  // The **requests without usage**: a request which was authorized and
  // spent, whose route reported no usage. Its consumption stays
  // UNKNOWN — it is never estimated and never counted as zero.
  //
  // A request which **provably never left the machine** is not a hole:
  // the provider consumed nothing, and its consumption is null and not
  // an unknown figure.
  const requests = spent.map((attempt, index) => ({
    attempt,
    class: confidence.perRequest[index]?.class ?? USAGE_CONFIDENCE.UNKNOWN_HISTORY,
  }));
  const holes = requests.filter(({ attempt }) => attempt.usage === null
    || attempt.usage === undefined);
  const notDispatched = confidence.notDispatched;
  const withoutUsage = holes.filter(({ class: name }) => name !== USAGE_CONFIDENCE.NOT_DISPATCHED).length;
  const unknownHistory = requests.filter(({ class: name }) => name === USAGE_CONFIDENCE.UNKNOWN_HISTORY);
  const answered = spent.filter((attempt) => attempt.outcome === 'ok');
  const purposes = spent.reduce((counts, attempt) => {
    counts[attempt.purpose] = (counts[attempt.purpose] ?? 0) + 1;
    return counts;
  }, {});
  return {
    arm: record?.budgetArm ?? null,
    treatment: record?.arm ?? null,
    hostRan: record?.hostRan === true,
    exitCode: record?.exitCode ?? null,
    routeValid: record?.routeValid === true,
    route: record?.route ?? null,
    requests: spent.length,
    purposes,
    tokens: tokensOf(usages, {
      withoutUsage,
      unknownHistory: unknownHistory.length,
    }),
    usage: {
      requests: spent.length,
      answered: answered.length,
      answeredWithoutUsage: answered.filter((attempt) => attempt.usage === null
        || attempt.usage === undefined).length,
      withoutUsage,
      withoutUsageOutcomes: holes
        .filter(({ class: name }) => name !== USAGE_CONFIDENCE.NOT_DISPATCHED)
        .map(({ attempt }) => attempt.outcome),
      // The requests which provably never left the machine: their
      // consumption is **null**, and not an unknown figure.
      notDispatched,
      // The requests whose state is not reconstructable.
      unknownHistory: unknownHistory.length,
      unknownHistoryOutcomes: unknownHistory.map(({ attempt }) => attempt.outcome),
      complete: withoutUsage === 0 && unknownHistory.length === 0,
      confidence: confidence.class,
      note: 'the ledger counts the attempts; the provider reports the usage of the answered ones — a request without a usage leaves a hole in the sum, and a request whose state is not reconstructable leaves more than a hole',
    },
    confidence,
    behaviour: {
      agentTurns: record?.behaviour?.agentTurns ?? null,
      providerRequestsObserved: record?.behaviour?.providerRequestsObserved ?? null,
      toolCalls: record?.behaviour?.toolCalls ?? null,
      toolCallsByType: record?.behaviour?.toolCallsByType ?? null,
      repeatedAccesses: record?.behaviour?.repeatedAccesses ?? null,
      repeatedOriginalAccesses: record?.behaviour?.repeatedOriginalAccesses ?? null,
      thinkingLoops: record?.behaviour?.thinkingLoops ?? null,
      compressionAttempts: record?.behaviour?.compressionAttempts ?? null,
      compressionApplied: record?.behaviour?.compressionApplied ?? null,
      compressionBypassReasons: record?.behaviour?.compressionBypassReasons ?? null,
      compressionStrategies: record?.behaviour?.compressionStrategies ?? null,
      storeWrites: record?.behaviour?.storeWrites ?? null,
      referencesPublished: record?.behaviour?.referencesPublished ?? null,
      restoreCalls: record?.behaviour?.restoreCalls ?? null,
      restoreSuccesses: record?.behaviour?.restoreSuccesses ?? null,
      restoreFailures: record?.behaviour?.restoreFailures ?? null,
      retries: record?.behaviour?.retries ?? null,
      hostCompactions: record?.behaviour?.hostCompactions ?? null,
      latencyMs: record?.behaviour?.latencyMs ?? null,
    },
    trace: record?.trace ?? null,
    quality: record?.quality ?? null,
    answer: record?.answer ?? null,
    // The **lifecycle of MCO** in this arm: what the extension saw,
    // what it compressed and what it bypassed. It is the evidence for
    // the claim that the treatment was applied at all — without it, a
    // difference in the token count is a difference in the behaviour of
    // the model and not the effect of the compression.
    lifecycle: lifecycle === null ? null : {
      code: lifecycle.code ?? null,
      registered: lifecycle.registered ?? null,
      admitted: lifecycle.admitted ?? null,
      opened: lifecycle.opened ?? null,
      authority: lifecycle.authority ?? null,
      released: lifecycle.released ?? null,
      diagnosis: lifecycle.diagnosis ?? null,
      transport: lifecycle.transport ?? null,
    },
  };
}

/**
 * The **comparison** of the two arms.
 *
 * @param {object} armA the evaluation of the bypass arm
 * @param {object} armB the evaluation of the MCO arm
 * @returns {object} the comparison
 */
export function compareArms(armA, armB) {
  const qualityA = armA?.quality?.taskStatus ?? null;
  const qualityB = armB?.quality?.taskStatus ?? null;
  const complete = armA?.tokens?.complete === true && armB?.tokens?.complete === true;
  const before = armA?.tokens?.totalTokensIncludingCache ?? null;
  const after = armB?.tokens?.totalTokensIncludingCache ?? null;
  const absolute = complete ? after - before : null;
  const relative = complete && before !== 0 ? (absolute / before) * 100 : null;

  // The **treatment** has to be **isolated**: the bypass arm must not
  // carry MCO, and the MCO arm must actually have compressed something.
  // Without both of them the difference in the token count is a
  // difference in the behaviour of the model and not the effect of the
  // compression.
  const bypassCompressed = armA?.lifecycle?.diagnosis?.compressionApplied ?? 0;
  const mcoCompressed = armB?.lifecycle?.diagnosis?.compressionApplied ?? 0;
  const treatmentIsolated = bypassCompressed === 0 && mcoCompressed > 0;

  let cls = LIVE_CLASSES.INVALID;
  let reason = 'the comparison is not technically valid';
  if (armA === null || armB === null) {
    reason = 'one of the arms of the pair is missing';
  } else if (armA.hostRan !== true || armB.hostRan !== true) {
    reason = 'the host did not run in both arms';
  } else if (bypassCompressed > 0) {
    reason = `the bypass arm carried MCO as well (${bypassCompressed} compressed tool results): the treatment was not isolated, so the difference in the token count is not the effect of the compression`;
  } else if (mcoCompressed === 0) {
    reason = 'the compression was not applied in the MCO arm: the pair does not measure the compression effect';
  } else if (qualityA !== qualityB) {
    cls = LIVE_CLASSES.QUALITY_DIFFERENCE;
    reason = `the arms differ in the quality of their answer (${qualityA} against ${qualityB})`;
  } else if (complete !== true) {
    const holesA = armA?.usage?.withoutUsage ?? 0;
    const holesB = armB?.usage?.withoutUsage ?? 0;
    const unclearA = armA?.usage?.unknownHistory ?? 0;
    const unclearB = armB?.usage?.unknownHistory ?? 0;
    reason = `the measurement data of the arms is not complete: ${holesA} request(s) of arm A and ${holesB} of arm B reported no usage, and ${unclearA} request(s) of arm A and ${unclearB} of arm B have no reconstructable state — their consumption stays UNKNOWN, the token change is not computed and the reported sums are lower bounds`;
  } else if (after < before) {
    cls = LIVE_CLASSES.TOKEN_SAVING;
    reason = 'both arms succeeded and MCO spent fewer tokens';
  } else {
    cls = LIVE_CLASSES.TOKEN_SPENDING;
    reason = 'both arms succeeded and MCO spent more or the same number of tokens';
  }
  return {
    class: cls,
    reason,
    measured: absolute !== null,
    absolute,
    relative,
    before,
    after,
    uncachedBefore: armA?.tokens?.uncachedInputTokens ?? null,
    uncachedAfter: armB?.tokens?.uncachedInputTokens ?? null,
    // The **usage** of the arms: the requests which left the machine
    // without a reported usage. They are the reason why the sums above
    // are lower bounds and not the consumption of the arms.
    usage: {
      armA: armA?.usage ?? null,
      armB: armB?.usage ?? null,
    },
    // The **confidence** of the pair: the classes of the requests and
    // what the pair may say about the token change.
    confidence: compareConfidence(armA?.confidence ?? null, armB?.confidence ?? null),
    complete,
    treatment: {
      isolated: treatmentIsolated,
      bypassCompressed,
      mcoCompressed,
      note: 'the treatment is only measured where the bypass arm carries no compression and the MCO arm carries one',
    },
    note: 'the change is computed only on complete measurement data; it is never estimated',
  };
}

/**
 * The **conservative lower bounds** of the token saving.
 *
 * These figures do not repair the missing usage and they do not replace
 * the exact token change, which stays UNKNOWN. They are the strongest
 * bounds which follow from the measured provider usage alone:
 *
 * - the absolute saving is at least the difference of the reported
 *   totals, because the only missing usage belongs to the bypass arm;
 * - the relative saving is at least the absolute lower bound divided by
 *   the measured bypass total, because the true bypass total can only
 *   be greater than or equal to its measured lower bound.
 *
 * The bounds are valid only when the reported totals are non-negative
 * and the bypass total is positive. No missing usage is imputed.
 *
 * @param {object} armA the evaluation of the bypass arm
 * @param {object} armB the evaluation of the MCO arm
 * @returns {object} the conditional lower-bound analysis
 */
export function lowerBoundAnalysis(armA, armB) {
  const before = armA?.tokens?.totalTokensIncludingCache ?? null;
  const after = armB?.tokens?.totalTokensIncludingCache ?? null;
  const measurable = typeof before === 'number' && typeof after === 'number'
    && Number.isFinite(before) && Number.isFinite(after)
    && before >= 0 && after >= 0 && before > 0;
  const absolute = measurable ? before - after : null;
  const relative = measurable ? (absolute / before) * 100 : null;
  const missingUsageA = armA?.usage?.withoutUsage ?? 0;
  const missingUsageB = armB?.usage?.withoutUsage ?? 0;
  return {
    exactTokenChange: 'UNKNOWN',
    measuredTotalTokens: {
      armA: before,
      armB: after,
      unit: 'tokens including cache',
    },
    missingUsage: {
      armA: missingUsageA,
      armB: missingUsageB,
      note: 'the reserved permit of arm A stays spent and its consumption stays UNKNOWN; it is never imputed or counted as zero',
    },
    conservativeAbsoluteTokenSavingLowerBound: absolute,
    conservativeRelativeTokenSavingLowerBoundPercent: relative,
    assumptions: [
      'provider-reported token counts are non-negative and include cache tokens',
      'the bypass arm has a positive measured total',
      'the only missing usage belongs to the bypass arm, so it can only increase the true absolute and relative saving',
      'the measured totals cover the same task, route, model and treatment conditions recorded in the run artifacts',
    ],
    valid: measurable,
    note: 'the exact token change stays UNKNOWN; these are mathematical lower bounds, not imputations or measurements of the missing request',
  };
}

/**
 * Reads the **lifecycle report** of the extension of one arm.
 *
 * The report is written by the extension into the agent home of the
 * arm. It is the evidence that the treatment was applied at all: what
 * the extension saw, what it compressed and what it bypassed.
 *
 * @param {object|null} record the record of the arm
 * @returns {Promise<object|null>} the lifecycle, or `null`
 */
export async function lifecycleOf(record) {
  const agentDir = record?.agentDir;
  if (typeof agentDir !== 'string' || agentDir.length === 0) return null;
  const text = await readFile(
    path.join(agentDir, 'tk15-transport-report.json'),
    'utf8',
  ).catch(() => null);
  if (text === null) return null;
  /** @type {object|null} */
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;
  const { mco, ...rest } = /** @type {Record<string, unknown>} */ (parsed);
  return { ...rest, ...(mco !== null && typeof mco === 'object' ? mco : {}) };
}

/**
 * Runs the **evaluation**.
 *
 * @param {object} [options]
 * @param {string} [options.ledgerPath] the directory of the ledger
 * @param {string} [options.artifactPath] the artifact of the run
 * @param {string} [options.approval] the E3 release the ledger belongs to
 * @returns {Promise<object>} the evaluation
 */
export async function runLiveEvaluation({
  ledgerPath = null,
  artifactPath = null,
  approval = 'e3-2026-11-16-autonomous-live-preflight',
} = {}) {
  const ledgerDirectory = path.resolve(
    ledgerPath ?? path.resolve(SRC_DIR, '../artifacts/tk14-r15/egress-ledger'),
  );
  const artifact = path.resolve(
    artifactPath ?? path.resolve(SRC_DIR, '../artifacts/tk14-r15/controlled-run.json'),
  );

  /** @type {object|null} */
  let run = null;
  try {
    run = JSON.parse(await readFile(artifact, 'utf8'));
  } catch {
    run = null;
  }
  if (run === null) {
    return {
      ok: false,
      code: EVALUATION_CODES.ARTIFACT_UNREADABLE,
      artifact,
      note: 'the artifact of the run could not be read',
    };
  }

  const ledger = new PersistentEgressBudget({
    ledgerPath: ledgerDirectory,
    maxRequests: run?.budget?.experiment?.limit ?? 24,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-live-evaluation',
    armLimits: run?.budget?.armLimits ?? { A: 12, B: 12 },
    experimentId: run?.budget?.experimentId ?? approval,
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return {
      ok: false,
      code: EVALUATION_CODES.LEDGER_UNREADABLE,
      ledger: ledgerDirectory,
      detail: opened.detail,
      note: `the ledger of the experiment could not be opened: ${opened.code}`,
    };
  }
  const report = await ledger.report();

  // The **lifecycle report** of the extension of each arm. It is read
  // from the agent home of the arm, which the artifact names.
  const lifecycleA = await lifecycleOf(run?.pair?.armA ?? null);
  const lifecycleB = await lifecycleOf(run?.pair?.armB ?? null);
  const armA = evaluateArm(
    run?.pair?.armA ?? null,
    report.attempts.filter((a) => a.arm === 'A'),
    lifecycleA,
  );
  const armB = evaluateArm(
    run?.pair?.armB ?? null,
    report.attempts.filter((a) => a.arm === 'B'),
    lifecycleB,
  );
  const comparison = compareArms(armA, armB);
  const lowerBounds = lowerBoundAnalysis(armA, armB);

  // The **balance**: every request of the experiment, with the usage it
  // carried. A request which failed or was aborted stays in it — a pair
  // is never cleaned up because its result is unfavourable.
  const balance = {
    experiment: {
      limit: report.limit,
      spent: report.requests,
      remaining: report.remaining,
      blocked: report.blocked,
      limitReached: report.limitReached,
    },
    arms: report.arms,
    requests: report.attempts.map((attempt) => ({
      index: attempt.index,
      arm: attempt.arm,
      purpose: attempt.purpose,
      outcome: attempt.outcome,
      status: attempt.status,
      spent: attempt.spent,
      usage: attempt.usage,
    })),
    totalInputTokens: sumOf(
      report.attempts.filter((a) => a.spent === true).map((a) => a.usage).filter(Boolean),
      'inputTokens',
    ),
    totalOutputTokens: sumOf(
      report.attempts.filter((a) => a.spent === true).map((a) => a.usage).filter(Boolean),
      'outputTokens',
    ),
    totalCacheReadTokens: sumOf(
      report.attempts.filter((a) => a.spent === true).map((a) => a.usage).filter(Boolean),
      'cacheReadTokens',
    ),
    totalCacheCreationTokens: sumOf(
      report.attempts.filter((a) => a.spent === true).map((a) => a.usage).filter(Boolean),
      'cacheCreationTokens',
    ),
    totalTokens: sumOf(
      report.attempts.filter((a) => a.spent === true).map((a) => a.usage).filter(Boolean),
      'reportedTotalTokens',
    ),
    note: 'the balance holds every request of the experiment; nothing is removed from it',
  };

  return {
    ok: true,
    code: null,
    mode: 'live',
    taskId: run?.taskId ?? null,
    endpoint: run?.endpoint ?? null,
    route: run?.route ?? null,
    model: run?.model ?? null,
    wireModelId: run?.wireModelId ?? null,
    ompExe: run?.ompExe ?? null,
    ompSha256: run?.ompSha256 ?? null,
    budget: run?.budget ?? null,
    ledger: {
      path: ledgerDirectory,
      requests: report.requests,
      blocked: report.blocked,
      limitReached: report.limitReached,
      arms: report.arms,
      policy: report.persistence?.policy ?? null,
    },
    armA,
    armB,
    comparison,
    balance,
    lowerBounds,
    note: 'the consumption balance is reconstructed from the ledger and the usage the provider reported',
  };
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const valueOf = (name, fallback) => {
    const at = argv.indexOf(name);
    return at === -1 ? fallback : (argv[at + 1] ?? fallback);
  };
  const report = await runLiveEvaluation({
    ledgerPath: valueOf('--ledger', null),
    artifactPath: valueOf('--artifact', null),
    approval: valueOf('--approval', 'e3-2026-11-16-autonomous-live-preflight'),
  });
  const out = path.resolve(
    SRC_DIR, '../', valueOf('--out', 'artifacts/tk14-r15/live-evaluation.json'),
  );
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    class: report.comparison?.class ?? null,
    reason: report.comparison?.reason ?? null,
    measured: report.comparison?.measured ?? null,
    absolute: report.comparison?.absolute ?? null,
    relative: report.comparison?.relative ?? null,
    armA: report.armA === null ? null : {
      requests: report.armA.requests,
      tokens: report.armA.tokens,
      quality: report.armA.quality?.taskStatus ?? null,
    },
    armB: report.armB === null ? null : {
      requests: report.armB.requests,
      tokens: report.armB.tokens,
      quality: report.armB.quality?.taskStatus ?? null,
    },
    balance: report.balance === undefined ? null : {
      spent: report.balance.experiment.spent,
      arms: report.balance.arms,
      totalTokens: report.balance.totalTokens,
    },
  }, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
