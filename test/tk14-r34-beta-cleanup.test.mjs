/**
 * TK-14/R34 — the beta must not survive the test that switched it on.
 *
 * The runtime switch is **process-global**: it lives in a module, not in a
 * session, because the host may dispatch a tool result at any time. That is
 * the right design for a kill switch and the wrong one for test isolation —
 * a test that leaves it armed turns the *next* test into a different
 * experiment.
 *
 * These tests pin the cleanup contract:
 *
 * 1. `resetV1RuntimeSwitch()` returns the module to its unarmed default;
 * 2. an unarmed switch does **not** block anything, so an experiment that
 *    never opted in is byte-identical to the state before R33;
 * 3. a test that installs the beta and fails still leaves no laboratory
 *    environment and no armed switch behind.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  armV1RuntimeSwitch,
  resetV1RuntimeSwitch,
  setV1RuntimeEnabled,
  v1RuntimeEnabled,
  v1RuntimeSwitchArmed,
} from '../packages/mco-adapter-omp/src/tk14-v1-runtime-switch.js';

test('R34/8: the switch starts unarmed and permissive', () => {
  resetV1RuntimeSwitch();
  assert.equal(v1RuntimeSwitchArmed(), false);
  assert.equal(v1RuntimeEnabled(), true);
});

test('R34/8: reset undoes both the arming and the disabling', () => {
  armV1RuntimeSwitch();
  setV1RuntimeEnabled(false);
  assert.equal(v1RuntimeSwitchArmed(), true);
  assert.equal(v1RuntimeEnabled(), false);

  resetV1RuntimeSwitch();
  assert.equal(v1RuntimeSwitchArmed(), false, 'reset must disarm');
  assert.equal(v1RuntimeEnabled(), true, 'reset must restore the permissive default');
});

test('R34/8: a non-boolean is refused and leaves the state alone', () => {
  resetV1RuntimeSwitch();
  armV1RuntimeSwitch();
  setV1RuntimeEnabled(true);
  for (const bad of ['false', 0, 1, null, undefined, {}]) {
    assert.throws(() => setV1RuntimeEnabled(bad), /MCO_V1_RUNTIME_SWITCH_NOT_BOOLEAN/);
    assert.equal(v1RuntimeEnabled(), true, `state must survive ${String(bad)}`);
  }
  resetV1RuntimeSwitch();
});

test('R34/8: the switch is process-global, so cleanup is mandatory', () => {
  // This documents the hazard rather than wishing it away: two independent
  // "sessions" see the same switch, which is why every test that arms it
  // must reset it in a `finally`.
  resetV1RuntimeSwitch();
  armV1RuntimeSwitch();
  setV1RuntimeEnabled(false);
  assert.equal(v1RuntimeEnabled(), false, 'any later reader observes the change');
  resetV1RuntimeSwitch();
  assert.equal(v1RuntimeEnabled(), true);
});

test('R34/8: dispose() releases the claim a beta installed in this process', async () => {
  // The real hazard: a beta arms the switch, the process keeps running, and
  // the *next* beta (or the next test) inherits it. `dispose()` is the
  // operation that gives the claim back.
  const { installV1Beta } = await import('../packages/mco-adapter-omp/src/tk14-v1-beta-entry.js');
  const { validatePolicy } = await import('@mco/config');
  const { mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const pathModule = await import('node:path');

  const root = pathModule.join(tmpdir(), 'r34-dispose-' + Math.random().toString(36).slice(2, 8));
  mkdirSync(pathModule.join(root, 'agent'), { recursive: true });
  mkdirSync(pathModule.join(root, 'store'), { recursive: true });
  const previous = {
    allow: process.env.MCO_TK12_LAB_ALLOW,
    home: process.env.PI_CODING_AGENT_DIR,
  };
  process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
  process.env.PI_CODING_AGENT_DIR = pathModule.join(root, 'agent');
  try {
    const tools = [];
    const api = {
      zod: { string: () => ({ optional() {} }), number: () => ({ optional() {} }), object: (p) => p },
      registerTool(tool) { tools.push(tool); },
      on() {},
      getAllTools() { return tools; },
    };
    const beta = await installV1Beta(api, {
      policy: validatePolicy({ v1: { enabled: true } }),
      storeDirectory: pathModule.join(root, 'store'),
    });
    assert.equal(beta.installed, true, String(beta.betaCode));
    assert.equal(v1RuntimeSwitchArmed(), true, 'installing the beta arms the switch');

    beta.dispose();
    assert.equal(v1RuntimeSwitchArmed(), false, 'dispose must disarm');
    assert.equal(v1RuntimeEnabled(), true, 'dispose restores the permissive default');
  } finally {
    if (previous.allow === undefined) delete process.env.MCO_TK12_LAB_ALLOW;
    else process.env.MCO_TK12_LAB_ALLOW = previous.allow;
    if (previous.home === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous.home;
    resetV1RuntimeSwitch();
  }
});
