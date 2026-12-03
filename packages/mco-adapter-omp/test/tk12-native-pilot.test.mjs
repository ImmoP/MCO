/**
 * Source-only constraints on TK-12's LAB-ONLY native OMP runner.
 * Does not launch OMP, call a provider or generate any real credentials.
 * Native OMP is still unverified at this source HEAD until run by the user.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  nativeTk12Pilot,
  hasAdvertisedRestoreTool,
  inspectRestoreToolCatalogue,
  inspectNativeRestoreExchange,
  stripWallTimeNotice,
  differsOnlyByWallTimeNotice,
  inspectInbandRestoreDeclaration,
  classifyRestoreRegistration,
  classifyRestorePayload,
  parseProviderCorrelation,
  correlateProviderRequests,
} from '../../../scripts/tk12-omp-native-pilot.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const runner = path.join(root, 'scripts/tk12-omp-native-pilot.mjs');
const lab = path.join(root, 'fixtures/tk12-omp-native-probe.ts');

test('TK-12 native lab: explicit OMP path required; never auto-launch', async () => {
  const result = await nativeTk12Pilot();
  assert.equal(result.pass, false);
  assert.equal(result.code, 'OMP_EXE_REQUIRED');
});

test('TK-12 native lab: missing args fail without printing payload', () => {
  const child = spawnSync(process.execPath, [runner], {
    encoding: 'utf8', timeout: 10000,
  });
  assert.equal(child.status, 1);
  assert.equal(child.stdout.trim(), 'TK-12 OMP NATIVE BLOCKED: USAGE');
  assert.equal(child.stdout.includes('sk-'), false);
});

test('TK-12 native lab: code is outside test auto-discovery and gates its synthetic attestation', async () => {
  assert.equal(path.relative(root, lab), path.join('fixtures', 'tk12-omp-native-probe.ts'));
  const text = await readFile(lab, 'utf8');
  assert.match(text, /MCO_TK12_PROBE_ALLOW/);
  assert.match(text, /isolated-local-lab-only/);
  assert.match(text, /PI_CODING_AGENT_DIR/);
  assert.match(text, /mode === 'mutate'|PROBE_MODE === 'mutate'/);
  assert.match(text, /createOmpReferenceAdapter/);
  assert.match(text, /createMemoryBackend/);
  assert.match(text, /registerRestoreTool/);
});

test('TK-12 native lab: only loopback mock and explicitly named offline model', async () => {
  const text = await readFile(runner, 'utf8');
  assert.match(text, /server\.listen\(0, '127\.0\.0\.1'/);
  assert.match(text, /--model=mco-tk12\/fixture/);
  assert.match(text, /--no-extensions/);
  assert.match(text, /--extension=/);
  assert.match(text, /auth: none/);
  assert.match(text, /supportsTools: true/, 'the synthetic model must support native tools');
  assert.match(text, /format: native/, 'in-band dialects cannot satisfy native wire assertion');
  assert.match(text, /xdev: false/, 'disable device mounting in isolated native tool mock');
  // The child environment is built by the runner's own helper, and the
  // per-user locations are replaced by the isolated tree of the run.
  assert.match(text, /isolatedRunEnvironment/);
  assert.doesNotMatch(text, /'LOCALAPPDATA'/);
  assert.match(text, /RESTORE_NOT_BYTE_IDENTICAL/);
  assert.doesNotMatch(text, /fetch\s*\(/);
});

test('TK-12 native lab: nested Chat-Completions tool descriptors are recognized', () => {
  const message = { tools: [{
    type: 'function',
    function: { name: 'mco_restore_original', parameters: { type: 'object' } },
  }] };
  assert.equal(hasAdvertisedRestoreTool(message), true);
});

test('TK-12 native lab: flat OMP tool descriptors are recognized without falsely accepting arbitrary objects', () => {
  assert.equal(hasAdvertisedRestoreTool({ tools: [
    { name: 'bash', parameters: { type: 'object' } },
    { name: 'mco_restore_original', parameters: { type: 'object' } },
  ] }), true);
  assert.equal(hasAdvertisedRestoreTool({ tools: [
    { type: 'function', name: 'mco_restore_original', parameters: {} },
  ] }), true);
});

test('TK-12 native lab: absent, malformed and unknown tools must not be certified', () => {
  for (const message of [
    undefined,
    null,
    {},
    { tools: null },
    { tools: [] },
    { tools: 'mco_restore_original' },
    { tools: [{ type: 'function', function: { name: 'bash' } }] },
    { tools: [{ name: 'mco_restore_original', type: 'other' }] },
    { tools: [{ type: 'other', function: { name: 'mco_restore_original' } }] },
    { tools: [{ name: 'bash' }], messages: [{ content: 'mco_restore_original' }] },
  ]) {
    assert.equal(hasAdvertisedRestoreTool(message), false);
  }
});

test('TK-12 native lab: content-free catalogue diagnostics preserve fail-closed classification', () => {
  assert.equal(inspectRestoreToolCatalogue({}), 'TOOL_CATALOGUE_ABSENT');
  assert.equal(inspectRestoreToolCatalogue({ tools: [] }), 'TOOL_CATALOGUE_EMPTY');
  assert.equal(inspectRestoreToolCatalogue({ tools: [
    { type: 'function', function: { name: 'bash' } },
  ] }), 'RESTORE_NOT_ADVERTISED');
  assert.equal(inspectRestoreToolCatalogue({ tools: [
    { name: 'mco_restore_original', parameters: { type: 'object' } },
  ] }), 'RESTORE_ADVERTISED');
});

test('TK-12 native lab: source declares an essential OMP restore tool with a host-supplied schema', async () => {
  const source = await readFile(path.join(root, 'packages/mco-adapter-omp/src/tk12-reference-adapter.js'), 'utf8');
  assert.match(source, /loadMode: 'essential'/);
  assert.match(source, /api\.zod\.object/);
  assert.match(source, /api\.zod\.string/);
  assert.match(source, /defaultInactive: false/);
});

test('TK-12 native lab: restore exchange is verified only for the original bytes and both exact call IDs', () => {
  const original = 'PASS test/module-0.test.js\n    details retained\n';
  const baseline = { role: 'tool', tool_call_id: 'call_mco_stable_0001', content: original };
  const restored = { role: 'tool', tool_call_id: 'call_mco_restore_0002', content: original };
  assert.equal(inspectNativeRestoreExchange(baseline, restored), 'RESTORE_EXCHANGE_VERIFIED');
  assert.equal(inspectNativeRestoreExchange(
    { ...baseline, tool_call_id: 'call_wrong' }, restored,
  ), 'RESTORE_CALL_PAIRING_MISMATCH');
  assert.equal(inspectNativeRestoreExchange(
    baseline, { ...restored, tool_call_id: 'call_wrong' },
  ), 'RESTORE_CALL_PAIRING_MISMATCH');
});

test('TK-12 native lab: the host wall-time notice is a difference, never a normalised equality', () => {
  const original = 'PASS test/module-0.test.js\n    details retained\n';
  const baseline = { role: 'tool', tool_call_id: 'call_mco_stable_0001', content: original };
  const restored = { role: 'tool', tool_call_id: 'call_mco_restore_0002', content: original };
  // OMP appends this notice when the command ran long enough. Whether it
  // appears depends on the machine's load, not on the payload.
  //
  // The notice must **not** decide the exchange. The restore integrity check
  // is defined over the bytes that were actually stored and actually
  // returned; normalising the notice away would certify two different byte
  // sequences as byte-identical. So a payload that differs only in the
  // notice is a difference — and the exchange is not verified.
  const withNotice = original + '\nWall time: 1.09 seconds';
  assert.equal(inspectNativeRestoreExchange(
    { ...baseline, content: withNotice }, restored,
  ), 'RESTORE_NOT_BYTE_IDENTICAL');
  assert.equal(inspectNativeRestoreExchange(
    baseline, { ...restored, content: withNotice },
  ), 'RESTORE_NOT_BYTE_IDENTICAL');

  // The identical bytes are still verified: the strict comparison does not
  // weaken the pass case.
  assert.equal(inspectNativeRestoreExchange(baseline, restored),
    'RESTORE_EXCHANGE_VERIFIED');

  // A real difference is still a difference.
  assert.equal(inspectNativeRestoreExchange(
    { ...baseline, content: original + '\nother output\n' }, restored,
  ), 'RESTORE_NOT_BYTE_IDENTICAL');
});

test('TK-12 native lab: the wall-time notice is diagnostic only', () => {
  const original = 'PASS test/module-0.test.js\n';
  const withNotice = original + '\nWall time: 1.09 seconds';

  // The strip helper still exists — it names a likely cause of an observed
  // difference. It is never a substitute for the bytes.
  assert.equal(stripWallTimeNotice(withNotice), original);

  // And the classification says precisely "the difference is plausibly the
  // host's notice" — it never says "the bytes are identical".
  assert.equal(differsOnlyByWallTimeNotice(original, withNotice), true);
  assert.equal(differsOnlyByWallTimeNotice(original, original), false);
  assert.equal(
    differsOnlyByWallTimeNotice(original, original + '\nother output\n'),
    false,
  );
});

test('TK-12 native lab: unknown-tool/error message is never mistaken for successful restore', () => {
  const baseline = {
    role: 'tool',
    tool_call_id: 'call_mco_stable_0001',
    content: 'PASS test/module-0.test.js\n' + 'PASS test/module-1.test.js\n',
  };
  assert.equal(inspectNativeRestoreExchange(baseline, {
    role: 'tool',
    tool_call_id: 'call_mco_restore_0002',
    content: 'Tool mco_restore_original not found',
  }), 'RESTORE_NOT_BYTE_IDENTICAL');
  assert.equal(inspectNativeRestoreExchange(baseline, {
    role: 'tool', tool_call_id: 'call_mco_restore_0002', content: '',
  }), 'RESTORE_CONTENT_MISSING');
  assert.equal(inspectNativeRestoreExchange(baseline, {
    role: 'tool', tool_call_id: 'call_mco_restore_0002',
    content: 'PASS test/module-0.test.js\n',
  }), 'RESTORE_NOT_BYTE_IDENTICAL');
});

test('TK-12 native lab: matching unrelated text cannot certify the fixture', () => {
  const baseline = { role: 'tool', tool_call_id: 'call_mco_stable_0001',
    content: 'unrelated synthetic output' };
  const restored = { role: 'tool', tool_call_id: 'call_mco_restore_0002',
    content: 'unrelated synthetic output' };
  assert.equal(inspectNativeRestoreExchange(baseline, restored), 'RESTORE_FIXTURE_MISSING');
});

test('TK-12 native lab: native advertisement remains mandatory AFTER restore validation', async () => {
  const source = await readFile(runner, 'utf8');
  const exchange = source.indexOf("const exchange = inspectNativeRestoreExchange(");
  const catalogue = source.indexOf("const catalogueStatus = inspectRestoreToolCatalogue(");
  assert.ok(exchange > 0);
  assert.ok(catalogue > exchange);
  assert.match(source, /RESTORE_VERIFIED_BUT_/);
  assert.match(source, /if \(catalogueStatus !== 'RESTORE_ADVERTISED'\)/);
});

test('TK-12 native lab: strict in-band catalogue parser requires complete restore function schema', () => {
  const descriptor = JSON.stringify({ type: 'function', function: {
    name: 'mco_restore_original',
    description: 'Offline test fixture',
    parameters: {
      type: 'object',
      properties: { reference: { type: 'string' } },
      required: ['reference'],
    },
  } });
  const request = { messages: [{ role: 'system', content:
    'System rules\n# Tools\n<tools>\n' + descriptor + '\n</tools>' }] };
  assert.equal(inspectInbandRestoreDeclaration(request), 'INBAND_RESTORE_DECLARATION');
  assert.equal(inspectInbandRestoreDeclaration({ messages: [{
    role: 'developer', content: [{ type: 'text', text: '<tools>\n' + descriptor + '\n</tools>' }],
  }] }), 'INBAND_RESTORE_DECLARATION');
});

test('TK-12 native lab: names, untrusted user messages and incomplete schemas are not in-band advertisement', () => {
  const name = 'mco_restore_original';
  const invalid = [
    null, {}, { messages: [] },
    { messages: [{ role: 'system', content: '# Tools: ' + name }] },
    { messages: [{ role: 'system', content: '<tools>\n' + name + '\n</tools>' }] },
    { messages: [{ role: 'user', content: '<tools>\n'
      + JSON.stringify({ type: 'function', function: { name, parameters: {
        type: 'object', properties: { reference: { type: 'string' } }, required: ['reference'],
      } } }) + '\n</tools>' }] },
    { messages: [{ role: 'system', content: '<tools>\n'
      + JSON.stringify({ type: 'function', function: { name, parameters: {
        type: 'object', properties: { reference: { type: 'string' } }, required: [],
      } } }) + '\n</tools>' }] },
  ];
  for (const data of invalid) {
    assert.equal(inspectInbandRestoreDeclaration(data), 'NO_INBAND_RESTORE_DECLARATION');
  }
});

test('TK-12 native lab: an in-band restore declaration never bypasses native catalogue gate', async () => {
  const script = await readFile(runner, 'utf8');
  assert.match(script, /RESTORE_VERIFIED_BUT_INBAND_RESTORE_DECLARED/);
  assert.match(script, /if \(catalogueStatus !== 'RESTORE_ADVERTISED'\)/);
  assert.match(script, /return verdict\(false, 'RESTORE_VERIFIED_BUT_INBAND_RESTORE_DECLARED'\)/);
});

test('TK-12 native lab: host registry observation separates registration from activation', () => {
  const base = { registeredKnown: true, activeKnown: true };
  assert.equal(classifyRestoreRegistration({ ...base, registered: false, active: false }),
    'HOST_REGISTRY_MISSING_RESTORE');
  assert.equal(classifyRestoreRegistration({ ...base, registered: true, active: false }),
    'HOST_RESTORE_INACTIVE');
  assert.equal(classifyRestoreRegistration({ ...base, registered: true, active: true }),
    'HOST_RESTORE_ACTIVE');
});

test('TK-12 native lab: missing or untrusted registry observations cannot be treated as active', () => {
  for (const bad of [null, undefined, {}, [], { registered: true, active: true },
    { registeredKnown: true, activeKnown: true, registered: 'true', active: true },
    { registeredKnown: true, activeKnown: false, registered: true, active: true }]) {
    assert.equal(classifyRestoreRegistration(bad), 'HOST_REGISTRY_OBSERVATION_UNAVAILABLE');
  }
});

test('TK-12 native lab: host observation is boolean-only and never permits a PASS without provider catalogue', async () => {
  const fixture = await readFile(lab, 'utf8');
  const runner = await readFile(path.join(root, 'scripts/tk12-omp-native-pilot.mjs'), 'utf8');
  assert.match(fixture, /before_provider_request/);
  assert.match(fixture, /getAllTools/);
  assert.match(fixture, /getActiveTools/);
  assert.match(fixture, /tk12-lab-tool-state\.json/);
  assert.match(fixture, /flag: 'wx'/);
  assert.match(runner, /classifyRestoreRegistration\(nativeRegistryObservation\)/);
  assert.match(runner, /if \(catalogueStatus !== 'RESTORE_ADVERTISED'\)/);
  assert.match(runner, /return verdict\(true, 'REAL_CORE_R_RESTORE_C5_C6_C8_VERIFIED'\)/);
});

test('TK-12 native lab: provider payload metadata distinguishes capability, missing tools and missing restore', () => {
  const base = { payloadKnown: true, payloadToolsKnown: true,
    payloadRestoreListed: true, modelKnown: true,
    modelApiOpenAI: true, modelSupportsTools: true };
  assert.equal(classifyRestorePayload(base), 'PAYLOAD_RESTORE_PRESENT_BUT_HTTP_ABSENT');
  assert.equal(classifyRestorePayload({ ...base, payloadToolsKnown: false,
    payloadRestoreListed: false }), 'PAYLOAD_TOOLS_ABSENT');
  assert.equal(classifyRestorePayload({ ...base, payloadRestoreListed: false }),
    'PAYLOAD_RESTORE_NOT_LISTED');
  assert.equal(classifyRestorePayload({ ...base, modelSupportsTools: false }),
    'MODEL_TOOL_CAPABILITY_FALSE');
  assert.equal(classifyRestorePayload({ ...base, modelApiOpenAI: false }),
    'MODEL_API_NOT_OPENAI_COMPLETIONS');
});

test('TK-12 native lab: unknown provider payload state cannot certify native advertisement', () => {
  const base = { payloadKnown: true, payloadToolsKnown: true,
    payloadRestoreListed: true, modelKnown: true,
    modelApiOpenAI: true, modelSupportsTools: true };
  for (const bad of [null, undefined, {}, [], { ...base, payloadKnown: 'true' },
    { ...base, payloadToolsKnown: undefined }, { ...base, modelKnown: undefined }]) {
    assert.equal(classifyRestorePayload(bad), 'PAYLOAD_OBSERVATION_UNAVAILABLE');
  }
  assert.equal(classifyRestorePayload({ ...base, modelKnown: false }),
    'MODEL_METADATA_UNAVAILABLE');
  assert.equal(classifyRestorePayload({ ...base, payloadKnown: false }),
    'PAYLOAD_OBSERVATION_UNAVAILABLE');
});

test('TK-12 native lab: provider hook captures only booleans before HTTP and cannot override tool catalogue gate', async () => {
  const fixture = await readFile(lab, 'utf8');
  const runner = await readFile(path.join(root, 'scripts/tk12-omp-native-pilot.mjs'), 'utf8');
  assert.match(fixture, /before_provider_request/);
  assert.match(fixture, /event\?\.payload/);
  assert.match(fixture, /modelSupportsTools:/);
  assert.match(fixture, /payloadRestoreListed:/);
  assert.match(fixture, /JSON\.stringify\(snapshot\)/);
  assert.match(runner, /classifyRestorePayload\(nativeRegistryObservation\)/);
  assert.match(runner, /if \(catalogueStatus !== 'RESTORE_ADVERTISED'\)/);
  assert.match(runner, /return verdict\(true, 'REAL_CORE_R_RESTORE_C5_C6_C8_VERIFIED'\)/);
});

test('TK-12 native lab: provider correlation ids accept only complete content-free records', () => {
  const digest = 'a'.repeat(64);
  assert.deepEqual(parseProviderCorrelation(
    JSON.stringify({ seq: 1, payloadDigest: digest }) + '\n'),
  [{ seq: 1, payloadDigest: digest }]);
  assert.deepEqual(parseProviderCorrelation(
    JSON.stringify({ seq: 1, payloadDigest: digest }) + '\n'
    + JSON.stringify({ seq: 2, payloadDigest: 'b'.repeat(64) }) + '\n'),
  [{ seq: 1, payloadDigest: digest }, { seq: 2, payloadDigest: 'b'.repeat(64) }]);
  for (const bad of [
    null, undefined, '', 'not json\n', '[]\n', '{}',
    JSON.stringify({ seq: 0, payloadDigest: digest }),
    JSON.stringify({ seq: 1.5, payloadDigest: digest }),
    JSON.stringify({ seq: '1', payloadDigest: digest }),
    JSON.stringify({ seq: 1, payloadDigest: 'a'.repeat(63) }),
    JSON.stringify({ seq: 1, payloadDigest: 'A'.repeat(64) }),
    JSON.stringify({ seq: 1, payloadDigest: digest.toUpperCase() }),
    JSON.stringify({ seq: 1 }),
    JSON.stringify({ payloadDigest: digest }),
  ]) {
    assert.deepEqual(parseProviderCorrelation(bad), []);
  }
});

test('TK-12 native lab: provider correlation rejects duplicate or non-ascending sequence ids', () => {
  const digest = 'a'.repeat(64);
  const otherDigest = 'b'.repeat(64);
  for (const bad of [
    JSON.stringify({ seq: 1, payloadDigest: digest }) + '\n'
      + JSON.stringify({ seq: 1, payloadDigest: otherDigest }) + '\n',
    JSON.stringify({ seq: 2, payloadDigest: digest }) + '\n'
      + JSON.stringify({ seq: 1, payloadDigest: otherDigest }) + '\n',
    JSON.stringify({ seq: 1, payloadDigest: digest }) + '\n'
      + JSON.stringify({ seq: 3, payloadDigest: otherDigest }) + '\n',
  ]) {
    assert.deepEqual(parseProviderCorrelation(bad), []);
  }
});

test('TK-12 native lab: provider correlation rejects duplicate digests and unexpected fields', () => {
  const digest = 'a'.repeat(64);
  const otherDigest = 'b'.repeat(64);
  for (const bad of [
    JSON.stringify({ seq: 1, payloadDigest: digest }) + '\n'
      + JSON.stringify({ seq: 2, payloadDigest: digest }) + '\n',
    JSON.stringify({ seq: 1, payloadDigest: digest, extra: true }) + '\n',
    JSON.stringify({ seq: 1, payloadDigest: digest, payloadDigestAlt: otherDigest }) + '\n',
  ]) {
    assert.deepEqual(parseProviderCorrelation(bad), []);
  }
});

test('TK-12 native lab: provider correlation rejects ambiguous HTTP captures', () => {
  const digest = 'a'.repeat(64);
  const otherDigest = 'b'.repeat(64);
  const first = { bodyDigest: digest, body: { tools: [] } };
  const duplicate = { bodyDigest: digest, body: { tools: [] } };
  const second = { bodyDigest: otherDigest, body: { tools: [] } };
  assert.deepEqual(correlateProviderRequests(
    [first, duplicate], [{ seq: 1, payloadDigest: digest }]), []);
  assert.deepEqual(correlateProviderRequests(
    [first, second, duplicate], [
      { seq: 1, payloadDigest: digest },
      { seq: 2, payloadDigest: otherDigest },
    ]), []);
});

test('TK-12 native lab: provider correlation writer serializes concurrent JSONL appends', async () => {
  const source = await readFile(lab, 'utf8');
  assert.match(source, /providerWriteQueue/);
  assert.match(source, /providerWriteQueue = providerWriteQueue\.then/);
  assert.match(source, /await providerWriteQueue/);
  assert.match(source, /providerWriteQueue = providerWriteQueue\.then\(async \(\) => \{\s*providerSeq \+= 1;\s*await writeFile\(/,
    'sequence assignment and JSONL append must be one serialized operation');
});

test('TK-12 native lab: auxiliary provider calls are never mistaken for the agent model request', () => {
  // OMP also sends auxiliary provider calls (routing-hint summarisation) to
  // the same endpoint. They arrive first and carry no tool catalogue.
  const auxiliary = {
    raw: '{"model":"fixture","messages":[{"role":"user"}]}',
    body: { model: 'fixture', messages: [{ role: 'user' }] },
    bodyDigest: 'a'.repeat(64),
  };
  const agent = {
    raw: '{"model":"fixture","tools":[{"type":"function","function":{"name":"mco_restore_original"}}]}',
    body: {
      model: 'fixture',
      messages: [{ role: 'system' }, { role: 'user' }],
      tools: [{ type: 'function', function: { name: 'mco_restore_original' } }],
    },
    bodyDigest: 'b'.repeat(64),
  };
  const captures = [auxiliary, agent];
  // The position-based selection the pilot used before the fix inspects the
  // auxiliary call and can never see the advertised restore tool.
  assert.equal(inspectRestoreToolCatalogue(captures[0].body), 'TOOL_CATALOGUE_ABSENT');
  const correlated = correlateProviderRequests(captures,
    [{ seq: 1, payloadDigest: 'b'.repeat(64) }]);
  assert.equal(correlated.length, 1);
  assert.equal(correlated[0], agent);
  assert.equal(inspectRestoreToolCatalogue(correlated[0].body), 'RESTORE_ADVERTISED');
  // Without a matching correlation id no request may be selected at all.
  assert.deepEqual(correlateProviderRequests(captures,
    [{ seq: 1, payloadDigest: 'c'.repeat(64) }]), []);
  assert.deepEqual(correlateProviderRequests(captures, []), []);
  assert.deepEqual(correlateProviderRequests(null,
    [{ seq: 1, payloadDigest: 'b'.repeat(64) }]), []);
});

test('TK-12 native lab: the native advertisement gate inspects the correlated agent request', async () => {
  const source = await readFile(runner, 'utf8');
  const fixture = await readFile(lab, 'utf8');
  assert.doesNotMatch(source, /requests\.mutate\[0\]/,
    'the first captured request is not necessarily the agent model request');
  assert.match(source, /correlateProviderRequests\(mock\.requests\.mutate, providerCorrelation\)/);
  assert.match(source, /AGENT_REQUEST_NOT_CORRELATED/);
  assert.match(source, /RESTORE_CALL_REQUEST_NOT_AGENT_REQUEST/);
  assert.match(source, /RESTORE_VERIFIED_BUT_RESTORE_CALL_REQUEST_/);
  assert.match(fixture, /payloadDigest/);
  assert.match(fixture, /createHash\('sha256'\)/);
  assert.match(fixture, /tk12-lab-provider-correlation\.jsonl/);
});
