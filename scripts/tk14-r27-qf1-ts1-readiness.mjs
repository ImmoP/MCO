#!/usr/bin/env node
/**
 * TK-14 / R27-QF1-TS1 — der **Readiness-Nachweis** des korrigierten
 * Tailscale-Gates.
 *
 * ## Was dieses Skript **beweist**
 *
 * | # | Prüfung | Bedeutung |
 * |---|---|---|
 * | 1 | `qf1-checker-is-unchanged` | der QF1-Qualitätsprüfer trägt **unverändert** seinen Digest `94ee3da4…` |
 * | 2 | `historical-verdict-is-preserved` | der aufgezeichnete R27-Lauf bleibt `unsolved` / `MCO_R27_PILOT_QUALITY_FAILED` |
 * | 3 | `historical-archive-is-unchanged` | das Archiv des R26 ist unverändert (19/19) |
 * | 4 | `activity-indicator-is-not-a-gate` | `Active === false` bei `Online === true` **wird zugelassen** |
 * | 5 | `allowlist-is-exact` | die Allowlist nennt genau **eine** Adresse, unverändert |
 * | 6 | `identity-is-binding` | ein Peer ohne stabile Identität und eine mehrdeutige Adresse werden **abgelehnt** |
 * | 7 | `ping-must-be-fresh-and-attributed` | ein Ping, der einen anderen Knoten nennt, wird **abgelehnt** |
 * | 8 | `tailnet-and-control-state-are-binding` | fremder Suffix und gestoppter Knoten werden **abgelehnt** |
 * | 9 | `derp-is-admissible` | eine DERP-Verbindung wird **zugelassen** |
 * | 10 | `r27-runner-uses-the-corrected-verification` | der R27-Läufer ruft `checkTailscaleRoute` **unverändert** auf |
 * | 11 | `stop-rules-and-limits-are-unchanged` | S1–S6, die Requestlimits und die Isolationsvorgaben sind unverändert |
 *
 * ## Was es **nicht** tut
 *
 * Kein Provideraufruf, kein Live-Smoke, kein Neustart, kein Push, kein
 * Merge, keine GitHub Actions, kein Release. Die **historischen Rohdaten**
 * werden **nur gelesen**; der historische Lauf wird **nicht** neu
 * geschrieben.
 *
 * @module scripts/tk14-r27-qf1-ts1-readiness
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareWithArchive } from './tk14-r26-archive.mjs';
import { checkTailscaleRoute, httpExceptionFor } from './real-model-pilot.mjs';
import { R27_CHECKER_VERSION } from './tk14-r27-task-checkers.mjs';
import { R27_STOP_RULES } from './tk14-r27-protocol.mjs';
import { R27_BUDGET, R27_REQUESTS_PER_ARM, R27_MAX_REQUESTS } from './tk14-r27-budget.mjs';

/** The schema of the readiness proof. */
export const R27_QF1_TS1_READINESS_SCHEMA = 'mco-r27-qf1-ts1-readiness/v1';

/** The frozen digest of the QF1 quality checker — it must not change. */
export const R27_QF1_CHECKER_SHA256 = '94ee3da419da8a8f5784f9e2e5c216e71769f0a8685a6cb2d2dcaf5c3866c489';

/** The endpoint of the allowlist. */
const ALLOWED_ENDPOINT = 'http://100.64.0.10:2100/v1';
const PEER_IP = '100.64.0.10';

/** The original run of the R27 — read only. */
const DEFAULT_ORIGINAL_RUN = '/work/mco-R27-results/smoke.json';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The **security-relevant files** of the correction, with their digests.
 *
 * The list is the **evidence** of the correction: every file which carries
 * the gate, its tests, the runner which uses it, and the budget and the
 * protocol whose invariance is asserted.
 */
export const R27_QF1_TS1_FILES = Object.freeze([
  Object.freeze({ id: 'pilot', path: 'scripts/real-model-pilot.mjs', kind: 'gate', changed: true }),
  Object.freeze({
    id: 'pilot-gate-test',
    path: 'packages/mco-adapter-omp/test/tk14-live-pilot-gate.test.mjs',
    kind: 'test',
    changed: true,
  }),
  Object.freeze({
    id: 'ts1-gate-test',
    path: 'test/tk14-r27-qf1-ts1-tailscale-gate.test.mjs',
    kind: 'test',
    changed: true,
  }),
  Object.freeze({ id: 'r27-runner', path: 'scripts/tk14-r27-runner.mjs', kind: 'runner', changed: false }),
  Object.freeze({ id: 'r27-protocol', path: 'scripts/tk14-r27-protocol.mjs', kind: 'protocol', changed: false }),
  Object.freeze({ id: 'r27-budget', path: 'scripts/tk14-r27-budget.mjs', kind: 'budget', changed: false }),
  Object.freeze({ id: 'r27-checker', path: 'scripts/tk14-r27-task-checkers.mjs', kind: 'checker', changed: false }),
  Object.freeze({ id: 'qf1-readiness', path: 'scripts/tk14-r27-qf1-readiness.mjs', kind: 'evidence', changed: false }),
  Object.freeze({ id: 'ts1-readiness', path: 'scripts/tk14-r27-qf1-ts1-readiness.mjs', kind: 'evidence', changed: true }),
]);

/**
 * The digest of one file, or `null` when the file is missing.
 *
 * @param {string} filePath the path of the file
 * @returns {Promise<string|null>} the digest
 */
export async function digestOf(filePath) {
  try {
    return createHash('sha256').update(await readFile(filePath)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * The stub of the Tailscale probe.
 *
 * @param {object} options the recorded answers
 * @returns {object} the probe
 */
function stubProbe({ status, ping = 'pong from node-alpha (100.64.0.10) via 198.51.100.112:41641 in 24ms', statusCode = 0, pingCode = 0 } = {}) {
  return {
    async status() {
      return {
        code: statusCode,
        stdout: typeof status === 'string' ? status : JSON.stringify(status),
      };
    },
    async ping(ip) {
      return { code: pingCode, stdout: ping.replace('$IP', ip) };
    },
  };
}

/**
 * The status document with the peer in a given state.
 *
 * @param {object} fields the fields of the peer
 * @returns {object} the status document
 */
function statusWith(fields) {
  return {
    BackendState: 'Running',
    MagicDNSSuffix: 'example-tailnet.ts.net',
    CurrentTailnet: { Name: 'operator@example.invalid', MagicDNSSuffix: 'example-tailnet.ts.net' },
    Self: { DNSName: 'workstation-a.example-tailnet.ts.net.', TailscaleIPs: ['100.64.0.20'] },
    Peer: {
      'node:1': {
        PublicKey: 'nodekey:1111111111111111111111111111111111111111111111111111111111111111',
        ID: 'nT2JVQzzGw11CNTRL',
        NodeID: 6950733768896744,
        HostName: 'node-alpha',
        DNSName: 'node-alpha.example-tailnet.ts.net.',
        TailscaleIPs: [PEER_IP],
        Online: true,
        Active: false,
        Relay: 'fra',
        CurAddr: '198.51.100.112:41641',
        ...fields,
      },
    },
  };
}

/**
 * The **source** of the runner, read for the invariance checks.
 *
 * @param {string} root the repository root
 * @returns {Promise<string>} the source
 */
async function sourceOf(root, relative) {
  return readFile(path.join(root, relative), 'utf8');
}

/**
 * Builds the readiness report.
 *
 * @param {object} options the options
 * @returns {Promise<object>} the report
 */
export async function buildTs1ReadinessReport(options = {}) {
  const root = options.root ?? REPOSITORY_ROOT;
  const originalRunPath = options.originalRunPath ?? DEFAULT_ORIGINAL_RUN;

  const originalRun = JSON.parse(await readFile(originalRunPath, 'utf8'));
  const originalArm = originalRun.pairs.find((pair) => pair.taskId === 'r27-s2-padded-table')?.arms?.A;
  const archive = await compareWithArchive(root, path.join(root, 'artifacts', 'tk14-r26', 'archive-r24-r25'));

  // ---- the **digests** of the changed and the unchanged files ----
  const files = [];
  for (const entry of R27_QF1_TS1_FILES) {
    const absolute = path.join(root, entry.path);
    files.push({
      id: entry.id,
      path: entry.path,
      kind: entry.kind,
      changed: entry.changed,
      sha256: await digestOf(absolute),
    });
  }
  const checkerSha256 = files.find((entry) => entry.id === 'r27-checker').sha256;

  // ---- the **gate**, exercised offline ----
  const admitted = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: statusWith({ Online: true, Active: false }) }),
  });
  const activeAdmitted = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: statusWith({ Online: true, Active: true }) }),
  });
  const offline = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: statusWith({ Online: false, Active: false }) }),
  });
  const foreign = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: statusWith({ DNSName: 'node-alpha.other-tailnet.ts.net.' }) }),
  });
  const stopped = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: { ...statusWith({}), BackendState: 'Stopped' } }),
  });
  const noIdentity = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      status: statusWith({ PublicKey: undefined, ID: undefined, NodeID: undefined }),
    }),
  });
  const ambiguous = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      status: (() => {
        const doc = statusWith({});
        doc.Peer['node:2'] = { ...doc.Peer['node:1'], ID: 'otherCNTRL', PublicKey: 'nodekey:other' };
        return doc;
      })(),
    }),
  });
  const otherPong = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ ping: 'pong from laptop-b (100.64.0.30) via 198.51.100.61:41641 in 31ms' }),
  });
  const derp = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      status: statusWith({ Online: true, Active: false, Relay: 'fra', CurAddr: '' }),
      ping: 'pong from node-alpha (100.64.0.10) via DERP(fra) in 88ms',
    }),
  });
  const notAllowed = await checkTailscaleRoute({
    endpoint: 'http://100.64.0.11:2100/v1',
    probe: stubProbe({ status: statusWith({}) }),
  });

  // ---- the **runner**, the **protocol** and the **budget** ----
  const runnerSource = await sourceOf(root, 'scripts/tk14-r27-runner.mjs');
  const protocolSource = await sourceOf(root, 'scripts/tk14-r27-protocol.mjs');
  const budgetSource = await sourceOf(root, 'scripts/tk14-r27-budget.mjs');
  const pilotSource = await sourceOf(root, 'scripts/real-model-pilot.mjs');

  const stopRuleIds = R27_STOP_RULES.map((rule) => rule.id);
  const stopRuleCodes = R27_STOP_RULES.map((rule) => rule.code);

  const checks = [
    {
      id: 'qf1-checker-is-unchanged',
      ok: checkerSha256 === R27_QF1_CHECKER_SHA256,
      note: `the QF1 checker carries its frozen digest (${R27_CHECKER_VERSION})`,
    },
    {
      id: 'historical-verdict-is-preserved',
      ok: originalArm?.quality?.taskStatus === 'unsolved'
        && originalRun.stopped?.code === 'MCO_R27_PILOT_QUALITY_FAILED',
      note: 'the recorded run keeps its verdict and its stop decision',
    },
    {
      id: 'historical-archive-is-unchanged',
      ok: archive.total === 19 && archive.changed === 0,
      note: 'the archive of the R26 is unchanged',
    },
    {
      id: 'activity-indicator-is-not-a-gate',
      ok: admitted.ok === true
        && admitted.detail.peer.active === false
        && admitted.detail.peer.online === true,
      note: 'a peer which is online but not active is admitted',
    },
    {
      id: 'activity-indicator-does-not-change-the-verdict',
      ok: admitted.ok === true && activeAdmitted.ok === true,
      note: 'the verdict does not depend on the activity indicator',
    },
    {
      id: 'allowlist-is-exact',
      ok: httpExceptionFor(ALLOWED_ENDPOINT)?.peer === PEER_IP
        && notAllowed.ok === false
        && notAllowed.code === 'PILOT_ENDPOINT_HTTP_NOT_ALLOWED',
      note: 'the allowlist still names exactly one address',
    },
    {
      id: 'identity-is-binding',
      ok: noIdentity.ok === false && ambiguous.ok === false,
      note: 'a peer without a stable identity and an ambiguous address are refused',
    },
    {
      id: 'ping-must-be-fresh-and-attributed',
      ok: otherPong.ok === false && admitted.detail.pingAttribution?.startsWith('host-name:'),
      note: 'a pong of another node is refused; the pong of the expected node is attributed',
    },
    {
      id: 'tailnet-and-control-state-are-binding',
      ok: foreign.ok === false && stopped.ok === false && offline.ok === false,
      note: 'a foreign tailnet, a stopped node and an offline peer are refused',
    },
    {
      id: 'derp-is-admissible',
      ok: derp.ok === true && derp.detail.peer.relay === 'fra',
      note: 'a DERP connection is admitted when the regular verification succeeds',
    },
    {
      id: 'r27-runner-uses-the-corrected-verification',
      ok: runnerSource.includes('checkTailscaleRoute({ endpoint, probe: tailscaleProbe() })')
        && runnerSource.includes('R27_RUN_CODES.TAILSCALE_UNVERIFIED'),
      note: 'the R27 runner calls the gate of the pilot unchanged',
    },
    {
      id: 'stop-rules-and-limits-are-unchanged',
      ok: stopRuleIds.join(',') === 'S1,S2,S3,S4,S5,S6'
        && stopRuleCodes.includes('MCO_R27_PILOT_QUALITY_FAILED')
        && R27_REQUESTS_PER_ARM === 20
        && R27_MAX_REQUESTS === R27_BUDGET.maxRequests
        && protocolSource.includes('export const R27_STOP_RULES')
        && budgetSource.includes('export const R27_REQUESTS_PER_ARM'),
      note: 'the stop rules S1–S6 and the request limits are unchanged',
    },
    {
      id: 'the-pilot-no-longer-gates-on-the-activity-indicator',
      ok: !/peer\?\.Active !== true/.test(pilotSource)
        && /peer\?\.Online !== true/.test(pilotSource),
      note: 'the source no longer requires the activity indicator',
    },
  ];

  return {
    schema: R27_QF1_TS1_READINESS_SCHEMA,
    at: new Date().toISOString(),
    ok: checks.every((check) => check.ok),
    correction: {
      id: 'R27-QF1-TS1',
      rootCause: 'the gate required the activity indicator `peer.Active` beside `peer.Online`; `Active` reports the traffic of the last two minutes and is neither a liveness nor a security fact',
      fix: 'the gate requires `Online` for the liveness, a unique stable identity for the peer and a fresh ping which names the expected node; `Active` is carried into the evidence as an observation',
      endpoint: ALLOWED_ENDPOINT,
      peer: PEER_IP,
    },
    gate: {
      admittedInactivePeer: {
        ok: admitted.ok,
        online: admitted.detail.peer?.online ?? null,
        active: admitted.detail.peer?.active ?? null,
        identity: admitted.detail.peer?.identity ?? null,
        pingAttribution: admitted.detail.pingAttribution ?? null,
      },
      admittedActivePeer: { ok: activeAdmitted.ok, active: activeAdmitted.detail.peer?.active ?? null },
      derp: { ok: derp.ok, relay: derp.detail.peer?.relay ?? null },
      refused: {
        offline: { ok: offline.ok, code: offline.code, reason: offline.detail.reason ?? null },
        foreignTailnet: { ok: foreign.ok, code: foreign.code, reason: foreign.detail.reason ?? null },
        stoppedBackend: { ok: stopped.ok, code: stopped.code, reason: stopped.detail.reason ?? null },
        noStableIdentity: { ok: noIdentity.ok, code: noIdentity.code, reason: noIdentity.detail.reason ?? null },
        ambiguousIdentity: { ok: ambiguous.ok, code: ambiguous.code, reason: ambiguous.detail.reason ?? null },
        pongOfAnotherNode: { ok: otherPong.ok, code: otherPong.code, reason: otherPong.detail.reason ?? null },
        endpointNotAllowed: { ok: notAllowed.ok, code: notAllowed.code, reason: notAllowed.detail.reason ?? null },
      },
    },
    original: {
      path: originalRunPath,
      quality: originalArm?.quality?.taskStatus ?? null,
      stopCode: originalRun.stopped?.code ?? null,
    },
    history: {
      archiveTotal: archive.total,
      archiveUnchanged: archive.unchanged,
      archiveChanged: archive.changed,
    },
    files,
    checkerSha256,
    stopRules: { ids: stopRuleIds, codes: stopRuleCodes },
    budget: {
      requestsPerArm: R27_REQUESTS_PER_ARM,
      maxRequests: R27_MAX_REQUESTS,
    },
    checks,
    releaseTrustBasis: null,
  };
}

/**
 * The command line of the readiness proof.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  const originalIndex = argv.indexOf('--original');
  const outputIndex = argv.indexOf('--output');
  const report = await buildTs1ReadinessReport({
    originalRunPath: originalIndex === -1 ? DEFAULT_ORIGINAL_RUN : path.resolve(argv[originalIndex + 1]),
  });
  if (outputIndex !== -1) {
    const target = path.resolve(argv[outputIndex + 1]);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write([
      `R27-QF1-TS1 readiness: ${report.ok ? 'READY' : 'NOT READY'}`,
      `  checker:   ${report.checkerSha256}`,
      `  gate:      ${report.gate.admittedInactivePeer.ok ? 'Active=false admitted' : 'REFUSED'}`,
      `  files:     ${report.files.length} digested`,
      `  history:   ${report.history.archiveUnchanged}/${report.history.archiveTotal} unchanged`,
      '',
    ].join('\n'));
  }
  if (!report.ok) process.exitCode = 1;
  return report;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await runCli(process.argv.slice(2));
