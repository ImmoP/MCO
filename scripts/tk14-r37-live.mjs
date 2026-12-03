#!/usr/bin/env node
/**
 * TK-14/R37 — der **freigabepflichtige Live-Lauf**, versioniert neben R36.
 *
 * ## Warum eine eigene Datei und keine Änderung an R36
 *
 * Die R36-Quelldateien sind mit `7e4dfe3e…37d5` eingefroren und bleiben
 * byte-gleich. R37 ist ein **eigener** Lauf mit eigenem Token, eigenem
 * Ledger, eigenem Bericht und eigenem Digest. Er benutzt dieselben
 * unteren Schichten (Transport, Egress-Ledger, Beta-Einstieg) und **prüft**
 * deren Bytes, statt sie zu kopieren.
 *
 * ## Die fünf Bindungen dieses Laufs
 *
 * | Bindung | Wie sie erzwungen wird |
 * |---|---|
 * | **Token** | der Lauf akzeptiert **nur** den SHA-256 `b18b0f8a…336b`; ein anderer Wert wird **vor** jedem Verbrauch abgewiesen |
 * | **Plan** | `artifacts/tk14-r37/live-readiness.json` muss auf `f7bc9b49…0e99` hashen, sonst startet nichts |
 * | **Historie** | die R36-Codedateien müssen auf `7e4dfe3e…37d5` hashen, ebenso der R36-Nachweis |
 * | **Budget** | vier Providerrequests; der fünfte wird vom Ledger **und** vom Relais abgewiesen |
 * | **Einmaligkeit** | der Verbrauchsmarker wird ausschließlich (`wx`) in `.runtime/r37/live-runs/` angelegt |
 *
 * ## Was ein Request ist
 *
 * Ein Request ist ein Permit **plus** ein Socket. Der Permit wird **vor**
 * dem Socket genommen; deshalb zählt jeder Versuch, auch HTTP 429, ein
 * Transportfehler und ein abgebrochener Request. Ein Lauf, der nichts
 * sendet, meldet `providerRequests: 0` — das ist die Zahl der Sockets, die
 * dieser Prozess geöffnet hat, keine Schätzung.
 *
 * ## Was er nie tut
 *
 * - Er wiederholt keinen Request und wechselt kein Modell
 *   (`retry: { enabled:false, maxRetries:0, modelFallback:false }`).
 * - Er folgt keinem Redirect.
 * - Er schreibt in keinen produktiven Store.
 * - Er protokolliert den Token nicht: nur sein SHA-256 steht im Bericht, und
 *   der ist der öffentliche Pin.
 * - Er setzt `RELEASE_TRUST_BASIS` nicht.
 *
 * ## Der Token kommt nicht aus `argv`
 *
 * Die Kommandozeile ist für andere Prozesse lesbar und landet in der
 * Shell-Historie. Der Rohwert kommt deshalb aus `MCO_R37_RELEASE_TOKEN`
 * oder aus einer Datei (`--release-file`), und er wird nie ausgegeben.
 *
 * Usage:
 *   node scripts/tk14-r37-live.mjs --omp <abs>/omp.exe
 *     → verdict NOT_RUN, providerRequests 0 (kein Socket)
 *
 *   MCO_R37_RELEASE_TOKEN=<token> MANIFEST_API_KEY=<key> \
 *     node scripts/tk14-r37-live.mjs --omp <abs>/omp.exe --acknowledge-cost
 *
 * @module scripts/tk14-r37-live
 */

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import { sameBetaDirectory } from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { qualifiedRuntimeFor } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { permitsOnDisk } from './tk14-r31-a5-window.mjs';
import { fingerprintDirectory } from './tk14-r35-local-beta-native.mjs';
import {
  R36_KEY_VARIABLE,
  bindingOverlay,
  checkModelIdentity,
  observeModelIdentity,
  providerOf,
  readRouteConfiguration,
  wireModelOf,
} from './tk14-r36-model-identity.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');
const EXTENSION = path.resolve(REPO, 'fixtures/tk14-r37-live-extension.ts');
const RESTORE_TOOL = 'mco_restore_original';
const READ_CALL = 'call_r37_live_read';
const RESTORE_CALL = 'call_r37_live_restore';

/**
 * Die **verbrauchten Freigaben**. Gitignored, persistent über Prozesse,
 * und eine Konstante statt eines Arguments: ein Lauf, der sein Ziel wählen
 * dürfte, könnte den Marker woandershin legen.
 */
const RELEASE_LEDGER_DIR = path.join(REPO, '.runtime', 'r37', 'live-runs');

/** Die Schema-Kennung des Live-Berichts. */
export const R37_LIVE_SCHEMA = 'mco-r37-live/v1';

/**
 * Die gepinnte Route. Jeder Wert steht auch in R36 und ist dort aus
 * historischen Artefakten abgeleitet; R37 wiederholt ihn **unabhängig**,
 * damit ein Drift in einer der beiden Dateien auffällt, statt sich
 * fortzusetzen.
 *
 * @type {Readonly<object>}
 */
export const R37_ROUTE = Object.freeze({
  model: 'manifest/minimax/MiniMax-M3-subscription',
  provider: 'manifest',
  wireModelId: 'minimax/MiniMax-M3-subscription',
  modelId: 'minimax/MiniMax-M3-subscription',
  endpoint: 'http://100.64.0.10:2100/v1',
  accessModel: 'flat_rate',
  reasoning: true,
});

/**
 * Der **Token-Digest**, an den dieser Lauf gebunden ist.
 *
 * Der Rohwert liegt außerhalb des Repositories und ist **keine**
 * E3-Genehmigung. Dieser Pin ist die einzige Stelle, die zählt.
 */
export const R37_TOKEN_SHA256 = 'b18b0f8af8f85474000150c688b8b406873ca65736d879da89fb7354ddf3336b';

/** Der Plan-Digest, an den dieser Lauf gebunden ist. */
export const R37_PLAN_SHA256 = 'f7bc9b498493ec59d80601dc5b30ae7864e8c1923c9c7c1aa4a7977aa76c0e99';

/** Der eingefrorene R36-Implementierungsdigest. */
export const R36_FROZEN_IMPLEMENTATION = '7e4dfe3ed865abec66559a0681fa3ffad3156e530025168116f18b5aef1437d5';

/** Der Dateiname des R37-Planartefakts, relativ zum Repository. */
export const R37_PLAN_ARTIFACT = 'artifacts/tk14-r37/live-readiness.json';

/** Die Variablen, die den Token bzw. den Schlüssel tragen — nie ihr Wert. */
export const R37_RELEASE_VARIABLE = 'MCO_R37_RELEASE_TOKEN';
export const R37_KEY_VARIABLE = R36_KEY_VARIABLE;

/**
 * Das **Budget**. Vier Providerrequests: Aufruf, Ergebnis, Antwort, eine
 * Reserve. Es ist eine Konstante — ein fünfter Request ist ein anderer Test.
 *
 * @type {Readonly<object>}
 */
export const R37_LIVE_BUDGET = Object.freeze({
  providerRequests: 4,
  deliberate: 3,
  headroom: 1,
  repeat: 'never',
  dispatchedCountsOnError: true,
  automaticRetries: false,
  modelFallback: false,
});

/** Die Ablehnungscodes des Laufs. Jeder ist ein Grund, nicht zu starten. */
export const R37_LIVE_CODES = Object.freeze({
  NO_RELEASE: 'MCO_R37_LIVE_NO_RELEASE',
  TOKEN_MISMATCH: 'MCO_R37_LIVE_TOKEN_MISMATCH',
  NO_ACKNOWLEDGEMENT: 'MCO_R37_LIVE_COST_NOT_ACKNOWLEDGED',
  NO_RUNTIME: 'MCO_R37_LIVE_RUNTIME_MISSING',
  RUNTIME_NOT_QUALIFIED: 'MCO_R37_LIVE_RUNTIME_NOT_QUALIFIED',
  NO_KEY: 'MCO_R37_LIVE_NO_KEY',
  INSIDE_REPOSITORY: 'MCO_R37_LIVE_ROOT_INSIDE_REPOSITORY',
  NO_BUDGET: 'MCO_R37_LIVE_BUDGET_INCONSISTENT',
  ROUTE_UNPINNED: 'MCO_R37_LIVE_ROUTE_UNPINNED',
  PLAN_DRIFT: 'MCO_R37_LIVE_PLAN_DRIFT',
  HISTORY_DRIFT: 'MCO_R37_LIVE_HISTORY_DRIFT',
  RELEASE_SPENT: 'MCO_R37_LIVE_RELEASE_SPENT',
  RELEASE_LEDGER_UNREADABLE: 'MCO_R37_LIVE_RELEASE_LEDGER_UNREADABLE',
  HTTP_429: 'MCO_R37_LIVE_HTTP_429',
});

/**
 * Die Aufgabe. Dieselbe Fixture wie in R36, damit die Läufe vergleichbar
 * sind; die Antwort steht in **einer** Zeile des Ausschnitts.
 */
export const R37_LIVE_TASK = Object.freeze({
  id: 'r37-live-tool-calling',
  file: 'metrics.txt',
  prompt: 'Read metrics.txt and name every service whose ERROR_RATE is above 2 percent.',
});

/**
 * Die Dateien, deren Bytes die **R37-Identität** ausmachen.
 *
 * Getrennt vom R36-Digest: R37 beschreibt diesen Lauf, R36 den vorigen.
 * Keiner überschreibt den anderen.
 */
export const R37_CODE = Object.freeze([
  'fixtures/tk14-r37-live-extension.ts',
  'scripts/tk14-r37-live.mjs',
  'scripts/tk14-r37-rehearsal.mjs',
  'scripts/tk14-r37-readiness.mjs',
  'test/tk14-r37-live.test.mjs',
]);

/**
 * Die **Abhängigkeiten** des R37-Laufs, deren Bytes mitgepinnt werden.
 *
 * Sie sind nicht Teil des R37-Digests — sie sind R36-Historie und
 * Produktcode, den R37 *benutzt*. R37 verändert sie nicht; es hält ihre
 * Bytes fest, damit „R37 hat R36 nicht bewegt" eine Messung ist.
 */
export const R37_DEPENDENCIES = Object.freeze([
  'packages/mco-adapter-omp/src/tk15-benchmark-transport.js',
  'packages/mco-adapter-omp/src/tk14-local-beta-entry.js',
  'packages/mco-adapter-omp/src/tk12-durable-store.js',
  'packages/mco-adapter-omp/src/tk14-runtime-pin.js',
  'packages/mco-adapter-omp/src/tk12-local-beta-authority.js',
  'packages/mco-core/src/index.js',
  'packages/mco-config/src/index.js',
  'scripts/tk14-egress-budget.mjs',
  'scripts/tk14-r22-isolation.mjs',
  'scripts/tk14-r31-a5-window.mjs',
  'scripts/tk14-r35-local-beta-native.mjs',
  'scripts/tk14-r36-model-identity.mjs',
  'scripts/tk14-r36-live.mjs',
  'scripts/tk14-r36-tool-calling.mjs',
  'scripts/tk14-r36-rehearsal.mjs',
  'scripts/tk14-r36-readiness.mjs',
  'fixtures/tk14-r36-live-extension.ts',
  'test/tk14-r36-tool-calling.test.mjs',
]);

/** Der SHA-256 eines Textes. */
export function sha256Of(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Der **R37-Digest**: SHA-256 über Pfad und Bytes jeder Datei in
 * {@link R37_CODE}, in der registrierten Reihenfolge.
 *
 * @returns {string}
 */
export function implementationDigest() {
  const hash = createHash('sha256');
  for (const relative of R37_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    const file = path.resolve(REPO, relative);
    hash.update(existsSync(file) ? readFileSync(file) : Buffer.alloc(0));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Der **R36-Digest**, aus den Bytes des Repositories gerechnet.
 *
 * Kein Import: ein Import würde die R36-Datei ausführen. Hier werden nur
 * ihre Bytes gelesen, und die Dateiliste ist die eingefrorene R36-Liste.
 *
 * @returns {string}
 */
export function r36ImplementationDigest() {
  const files = [
    'scripts/tk14-r36-model-identity.mjs',
    'scripts/tk14-r36-tool-calling.mjs',
    'scripts/tk14-r36-live.mjs',
    'scripts/tk14-r36-rehearsal.mjs',
    'scripts/tk14-r36-readiness.mjs',
    'fixtures/tk14-r36-live-extension.ts',
    'test/tk14-r36-tool-calling.test.mjs',
  ];
  const hash = createHash('sha256');
  for (const relative of files) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(path.resolve(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Die Bytes einer Datei als `{ path, sha256 }`.
 *
 * @param {string} relative
 * @returns {{ path: string, sha256: string }}
 */
export function fileDigest(relative) {
  return {
    path: relative,
    sha256: createHash('sha256').update(readFileSync(path.resolve(REPO, relative))).digest('hex'),
  };
}

/**
 * Die kanonische Form eines JSON-Wertes: Objektschlüssel sortiert, Arrays in
 * ihrer Reihenfolge.
 *
 * Der Plan-Digest `f7bc9b49…` ist über **diese** Form gerechnet; ohne sie
 * wäre der Pin nicht reproduzierbar.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value !== null && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const sorted = {};
    for (const key of Object.keys(value).sort()) sorted[key] = canonicalJson(value[key]);
    return sorted;
  }
  return value;
}

/**
 * Der Digest der **Plansektion** des R37-Planartefakts.
 *
 * @param {object} [options]
 * @param {string} [options.file] der Pfad des Artefakts
 * @returns {string|null} der Digest, oder `null` wenn das Artefakt fehlt
 */
export function planDigest({ file = path.resolve(REPO, R37_PLAN_ARTIFACT) } = {}) {
  if (!existsSync(file)) return null;
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  return sha256Of(JSON.stringify(canonicalJson(parsed.plan)));
}

/**
 * Prüft, ob der Lauf noch an **denselben Plan** gebunden ist.
 *
 * @returns {{ ok: boolean, code: string|null, detail: object }}
 */
export function verifyPlanBinding() {
  const digest = planDigest();
  if (digest === null) {
    return { ok: false, code: R37_LIVE_CODES.PLAN_DRIFT, detail: { reason: 'the plan artefact is missing', expected: R37_PLAN_SHA256 } };
  }
  if (digest !== R37_PLAN_SHA256) {
    return { ok: false, code: R37_LIVE_CODES.PLAN_DRIFT, detail: { expected: R37_PLAN_SHA256, observed: digest } };
  }
  return { ok: true, code: null, detail: { planSha256: digest } };
}

/**
 * Prüft, ob die **R36-Historie** unverändert ist.
 *
 * Zwei Messungen, nicht eine: der Code-Digest der sieben R36-Dateien und der
 * SHA-256 des R36-Nachweises. Ein Lauf unter veränderten R36-Bytes wäre ein
 * anderer Lauf, und sein Bericht dürfte nicht als R37 gelten.
 *
 * @param {object} [options]
 * @param {string} [options.readinessFile] der R36-Nachweis
 * @returns {{ ok: boolean, code: string|null, detail: object }}
 */
export function verifyHistoryIntact({ readinessFile = path.resolve(REPO, '.runtime', 'r36', 'readiness.json') } = {}) {
  const digest = r36ImplementationDigest();
  if (digest !== R36_FROZEN_IMPLEMENTATION) {
    return {
      ok: false,
      code: R37_LIVE_CODES.HISTORY_DRIFT,
      detail: { expected: R36_FROZEN_IMPLEMENTATION, observed: digest, source: 'code' },
    };
  }
  if (!existsSync(readinessFile)) {
    return {
      ok: false,
      code: R37_LIVE_CODES.HISTORY_DRIFT,
      detail: { reason: 'the R36 readiness artefact is missing', file: readinessFile },
    };
  }
  const recorded = JSON.parse(readFileSync(readinessFile, 'utf8')).implementation?.digest ?? null;
  if (recorded !== R36_FROZEN_IMPLEMENTATION) {
    return {
      ok: false,
      code: R37_LIVE_CODES.HISTORY_DRIFT,
      detail: { expected: R36_FROZEN_IMPLEMENTATION, observed: recorded, source: 'artifact' },
    };
  }
  return {
    ok: true,
    code: null,
    detail: {
      codeDigest: digest,
      artifactDigest: recorded,
      artifactSha256: createHash('sha256').update(readFileSync(readinessFile)).digest('hex'),
    },
  };
}

/**
 * Die **Vorbedingungen**. Jede ist ein „nein".
 *
 * Die Funktion ist **rein**: sie liest keine Datei und startet keinen
 * Socket. Damit ist die Reihenfolge prüfbar — und deshalb kann ein Fehlschlag
 * hier keinen Dispatch verursachen.
 *
 * @param {object} options
 * @returns {{ ok: boolean, problems: object[] }}
 */
export function checkLivePreconditions({
  ompExe, release, acknowledged, root, model = R37_ROUTE.model,
  endpoint = R37_ROUTE.endpoint, keyInEnvironment = false,
} = {}) {
  const problems = [];
  if (typeof release !== 'string' || release.length === 0) {
    problems.push({
      code: R37_LIVE_CODES.NO_RELEASE,
      note: `no release: set ${R37_RELEASE_VARIABLE} or pass --release-file`,
    });
  } else if (sha256Of(release) !== R37_TOKEN_SHA256) {
    // Der **falsche** Token wird abgewiesen, **bevor** irgendetwas verbraucht
    // oder gesendet wird. Ein Lauf mit einem fremden Token wäre ein anderer
    // Lauf, und ein Marker für ihn würde nur die Freigabe verbrennen.
    problems.push({
      code: R37_LIVE_CODES.TOKEN_MISMATCH,
      note: `the token does not hash to ${R37_TOKEN_SHA256.slice(0, 16)}…`,
    });
  }
  if (acknowledged !== true) {
    problems.push({
      code: R37_LIVE_CODES.NO_ACKNOWLEDGEMENT,
      note: 'the operator did not acknowledge the cost (`--acknowledge-cost`)',
    });
  }
  if (typeof ompExe !== 'string' || path.basename(ompExe).toLowerCase() !== 'omp.exe') {
    problems.push({ code: R37_LIVE_CODES.NO_RUNTIME, note: 'the pinned omp.exe is required' });
  }
  if (root !== undefined && typeof root === 'string'
      && path.resolve(root).toLowerCase().startsWith(REPO.toLowerCase())) {
    problems.push({
      code: R37_LIVE_CODES.INSIDE_REPOSITORY,
      note: 'the study root must be outside the repository',
    });
  }
  if (R37_LIVE_BUDGET.deliberate + R37_LIVE_BUDGET.headroom
      !== R37_LIVE_BUDGET.providerRequests) {
    problems.push({ code: R37_LIVE_CODES.NO_BUDGET, note: 'the budget parts do not add up' });
  }
  // Die Anwesenheit des Schlüssels wird **gemessen**, nicht behauptet.
  if (keyInEnvironment !== true) {
    problems.push({
      code: R37_LIVE_CODES.NO_KEY,
      note: `${R37_KEY_VARIABLE} is not in the environment of this process`,
    });
  }
  if (providerOf(model) !== R37_ROUTE.provider || wireModelOf(model) !== R37_ROUTE.wireModelId) {
    problems.push({
      code: R37_LIVE_CODES.ROUTE_UNPINNED,
      note: `${String(model)} is not ${R37_ROUTE.model}`,
    });
  }
  if (endpoint !== R37_ROUTE.endpoint) {
    problems.push({
      code: R37_LIVE_CODES.ROUTE_UNPINNED,
      note: `${String(endpoint)} is not ${R37_ROUTE.endpoint}`,
    });
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Prüft den Host: Version **und** Digest, gegen denselben Eintrag der
 * Registry.
 *
 * @param {string} ompExe
 * @returns {Promise<{ ok: boolean, code: string|null, detail: object }>}
 */
export async function verifyRuntime(ompExe) {
  if (typeof ompExe !== 'string' || !existsSync(ompExe)) {
    return { ok: false, code: R37_LIVE_CODES.NO_RUNTIME, detail: { ompExe } };
  }
  const sha256 = createHash('sha256').update(readFileSync(ompExe)).digest('hex');
  const version = await new Promise((resolve) => {
    const child = spawn(ompExe, ['--version'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8').slice(0, 2048); });
    child.on('error', () => resolve(null));
    child.on('close', () => resolve(out.trim()));
  });
  const reported = typeof version === 'string' ? version.replace(/^.*\//, '').trim() : null;
  const qualified = qualifiedRuntimeFor({ version: reported, sha256 });
  if (qualified.runtime === null) {
    return {
      ok: false,
      code: R37_LIVE_CODES.RUNTIME_NOT_QUALIFIED,
      detail: { reported, sha256, reason: qualified.code },
    };
  }
  return {
    ok: true,
    code: null,
    detail: { version: qualified.runtime.version, sha256, label: qualified.runtime.label },
  };
}

/**
 * Der Bericht eines Laufs, der **nicht** gestartet ist.
 *
 * `providerRequests: 0` ist keine Schätzung: es ist die Zahl der Sockets,
 * die dieser Prozess geöffnet hat.
 *
 * @param {object[]} problems
 * @param {object} [extra]
 * @returns {object}
 */
export function notRunning(problems, extra = {}) {
  return {
    schema: R37_LIVE_SCHEMA,
    at: new Date().toISOString(),
    started: false,
    // Vor jedem Dispatch abgewiesen: kein Socket, kein Permit, kein Byte.
    providerRequests: 0,
    refusedBeforeDispatch: problems.map((problem) => problem.code),
    budget: R37_LIVE_BUDGET,
    route: {
      requestedModel: R37_ROUTE.model,
      provider: R37_ROUTE.provider,
      wireModelId: R37_ROUTE.wireModelId,
      endpoint: R37_ROUTE.endpoint,
    },
    task: R37_LIVE_TASK.id,
    problems: problems.map((problem) => ({ code: problem.code, note: problem.note })),
    verdict: 'NOT_RUN',
    ...extra,
  };
}

/**
 * Das **Relais**: nimmt den Request auf Loopback an, reicht ihn **genau
 * einmal** weiter und zählt selbst.
 *
 * Es ist die unabhängige Gegenprobe zum Ledger: der Ledger sagt, was
 * erlaubt wurde, das Relais sagt, was das Haus verlassen hat. Zusätzlich
 * trägt es eine **eigene harte Obergrenze** von vier Weiterleitungen: selbst
 * wenn der Ledger umgangen würde, ginge kein fünfter Request hinaus.
 *
 * Der HTTP-Status der Antwort wird **festgehalten**, samt `retry-after` und
 * dem strukturierten `error.code` des Fehlerkörpers. Das ist die Diagnose,
 * die R36 nicht hatte: ohne sie ist ein 429 aus dem Artefakt allein nicht
 * klassifizierbar.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function startRelay({
  upstream = R37_ROUTE.endpoint, apiKey, allowLoopbackUpstream = false,
  maxForwards = R37_LIVE_BUDGET.providerRequests,
} = {}) {
  const target = new URL(upstream);
  const loopbackUpstream = allowLoopbackUpstream === true
    && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
  if (loopbackUpstream !== true && target.hostname !== new URL(R37_ROUTE.endpoint).hostname) {
    throw new TypeError(`${R37_LIVE_CODES.ROUTE_UNPINNED}: the relay may only speak to ${R37_ROUTE.endpoint}`);
  }
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    throw new TypeError(`${R37_LIVE_CODES.NO_KEY}: the relay needs ${R37_KEY_VARIABLE}`);
  }

  /** @type {object[]} */
  const seen = [];
  // Was das Relais **nicht** weitergeleitet hat, weil seine eigene Grenze
  // erreicht war. Es ist ein Befund, keine stille Ablehnung.
  const overLimit = [];
  let open = 0;
  let peakOpen = 0;

  const server = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/chat/completions') {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    const chunks = [];
    let size = 0;
    let overflow = false;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) overflow = true;
      else chunks.push(chunk);
    });
    request.on('end', () => {
      if (overflow) {
        response.writeHead(413);
        response.end('too large');
        return;
      }
      if (seen.length + overLimit.length >= maxForwards) {
        // Die **harte Grenze des Relais**. Sie liegt unter dem Ledger, damit
        // ein fünfter Request auch dann nicht hinausgeht, wenn der Permit
        // fälschlich erteilt worden wäre.
        overLimit.push({ at: new Date().toISOString(), bytes: size });
        response.writeHead(429, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { code: 'MCO_R37_RELAY_LIMIT' } }));
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        response.writeHead(400);
        response.end('bad request');
        return;
      }
      const tools = Array.isArray(body?.tools) ? body.tools : [];
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const toolMessages = messages.filter(
        (message) => message?.role === 'tool' || message?.role === 'toolResult',
      );
      const published = toolMessages.map((message) => textOfMessage(message));
      const frameBytes = published
        .filter((text) => text.startsWith('[mco-v1 '))
        .reduce((sum, text) => sum + Buffer.byteLength(text, 'utf8'), 0);
      const restoredText = published.filter((text) => !text.startsWith('[mco-v1 '));
      const record = {
        index: seen.length,
        at: new Date().toISOString(),
        bytes: Buffer.byteLength(raw, 'utf8'),
        bodySha256: createHash('sha256').update(Buffer.from(raw, 'utf8')).digest('hex'),
        model: typeof body?.model === 'string' ? body.model : null,
        toolNames: tools.map((tool) => tool?.function?.name ?? tool?.name).filter(Boolean),
        roles: messages.map((message) => message?.role),
        toolResults: toolMessages.length,
        publishedBytes: frameBytes,
        restoredBytes: restoredText.reduce(
          (sum, text) => sum + Buffer.byteLength(text, 'utf8'),
          0,
        ),
        frameSeen: frameBytes > 0,
        referenceSeen: published.some((text) => /\[mco-ref:[^\]\r\n]+\]/.test(text)),
        restoreCalls: tools.map((tool) => tool?.function?.name ?? tool?.name)
          .filter((name) => name === RESTORE_TOOL).length,
        upstreamStatus: null,
        upstreamAnswered: false,
        // Die Diagnose des Fehlers: nur strukturierte Felder, nie der Text.
        retryAfter: null,
        errorCode: null,
        usage: null,
      };
      seen.push(record);
      open += 1;
      peakOpen = Math.max(peakOpen, open);
      // **Ein** Versuch. Kein Retry, kein Redirect, kein zweiter Socket.
      fetch(`${upstream.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: raw,
        redirect: 'manual',
      }).then(async (answer) => {
        record.upstreamStatus = answer.status;
        record.upstreamAnswered = true;
        record.retryAfter = answer.headers.get('retry-after');
        const text = await answer.text();
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
        record.usage = parsed?.usage ?? null;
        // Der Fehlercode des Gateways, sofern er strukturiert ist. `error.code`
        // und `error.type` sind die beiden Stellen, an denen Manifest ihn
        // führt; ein Freitext wird **nicht** übernommen.
        const code = parsed?.error?.code ?? parsed?.error?.type ?? parsed?.code ?? null;
        record.errorCode = typeof code === 'string' ? code.slice(0, 120) : null;
        response.writeHead(answer.status, {
          'content-type': answer.headers.get('content-type') ?? 'application/json',
        });
        response.end(text);
      }).catch((error) => {
        record.upstreamStatus = null;
        record.upstreamAnswered = false;
        record.error = String(error?.message ?? error).slice(0, 200);
        response.writeHead(502);
        response.end(JSON.stringify({ error: 'relay-failed' }));
      }).finally(() => {
        open -= 1;
      });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    seen,
    overLimit,
    upstream,
    port: server.address().port,
    get peakOpen() { return peakOpen; },
    get open() { return open; },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Führt den R37-Lauf aus.
 *
 * Die Reihenfolge ist der Punkt:
 *
 * 1. Vorbedingungen (rein) → Ablehnung ohne Socket,
 * 2. Planbindung und Historienprüfung → Ablehnung ohne Socket,
 * 3. Laufzeitprüfung → Ablehnung ohne Socket,
 * 4. **Verbrauch** der Freigabe (`wx`) → Ablehnung ohne Socket,
 * 5. erst jetzt Relais und Kindprozess.
 *
 * @param {object} options
 * @returns {Promise<object>} der Bericht
 */
export async function runR37Live(options = {}) {
  const rehearsal = options.rehearsal ?? null;

  // Ein Rehearsal ersetzt **nur** das Ziel, nie die Regel: es darf keinen
  // Provider erreichen, und es braucht keine Freigabe, weil es keine hat,
  // die es verbrauchen könnte.
  const environmentKey = process.env[R37_KEY_VARIABLE];
  const keyInEnvironment = typeof environmentKey === 'string' && environmentKey.length > 0;
  // `undefined` heißt: die Umgebung darf antworten. `null` heißt: der
  // Aufrufer hat **ausdrücklich** keine Freigabe — dann wird die Umgebung
  // nicht befragt. Ohne diesen Unterschied hinge ein Test „keine Freigabe"
  // von der Shell des Entwicklers ab.
  const environmentRelease = typeof process.env[R37_RELEASE_VARIABLE] === 'string'
    ? process.env[R37_RELEASE_VARIABLE]
    : null;
  const release = options.release === undefined ? environmentRelease : options.release;

  if (rehearsal === null) {
    const checked = checkLivePreconditions({ ...options, release, keyInEnvironment });
    if (checked.ok !== true) return notRunning(checked.problems);

    const plan = verifyPlanBinding();
    if (plan.ok !== true) return notRunning([{ code: plan.code, note: JSON.stringify(plan.detail) }]);

    const history = verifyHistoryIntact();
    if (history.ok !== true) return notRunning([{ code: history.code, note: JSON.stringify(history.detail) }]);

    const runtime = await verifyRuntime(options.ompExe);
    if (runtime.ok !== true) {
      return notRunning([{ code: runtime.code, note: JSON.stringify(runtime.detail) }]);
    }
  }

  const apiKey = typeof options.apiKey === 'string' && options.apiKey.length > 0
    ? options.apiKey
    : (rehearsal?.apiKey ?? environmentKey);
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    return notRunning([{
      code: R37_LIVE_CODES.NO_KEY,
      note: `${R37_KEY_VARIABLE} is not in the environment of this process`,
    }]);
  }

  // **Die Freigabe wird verbraucht, bevor der erste Socket entsteht.**
  const spend = rehearsal === null
    ? await spendRelease(release)
    : { ok: true, code: null, note: null, file: null };
  if (spend.ok !== true) {
    return notRunning([{ code: spend.code, note: spend.note }], {
      releaseMarker: spend.file,
    });
  }

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r37-live-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const betaStore = path.join(temp, 'beta-store');
  const ledgerDir = path.join(temp, 'ledger');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, betaStore, ledgerDir, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }

  const { fixtureText } = await import('./tk14-r37-rehearsal.mjs');
  const original = fixtureText();
  await writeFile(path.join(project, R37_LIVE_TASK.file), original, 'utf8');

  const productiveHost = defaultOriginalStoreDirectory();
  const before = fingerprintDirectory(productiveHost);
  const childEnvironment = {
    ...isolatedRunEnvironment({ root: isolationRoot }),
    PI_CODING_AGENT_DIR: agentDir,
  };

  // Die Beta wird **durch die Konfiguration** aktiviert — der dokumentierte
  // Nutzerpfad, kein Testflag.
  const configFile = resolveConfigPaths({
    platform: process.platform, env: childEnvironment, baseEnv: {}, cwd: project,
  }).global;
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile,
    '{ "v1": { "enabled": true, "mode": "local-beta" } }\n', 'utf8');

  // Die Route: die Erweiterung besitzt den Provider. `models.yml` bleibt
  // leer, damit der Host den lokalen Katalog nicht befragt.
  await writeFile(path.join(agentDir, 'models.yml'), '', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n', 'utf8');
  const overlay = bindingOverlay();
  const overlayPath = path.join(agentDir, 'r37-binding.yml');
  await writeFile(overlayPath, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8');

  const relay = await startRelay({
    upstream: rehearsal?.upstream ?? R37_ROUTE.endpoint,
    apiKey,
    allowLoopbackUpstream: rehearsal !== null,
  });
  const loopbackRoute = `http://127.0.0.1:${relay.port}/chat/completions`;
  const startedAt = Date.now();

  // Ein **relativer** Hostpfad würde relativ zum Projektverzeichnis des
  // Kindes aufgelöst und fände nichts — der Lauf endete stumm, ohne einen
  // Request. Der Aufrufer muss den absoluten Pfad nennen; `verifyRuntime`
  // hat ihn oben bereits gegen den Registry-Eintrag geprüft.
  const child = spawn(path.resolve(options.ompExe), [
    '--no-extensions', '--no-title', '--no-skills',
    `--model=${R37_ROUTE.model}`,
    '--approval-mode=yolo',
    `--tools=bash,${RESTORE_TOOL}`,
    `--max-time=${rehearsal?.maxTime ?? 240}`,
    `--config=${overlayPath}`,
    `--extension=${EXTENSION}`,
    '-p',
    R37_LIVE_TASK.prompt,
  ], {
    cwd: project,
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(REPO, 'fixtures/tk14-r17-update-suppression.yml'),
      MCO_R37_LEDGER_DIR: ledgerDir,
      MCO_R37_ROUTE: loopbackRoute,
      MCO_R37_ALLOWED_ROUTES: loopbackRoute,
      MCO_R37_MAX_REQUESTS: String(R37_LIVE_BUDGET.providerRequests),
      MCO_R37_ARM: 'r37-live',
      MCO_R37_EXPERIMENT_ID: 'mco-r37-live',
      MCO_R37_E3_APPROVAL: rehearsal === null ? release : 'mco-r37-rehearsal',
      MCO_R37_API_KEY: apiKey,
      MCO_R37_BETA_STORE_DIR: betaStore,
      NO_COLOR: '1',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8').slice(0, 65536); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 8192); });
  const closed = await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill(); resolve({ code: null }); }, rehearsal?.childMs ?? 300_000);
    child.on('error', () => { clearTimeout(timer); resolve({ code: null }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code }); });
  });
  const latencyMs = Date.now() - startedAt;
  await relay.close().catch(() => undefined);

  const after = fingerprintDirectory(productiveHost);
  const reportFile = await readJson(path.join(agentDir, 'tk14-r37-transport-report.json'));
  const permits = await permitsOnDisk(ledgerDir).catch(() => []);
  const sessionFiles = await readSessionFiles(agentDir);
  const routeConfiguration = await readRouteConfiguration(agentDir);
  const identity = observeModelIdentity(sessionFiles);

  const identityCheck = checkModelIdentity({
    identity,
    expected: R37_ROUTE.model,
    toolsDeclared: true,
    overlay,
  });

  const granted = permits.filter((permit) => permit.outcome !== 'refused');
  const settled = permits.filter((permit) => permit.outcome === 'ok');
  const unanswered = granted.filter((permit) => permit.outcome !== 'ok'
    && permit.outcome !== 'refused');
  const relayAnswered = relay.seen.filter((request) => request.upstreamAnswered === true);
  const relayUsageKnown = relayAnswered.filter((request) => request.usage !== null);
  const upstreamStatuses = relay.seen.map((request) => request.upstreamStatus);
  const http429 = classifyHttp429(relay.seen);

  const checks = [];
  const skipped = [];
  const check = (id, ok, note, unknown = null) => checks.push({
    id, ok: ok === true, note, ...(unknown === null ? {} : { unknown }),
  });
  const notMeasured = (id, note) => skipped.push({ id, note });

  check(
    'the-resolved-model-identity-is-the-expected-one',
    identityCheck.ok === true,
    identityCheck.ok
      ? `resolved ${identity.models.join(', ')}`
      : identityCheck.detail.problems.map((problem) => problem.note).join('; '),
  );
  check(
    'the-beta-was-activated-by-the-configuration',
    reportFile?.beta?.installed === true && reportFile?.beta?.admitted === true,
    'config.jsonc alone activated the beta; no laboratory variable was set',
  );
  check(
    'the-beta-opened-its-own-store',
    typeof reportFile?.beta?.storeDirectory === 'string'
      && sameBetaDirectory(reportFile.beta.storeDirectory, betaStore),
    'the declared beta root and the opened store are one directory',
  );
  check(
    'the-productive-store-was-not-touched',
    before.digest === after.digest && before.entries === after.entries,
    `entries ${before.entries} -> ${after.entries}`,
  );
  check(
    'the-model-emitted-a-structured-tool-call',
    relay.seen.length > 0 && (relay.seen[0]?.toolNames ?? []).includes('bash')
      && relay.seen.some((request) => request.toolResults >= 1),
    'a request carries a tool-role message: the host executed a structured call',
  );
  check(
    'every-provider-request-passed-the-ledger',
    granted.length === relay.seen.length,
    `${relay.seen.length} request(s) at the relay, ${granted.length} permit(s) on the ledger`,
  );
  check(
    'the-budget-was-not-exceeded',
    granted.length <= R37_LIVE_BUDGET.providerRequests
      && relay.seen.length <= R37_LIVE_BUDGET.providerRequests,
    `${granted.length} of ${R37_LIVE_BUDGET.providerRequests} permitted request(s) used`,
  );
  check(
    'the-relay-held-its-own-ceiling',
    relay.overLimit.length === 0 || relay.seen.length === R37_LIVE_BUDGET.providerRequests,
    `${relay.seen.length} forwarded, ${relay.overLimit.length} refused by the relay ceiling`,
  );

  const usageComplete = permits.length > 0
    && unsettledFree(permits)
    && permits.every((permit) => permit.outcome === 'refused' || permit.usage !== null);
  if (permits.length === 0) {
    notMeasured('usage-is-complete', 'no permit exists: nothing was measured');
  } else {
    check(
      'usage-is-complete',
      usageComplete,
      usageComplete
        ? `${settled.length} of ${granted.length} permit(s) carry a measurement`
        : `${granted.length - settled.length} permit(s) ended without a measurement`,
    );
  }

  const answer = stdout.trim();
  const relayModel = relay.seen[0]?.model ?? null;

  const report = {
    schema: R37_LIVE_SCHEMA,
    at: new Date().toISOString(),
    source: rehearsal === null ? 'live' : 'rehearsal',
    verifiableAsLive: rehearsal === null,
    started: true,
    latencyMs,
    exitCode: closed.code,
    budget: R37_LIVE_BUDGET,
    task: R37_LIVE_TASK.id,
    route: {
      requestedModel: R37_ROUTE.model,
      requestedProvider: R37_ROUTE.provider,
      expectedWireModelId: R37_ROUTE.wireModelId,
      observedWireModel: relayModel,
      resolvedModels: identity.models,
      resolvedFallback: identity.fallbacks.length > 0,
      configurationProviders: routeConfiguration.providers,
      configurationModels: routeConfiguration.models,
      endpoint: R37_ROUTE.endpoint,
      upstreamUsed: rehearsal?.upstream ?? R37_ROUTE.endpoint,
      accessModel: R37_ROUTE.accessModel,
      identityOk: identityCheck.ok,
      identityProblems: identityCheck.detail.problems,
      retry: overlay.retry,
      approvalSha256: sha256Of(String(rehearsal === null ? release ?? '' : 'mco-r37-rehearsal')),
    },
    providerRequests: {
      observed: relay.seen.length,
      granted: granted.length,
      settled: settled.length,
      unanswered: unanswered.length,
      dispatched: permits.filter((permit) => permit.dispatched === true).length,
      countersAgree: granted.length === relay.seen.length,
      budget: R37_LIVE_BUDGET.providerRequests,
      peakParallel: relay.peakOpen,
      relayCeilingRefusals: relay.overLimit.length,
      upstreamStatuses,
      usageComplete,
      relayUsageKnown: relayUsageKnown.length,
      permits: permits.map((permit) => ({
        index: permit.index,
        outcome: permit.outcome,
        status: permit.status,
        dispatched: permit.dispatched ?? null,
        usage: permit.usage ?? null,
      })),
    },
    http429,
    toolCalls: {
      real: relay.seen.filter((request) => request.toolResults > 0).length,
      toolResultsSeenByRelay: relay.seen.reduce((sum, request) => sum + request.toolResults, 0),
      toolNames: relay.seen[0]?.toolNames ?? null,
    },
    mco: {
      counters: reportFile?.beta?.counters ?? null,
      countersKnown: reportFile?.beta?.counters !== null
        && reportFile?.beta?.counters !== undefined,
      frameSeen: relay.seen.some((request) => request.frameSeen === true),
      referenceSeen: relay.seen.some((request) => request.referenceSeen === true),
      publishedBytes: publishedBytesOf(relay.seen),
      originalBytes: Buffer.byteLength(original, 'utf8'),
      patchBytes: publishedBytesOf(relay.seen),
      restoredBytes: restoredBytesOf(relay.seen),
      restoredIdentical: restoredBytesOf(relay.seen) === Buffer.byteLength(original, 'utf8'),
      restoreCalls: reportFile?.beta?.counters?.restoreCalls
        ?? relay.seen.reduce((sum, request) => sum + (request.restoreCalls ?? 0), 0),
      restoreFailures: reportFile?.beta?.counters?.restoreFailures ?? null,
      restoreAnswered: relay.seen.some((request) => request.toolResults >= 2),
      observedByBeta: reportFile?.beta?.counters?.observed ?? null,
    },
    store: {
      betaStore,
      productiveHost,
      openedByBeta: reportFile?.beta?.storeDirectory ?? null,
      productiveUntouched: before.digest === after.digest && before.entries === after.entries,
    },
    transport: reportFile?.transport ?? null,
    answer: {
      text: answer.length === 0 ? null : answer.slice(0, 2000),
      empty: answer.length === 0,
      solved: answer.includes('svc-003') && answer.includes('svc-017'),
    },
    checks,
    notMeasured: skipped,
    stderr: stderr.slice(0, 2000),
    ok: checks.every((entry) => entry.ok),
    // Ein Rehearsal prüft die Messkette, nicht den Provider. Sein Urteil
    // heißt `REHEARSAL`, nie `PASS`. Ein HTTP 429 ist in **beiden** Fällen
    // ein Fehlschlag: der Lauf endet fail-closed.
    verdict: http429.observed
      ? 'FAIL'
      : rehearsal !== null
        ? (checks.every((entry) => entry.ok) ? 'REHEARSAL' : 'REHEARSAL_FAILED')
        : (checks.every((entry) => entry.ok) ? 'PASS' : 'FAIL'),
    failureCode: http429.observed ? R37_LIVE_CODES.HTTP_429 : null,
  };
  // Der **Arbeitsbereich** gehört dem Aufrufer. Er wird zurückgegeben, statt
  // im Bericht zu stehen: ein Pfad ist kein Befund, und jede Probe räumt
  // ihren eigenen Lauf weg (`cleanup`). Ein nicht aufgeräumter Lauf
  // hinterlässt mehrere hundert Megabyte pro Durchgang.
  return Object.assign(report, { cleanup: () => rm(temp, { recursive: true, force: true }) });
}

/**
 * Klassifiziert die HTTP-429-Antworten **dieses** Laufs.
 *
 * Die Felder sind das, was eine Antwort tatsächlich hergibt: Status,
 * `retry-after`, ein strukturierter Fehlercode und die Zahl der Requests.
 * Was sie **nicht** hergibt, steht als `null` da — nie als Vermutung.
 *
 * @param {object[]} requests
 * @returns {object}
 */
export function classifyHttp429(requests) {
  const hits = requests.filter((request) => request.upstreamStatus === 429);
  if (hits.length === 0) {
    return {
      observed: false,
      requests: 0,
      retryAfterSeen: false,
      errorCodeSeen: false,
      retryAfter: null,
      errorCode: null,
      // Der Pfad ist **nicht** eingetreten; die Aussage über ihn ist eine
      // Aussage über die Prüfung, nicht über den Provider.
      path: 'not-exercised',
      failClosed: null,
    };
  }
  const retryAfter = hits.map((hit) => hit.retryAfter).find((value) => typeof value === 'string'
    && value.length > 0) ?? null;
  const errorCode = hits.map((hit) => hit.errorCode).find((value) => typeof value === 'string'
    && value.length > 0) ?? null;
  const requestsAfterFirst429 = requests.length - (requests.indexOf(hits[0]) + 1);
  return {
    observed: true,
    requests: hits.length,
    status: 429,
    retryAfterSeen: retryAfter !== null,
    errorCodeSeen: errorCode !== null,
    retryAfter,
    errorCode,
    requestsAfterFirst429,
    // Fail-closed heißt: nach dem ersten 429 geht **kein** Request mehr
    // hinaus.
    failClosed: requestsAfterFirst429 === 0,
    path: 'fail-closed',
  };
}

/**
 * Legt den **Verbrauchsmarker** einer Freigabe an.
 *
 * Das ist die atomare Einmaligkeit, getrennt von der Pin-Prüfung: der
 * Aufrufer nennt den **Digest**, und diese Funktion legt genau eine Datei
 * ausschließlich (`wx`) an. Ein zweiter Aufruf mit demselben Digest
 * scheitert an `EEXIST`.
 *
 * Die Trennung ist Absicht: die Einmaligkeit muss mit einem **Testdigest**
 * prüfbar sein, ohne dass der echte Token je in einem Testprozess liegt.
 *
 * @param {object} options
 * @param {string} options.digest der SHA-256 der Freigabe
 * @param {string} [options.directory] das Ledger-Verzeichnis
 * @param {object} [options.record] zusätzliche Felder des Markers
 * @returns {Promise<{ ok: boolean, code: string|null, note: string|null, file: string|null }>}
 */
export async function consumeMarker({ digest, directory = RELEASE_LEDGER_DIR, record = {} } = {}) {
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
    return { ok: false, code: R37_LIVE_CODES.NO_RELEASE, note: 'no digest to spend', file: null };
  }
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${digest}.json`);
  const body = {
    // Der Token selbst wird **nicht** gespeichert — nur sein Digest.
    approvalSha256: digest,
    consumedAt: new Date().toISOString(),
    processId: process.pid,
    platform: process.platform,
    ...record,
  };
  try {
    await writeFile(file, `${JSON.stringify(body, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') {
      return {
        ok: false,
        code: R37_LIVE_CODES.RELEASE_SPENT,
        note: `the release ${digest.slice(0, 16)}… was already spent (${file})`,
        file,
      };
    }
    return {
      ok: false,
      code: R37_LIVE_CODES.RELEASE_LEDGER_UNREADABLE,
      note: `the release marker could not be written: ${String(error?.code ?? error)}`,
      file,
    };
  }
  return { ok: true, code: null, note: null, file };
}

/**
 * Verbraucht eine Freigabe **nach** der Pin-Prüfung.
 *
 * Die Reihenfolge ist der Vertrag:
 *
 * 1. Ein leerer Token ist keine Freigabe.
 * 2. Ein Token, dessen SHA-256 nicht der Pin ist, ist die **falsche**
 *    Freigabe — er wird abgewiesen, **ohne** einen Marker zu schreiben. Ein
 *    Marker für ihn würde nur die eine echte Freigabe verbrennen.
 * 3. Erst dann entsteht der Marker, ausschließlich (`wx`).
 *
 * Der Rohwert wird **nie** geschrieben — der Dateiname ist sein Digest.
 *
 * @param {string|null} release
 * @param {object} [options]
 * @returns {Promise<{ ok: boolean, code: string|null, note: string|null, file: string|null }>}
 */
export async function spendRelease(release, { directory = RELEASE_LEDGER_DIR } = {}) {
  if (typeof release !== 'string' || release.length === 0) {
    return { ok: false, code: R37_LIVE_CODES.NO_RELEASE, note: 'no release token to spend', file: null };
  }
  const digest = sha256Of(release);
  if (digest !== R37_TOKEN_SHA256) {
    return {
      ok: false,
      code: R37_LIVE_CODES.TOKEN_MISMATCH,
      note: `the token does not hash to ${R37_TOKEN_SHA256.slice(0, 16)}…; nothing was spent`,
      file: null,
    };
  }
  return consumeMarker({
    digest,
    directory,
    record: {
      planSha256: R37_PLAN_SHA256,
      implementationDigest: implementationDigest(),
      budget: R37_LIVE_BUDGET.providerRequests,
      model: R37_ROUTE.model,
    },
  });
}

/**
 * Ob jeder Permit seinen Zustand kennt.
 *
 * @param {object[]} permits
 * @returns {boolean}
 */
function unsettledFree(permits) {
  return permits.every((permit) => permit.outcome !== 'reserved');
}

/**
 * Die **größte** veröffentlichte Werkzeugantwort, die das Relais gesehen hat.
 *
 * @param {object[]} requests
 * @returns {number|null}
 */
function publishedBytesOf(requests) {
  const sizes = requests
    .map((request) => request.publishedBytes)
    .filter((size) => typeof size === 'number' && size > 0);
  if (sizes.length === 0) return null;
  return Math.max(...sizes);
}

/**
 * Die Bytes des **wiederhergestellten** Originals, wie das Relais sie sah.
 *
 * @param {object[]} requests
 * @returns {number|null}
 */
function restoredBytesOf(requests) {
  const sizes = requests
    .map((request) => request.restoredBytes)
    .filter((size) => typeof size === 'number' && size > 0);
  if (sizes.length === 0) return null;
  return Math.max(...sizes);
}

/**
 * Der Text einer Draht-Nachricht.
 *
 * @param {unknown} message
 * @returns {string}
 */
function textOfMessage(message) {
  if (message === null || typeof message !== 'object') return '';
  const content = message.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block !== null && typeof block === 'object' && block.type === 'text')
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('\n');
}

async function readJson(file) {
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readSessionFiles(agentDir) {
  const { readdir } = await import('node:fs/promises');
  const root = path.join(agentDir, 'sessions');
  const files = [];
  const walk = async (directory) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.name.endsWith('.jsonl') || entry.name === 'changes.jsonl') continue;
      files.push(await readFile(full, 'utf8').catch(() => ''));
    }
  };
  await walk(root);
  return files;
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const arg = (name) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : null;
  };
  // Der Token kommt **nicht** aus `argv`: die Kommandozeile ist für andere
  // Prozesse lesbar. Entweder die Umgebung oder eine Datei.
  const releaseFile = arg('--release-file');
  const fileToken = releaseFile === null
    ? null
    : await readFile(path.resolve(releaseFile), 'utf8').catch(() => null);
  const release = typeof fileToken === 'string' && fileToken.trim().length > 0
    ? fileToken.trim()
    : undefined;
  const report = await runR37Live({
    ompExe: arg('--omp'),
    release,
    acknowledged: process.argv.includes('--acknowledge-cost'),
  });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.started === true ? (report.ok && report.verdict === 'PASS' ? 0 : 1) : 2;
}
