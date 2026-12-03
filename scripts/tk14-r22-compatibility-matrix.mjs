#!/usr/bin/env node
/**
 * TK-14 / R22 — the **cross-platform compatibility matrix** of MCO V1.
 *
 * ## The rule this module enforces
 *
 * A matrix cell states what was **proved** on one platform. The six
 * permitted statuses are not equal:
 *
 * | status           | meaning                                                        |
 * | ---------------- | -------------------------------------------------------------- |
 * | `PASS_NATIVE`    | the function was **executed natively** on this platform         |
 * | `FAIL_NATIVE`    | it was executed natively and it **failed**                       |
 * | `PASS_STATIC`    | a static inspection, a unit test or a simulation was green      |
 * | `NOT_EXECUTED`   | no qualifying native run happened                               |
 * | `BLOCKED`        | a run was attempted and could not proceed                       |
 * | `NOT_APPLICABLE` | the function does not exist on this platform — with a reason    |
 *
 * **`PASS_STATIC` is never a substitute for `PASS_NATIVE`.** A static
 * inspection, a unit test, a mock or a simulated platform is evidence about
 * the *code*, never evidence about the *platform*.
 *
 * ## Two different questions
 *
 * - **Is the cell well-formed?** It carries a known status, the evidence
 *   its status demands (`PASS_NATIVE` and `FAIL_NATIVE` need an execution
 *   record) and a reason for every status which is not a pass.
 * - **Is the cell a native proof?** Only a `PASS_NATIVE` cell with a native
 *   execution record of **that very platform** is one.
 *
 * A `PASS_STATIC` cell is well-formed — it is a fact about the code — but it
 * is **not** a native proof. The summary therefore lists every cell without
 * a native proof as a **gap**, and the release gate sees the gap.
 *
 * @module scripts/tk14-r22-compatibility-matrix
 */

import { SUPPORTED_PLATFORMS } from '../packages/mco-core/src/index.js';

/** The statuses a cell may carry. */
export const R22_STATUS = Object.freeze({
  PASS_NATIVE: 'PASS_NATIVE',
  FAIL_NATIVE: 'FAIL_NATIVE',
  PASS_STATIC: 'PASS_STATIC',
  NOT_EXECUTED: 'NOT_EXECUTED',
  BLOCKED: 'BLOCKED',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
});

/** The platforms of the matrix. */
export const R22_PLATFORMS = Object.freeze([...SUPPORTED_PLATFORMS]);

/**
 * The ten functions of the V1 matrix.
 *
 * `requires` names the kind of evidence the function needs:
 *
 * - `native` — the function has to be **executed** on the platform; a
 *   static proof is not accepted for it;
 * - `static` — a code-level proof is sufficient.
 */
export const R22_FUNCTIONS = Object.freeze([
  Object.freeze({ id: 'installation', requires: 'native' }),
  Object.freeze({ id: 'configuration', requires: 'native' }),
  Object.freeze({ id: 'omp-hooks', requires: 'native' }),
  Object.freeze({ id: 'compression', requires: 'native' }),
  Object.freeze({ id: 'store', requires: 'native' }),
  Object.freeze({ id: 'restore', requires: 'native' }),
  Object.freeze({ id: 'session-isolation', requires: 'native' }),
  Object.freeze({ id: 'persistent-ledger', requires: 'native' }),
  Object.freeze({ id: 'egress-control', requires: 'native' }),
  Object.freeze({ id: 'uninstallation', requires: 'native' }),
]);

/** The stable, content-free diagnostics of the matrix. */
export const R22_MATRIX_CODES = Object.freeze({
  UNKNOWN_STATUS: 'MCO_R22_MATRIX_UNKNOWN_STATUS',
  UNKNOWN_PLATFORM: 'MCO_R22_MATRIX_UNKNOWN_PLATFORM',
  UNKNOWN_FUNCTION: 'MCO_R22_MATRIX_UNKNOWN_FUNCTION',
  NATIVE_EVIDENCE_MISSING: 'MCO_R22_MATRIX_NATIVE_EVIDENCE_MISSING',
  STATIC_NOT_ACCEPTED: 'MCO_R22_MATRIX_STATIC_NOT_ACCEPTED',
  REASON_MISSING: 'MCO_R22_MATRIX_REASON_MISSING',
  EVIDENCE_PLATFORM_MISMATCH: 'MCO_R22_MATRIX_EVIDENCE_PLATFORM_MISMATCH',
});

/**
 * Creates one cell.
 *
 * @param {object} options
 * @param {string} options.platform win32 | linux | darwin
 * @param {string} options.function the function id
 * @param {string} options.status one of {@link R22_STATUS}
 * @param {object|null} [options.evidence] the execution record
 * @param {string} [options.reason] why the cell is not a pass
 * @returns {Readonly<object>}
 */
export function createCell({ platform, function: functionId, status, evidence = null, reason = null } = {}) {
  if (!R22_PLATFORMS.includes(platform)) {
    throw new TypeError('the cell requires a known platform');
  }
  if (!R22_FUNCTIONS.some((entry) => entry.id === functionId)) {
    throw new TypeError('the cell requires a known function');
  }
  if (!Object.values(R22_STATUS).includes(status)) {
    throw new TypeError('the cell requires a known status');
  }
  return Object.freeze({
    platform,
    function: functionId,
    status,
    evidence: evidence === null ? null : Object.freeze({ ...evidence }),
    reason,
  });
}

/**
 * Checks whether a cell is **well-formed**.
 *
 * @param {object} cell
 * @returns {{ ok: boolean, code: string|null, message: string|null }}
 */
export function checkCell(cell) {
  if (cell.status === R22_STATUS.PASS_NATIVE || cell.status === R22_STATUS.FAIL_NATIVE) {
    const evidence = cell.evidence;
    if (evidence === null
        || typeof evidence.kind !== 'string'
        || evidence.kind !== 'native-execution'
        || typeof evidence.command !== 'string'
        || evidence.command.length === 0) {
      return {
        ok: false,
        code: R22_MATRIX_CODES.NATIVE_EVIDENCE_MISSING,
        message: 'the status demands a native execution record',
      };
    }
    if (evidence.platform !== cell.platform) {
      return {
        ok: false,
        code: R22_MATRIX_CODES.EVIDENCE_PLATFORM_MISMATCH,
        message: 'the execution record belongs to another platform',
      };
    }
    return { ok: true, code: null, message: null };
  }
  if (cell.status === R22_STATUS.NOT_EXECUTED || cell.status === R22_STATUS.BLOCKED
      || cell.status === R22_STATUS.NOT_APPLICABLE) {
    if (typeof cell.reason !== 'string' || cell.reason.length === 0) {
      return {
        ok: false,
        code: R22_MATRIX_CODES.REASON_MISSING,
        message: 'a cell which is not a pass has to say why',
      };
    }
  }
  return { ok: true, code: null, message: null };
}

/**
 * Whether a cell is a **native proof**.
 *
 * Only a `PASS_NATIVE` cell with a native execution record of its own
 * platform is one. A static proof, a simulation and a proof of another
 * platform are not.
 *
 * @param {object} cell
 * @returns {boolean}
 */
export function isNativeProof(cell) {
  if (cell.status !== R22_STATUS.PASS_NATIVE) return false;
  const check = checkCell(cell);
  return check.ok;
}

/**
 * Builds a complete matrix from a partial one.
 *
 * Every missing cell becomes `NOT_EXECUTED` with the reason "no native run
 * was recorded" — never a silent pass.
 *
 * @param {object[]} [cells]
 * @returns {Readonly<object[]>}
 */
export function buildMatrix(cells = []) {
  const matrix = [];
  for (const platform of R22_PLATFORMS) {
    for (const entry of R22_FUNCTIONS) {
      const found = cells.find((cell) => cell.platform === platform && cell.function === entry.id);
      matrix.push(found ?? createCell({
        platform,
        function: entry.id,
        status: R22_STATUS.NOT_EXECUTED,
        reason: 'no native run was recorded on this platform',
      }));
    }
  }
  return Object.freeze(matrix.map((cell) => Object.freeze(cell)));
}

/**
 * Summarizes a matrix and lists its **gaps**: the cells which do not carry
 * a native proof.
 *
 * @param {object[]} matrix
 * @returns {{ rows: number, byStatus: object, nativeProven: number, gaps: object[] }}
 */
export function summarizeMatrix(matrix) {
  if (!Array.isArray(matrix)) throw new TypeError('the summary requires a matrix');
  const byStatus = {};
  for (const status of Object.values(R22_STATUS)) byStatus[status] = 0;
  const gaps = [];
  let nativeProven = 0;
  for (const cell of matrix) {
    const check = checkCell(cell);
    if (!check.ok) {
      gaps.push({
        platform: cell.platform,
        function: cell.function,
        status: cell.status,
        code: check.code,
        message: check.message,
      });
      continue;
    }
    byStatus[cell.status] = (byStatus[cell.status] ?? 0) + 1;
    if (isNativeProof(cell)) {
      nativeProven += 1;
      continue;
    }
    gaps.push({
      platform: cell.platform,
      function: cell.function,
      status: cell.status,
      code: cell.status === R22_STATUS.PASS_STATIC
        ? R22_MATRIX_CODES.STATIC_NOT_ACCEPTED
        : null,
      message: cell.reason ?? 'a static proof is not a native proof',
    });
  }
  return Object.freeze({
    rows: matrix.length,
    byStatus: Object.freeze(byStatus),
    nativeProven,
    gaps: Object.freeze(gaps),
  });
}

/**
 * Renders the matrix as Markdown.
 *
 * @param {object[]} matrix
 * @returns {string}
 */
export function renderMatrixMarkdown(matrix) {
  const lines = [];
  lines.push('| Funktion | Windows | Linux | macOS |');
  lines.push('| --- | --- | --- | --- |');
  for (const entry of R22_FUNCTIONS) {
    const cells = R22_PLATFORMS.map((platform) => {
      const cell = matrix.find((candidate) => candidate.platform === platform
        && candidate.function === entry.id);
      if (cell === undefined) return R22_STATUS.NOT_EXECUTED;
      const check = checkCell(cell);
      return check.ok ? cell.status : `${cell.status} (${check.code})`;
    });
    lines.push(`| ${entry.id} | ${cells[0]} | ${cells[1]} | ${cells[2]} |`);
  }
  return lines.join('\n');
}
