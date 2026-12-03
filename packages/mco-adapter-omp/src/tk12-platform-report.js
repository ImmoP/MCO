/**
 * TK-12: the platform evidence model.
 *
 * `NOT_EXECUTED` is an **evidence state**, not a verdict:
 *
 * - `PASS` / `FAIL` / `BLOCKED` describe a run which was attempted;
 * - `NOT_EXECUTED` means no qualifying native run happened.
 *
 * The two are never merged. A green source/unit suite does not prove a native
 * OMP installation, a native OMP lifecycle, the `node:sqlite` branch of the
 * Node host or the file backend inside the OMP/Bun host. One architecture
 * does not satisfy the other architecture, and one Node line does not
 * satisfy the other Node line.
 */

export const TK12_EXECUTION_STATUS = Object.freeze({
  EXECUTED: 'EXECUTED',
  NOT_EXECUTED: 'NOT_EXECUTED',
});

export const TK12_RUN_STATUS = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  BLOCKED: 'BLOCKED',
});

/** The independent dimensions of one platform row. */
export const TK12_PLATFORM_DIMENSIONS = Object.freeze([
  'harnessSuite',
  'nativeOmp',
  'nodeSqlite',
  'ompFileBackend',
]);

const PLATFORMS = Object.freeze(['win32', 'linux', 'darwin']);
const ARCHITECTURES = Object.freeze(['x64', 'arm64']);
const NODE_LINES = Object.freeze(['22.23.4', '24.22.2']);

function notExecuted() {
  return Object.freeze({ status: TK12_EXECUTION_STATUS.NOT_EXECUTED, result: null });
}

function ownData(object, key) {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

/**
 * Creates one platform row. Every dimension starts as `NOT_EXECUTED`; no
 * dimension is inferred from another.
 *
 * @param {object} options
 * @param {string} options.platform win32 | linux | darwin
 * @param {string} options.arch x64 | arm64
 * @param {string} options.node the Node line, e.g. 22.23.4
 */
export function createPlatformRow({ platform, arch, node } = {}) {
  if (!PLATFORMS.includes(platform)) {
    throw new TypeError('the platform row requires a known platform');
  }
  if (!ARCHITECTURES.includes(arch)) {
    throw new TypeError('the platform row requires a known architecture');
  }
  if (!NODE_LINES.includes(node)) {
    throw new TypeError('the platform row requires a pinned Node line');
  }
  return Object.freeze({
    platform,
    arch,
    node,
    harnessSuite: notExecuted(),
    nativeOmp: notExecuted(),
    nodeSqlite: notExecuted(),
    ompFileBackend: notExecuted(),
  });
}

/**
 * Records an executed dimension. A `NOT_EXECUTED` result is refused: the
 * caller must use `createPlatformRow()` for the untouched state.
 *
 * @param {object} row the row from `createPlatformRow()`
 * @param {string} dimension one of `TK12_PLATFORM_DIMENSIONS`
 * @param {string} result PASS | FAIL | BLOCKED
 * @returns {object} a new frozen row
 */
export function markExecuted(row, dimension, result) {
  if (!TK12_PLATFORM_DIMENSIONS.includes(dimension)) {
    throw new TypeError('unknown platform dimension');
  }
  if (!Object.values(TK12_RUN_STATUS).includes(result)) {
    throw new TypeError('the executed result must be PASS, FAIL or BLOCKED');
  }
  return Object.freeze({
    ...row,
    [dimension]: Object.freeze({ status: TK12_EXECUTION_STATUS.EXECUTED, result }),
  });
}

/**
 * Summarizes the rows. Each dimension is counted independently; a
 * `NOT_EXECUTED` dimension is never counted as a pass.
 *
 * @param {object[]} rows
 */
export function summarizePlatformRows(rows) {
  if (!Array.isArray(rows)) throw new TypeError('the platform summary requires an array of rows');
  const seen = new Set();
  const summary = {};
  for (const dimension of TK12_PLATFORM_DIMENSIONS) {
    summary[dimension] = {
      executed: 0,
      notExecuted: 0,
      pass: 0,
      fail: 0,
      blocked: 0,
    };
  }
  for (const row of rows) {
    const key = `${row.platform}/${row.arch}/${row.node}`;
    if (seen.has(key)) {
      throw new TypeError('duplicate platform row');
    }
    seen.add(key);
    for (const dimension of TK12_PLATFORM_DIMENSIONS) {
      const cell = ownData(row, dimension);
      if (cell === undefined) throw new TypeError('the platform row is missing a dimension');
      if (cell.status === TK12_EXECUTION_STATUS.NOT_EXECUTED) {
        summary[dimension].notExecuted += 1;
        continue;
      }
      summary[dimension].executed += 1;
      if (cell.result === TK12_RUN_STATUS.PASS) summary[dimension].pass += 1;
      else if (cell.result === TK12_RUN_STATUS.FAIL) summary[dimension].fail += 1;
      else if (cell.result === TK12_RUN_STATUS.BLOCKED) summary[dimension].blocked += 1;
      else throw new TypeError('the platform row carries an unknown result');
    }
  }
  return Object.freeze({ rows: rows.length, summary });
}
