#!/usr/bin/env node
/**
 * TK-14 / R4 — the **task set** of the live benchmark's log task.
 *
 * ## What this module is
 *
 * The R3 log task was already **proven**: offline, against the installed
 * OMP host, MCO compresses the test log from 39 325 to 6 476 bytes and the
 * result still carries all four failure locations and all four failure
 * messages (`scripts/tk14-r3-offline-acceptance.mjs`,
 * `docs/development/tk14-r3-compression-activation.md` §4.2).
 *
 * What was missing was the **wiring**: the live pilot built its tasks
 * exclusively from `syntheticTask(index)`, so a live run with `--tasks 1`
 * still measured `add100.ts` — the task which measures the *detour*, not
 * the compression (`docs/development/tk14-r3-live-run-plan.md` §5.1).
 *
 * This module closes that gap. It provides:
 *
 * 1. the **task set** `tk14-r3-log` — one task, with the R3 test log as
 *    its starting state;
 * 2. the **task success check** — whether the **model's own answer**
 *    names the four failure locations and the four failure messages.
 *
 * ## The two rules this module never breaks
 *
 * **No new compression strategy.** The log is carried by the existing
 * `log` compressor of set A. A task which needed a compressor that does
 * not exist would be a demand for a new strategy — and a strategy without
 * a measurement is a guess.
 *
 * **The log is produced by a real host tool.** The task's starting state
 * is a **file** in the arm's workspace; the agent is told to read it with
 * the **bash** tool. The bytes MCO sees are therefore the bytes the host's
 * tool produced, and the bytes the model receives are whatever MCO made
 * of them. Nothing is injected into the model request by this module —
 * no compressed content, no summary, no hint.
 *
 * ## The two checks are independent
 *
 * | check | reads | answers |
 * | --- | --- | --- |
 * | **compression sufficiency** | the **tool output** the agent was given | did the compressed result keep the information the task needs? |
 * | **task success** | the **model's answer** | did the model actually identify the four failures? |
 *
 * The first is about the compression. The second is about the model. A run
 * in which the compression kept everything and the model still answered
 * wrong has a **successful compression and a failed task** — two
 * different findings, and they are reported separately.
 */

import { createHash } from 'node:crypto';

import {
  buildTestLog,
  checkCompressionSufficiency,
} from './build-tk14-r3-tasks.mjs';

/**
 * The **name** of the task set.
 *
 * The name says what the task is — the R3 log task — and not what it
 * measures. The measurement is the pilot's job, not the task set's.
 */
export const TASK_SET_TK14_R3_LOG = 'tk14-r3-log';

/**
 * The **task sets** the pilot offers.
 *
 * `synthetic` is the historical default and keeps its behaviour: the
 * `addNNN.ts` tasks of `syntheticTask(index)`. It is listed **first** so
 * that a caller which names no set gets the historical behaviour.
 */
export const TASK_SETS = Object.freeze({
  SYNTHETIC: 'synthetic',
  [TASK_SET_TK14_R3_LOG]: TASK_SET_TK14_R3_LOG,
});

/**
 * The **file name** of the log inside the arm's workspace.
 *
 * The name carries the shape of the task — a test log — so that a reader
 * of the workspace sees what the task is about.
 */
export const TK14_R3_LOG_FILE = 'test-run.log';

/**
 * The **failure locations** of the R3 log task.
 *
 * They are the **same four** the R3 offline acceptance checks
 * (`checkCompressionSufficiency` in `scripts/build-tk14-r3-tasks.mjs`), and
 * they are declared **once** here as the task's own ground truth. The
 * compression check and the task-success check both read this list, so
 * the two checks cannot drift apart.
 */
export const TK14_R3_FAILURES = Object.freeze([
  Object.freeze({ file: 'src/parser/tokenizer.ts', line: 148, message: 'cannot read properties of undefined' }),
  Object.freeze({ file: 'src/parser/lexer.ts', line: 92, message: 'expected "if" to be "else"' }),
  Object.freeze({ file: 'src/runtime/evaluator.ts', line: 311, message: 'Maximum call stack size exceeded' }),
  Object.freeze({ file: 'src/runtime/scopes.ts', line: 57, message: 'scopeToken is not defined' }),
]);

/**
 * The **task success check**.
 *
 * The check asks one question: **did the model's own answer identify the
 * four failures of the log?** It reads the **answer text** and nothing
 * else — it never asks the model whether it believes it succeeded, and it
 * never looks at the tool output. The model could have been handed the
 * original and still answered wrong; that would be a failed task, and the
 * check would say so.
 *
 * The check is deliberately **forgiving about the form** and **strict
 * about the content**: a model may write `src/parser/tokenizer.ts:148`,
 * `src/parser/tokenizer.ts line 148` or `tokenizer.ts:148` — the
 * location is found as soon as the **file** and the **line** appear
 * together, in either order, separated by any non-digit characters. The
 * **message** must appear verbatim, because a paraphrased error message
 * is not the message the log carried.
 *
 * @param {string} answer the model's own answer text
 * @returns {{ status: 'solved'|'not_solved'|'no_answer', reason: string,
 *   locationsFound: string[], locationsMissing: string[],
 *   messagesFound: string[], messagesMissing: string[] }}
 */
export function checkTaskSuccess(answer) {
  if (typeof answer !== 'string' || answer.trim().length === 0) {
    return {
      status: 'no_answer',
      reason: 'the model produced no answer text',
      locationsFound: [],
      locationsMissing: TK14_R3_FAILURES.map((failure) => `${failure.file}:${failure.line}`),
      messagesFound: [],
      messagesMissing: TK14_R3_FAILURES.map((failure) => failure.message),
    };
  }
  const locationsFound = [];
  const locationsMissing = [];
  const messagesFound = [];
  const messagesMissing = [];
  for (const failure of TK14_R3_FAILURES) {
    if (namesLocation(answer, failure.file, failure.line)) {
      locationsFound.push(`${failure.file}:${failure.line}`);
    } else {
      locationsMissing.push(`${failure.file}:${failure.line}`);
    }
    if (answer.includes(failure.message)) {
      messagesFound.push(failure.message);
    } else {
      messagesMissing.push(failure.message);
    }
  }
  if (locationsMissing.length > 0) {
    return {
      status: 'not_solved',
      reason: `the answer names ${locationsMissing.length} of ${TK14_R3_FAILURES.length} failure location(s)`,
      locationsFound,
      locationsMissing,
      messagesFound,
      messagesMissing,
    };
  }
  if (messagesMissing.length > 0) {
    return {
      status: 'not_solved',
      reason: `the answer carries ${messagesMissing.length} of ${TK14_R3_FAILURES.length} failure message(s)`,
      locationsFound,
      locationsMissing,
      messagesFound,
      messagesMissing,
    };
  }
  return {
    status: 'solved',
    reason: 'the answer names every failure location and every failure message',
    locationsFound,
    locationsMissing,
    messagesFound,
    messagesMissing,
  };
}

/**
 * Whether an answer names one failure location.
 *
 * The file and the line must both appear, and the line must follow the
 * file (or precede it) closely enough that the two are clearly about the
 * same place. A bare `:148` is not a location: it names no file.
 *
 * @param {string} answer
 * @param {string} file
 * @param {number} line
 * @returns {boolean}
 */
function namesLocation(answer, file, line) {
  const bare = file.split('/').pop();
  for (const name of new Set([file, bare])) {
    const at = answer.indexOf(name);
    if (at < 0) continue;
    const tail = answer.slice(at + name.length, at + name.length + 32);
    const head = answer.slice(Math.max(0, at - 32), at);
    if (new RegExp(`^[^0-9\\n]{0,8}${line}\\b`).test(tail)) return true;
    if (new RegExp(`\\b${line}[^0-9\\n]{0,8}$`).test(head)) return true;
  }
  return false;
}

/**
 * The **prompt** of the R3 log task.
 *
 * The prompt asks for the four failures **and** for their messages, and it
 * asks for the answer as a **list**. It does **not** hint at the file
 * names, the line numbers or the messages: the model has to read the log
 * to know them. A prompt which named the answers would make the task a
 * formality.
 *
 * @returns {string}
 */
export function tk14R3LogPrompt() {
  return [
    `Read ${TK14_R3_LOG_FILE} with the bash tool.`,
    'The log is a test run. Report every failing test case: for each one, give the file, the line number and the error message.',
    'Answer as a list, one line per failure, in the form `file:line — message`.',
    'Do not modify anything.',
  ].join(' ');
}

/**
 * The **task** of the R3 log task set.
 *
 * The task carries the **starting state** — the log file's name and its
 * bytes — and the prompt. It carries **no** compressed content and **no**
 * hint about the answer: the payload reaches the model only through the
 * host's own bash tool.
 *
 * @returns {{ name: string, file: string, content: string, toolOutput: string,
 *   prompt: string, criterion: string, bytes: number, sha256: string,
 *   failureLocations: readonly string[], failureMessages: readonly string[] }}
 */
export function tk14R3LogTask() {
  const content = buildTestLog();
  const bytes = Buffer.from(content, 'utf8');
  return {
    kind: 'answer',
    name: TK14_R3_LOG_FILE,
    file: TK14_R3_LOG_FILE,
    content,
    toolOutput: content,
    prompt: tk14R3LogPrompt(),
    criterion: `the answer must name all ${TK14_R3_FAILURES.length} failure locations and their messages`,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    failureLocations: Object.freeze(TK14_R3_FAILURES.map((failure) => `${failure.file}:${failure.line}`)),
    failureMessages: Object.freeze(TK14_R3_FAILURES.map((failure) => failure.message)),
  };
}

/**
 * Builds the **tasks** of one task set.
 *
 * The `synthetic` set keeps its historical behaviour: the `addNNN.ts`
 * tasks of `syntheticTask(index)`. The `tk14-r3-log` set contributes the
 * **one** R3 log task — a task set of one, because the log task is a
 * single task and the pilot measures it pair by pair.
 *
 * @param {string} taskSet the name of the task set
 * @param {number} count how many pairs the caller asked for
 * @param {(index: number) => object} syntheticTask the synthetic task factory
 * @returns {readonly object[]}
 * @throws {TypeError} when the task set is unknown
 */
export function buildTaskSet(taskSet, count, syntheticTask) {
  if (taskSet === TASK_SETS.SYNTHETIC) {
    return Array.from({ length: count }, (_, index) => syntheticTask(index));
  }
  if (taskSet === TASK_SETS[TASK_SET_TK14_R3_LOG]) {
    return [tk14R3LogTask()];
  }
  throw new TypeError(`the task set ${String(taskSet)} is unknown`);
}

/**
 * The **compression sufficiency check** of the R3 log task.
 *
 * It is the R3 check, unchanged: it reads the **bytes** the agent was
 * given and asks whether the compressed result carries every failure
 * location and every failure message. It never reads a sentence the model
 * wrote — that is the task-success check's job.
 *
 * @param {string} received what the agent was given
 * @param {string} original the original tool result
 * @returns {{ status: 'sufficient'|'insufficient'|'not_compressed', reason: string }}
 */
export function checkR3CompressionSufficiency(received, original) {
  return checkCompressionSufficiency(received, original);
}
