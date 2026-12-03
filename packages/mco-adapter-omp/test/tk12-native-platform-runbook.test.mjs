/**
 * TK-12: the native platform runbook is a contract, not prose. These tests
 * pin the parts a reviewer must not be able to lose silently: the native
 * host matrix, the installation checks, the lifecycle commands and the
 * `NOT_EXECUTED` rule.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const runbook = path.join(root, 'docs/development/tk12-native-platform-runbook.md');
const source = await readFile(runbook, 'utf8');

test('the runbook covers Windows, Linux and macOS', () => {
  assert.match(source, /## 3\. Native Windows/);
  assert.match(source, /## 4\. Native Linux/);
  assert.match(source, /## 5\. Native macOS/);
});

test('the runbook states that NOT_EXECUTED is never a PASS', () => {
  assert.match(source, /`NOT_EXECUTED` is never reported as `PASS`/);
});

test('the runbook prohibits WSL, Docker and virtual machines', () => {
  assert.match(source, /WSL, Docker and virtual machines do not count/);
  assert.match(source, /GitHub\s*\n?Actions are not used as evidence/);
});

test('the runbook requires an explicit absolute OMP path and no auto-launch', () => {
  assert.match(source, /absolute path is an explicit/);
  assert.match(source, /never\s*\n?auto-discovered and never auto-launched/);
});

test('the runbook pins the OMP runtime version', () => {
  assert.match(source, /18\.20\.1/);
});

test('the Linux section lists the native lifecycle checks', () => {
  const linux = source.slice(source.indexOf('## 4. Native Linux'), source.indexOf('## 5. Native macOS'));
  assert.match(linux, /### 4\.1 Linux native lifecycle checks/);
  assert.match(linux, /tk12-omp-host-integration\.mjs/);
  assert.match(linux, /tk12-omp-native-contracts\.mjs/);
  assert.match(linux, /tk12-omp-native-pilot\.mjs/);
  assert.match(linux, /tk11-omp-native-pilot\.mjs/);
  assert.match(linux, /node:sqlite/);
  assert.match(linux, /WSL and Docker do not satisfy this list/);
});

test('the macOS section separates x64 and arm64', () => {
  const mac = source.slice(source.indexOf('## 5. Native macOS'));
  assert.match(mac, /### 5\.1 macOS native lifecycle checks/);
  assert.match(mac, /macos-15-intel/);
  assert.match(mac, /macos-latest/);
  assert.match(mac, /One architecture never satisfies the other/);
});

test('the runbook separates the Node host and the OMP/Bun store backend', () => {
  assert.match(source, /`node:sqlite` branch is a \*\*Node-host\*\* dimension/);
  assert.match(source, /OMP\/Bun host uses the/);
});

test('the runbook reports the durable rows separately from the contract counts', () => {
  assert.match(source, /\*\*eleven\*\* `durable\.\*`/);
  assert.match(source, /counts on the `OVERALL` line/);
});

test('the runbook names the release gate and the production extension', () => {
  assert.match(source, /tk12-release-gate\.js/);
  assert.match(source, /tk12-omp-extension\.js/);
  assert.match(source, /environment variable or config key/);
});
