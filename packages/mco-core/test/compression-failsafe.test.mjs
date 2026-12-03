/**
 * Fail-safe orchestration tests for TK-06.
 *
 * Every test here proves one thing: a failure produces the **verbatim**
 * original. The strategies and the persistence gate are fixtures; the real
 * compressors belong to TK-07/TK-10 and the real write to TK-09.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  COMPRESSION_MODES,
  createCompressionCore,
  createCompressorRegistry,
  byteLengthOf,
  MAX_PROTECTED_HITS,
  PROTECTED_RULE_TOKENS,
  validateCompressionPolicy,
} from '../src/compression/index.js';
import { deriveStoreId } from '../src/store/index.js';

const SECRET = 'sk-0123456789abcdefghijklmnop';
const SESSION = 'session-a';
const AUTHORITY = 'b'.repeat(64);

/**
 * Builds the session-bound reference a real store would issue for `text`.
 * The content id is derived, never fabricated: the orchestration binds
 * `ref.id` to the persisted bytes, so a placeholder hash would test nothing.
 */
const refFor = (text) => ({
  id: deriveStoreId(text),
  kind: 'tool-result',
  sizeBytes: byteLengthOf(text),
  sessionId: SESSION,
  authority: AUTHORITY,
});

/**
 * A recording persistence gate. `events` is the shared order trace: the
 * orchestration must produce `detect:*` → `persist` → `compress`.
 */
function gate({ events = [], reply } = {}) {
  const calls = [];
  return {
    calls,
    events,
    async persist(request) {
      calls.push(request);
      events.push('persist');
      if (reply !== undefined) return reply(request);
      // The store redacts before the write; here nothing is redacted, so the
      // persisted form is the input and the reference is derived from it.
      return { ok: true, ref: refFor(request.text), persistedText: request.text };
    },
  };
}

/** An L fixture: reverses code points, so the inverse is exact. */
const reverse = {
  id: 'fixture-reverse',
  reversibility: 'L',
  detect: () => 0.9,
  compress: (input) => {
    const text = [...input.text].reverse().join('');
    return {
      kind: 'ok',
      reversibility: 'L',
      text,
      originalBytes: input.byteLength,
      compressedBytes: byteLengthOf(text),
      protectedHits: [],
    };
  },
  decode: (text) => [...text].reverse().join(''),
};

/** An R fixture: replaces the body with a reference placeholder. */
const summarize = {
  id: 'fixture-summary',
  reversibility: 'R',
  detect: () => 0.9,
  compress: (input) => {
    // The orchestration hands the canonical, resolvable placeholder form in
    // `storeRefToken`; a real R strategy embeds exactly that.
    const text = input.storeRefToken ?? `[mco:${input.storeRef?.id ?? 'unbound'}]`;
    return {
      kind: 'ok',
      reversibility: 'R',
      text,
      storeRef: input.storeRef,
      originalBytes: input.byteLength,
      compressedBytes: byteLengthOf(text),
      protectedHits: [],
    };
  },
};

const build = (strategies, options = {}) => {
  const events = options.events ?? [];
  const persistence = options.persistence ?? gate({ events });
  const core = createCompressionCore({
    registry: createCompressorRegistry(strategies),
    policy: { mode: COMPRESSION_MODES.APPLY, ...(options.policy ?? {}) },
    persistence,
    ...(options.onDiagnostic === undefined ? {} : { onDiagnostic: options.onDiagnostic }),
    ...(options.detectSecret === undefined ? {} : { detectSecret: options.detectSecret }),
  });
  return { core, persistence, events };
};

/** Runs one compression and asserts the bypass shape. */
async function assertBypass(promise, original, code) {
  const result = await promise;
  assert.equal(result.status, 'original');
  assert.equal(result.text, original, 'the bypass must be the verbatim original');
  assert.equal(result.byteLength, byteLengthOf(original));
  assert.equal(result.reason, code);
  assert.equal(result.diagnostics[0].code, code);
  return result;
}

// --- order -----------------------------------------------------------------

test('order: detect → persist(confirmed) → compress, never compress before the ack', async () => {
  const events = [];
  const trace = [];
  const strategy = {
    ...reverse,
    detect: (text) => {
      trace.push('detect');
      return reverse.detect(text);
    },
    compress: (input) => {
      trace.push('compress');
      return reverse.compress(input);
    },
  };
  const persistence = {
    async persist(request) {
      trace.push('persist');
      return { ok: true, ref: refFor(request.text), persistedText: request.text };
    },
  };
  const core = createCompressionCore({
    registry: createCompressorRegistry([strategy]),
    policy: { mode: COMPRESSION_MODES.APPLY },
    persistence,
  });

  const result = await core.compress('hello world', { sessionId: SESSION, toolHint: 'read' });
  assert.equal(result.status, 'compressed');
  assert.deepEqual(trace, ['detect', 'persist', 'compress']);
});

test('order: a failed acknowledgement never reaches the compressor', async () => {
  let compressed = 0;
  const strategy = { ...reverse, compress: (input) => { compressed += 1; return reverse.compress(input); } };
  for (const reply of [
    () => ({ ok: false, code: 'MCO_STORE_WRITE_FAILED' }),
    () => ({ ok: true }),
    () => ({ ok: true, ref: null }),
    () => {
      throw new Error(`write failed for ${SECRET}`);
    },
    () => undefined,
    () => ({ ok: 'true', ref: refFor('hello world') }),
  ]) {
    const core = createCompressionCore({
      registry: createCompressorRegistry([strategy]),
      policy: { mode: COMPRESSION_MODES.APPLY },
      persistence: gate({ reply }),
    });
    const result = await core.compress('hello world', { sessionId: SESSION });
    assert.equal(result.status, 'original');
    assert.equal(result.text, 'hello world');
    assert.equal(compressed, 0, 'no compression without a confirmed write');
  }
});

test('order: analyze mode neither persists nor compresses', async () => {
  const { core, persistence } = build([reverse], { policy: { mode: COMPRESSION_MODES.ANALYZE } });
  const original = 'hello world';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_ANALYZE_ONLY');
  assert.equal(persistence.calls.length, 0, 'analyze mode must not touch the store');
});

test('order: no persistence gate means no compressed result', async () => {
  const core = createCompressionCore({
    registry: createCompressorRegistry([reverse, summarize]),
    policy: { mode: COMPRESSION_MODES.APPLY },
  });
  const original = 'hello world';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_PERSISTENCE_REQUIRED');
  await assertBypass(
    core.compress(original, { sessionId: SESSION, toolHint: 'bash' }),
    original,
    'MCO_COMPRESS_PERSISTENCE_REQUIRED',
  );
});

test('order: an unbound original cannot be persisted', async () => {
  const { core, persistence } = build([reverse]);
  const original = 'hello world';
  await assertBypass(core.compress(original), original, 'MCO_COMPRESS_PERSISTENCE_INVALID');
  assert.equal(persistence.calls.length, 0, 'nothing is written without a session binding');
});

test('order: the persistence gate receives the original and its session metadata', async () => {
  const { core, persistence } = build([reverse]);
  await core.compress('payload body', {
    sessionId: SESSION,
    kind: 'tool-result',
    toolName: 'read_file',
    toolCallId: 'call-1',
  });
  assert.equal(persistence.calls.length, 1);
  const [request] = persistence.calls;
  assert.deepEqual(request, {
    text: 'payload body',
    byteLength: 12,
    sessionId: SESSION,
    kind: 'tool-result',
    toolName: 'read_file',
    toolCallId: 'call-1',
  });
});

// --- persistence binding ---------------------------------------------------

test('persistence: an ack whose id names different content is not a confirmation', async () => {
  // A formally valid reference for a *different* text would publish an R
  // placeholder that resolves to the wrong original (§5.3, V1).
  let compressed = 0;
  const strategy = {
    ...summarize,
    compress: (input) => {
      compressed += 1;
      return summarize.compress(input);
    },
  };
  const original = 'payload body';
  const { core } = build([strategy], {
    persistence: gate({
      reply: () => ({
        ok: true,
        ref: refFor('some other content'),
        persistedText: original,
      }),
    }),
  });
  await assertBypass(
    core.compress(original, { sessionId: SESSION }),
    original,
    'MCO_COMPRESS_PERSISTENCE_INVALID',
  );
  assert.equal(compressed, 0, 'no compression on an unbound acknowledgement');
});

test('persistence: the confirmed id is the hash of the persisted text, also when redaction changed it', async () => {
  const original = 'secret body';
  const persistedText = 'redacted body';
  const { core } = build([summarize], {
    persistence: gate({
      reply: () => ({ ok: true, ref: refFor(persistedText), persistedText }),
    }),
  });

  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'compressed');
  assert.equal(result.reversibility, 'R');
  assert.equal(result.storeRef.id, deriveStoreId(persistedText), 'the reference names what was persisted');
  assert.notEqual(result.storeRef.id, deriveStoreId(original), 'never the unredacted input');
  assert.equal(result.storeRef.sizeBytes, byteLengthOf(persistedText));
});

// --- guards ----------------------------------------------------------------

test('guard: disabled, protected roles, protection flags and message boundaries bypass', async () => {
  const cases = [
    [{ policy: { enabled: false } }, {}, 'MCO_COMPRESS_DISABLED'],
    [{}, { role: 'system' }, 'MCO_COMPRESS_PROTECTED'],
    [{}, { role: 'developer' }, 'MCO_COMPRESS_PROTECTED'],
    [{}, { protected: true }, 'MCO_COMPRESS_PROTECTED'],
    [{}, { bypass: true }, 'MCO_COMPRESS_PROTECTED'],
    [{}, { crossesMessageBoundary: true }, 'MCO_COMPRESS_PROTECTED'],
  ];
  for (const [options, signals, code] of cases) {
    const { core, persistence } = build([reverse], options);
    const original = 'hello world';
    await assertBypass(core.compress(original, { sessionId: SESSION, ...signals }), original, code);
    assert.equal(persistence.calls.length, 0, `${code} must not reach persistence`);
  }
});

test('guard: a payload below minBytes bypasses, at and above the threshold it does not', async () => {
  const original = '0123456789';
  const below = build([reverse], { policy: { minBytes: 11 } });
  await assertBypass(below.core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_TOO_SMALL');
  assert.equal(below.persistence.calls.length, 0);

  const at = build([reverse], { policy: { minBytes: 10 } });
  const result = await at.core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'compressed');

  const empty = build([reverse]);
  await assertBypass(empty.core.compress('', { sessionId: SESSION }), '', 'MCO_COMPRESS_TOO_SMALL');
});

test('guard: a secret-bearing payload is never compressed and never persisted', async () => {
  const { core, persistence } = build([reverse, summarize]);
  const original = `Authorization: Bearer ${SECRET}`;
  const result = await assertBypass(
    core.compress(original, { sessionId: SESSION }),
    original,
    'MCO_COMPRESS_SECRET',
  );
  // The *text* is the original by design — that is the fail-safe contract.
  // What must stay payload-free is the diagnostic channel.
  assert.ok(!JSON.stringify(result.diagnostics).includes(SECRET));
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(persistence.calls.length, 0);
});

test('guard: a detector that cannot answer is not permission to compress', async () => {
  const core = createCompressionCore({
    registry: createCompressorRegistry([reverse]),
    policy: { mode: COMPRESSION_MODES.APPLY },
    persistence: gate(),
    detectSecret: () => {
      throw new Error('detector failed');
    },
  });
  const original = 'hello world';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_PROTECTED');
});

// --- dispatch --------------------------------------------------------------

test('dispatch: unclassifiable input is a result, never an error and never a catch-all', async () => {
  const { core, persistence } = build([
    { ...reverse, detect: () => 0, id: 'fixture-zero' },
    { ...summarize, detect: () => 0.2, id: 'fixture-weak' },
  ]);
  const original = 'plain text nobody recognises';
  const result = await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_UNCLASSIFIED');
  assert.equal(result.diagnostics[0].message.length > 0, true);
  assert.equal(persistence.calls.length, 0, 'no write for unclassifiable input');
  assert.equal(core.registry.size, 2);
});

test('dispatch: an empty registry yields the original', async () => {
  const core = createCompressionCore({
    registry: createCompressorRegistry([]),
    policy: { mode: COMPRESSION_MODES.APPLY },
    persistence: gate(),
  });
  await assertBypass(core.compress('hello', { sessionId: SESSION }), 'hello', 'MCO_COMPRESS_UNCLASSIFIED');
});

// --- strategy results ------------------------------------------------------

test('result: a thrown strategy is contained and its message never surfaces', async () => {
  const strategy = {
    ...reverse,
    compress: () => {
      throw new Error(`failed while reading ${SECRET}`);
    },
  };
  const { core } = build([strategy]);
  const original = 'hello world';
  const result = await assertBypass(
    core.compress(original, { sessionId: SESSION }),
    original,
    'MCO_COMPRESS_STRATEGY_THREW',
  );
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(SECRET));
  assert.ok(!serialized.includes('failed while reading'));
});

test('result: kind "error" yields the original, never empty text', async () => {
  const strategy = { ...reverse, compress: () => ({ kind: 'error', reversibility: 'L', text: '', reason: SECRET }) };
  const { core, persistence } = build([strategy]);
  const original = 'hello world';
  const result = await assertBypass(
    core.compress(original, { sessionId: SESSION }),
    original,
    'MCO_COMPRESS_RESULT_ERROR',
  );
  assert.notEqual(result.text, '');
  assert.ok(!JSON.stringify(result).includes(SECRET), 'the strategy reason must not be propagated');
  assert.equal(persistence.calls.length, 1, 'the original was still persisted first');
});

test('result: a thrown compressor never escapes as an exception', async () => {
  const strategy = {
    ...reverse,
    compress: () => {
      throw new TypeError('payload exploded');
    },
  };
  const core = createCompressionCore({
    registry: createCompressorRegistry([strategy]),
    policy: { mode: COMPRESSION_MODES.APPLY },
    persistence: gate(),
  });
  const result = await core.compress('hello world', { sessionId: SESSION });
  assert.equal(result.status, 'original');
  await assert.doesNotReject(core.compress('hello world', { sessionId: SESSION }));
});

test('result: class mismatch, malformed or impossible results are discarded', async () => {
  const original = 'hello world';
  const size = byteLengthOf(original);
  const cases = [
    { kind: 'ok', reversibility: 'R', text: 'x', originalBytes: size, compressedBytes: 1 },
    { kind: 'lossless', reversibility: 'L', text: 'x', originalBytes: size, compressedBytes: 1 },
    { kind: 'ok', reversibility: 'L', text: undefined, originalBytes: size, compressedBytes: 0 },
    { kind: 'ok', reversibility: 'L', text: 'x', originalBytes: size + 1, compressedBytes: 1 },
    { kind: 'ok', reversibility: 'L', text: 'x', originalBytes: size, compressedBytes: 99 },
    { kind: 'ok', reversibility: 'L', text: 'x', originalBytes: size, compressedBytes: 1, decode: null },
    null,
    'not a result',
  ];
  for (const candidate of cases) {
    const strategy = { ...reverse, compress: () => candidate };
    const { core } = build([strategy]);
    const result = await core.compress(original, { sessionId: SESSION });
    assert.equal(result.status, 'original');
    assert.equal(result.text, original);
    assert.ok(
      [
        'MCO_COMPRESS_CLASS_MISMATCH',
        'MCO_COMPRESS_RESULT_INVALID',
        // A structurally plausible result whose inverse does not reproduce the
        // persisted bytes is caught by the round trip, not by the shape check.
        'MCO_COMPRESS_ROUNDTRIP_FAILED',
      ].includes(result.reason),
      `unexpected reason ${result.reason}`,
    );
  }
});

test('failsafe: a throwing result getter cannot make compress() reject', async () => {
  // The strategy result is an object the strategy controls: after the store has
  // already confirmed the write, a getter or a proxy trap may throw at any
  // property read. That throw belongs to the strategy, not to the caller.
  const SENTINEL = 'hostile-result-sentinel-9f2c';
  const original = 'hello world';
  const size = byteLengthOf(original);
  const candidates = [
    () => ({
      get kind() {
        throw new Error(SENTINEL);
      },
      reversibility: 'L',
      text: 'x',
      originalBytes: size,
      compressedBytes: 1,
      protectedHits: [],
    }),
    // A proxy whose data reads throw. `then` is answered so the await protocol
    // itself does not reject before verification starts.
    () => new Proxy({}, {
      get(target, key) {
        if (key === 'then') return undefined;
        throw new Error(SENTINEL);
      },
    }),
    () => ({
      kind: 'ok',
      reversibility: 'L',
      get text() {
        throw new Error(SENTINEL);
      },
      originalBytes: size,
      compressedBytes: 0,
      protectedHits: [],
    }),
    () => ({
      kind: 'ok',
      get reversibility() {
        throw new Error(SENTINEL);
      },
      text: 'x',
      originalBytes: size,
      compressedBytes: 1,
      protectedHits: [],
    }),
    () => ({
      kind: 'ok',
      reversibility: 'L',
      text: 'x',
      originalBytes: size,
      compressedBytes: 1,
      get protectedHits() {
        throw new Error(SENTINEL);
      },
    }),
    () => ({
      kind: 'ok',
      reversibility: 'R',
      text: 'x',
      originalBytes: size,
      compressedBytes: 1,
      get storeRef() {
        throw new Error(SENTINEL);
      },
    }),
  ];
  for (const make of candidates) {
    const captured = [];
    const core = createCompressionCore({
      registry: createCompressorRegistry([{ ...reverse, compress: make }]),
      policy: { mode: COMPRESSION_MODES.APPLY },
      persistence: gate(),
      onDiagnostic: (diagnostic) => captured.push(diagnostic),
    });
    const result = await assertBypass(
      core.compress(original, { sessionId: SESSION }),
      original,
      'MCO_COMPRESS_RESULT_INVALID',
    );
    const serialized = JSON.stringify({ result, captured });
    assert.ok(!serialized.includes(SENTINEL), 'the thrown message must never surface');
    await assert.doesNotReject(core.compress(original, { sessionId: SESSION }));
  }
});

test('input: class L receives no restore capability, class R receives the reference', async () => {
  const keys = {};
  const lStrategy = {
    ...reverse,
    compress: (input) => {
      keys.L = Object.keys(input).sort();
      return reverse.compress(input);
    },
  };
  const rStrategy = {
    ...summarize,
    compress: (input) => {
      keys.R = Object.keys(input).sort();
      return summarize.compress(input);
    },
  };
  const original = 'hello world';

  const { core: lCore } = build([lStrategy]);
  assert.equal((await lCore.compress(original, { sessionId: SESSION })).status, 'compressed');
  assert.deepEqual(keys.L, ['byteLength', 'text', 'toolHint']);

  const { core: rCore } = build([rStrategy]);
  assert.equal((await rCore.compress(original, { sessionId: SESSION })).status, 'compressed');
  assert.deepEqual(keys.R, ['byteLength', 'storeRef', 'storeRefToken', 'text', 'toolHint']);
});

// --- L verification --------------------------------------------------------

test('L: the round trip is byte-exact for CRLF, trailing whitespace, Unicode and ordering', async () => {
  const fixtures = [
    'line one\r\nline two\r\n',
    'line one\nline two\n',
    'trailing spaces   \n\tand a tab\t\n',
    'unicode: äöü ß 😀 中文 end',
    '{"z":1,"a":2,"m":[3,2,1]}',
    '\r\n\r\n\r\n',
    'a\r\nb\nc\rd',
  ];
  const { core } = build([reverse]);
  for (const original of fixtures) {
    const result = await core.compress(original, { sessionId: SESSION });
    assert.equal(result.status, 'compressed');
    assert.equal(reverse.decode(result.text), original);
    assert.equal(result.text, [...original].reverse().join(''));
  }
});


test('L: unsupported NUL bypasses without changing original bytes', async () => {
  const { core } = build([reverse]);
  const original = 'ordinary \u0000 text';

  const result = await core.compress(original, {
    sessionId: SESSION
  });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_PROTECTED');
  assert.equal(result.text, original);
});

test('L: a round trip that is not byte-identical falls back to the original', async () => {
  const sortLines = {
    id: 'fixture-sort-lines',
    reversibility: 'L',
    detect: () => 1,
    compress: (input) => {
      const text = input.text.split('\n').sort().join('\n');
      return {
        kind: 'ok',
        reversibility: 'L',
        text,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
      };
    },
    // The fixture's inverse is the identity: sorting is not reversible, so the
    // class claim is a lie and the core must catch it.
    decode: (text) => text,
  };
  const { core } = build([sortLines]);
  const original = 'b\na\nc';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_ROUNDTRIP_FAILED');
});

test('L: a decoder that throws or returns a non-string falls back to the original', async () => {
  for (const decode of [
    () => {
      throw new Error(`decode failed ${SECRET}`);
    },
    () => 42,
    () => undefined,
  ]) {
    const strategy = { ...reverse, decode };
    const { core } = build([strategy]);
    const original = 'hello world';
    const result = await assertBypass(
      core.compress(original, { sessionId: SESSION }),
      original,
      'MCO_COMPRESS_ROUNDTRIP_FAILED',
    );
    assert.ok(!JSON.stringify(result).includes(SECRET));
  }
});

test('L: a registry entry without a decoder is refused at verification, not crashed on', async () => {
  // Bypasses `validateStrategy` on purpose: a hand-built registry must not be
  // able to smuggle an unverifiable L strategy into the pipeline.
  const { decode, ...withoutDecode } = reverse;
  assert.equal(typeof decode, 'function');
  const core = createCompressionCore({
    registry: { strategies: Object.freeze([withoutDecode]) },
    policy: { mode: COMPRESSION_MODES.APPLY },
    persistence: gate(),
  });
  const original = 'hello world';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_DECODER_MISSING');
});

test('L: the round trip is measured against the persisted (redacted) form', async () => {
  // The store redacts before the write, so the persisted text is what a restore
  // returns. A compressor that inverted the unredacted input would be lying.
  const { core } = build([reverse], {
    persistence: gate({
      reply: () => ({
        ok: true,
        // The reference describes the **persisted** bytes (redacted: '+' instead
        // of the removed characters), which is what a restore can reproduce.
        ref: refFor('redacted body'),
        persistedText: 'redacted body',
      }),
    }),
  });
  const original = 'secret body';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_ROUNDTRIP_FAILED');
});

// --- R references ----------------------------------------------------------

test('R: a confirmed session-bound reference is accepted and carried in the placeholder', async () => {
  const { core } = build([{ ...summarize, detect: (text) => (text.includes('zzz') ? 0.9 : 0) }]);
  const original = 'zzz payload body';
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'compressed');
  assert.equal(result.reversibility, 'R');
  assert.match(result.text, /^\[mco-ref:[0-9a-f]{64}:tool-result:\d+:session-a:[0-9a-f]{64}\]$/);
  assert.deepEqual(result.storeRef, refFor(original));
});

test('R: a bare hash, a foreign session, a foreign authority or a missing placeholder is refused', async () => {
  const original = 'payload body';
  const size = byteLengthOf(original);
  const variants = [
    (input) => ({ ...input.storeRef, authority: undefined }),
    (input) => input.storeRef.id,
    (input) => ({ ...input.storeRef, sessionId: 'session-b' }),
    (input) => ({ ...input.storeRef, authority: 'c'.repeat(64) }),
    (input) => ({ ...input.storeRef, sizeBytes: size + 1 }),
    (input) => ({ ...input.storeRef, kind: '' }),
    () => undefined,
  ];
  for (const refusals of variants) {
    const strategy = {
      ...summarize,
      compress: (input) => {
        const text = '[mco:no-reference]';
        return {
          kind: 'ok',
          reversibility: 'R',
          text,
          storeRef: refusals(input),
          originalBytes: input.byteLength,
          compressedBytes: byteLengthOf(text),
        };
      },
    };
    const { core } = build([strategy]);
    await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_REF_INVALID');
  }
});

test('R: a placeholder that omits the confirmed id is refused', async () => {
  const strategy = {
    ...summarize,
    compress: (input) => {
      const text = '[mco:summary]';
      return {
        kind: 'ok',
        reversibility: 'R',
        text,
        storeRef: input.storeRef,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
      };
    },
  };
  const { core } = build([strategy]);
  const original = 'payload body';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_REF_INVALID');
});

test('R: a strategy cannot invent a reference the gate did not confirm', async () => {
  const strategy = {
    ...summarize,
    compress: (input) => {
      const ref = { ...input.storeRef, id: 'd'.repeat(64) };
      const text = `[mco:${ref.id}]`;
      return {
        kind: 'ok',
        reversibility: 'R',
        text,
        storeRef: ref,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
      };
    },
  };
  const { core } = build([strategy]);
  const original = 'payload body';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_REF_INVALID');
});

test('R: a bare content id as the placeholder is refused — the store cannot resolve it', async () => {
  // The finding this closes: `text.includes(ref.id)` used to accept the bare
  // hash, but §5.3 (V1) requires id + kind + size + session + authority in the
  // reference, and `OriginalStore.get({ id })` proves a bare hash resolves
  // nothing (loss L3).
  const strategy = {
    ...summarize,
    compress: (input) => {
      const text = input.storeRef.id;
      return {
        kind: 'ok',
        reversibility: 'R',
        text,
        storeRef: input.storeRef,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
      };
    },
  };
  const { core } = build([strategy]);
  const original = 'payload body';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_REF_INVALID');
});

test('R: a non-canonical or duplicated reference token is refused', async () => {
  const original = 'payload body';
  const contentId = deriveStoreId(original);
  const size = byteLengthOf(original);
  const token = `[mco-ref:${contentId}:tool-result:${size}:${SESSION}:${AUTHORITY}]`;
  const fixtures = [
    // Missing the authority (a resolvable placeholder needs all five fields).
    `[mco-ref:${contentId}:tool-result:${size}:${SESSION}]`,
    // Right shape, wrong session.
    `[mco-ref:${contentId}:tool-result:${size}:session-b:${AUTHORITY}]`,
    // Two placeholders: one ref per compressed form (§5.3, V1).
    `${token}${token}`,
    // A second, foreign ref next to the valid one.
    `${token}[mco-ref:${'e'.repeat(64)}:tool-result:${size}:${SESSION}:${AUTHORITY}]`,
  ];
  for (const text of fixtures) {
    const strategy = {
      ...summarize,
      compress: (input) => ({
        kind: 'ok',
        reversibility: 'R',
        text,
        storeRef: input.storeRef,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
      }),
    };
    const { core } = build([strategy]);
    await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_REF_INVALID');
  }
});

test('R: a relabelled kind is refused even with the canonical placeholder token', async () => {
  // `kind` is one of the five fields the reference must match (§5.3, V1). A
  // result that carries the confirmed token but describes a different kind
  // would publish a reference the placeholder does not support.
  const strategy = {
    ...summarize,
    compress: (input) => ({
      kind: 'ok',
      reversibility: 'R',
      text: input.storeRefToken,
      storeRef: { ...input.storeRef, kind: 'wrong-kind' },
      originalBytes: input.byteLength,
      compressedBytes: byteLengthOf(input.storeRefToken),
      protectedHits: [],
    }),
  };
  const { core } = build([strategy]);
  const original = 'payload body';
  await assertBypass(core.compress(original, { sessionId: SESSION }), original, 'MCO_COMPRESS_REF_INVALID');
});

test('R: the published storeRef is the confirmed reference, not the strategy copy', async () => {
  const strategy = {
    ...summarize,
    compress: (input) => ({
      kind: 'ok',
      reversibility: 'R',
      text: input.storeRefToken,
      // Same five values, but a mutable lookalike with an extra field.
      storeRef: { ...input.storeRef, injected: 'strategy-owned' },
      originalBytes: input.byteLength,
      compressedBytes: byteLengthOf(input.storeRefToken),
      protectedHits: [],
    }),
  };
  const { core } = build([strategy]);
  const original = 'payload body';
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'compressed');
  assert.deepEqual(Object.keys(result.storeRef).sort(), [
    'authority',
    'id',
    'kind',
    'sessionId',
    'sizeBytes',
  ]);
  assert.equal(result.storeRef.id, deriveStoreId(original));
  assert.equal(Object.isFrozen(result.storeRef), true);
});

// --- output protection -----------------------------------------------------

test('output: a compressed form that synthesises a secret is discarded', async () => {
  const strategy = {
    ...reverse,
    compress: (input) => {
      const text = `Authorization: Bearer ${SECRET}`;
      return {
        kind: 'ok',
        reversibility: 'L',
        text,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
      };
    },
    decode: () => 'hello world',
  };
  const { core } = build([strategy]);
  const original = 'hello world';
  const result = await assertBypass(
    core.compress(original, { sessionId: SESSION }),
    original,
    'MCO_COMPRESS_OUTPUT_PROTECTED',
  );
  assert.ok(!JSON.stringify(result).includes(SECRET));
});

test('output: protectedHits reported by a strategy never override the guard', async () => {
  // The strategy claims nothing was protected; the caller's signal already
  // bypassed before it could run. The reverse is also true: a strategy may not
  // use `protectedHits: []` to talk the core out of a guard.
  let ran = 0;
  const strategy = { ...reverse, compress: (input) => { ran += 1; return reverse.compress(input); } };
  const { core, persistence } = build([strategy]);
  const original = 'hello world';
  await core.compress(original, { sessionId: SESSION, protected: true });
  assert.equal(ran, 0);
  assert.equal(persistence.calls.length, 0);

  const allowed = await core.compress(original, { sessionId: SESSION });
  assert.equal(allowed.status, 'compressed');
  assert.deepEqual(allowed.protectedHits, []);
});

test('output: protectedHits is a closed rule vocabulary, not a place to smuggle payload', async () => {
  const original = 'hello world';
  const strategy = {
    ...reverse,
    compress: (input) => {
      const text = [...input.text].reverse().join('');
      return {
        kind: 'ok',
        reversibility: 'L',
        text,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
        // A strategy may not use the echoed field to leak the body, prose or a
        // rule name §6 does not define.
        protectedHits: [
          'stacktrace',
          'paths.file-line',
          'not-a-rule',
          'model-tool-choice',
          original,
          `leak ${original}`,
          'x'.repeat(65),
        ],
      };
    },
  };
  const { core } = build([strategy]);
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'compressed');
  assert.deepEqual(result.protectedHits, ['stacktrace', 'paths.file-line', 'model-tool-choice']);
  assert.ok(!JSON.stringify(result).includes('not-a-rule'));
});

test('output: protectedHits cannot carry payload or secrets', async () => {
  // §5.1 defines `protectedHits` as "which protected-content rules applied",
  // and §6 enumerates them. The field is echoed, so anything open-ended there
  // is a content AND secret channel: an identifier pattern alone admits both
  // an ordinary payload word and a real credential. The gate is membership in
  // the closed §6 vocabulary plus the §6.6 secret re-check.
  const PAYLOAD_WORD = 'payload-body';
  const PAYLOAD_SECRET = 'sk-ABCdef0123456789ghij';
  const LEGAL = 'stacktrace';
  const CHUNK = 'A'.repeat(64);
  const CHUNKS = Array.from({ length: 50 }, () => CHUNK);
  const RECONSTRUCTED = CHUNKS.join('');

  const hitsFor = {
    L: [PAYLOAD_WORD, PAYLOAD_SECRET],
    R: [PAYLOAD_WORD, PAYLOAD_SECRET],
    mixed: [LEGAL, PAYLOAD_WORD, PAYLOAD_SECRET],
    chunked: CHUNKS,
  };

  for (const reversibility of ['L', 'R']) {
    for (const [label, hits] of Object.entries(hitsFor)) {
      const captured = [];
      const strategy = reversibility === 'L'
        ? {
          ...reverse,
          compress: (input) => ({ ...reverse.compress(input), protectedHits: hits }),
        }
        : {
          ...summarize,
          compress: (input) => ({ ...summarize.compress(input), protectedHits: hits }),
        };
      const core = createCompressionCore({
        registry: createCompressorRegistry([strategy]),
        policy: { mode: COMPRESSION_MODES.APPLY },
        persistence: gate(),
        onDiagnostic: (diagnostic) => captured.push(diagnostic),
      });

      const original = 'hello world';
      const result = await core.compress(original, { sessionId: SESSION });
      assert.equal(result.status, 'compressed', `${reversibility}/${label} stays a valid transform`);

      const serialized = JSON.stringify({ result, captured });
      for (const leaked of [PAYLOAD_WORD, PAYLOAD_SECRET, CHUNK, RECONSTRUCTED]) {
        assert.ok(!serialized.includes(leaked), `${reversibility}/${label} must not echo a hit value`);
      }
      if (label === 'mixed') {
        assert.deepEqual(result.protectedHits, [LEGAL], 'only the legal rule survives');
      } else {
        assert.deepEqual(result.protectedHits, [], `${reversibility}/${label} drops every hit`);
      }
    }
  }
});

test('output: an oversized protectedHits array is rejected before any element is read', async () => {
  // PR #41 review: an adversarial array must be neither traversed nor copied
  // into an intermediate structure, so the work is bounded **before** the
  // first element is read. The proof is the zero index reads and the single
  // `length` read — never a timing assertion.
  const HOSTILE_FRAGMENT = 'hostile-payload-fragment-7b1e';
  const SENTINEL = 'hostile-hits-sentinel-4d8a';
  const original = 'hello world';
  const backing = () => Array.from({ length: 100_000 }, () => HOSTILE_FRAGMENT);
  const fixtureFor = (reversibility) => (reversibility === 'L' ? reverse : summarize);

  const spy = () => {
    const state = { indexReads: 0, lengthReads: 0 };
    const proxy = new Proxy(backing(), {
      get(target, key, receiver) {
        if (key === 'length') {
          state.lengthReads += 1;
          return target[key];
        }
        if (typeof key === 'string' && /^\d+$/.test(key)) {
          state.indexReads += 1;
          throw new Error(SENTINEL);
        }
        return Reflect.get(target, key, receiver);
      },
    });
    return { proxy, state };
  };

  for (const reversibility of ['L', 'R']) {
    const base = fixtureFor(reversibility);
    const { proxy, state } = spy();
    const captured = [];
    const core = createCompressionCore({
      registry: createCompressorRegistry([{
        ...base,
        compress: (input) => ({ ...base.compress(input), protectedHits: proxy }),
      }]),
      policy: { mode: COMPRESSION_MODES.APPLY },
      persistence: gate(),
      onDiagnostic: (diagnostic) => captured.push(diagnostic),
    });

    const result = await core.compress(original, { sessionId: SESSION });
    assert.equal(result.status, 'original', `${reversibility}: an oversized array must bypass`);
    assert.equal(result.text, original, `${reversibility}: the bypass is the byte-identical original`);
    assert.equal(result.reason, 'MCO_COMPRESS_RESULT_INVALID', `${reversibility}: fail-safe rejection`);
    assert.equal(state.indexReads, 0, `${reversibility}: no element is ever read`);
    assert.equal(state.lengthReads, 1, `${reversibility}: the cap is checked on one length read`);

    const serialized = JSON.stringify({ result, captured });
    assert.ok(!serialized.includes(SENTINEL), `${reversibility}: the thrown message never surfaces`);
    assert.ok(!serialized.includes(HOSTILE_FRAGMENT), `${reversibility}: no array content is echoed`);
  }

  // The same holds for a plain array: the cap is a length check, not a proxy
  // detector, so the oversized input bypasses either way.
  for (const reversibility of ['L', 'R']) {
    const base = fixtureFor(reversibility);
    const { core } = build([{
      ...base,
      compress: (input) => ({ ...base.compress(input), protectedHits: backing() }),
    }]);
    await assertBypass(
      core.compress(original, { sessionId: SESSION }),
      original,
      'MCO_COMPRESS_RESULT_INVALID',
    );
  }

  // Non-arrays stay tolerated: the guard only bounds arrays, it does not
  // reject a Set, a Map or a string (they yield no hits, as before).
  for (const supplied of [new Set(['stacktrace']), new Map([['stacktrace', 1]]), 'stacktrace']) {
    const { core } = build([{
      ...reverse,
      compress: (input) => ({ ...reverse.compress(input), protectedHits: supplied }),
    }]);
    const result = await core.compress(original, { sessionId: SESSION });
    assert.equal(result.status, 'compressed', 'a non-array is tolerated, not rejected');
    assert.deepEqual(result.protectedHits, []);
  }

  // The boundary: the cap itself is legal, one entry more is not.
  const atCap = Array.from(
    { length: MAX_PROTECTED_HITS },
    (_, index) => PROTECTED_RULE_TOKENS[index % PROTECTED_RULE_TOKENS.length],
  );
  const overCap = [...atCap, PROTECTED_RULE_TOKENS[0]];
  const strategy = (hits) => ({
    ...reverse,
    compress: (input) => ({ ...reverse.compress(input), protectedHits: hits }),
  });

  const accepted = await build([strategy(atCap)]).core.compress(original, { sessionId: SESSION });
  assert.equal(accepted.status, 'compressed', 'exactly MAX_PROTECTED_HITS entries are accepted');
  assert.ok(
    accepted.protectedHits.length <= PROTECTED_RULE_TOKENS.length,
    'the closed vocabulary still bounds the published list',
  );
  assert.equal(
    new Set(accepted.protectedHits).size,
    accepted.protectedHits.length,
    'the published list is deduped',
  );

  await assertBypass(
    build([strategy(overCap)]).core.compress(original, { sessionId: SESSION }),
    original,
    'MCO_COMPRESS_RESULT_INVALID',
  );

  // First occurrence wins, so the order is stable and deterministic.
  const ordered = [...PROTECTED_RULE_TOKENS].reverse().concat(PROTECTED_RULE_TOKENS);
  assert.ok(ordered.length <= MAX_PROTECTED_HITS, 'the ordering fixture stays within the cap');
  const result = await build([strategy(ordered)]).core.compress(original, { sessionId: SESSION });
  assert.deepEqual(result.protectedHits, [...PROTECTED_RULE_TOKENS].reverse());
});

// --- diagnostics -----------------------------------------------------------

test('diagnostics: the sink receives content-free objects and its failure never breaks the fallback', async () => {
  const seen = [];
  const original = `Authorization: Bearer ${SECRET}`;
  const { core } = build([reverse], {
    onDiagnostic: (diagnostic) => {
      seen.push(diagnostic);
      throw new Error(`sink failure ${SECRET}`);
    },
  });
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.text, original);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].code, 'MCO_COMPRESS_SECRET');
  assert.ok(!JSON.stringify(seen).includes(SECRET));
  for (const diagnostic of seen) {
    assert.deepEqual(Object.keys(diagnostic).sort(), ['code', 'message', 'phase']);
    assert.ok(Object.isFrozen(diagnostic));
  }
});

test('diagnostics: stats count bypasses by code, deterministically', async () => {
  const { core } = build([reverse]);
  await core.compress('hello world', { sessionId: SESSION, protected: true });
  await core.compress('hello world', { sessionId: SESSION, protected: true });
  await core.compress('x', { sessionId: SESSION, protected: true });
  const stats = core.stats();
  assert.deepEqual(stats.bypasses, { MCO_COMPRESS_PROTECTED: 3 });
  assert.equal(stats.total, 3);
  assert.deepEqual(Object.keys(core.stats().bypasses), Object.keys(stats.bypasses).sort());
});

test('diagnostics: a skipped detector reaches the sink and the counter even when a strategy wins', async () => {
  const seen = [];
  const throwing = {
    id: 'fixture-throws',
    reversibility: 'R',
    detect: () => {
      throw new Error('detector exploded');
    },
    compress: () => ({ kind: 'error' }),
  };
  const { core } = build([throwing, reverse], { onDiagnostic: (entry) => seen.push(entry) });

  const result = await core.compress('hello world', { sessionId: SESSION });
  assert.equal(result.status, 'compressed', 'the surviving strategy still wins');
  assert.deepEqual(seen.map((entry) => entry.code), ['MCO_COMPRESS_DETECT_FAILED']);
  assert.equal(core.stats().bypasses.MCO_COMPRESS_DETECT_FAILED, 1);
});

test('diagnostics: an async sink that rejects does not produce an unhandled rejection', async () => {
  let unhandled = 0;
  const onUnhandled = () => {
    unhandled += 1;
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const { core } = build([reverse], {
      onDiagnostic: async () => {
        throw new Error('async sink failure');
      },
    });
    const original = 'hello world';
    const result = await core.compress(original, { sessionId: SESSION, protected: true });
    assert.equal(result.text, original);
    // Give the microtask queue a turn: a rejected promise would surface here.
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(unhandled, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('guarantees: the two unconditional rules have no policy switch', () => {
  const registry = createCompressorRegistry([reverse]);
  for (const forbidden of ['requirePersistence', 'failOnOutputSecret']) {
    assert.throws(
      () => createCompressionCore({ registry, policy: { [forbidden]: false } }),
      TypeError,
      `${forbidden} must not exist: §5.5/§6.6 are not configurable`,
    );
  }
});

test('guarantees: output-secret tolerance is not expressible, and the check still fires', async () => {
  const strategy = {
    ...reverse,
    compress: (input) => {
      const text = `Authorization: Bearer ${SECRET}`;
      return {
        kind: 'ok',
        reversibility: 'L',
        text,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
      };
    },
    decode: () => 'hello world',
  };
  const original = 'hello world';
  // The only way to ask for tolerance is the forbidden key — refused.
  assert.throws(() => createCompressionCore({
    registry: createCompressorRegistry([strategy]),
    policy: { mode: 'apply', failOnOutputSecret: false },
    persistence: gate(),
  }), TypeError);

  const core = createCompressionCore({
    registry: createCompressorRegistry([strategy]),
    policy: { mode: 'apply' },
    persistence: gate(),
  });
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.text, original);
  assert.equal(result.reason, 'MCO_COMPRESS_OUTPUT_PROTECTED');
});

test('guarantees: a missing persistedText is not a confirmation', async () => {
  const replies = [
    () => ({ ok: true, ref: refFor('hello world') }),
    () => ({ ok: true, ref: refFor('hello world'), persistedText: 42 }),
    // persistedText that no ref of that id or size could describe.
    () => ({ ok: true, ref: refFor('hello world'), persistedText: 'a different body' }),
  ];
  for (const reply of replies) {
    const core = createCompressionCore({
      registry: createCompressorRegistry([reverse]),
      policy: { mode: 'apply' },
      persistence: gate({ reply }),
    });
    const result = await core.compress('hello world', { sessionId: SESSION });
    assert.equal(result.status, 'original');
    assert.equal(result.reason, 'MCO_COMPRESS_PERSISTENCE_INVALID');
  }
});

test('policy: the config vocabulary (§9.4) is accepted without a translation table', () => {
  const policy = validateCompressionPolicy({
    allowedReversibility: ['lossless', 'reversible-lossy'],
  });
  assert.deepEqual(policy.allowedReversibility, ['L', 'R']);
  assert.throws(() => validateCompressionPolicy({ allowedReversibility: ['irreversible'] }), TypeError);
  assert.throws(() => validateCompressionPolicy({ allowedReversibility: [] }), TypeError);
});

test('analyze mode: classifies and measures without mutating or persisting', async () => {
  const { core, persistence } = build([reverse], { policy: { mode: COMPRESSION_MODES.ANALYZE } });
  const original = 'hello world';
  const result = await core.compress(original, { sessionId: SESSION, toolHint: 'read' });

  assert.equal(result.status, 'original');
  assert.equal(result.text, original, 'analyse mode never mutates the body');
  assert.equal(result.reason, 'MCO_COMPRESS_ANALYZE_ONLY');
  assert.equal(persistence.calls.length, 0);
  // §8.1 is "Analyse und Messung": the observation must exist.
  assert.equal(result.strategyId, 'fixture-reverse');
  assert.equal(result.classification.selectedId, 'fixture-reverse');
  assert.equal(result.classification.confidence, 0.9);
  assert.equal(result.classification.toolHint, 'read');
  assert.deepEqual(result.classification.candidates.map((entry) => entry.id), ['fixture-reverse']);
  assert.ok(!JSON.stringify(result.classification).includes(original), 'the observation carries no payload');
});

test('analyze mode: a guard short-circuit still reports the observation', async () => {
  // Protected content is refused before dispatch for every other mode; in
  // analyse mode a caller still needs to see what *would* have handled it.
  const { core } = build([reverse], { policy: { mode: COMPRESSION_MODES.ANALYZE, minBytes: 0 } });
  const result = await core.compress('hello world', { sessionId: SESSION, role: 'user' });
  assert.equal(result.reason, 'MCO_COMPRESS_ANALYZE_ONLY');
  assert.equal(result.classification.selectedId, 'fixture-reverse');
});

test('diagnostics: a policy violation is refused at construction, not at the first call', () => {
  const registry = createCompressorRegistry([reverse]);
  assert.throws(() => createCompressionCore({ registry, policy: { allowedReversibility: ['I'] } }), TypeError);
  assert.throws(() => createCompressionCore({ registry, policy: { mode: 'bypass' } }), TypeError);
  assert.throws(() => createCompressionCore({ registry, policy: { minBytes: -1 } }), TypeError);
  assert.throws(() => createCompressionCore({ registry, policy: { minimumConfidence: 2 } }), TypeError);
  assert.throws(() => createCompressionCore({ registry, policy: { unknownSwitch: true } }), TypeError);
  assert.throws(() => createCompressionCore({ registry, persistence: { write: () => {} } }), TypeError);
  assert.throws(() => createCompressionCore({ registry: null }), TypeError);

  const policy = validateCompressionPolicy({ minBytes: 512, compressorIds: ['x'], protectedPatterns: [] });
  assert.equal(policy.minBytes, 512);
  assert.equal(policy.mode, 'analyze', 'analyze stays the fail-safe default');
  assert.ok(Object.isFrozen(policy));
});

test('determinism: 100 runs over the same input produce identical results', async () => {
  const { core } = build([reverse]);
  const input = 'line\r\nunicode 😀 and trailing   \n';
  const fingerprint = async () => JSON.stringify(await core.compress(input, { sessionId: SESSION, toolHint: 'read' }));
  const first = await fingerprint();
  for (let run = 0; run < 100; run += 1) {
    assert.equal(await fingerprint(), first);
  }
});

test('determinism: a bypass result carries no timestamp or run-dependent field', async () => {
  const { core } = build([reverse], { policy: { enabled: false } });
  const keys = Object.keys(await core.compress('hello', { sessionId: SESSION })).sort();
  assert.deepEqual(keys, [
    'byteLength', 'diagnostics', 'ok', 'protectedHits', 'reason', 'status', 'text',
  ]);
});

test('policy: a forbidden class is skipped before selection, so the next allowed one runs', async () => {
  const lossless = { ...reverse, id: 'fixture-lossless', detect: () => 0.99 };
  const reversible = { ...summarize, id: 'fixture-reversible', detect: () => 0.6 };
  const { core } = build([lossless, reversible], { policy: { allowedReversibility: ['R'] } });

  const result = await core.compress('payload body', { sessionId: SESSION });
  assert.equal(result.status, 'compressed');
  assert.equal(result.reversibility, 'R', 'the L candidate is filtered out by policy');
  assert.equal(result.strategyId, 'fixture-reversible');
});

test('policy: when only a forbidden class recognises the input, the original is returned', async () => {
  const lossless = { ...reverse, id: 'fixture-lossless', detect: () => 0.99 };
  const unknown = { ...summarize, id: 'fixture-unknown', detect: () => 0 };
  const { core, persistence } = build([lossless, unknown], { policy: { allowedReversibility: ['R'] } });

  const original = 'payload body';
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'original');
  assert.equal(result.text, original);
  assert.equal(result.reason, 'MCO_COMPRESS_CLASS_MISMATCH');
  assert.equal(persistence.calls.length, 0, 'no write for a class the policy forbids');
});

test('api: a non-string body is the one typed refusal', async () => {
  const { core } = build([reverse]);
  for (const value of [undefined, null, 42, {}, [], Buffer.from('x')]) {
    await assert.rejects(core.compress(value, { sessionId: SESSION }), TypeError);
  }
  const odd = await core.compress('hello world', null);
  assert.equal(odd.text, 'hello world', 'a null signal bag degrades to "no signals"');
});

test('policy: compressorIds narrows the catalogue, and an unknown id is refused at construction', async () => {
  const lossless = { ...reverse, id: 'fixture-lossless', detect: () => 0.99 };
  const reversible = { ...summarize, id: 'fixture-reversible', detect: () => 0.6 };
  const { core } = build([lossless, reversible], {
    policy: { compressorIds: ['fixture-reversible'] },
  });
  const narrowed = await core.compress('payload body', { sessionId: SESSION });
  assert.equal(narrowed.strategyId, 'fixture-reversible');

  assert.throws(
    () => build([lossless], { policy: { compressorIds: ['fixture-absent'] } }),
    TypeError,
  );
  assert.throws(() => build([lossless], { policy: { compressorIds: [] } }), TypeError);
});

test('policy: a caller-supplied protected pattern bypasses before storage', async () => {
  const { core, persistence } = build([reverse], {
    policy: { protectedPatterns: ['^# RULES', '\\[protected-region\\]'] },
  });
  const fixtures = [
    '# RULES\nnever compress this',
    'prefix [protected-region] suffix',
    '# RULES',
  ];
  for (const original of fixtures) {
    const result = await core.compress(original, { sessionId: SESSION });
    assert.equal(result.status, 'original');
    assert.equal(result.reason, 'MCO_COMPRESS_PROTECTED');
  }
  assert.equal(persistence.calls.length, 0);

  const allowed = await core.compress('ordinary payload body', { sessionId: SESSION });
  assert.equal(allowed.status, 'compressed');

  assert.throws(() => build([reverse], { policy: { protectedPatterns: ['(unclosed'] } }), TypeError);
  assert.throws(() => build([reverse], { policy: { protectedPatterns: [42] } }), TypeError);
});
