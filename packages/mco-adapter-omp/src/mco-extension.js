import { readFileSync } from 'node:fs';

import { loadConfig } from '@mco/config';

import { installTestLogCompression } from './test-log-compression.js';
import { installToolCallOptimizer } from './tk16-tool-call-optimizer.js';
import { installToolRouter } from './tk17-tool-router.js';
import { installReadArgumentGuard } from './tk18-read-argument-guard.js';
import {
  installBuildLogCompression,
  installGitStatusCompression,
} from './phase8-output-compression.js';
import { installReadOffload } from './tk19-offload.js';

const SESSION_METRICS_SCHEMA = 'mco.session-metrics/1';
const OFFLOAD_METRICS_SCHEMA = 'mco.offload-metrics/1';

/**
 * The installed package's own version, read once from the manifest beside the
 * entry module. This file is bundled at the package root and lives in `src/` in
 * the repository, so both locations are tried. `null` when neither is readable:
 * an unknown build is reported as unknown, never guessed.
 */
let buildIdentity;
function mcoBuild() {
  if (buildIdentity !== undefined) return buildIdentity;
  buildIdentity = null;
  for (const candidate of ['../package.json', './package.json']) {
    try {
      const manifest = JSON.parse(readFileSync(new URL(candidate, import.meta.url), 'utf8'));
      const version = manifest?.version;
      if (typeof version === 'string' && version.length > 0 && version.length <= 64
          && /^[\w.+-]+$/.test(version)) {
        buildIdentity = Object.freeze({
          name: typeof manifest.name === 'string' ? manifest.name : null,
          version,
        });
        break;
      }
    } catch {
      // A missing or malformed manifest is not an error: identity stays null.
    }
  }
  return buildIdentity;
}

/**
 * A strategy's counters. `originalBytes` and `transmittedBytes` are UTF-8 byte
 * lengths of a result's text **before** the hook and of the **accepted** patch
 * text, summed only over accepted patches. Pass-through results count nothing,
 * so the pair measures the compression, never the whole tool traffic;
 * `savedBytes` is deliberately omitted (original minus transmitted).
 */
function strategyRecord(installed) {
  return Object.freeze({ ...installed.snapshot(), active: installed.active === true });
}

/**
 * The switches that were actually on for this session. A closed, fixed key set:
 * each entry is a policy key with its validated boolean, so the record cannot
 * grow an unexpected field or echo a configured path (`betaStoreDir`).
 */
const SWITCH_KEYS = Object.freeze([
  'enabled', 'testLog', 'buildLog', 'gitStatus', 'optimizer', 'router', 'readGuard', 'offload',
]);

function activeSwitches(v1) {
  const snapshot = {};
  for (const key of SWITCH_KEYS) {
    const entry = v1?.[key];
    snapshot[key] = typeof entry === 'object' && entry !== null
      ? entry.enabled === true
      : entry === true;
  }
  snapshot.mode = v1?.mode === 'laboratory' || v1?.mode === 'local-beta' ? v1.mode : null;
  return Object.freeze(snapshot);
}

/**
 * The unified OMP extension. Policy order follows handler registration:
 * observe calls (TK16), record routes (TK17), guard invalid reads (TK18), then
 * transform successful Node Spec, build and git-status results (Phase 8).
 */
export async function installMcoExtension(api, options = {}) {
  const policy = options.policy ?? await loadConfig();
  const cwd = typeof options.cwd === 'string' && options.cwd.length > 0
    ? options.cwd
    : (typeof api?.cwd === 'string' && api.cwd.length > 0 ? api.cwd : process.cwd());

  const optimizer = installToolCallOptimizer(api, {
    enabled: policy.v1.optimizer.enabled === true,
    cwd,
  });
  const router = installToolRouter(api, {
    enabled: policy.v1.router.enabled === true,
    cwd,
    optimizer: optimizer.optimizer,
  });
  const guard = installReadArgumentGuard(api, {
    enabled: policy.v1.readGuard.enabled === true,
  });
  const testLog = installTestLogCompression(api, {
    enabled: policy.v1.testLog.enabled === true,
  });
  const buildLog = installBuildLogCompression(api, {
    enabled: policy.v1.buildLog.enabled === true,
  });
  const gitStatus = installGitStatusCompression(api, {
    enabled: policy.v1.gitStatus.enabled === true,
  });
  // TK-19/E2E-01: the one reversible offload. It registers its restore tool at
  // factory time and activates only when its own switch is on; a host that
  // cannot express the tool leaves the strategy inactive.
  const offload = installReadOffload(api, {
    policy,
    ...(typeof options.storeDirectory === 'string' ? { directory: options.storeDirectory } : {}),
    ...(typeof options.createStore === 'function' ? { createStore: options.createStore } : {}),
  });
  // One record per session, written where the host still persists entries.
  // `session_shutdown` is notification-only; `appendEntry` is synchronous, so
  // it fits the 2-second budget without awaiting anything.
  if (typeof api?.appendEntry === 'function') {
    api.on('session_shutdown', () => {
      const strategies = {
        testLog: strategyRecord(testLog),
        buildLog: strategyRecord(buildLog),
        gitStatus: strategyRecord(gitStatus),
      };
      const blockedReads = guard.snapshot()?.refused ?? 0;
      if (blockedReads === 0
          && Object.values(strategies).every((record) => record.observed === 0)) return undefined;
      try {
        api.appendEntry(SESSION_METRICS_SCHEMA, {
          schema: SESSION_METRICS_SCHEMA,
          build: mcoBuild(),
          policy: activeSwitches(policy.v1),
          strategies,
          blockedReads,
        });
      } catch {
        // A failed measurement write must never break the close.
      }
      return undefined;
    });
  }
  // The offload's own record is versioned separately: its byte ledger is a
  // different measurement (original/transmitted/retrieved) and folding it into
  // `mco.session-metrics/1` would make two incompatible readers of one shape.
  if (typeof api?.appendEntry === 'function' && offload.active === true) {
    api.on('session_shutdown', () => {
      const record = offload.snapshot();
      if (record.observedEvents === 0) return undefined;
      try {
        api.appendEntry(OFFLOAD_METRICS_SCHEMA, {
          schema: OFFLOAD_METRICS_SCHEMA,
          build: mcoBuild(),
          config: record.policy,
          observed: {
            events: record.observedEvents,
            unique: record.observedUnique,
          },
          eligible: { results: record.eligible, bytes: record.eligibleBytes },
          candidates: record.candidates,
          patches: record.patched,
          bytes: {
            original: record.originalBytes,
            transmitted: record.transmittedBytes,
            retrieved: record.restoreBytes,
          },
          restore: {
            calls: record.restoreCalls,
            failures: record.restoreFailures,
          },
          failures: {
            store: record.storeFailures,
            patch: record.patchFailures,
          },
          rejections: record.rejections,
        });
      } catch {
        // A failed measurement write must never break the close.
      }
      return undefined;
    });
  }

  return Object.freeze({
    active: optimizer.active || router.active || guard.active || testLog.active
      || buildLog.active || gitStatus.active || offload.active,
    optimizer,
    router,
    guard,
    testLog,
    buildLog,
    gitStatus,
    offload,
    snapshot: () => Object.freeze({
      optimizer: optimizer.snapshot(),
      router: router.snapshot(),
      guard: guard.snapshot(),
      testLog: testLog.snapshot?.() ?? null,
      buildLog: buildLog.snapshot(),
      gitStatus: gitStatus.snapshot(),
      offload: offload.snapshot(),
    }),
  });
}

export default installMcoExtension;
