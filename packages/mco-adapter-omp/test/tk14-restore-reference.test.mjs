/**
 * TK-14 / R1 — the **restore reference** of the first live A/B run.
 *
 * ## What failed
 *
 * The first live run (MiniMax M3, 15.11.2026) ended with six refused
 * restores. The run's own session transcript shows that the model passed
 * the reference to the restore tool **six times**, and that every one of
 * those calls carried the token **without** its outer square brackets
 * while keeping every other character identical:
 *
 * ```
 * mco-ref:4a0d4947…:tool-result:1125:0f0f0f0f-…:946d9479…
 * ```
 *
 * The canonical form is the bracketed one, which the store's own
 * `formatStoreRef()` produces and which the compressed tool result
 * carries. The parser demanded the brackets and refused the token, so
 * every restore failed with `unavailable or unauthorized` even though the
 * store held the original and the journal held the matching authority.
 *
 * ## What this test proves
 *
 * 1. The **recorded** reference of the run — the bare form, verbatim from
 *    the transcript — restores the original through the real adapter, the
 *    real store and the real tool.
 * 2. The canonical form still restores, and both forms resolve to the
 *    **same** reference.
 * 3. Nothing else became more permissive: the incomplete, the
 *    manipulated, the expired and the foreign reference are still
 *    refused.
 * 4. The **host path** is exercised, not only the store: the restore runs
 *    through the registered `mco_restore_original` tool, which is what
 *    OMP calls.
 *
 * The fixture is the run's own redacted evidence, read back from its
 * surviving store — not a reconstruction.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

import {
  DENSE_LINE_SUMMARY_MARKER,
  FileOriginalStore,
  STORE_MODES,
  createCompressorRegistry,
  createCompressorSetA,
  createCompressorSetB,
  createMemoryBackend,
  createRedactedStore,
  createTk03BackendAdapter,
  formatStoreRef,
} from '@mco/core';
import { createOmpSafePatchProducer } from '../src/tk11-safe-mode.js';
import {
  APPROVED_OMP_VERSION,
  TK12_RELEASE_AUTHORITY,
  createOmpLaboratoryIssuer,
  createOmpReleaseGate,
} from '../src/tk12-release-gate.js';
import {
  createOmpReferenceAdapter,
  OMP_RESTORE_TOOL_NAME,
  parseOmpStoreRef,
} from '../src/tk12-reference-adapter.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const FIXTURE = JSON.parse(
  readFileSync(path.join(root, 'fixtures/tk14/e3-restore-reference.json'), 'utf8'),
);
const ORIGINAL = readFileSync(
  path.join(root, 'fixtures/tk14', FIXTURE.originalFile), 'utf8',
);

const SESSION = FIXTURE.sessionId;
const CANONICAL = FIXTURE.canonicalReference;
const BARE = FIXTURE.modelTranscribedReference;
const RESTORE_TOOL = OMP_RESTORE_TOOL_NAME;

/**
 * The compressible payload: the **exact** tool result of the live run.
 *
 * With the pilot's compressor set (set A + set B) this payload produces
 * the content id `4a0d4947…` and the size 1 125 bytes of the run — the
 * same reference, bit for bit. The reproduction is therefore exact, not
 * an approximation.
 */
const PAYLOAD = ORIGINAL;

/**
 * The compressor set of the live run: set A plus set B, the set the TK-14
 * admissibility measurement admitted and the set the pilot measured.
 */
const REGISTRY = createCompressorRegistry([...createCompressorSetA(), ...createCompressorSetB()]);

function session(id = SESSION, kind = 'main') {
  return { agent: { kind }, sessionManager: { getSessionId: () => id } };
}
function event(overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: 'call_tk14_e3',
    isError: false,
    content: [{ type: 'text', text: PAYLOAD }],
    details: {
      wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 18,
      trace: { v: 1, script: 'node e3.mjs', history: [{ text: PAYLOAD }], units: [] },
    },
    ...overrides,
  };
}
function fakeOmpSchemaBuilder() {
  return {
    string: () => ({ schemaKind: 'string' }),
    object: (properties) => ({ schemaKind: 'object', properties }),
  };
}
/**
 * The laboratory setup: the real adapter over the real store, with the
 * restore tool registered the way OMP registers it.
 *
 * The **product** path is used, with the TK-12 release gate and the
 * laboratory authority: this is the path the live run took. The TK-11
 * content gate is not used, because its attestation only ever accepts the
 * log and diff summaries, while the run's payload is a dense-line
 * summary.
 */
function setup(options = {}) {
  const backend = createMemoryBackend();
  const store = options.store ?? createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpReleaseGate({
    expectedOmpVersion: APPROVED_OMP_VERSION,
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
  });
  const adapter = createOmpReferenceAdapter({
    store, gate,
    patch: createOmpSafePatchProducer({ supportedSummaries: [DENSE_LINE_SUMMARY_MARKER] }),
    registry: REGISTRY,
    mode: 'product',
  });
  let tool = null;
  adapter.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool(config) { tool = config; },
  });
  assert.equal(gate.admit(laboratoryCapability(SESSION), SESSION).pass, true);
  assert.equal(adapter.gateStatus().pass, true);
  return { backend, store, adapter, tool };
}

/**
 * The setup over an existing store: the recorded store of the live run.
 */
function setupWithStore(store) {
  return setup({ store });
}

/**
 * Opens the **surviving store of the live run**.
 *
 * The directory is the run's own store, copied verbatim into the
 * fixtures: the envelopes hold the bytes the run persisted and the
 * journal holds the run's own authority for the run's own session. The
 * store is copied into a scratch directory first, because the file
 * backend takes a writer lock on the directory it opens.
 */
async function openRecordedStore() {
  const scratch = mkdtempSync(path.join(tmpdir(), 'tk14-e3-store-'));
  const source = path.join(root, 'fixtures/tk14/e3-store');
  for (const name of readdirSync(source)) {
    copyFileSync(path.join(source, name), path.join(scratch, name));
  }
  const backend = new FileOriginalStore({ directory: scratch });
  const adapted = createTk03BackendAdapter(backend, { supportsExplicitId: true });
  const store = createRedactedStore({ backend: adapted, mode: STORE_MODES.APPLY });
  await store.start();
  return store;
}

/**
 * A capability of the isolated laboratory.
 *
 * The laboratory authority issues only inside the marked laboratory
 * environment; the release authority cannot issue at all. The capability
 * is what admits the session into the product path.
 */
function laboratoryCapability(sessionId = SESSION) {
  const allow = process.env.MCO_TK12_LAB_ALLOW;
  const home = process.env.PI_CODING_AGENT_DIR;
  const isolated = path.join(tmpdir(), 'tk14-restore-reference-laboratory');
  mkdirSync(isolated, { recursive: true });
  process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
  process.env.PI_CODING_AGENT_DIR = isolated;
  try {
    return createOmpLaboratoryIssuer().mint({
      sessionId, nonce: randomBytes(16).toString('hex'),
    }).capability;
  } finally {
    if (allow === undefined) delete process.env.MCO_TK12_LAB_ALLOW;
    else process.env.MCO_TK12_LAB_ALLOW = allow;
    if (home === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = home;
  }
}

/**
 * Compresses a payload and returns the canonical reference the compressed
 * tool result carries.
 */
async function referenceOf(adapter) {
  const patch = await adapter.handleToolResult(event(), session());
  assert.ok(patch, 'a compressible payload must produce a patch');
  const marker = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/);
  assert.ok(marker, 'the compressed result must carry one reference');
  return marker[0];
}

/* ===================================================================== *
 * The shape of the reference.                                            *
 * ===================================================================== */

test('TK-14-R1: the recorded bare reference of the live run is accepted', () => {
  const ref = parseOmpStoreRef(BARE, SESSION);
  assert.ok(ref, 'the token the model transmitted must decode');
  assert.equal(ref.id, FIXTURE.referenceFields.contentId);
  assert.equal(ref.kind, FIXTURE.referenceFields.kind);
  assert.equal(ref.sizeBytes, FIXTURE.referenceFields.sizeBytes);
  assert.equal(ref.sessionId, FIXTURE.referenceFields.sessionId);
  assert.equal(ref.authority, FIXTURE.referenceFields.authority);
});

test('TK-14-R1: the bare and the canonical reference are the same reference', () => {
  const bare = parseOmpStoreRef(BARE, SESSION);
  const canonical = parseOmpStoreRef(CANONICAL, SESSION);
  assert.ok(bare);
  assert.ok(canonical);
  assert.deepEqual(bare, canonical);
});

test('TK-14-R1: the canonical form is still the one the store produces', () => {
  // The canonical form is unchanged: the bare form is a second *accepted*
  // shape, never a second *published* one.
  assert.ok(CANONICAL.startsWith('[mco-ref:'));
  assert.ok(CANONICAL.endsWith(']'));
  assert.equal(BARE, CANONICAL.slice(1, -1));
  assert.equal(CANONICAL.length, BARE.length + 2);
});

/* ===================================================================== *
 * The end-to-end restore.                                               *
 * ===================================================================== */

test('TK-14-R1: the bare reference restores the original through the host tool', async () => {
  const { adapter, tool } = setup();
  const token = await referenceOf(adapter);

  // The bare form of the *live* reference: the same token without the
  // outer brackets, exactly as the model transmitted it.
  const bare = token.slice(1, -1);
  const invocation = await tool.execute('call_tk14_restore', { reference: bare }, null, null, session());
  assert.equal(invocation.isError, false, 'the bare reference must restore');
  assert.equal(invocation.content[0].text.length > 0, true);
  assert.equal(invocation.content[0].text.includes('add100'), true);
});

test('TK-14-R1: the canonical reference restores the same bytes', async () => {
  const { adapter, tool } = setup();
  const token = await referenceOf(adapter);

  const bareCall = await tool.execute('call_tk14_bare', { reference: token.slice(1, -1) }, null, null, session());
  const canonicalCall = await tool.execute('call_tk14_canon', { reference: token }, null, null, session());
  assert.equal(bareCall.isError, false);
  assert.equal(canonicalCall.isError, false);
  assert.equal(bareCall.content[0].text, canonicalCall.content[0].text);
});

test('TK-14-R1: the recorded reference of the live run restores in its own session', async () => {
  // The **surviving store of the run** — the directory the run's own MCO
  // arm wrote, copied verbatim into the fixtures — opened with the real
  // file backend. The journal it holds carries the run's own authority
  // for the run's own session, so this is the exact call the run could
  // not answer, against the exact bytes it could not answer it with.
  const store = await openRecordedStore();
  const { adapter, tool } = setupWithStore(store);

  const invocation = await tool.execute(
    'call_tk14_live', { reference: BARE }, null, null, session(),
  );
  assert.equal(invocation.isError, false, 'the recorded bare reference must restore');
  assert.equal(invocation.content[0].text, ORIGINAL);
});

test('TK-14-R1: the recorded reference is refused in a foreign session', async () => {
  // The same recorded reference, the same surviving store, a foreign
  // session: the session binding still holds.
  const store = await openRecordedStore();
  const { tool } = setupWithStore(store);
  const invocation = await tool.execute(
    'call_tk14_live_foreign', { reference: BARE }, null, null,
    session('ffffffff-0000-0000-0000-000000000000'),
  );
  assert.equal(invocation.isError, true);
});

/* ===================================================================== *
 * What stays refused.                                                   *
 * ===================================================================== */

test('TK-14-R1: an incomplete, manipulated or foreign reference is still refused', async () => {
  const { adapter, tool } = setup();
  const token = await referenceOf(adapter);
  const bare = token.slice(1, -1);

  // The bare form carries the same five fields as the canonical one. The
  // cases below target the fields **after** the `mco-ref:` prefix, so
  // each of them really is the field it claims to be.
  const refused = [
    // incomplete: a field is missing
    bare.slice(0, 40),
    bare.replace(/:[0-9a-f]{64}$/, ''),
    // manipulated: another authority, another size, another content id
    bare.replace(/:[0-9a-f]{64}$/, ':'.concat('0'.repeat(64))),
    bare.replace(/:(\d+):/, ':00001:'),
    bare.replace(/^mco-ref:[0-9a-f]{64}/, 'mco-ref:' + 'a'.repeat(64)),
    // a foreign session
    bare.replace(SESSION, 'ffffffff-0000-0000-0000-000000000000'),
    // a wrong shape
    'mco://original/' + '0'.repeat(64),
    bare + 'x',
    '',
  ];
  for (const candidate of refused) {
    const invocation = await tool.execute(
      'call_tk14_bad', { reference: candidate }, null, null, session(),
    );
    assert.equal(invocation.isError, true, `must be refused: ${JSON.stringify(candidate.slice(0, 40))}`);
    assert.equal(invocation.content[0].text.includes(ORIGINAL.slice(0, 40)), false);
  }
});

test('TK-14-R1: a reference of a foreign session is still refused', async () => {
  const { adapter, tool } = setup();
  const token = await referenceOf(adapter);
  const bare = token.slice(1, -1);
  const foreign = session('ffffffff-0000-0000-0000-000000000000');
  const invocation = await tool.execute(
    'call_tk14_foreign', { reference: bare }, null, null, foreign,
  );
  assert.equal(invocation.isError, true);
});

test('TK-14-R1: an expired reference is still refused', async () => {
  // The TTL lives in the store seam, not in the parser. The proof that the
  // bare shape did not relax it: a reference whose deadline has passed is
  // refused in the **bare** shape exactly as in the canonical one.
  const { store, tool } = setup();

  const stored = await store.put(ORIGINAL, {
    sessionId: SESSION, kind: 'tool-result', ttlSeconds: 1,
  });
  assert.equal(typeof stored.authority, 'string');
  const token = `[mco-ref:${stored.id}:${stored.kind}:${stored.sizeBytes}:${stored.sessionId}:${stored.authority}]`;

  // Not yet expired: both shapes work.
  const before = await tool.execute('call_tk14_before', { reference: token.slice(1, -1) }, null, null, session());
  assert.equal(before.isError, false);

  // Expired: both shapes are refused.
  await new Promise((resolve) => { setTimeout(resolve, 1200); });
  const expiredBare = await tool.execute('call_tk14_expired_bare', { reference: token.slice(1, -1) }, null, null, session());
  const expiredCanonical = await tool.execute('call_tk14_expired_canon', { reference: token }, null, null, session());
  assert.equal(expiredBare.isError, true, 'an expired reference must be refused in the bare shape');
  assert.equal(expiredCanonical.isError, true, 'an expired reference must be refused in the canonical shape');
});

test('TK-14-R1: the parser still refuses a token of an unknown shape', () => {
  assert.equal(parseOmpStoreRef(BARE, 'not-a-session-id!'), null);
  assert.equal(parseOmpStoreRef(42, SESSION), null);
  assert.equal(parseOmpStoreRef(null, SESSION), null);
  assert.equal(parseOmpStoreRef(undefined, SESSION), null);
  assert.equal(parseOmpStoreRef(BARE, ''), null);
});

/* ===================================================================== *
 * The transcription artefacts.                                          *
 * ===================================================================== */

test('TK-14-R1: a reference the model punctuated or quoted is still the same reference', () => {
  const canonical = parseOmpStoreRef(CANONICAL, SESSION);
  assert.ok(canonical, 'the canonical reference must decode');

  // The artefacts of the 15.11.2026 live run and of every run after it:
  // the model writes the token into prose, so it arrives wrapped in
  // quotes or followed by the sentence's punctuation.
  const transcribed = [
    CANONICAL + '.',
    CANONICAL + ',',
    CANONICAL + ';',
    CANONICAL + ':',
    CANONICAL + '!',
    CANONICAL + '?',
    BARE + '.',
    BARE + ',',
    '"' + CANONICAL + '"',
    "'" + CANONICAL + "'",
    '`' + CANONICAL + '`',
    ' ' + BARE,
    BARE + ' ',
    BARE + '\n',
    '  ' + CANONICAL + '  ',
    // The punctuation **inside** the brackets: the model closed the token
    // and then wrote the full stop before the closing bracket.
    CANONICAL.slice(0, -1) + '.]',
    BARE + '.',
  ];
  for (const candidate of transcribed) {
    const ref = parseOmpStoreRef(candidate, SESSION);
    assert.ok(ref, `must decode: ${JSON.stringify(candidate.slice(0, 40))}`);
    assert.deepEqual(ref, canonical, `must be the same reference: ${JSON.stringify(candidate.slice(0, 40))}`);
  }
});

test('TK-14-R1: a reference whose label the model dropped is still the same reference', () => {
  // Measured in TK-20/E2E-04: the model kept all five fields but replaced the
  // `mco-ref:` label with `mco://`, or dropped it entirely. The label is not a
  // field, so the canonical token is reconstructed and the **same** field and
  // session checks run on it.
  const canonical = parseOmpStoreRef(CANONICAL, SESSION);
  assert.ok(canonical);
  const label = 'mco-ref:';
  const fields = CANONICAL.slice(1).slice(label.length, -1);
  for (const candidate of [`mco://${fields}`, fields, `[mco://${fields}]`, `mco://${fields}.`]) {
    const ref = parseOmpStoreRef(candidate, SESSION);
    assert.ok(ref, `must decode: ${JSON.stringify(candidate.slice(0, 40))}`);
    assert.deepEqual(ref, canonical);
  }
});

test('TK-14-R1: reconstructing the label never repairs a field', () => {
  const label = 'mco-ref:';
  const fields = CANONICAL.slice(1).slice(label.length, -1);
  const refused = [
    // A foreign session, a truncated authority, an out-of-shape field. A
    // *well-shaped* but different kind is not refused here: `parseOmpStoreRef`
    // checks shape and session, and the store's journal decides whether the
    // reference exists at all.
    fields.replace(SESSION, 'ffffffff-0000-0000-0000-000000000000'),
    fields.slice(0, -4),
    // Upper-case hex is not the token.
    fields.replace(/[0-9a-f]{64}$/, (hex) => hex.toUpperCase()),
  ];
  for (const candidate of refused) {
    assert.equal(parseOmpStoreRef(candidate, SESSION), null, JSON.stringify(candidate.slice(0, 40)));
  }
});

test('TK-14-R1: the normalisation changes the input, never the store token', () => {
  const canonical = parseOmpStoreRef(CANONICAL, SESSION);
  assert.ok(canonical);

  // The **negative invariant**: whatever the model wrote, the token the
  // store is asked about is byte for byte the token the store issued.
  for (const candidate of [CANONICAL + '.', '"' + BARE + '"', ' ' + BARE + ' ', BARE + ',']) {
    const ref = parseOmpStoreRef(candidate, SESSION);
    assert.ok(ref);
    assert.equal(formatStoreRef(ref), CANONICAL,
      'the normalised reference must round-trip to the canonical token');
  }
});

test('TK-14-R1: a punctuated reference restores the original through the host tool', async () => {
  const { adapter, tool } = setup();
  const token = await referenceOf(adapter);

  // The end-to-end proof of the live run: the model hands the reference to
  // the restore tool with a trailing full stop, and the original comes back.
  const invocation = await tool.execute(
    'call_tk14_punctuated', { reference: `${token}.` }, null, null, session(),
  );
  assert.equal(invocation.isError, false, 'a punctuated reference must restore');
  assert.equal(invocation.content[0].text, ORIGINAL);
});

test('TK-14-R1: the punctuation tolerance does not weaken the refusals', () => {
  // Every refusal of the matrix above survives the normalisation.
  const refused = [
    // The hex case is **not** folded: the store's own patterns are
    // lower-case, so an upper-case token is not the token.
    CANONICAL.replace(/[0-9a-f]{64}/, (hex) => hex.toUpperCase()),
    // A typo in the prefix.
    CANONICAL.replace('mco-ref', 'mco_ref'),
    // A truncated authority.
    CANONICAL.replace(/:[0-9a-f]{64}\]$/, ':' + '0'.repeat(60) + ']'),
    // A foreign session.
    CANONICAL.replace(SESSION, 'ffffffff-0000-0000-0000-000000000000'),
    // A manipulated size: the round-trip refuses the padded form.
    CANONICAL.replace(/:(\d+):/, ':00001:'),
    // A missing closing bracket.
    CANONICAL.slice(0, -1),
    // A stray character at the end.
    CANONICAL + 'x',
    // Nothing at all.
    '',
  ];
  for (const candidate of refused) {
    assert.equal(parseOmpStoreRef(candidate, SESSION), null,
      `must be refused: ${JSON.stringify(candidate.slice(0, 40))}`);
  }
});
