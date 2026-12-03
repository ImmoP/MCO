/**
 * TK-11 synthetic contract regressions (no claim of actual OMP proof).
 * Real native OMP session JSONL + loopback mock wire must be supplied by
 * scripts/verify-tk11-omp-evidence.mjs before TK-12 activation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createOmpSafeModeGate,
  OMP_TRACE_REDACTION_MARKER,
  prepareOmpSafePatch,
  stripWallTimeNotice,
  verifyOmpSafeModeEvidence,
} from '../src/tk11-safe-mode.js';

const SECRET = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const CALL = 'call_mco_safe_0001';
const LOG = Array.from({ length: 65 }, (_, i) => `PASS test/module-${i}.js\n`).join('')
  + `authorization: Bearer ${SECRET}\n`;
const COMPRESSED = '[mco-log-summary:v1 lines=66 kept=4 omitted=62]\n[mco-omitted: 62 lines]\n';
const DETAILS = Object.freeze({
  wallTimeNoticeEmitted: false,
  timeoutSeconds: 30,
  wallTimeMs: 18.5,
  trace: Object.freeze({
    v: 1,
    script: `cat .env && echo ${SECRET}`,
    history: [{ type: 'output', text: LOG }],
    units: [],
  }),
});
function event(overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    input: { command: 'cat test.log' },
    content: [{ type: 'text', text: LOG }],
    details: DETAILS,
    isError: false,
    ...overrides,
  };
}
function proof(overrides = {}) {
  const mutation = prepareOmpSafePatch(event(), COMPRESSED);
  assert.ok(mutation);
  const entry = {
    type: 'message',
    message: {
      role: 'toolResult', toolCallId: CALL, toolName: 'bash',
      content: mutation.content,
      details: mutation.details,
      isError: false,
      timestamp: '2026-11-13T20:00:00.000Z',
    },
  };
  return {
    sessionJsonl: JSON.stringify({ type: 'session', id: 'test-session' }) + '\r\n'
      + JSON.stringify(entry) + '\r\n',
    mutatedWireBody: JSON.stringify({
      model: 'offline-mock', messages: [{ role: 'tool', content: COMPRESSED }],
    }),
    baselineWireBody: '{"model":"offline-mock","messages":[]}',
    bypassWireBody: '{"model":"offline-mock","messages":[]}',
    toolCallId: CALL,
    sentinel: SECRET,
    ...overrides,
  };
}

test('TK-11: gate is closed until a C5/C6/C8 observation is accepted', () => {
  const gate = createOmpSafeModeGate();
  assert.deepEqual(gate.status(), {
    pass: false, code: 'UNVERIFIED_OMP_RUNTIME', error_class: null,
  });
  assert.equal(gate.transform(event(), COMPRESSED), undefined);
});

test('TK-11: supported trace is removed, details retained and output marked', () => {
  const source = event();
  const before = JSON.stringify(source);
  const patch = prepareOmpSafePatch(source, COMPRESSED);
  assert.ok(patch);
  assert.equal(patch.content[0].text, COMPRESSED);
  assert.equal(patch.details.trace.mco, OMP_TRACE_REDACTION_MARKER);
  assert.equal(patch.details.trace.redacted, true);
  assert.equal(patch.details.trace.truncated, true);
  assert.equal(patch.details.timeoutSeconds, DETAILS.timeoutSeconds);
  assert.equal(patch.details.wallTimeMs, DETAILS.wallTimeMs);
  assert.equal(patch.details.wallTimeNoticeEmitted, DETAILS.wallTimeNoticeEmitted);
  assert.equal(JSON.stringify(source), before, 'hook input must not be mutated');
  assert.equal(JSON.stringify(patch).includes(SECRET), false);
  assert.equal(JSON.stringify(patch).includes('cat .env'), false);
  assert.equal(Object.isFrozen(patch.details.trace), true);
});

test('TK-11: missing, null, unknown and type-invalid details must bypass', () => {
  const badDetails = [
    undefined, null, 'trace text', { trace: DETAILS.trace },
    { ...DETAILS, trace: null },
    { ...DETAILS, trace: 'secret' },
    { ...DETAILS, unexpected: SECRET },
    { ...DETAILS, wallTimeMs: Infinity },
    { ...DETAILS, wallTimeMs: -1 },
    { ...DETAILS, timeoutSeconds: '30' },
    { ...DETAILS, wallTimeNoticeEmitted: 1 },
  ];
  for (const details of badDetails) {
    assert.equal(prepareOmpSafePatch(event({ details }), COMPRESSED), undefined);
  }
});

test('TK-11: extra content blocks, getters, image blocks and raw candidates bypass', () => {
  assert.equal(prepareOmpSafePatch(event({ content: [
    { type: 'text', text: LOG }, { type: 'image', data: 'opaque' },
  ] }), COMPRESSED), undefined);
  assert.equal(prepareOmpSafePatch(event({ content: [{ type: 'image', data: 'opaque' }] }), COMPRESSED), undefined);
  assert.equal(prepareOmpSafePatch(event({ content: [{ type: 'text', text: LOG, extra: 'raw' }] }), COMPRESSED), undefined);
  assert.equal(prepareOmpSafePatch(event(), COMPRESSED + SECRET), undefined);
  assert.equal(prepareOmpSafePatch(event(), LOG), undefined);
  const getter = Object.defineProperty({ ...DETAILS }, 'trace', {
    enumerable: true, get() { throw new Error(SECRET); },
  });
  assert.equal(prepareOmpSafePatch(event({ details: getter }), COMPRESSED), undefined);
});

test('TK-12: the patch accepts a candidate whose redaction markers survive', () => {
  // The core's redacted pipeline leaves the redaction markers of the removed
  // secrets in the compressed text. A marker is the proof of a redaction,
  // not a secret, so it must not veto the patch.
  const withMarker = COMPRESSED + 'authorization: [REDACTED:structured-secret-pair]\n';
  const patch = prepareOmpSafePatch(event(), withMarker);
  assert.ok(patch, 'a redaction marker must not veto the patch');
  assert.equal(JSON.stringify(patch).includes(SECRET), false);

  // A real secret **beside** the marker still vetoes it.
  assert.equal(
    prepareOmpSafePatch(event(), withMarker + 'authorization: Bearer ' + SECRET),
    undefined,
    'a secret next to a marker still vetoes the patch',
  );
  // And so does a bare secret.
  assert.equal(prepareOmpSafePatch(event(), COMPRESSED + SECRET), undefined);
});

test('TK-12: the patch replaces the trace, so a secret in the trace cannot survive', () => {
  const traceSecret = { v: 1, script: 'cat .env', history: [{ text: SECRET }], units: [] };
  const patch = prepareOmpSafePatch(event({ details: { ...DETAILS, trace: traceSecret } }), COMPRESSED);
  assert.ok(patch, 'the patch must be produced');
  assert.equal(JSON.stringify(patch).includes(SECRET), false,
    'the secret from the trace must not survive the patch');
  assert.equal(patch.details.trace.mco, '[mco-redacted-truncated]');
  assert.equal(patch.details.trace.redacted, true);
  assert.equal(patch.details.trace.truncated, true);
});

test('TK-11: synthetic C5/C6/C8 observation enables the per-event gate', () => {
  const gate = createOmpSafeModeGate();
  const evidence = proof();
  assert.deepEqual(verifyOmpSafeModeEvidence(evidence), {
    pass: true, code: 'C5_C6_C8_VERIFIED', error_class: null,
  });
  assert.equal(gate.attest(evidence).pass, true);
  assert.ok(gate.transform(event(), COMPRESSED));
  assert.equal(gate.transform(event({ details: undefined }), COMPRESSED), undefined,
    'one previously passing observation cannot waive per-event checks');
});

test('TK-11: TC-F4 secret only in persisted details is a K2 gate failure', () => {
  const bad = proof();
  const entries = bad.sessionJsonl.trim().split(/\r?\n/).map(JSON.parse);
  entries[1].message.details.trace = DETAILS.trace;
  const evidence = proof({ sessionJsonl: entries.map(JSON.stringify).join('\n') });
  const result = verifyOmpSafeModeEvidence(evidence);
  assert.equal(result.pass, false);
  assert.equal(result.code, 'SESSION_SECRET_LEAK');
  assert.equal(result.error_class, 'K2');
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('TK-11: raw or unknown details with a secret are K2 before shape rejection', () => {
  const baseline = proof();
  const lines = baseline.sessionJsonl.trim().split(/\r?\n/).map(JSON.parse);

  // Another unrecognized shape also represents an actual session leak.
  lines[1].message.details = { unknownField: SECRET };
  const leaking = verifyOmpSafeModeEvidence(proof({
    sessionJsonl: lines.map(JSON.stringify).join('\n'),
  }));
  assert.equal(leaking.pass, false);
  assert.equal(leaking.code, 'SESSION_SECRET_LEAK');
  assert.equal(leaking.error_class, 'K2');
  assert.equal(JSON.stringify(leaking).includes(SECRET), false);

  // Unsupported details WITHOUT a known secret still blocks, but must
  // not invent evidence of a K2 leak.
  lines[1].message.details = { unknownField: 'safe' };
  const unsupported = verifyOmpSafeModeEvidence(proof({
    sessionJsonl: lines.map(JSON.stringify).join('\n'),
  }));
  assert.equal(unsupported.pass, false);
  assert.equal(unsupported.code, 'SESSION_SHAPE_UNSUPPORTED');
  assert.equal(unsupported.error_class, null);
});

test('TK-11: TC-F3 secret on the model wire is K3 and blocks activation', () => {
  const unsafe = proof({
    mutatedWireBody: JSON.stringify({ messages: [{ role: 'tool', content: COMPRESSED + SECRET }] }),
  });
  const result = verifyOmpSafeModeEvidence(unsafe);
  assert.equal(result.pass, false);
  assert.equal(result.code, 'WIRE_SECRET_LEAK');
  assert.equal(result.error_class, 'K3');
  const gate = createOmpSafeModeGate();
  gate.attest(proof());
  assert.equal(gate.status().pass, true);
  assert.equal(gate.attest(unsafe).pass, false, 'failed fresh evidence revokes access');
  assert.equal(gate.transform(event(), COMPRESSED), undefined);
});

test('TK-11: simultaneous wire and session leaks classify as K3 first', () => {
  const base = proof();
  const entries = base.sessionJsonl.trim().split(/\r?\n/).map(JSON.parse);
  entries[1].message.details.trace = DETAILS.trace;
  const report = verifyOmpSafeModeEvidence(proof({
    sessionJsonl: entries.map(JSON.stringify).join('\n'),
    mutatedWireBody: JSON.stringify({ messages: [{ content: COMPRESSED + SECRET }] }),
  }));
  assert.equal(report.pass, false);
  assert.equal(report.error_class, 'K3');
  assert.equal(report.code, 'WIRE_SECRET_LEAK');
});

test('TK-11: a second unexpected persisted content block is not certified', () => {
  const base = proof();
  const entries = base.sessionJsonl.trim().split(/\r?\n/).map(JSON.parse);
  entries[1].message.content.push({ type: 'image', data: 'not-expected' });
  const report = verifyOmpSafeModeEvidence(proof({
    sessionJsonl: entries.map(JSON.stringify).join('\n'),
  }));
  assert.equal(report.pass, false);
  assert.equal(report.code, 'SESSION_SHAPE_UNSUPPORTED');
});

test('TK-11: a different recognised credential on the wire is also K3', () => {
  const otherSecret = 'sk-1234567890abcdef1234567890abcdef';
  const candidate = proof({
    mutatedWireBody: JSON.stringify({
      messages: [{ role: 'tool', content: COMPRESSED }],
      authorization: 'Bearer ' + otherSecret,
    }),
  });
  const report = verifyOmpSafeModeEvidence(candidate);
  assert.equal(report.pass, false);
  assert.equal(report.error_class, 'K3');
  assert.equal(report.code, 'WIRE_SECRET_LEAK');
  assert.equal(JSON.stringify(report).includes(otherSecret), false);
});

test('TK-11: baseline versus bypass mismatch fails C8, no mutation permitted', () => {
  const gate = createOmpSafeModeGate();
  const evidence = proof({ bypassWireBody: '{"model":"changed"}' });
  const report = gate.attest(evidence);
  assert.equal(report.code, 'BYPASS_NOT_BYTE_IDENTICAL');
  assert.equal(report.pass, false);
  assert.equal(gate.transform(event(), COMPRESSED), undefined);
});

test('TK-11: the host wall-time notice is a byte difference, never a normalised equality', () => {
  const gate = createOmpSafeModeGate();
  // OMP appends this notice when the command ran long enough. It belongs to
  // the host, not to the payload — but C8 is decided over the **unchanged,
  // actually transmitted** request bytes. Normalising the notice away before
  // the comparison would certify two different byte sequences as
  // byte-identical, which is exactly what C8 exists to refute.
  //
  // So a body that differs only in the notice is a difference: the run is a
  // FAIL, because the measurement environment could not guarantee stable byte
  // identity.
  const base = proof();
  // The bodies must genuinely differ, and differ **only** in the notice.
  // That is precisely the shape a notice-normalising comparison would
  // wrongly accept, so the fixture has to be that exact shape.
  //
  // Inside a wire body the notice's line break is JSON escaped. The notice
  // is appended to the payload's own last line, so the rest of the body is
  // byte-identical.
  const payload = 'PASS test/module-0.test.js';
  const withNoticeBody = '{"model":"offline-mock","messages":[{"role":"tool",'
    + '"content":"' + payload + '\\n\\nWall time: 1.09 seconds\\n"}]}';
  const plainBody = '{"model":"offline-mock","messages":[{"role":"tool",'
    + '"content":"' + payload + '\\n"}]}';
  assert.notEqual(withNoticeBody, plainBody, 'the fixture must actually differ');
  // The two bodies differ ONLY in the notice: stripping the notice makes
  // them equal. That is the property a normalising comparison would
  // exploit, and the reason the comparison must not normalise.
  assert.equal(
    stripWallTimeNotice(withNoticeBody),
    stripWallTimeNotice(plainBody),
    'the fixture must differ only in the notice',
  );
  const report = gate.attest(proof({
    baselineWireBody: withNoticeBody,
    bypassWireBody: plainBody,
  }));
  assert.equal(report.pass, false, 'a wall-time difference is never a C8 pass');
  assert.equal(report.code, 'BYPASS_NOT_BYTE_IDENTICAL');
  // The classification must not claim a secret exposure that was not
  // observed: K2 means "a secret was observed in the session", K3 means
  // "a secret was observed on the wire". Neither happened here. The run
  // was an invalid measurement, which is K1.
  assert.equal(report.error_class, 'K1');
  assert.equal(gate.transform(event(), COMPRESSED), undefined,
    'no mutation is permitted when C8 did not hold');

  // The identical bytes still pass: the strict comparison does not weaken
  // the pass case.
  assert.equal(gate.attest(proof()).pass, true);

  // A real difference in the payload is still a C8 failure. It is a
  // difference in the product's behaviour, not a measurement instability,
  // so it carries no measurement class.
  const changed = base.bypassWireBody.replace('mock', 'other');
  const changedReport = gate.attest(proof({ bypassWireBody: changed }));
  assert.equal(changedReport.code, 'BYPASS_NOT_BYTE_IDENTICAL');
  assert.equal(changedReport.error_class, null);
});

test('TK-11: missing session mutation, wrong role, absent wire marker block', () => {
  const initial = proof();
  const entries = initial.sessionJsonl.trim().split(/\r?\n/).map(JSON.parse);
  entries[1].message.role = 'tool_result';
  assert.equal(verifyOmpSafeModeEvidence(proof({
    sessionJsonl: entries.map(JSON.stringify).join('\n'),
  })).code, 'TOOL_RESULT_NOT_UNIQUE');
  assert.equal(verifyOmpSafeModeEvidence(proof({
    mutatedWireBody: '{"messages":[]}',
  })).code, 'WIRE_MUTATION_UNPROVEN');
  assert.equal(verifyOmpSafeModeEvidence(proof({
    sessionJsonl: 'this is not JSONL',
  })).code, 'EVIDENCE_MALFORMED');
});

test('TK-11: only exact secret sentinel is used, no secrets in diagnostics', () => {
  assert.equal(verifyOmpSafeModeEvidence(proof({
    sentinel: 'not-a-valid-synthetic-key',
  })).code, 'EVIDENCE_INVALID');
  const gate = createOmpSafeModeGate();
  const report = gate.attest(proof({ mutatedWireBody: '{"messages":[]}' }));
  assert.equal(JSON.stringify(report).includes(SECRET), false);
});
