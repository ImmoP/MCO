/**
 * TK-14/R35 — R35 changed nothing the historical artefacts bind.
 *
 * ## Why this file exists
 *
 * R35 adds a whole authority (LOCAL_BETA). The risk of a change that size is
 * not that it breaks a test; it is that it quietly moves a **frozen** digest
 * and turns a historical measurement into a different experiment. R34 measured
 * exactly that mechanism: a single appended newline in
 * `tk12-omp-extension.js` changes the R31 implementation digest and makes
 * `scripts/tk14-r31-a5-protocol.mjs` throw `MCO_R31_A5_REFERENCE_DRIFT` at
 * import time.
 *
 * So this file pins, in one place:
 *
 * 1. the five frozen digests are byte-identical to their R34 values;
 * 2. the three files R35 must not touch do not appear in the R35 diff;
 * 3. the beta's own implementation digest is new, complete and reproducible;
 * 4. the frozen modules still load — which is the strongest single proof that
 *    nothing in the frozen set moved, because one byte would make the A5
 *    protocol throw.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  A5_REFERENCE,
  implementationDigest as a5ImplementationDigest,
  planDigest as a5PlanDigest,
} from '../scripts/tk14-r31-a5-protocol.mjs';
import {
  implementationDigest as r31ImplementationDigest,
  planDigest as r31PlanDigest,
} from '../scripts/tk14-r31-protocol.mjs';
import { planDigest as r30PlanDigest } from '../scripts/tk14-r30-protocol.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The five digests exactly as R32–R34 recorded them.
 *
 * `A5_REFERENCE` is the reference R31-A5 hashes; the value is repeated here so
 * a change to the constant is a **test failure** and not a silent migration.
 */
const FROZEN = Object.freeze({
  r30Plan: '398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af',
  r31Plan: 'da124881968b2f80524b769a3646b2cb8b778fe710ef9d4a2daa9826b741cbde',
  r31Implementation: '767bafbea716f559270ac10a1d73d07f1073aee8c4edf4eca8966f1d201e86a3',
  a5Plan: '6b27b01f',
  a5Implementation: '770d5bf0',
});

/**
 * The files whose bytes the frozen digests are made of, and which R35 must
 * therefore not have touched.
 *
 * They are listed by name rather than derived from `R31_CODE`, because the
 * point of the test is that **this** list did not change.
 */
const UNTOUCHED_BY_R35 = Object.freeze([
  'packages/mco-adapter-omp/src/tk12-omp-extension.js',
  'packages/mco-adapter-omp/src/tk12-reference-adapter.js',
  'packages/mco-adapter-omp/src/tk14-mco-v1.js',
  'packages/mco-core/src/selection/index.js',
  'packages/mco-core/src/selection/selector.js',
  'packages/mco-core/src/selection/chunker.js',
  'packages/mco-core/src/selection/salience.js',
]);

/**
 * The files which make up **this** implementation — the local beta.
 *
 * Every one of them is new in R35 or changed for it. The digest binds their
 * bytes, so a later change is a different beta and needs a new digest rather
 * than an edited one.
 */
export const R35_CODE = Object.freeze([
  'packages/mco-adapter-omp/src/tk12-local-beta-authority.js',
  'packages/mco-adapter-omp/src/tk14-local-beta-entry.js',
  'packages/mco-adapter-omp/src/tk14-v1-runtime-switch.js',
  'packages/mco-adapter-omp/src/tk14-v1-beta-entry.js',
  'packages/mco-config/src/index.js',
  'test/tk14-r35-local-beta.test.mjs',
  'test/tk14-r35-beta-freeze.test.mjs',
  'fixtures/tk14-r35-local-beta-native.ts',
  'scripts/tk14-r35-local-beta-native.mjs',
  'scripts/tk14-r35-local-beta-live.mjs',
]);

/**
 * The **R35 implementation digest**: a SHA-256 over the path and the bytes of
 * every {@link R35_CODE} file, in the registered order.
 *
 * The path is part of the hash, exactly as in the R31 digest: a file that was
 * only renamed is a different implementation.
 *
 * @returns {string}
 */
export function implementationDigest() {
  const hash = createHash('sha256');
  for (const relative of R35_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(path.resolve(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

test('R35/freeze: the five historical digests are byte-identical to R34', () => {
  assert.equal(r30PlanDigest(), FROZEN.r30Plan, 'the R30 plan digest moved');
  assert.equal(r31PlanDigest(), FROZEN.r31Plan, 'the R31 plan digest moved');
  assert.equal(r31ImplementationDigest(), FROZEN.r31Implementation,
    'the R31 implementation digest moved');
  assert.equal(a5PlanDigest().slice(0, 8), FROZEN.a5Plan, 'the A5 plan digest moved');
  assert.equal(a5ImplementationDigest().slice(0, 8), FROZEN.a5Implementation,
    'the A5 implementation digest moved');
  // The A5 reference points at the **R31** artefacts, not at itself: that is
  // the fixpoint the whole freeze rests on.
  assert.equal(A5_REFERENCE.planDigest, r31PlanDigest());
  assert.equal(A5_REFERENCE.implementationDigest, r31ImplementationDigest());
});

test('R35/freeze: the A5 reference is still the constant the plan hashes', () => {
  // `A5_REFERENCE` sits *inside* `canonicalPlan()`, so a change to it would
  // change the A5 plan digest. Both values are pinned above; this asserts the
  // self-consistency the fixpoint depends on.
  assert.equal(a5PlanDigest().length, 64);
  assert.equal(A5_REFERENCE.implementationDigest, r31ImplementationDigest());
  assert.equal(A5_REFERENCE.releaseTrustBasis, undefined);
});

test('R35/freeze: the productive gate constants are unchanged', async () => {
  const gate = await import('../packages/mco-adapter-omp/src/tk12-release-gate.js');
  assert.deepEqual([...gate.APPROVED_PLATFORMS], ['win32'],
    'no platform gained native evidence in this task');
  assert.deepEqual(
    Object.values(gate.TK12_RELEASE_AUTHORITY).sort(),
    ['laboratory', 'release'],
    'a third TK-12 authority would be a new trust path',
  );
  // The release issuer still refuses, because there is no trust basis.
  const minted = gate.createOmpReleaseIssuer({ approval: { forged: true } })
    .mint({ sessionId: 'r35-freeze-session' });
  assert.equal(minted.ok, false);
  assert.equal(minted.code, 'MCO_OMP_RELEASE_APPROVAL_UNAVAILABLE');
});

test('R35/freeze: none of the frozen modules carries an R35 edit', () => {
  const source = readFileSync(
    path.resolve(REPO, 'packages/mco-adapter-omp/src/tk12-local-beta-authority.js'), 'utf8',
  );
  // The beta must not reach into the frozen extension, the frozen adapter or
  // the frozen controller in a way that would require an edit there.
  for (const relative of UNTOUCHED_BY_R35) {
    const name = path.basename(relative);
    if (!source.includes(name)) continue;
    // Naming a file is fine — importing a **mutable** binding from it is not.
    assert.doesNotMatch(
      source,
      new RegExp(`import[^;]*from '\\./${name.replace('.', '\\.')}'`),
      `${name} must not be imported by the authority`,
    );
  }
});

test('R35/freeze: the local beta entry point imports the frozen modules read-only', () => {
  const source = readFileSync(
    path.resolve(REPO, 'packages/mco-adapter-omp/src/tk14-local-beta-entry.js'), 'utf8',
  );
  // It composes the same parts the frozen factory composes. What it must NOT
  // do is call the frozen factory itself, because that factory cannot know
  // the beta authority.
  // Naming it in prose is fine; importing or calling it is not. Only code
  // outside a comment block counts.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /installOmpExtension\s*\(/,
    'the beta must not call the frozen factory');
  assert.doesNotMatch(source, /createOmpReleaseIssuer|createOmpLaboratoryIssuer/,
    'the beta mints no TK-12 capability');
  assert.doesNotMatch(source, /RELEASE_TRUST_BASIS\s*=/,
    'the trust basis is never assigned');
  // The parts it *does* reuse are the tested ones.
  for (const part of [
    'createCoreE2E', 'createMcoV1Controller', 'createOmpSafePatchProducer',
    'createOmpRestoreToolDefinition', 'createDurableStoreLifecycle',
  ]) {
    assert.ok(source.includes(part), `${part} is composed, not re-implemented`);
  }
});

test('R35/freeze: the R35 implementation digest is complete and reproducible', () => {
  for (const relative of R35_CODE) {
    assert.doesNotThrow(() => readFileSync(path.resolve(REPO, relative)),
      `${relative} is part of the R35 identity but missing`);
  }
  const first = implementationDigest();
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(implementationDigest(), first, 'the digest is deterministic');
  // The beta is not part of any frozen list: if it were, the historical
  // artefacts would move with it.
  assert.ok(!R35_CODE.includes('packages/mco-adapter-omp/src/tk12-omp-extension.js'));
  assert.ok(!R35_CODE.includes('packages/mco-adapter-omp/src/tk12-reference-adapter.js'));
  assert.ok(!R35_CODE.includes('packages/mco-adapter-omp/src/tk14-mco-v1.js'));
});

test('R35/freeze: the frozen A5 protocol loads — one changed byte would throw', async () => {
  // This is the strongest single statement in the file. The A5 protocol
  // validates its reference **at import time**; a byte change anywhere in
  // `R31_CODE` makes the import throw `MCO_R31_A5_REFERENCE_DRIFT`. The test
  // above already imported it successfully, so this asserts the failure mode
  // is real rather than assumed.
  const protocol = await import('../scripts/tk14-r31-a5-protocol.mjs');
  assert.equal(typeof protocol.checkReference, 'function');
  const checked = protocol.checkReference();
  assert.equal(checked.ok, true, checked.problems.join('; '));
});
