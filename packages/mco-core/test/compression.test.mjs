/**
 * Unit tests for the TK-06 registry and the deterministic dispatcher.
 *
 * The strategies here are **test fixtures**, not product compressors: TK-07
 * and TK-10 own the real catalogue. A fixture only has to be deterministic and
 * to satisfy the class contract it declares, so the registry, the dispatch
 * order and the class verification can be exercised in isolation.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

import {
  ALLOWED_REVERSIBILITY,
  COMPRESSION_DIAGNOSTICS,
  CompressionContractError,
  DEFAULT_MIN_CONFIDENCE,
  createCompressorRegistry,
  createDispatcher,
  IDENTIFIER_PATTERN,
  normalizeConfidence,
  validateStrategy,
  validateStoreRef,
  byteLengthOf,
  bytesEqual,
} from '../src/compression/index.js';

const SECRET = 'sk-0123456789abcdefghijklmnop';

/** Reverses the text — a bijection, so the fixture is honestly lossless. */
export const reverseStrategy = Object.freeze({
  id: 'fixture-reverse',
  reversibility: 'L',
  detect: (text) => (text.includes('reverse-marker') ? 0.9 : 0),
  compress: (input) => Object.freeze({
    kind: 'ok',
    reversibility: 'L',
    text: [...input.text].reverse().join(''),
    originalBytes: input.byteLength,
    compressedBytes: byteLengthOf([...input.text].reverse().join('')),
    protectedHits: Object.freeze([]),
  }),
  decode: (text) => [...text].reverse().join(''),
});

const registryOf = (...strategies) => createCompressorRegistry(strategies);

test('registry: accepts L and R, rejects I with a content-free error', () => {
  const lossless = reverseStrategy;
  const reversible = Object.freeze({
    id: 'fixture-summary',
    reversibility: 'R',
    detect: () => 0.7,
    compress: () => ({ kind: 'error' }),
  });

  const registry = registryOf(lossless, reversible);
  assert.deepEqual(registry.ids, ['fixture-reverse', 'fixture-summary']);
  assert.equal(registry.size, 2);
  assert.equal(registry.has('fixture-reverse'), true);
  assert.equal(registry.get('fixture-summary').reversibility, 'R');
  assert.deepEqual(ALLOWED_REVERSIBILITY, ['L', 'R']);

  for (const forbidden of ['I', 'i', 'irreversible', '', undefined, null]) {
    assert.throws(
      () => registryOf({
        id: 'fixture-forbidden',
        reversibility: forbidden,
        detect: () => 1,
        compress: () => ({ kind: 'error' }),
      }),
      (error) => {
        assert.ok(error instanceof CompressionContractError);
        assert.equal(error.code, 'MCO_COMPRESS_STRATEGY_UNSAFE_CLASS');
        assert.ok(!error.message.includes(SECRET));
        return true;
      },
      `class ${String(forbidden)} must be refused`,
    );
  }
  // `I` is refused by the only class gate there is: strategy admission.
  assert.equal(ALLOWED_REVERSIBILITY.includes('I'), false);
  assert.equal(IDENTIFIER_PATTERN.test('fixture-reverse'), true);
});

test('registry: rejects duplicate ids instead of shadowing the first strategy', () => {
  const first = { id: 'dup', reversibility: 'R', detect: () => 1, compress: () => ({ kind: 'error' }) };
  const second = { ...first };
  assert.throws(
    () => registryOf(first, second),
    (error) => error.code === 'MCO_COMPRESS_DUPLICATE_ID' && error.message === COMPRESSION_DIAGNOSTICS.MCO_COMPRESS_DUPLICATE_ID,
  );
});

test('registry: rejects a malformed strategy without echoing its content', () => {
  const cases = [
    null,
    'fixture',
    {},
    { id: '', reversibility: 'L', detect: () => 1, compress: () => ({}) },
    { id: 'has space', reversibility: 'L', detect: () => 1, compress: () => ({}) },
    { id: 'no-detect', reversibility: 'L', compress: () => ({}) },
    { id: 'no-compress', reversibility: 'L', detect: () => 1 },
    // An L strategy without an inverse cannot prove its round trip (§5.4).
    { id: 'no-decode', reversibility: 'L', detect: () => 1, compress: () => ({}) },
    { id: 'bad-decode', reversibility: 'L', detect: () => 1, compress: () => ({}), decode: 'nope' },
  ];
  for (const candidate of cases) {
    assert.throws(
      () => registryOf(candidate),
      (error) => {
        assert.ok(error instanceof CompressionContractError);
        assert.ok(!error.message.includes(SECRET));
        return true;
      },
    );
  }
  assert.equal(validateStrategy(reverseStrategy).id, 'fixture-reverse');
});

test('registry: is immutable and keeps the registration order', () => {
  const registry = registryOf(reverseStrategy);
  assert.ok(Object.isFrozen(registry));
  assert.ok(Object.isFrozen(registry.strategies));
  assert.ok(Object.isFrozen(registry.ids));
  assert.throws(() => {
    'use strict';
    registry.strategies.push(reverseStrategy);
  });
  assert.throws(() => {
    'use strict';
    registry.size = 0;
  });
  assert.equal(createCompressorRegistry([]).size, 0, 'an empty registry is valid and inert');
});

const ranked = (id, confidence) => Object.freeze({
  id,
  reversibility: 'R',
  detect: () => confidence,
  compress: () => ({ kind: 'error' }),
});

test('dispatcher: selects the highest confidence and reports it', () => {
  const registry = registryOf(ranked('low', 0.6), ranked('high', 0.95), ranked('middle', 0.75));
  const dispatcher = createDispatcher({ registry });
  const decision = dispatcher.detect('anything');

  assert.equal(decision.selected.id, 'high');
  assert.equal(decision.confidence, 0.95);
  assert.deepEqual(decision.candidates.map((entry) => entry.id), ['high', 'middle', 'low']);
  assert.equal(dispatcher.minimumConfidence, DEFAULT_MIN_CONFIDENCE);
});

test('dispatcher: tie-break is registration order, in both registration orders', () => {
  const forwards = createDispatcher({ registry: registryOf(ranked('alpha', 0.8), ranked('beta', 0.8)) });
  const backwards = createDispatcher({ registry: registryOf(ranked('beta', 0.8), ranked('alpha', 0.8)) });

  assert.equal(forwards.detect('x').selected.id, 'alpha');
  assert.equal(backwards.detect('x').selected.id, 'beta');
  // The same registry must answer identically on every call.
  for (let run = 0; run < 100; run += 1) {
    assert.equal(forwards.detect('x').selected.id, 'alpha');
    assert.equal(backwards.detect('x').selected.id, 'beta');
  }
});

test('dispatcher: below-threshold and absent strategies are "unclassified", not an error', () => {
  const registry = registryOf(ranked('weak', 0.1));
  const dispatcher = createDispatcher({ registry, minimumConfidence: 0.5 });
  const decision = dispatcher.detect('anything');

  assert.equal(decision.selected, null);
  assert.equal(decision.confidence, 0);
  assert.equal(decision.diagnostics.at(-1).code, 'MCO_COMPRESS_UNCLASSIFIED');
  assert.equal(
    createDispatcher({ registry: createCompressorRegistry([]) }).detect('anything').diagnostics[0].code,
    'MCO_COMPRESS_UNCLASSIFIED',
  );
});

test('dispatcher: a throwing or invalid detect is discarded, never propagated', () => {
  const registry = registryOf(
    Object.freeze({
      id: 'throws',
      reversibility: 'R',
      detect: () => {
        throw new Error(`boom ${SECRET}`);
      },
      compress: () => ({ kind: 'error' }),
    }),
    ranked('nan', Number.NaN),
    ranked('infinite', Number.POSITIVE_INFINITY),
    ranked('negative', -0.5),
    ranked('above-one', 1.5),
    ranked('string', '0.9'),
    ranked('winner', 0.9),
  );
  const decision = createDispatcher({ registry }).detect('payload');

  assert.equal(decision.selected.id, 'winner');
  const codes = decision.diagnostics.map((entry) => entry.code);
  assert.equal(codes.filter((code) => code === 'MCO_COMPRESS_DETECT_FAILED').length, 1);
  assert.equal(codes.filter((code) => code === 'MCO_COMPRESS_DETECT_INVALID').length, 5);
  // The thrown message carried the sentinel; none of it may survive.
  const serialized = JSON.stringify(decision);
  assert.ok(!serialized.includes(SECRET), 'a detect exception message must not be echoed');
  assert.ok(!serialized.includes('boom'));
  for (const entry of decision.diagnostics) {
    assert.deepEqual(Object.keys(entry).sort(), ['code', 'message', 'phase', 'strategyId']);
  }
});

test('dispatcher: the tool hint is an optimisation, never truth', () => {
  // `detect` recognises a JSON array; the hint claims a shell transcript.
  const json = Object.freeze({
    id: 'fixture-json',
    reversibility: 'R',
    detect: (text) => (text.trim().startsWith('[') ? 0.95 : 0),
    compress: () => ({ kind: 'error' }),
  });
  const shell = Object.freeze({
    id: 'fixture-shell',
    reversibility: 'R',
    detect: (text) => (text.includes('$ ') ? 0.95 : 0),
    compress: () => ({ kind: 'error' }),
  });
  const dispatcher = createDispatcher({ registry: registryOf(json, shell) });
  const text = '[1, 2, 3]';

  for (const toolHint of ['bash', 'read', 'grep', 'find', 'glob', 'other', 'nonsense', undefined]) {
    const decision = dispatcher.detect(text, { toolHint });
    assert.equal(decision.selected.id, 'fixture-json', `hint ${String(toolHint)} must not misclassify`);
    assert.ok(['bash', 'read', 'grep', 'find', 'glob', 'other'].includes(decision.toolHint));
    assert.equal(decision.toolHint, toolHint === undefined || toolHint === 'nonsense' ? 'other' : toolHint);
  }
});

test('dispatcher: determinism over 100 runs yields identical decisions', () => {
  const registry = registryOf(ranked('a', 0.7), ranked('b', 0.7), ranked('c', 0.9));
  const dispatcher = createDispatcher({ registry });
  const fingerprint = () => JSON.stringify(dispatcher.detect('same input', { toolHint: 'read' }));
  const first = fingerprint();
  for (let run = 0; run < 100; run += 1) assert.equal(fingerprint(), first);
});

test('dispatcher: rejects a missing registry and an out-of-range threshold', () => {
  assert.throws(() => createDispatcher({}), TypeError);
  assert.throws(() => createDispatcher({ registry: registryOf(reverseStrategy), minimumConfidence: 2 }), RangeError);
  assert.throws(() => createDispatcher({ registry: registryOf(reverseStrategy), minimumConfidence: Number.NaN }), RangeError);
});

test('contracts: confidence, byte and reference helpers reject malformed values', () => {
  assert.equal(normalizeConfidence(0), 0);
  assert.equal(normalizeConfidence(1), 1);
  for (const bad of [undefined, null, Number.NaN, -0.1, 1.1, '0.5', {}, []]) {
    assert.equal(normalizeConfidence(bad), null);
  }

  assert.equal(byteLengthOf('ä'), 2);
  assert.equal(byteLengthOf('😀'), 4);
  assert.equal(bytesEqual('a\r\nb', 'a\r\nb'), true);
  assert.equal(bytesEqual('a\r\nb', 'a\nb'), false);
  assert.equal(bytesEqual('a ', 'a'), false);

  const valid = {
    id: 'a'.repeat(64),
    kind: 'tool-result',
    sizeBytes: 5,
    sessionId: 'session-a',
    authority: 'b'.repeat(64),
  };
  const expected = { sessionId: 'session-a', sizeBytes: 5 };
  assert.deepEqual(validateStoreRef(valid, expected), valid);

  const invalid = [
    null,
    'a'.repeat(64), // a bare hash is not authority
    { ...valid, id: 'A'.repeat(64) },
    { ...valid, id: 'abc' },
    { ...valid, kind: '' },
    { ...valid, sizeBytes: 6 },
    { ...valid, sizeBytes: -1 },
    { ...valid, sessionId: 'session-b' },
    { ...valid, authority: 'b'.repeat(63) },
    { ...valid, authority: undefined },
  ];
  for (const ref of invalid) assert.equal(validateStoreRef(ref, expected), null);
});

test('contracts: a reference may be validated without a size expectation', () => {
  const valid = {
    id: 'a'.repeat(64),
    kind: 'tool-result',
    sizeBytes: 5,
    sessionId: 'session-a',
    authority: 'b'.repeat(64),
  };
  // The persisted size belongs to the store; the orchestration validates the
  // session and shape first, then checks the size against the persisted form.
  assert.deepEqual(validateStoreRef(valid, { sessionId: 'session-a' }), valid);
  assert.equal(validateStoreRef(valid, { sessionId: 'session-b' }), null);
  // The comparison is stricter than UTF-8 bytes: lone surrogates differ.
  assert.equal(bytesEqual('\uD800', '\uD801'), false);
  assert.equal(bytesEqual('\uD800', '\uD800'), true);
});

test('core boundary: the compression module imports only core-internal modules', async () => {
  const directory = fileURLToPath(new URL('../src/compression/', import.meta.url));
  const files = ['contracts.js', 'registry.js', 'dispatcher.js', 'orchestration.js', 'index.js'];
  const forbidden = [
    'mco-adapter', 'mco-benchmarks', '@mco/config', '@mco/adapter', 'node:fs', 'node:net',
    'node:http', 'node:https', 'node:os', 'node:process', 'child_process', 'node:crypto',
  ];

  for (const file of files) {
    const source = await readFile(nodePath.join(directory, file), 'utf8');
    for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      assert.ok(specifier.startsWith('./') || specifier.startsWith('../'), `${file}: ${specifier}`);
      for (const banned of forbidden) {
        assert.ok(!specifier.includes(banned), `${file} must not import ${banned}`);
      }
    }
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const identifier of ['Date.now', 'Math.random', 'process.env', 'Intl.', 'toLocaleString']) {
      assert.ok(!code.includes(identifier), `${file} must not consult ${identifier}`);
    }

    // Spec §5.10 / issue #19: no host, provider, manifest, model or cost
    // knowledge may reach the core. The scan runs on code with the comments
    // stripped, so prose cannot satisfy the rule and a plain English word in
    // a comment cannot break it.
    for (const identifier of [
      'omp', 'ExtensionAPI', 'registerTool', 'manifest', 'X-Manifest-',
      'cache_control', 'anthropic', 'openai', 'gemini', 'tokenizer', 'pricePerToken',
    ]) {
      const pattern = new RegExp(`\\b${identifier.replace(/[-]/g, '\\-')}\\b`, 'i');
      assert.ok(!pattern.test(code), `${file} must not mention "${identifier}" (spec §5.10)`);
    }
  }
});
