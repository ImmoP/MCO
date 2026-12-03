/**
 * TK-13: the native Pi 0.85.1 contract.
 *
 * The test drives the **installed** Pi binary with the real
 * `@mco/adapter-pi` extension (through a test-only fixture extension which
 * registers Pi's offline faux provider). It asserts what the host itself
 * observed: the tool catalogue, the mutated tool result, the native restore
 * call and the byte identity of the persisted original.
 *
 * The test skips itself when Pi is not installed — the unit suite stays the
 * mandatory gate, the native run is the extra evidence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
/**
 * The fixture lives **outside** `test/`: it is a Pi extension, not a Node
 * test, and it imports Pi's own provider package, which only Pi's loader
 * resolves. The repository's test discovery would otherwise load it as a
 * test file and fail on the unresolvable import.
 */
const fixturePath = join(
  fileURLToPath(new URL('../../..', import.meta.url)),
  'fixtures',
  'tk13-pi-native-fixture.ts',
);

/** The native run must not outlive this budget. */
const RUN_TIMEOUT_MS = 120_000;

/**
 * Runs Pi once and collects its output.
 *
 * The child's stdin is closed (`ignore`): Pi's print mode waits for a
 * readable stdin, so an inherited pipe would keep the process alive after
 * the turn finished. The run is bounded by a timer which **kills** the
 * child, so a hung Pi can never hold the test open.
 *
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string, timedOut: boolean }>}
 */
function runPi(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, RUN_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

/**
 * The installed Pi command, or `null` when Pi is not on the PATH.
 *
 * On Windows the npm shim is a `.cmd`, which `spawn` cannot start without a
 * shell; the CLI's JavaScript entry is used there instead.
 */
async function findPi() {
  const direct = await runPi('pi', ['--version'], { windowsHide: true }).catch(() => null);
  if (direct !== null && direct.code === 0) {
    return { command: 'pi', prefix: [] };
  }
  const entry = join(
    process.env.APPDATA ?? '',
    'npm',
    'node_modules',
    '@earendil-works',
    'pi-coding-agent',
    'dist',
    'bundle',
    'cli.js',
  );
  const viaNode = await runPi(process.execPath, [entry, '--version'], { windowsHide: true })
    .catch(() => null);
  if (viaNode !== null && viaNode.code === 0) {
    return { command: process.execPath, prefix: [entry] };
  }
  return null;
}

const pi = await findPi();

test('native Pi 0.85.1: the adapter registers, mutates, restores and purges', async (t) => {
  if (pi === null) {
    t.skip('the Pi binary is not installed on this machine');
    return;
  }

  const home = await mkdtemp(join(tmpdir(), 'mco-tk13-pi-home-'));
  const store = await mkdtemp(join(tmpdir(), 'mco-tk13-pi-store-'));
  t.after(async () => {
    await rm(home, { recursive: true, force: true });
    await rm(store, { recursive: true, force: true });
  });

  const run = await runPi(pi.command, [
    ...pi.prefix,
    '--offline',
    '--no-session',
    '--extension', fixturePath,
    '--provider', 'tk13faux',
    '--model', 'tk13-1',
    '-p', 'run the fixture',
  ], {
    cwd: packageRoot,
    windowsHide: true,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: home,
      MCO_TK13_PI_STORE_DIR: store,
    },
  });
  assert.equal(run.timedOut, false, `the native Pi run timed out:\n${run.stderr}\n${run.stdout}`);
  assert.equal(run.code, 0, `the native Pi run failed:\n${run.stderr}\n${run.stdout}`);

  // Pi routes the extension's `console.log` to stderr; the model's answer
  // goes to stdout. The observations are therefore read from stderr.
  const line = (prefix) => run.stderr
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(prefix));
  const parsed = (prefix) => JSON.parse(line(prefix).slice(prefix.length));

  // The host's own catalogue contains the restore tool exactly once.
  const session = parsed('TK13_SESSION ');
  const restoreTools = session.tools.filter((name) => name === 'mco_restore_original');
  assert.equal(restoreTools.length, 1, 'the restore tool is registered exactly once');

  // The tool result was mutated into an MCO summary with one canonical
  // reference bound to the Pi session id.
  const mutated = parsed('TK13_TOOL_RESULT ');
  assert.equal(mutated.toolName, 'bash');
  const text = mutated.content[0].text;
  assert.match(text, /^\[mco-log-summary:v1 /);
  const reference = text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
  assert.match(reference, new RegExp(`:${session.sessionId}:`));
  // Pi's `bash` details are null; the adapter tolerates that as the normal
  // case and does not invent a value.
  assert.equal(mutated.details, null);

  // The model called the registered restore tool, and the answer is the
  // stored original, byte for byte.
  const restore = parsed('TK13_RESTORE ');
  assert.equal(restore.isError, false);
  assert.equal(restore.storedCount, 1);
  assert.equal(restore.matchesStored, true, 'the restore returns the persisted bytes');
  assert.equal(restore.restoredLength, 2954);

  // The session ended cleanly: the store was purged and the backend closed.
  const report = parsed('TK13_REPORT ');
  assert.equal(report.registered, true);
  assert.equal(report.admitted, true);
  assert.equal(report.opened, true);
  assert.equal(report.purged, true);
  assert.equal(report.released, true);
  assert.equal(report.code, null);
  assert.equal(report.agentKind, 'main');
  assert.equal(report.sessionId, session.sessionId);

  // The purge removed the session's originals: only the journal remains.
  const remaining = await readdir(store);
  for (const name of remaining) {
    if (!name.endsWith('.json')) continue;
    const envelope = JSON.parse(await readFile(join(store, name), 'utf8'));
    assert.equal(envelope.kind, 'store-journal', `only the journal survives the purge: ${name}`);
  }
});

test('native Pi child environment redirects every per-user path into its sandbox', async () => {
  const { safeEnv } = await import('../../../scripts/tk13-pi-native-contracts.mjs');
  const root = await mkdtemp(path.join(tmpdir(), 'mco-pi-child-home-'));
  try {
    const env = safeEnv({
      agentDir: path.join(root, 'agent'),
      storeDirectory: path.join(root, 'store'),
      isolationRoot: path.join(root, 'isolated-user'),
      parentEnv: {
        PATH: process.env.PATH,
        HOME: '/productive/home',
        USERPROFILE: 'C:\\Users\\productive',
        APPDATA: 'C:\\Users\\productive\\AppData\\Roaming',
        LOCALAPPDATA: 'C:\\Users\\productive\\AppData\\Local',
        XDG_DATA_HOME: '/productive/data',
      },
    });
    for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME']) {
      if (env[name] !== undefined) assert.match(env[name], /isolated-user/i, `${name} escaped`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
