#!/usr/bin/env node
/**
 * TK-14 / R27-QF1-TS1 — die Regressionstests des **korrigierten
 * Tailscale-Gates**.
 *
 * ## Was diese Datei beweist
 *
 * | # | Behauptung | Test |
 * |---|---|---|
 * | **A** | `Active === false` bei `Online === true` ist **kein** Ablehnungsgrund | der Peer `node-alpha` meldet `Online: true, Active: false` und antwortet auf den Ping — der Lauf wird **zugelassen** |
 * | **B** | die **Aktivitätsverwechslung** ist die einzige geänderte Bedingung | `Active: true` bei `Online: true` wird **genauso** zugelassen |
 * | **C** | die Allowlist bleibt **exakt** | ein fremder Endpunkt erreicht die Sonde **nicht** |
 * | **D** | die **Identität** des erwarteten Peers bleibt zwingend | ein Peer ohne stabile Identität wird abgelehnt; zwei Peers mit derselben Adresse werden abgelehnt |
 * | **E** | der Ping muss **frisch** sein und **dem erwarteten Peer** zugeordnet sein | ein Ping, der einen **anderen** Knoten nennt, wird abgelehnt; ein Ping ohne Antwort ebenso |
 * | **F** | der **Tailnet-** und der **Kontrollzustand** bleiben zwingend | ein fremder Suffix und ein gestoppter Knoten werden abgelehnt |
 * | **G** | eine **DERP**-Verbindung ist zulässig | der Peer über einen DERP-Relay wird zugelassen |
 *
 * ## Die Ursache der Korrektur
 *
 * `peer.Active` ist **kein** Sicherheits-, sondern ein **Verkehrsfrische**-
 * Feld: Tailscale beschreibt es selbst als *„whether the node was recently
 * active … there was some packet sent to this peer in the past two
 * minutes"*. `peer.Online` ist das Feld der **Controlplane**: der Knoten
 * ist verbunden. Das Gate verlangte **beide** und lehnte damit einen Peer
 * ab, der nachweislich antwortete.
 *
 * **Kein Test in dieser Datei ruft einen Provider** und **keiner startet
 * einen Live-Smoke**: die Tailscale-Sonde ist ein Stub, die Pfade sind
 * temporär.
 *
 * @module test/tk14-r27-qf1-ts1-tailscale-gate
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HTTP_ENDPOINT_EXCEPTIONS,
  PILOT_CODES,
  checkTailscaleRoute,
  httpExceptionFor,
  peerIdentityOf,
  pingAttributionOf,
} from '../scripts/real-model-pilot.mjs';

/* ===================================================================== *
 * The stub of the Tailscale probe.
 * ===================================================================== */

const ALLOWED_ENDPOINT = 'http://100.64.0.10:2100/v1';
const PEER_IP = '100.64.0.10';

/**
 * A status document which mirrors the shape of a **real** one.
 *
 * The peer carries a stable identity (`PublicKey`, `ID`, `NodeID`), a
 * host name, a DNS name of the tailnet and the two independent flags
 * `Online` and `Active`.
 */
const STATUS = {
  BackendState: 'Running',
  MagicDNSSuffix: 'example-tailnet.ts.net',
  CurrentTailnet: {
    Name: 'operator@example.invalid',
    MagicDNSSuffix: 'example-tailnet.ts.net',
  },
  Self: {
    DNSName: 'workstation-a.example-tailnet.ts.net.',
    TailscaleIPs: ['100.64.0.20'],
  },
  Peer: {
    'nodekey:1111111111111111111111111111111111111111111111111111111111111111': {
      ID: 'nT2JVQzzGw11CNTRL',
      NodeID: 6950733768896744,
      PublicKey: 'nodekey:1111111111111111111111111111111111111111111111111111111111111111',
      HostName: 'node-alpha',
      DNSName: 'node-alpha.example-tailnet.ts.net.',
      TailscaleIPs: [PEER_IP, 'fd7a:115c:a1e0::ec28:815'],
      Online: true,
      Active: true,
      Relay: 'fra',
      CurAddr: '198.51.100.112:41641',
    },
  },
};

/**
 * The stub of the probe.
 *
 * @param {object} options the recorded answers
 * @returns {object} the probe
 */
function stubProbe({
  status = STATUS,
  ping = null,
  statusCode = 0,
  pingCode = 0,
} = {}) {
  return {
    async status() {
      return {
        code: statusCode,
        stdout: typeof status === 'string' ? status : JSON.stringify(status),
      };
    },
    async ping(ip) {
      return {
        code: pingCode,
        stdout: ping ?? `pong from node-alpha (${ip}) via 198.51.100.112:41641 in 24ms`,
      };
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
  const peer = STATUS.Peer[Object.keys(STATUS.Peer)[0]];
  return {
    ...STATUS,
    Peer: { [Object.keys(STATUS.Peer)[0]]: { ...peer, ...fields } },
  };
}

/* ===================================================================== *
 * A — the corrected condition.
 * ===================================================================== */

test('QF1-TS1/A: the peer is admitted when it is online but not active', async () => {
  // The **reported** case: `Online: true`, `Active: false`, the ping
  // answers. The gate must not refuse because of the activity indicator.
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: statusWith({ Online: true, Active: false }) }),
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.code, null);
  assert.equal(checked.detail.peer.online, true);
  // The activity indicator is **reported** as an observation, never
  // silently dropped and never used as a gate.
  assert.equal(checked.detail.peer.active, false);
});

test('QF1-TS1/A: the peer is admitted when it is online and active', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: statusWith({ Online: true, Active: true }) }),
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.detail.peer.active, true);
});

test('QF1-TS1/A: the peer carries its identity and the attribution of the ping', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: statusWith({ Online: true, Active: false }) }),
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.detail.peer.identity.kind, 'nodeKey');
  assert.match(checked.detail.pingAttribution, /^host-name:nodeKey$/);
  assert.match(checked.detail.ping, /pong from node-alpha \(100\.64\.0\.10\)/);
});

/* ===================================================================== *
 * B — the activity indicator is not a security fact.
 * ===================================================================== */

test('QF1-TS1/B: the activity indicator does not change the verdict', async () => {
  const verdicts = [];
  for (const active of [true, false]) {
    const checked = await checkTailscaleRoute({
      endpoint: ALLOWED_ENDPOINT,
      probe: stubProbe({ status: statusWith({ Online: true, Active: active }) }),
    });
    verdicts.push(checked.ok);
  }
  assert.deepEqual(verdicts, [true, true]);
});

test('QF1-TS1/B: the helper reads the activity indicator as an observation', () => {
  const identity = peerIdentityOf(STATUS.Peer[Object.keys(STATUS.Peer)[0]]);
  assert.deepEqual(identity, {
    kind: 'nodeKey',
    value: 'nodekey:1111111111111111111111111111111111111111111111111111111111111111',
  });
  assert.equal(peerIdentityOf({}), null);
});

/* ===================================================================== *
 * C — the allowlist stays exact.
 * ===================================================================== */

test('QF1-TS1/C: the allowlist still names exactly one endpoint', () => {
  assert.equal(HTTP_ENDPOINT_EXCEPTIONS.length, 1);
  assert.equal(HTTP_ENDPOINT_EXCEPTIONS[0].endpoint, ALLOWED_ENDPOINT);
  assert.equal(HTTP_ENDPOINT_EXCEPTIONS[0].peer, PEER_IP);
  assert.equal(httpExceptionFor('http://100.64.0.11:2100/v1'), null);
  assert.equal(httpExceptionFor('http://100.64.0.10:2101/v1'), null);
  assert.equal(httpExceptionFor('http://100.64.0.10:2100/v2'), null);
});

test('QF1-TS1/C: an endpoint off the allowlist never reaches the probe', async () => {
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
 * D — the identity of the peer stays binding.
 * ===================================================================== */

test('QF1-TS1/D: an offline peer is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: statusWith({ Online: false, Active: false }) }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
  assert.match(checked.detail.reason, /offline/);
});

test('QF1-TS1/D: an unknown peer is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: { ...STATUS, Peer: {} } }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('QF1-TS1/D: a peer without a stable identity is refused', async () => {
  const peer = { ...STATUS.Peer[Object.keys(STATUS.Peer)[0]] };
  delete peer.PublicKey;
  delete peer.ID;
  delete peer.NodeID;
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      status: { ...STATUS, Peer: { 'node:1': peer } },
    }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
  assert.match(checked.detail.reason, /stable identity/);
});

test('QF1-TS1/D: two nodes with the same address are refused', async () => {
  const peer = STATUS.Peer[Object.keys(STATUS.Peer)[0]];
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      status: {
        ...STATUS,
        Peer: {
          'node:1': peer,
          'node:2': { ...peer, ID: 'otherCNTRL', PublicKey: 'nodekey:other' },
        },
      },
    }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
  assert.match(checked.detail.reason, /ambiguous/);
});

/* ===================================================================== *
 * E — the ping stays fresh and attributed.
 * ===================================================================== */

test('QF1-TS1/E: a peer which does not answer the ping is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ ping: 'no route to host' }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('QF1-TS1/E: a failed ping exit code is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      ping: 'pong from node-alpha (100.64.0.10) via 198.51.100.112:41641 in 24ms',
      pingCode: 1,
    }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('QF1-TS1/E: a pong of another node is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      ping: 'pong from laptop-b (100.64.0.30) via 198.51.100.61:41641 in 31ms',
    }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('QF1-TS1/E: the attribution helper refuses a pong of another node', () => {
  const peer = STATUS.Peer[Object.keys(STATUS.Peer)[0]];
  const identity = peerIdentityOf(peer);
  assert.equal(
    pingAttributionOf(
      { code: 0, stdout: 'pong from laptop-b (100.64.0.30) via 1.2.3.4:41641 in 31ms' },
      PEER_IP,
      peer,
      identity,
    ),
    null,
  );
  assert.equal(pingAttributionOf({ code: 1, stdout: 'pong from node-alpha' }, PEER_IP, peer, identity), null);
  assert.equal(pingAttributionOf({ code: 0, stdout: 'no reply' }, PEER_IP, peer, identity), null);
  assert.notEqual(
    pingAttributionOf(
      { code: 0, stdout: 'pong from node-alpha (100.64.0.10) via 198.51.100.112:41641 in 24ms' },
      PEER_IP,
      peer,
      identity,
    ),
    null,
  );
});

/* ===================================================================== *
 * F — the tailnet and the control state stay binding.
 * ===================================================================== */

test('QF1-TS1/F: a peer of a foreign tailnet is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      status: statusWith({ DNSName: 'node-alpha.other-tailnet.ts.net.' }),
    }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
  assert.match(checked.detail.reason, /tailnet/);
});

test('QF1-TS1/F: a disconnected local node is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: { ...STATUS, BackendState: 'Stopped' } }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('QF1-TS1/F: an unreadable status is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ status: 'not json' }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

test('QF1-TS1/F: a status which cannot be read is refused', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({ statusCode: 1 }),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.TAILSCALE_UNVERIFIED);
});

/* ===================================================================== *
 * G — a DERP connection is admissible.
 * ===================================================================== */

test('QF1-TS1/G: a peer over a DERP relay is admitted', async () => {
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: stubProbe({
      status: statusWith({ Online: true, Active: false, Relay: 'fra', CurAddr: '' }),
      ping: 'pong from node-alpha (100.64.0.10) via DERP(fra) in 88ms',
    }),
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.detail.peer.relay, 'fra');
  assert.match(checked.detail.ping, /DERP\(fra\)/);
});

/* ===================================================================== *
 * The order of the checks.
 * ===================================================================== */

test('QF1-TS1: the identity is checked before the ping', async () => {
  let pinged = false;
  const peer = { ...STATUS.Peer[Object.keys(STATUS.Peer)[0]] };
  delete peer.PublicKey;
  delete peer.ID;
  delete peer.NodeID;
  const checked = await checkTailscaleRoute({
    endpoint: ALLOWED_ENDPOINT,
    probe: {
      async status() {
        return { code: 0, stdout: JSON.stringify({ ...STATUS, Peer: { 'node:1': peer } }) };
      },
      async ping() { pinged = true; return { code: 0, stdout: 'pong from node-alpha' }; },
    },
  });
  assert.equal(checked.ok, false);
  // A peer which cannot be attributed is refused **before** a ping is
  // sent: the gate never asks the network about a node it could not name.
  assert.equal(pinged, false);
});

/* ===================================================================== *
 * The readiness proof.
 * ===================================================================== */

test('QF1-TS1: the readiness proof records the correction and preserves the history', async () => {
  const {
    buildTs1ReadinessReport,
    R27_QF1_CHECKER_SHA256,
    R27_QF1_TS1_FILES,
  } = await import('../scripts/tk14-r27-qf1-ts1-readiness.mjs');
  const report = await buildTs1ReadinessReport();
  assert.equal(report.ok, true, JSON.stringify(report.checks, null, 2));
  // The **QF1 checker** keeps its frozen digest: the correction of the
  // gate does not touch the quality checker.
  assert.equal(report.checkerSha256, R27_QF1_CHECKER_SHA256);
  // The **historical** verdict and the stop decision are preserved.
  assert.equal(report.original.quality, 'unsolved');
  assert.equal(report.original.stopCode, 'MCO_R27_PILOT_QUALITY_FAILED');
  assert.equal(report.history.archiveChanged, 0);
  // Every **security-relevant** file carries a digest.
  assert.equal(report.files.length, R27_QF1_TS1_FILES.length);
  for (const file of report.files) {
    assert.match(file.sha256 ?? '', /^[0-9a-f]{64}$/, `${file.path} carries a digest`);
  }
  assert.equal(report.releaseTrustBasis, null);
});

test('QF1-TS1: the readiness proof asserts the stop rules and the request limits', async () => {
  const { buildTs1ReadinessReport } = await import('../scripts/tk14-r27-qf1-ts1-readiness.mjs');
  const report = await buildTs1ReadinessReport();
  assert.deepEqual(report.stopRules.ids, ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
  assert.equal(report.budget.requestsPerArm, 20);
  assert.ok(report.budget.maxRequests > 0);
});

test('QF1-TS1: the readiness proof names the runner as a user of the corrected gate', async () => {
  const { buildTs1ReadinessReport } = await import('../scripts/tk14-r27-qf1-ts1-readiness.mjs');
  const report = await buildTs1ReadinessReport();
  const runner = report.files.find((file) => file.id === 'r27-runner');
  assert.notEqual(runner, undefined);
  assert.equal(runner.changed, false, 'the runner itself is unchanged');
  assert.match(runner.sha256, /^[0-9a-f]{64}$/);
});
