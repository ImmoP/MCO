#!/usr/bin/env node
/**
 * TK-12 native Windows OMP offline pilot — LAB ONLY / never production.
 *
 * Runs baseline, bypass and mutation in FRESH temporary OMP agent homes,
 * against only a 127.0.0.1 OpenAI-compatible fixed-response mock. The
 * synthetic test extension invokes the REAL TK-09 Core R compressor and
 * session-bound restore tool, but uses an ephemeral memory backend and an
 * intentionally fake TK-11 evidence object. This is a native OMP hook/tool
 * contract test, not a production safety acceptance, durable-store proof,
 * real provider integration or C1-C11 complete qualification.
 *
 * No raw session, model-wire, log, synthetic sentinel, exception or command
 * output is printed or uploaded. All state stays under an ephemeral temp dir.
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyOmpSafeModeEvidence } from '../packages/mco-adapter-omp/src/tk11-safe-mode.js';
import { reasoningDeclaration } from './tk14-model-capability.mjs';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(SRC_DIR, '../fixtures/tk12-omp-native-probe.ts');
const TOOL_ID = 'call_mco_stable_0001';
const RESTORE_ID = 'call_mco_restore_0002';
const SENTINEL = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const REF_PATTERN = /\[mco-ref:[^\]\r\n]+\]/g;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;
const MAX_CHILD_MS = 90_000;
const MAX_CORRELATION_BYTES = 64 * 1024;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

function verdict(pass, code) { return Object.freeze({ pass, code }); }
function toolMessage(id, name, args) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    }],
  };
}
function finishMessage() {
  return { role: 'assistant', content: 'TK12_OFFLINE_COMPLETE' };
}
function reply(res, body, message) {
  const finished = message.tool_calls ? 'tool_calls' : 'stop';
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-tk12-local', object: 'chat.completion',
      created: 100, model: 'fixture',
      choices: [{ index: 0, message, finish_reason: finished }],
      usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
    }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream',
    'cache-control': 'no-cache' });
  const delta = message.tool_calls
    ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
    : { role: 'assistant', content: message.content };
  function chunk(fragment, reason) {
    return JSON.stringify({
      id: 'chatcmpl-tk12-local', object: 'chat.completion.chunk',
      created: 100, model: 'fixture',
      choices: [{ index: 0, delta: fragment, finish_reason: reason }],
    });
  }
  res.write('data: ' + chunk(delta, null) + '\n\n');
  res.write('data: ' + chunk({}, finished) + '\n\n');
  res.end('data: [DONE]\n\n');
}
function toolText(msg) {
  if (typeof msg?.content === 'string') return msg.content;
  if (Array.isArray(msg?.content)) {
    return msg.content.filter((b) => b?.type === 'text')
      .map((b) => b.text).filter((t) => typeof t === 'string').join('\n');
  }
  return '';
}
function toolMessages(body) {
  return body.messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult');
}

/**
 * OpenAI Chat-Completions normally uses {type:'function',function:{name}},
 * while some OMP/provider adapter paths expose a flat tool description
 * {name,parameters}. This is a STRICT name-based catalogue check in the
 * offline runner, not a replacement for executing and validating the tool.
 */
export function hasAdvertisedRestoreTool(body) {
  if (body === null || typeof body !== 'object'
      || !Array.isArray(body.tools)) return false;
  return body.tools.some((tool) => {
    if (tool === null || typeof tool !== 'object' || Array.isArray(tool)) return false;
    if (tool.type === 'function' && tool.function?.name === 'mco_restore_original') {
      return true;
    }
    return (tool.type === 'function' || tool.type === undefined)
      && tool.name === 'mco_restore_original';
  });
}

/**
 * Static, content-free diagnostics: distinguish missing/empty tool catalogues
 * from a present catalogue which does not advertise the restore tool.
 * Never print the complete tools array or model request.
 */
export function inspectRestoreToolCatalogue(body) {
  if (!Array.isArray(body?.tools)) return 'TOOL_CATALOGUE_ABSENT';
  if (body.tools.length === 0) return 'TOOL_CATALOGUE_EMPTY';
  return hasAdvertisedRestoreTool(body)
    ? 'RESTORE_ADVERTISED'
    : 'RESTORE_NOT_ADVERTISED';
}

/**
 * Diagnostic only: a genuine in-band tool declaration is one JSON function
 * descriptor inside the OMP-owned <tools>...</tools> catalogue of a provider
 * system/developer message, with a 'reference: string' input schema.
 * A mere textual mention of the tool name never qualifies. This function
 * CANNOT authorize a PASS: native-format acceptance is a separate contract.
 */
export function inspectInbandRestoreDeclaration(body) {
  if (!Array.isArray(body?.messages)) return 'NO_INBAND_RESTORE_DECLARATION';
  for (const message of body.messages) {
    if (message?.role !== 'system' && message?.role !== 'developer') continue;
    const content = typeof message.content === 'string'
      ? message.content
      : Array.isArray(message.content)
        ? message.content.filter((p) => p?.type === 'text' && typeof p.text === 'string')
          .map((p) => p.text).join('\n')
        : '';
    // A bounded search over already limited offline request bytes.
    let position = 0;
    for (let n = 0; n < 16; n += 1) {
      const start = content.indexOf('<tools>', position);
      if (start < 0) break;
      const end = content.indexOf('</tools>', start + 7);
      if (end < 0) break;
      position = end + 8;
      if (end - start > 128 * 1024) continue;
      const lines = content.slice(start + 7, end).split('\n');
      if (lines.length > 128) continue;
      for (const line of lines) {
        if (line.length > 16 * 1024 || !line.trim().startsWith('{')) continue;
        try {
          const tool = JSON.parse(line);
          const name = tool?.type === 'function' && tool?.function?.name;
          const schema = tool?.function?.parameters;
          if (name === 'mco_restore_original'
              && schema?.type === 'object'
              && schema.properties?.reference?.type === 'string'
              && Array.isArray(schema.required)
              && schema.required.includes('reference')) {
            return 'INBAND_RESTORE_DECLARATION';
          }
        } catch {
          // Unknown/unparseable lines never count as a declaration.
        }
      }
    }
  }
  return 'NO_INBAND_RESTORE_DECLARATION';
}

/**
 * Independent, content-free observation from OMP's first
 * before_provider_request hook. This is diagnostic only; the real native
 * provider catalogue remains mandatory for PASS.
 */
export function classifyRestoreRegistration(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)
      || snapshot.registeredKnown !== true || snapshot.activeKnown !== true
      || typeof snapshot.registered !== 'boolean'
      || typeof snapshot.active !== 'boolean') return 'HOST_REGISTRY_OBSERVATION_UNAVAILABLE';
  if (!snapshot.registered) return 'HOST_REGISTRY_MISSING_RESTORE';
  if (!snapshot.active) return 'HOST_RESTORE_INACTIVE';
  return 'HOST_RESTORE_ACTIVE';
}

/**
 * Diagnostic only: transport-stage provider payload metadata captured by
 * OMP's own before_provider_request hook. Never authorize a PASS here:
 * HTTP-level native advertisement AND restored original remain mandatory.
 */
export function classifyRestorePayload(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)
      || typeof snapshot.payloadKnown !== 'boolean'
      || typeof snapshot.payloadToolsKnown !== 'boolean'
      || typeof snapshot.payloadRestoreListed !== 'boolean'
      || typeof snapshot.modelKnown !== 'boolean'
      || typeof snapshot.modelApiOpenAI !== 'boolean'
      || typeof snapshot.modelSupportsTools !== 'boolean') {
    return 'PAYLOAD_OBSERVATION_UNAVAILABLE';
  }
  if (!snapshot.modelKnown) return 'MODEL_METADATA_UNAVAILABLE';
  if (!snapshot.modelApiOpenAI) return 'MODEL_API_NOT_OPENAI_COMPLETIONS';
  if (!snapshot.modelSupportsTools) return 'MODEL_TOOL_CAPABILITY_FALSE';
  if (!snapshot.payloadKnown) return 'PAYLOAD_OBSERVATION_UNAVAILABLE';
  if (!snapshot.payloadToolsKnown) return 'PAYLOAD_TOOLS_ABSENT';
  if (!snapshot.payloadRestoreListed) return 'PAYLOAD_RESTORE_NOT_LISTED';
  return 'PAYLOAD_RESTORE_PRESENT_BUT_HTTP_ABSENT';
}

/**
 * Parse the correlation ids OMP's own before_provider_request hook recorded
 * for the agent's provider requests. Content free: a sequence number plus the
 * SHA-256 digest of the exact serialized payload. One malformed record
 * invalidates the whole observation; nothing is ever guessed.
 */
export function parseProviderCorrelation(text) {
  if (typeof text !== 'string' || text.length === 0
      || text.length > MAX_CORRELATION_BYTES) return [];
  const entries = [];
  const digests = new Set();
  let previousSeq = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    let record;
    try { record = JSON.parse(line); } catch { return []; }
    if (record === null || typeof record !== 'object' || Array.isArray(record)
        || Object.keys(record).sort().join(',') !== 'payloadDigest,seq') return [];
    const seq = record.seq;
    const payloadDigest = record.payloadDigest;
    if (!Number.isInteger(seq) || seq !== previousSeq + 1
        || typeof payloadDigest !== 'string' || !DIGEST_PATTERN.test(payloadDigest)
        || digests.has(payloadDigest)) return [];
    digests.add(payloadDigest);
    previousSeq = seq;
    entries.push({ seq, payloadDigest });
  }
  return entries;
}

/**
 * Map OMP's agent provider requests onto the captured HTTP bodies.
 *
 * The loopback endpoint also serves OMP's own auxiliary provider calls
 * (routing-hint summarisation), which carry no tool catalogue at all. The
 * FIRST captured request is therefore NOT the agent's model request. Only a
 * body that OMP's own before_provider_request hook showed may decide the
 * native advertisement verdict, so requests are selected by correlation id
 * and never by capture position.
 */
export function correlateProviderRequests(captures, correlation) {
  if (!Array.isArray(captures) || !Array.isArray(correlation)
      || correlation.length === 0) return [];
  const correlated = [];
  const usedCaptures = new Set();
  for (const entry of correlation) {
    const matches = captures.filter((capture) => capture?.bodyDigest === entry.payloadDigest);
    if (matches.length !== 1 || usedCaptures.has(matches[0])) return [];
    usedCaptures.add(matches[0]);
    correlated.push(matches[0]);
  }
  return correlated;
}

/**
 * The wall-time notice OMP appends to a bash result.
 *
 * OMP emits `\n\nWall time: N.NN seconds` on a tool result **when the
 * command ran long enough**. Whether it appears therefore depends on the
 * machine's load, not on the payload: two runs of the same fixture differ by
 * this notice.
 *
 * **DIAGNOSTIC ONLY.** The notice is *not* removed before a
 * security-decisive comparison. The restore integrity check is defined over
 * the bytes that were actually stored and actually returned; normalising
 * the notice away would certify two different byte sequences as
 * byte-identical. It is consulted only to **explain** a difference that was
 * already observed.
 *
 * The removal is narrow: only this exact shape is stripped, and a payload
 * that merely mentions "Wall time" in a different form is untouched.
 */
// The raw notice: the payload's own line break, then a blank line, then the
// notice. Only the notice and the blank line are removed, so the payload's
// terminator survives.
const WALL_TIME_NOTICE = /\nWall time: \d+(?:\.\d+)? seconds\n?/g;
// The same notice inside a **wire body**, where the line break is JSON
// escaped.
const WALL_TIME_NOTICE_ESCAPED = /\\nWall time: \d+(?:\.\d+)? seconds(?:\\n)?/g;

/**
 * Removes the host's wall-time notice from a tool result.
 *
 * **DIAGNOSTIC ONLY.** Never use this to make a byte comparison pass.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripWallTimeNotice(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(WALL_TIME_NOTICE, '')
    .replace(WALL_TIME_NOTICE_ESCAPED, '');
}

/**
 * Whether two byte sequences differ **only** in the host's wall-time notice.
 *
 * A diagnostic classification, never a decision.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function differsOnlyByWallTimeNotice(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a === b) return false;
  return stripWallTimeNotice(a) === stripWallTimeNotice(b);
}


function toolCallId(message) {
  return message?.tool_call_id ?? message?.toolCallId ?? null;
}

/**
 * Mechanical native integration proof. Accept only the expected paired
 * bash and restore call ids and an exact original. Unknown-tool results,
 * redacted stubs or mismatched OMP sessions MUST remain failures.
 * No payload or tool name from a model request is returned in diagnostics.
 */
export function inspectNativeRestoreExchange(firstTool, restoredTool) {
  if (toolCallId(firstTool) !== TOOL_ID || toolCallId(restoredTool) !== RESTORE_ID) {
    return 'RESTORE_CALL_PAIRING_MISMATCH';
  }
  // The restore integrity check compares the **unchanged bytes**: the tool
  // result the host received and the tool result the restore returned. A
  // difference is a difference — the host's wall-time notice is consulted
  // only to name its likely cause, never to rescue the comparison.
  const original = toolText(firstTool);
  const restored = toolText(restoredTool);
  if (original.length === 0 || restored.length === 0) return 'RESTORE_CONTENT_MISSING';
  if (original !== restored) return 'RESTORE_NOT_BYTE_IDENTICAL';
  if (!restored.includes('PASS test/module-0.test.js')) return 'RESTORE_FIXTURE_MISSING';
  return 'RESTORE_EXCHANGE_VERIFIED';
}

async function startMock() {
  const requests = { baseline: [], bypass: [], mutate: [] };
  let mode = null;
  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)
        || !Object.hasOwn(requests, mode)) {
      res.writeHead(404); res.end('not found'); return;
    }
    const buffers = [];
    let size = 0;
    let overflow = false;
    req.on('data', (data) => {
      size += data.length;
      if (size > MAX_BODY_BYTES) overflow = true;
      else buffers.push(data);
    });
    req.on('end', () => {
      if (overflow) { res.writeHead(413); res.end('too large'); return; }
      try {
        const raw = Buffer.concat(buffers).toString('utf8');
        const body = JSON.parse(raw);
        if (!Array.isArray(body.messages) || body.model !== 'fixture') throw Error('bad body');
        const tools = toolMessages(body);
        let message;
        if (tools.length === 0) {
          message = toolMessage(TOOL_ID, 'bash', { command: 'node tk12_fixture.mjs' });
        } else if (mode === 'mutate' && tools.length === 1) {
          const refTokens = toolText(tools[0]).match(REF_PATTERN);
          if (!refTokens || refTokens.length !== 1) throw Error('missing compressed reference');
          message = toolMessage(RESTORE_ID, 'mco_restore_original', { reference: refTokens[0] });
        } else {
          message = finishMessage();
        }
        requests[mode].push({
          raw, body,
          bodyDigest: createHash('sha256').update(raw).digest('hex'),
        });
        reply(res, body, message);
      } catch {
        res.writeHead(422); res.end('offline shape not recognized');
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    requests,
    port: server.address().port,
    setMode(value) { mode = value; },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function safeEnv(agentDir, mode, isolationRoot) {
  // The allow-list keeps credentials and proxy settings out of the OMP
  // child. The per-user variables are **not** inherited: they are removed
  // and replaced by the isolated tree of this run, so the child cannot
  // reach the user's store, the user's configuration or the user's cache
  // on any platform.
  const allow = [
    'PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','ComSpec',
    'COMSPEC','TEMP','TMP','TMPDIR','PATHEXT','PROCESSOR_ARCHITECTURE',
    'LANG','LC_ALL','SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }
  env.PI_CODING_AGENT_DIR = agentDir;
  // OMP's own update is switched off for the run: the measurement must
  // not be able to replace the binary it runs against.
  env.PI_CONFIG_FILES = path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml');
  env.MCO_TK12_PROBE_ALLOW = 'isolated-local-lab-only';
  env.MCO_TK12_PROBE_MODE = mode;
  env.NO_COLOR = '1';
  // The isolation is applied to the **allow-listed** environment only: the
  // overlay replaces the per-user variables, it never widens the set of
  // variables the child sees.
  return { ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }), ...env };
}
async function spawnQuiet(exe, args, cwd, env) {
  return new Promise((resolve) => {
    let final = false;
    const child = spawn(exe, args, {
      cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let size = 0;
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_STDIO_BYTES) child.kill();
      });
    }
    const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
    function done(pass) {
      if (final) return;
      final = true;
      clearTimeout(timer);
      resolve(pass);
    }
    child.on('error', () => done(false));
    child.on('close', (code) => done(code === 0 && size <= MAX_STDIO_BYTES));
  });
}

async function observedSession(agentDir, targetCallId) {
  const files = [];
  async function walk(folder, depth = 0) {
    if (depth > 6 || files.length > 1000) return;
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(file, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(file);
    }
  }
  await walk(path.join(agentDir, 'sessions'));
  // This run has its own agent home: no stale sessions from prior scenarios.
  for (const file of files) {
    const value = await readFile(file, 'utf8');
    if (value.includes(targetCallId) && value.includes('toolResult')) return value;
  }
  return null;
}

function requestAfterTool(captures, count) {
  return captures.find((entry) => toolMessages(entry.body).length === count);
}

export async function nativeTk12Pilot({ ompExe } = {}) {
  if (typeof ompExe !== 'string' || !path.isAbsolute(ompExe)) {
    return verdict(false, 'OMP_EXE_REQUIRED');
  }
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk12-native-'));
  let mock;
  try {
    const project = path.join(temp, 'project');
    await mkdir(project, { recursive: true });
    // Match TK-09's known valid log/build format for genuine class-R results.
    const text = `for(let i=0;i<52;i++){console.log('PASS test/module-'+i+'.test.js');console.log('    ✓ handles the empty case ('+i+' ms)');console.log('    ✓ handles the populated case ('+i+' ms)')}\n`;
    await writeFile(path.join(project, 'tk12_fixture.mjs'), text, 'utf8');

    // The isolated per-user tree of this run: the OMP child must not be
    // able to reach the user's store, configuration or cache.
    const isolationRoot = path.join(temp, 'isolated-user');
    await mkdir(isolationRoot, { recursive: true });
    mock = await startMock();

    let session = null;
    let nativeRegistryObservation = null;
    let providerCorrelation = [];
    for (const mode of ['baseline', 'bypass', 'mutate']) {
      const agentDir = path.join(temp, 'agent-' + mode);
      await mkdir(agentDir, { recursive: true });
      await writeFile(path.join(agentDir, 'models.yml'),
        `providers:\n  mco-tk12:\n    baseUrl: http://127.0.0.1:${mock.port}/v1\n`
        + '    api: openai-completions\n    auth: none\n'
        + '    models:\n      - id: fixture\n        name: TK-12 Loopback Fixture\n'
        + '        supportsTools: true\n'
        + '        contextWindow: 32768\n        maxTokens: 1024\n'
        + reasoningDeclaration('mco-tk12/fixture'), 'utf8');
      // OMP's auto dialect can move tool definitions into the system
      // prompt instead of emitting native OpenAI Chat-Completions tools.
      // This pilot requires native tool advertisement; force it in its
      // TEMPORARY test profile, never in the user's actual OMP config.
      await writeFile(path.join(agentDir, 'config.yml'),
        'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');
      mock.setMode(mode);
      const args = [
        '--no-extensions', '--no-title',
        '--model=mco-tk12/fixture',
        '--approval-mode=yolo', '--tools=bash,mco_restore_original',
        '--max-time=70', '-p',
      ];
      // Baseline and bypass must have precisely the same tool catalogue.
      // The unregistered restore name is removed for those arms.
      args[4] = mode === 'mutate' ? '--tools=bash,mco_restore_original' : '--tools=bash';
      if (mode !== 'baseline') args.push('--extension=' + EXT);
      args.push('Use the bash tool once on the synthetic local fixture and finish.');
      const completed = await spawnQuiet(ompExe, args, project, safeEnv(agentDir, mode, isolationRoot));
      if (!completed) return verdict(false, 'OMP_' + mode.toUpperCase() + '_FAILED');
      if (!requestAfterTool(mock.requests[mode], 1)) {
        return verdict(false, 'NO_TOOL_WIRE_' + mode.toUpperCase());
      }
      if (mode === 'mutate') {
        session = await observedSession(agentDir, TOOL_ID);
        try {
          const diag = await readFile(path.join(agentDir, 'tk12-lab-tool-state.json'), 'utf8');
          if (diag.length <= 256) nativeRegistryObservation = JSON.parse(diag);
        } catch {
          // Missing observation is reported only by a static failure code.
        }
        try {
          const correlation = await readFile(
            path.join(agentDir, 'tk12-lab-provider-correlation.jsonl'), 'utf8');
          providerCorrelation = parseProviderCorrelation(correlation);
        } catch {
          // Missing correlation ids are reported only by a static failure code.
        }
      }
    }
    if (session === null) return verdict(false, 'SESSION_NOT_FOUND');
    const baseline = requestAfterTool(mock.requests.baseline, 1);
    const bypass = requestAfterTool(mock.requests.bypass, 1);
    const mutated = requestAfterTool(mock.requests.mutate, 1);
    const restoreWire = requestAfterTool(mock.requests.mutate, 2);
    if (!baseline || !bypass || !mutated) return verdict(false, 'TOOL_WIRE_MISSING');
    if (!restoreWire) return verdict(false, 'RESTORE_TOOL_NOT_INVOKED');

    // First prove that OMP actually executed restore instead of returning
    // its ordinary "Tool ... not found" result. A missing top-level tools
    // catalogue must not hide a more informative real execution failure.
    const exchange = inspectNativeRestoreExchange(
      toolMessages(baseline.body)[0],
      toolMessages(restoreWire.body).at(-1),
    );
    if (exchange !== 'RESTORE_EXCHANGE_VERIFIED') return verdict(false, exchange);

    const proof = verifyOmpSafeModeEvidence({
      sessionJsonl: session, mutatedWireBody: mutated.raw,
      baselineWireBody: baseline.raw, bypassWireBody: bypass.raw,
      toolCallId: TOOL_ID, sentinel: SENTINEL,
    });
    if (!proof.pass) return verdict(false, proof.code);
    const firstOutput = toolText(toolMessages(baseline.body)[0]);
    const modifiedText = toolText(toolMessages(mutated.body)[0]);
    if (!modifiedText.includes('[mco-ref:')) return verdict(false, 'REAL_CORE_REF_NOT_ON_WIRE');
    if (modifiedText.length >= firstOutput.length) return verdict(false, 'NO_COMPRESSION_SAVINGS');
    // The loopback endpoint also serves OMP's own auxiliary provider calls
    // (routing-hint summarisation), which carry no tool catalogue. The
    // agent's model request is the one OMP's before_provider_request hook
    // showed, so it is selected by correlation id and NEVER by capture
    // position.
    const agentRequests = correlateProviderRequests(mock.requests.mutate, providerCorrelation);
    if (agentRequests.length === 0) return verdict(false, 'AGENT_REQUEST_NOT_CORRELATED');
    const firstAgentRequest = agentRequests[0];
    // The request whose answer was the restore invocation must itself be an
    // agent request; an auxiliary call can never stand in for it.
    if (!agentRequests.some((entry) => entry.bodyDigest === mutated.bodyDigest)) {
      return verdict(false, 'RESTORE_CALL_REQUEST_NOT_AGENT_REQUEST');
    }

    // Independent advertisement requirement: a real restore invocation
    // alone is insufficient to prove that the model was offered the tool.
    // Never silently accept absent or in-band-only catalogues as native.
    const catalogueStatus = inspectRestoreToolCatalogue(firstAgentRequest.body);
    if (catalogueStatus !== 'RESTORE_ADVERTISED') {
      // Keep the hard native wire requirement, but distinguish a genuine
      // system-prompt function declaration from no advertisement at all.
      const inband = inspectInbandRestoreDeclaration(firstAgentRequest.body);
      if (inband === 'INBAND_RESTORE_DECLARATION') {
        return verdict(false, 'RESTORE_VERIFIED_BUT_INBAND_RESTORE_DECLARED');
      }
      const registry = classifyRestoreRegistration(nativeRegistryObservation);
      const transport = classifyRestorePayload(nativeRegistryObservation);
      return verdict(false, 'RESTORE_VERIFIED_BUT_' + catalogueStatus
        + '_NO_INBAND_DECLARATION_' + registry + '_' + transport);
    }
    // The model can only have been offered the restore tool in the request
    // that produced its restore invocation if that request advertises it.
    const restoreCallStatus = inspectRestoreToolCatalogue(mutated.body);
    if (restoreCallStatus !== 'RESTORE_ADVERTISED') {
      return verdict(false, 'RESTORE_VERIFIED_BUT_RESTORE_CALL_REQUEST_'
        + restoreCallStatus);
    }
    return verdict(true, 'REAL_CORE_R_RESTORE_C5_C6_C8_VERIFIED');
  } catch {
    return verdict(false, 'NATIVE_PILOT_ERROR');
  } finally {
    if (mock) await mock.close().catch(() => {});
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

const direct = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) {
  const args = process.argv.slice(2);
  const result = args.length === 2 && args[0] === '--omp'
    ? await nativeTk12Pilot({ ompExe: args[1] })
    : verdict(false, 'USAGE');
  process.stdout.write(`TK-12 OMP NATIVE ${result.pass ? 'PASS' : 'BLOCKED'}: ${result.code}\n`);
  if (!result.pass) process.exitCode = 1;
}
