/**
 * TK-12: the platform evidence model. `NOT_EXECUTED` must never become a
 * `PASS`, and no dimension may imply another.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TK12_EXECUTION_STATUS,
  TK12_PLATFORM_DIMENSIONS,
  TK12_RUN_STATUS,
  createPlatformRow,
  markExecuted,
  summarizePlatformRows,
} from '../src/tk12-platform-report.js';

function row(platform = 'linux', arch = 'x64', node = '24.22.2') {
  return createPlatformRow({ platform, arch, node });
}

test('a fresh row is NOT_EXECUTED in every dimension', () => {
  const fresh = row();
  for (const dimension of TK12_PLATFORM_DIMENSIONS) {
    assert.equal(fresh[dimension].status, TK12_EXECUTION_STATUS.NOT_EXECUTED);
    assert.equal(fresh[dimension].result, null);
  }
});

test('NOT_EXECUTED is never counted as a pass', () => {
  const summary = summarizePlatformRows([row()]);
  assert.equal(summary.summary.harnessSuite.notExecuted, 1);
  assert.equal(summary.summary.harnessSuite.pass, 0);
  assert.equal(summary.summary.harnessSuite.executed, 0);
});

test('executing the harness suite does not execute the native dimensions', () => {
  const executed = markExecuted(row(), 'harnessSuite', TK12_RUN_STATUS.PASS);
  assert.equal(executed.harnessSuite.status, TK12_EXECUTION_STATUS.EXECUTED);
  assert.equal(executed.nativeOmp.status, TK12_EXECUTION_STATUS.NOT_EXECUTED);
  assert.equal(executed.nodeSqlite.status, TK12_EXECUTION_STATUS.NOT_EXECUTED);
  assert.equal(executed.ompFileBackend.status, TK12_EXECUTION_STATUS.NOT_EXECUTED);
});

test('a native OMP execution does not imply the node:sqlite branch', () => {
  const executed = markExecuted(row(), 'nativeOmp', TK12_RUN_STATUS.PASS);
  assert.equal(executed.nodeSqlite.status, TK12_EXECUTION_STATUS.NOT_EXECUTED);
});

test('one architecture does not satisfy the other architecture', () => {
  const arm = markExecuted(row('darwin', 'arm64'), 'nativeOmp', TK12_RUN_STATUS.PASS);
  const x64 = row('darwin', 'x64');
  assert.equal(x64.nativeOmp.status, TK12_EXECUTION_STATUS.NOT_EXECUTED);
  const summary = summarizePlatformRows([arm, x64]);
  assert.equal(summary.summary.nativeOmp.pass, 1);
  assert.equal(summary.summary.nativeOmp.notExecuted, 1);
});

test('one Node line does not satisfy the other Node line', () => {
  const node22 = markExecuted(row('linux', 'x64', '22.23.4'), 'harnessSuite', TK12_RUN_STATUS.PASS);
  const node24 = row('linux', 'x64', '24.22.2');
  assert.equal(node24.harnessSuite.status, TK12_EXECUTION_STATUS.NOT_EXECUTED);
  const summary = summarizePlatformRows([node22, node24]);
  assert.equal(summary.summary.harnessSuite.pass, 1);
  assert.equal(summary.summary.harnessSuite.notExecuted, 1);
});

test('FAIL and BLOCKED stay distinct from NOT_EXECUTED', () => {
  const failed = markExecuted(row(), 'nativeOmp', TK12_RUN_STATUS.FAIL);
  const blocked = markExecuted(row('linux', 'arm64'), 'nativeOmp', TK12_RUN_STATUS.BLOCKED);
  const summary = summarizePlatformRows([failed, blocked]);
  assert.equal(summary.summary.nativeOmp.fail, 1);
  assert.equal(summary.summary.nativeOmp.blocked, 1);
  assert.equal(summary.summary.nativeOmp.notExecuted, 0);
});

test('invalid rows and duplicate rows are rejected', () => {
  assert.throws(() => createPlatformRow({ platform: 'bsd', arch: 'x64', node: '24.22.2' }), /platform/);
  assert.throws(() => createPlatformRow({ platform: 'linux', arch: 'riscv', node: '24.22.2' }), /architecture/);
  assert.throws(() => createPlatformRow({ platform: 'linux', arch: 'x64', node: '25.0.0' }), /Node line/);
  assert.throws(() => summarizePlatformRows([row(), row()]), /duplicate/);
});

test('an unknown dimension or result is rejected', () => {
  assert.throws(() => markExecuted(row(), 'warpDrive', 'PASS'), /dimension/);
  assert.throws(() => markExecuted(row(), 'nativeOmp', 'NOT_EXECUTED'), /PASS, FAIL or BLOCKED/);
});

test('the serialized report carries no payload, path or secret', () => {
  const executed = markExecuted(row(), 'nativeOmp', TK12_RUN_STATUS.PASS);
  const text = JSON.stringify(executed);
  assert.doesNotMatch(text, /sk-/);
  assert.doesNotMatch(text, /[A-Za-z]:\\/);
  assert.doesNotMatch(text, /\/home\//);
});
