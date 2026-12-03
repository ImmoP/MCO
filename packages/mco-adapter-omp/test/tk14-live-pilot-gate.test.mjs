/**
 * The **live gate of the pilot**: the HTTP allowlist, the active Tailscale
 * check, the single-pair scope, the listing task and the measurement of
 * the provider's usage.
 *
 * Sources: `docs/planning/external-approvals.md` (the E3 release of
 * 2026-11-15 and its restriction to the gateway `http://100.64.0.10:2100/v1`),
 * `docs/development/e3-live-ab-run.md` (the run), `scripts/e3-preflight.mjs`
 * (the listing task which the offline A/B proof measured) and
 * `docs/research/01-environment.md §2.1` (the provider configuration).
 *
 * **No test in this file calls a provider.** The Tailscale probe is
 * replaced by a stub, so the gate is proven without a network and
 * without a tailnet.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  HTTP_ENDPOINT_EXCEPTIONS,
  PILOT_CODES,
  PILOT_PROVIDER_KEY_VARIABLE,
  checkPreconditions,
  checkTailscaleRoute,
  countTurns,
  dryRun,
  effectivenessReport,
  httpExceptionFor,
  parseSessionUsage,
  pilotArmArgs,
  sessionIdOf,
  syntheticTask,
  tokenStructure,
  writeProviderConfig,
} from '../../../scripts/real-model-pilot.mjs';

/* ===================================================================== *
 * The stub of the Tailscale probe.
 * ===================================================================== */

const ALLOWED_ENDPOINT = 'http://100.64.0.10:2100/v1';

/** The directory of this test file; the fixtures are found from here. */
const here = path.dirname(fileURLToPath(import.meta.url));

const STATUS = {
  BackendState: 'Running',
  MagicDNSSuffix: 'example-tailnet.ts.net',
  CurrentTailnet: { Name: 'owner@example.com', MagicDNSSuffix: 'example-tailnet.ts.net' },
  Self: { DNSName: 'desktop.example-tailnet.ts.net.', TailscaleIPs: ['100.64.0.20'] },
  Peer: {
    'node:1': {
      // The **stable identity** of the peer: the node key, the stable
      // node id and the numeric node id. The gate binds a fresh ping to
      // the node through one of them — the address alone identifies a
      // node only as long as it is the sole carrier of it.
      PublicKey: 'nodekey:1111111111111111111111111111111111111111111111111111111111111111',
      ID: 'nT2JVQzzGw11CNTRL',
      NodeID: 6950733768896744,
      HostName: 'node-alpha',
      DNSName: 'node-alpha.example-tailnet.ts.net.',
      TailscaleIPs: ['100.64.0.10'],
      Online: true,
      // The **activity indicator**: „in den letzten zwei Minuten ging ein
      // Paket an diesen Peer". It is reported, never gated upon.
      Active: true,
      Relay: 'fra',
      CurAddr: '198.51.100.112:41641',
    },
  },
};

function stubProbe({ status = STATUS, ping = null, statusCode = 0 } = {}) {
  return {
    async status() {
      return {
        code: statusCode,
        stdout: typeof status === 'string' ? status : JSON.stringify(status),
      };
    },
    async ping(ip) {
      return {
        code: 0,
        stdout: ping ?? `pong from node-alpha (${ip}) via 198.51.100.112:41641 in 24ms`,
      };
    },
  };
}

/* ===================================================================== *
 * The endpoint allowlist.
 * ===================================================================== */

test('the allowlist names exactly one endpoint, and it is the released gateway', () => {
  assert.equal(HTTP_ENDPOINT_EXCEPTIONS.length, 1);
  assert.equal(HTTP_ENDPOINT_EXCEPTIONS[0].endpoint, ALLOWED_ENDPOINT);
  assert.equal(HTTP_ENDPOINT_EXCEPTIONS[0].peer, '100.64.0.10');
});

test('POSITIV: the released endpoint is on the allowlist', () => {
  const exception = httpExceptionFor(ALLOWED_ENDPOINT);
  assert.notEqual(exception, null);
  assert.equal(exception.endpoint, ALLOWED_ENDPOINT);
  assert.equal(exception.peer, '100.64.0.10');
});

test('NEGATIV: another host, another port and another path are not on the allowlist', () => {
  const rejected = [
    'http://100.64.0.11:2100/v1',
    'http://100.64.0.10:2101/v1',
    'http://100.64.0.10:2100/v2',
    'http://100.64.0.10:2100',
    'http://100.64.0.10:2100/v1/',
    'https://100.64.0.10:2100/v1',
    'http://localhost:2100/v1',
    'http://127.0.0.1:2100/v1',
  ];
  for (const endpoint of rejected) {
    assert.equal(httpExceptionFor(endpoint), null, `${endpoint} is not the released gateway`);
  }
});

test('the preconditions admit the released endpoint and refuse every other plain HTTP address', () => {
  const common = {
    mode: 'live',
    e3Approval: 'token',
    humanE3Approved: true,
    maxRequests: 20,
    ompExe: 'C:/omp.exe',
    model: 'manifest/openai/gpt-5.6-terra-subscription',
  };
  const allowed = checkPreconditions({ ...common, endpoint: ALLOWED_ENDPOINT });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.detail.httpException.endpoint, ALLOWED_ENDPOINT);
  // The exception is **not** a free pass: the Tailscale check has still
  // to run, and it has not run yet.
  assert.equal(allowed.detail.httpException.verified, false);

  const refused = checkPreconditions({ ...common, endpoint: 'http://100.64.0.11:2100/v1' });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, PILOT_CODES.ENDPOINT_NOT_HTTPS);
});

test('an https endpoint needs no exception and no Tailscale proof', () => {
  const checked = checkPreconditions({
    mode: 'live',
    e3Approval: 'token',
    humanE3Approved: true,
    maxRequests: 20,
    ompExe: 'C:/omp.exe',
    model: 'manifest/openai/gpt-5.6-terra-subscription',
    endpoint: 'https://provider.example/v1',
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.detail.httpException, undefined);
});

/* ===================================================================== *
 * The active Tailscale check.
 * ===================================================================== */

test('POSITIV: the peer of the tailnet answers over Tailscale', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe(),
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.code, null);
  assert.equal(checked.detail.peer.hostName, 'node-alpha');
  assert.equal(checked.detail.peer.active, true);
  assert.match(checked.detail.ping, /pong from node-alpha/);
});

test('POSITIV: a peer which is online but not active answers over Tailscale', async () => {
  // `Active` reports the **traffic of the last two minutes** — it is not
  // a liveness and not a security fact. A peer which is online and
  // answers must not be refused because of it.
  const inactive = {
    ...STATUS,
    Peer: {
      'node:1': {
        ...STATUS.Peer['node:1'],
        Online: true,
        Active: false,
      },
    },
  };
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: inactive }),
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.code, null);
  assert.equal(checked.detail.peer.online, true);
  // The activity indicator is **reported** as an observation.
  assert.equal(checked.detail.peer.active, false);
  assert.match(checked.detail.ping, /pong from node-alpha/);
});

test('NEGATIV: a peer which is not a member of this tailnet is refused', async () => {
  const foreign = {
    ...STATUS,
    Peer: {
      'node:1': {
        ...STATUS.Peer['node:1'],
        DNSName: 'node-alpha.other-tailnet.ts.net.',
      },
    },
  };
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: foreign }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('NEGATIV: an unknown peer is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: { ...STATUS, Peer: {} } }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('NEGATIV: an offline peer is refused', async () => {
  const offline = {
    ...STATUS,
    Peer: {
      'node:1': { ...STATUS.Peer['node:1'], Online: false, Active: false },
    },
  };
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: offline }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('NEGATIV: a peer which does not answer the ping is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ ping: 'no route to host' }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('NEGATIV: an unreadable status and a disconnected node are refused', async () => {
  const unreadable = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: 'not json' }),
  });
  assert.equal(unreadable.ok, false);
  assert.equal(unreadable.code, PILOT_CODES.TAILSCALE_UNVERIFIED);

  const disconnected = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: { ...STATUS, BackendState: 'Stopped' } }),
  });
  assert.equal(disconnected.ok, false);
  assert.equal(disconnected.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('NEGATIV: an endpoint which is not on the allowlist never reaches the Tailscale check', async () => {
  let asked = false;
  const checked = await checkTailscaleRoute({
    endpoint: 'http://100.64.0.11:2100/v1',
    probe: {
      async status() { asked = true; return { code: 0, stdout: '{}' }; },
      async ping() { asked = true; return { code: 0, stdout: 'pong' }; },
    },
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.ENDPOINT_HTTP_NOT_ALLOWED);
  assert.equal(asked, false);
});

/* ===================================================================== *
 * The single-pair scope and the listing task.
 * ===================================================================== */

test('one pair is a legal scope: the dry run reports exactly one task', async () => {
  const report = await dryRun({ taskCount: 1 });
  assert.equal(report.taskCount, 1);
  assert.equal(report.tasks.length, 1);
});

test('the task is the tested listing: long enough to be classified, and decidable', () => {
  const task = syntheticTask(0);
  assert.ok(
    task.content.length >= 1024,
    'the listing is longer than the 1024 characters the adapter needs',
  );
  assert.match(task.content, /Listing of add100\.ts:/);
  assert.match(task.content, /export function add100\(/);
  assert.match(task.content, /\(a \+ b\) \* 1;/);
  assert.equal(task.expectedMultiplier, 2);
  assert.equal(task.prompt, 'Read add100.ts. Then change the multiplier to 2 and explain the change in one sentence.');
});

test('the arms differ in the extension only — and the restore check names the tool', () => {
  const common = { model: 'manifest/openai/gpt-5.6-terra-subscription', task: 'x' };
  const bypass = pilotArmArgs({ ...common, arm: 'bypass' });
  const mco = pilotArmArgs({ ...common, arm: 'mco', extensionPath: 'C:/tmp/extension.ts' });
  const strip = (args) => args.filter((arg) => !arg.startsWith('--extension='));
  assert.deepEqual(strip(bypass), strip(mco));
  assert.equal(bypass.some((arg) => arg.startsWith('--extension=')), false);
  assert.equal(mco.some((arg) => arg.startsWith('--extension=')), true);
  assert.equal(bypass.includes('--no-skills'), true);
  assert.equal(bypass.includes('--tools=bash'), true);
});

test('the restore check resumes the session and names the restore tool', () => {
  const args = pilotArmArgs({
    arm: 'mco',
    model: 'manifest/openai/gpt-5.6-terra-subscription',
    task: 'Call mco_restore_original with the reference [mco-ref:…].',
    extensionPath: 'C:/tmp/extension.ts',
    tools: 'bash,mco_restore_original',
    resume: '0f0f0f00-0000-4000-8000-dbdb92a4a82c',
  });
  assert.equal(args.includes('--tools=bash,mco_restore_original'), true);
  assert.equal(args.includes('--resume=0f0f0f00-0000-4000-8000-dbdb92a4a82c'), true);
  // The option belongs before the print prompt: everything after it is
  // the prompt's own text.
  assert.ok(args.indexOf('--resume=0f0f0f00-0000-4000-8000-dbdb92a4a82c') < args.indexOf('-p'));
});

/* ===================================================================== *
 * The isolated provider configuration.
 * ===================================================================== */

test('the isolated configuration names one provider and one model, and the key by name only', async () => {
  const agentDir = await mkdtemp(path.join(tmpdir(), 'mco-pilot-config-'));
  const written = await writeProviderConfig({
    agentDir,
    endpoint: ALLOWED_ENDPOINT,
    model: 'manifest/openai/gpt-5.6-terra-subscription',
    apiKeyEnvName: PILOT_PROVIDER_KEY_VARIABLE,
  });
  assert.equal(written.provider, 'manifest');
  assert.equal(written.model, 'openai/gpt-5.6-terra-subscription');
  const models = await readFile(path.join(agentDir, 'models.yml'), 'utf8');
  assert.match(models, /baseUrl: http:\/\/100\.64\.0\.10:2100\/v1/);
  assert.match(models, /apiKey: MANIFEST_API_KEY/);
  assert.equal(models.includes('- id: auto'), false);
  assert.equal((models.match(/^      - id:/gm) ?? []).length, 1);
});

/* ===================================================================== *
 * The measurement of the provider's usage.
 * ===================================================================== */

const SESSION = [
  JSON.stringify({
    type: 'session',
    version: 3,
    id: '0f0f0f00-0000-4000-8000-dbdb92a4a82c',
    timestamp: '2026-11-15T00:00:00.000Z',
  }),
  JSON.stringify({
    type: 'message',
    id: 'm1',
    message: {
      role: 'assistant',
      usage: { input: 11058, output: 150, cacheRead: 0, cacheWrite: 0, totalTokens: 11208 },
    },
  }),
  JSON.stringify({
    type: 'message',
    id: 'm2',
    message: {
      role: 'assistant',
      usage: { input: 2082, output: 205, cacheRead: 11008, cacheWrite: 0, totalTokens: 13295 },
    },
  }),
  JSON.stringify({
    type: 'model_usage',
    id: 'u1',
    purpose: 'title',
    usage: { input: 657, output: 165, cacheRead: 0, cacheWrite: 0, totalTokens: 822 },
  }),
].join('\n');

test('the usage of an arm is read from the session: the turns and the auxiliary calls apart', () => {
  const usage = parseSessionUsage([SESSION]);
  assert.equal(usage.turns.length, 2);
  assert.equal(usage.auxiliary.length, 1);
  assert.equal(usage.auxiliary[0].purpose, 'title');
  assert.equal(usage.turns[1].inputTokens, 2082);
  assert.equal(usage.turns[1].cacheReadTokens, 11008);
});

test('the turns and the auxiliary calls are counted apart', () => {
  const counted = countTurns([SESSION]);
  assert.equal(counted.agentTurns, 2);
  assert.equal(counted.auxiliaryCalls, 1);
  assert.equal(counted.providerRequests, 3);
});

test('the token structure answers whether the cache stands beside the input', () => {
  const structure = tokenStructure(parseSessionUsage([SESSION]).turns);
  assert.equal(structure.inputTokens, 13140);
  assert.equal(structure.outputTokens, 355);
  assert.equal(structure.cacheReadTokens, 11008);
  assert.equal(structure.providerTotalTokens, 24503);
  assert.equal(structure.sumWithCache, 24503);
  assert.equal(structure.cacheIncludedInInput, false);
});

test('the session id is read from the session record', () => {
  assert.equal(sessionIdOf([SESSION]), '0f0f0f00-0000-4000-8000-dbdb92a4a82c');
  assert.equal(sessionIdOf(['nothing here']), null);
});

test('the compression effectiveness is reported beside the metric, never inside it', () => {
  const transcript = readFileSync(
    path.join(here, '../../../fixtures/tk14/e3-mco-arm-session.jsonl'), 'utf8',
  );
  const report = effectivenessReport([transcript]);
  assert.ok(report, 'the diagnostic is produced from the session');
  assert.equal(report.compressedResults, 1, 'one compressed tool result');
  assert.equal(report.repeatAccesses, 5, 'five repeated accesses of the original');
  assert.equal(report.restoreCalls, 6, 'six restore attempts');
  assert.equal(report.successfulRestores, 0, 'none of them succeeded');
  assert.equal(report.compressionUnused, true, 'the compression was applied and never used');
  // The diagnostic carries **no** token figure: it never reduces the
  // end-to-end metric, and it never counts a saving.
  assert.equal(
    Object.keys(report).some((key) => /token|saving|delta/i.test(key)),
    false,
    'the diagnostic reports no token figure at all',
  );
});

test('a session without tool calls produces no diagnostic', () => {
  assert.equal(effectivenessReport(['nothing here']), null);
});
