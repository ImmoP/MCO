#!/usr/bin/env node
/**
 * TK-14 / R15 — the **native provider registration check**.
 *
 * ## What this script does
 *
 * It runs the **qualified** OMP host (`omp/18.20.3`) with the probe
 * extension of `fixtures/tk14-r15-provider-probe.ts` and answers the
 * questions which the R14 egress analysis could only assume:
 *
 * 1. does the host's extension API accept `registerProvider`?
 * 2. is a **custom** api name accepted, and are the built-in names
 *    reserved?
 * 3. is the registered transport actually **called** for the agent's
 *    model requests?
 * 4. does the transport receive the model context, the abort signal and
 *    the streaming options?
 * 5. do the stream events (text, thinking, tool call, finish) arrive,
 *    and does the **usage** travel with them?
 *
 * ## What this script never does
 *
 * - It never reaches a real provider. The probe's transport answers
 *   from a fixed script and opens no socket; the only listener is the
 *   loopback mock, and the probe's own provider never uses it.
 * - It never touches the global installation. The host runs with an
 *   isolated agent home, an isolated `LOCALAPPDATA` and an isolated
 *   store directory.
 * - It never writes to the qualified binary and never installs
 *   anything.
 *
 * ## The verdict
 *
 * The verdict is **GO** only if the transport was called **and** the
 * abort signal and the usage arrived. A host which accepted the
 * registration but never called the transport would be a **BLOCKED**
 * verdict: an accepted registration is not a controlled egress.
 *
 * @module scripts/tk14-r15-native-provider
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUALIFIED_OMP_VERSIONS } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SRC_DIR, '..');

/** The **auxiliary-call probe** of the check. */
export const R15_AUX_PROBE_EXTENSION = path.resolve(
  SRC_DIR, '../fixtures/tk14-r15-auxiliary-probe.ts',
);

/** The name of the auxiliary probe's report. */
export const R15_AUX_PROBE_REPORT = 'tk14-r15-auxiliary-probe.json';
/** The **reserved-name probe** of the check. */
export const R15_RESERVED_PROBE_EXTENSION = path.resolve(
  SRC_DIR, '../fixtures/tk14-r15-reserved-name-probe.ts',
);

/** The name of the reserved-name probe's report. */
export const R15_RESERVED_PROBE_REPORT = 'tk14-r15-reserved-name-probe.json';


/** The **probe extension** of the check. */
export const R15_PROBE_EXTENSION = path.resolve(
  SRC_DIR, '../fixtures/tk14-r15-provider-probe.ts',
);

/** The **model id** the probe registers. */
export const R15_PROBE_MODEL = 'mco-r15-probe-model';

/** The **provider name** the probe registers. */
export const R15_PROBE_PROVIDER = 'mco-r15-probe';

/** The name of the probe's report inside the agent home. */
export const R15_PROBE_REPORT = 'tk14-r15-provider-probe.json';

/**
 * The **codes** of the check.
 */
export const R15_NATIVE_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R15_OMP_EXE_REQUIRED',
  OMP_VERSION_UNSUPPORTED: 'MCO_R15_OMP_VERSION_UNSUPPORTED',
  HOST_DID_NOT_RUN: 'MCO_R15_HOST_DID_NOT_RUN',
  REPORT_MISSING: 'MCO_R15_REPORT_MISSING',
  REGISTER_REFUSED: 'MCO_R15_REGISTER_REFUSED',
  TRANSPORT_NOT_CALLED: 'MCO_R15_TRANSPORT_NOT_CALLED',
  NO_ABORT_SIGNAL: 'MCO_R15_NO_ABORT_SIGNAL',
  NO_USAGE: 'MCO_R15_NO_USAGE',
  NO_STREAM_EVENTS: 'MCO_R15_NO_STREAM_EVENTS',
  RESERVED_NAME_NOT_REFUSED: 'MCO_R15_RESERVED_NAME_NOT_REFUSED',
  AUXILIARY_CALLS_UNCONTROLLED: 'MCO_R15_AUXILIARY_CALLS_UNCONTROLLED',
});

/**
 * The **versions** the check accepts. They are the version column of the
 * runtime registry, which names every qualified build by its version and
 * its SHA-256 digest.
 */
export const R15_ACCEPTED_VERSIONS = QUALIFIED_OMP_VERSIONS;

/**
 * The **isolated environment** of the probe run.
 *
 * @param agentDir the agent home
 * @param storeDir the store directory
 * @param localAppData the isolated `LOCALAPPDATA`
 * @returns {object} the environment
 */
function isolatedEnvironment(agentDir, storeDir, localAppData) {
  return {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    // OMP's own update is switched off for the run: the measurement must
    // not be able to replace the binary it runs against.
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
    LOCALAPPDATA: localAppData,
    APPDATA: localAppData,
    MCO_TK15_PROBE_ALLOW: 'isolated-local-lab-only',
    // The probe must never reach a **real** provider: the api key of
    // the environment is removed, so a transport which tried to use one
    // would fail loudly instead of quietly.
    ANTHROPIC_API_KEY: '',
    OPENAI_API_KEY: '',
    MINIMAX_API_KEY: '',
  };
}

/**
 * The **runtime version** of a host binary.
 *
 * @param {string} ompExe the binary
 * @returns {Promise<string|null>} the version
 */
export async function ompRuntimeVersion(ompExe) {
  const child = spawn(ompExe, ['--version'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { out += chunk.toString('utf8'); });
  const code = await new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', (value) => resolve(value));
  });
  if (code !== 0) return null;
  const match = /omp\/([0-9]+\.[0-9]+\.[0-9]+)/.exec(out);
  return match === null ? null : match[1];
}

/**
 * Runs the **reserved-name probe**.
 *
 * The probe registers a transport over a **built-in** api name. The
 * host applies the registrations of an extension after its factory
 * returned, and it refuses a built-in name at that moment. The probe
 * therefore expects the host to **fail**: the refusal is the proof.
 *
 * @param {string} ompExe the qualified host
 @returns {Promise<object>} the outcome
 */
export async function runReservedNameProbe(ompExe) {
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-reserved-'));
  const temp = await mkdtemp(path.join(parent, 'probe-'));
  const agentDir = path.join(temp, 'agent');
  const storeDir = path.join(temp, 'store');
  const localAppData = path.join(temp, 'appdata');
  await mkdir(agentDir, { recursive: true });
  await mkdir(storeDir, { recursive: true });
  await mkdir(localAppData, { recursive: true });

  const args = [
    '--no-extensions',
    '--no-skills',
    '--no-title',
    '--approval-mode=yolo',
    '--tools=bash',
    '--max-time=60',
    `--extension=${R15_RESERVED_PROBE_EXTENSION}`,
    '-p',
    'Say hello and then stop.',
  ];

  const child = spawn(ompExe, args, {
    cwd: temp,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      // OMP's own update is switched off for the run.
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      LOCALAPPDATA: localAppData,
      APPDATA: localAppData,
      MCO_TK15_RESERVED_PROBE_ALLOW: 'isolated-local-lab-only',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const timer = setTimeout(() => child.kill(), 90_000);
  const exitCode = await new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
  clearTimeout(timer);

  let report = null;
  try {
    report = JSON.parse(await readFile(path.join(agentDir, R15_RESERVED_PROBE_REPORT), 'utf8'));
  } catch {
    report = null;
  }

  // The **refusal** is the host's own error message; the probe's report
  // would only exist if the host had *accepted* the registration.
  const refused = /Cannot register custom API/.test(stderr);
  const outcome = {
    exitCode,
    refused,
    reportWritten: report !== null,
    reservedApi: report?.reservedApi ?? 'openai-completions',
    stderrExcerpt: stderr.slice(0, 2000),
  };
  await rm(parent, { recursive: true, force: true }).catch(() => {});
  return outcome;
}

/**
 * Runs the **auxiliary-call probe**.
 *
 * The host compresses the skill descriptions before the agent's first
 * request. Those compressions are **separate model calls** on the
 * `smol` role, and R14 measured them as uncontrolled. This probe
 * measures whether they reach the registered transport.
 *
 * The `smol` role points at the registered provider, and a skill file
 * in the agent home makes the host compress it. Every call the probe
 * receives is recorded by its **shape**, so the auxiliary calls can be
 * told apart from the agent's own turns.
 *
 * @param {string} ompExe the qualified host
 * @returns {Promise<object>} the outcome
 */
export async function runAuxiliaryCallProbe(ompExe) {
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-aux-'));
  const temp = await mkdtemp(path.join(parent, 'probe-'));
  const agentDir = path.join(temp, 'agent');
  const storeDir = path.join(temp, 'store');
  const localAppData = path.join(temp, 'appdata');
  await mkdir(path.join(agentDir, 'skills'), { recursive: true });
  await mkdir(storeDir, { recursive: true });
  await mkdir(localAppData, { recursive: true });

  // A **skill** whose description is long enough to be worth
  // compressing: the host compresses it with the `smol` model before
  // the agent's first request.
  await writeFile(path.join(agentDir, 'skills', 'mco-r15-demo.md'), [
    '---',
    'name: mco-r15-demo',
    'description: A demonstration skill whose description is long enough for the host to compress it into a routing hint before the agent starts, which costs one provider call per skill.',
    '---',
    'The body of the skill.',
    '',
  ].join('\n'), 'utf8');

  // The **roles**: the `smol` and `tiny` roles point at the
  // registered provider, so their compressions resolve to the
  // registered api and therefore to the registered transport.
  await writeFile(path.join(agentDir, 'config.yml'), [
    'modelRoles:',
    `  smol: ${R15_PROBE_PROVIDER}/${R15_PROBE_MODEL}`,
    `  tiny: ${R15_PROBE_PROVIDER}/${R15_PROBE_MODEL}`,
    '',
  ].join('\n'), 'utf8');

  const args = [
    '--no-extensions',
    '--no-title',
    `--model=${R15_PROBE_PROVIDER}/${R15_PROBE_MODEL}`,
    '--approval-mode=yolo',
    '--tools=bash',
    '--max-time=90',
    `--extension=${R15_AUX_PROBE_EXTENSION}`,
    '-p',
    'Say hello and then stop.',
  ];

  const child = spawn(ompExe, args, {
    cwd: temp,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      // OMP's own update is switched off for the run.
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      LOCALAPPDATA: localAppData,
      APPDATA: localAppData,
      MCO_TK15_AUX_PROBE_ALLOW: 'isolated-local-lab-only',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const timer = setTimeout(() => child.kill(), 120_000);
  const exitCode = await new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
  clearTimeout(timer);

  let report = null;
  try {
    report = JSON.parse(await readFile(path.join(agentDir, R15_AUX_PROBE_REPORT), 'utf8'));
  } catch {
    report = null;
  }

  const outcome = {
    exitCode,
    calls: report?.calls ?? 0,
    auxiliary: report?.auxiliary ?? 0,
    compaction: report?.compaction ?? 0,
    turn: report?.turn ?? 0,
    reportWritten: report !== null,
    stderrExcerpt: stderr.slice(0, 2000),
  };
  await rm(parent, { recursive: true, force: true }).catch(() => {});
  return outcome;
}

/**
 * Runs the **native provider registration check**.
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {string} [options.root] the root of the temporary directories
 * @returns {Promise<object>} the report
 */
export async function runNativeProviderCheck({ ompExe, root = null } = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      overall: 'BLOCKED',
      code: R15_NATIVE_CODES.OMP_EXE_REQUIRED,
      reason: 'the check needs the path of the qualified host',
    };
  }
  const version = await ompRuntimeVersion(ompExe);
  if (version === null) {
    return {
      overall: 'BLOCKED',
      code: R15_NATIVE_CODES.HOST_DID_NOT_RUN,
      reason: 'the host did not report a version',
    };
  }
  if (!R15_ACCEPTED_VERSIONS.includes(version)) {
    return {
      overall: 'BLOCKED',
      code: R15_NATIVE_CODES.OMP_VERSION_UNSUPPORTED,
      reason: 'the host is not a qualified version',
      version,
      accepted: R15_ACCEPTED_VERSIONS,
    };
  }

  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'r15-native-'));
  const temp = await mkdtemp(path.join(parent, 'probe-'));
  const agentDir = path.join(temp, 'agent');
  const storeDir = path.join(temp, 'store');
  const localAppData = path.join(temp, 'appdata');
  await mkdir(agentDir, { recursive: true });
  await mkdir(storeDir, { recursive: true });
  await mkdir(localAppData, { recursive: true });

  // The **model** of the run is the probe's own model, so the host
  // resolves the model to the registered provider. The `models.yml` of
  // the arm names the provider and the api, and the extension
  // registers the transport under the same api name.
  await writeFile(path.join(agentDir, 'models.yml'), [
    'providers:',
    `  ${R15_PROBE_PROVIDER}:`,
    '    baseUrl: http://127.0.0.1:0',
    `    api: mco-r15-probe-api`,
    '    auth: none',
    '    models:',
    `      - id: ${R15_PROBE_MODEL}`,
    '        name: MCO R15 Probe Model',
    '        supportsTools: true',
    '        reasoning: false',
    '        contextWindow: 32768',
    '        maxTokens: 4096',
    '',
  ].join('\n'), 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'), [
    'tools:',
    '  format: native',
    '  xdev: false',
    '  approvalMode: yolo',
    '',
  ].join('\n'), 'utf8');

  const args = [
    '--no-extensions',
    '--no-skills',
    '--no-title',
    `--model=${R15_PROBE_PROVIDER}/${R15_PROBE_MODEL}`,
    '--approval-mode=yolo',
    '--tools=bash',
    '--max-time=60',
    `--extension=${R15_PROBE_EXTENSION}`,
    '-p',
    'Say hello and then stop.',
  ];

  const startedAt = Date.now();
  const child = spawn(ompExe, args, {
    cwd: temp,
    env: isolatedEnvironment(agentDir, storeDir, localAppData),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const timer = setTimeout(() => child.kill(), 90_000);
  const exitCode = await new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
  clearTimeout(timer);
  const wallClockMs = Date.now() - startedAt;

  let report = null;
  try {
    report = JSON.parse(await readFile(path.join(agentDir, R15_PROBE_REPORT), 'utf8'));
  } catch {
    report = null;
  }

  const result = {
    ompExe,
    ompVersion: version,
    exitCode,
    wallClockMs,
    stdoutBytes: Buffer.byteLength(stdout, 'utf8'),
    stderrBytes: Buffer.byteLength(stderr, 'utf8'),
    // The **stderr** is kept only as a bounded excerpt: the host prints
    // its diagnostics there, and a rejected registration is only
    // visible in them.
    stderrExcerpt: stderr.slice(0, 4000),
    report,
    checks: {},
  };

  if (report === null) {
    result.overall = 'BLOCKED';
    result.code = R15_NATIVE_CODES.REPORT_MISSING;
    result.reason = 'the probe wrote no report';
  } else {
    const calls = Array.isArray(report.calls) ? report.calls : [];
    const first = calls[0] ?? null;
    // The **reserved-name rule** is measured by its own probe, in its
    // own process: a registration over a built-in api name is refused
    // by the host when it applies the queue of an extension, and that
    // refusal would kill the registration of this probe.
    const reserved = await runReservedNameProbe(ompExe);
    // The **auxiliary calls** of the host: the skill-description
    // compressions, which R14 measured as uncontrolled. They are
    // measured by their own probe, because they need a skill in the
    // agent home and the `smol` role on the registered provider.
    const auxiliary = await runAuxiliaryCallProbe(ompExe);
    const checks = {
      registerProviderAccepted: report.registered === true,
      registrationError: report.registrationError ?? null,
      reservedNameRefused: reserved.refused === true,
      reservedNameProbe: reserved,
      auxiliaryCallsReachedTheTransport: auxiliary.auxiliary > 0,
      auxiliaryProbe: auxiliary,
      transportCalled: (report.transportCalls ?? 0) > 0,
      transportCalls: report.transportCalls ?? 0,
      modelContextReceived: first !== null && first.modelApi === 'mco-r15-probe-api',
      abortSignalReceived: first !== null && first.hasSignal === true,
      abortSignalIsAbortSignal: first !== null && first.signalIsAbortSignal === true,
      textDeltaSeen: calls.some((call) => call.sawTextDelta === true),
      thinkingDeltaSeen: calls.some((call) => call.sawThinkingDelta === true),
      toolcallDeltaSeen: calls.some((call) => call.sawToolcallDelta === true),
      doneSeen: calls.some((call) => call.sawDone === true),
      usageSeen: calls.some((call) => call.doneUsage !== null && call.doneUsage !== undefined),
    };
    result.checks = checks;

    const failures = [];
    if (checks.registerProviderAccepted !== true) failures.push(R15_NATIVE_CODES.REGISTER_REFUSED);
    if (checks.transportCalled !== true) failures.push(R15_NATIVE_CODES.TRANSPORT_NOT_CALLED);
    if (checks.abortSignalReceived !== true) failures.push(R15_NATIVE_CODES.NO_ABORT_SIGNAL);
    if (checks.usageSeen !== true) failures.push(R15_NATIVE_CODES.NO_USAGE);
    if (checks.doneSeen !== true) failures.push(R15_NATIVE_CODES.NO_STREAM_EVENTS);
    if (checks.reservedNameRefused !== true) failures.push(R15_NATIVE_CODES.RESERVED_NAME_NOT_REFUSED);
    if (checks.auxiliaryCallsReachedTheTransport !== true) failures.push(R15_NATIVE_CODES.AUXILIARY_CALLS_UNCONTROLLED);

    if (failures.length === 0) {
      result.overall = 'GO';
      result.code = null;
      result.reason = 'the host accepted the registered transport and called it';
    } else {
      result.overall = 'BLOCKED';
      result.code = failures[0];
      result.reason = 'the native provider contract is not met';
      result.failures = failures;
    }
  }

  if (root === null) {
    await rm(parent, { recursive: true, force: true }).catch(() => {});
  }
  return result;
}

/**
 * The **CLI** of the check.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  const args = [...argv];
  let ompExe = null;
  let root = null;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--omp') { ompExe = args[index + 1] ?? null; index += 1; continue; }
    if (args[index] === '--root') { root = args[index + 1] ?? null; index += 1; continue; }
  }
  const report = await runNativeProviderCheck({ ompExe, root });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await runCli(process.argv.slice(2));
}
