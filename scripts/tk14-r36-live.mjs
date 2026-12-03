#!/usr/bin/env node
/**
 * TK-14/R36 — der **freigabepflichtige Live-Lauf** des MCO-V1-Local-Beta.
 *
 * ## Warum dieser Lauf den R35-Runner ersetzt
 *
 * R35 hat vier Dinge nicht getan, und alle vier sind hier erzwungen:
 *
 * | R35 | R36 |
 * |---|---|
 * | kein `--model` → der Host löste `ollama/qwen25-coder-baseline:latest` auf | `--model=manifest/minimax/MiniMax-M3-subscription`, und die aufgelöste Identität wird **vor** dem Urteil geprüft |
 * | `providerRequests: null` | ein persistenter Ledger nimmt jeden Permit **vor** dem Socket, plus ein Relais, das unabhängig zählt |
 * | kein Retry-Bound → der Host fragte bis zu zwölfmal | `retry: {enabled:false,maxRetries:0,modelFallback:false}` als prozesslokale Überlagerung |
 * | der Bericht schätzte Unbekanntes als Null | jeder nicht gemessene Wert ist `null` **mit** dem Grund |
 *
 * ## Die zwei Zähler
 *
 * Der **Ledger** zählt die Permits, das **Relais** zählt die Bytes, die es
 * wirklich weitergereicht hat. Ein Lauf, in dem beide Zahlen auseinander
 * liegen, ist kein PASS — die Differenz ist der ganze Zweck der Gegenprobe.
 *
 * ## Die Freigabe
 *
 * Ohne `--i-have-live-release <token>` **und** `--acknowledge-cost` startet
 * der Lauf **keinen** Socket. Der Token wird nicht protokolliert und nicht
 * gespeichert; nur sein SHA-256 steht im Bericht.
 *
 * ## Was er nie tut
 *
 * - Er folgt keinem Redirect, wiederholt keinen Request und wechselt kein
 *   Modell.
 * - Er schreibt in keinen produktiven Store; der Beta-Store wird als
 *   isoliertes Verzeichnis geprüft.
 * - Er setzt `RELEASE_TRUST_BASIS` nicht.
 *
 * Usage:
 *   node scripts/tk14-r36-live.mjs --omp <abs>/omp.exe
 *     → verdict NOT_RUN, providerRequests 0 (kein Socket)
 *
 *   node scripts/tk14-r36-live.mjs --omp <abs>/omp.exe \
 *     --i-have-live-release MCO-R36-LIVE-1 --acknowledge-cost
 *     (MANIFEST_API_KEY in der Umgebung; ein leeres Environment verweigert)
 *
 * @module scripts/tk14-r36-live
 */

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import { sameBetaDirectory } from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { permitsOnDisk } from './tk14-r31-a5-window.mjs';
import { fingerprintDirectory } from './tk14-r35-local-beta-native.mjs';
import {
  R36_KEY_VARIABLE,
  R36_ROUTE,
  bindingOverlay,
  checkModelIdentity,
  observeModelIdentity,
  providerOf,
  readRouteConfiguration,
  wireModelOf,
} from './tk14-r36-model-identity.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');
const EXTENSION = path.resolve(REPO, 'fixtures/tk14-r36-live-extension.ts');
const RESTORE_TOOL = 'mco_restore_original';
const READ_CALL = 'call_r36_live_read';
const RESTORE_CALL = 'call_r36_live_restore';

/**
 * Wo die **verbrauchten Freigaben** liegen.
 *
 * Gitignored (`.runtime/`), aber persistent über Prozesse: ein zweiter Lauf
 * mit demselben Token findet seinen Marker. Der Pfad ist eine Konstante und
 * kein Argument — ein Lauf, der sein Ziel wählen dürfte, könnte den Marker
 * woandershin legen und die Freigabe wiederverwenden.
 */
const RELEASE_LEDGER_DIR = path.join(REPO, '.runtime', 'r36', 'live-runs');

/** Die Schema-Kennung des Live-Berichts. */
export const R36_LIVE_SCHEMA = 'mco-r36-live/v1';

/**
 * Das **Budget**. Vier Providerrequests: Aufruf, Ergebnis, Antwort, eine
 * Reserve. Es ist eine Konstante und kein Argument — ein fünfter Request ist
 * ein anderer Test.
 *
 * @type {Readonly<object>}
 */
export const R36_LIVE_BUDGET = Object.freeze({
  providerRequests: 4,
  deliberate: 3,
  headroom: 1,
  repeat: 'never',
});

/** Der Freigabetoken, den der Bediener nennen muss. */
export const R36_LIVE_RELEASE_TOKEN = 'MCO-R36-LIVE-1';

/** Die Ablehnungscodes des Laufs. Jeder ist ein Grund, nicht zu starten. */
export const R36_LIVE_CODES = Object.freeze({
  NO_RELEASE: 'MCO_R36_LIVE_NO_RELEASE',
  NO_ACKNOWLEDGEMENT: 'MCO_R36_LIVE_COST_NOT_ACKNOWLEDGED',
  NO_RUNTIME: 'MCO_R36_LIVE_RUNTIME_MISSING',
  NO_KEY: 'MCO_R36_LIVE_NO_KEY',
  INSIDE_REPOSITORY: 'MCO_R36_LIVE_ROOT_INSIDE_REPOSITORY',
  NO_BUDGET: 'MCO_R36_LIVE_BUDGET_INCONSISTENT',
  ROUTE_UNPINNED: 'MCO_R36_LIVE_ROUTE_UNPINNED',
  /**
   * Die Freigabe wurde bereits verbraucht.
   *
   * R35 hinterließ eine **verbrauchte** Freigabe; der nächste Lauf durfte sie
   * nicht wiederverwenden. Ein Token, der beliebig oft gilt, ist keine
   * Freigabe für einen Lauf — er ist eine Dauererlaubnis. Deshalb ist
   * **jeder** Lauf, der einen Socket öffnen will, in `.runtime/r36/live-runs/`
   * registriert, und ein bereits registrierter Lauf verweigert den nächsten.
   */
  RELEASE_SPENT: 'MCO_R36_LIVE_RELEASE_SPENT',
  RELEASE_LEDGER_UNREADABLE: 'MCO_R36_LIVE_RELEASE_LEDGER_UNREADABLE',
});

/**
 * Die Aufgabe. Die Antwort steht in **einer** Zeile, und diese Zeile liegt
 * nachweislich im Ausschnitt von MCO-V1 — `[MESS]` der Offline-Lauf zeigt
 * `svc-003` und `4.0000` im Rahmen.
 *
 * Der Lauf benutzt **dieselbe** Fixture wie der Offline-Test, damit die
 * beiden Läufe vergleichbar sind. Er liest sie im isolierten Arbeitsbereich,
 * nicht im Repository.
 */
export const R36_LIVE_TASK = Object.freeze({
  id: 'r36-live-tool-calling',
  file: 'metrics.txt',
  prompt: 'Read metrics.txt and name every service whose ERROR_RATE is above 2 percent.',
});

/**
 * Die Vorbedingungen. Jede ist ein „nein".
 *
 * @param {object} options
 * @returns {{ ok: boolean, problems: object[] }}
 */
export function checkLivePreconditions({
  ompExe, release, acknowledged, root, model = R36_ROUTE.model,
  endpoint = R36_ROUTE.endpoint, keyInEnvironment = false,
} = {}) {
  const problems = [];
  if (release !== R36_LIVE_RELEASE_TOKEN) {
    problems.push({
      code: R36_LIVE_CODES.NO_RELEASE,
      note: `no live release: pass --i-have-live-release ${R36_LIVE_RELEASE_TOKEN}`,
    });
  }
  if (acknowledged !== true) {
    problems.push({
      code: R36_LIVE_CODES.NO_ACKNOWLEDGEMENT,
      note: 'the operator did not acknowledge the cost (`--acknowledge-cost`)',
    });
  }
  if (typeof ompExe !== 'string' || path.basename(ompExe).toLowerCase() !== 'omp.exe') {
    problems.push({ code: R36_LIVE_CODES.NO_RUNTIME, note: 'the pinned omp.exe is required' });
  }
  if (root !== undefined && typeof root === 'string'
      && path.resolve(root).toLowerCase().startsWith(REPO.toLowerCase())) {
    problems.push({
      code: R36_LIVE_CODES.INSIDE_REPOSITORY,
      note: 'the study root must be outside the repository',
    });
  }
  if (R36_LIVE_BUDGET.deliberate + R36_LIVE_BUDGET.headroom
      !== R36_LIVE_BUDGET.providerRequests) {
    problems.push({ code: R36_LIVE_CODES.NO_BUDGET, note: 'the budget parts do not add up' });
  }
  // Die Anwesenheit des Schlüssels wird **gemessen**, nicht behauptet.
  //
  // Ein CLI-Schalter `--key-present` war eine Zusicherung des Bedieners über
  // eine Tatsache, die das Skript selbst prüfen kann. Sie war falsch: ein
  // Aufruf mit gesetztem Schalter und einem Schlüssel in der Umgebung startete
  // einen echten Request. Der Schalter ist entfernt; der Lauf liest die
  // Umgebung und verweigert, wenn sie leer ist.
  if (keyInEnvironment !== true) {
    problems.push({
      code: R36_LIVE_CODES.NO_KEY,
      note: `${R36_KEY_VARIABLE} is not in the environment of this process`,
    });
  }
  // Die Route ist **gepinnt**. Ein anderer Provider oder ein anderes Modell
  // wäre ein anderer Lauf, und der Bericht würde ihn nicht mehr mit den
  // historischen Messungen vergleichbar machen.
  if (providerOf(model) !== R36_ROUTE.provider || wireModelOf(model) !== R36_ROUTE.wireModelId) {
    problems.push({
      code: R36_LIVE_CODES.ROUTE_UNPINNED,
      note: `${String(model)} is not ${R36_ROUTE.model}`,
    });
  }
  if (endpoint !== R36_ROUTE.endpoint) {
    problems.push({
      code: R36_LIVE_CODES.ROUTE_UNPINNED,
      note: `${String(endpoint)} is not ${R36_ROUTE.endpoint}`,
    });
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Der Bericht eines Laufs, der **nicht** gestartet ist.
 *
 * Er trägt `providerRequests: 0` — das ist keine Schätzung, sondern die
 * Anzahl der Sockets, die dieser Prozess geöffnet hat.
 *
 * @param {object[]} problems
 * @param {object} [extra]
 * @returns {object}
 */
export function notRunning(problems, extra = {}) {
  return {
    schema: R36_LIVE_SCHEMA,
    at: new Date().toISOString(),
    started: false,
    providerRequests: 0,
    budget: R36_LIVE_BUDGET,
    route: {
      requestedModel: R36_ROUTE.model,
      provider: R36_ROUTE.provider,
      wireModelId: R36_ROUTE.wireModelId,
      endpoint: R36_ROUTE.endpoint,
    },
    task: R36_LIVE_TASK.id,
    problems: problems.map((problem) => ({ code: problem.code, note: problem.note })),
    verdict: 'NOT_RUN',
    ...extra,
  };
}

/**
 * Das **Relais**: nimmt den Request auf Loopback an, reicht ihn **einmal** an
 * die gepinnte Route weiter und zählt selbst.
 *
 * Der Transport sieht nur `127.0.0.1`. Damit bleibt die Regel des Transports
 * („loopback oder erlaubte Route") unangetastet, und das Relais ist die
 * unabhängige Gegenprobe zum Ledger: es zählt, was **wirklich** das Haus
 * verlassen hat.
 *
 * @param {object} options
 * @param {string} options.upstream die gepinnte Route
 * @param {string} options.apiKey der Schlüssel (nur im Kopf)
 * @returns {Promise<object>}
 */
export async function startRelay({
  upstream = R36_ROUTE.endpoint, apiKey, allowLoopbackUpstream = false,
} = {}) {
  const target = new URL(upstream);
  // Die Route ist **gepinnt**. Die einzige Ausnahme ist ein Loopback-Ziel,
  // und nur wenn der Aufrufer sie ausdrücklich nennt: das ist die Naht der
  // Offline-Generalprobe, und sie bleibt innerhalb der Maschine.
  const loopbackUpstream = allowLoopbackUpstream === true
    && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
  if (loopbackUpstream !== true && target.hostname !== new URL(R36_ROUTE.endpoint).hostname) {
    throw new TypeError(`${R36_LIVE_CODES.ROUTE_UNPINNED}: the relay may only speak to ${R36_ROUTE.endpoint}`);
  }
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    throw new TypeError(`${R36_LIVE_CODES.NO_KEY}: the relay needs ${R36_KEY_VARIABLE}`);
  }
  /** @type {object[]} */
  const seen = [];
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
      // Die **veröffentlichten** Bytes je Werkzeugergebnis, getrennt nach
      // Art. Der Rahmen und das wiederhergestellte Original sind zwei
      // verschiedene Dinge: das eine ist der Eingriff, das andere sein
      // Beweis. Sie zu addieren wäre eine Zahl ohne Bedeutung.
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
        // Der Rahmen, seine Größe und das wiederhergestellte Original —
        // jede Zahl mit ihrer eigenen Quelle.
        publishedBytes: frameBytes,
        restoredBytes: restoredText.reduce(
          (sum, text) => sum + Buffer.byteLength(text, 'utf8'),
          0,
        ),
        frameSeen: frameBytes > 0,
        // Die **Referenz** ist kein Geheimnis (sie ist session-gebunden und
        // enthält nur IDs), aber sie wird nicht in den Bericht übernommen:
        // der Bericht nennt ihre Existenz, nicht ihren Wert.
        referenceSeen: published.some((text) => /\[mco-ref:[^\]\r\n]+\]/.test(text)),
        restoreCalls: tools.map((tool) => tool?.function?.name ?? tool?.name)
          .filter((name) => name === RESTORE_TOOL).length,
        upstreamStatus: null,
        upstreamAnswered: false,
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
        const text = await answer.text();
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
        record.usage = parsed?.usage ?? null;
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
    port: server.address().port,
    get peakOpen() { return peakOpen; },
    get open() { return open; },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Führt den Live-Lauf aus.
 *
 * @param {object} options
 * @returns {Promise<object>} der Bericht
 */
export async function runR36Live(options = {}) {
  // Die **Generalprobe**: derselbe Ablauf, derselbe Transport, derselbe
  // Ledger, dasselbe Relais — nur das Ziel ist Loopback statt der gepinnten
  // Route. Sie braucht keine Freigabe, weil sie keinen Provider erreicht,
  // und sie ist der einzige Weg, den Live-Bericht **vor** der Freigabe zu
  // prüfen.
  const rehearsal = options.rehearsal ?? null;
  // The presence of the key is a **fact of this process**, not an argument.
  // A rehearsal supplies its own throwaway key; a live run reads the
  // environment.
  const environmentKey = process.env[R36_KEY_VARIABLE];
  const keyInEnvironment = typeof environmentKey === 'string' && environmentKey.length > 0;
  if (rehearsal === null) {
    const checked = checkLivePreconditions({ ...options, keyInEnvironment });
    if (checked.ok !== true) return notRunning(checked.problems);
  }

  const apiKey = typeof options.apiKey === 'string' && options.apiKey.length > 0
    ? options.apiKey
    : (rehearsal?.apiKey ?? environmentKey);
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    return notRunning([{
      code: R36_LIVE_CODES.NO_KEY,
      note: `${R36_KEY_VARIABLE} is not in the environment of this process`,
    }]);
  }

  // **Die Freigabe wird verbraucht, bevor der erste Socket entsteht.**
  //
  // Der Marker liegt in `.runtime/r36/live-runs/` und ist damit an diesen
  // Stand gebunden, nicht an ein temporäres Verzeichnis. Ein zweiter Lauf mit
  // demselben Token findet ihn und verweigert — dieselbe Regel, die R35 für
  // seine Freigabe festhielt, hier technisch durchgesetzt.
  const spend = rehearsal === null
    ? await spendRelease(options.release)
    : { ok: true, code: null, note: null };
  if (spend.ok !== true) {
    return notRunning([{ code: spend.code, note: spend.note }]);
  }

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r36-live-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const betaStore = path.join(temp, 'beta-store');
  const ledgerDir = path.join(temp, 'ledger');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, betaStore, ledgerDir, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }

  // Die Fixture, die der Agent liest. Sie steht im isolierten Projekt, damit
  // der Lauf keinen Repository-Pfad als Werkzeugziel braucht.
  const { fixtureText } = await import('./tk14-r36-tool-calling.mjs');
  const original = fixtureText();
  await writeFile(path.join(project, R36_LIVE_TASK.file), original, 'utf8');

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
  const overlayPath = path.join(agentDir, 'r36-binding.yml');
  await writeFile(overlayPath, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8');

  const relay = await startRelay({
    upstream: rehearsal?.upstream ?? R36_ROUTE.endpoint,
    apiKey,
    allowLoopbackUpstream: rehearsal !== null,
  });
  const loopbackRoute = `http://127.0.0.1:${relay.port}/chat/completions`;
  const startedAt = Date.now();

  const child = spawn(options.ompExe, [
    '--no-extensions', '--no-title', '--no-skills',
    `--model=${R36_ROUTE.model}`,
    '--approval-mode=yolo',
    `--tools=bash,${RESTORE_TOOL}`,
    '--max-time=240',
    `--config=${overlayPath}`,
    `--extension=${EXTENSION}`,
    '-p',
    R36_LIVE_TASK.prompt,
  ], {
    cwd: project,
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(REPO, 'fixtures/tk14-r17-update-suppression.yml'),
      MCO_TK15_LEDGER_DIR: ledgerDir,
      MCO_TK15_ROUTE: loopbackRoute,
      MCO_TK15_ALLOWED_ROUTES: loopbackRoute,
      MCO_TK15_MAX_REQUESTS: String(R36_LIVE_BUDGET.providerRequests),
      MCO_TK15_ARM: 'live',
      MCO_TK15_EXPERIMENT_ID: 'mco-r36-live',
      MCO_TK15_E3_APPROVAL: R36_LIVE_RELEASE_TOKEN,
      MCO_TK15_API_KEY: apiKey,
      MCO_R36_BETA_STORE_DIR: betaStore,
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
    const timer = setTimeout(() => { child.kill(); resolve({ code: null }); }, 300_000);
    child.on('error', () => { clearTimeout(timer); resolve({ code: null }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code }); });
  });
  const latencyMs = Date.now() - startedAt;
  await relay.close().catch(() => undefined);

  const after = fingerprintDirectory(productiveHost);
  const reportFile = await readJson(path.join(agentDir, 'tk14-r36-transport-report.json'));
  const permits = await permitsOnDisk(ledgerDir).catch(() => []);
  const sessionFiles = await readSessionFiles(agentDir);
  const routeConfiguration = await readRouteConfiguration(agentDir);
  const identity = observeModelIdentity(sessionFiles);

  // Die **Identitätsprüfung** läuft vor dem Urteil. Ein Lauf, dessen Modell
  // nicht das erwartete ist, wird nicht als Messung berichtet.
  const identityCheck = checkModelIdentity({
    identity,
    expected: R36_ROUTE.model,
    toolsDeclared: true,
    overlay,
  });

  const granted = permits.filter((permit) => permit.outcome !== 'refused');
  const settled = permits.filter((permit) => permit.outcome === 'ok');
  const unanswered = granted.filter((permit) => permit.outcome !== 'ok'
    && permit.outcome !== 'refused');
  const relayAnswered = relay.seen.filter((request) => request.upstreamAnswered === true);
  const relayUsageKnown = relayAnswered.filter((request) => request.usage !== null);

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
    granted.length > 0 && granted.length === relay.seen.length,
    `${relay.seen.length} request(s) at the relay, ${granted.length} permit(s) on the ledger`,
  );
  check(
    'the-budget-was-not-exceeded',
    granted.length <= R36_LIVE_BUDGET.providerRequests
      && relay.seen.length <= R36_LIVE_BUDGET.providerRequests,
    `${granted.length} of ${R36_LIVE_BUDGET.providerRequests} permitted request(s) used`,
  );

  // Ein Request, dessen Usage niemand gemessen hat, macht die
  // Usage-Vollständigkeit **unbekannt** — nicht vollständig.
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
  const storeIsolation = {
    betaStore,
    productiveHost,
    openedByBeta: reportFile?.beta?.storeDirectory ?? null,
    productiveUntouched: before.digest === after.digest && before.entries === after.entries,
  };

  const report = {
    schema: R36_LIVE_SCHEMA,
    at: new Date().toISOString(),
    // Woher der Lauf seine Bytes bekam. `live` heißt: die gepinnte Route.
    // `rehearsal` heißt: derselbe Ablauf gegen Loopback — ein Beleg für die
    // Messkette, **nicht** für den Provider.
    source: rehearsal === null ? 'live' : 'rehearsal',
    // Ein Rehearsal ist **nie** ein PASS des Live-Nachweises.
    verifiableAsLive: rehearsal === null,
    started: true,
    latencyMs,
    exitCode: closed.code,
    budget: R36_LIVE_BUDGET,
    task: R36_LIVE_TASK.id,
    // Das **tatsächliche** Provider-/Modellpaar, getrennt nach Quelle.
    route: {
      requestedModel: R36_ROUTE.model,
      requestedProvider: R36_ROUTE.provider,
      expectedWireModelId: R36_ROUTE.wireModelId,
      // Was das Relais auf dem Draht gesehen hat.
      observedWireModel: relayModel,
      // Was der Host aufgelöst hat.
      resolvedModels: identity.models,
      resolvedFallback: identity.fallbacks.length > 0,
      // Was `models.yml` erlaubt hätte. Die leere Datei ist der Beweis, dass
      // die Route aus der Erweiterung kommt und nicht aus dem Katalog.
      configurationProviders: routeConfiguration.providers,
      configurationModels: routeConfiguration.models,
      // Die **gepinnte** Route und das Ziel, das das Relais tatsächlich
      // benutzt hat. Ein Rehearsal nennt hier Loopback — der Unterschied ist
      // im Bericht sichtbar, nicht weggelassen.
      endpoint: R36_ROUTE.endpoint,
      upstreamUsed: rehearsal?.upstream ?? R36_ROUTE.endpoint,
      accessModel: R36_ROUTE.accessModel,
      identityOk: identityCheck.ok,
      identityProblems: identityCheck.detail.problems,
      approvalSha256: createHash('sha256')
        .update(String(options.release ?? ''), 'utf8').digest('hex'),
    },
    providerRequests: {
      // Die Zahl, die das Relais gesehen hat: was das Haus verlassen hat.
      observed: relay.seen.length,
      // Die Zahl, die der Ledger vergab: der Vertrag vor dem Socket.
      granted: granted.length,
      settled: settled.length,
      unanswered: unanswered.length,
      // Die Requests, die der Transport als **gesendet** markiert hat.
      dispatched: permits.filter((permit) => permit.dispatched === true).length,
      // Ob die beiden Zähler übereinstimmen. `false` ist ein Befund.
      countersAgree: granted.length === relay.seen.length,
      budget: R36_LIVE_BUDGET.providerRequests,
      peakParallel: relay.peakOpen,
      // Usage: gemessen oder unbekannt — nie geschätzt.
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
    toolCalls: {
      // Ein Werkzeugaufruf ist sichtbar als Werkzeugergebnis im nächsten
      // Request. Ohne Werkzeugschema kann es keinen geben.
      real: relay.seen.filter((request) => request.toolResults > 0).length,
      toolResultsSeenByRelay: relay.seen.reduce((sum, request) => sum + request.toolResults, 0),
      toolNames: relay.seen[0]?.toolNames ?? null,
    },
    mco: {
      // Der Bericht der Erweiterung ist die einzige Quelle für die
      // V1-Zähler; fehlt er, ist der Wert **unbekannt**, nicht null.
      counters: reportFile?.beta?.counters ?? null,
      countersKnown: reportFile?.beta?.counters !== null
        && reportFile?.beta?.counters !== undefined,
      // Was das Relais **auf dem Draht** gesehen hat: der Rahmen, seine
      // Größe, die Referenz und der Restore-Aufruf. Diese Werte sind
      // gemessen, nicht aus einem Zähler abgeleitet.
      frameSeen: relay.seen.some((request) => request.frameSeen === true),
      referenceSeen: relay.seen.some((request) => request.referenceSeen === true),
      // Die Größe des **Rahmens** — der Eingriff, den das Modell sieht.
      publishedBytes: publishedBytesOf(relay.seen),
      // Die Bytes **vor** dem Eingriff: was der Host dem Hook angeboten hat.
      originalBytes: Buffer.byteLength(original, 'utf8'),
      // Der Patch ist der Rahmen selbst. Ein zweiter Wert wäre eine zweite
      // Quelle für dieselbe Zahl, also wird dieselbe Messung benannt.
      patchBytes: publishedBytesOf(relay.seen),
      // Das **wiederhergestellte** Original, getrennt gemessen. Es ist der
      // Beweis des Patches, nicht ein Teil von ihm.
      restoredBytes: restoredBytesOf(relay.seen),
      restoredIdentical: restoredBytesOf(relay.seen) === Buffer.byteLength(original, 'utf8'),
      restoreCalls: reportFile?.beta?.counters?.restoreCalls
        ?? relay.seen.reduce((sum, request) => sum + (request.restoreCalls ?? 0), 0),
      restoreFailures: reportFile?.beta?.counters?.restoreFailures ?? null,
      // Ob der Restore-Aufruf **beantwortet** wurde: ein Aufruf ohne Antwort
      // ist ein Fehler, kein Erfolg.
      restoreAnswered: relay.seen.some((request) => request.toolResults >= 2),
      // Wie viele `tool_result`-Events die Beta gesehen hat. Sie ist die
      // einzige Quelle; ohne Bericht ist der Wert unbekannt.
      observedByBeta: reportFile?.beta?.counters?.observed ?? null,
    },
    store: storeIsolation,
    transport: reportFile?.transport ?? null,
    answer: {
      text: answer.length === 0 ? null : answer.slice(0, 2000),
      empty: answer.length === 0,
      // Die Aufgabe gilt als gelöst, wenn die Antwort **beide** Zeilen
      // nennt. Die Prüfung ist eine Zeichenkette, keine Bewertung.
      solved: answer.includes('svc-003') && answer.includes('svc-017'),
    },
    checks,
    notMeasured: skipped,
    stderr: stderr.slice(0, 2000),
    ok: checks.every((entry) => entry.ok),
    // Ein Rehearsal prüft die Messkette, nicht den Provider. Sein Urteil
    // heißt deshalb `REHEARSAL`, nie `PASS`: ein PASS wäre der Live-Nachweis,
    // und den kann nur ein Lauf gegen die gepinnte Route geben.
    verdict: rehearsal !== null
      ? (checks.every((entry) => entry.ok) ? 'REHEARSAL' : 'REHEARSAL_FAILED')
      : (checks.every((entry) => entry.ok) ? 'PASS' : 'FAIL'),
    temp,
  };
  return report;
}

/**
 * Die **größte** veröffentlichte Werkzeugantwort, die das Relais gesehen hat.
 *
 * Der Rahmen einer Sitzung ist der Ausschnitt **eines** Ergebnisses; die
 * größte gesehene Antwort ist deshalb die Größe des Rahmens. `null` heißt:
 * keine Werkzeugantwort war sichtbar — unbekannt, nicht null Bytes.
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
 * Das ist der Beweis des Rahmens: der Restore-Aufruf des Modells liefert die
 * Bytes, die der Hook verdrängt hat. `null` heißt: kein Restore war sichtbar
 * — unbekannt, nicht null Bytes.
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
 * Verbraucht die **Freigabe** eines Live-Laufs, bevor ein Socket entsteht.
 *
 * Die Freigabe ist der Token; ihr Verbrauch ist eine Datei, deren Name sein
 * SHA-256 ist. Die Datei wird **ausschließlich** angelegt (`wx`): zwei
 * Prozesse können denselben Token nicht beide verbrauchen, und ein zweiter
 * Lauf mit demselben Token findet die Datei und startet nicht.
 *
 * Warum das nötig ist: R35 hinterließ eine verbrauchte Freigabe, und ein
 * Token, der beliebig oft gilt, ist keine Freigabe für **einen** Lauf. Der
 * Marker liegt in `.runtime/r36/live-runs/`, also gitignored und trotzdem
 * persistent über Prozesse hinweg.
 *
 * @param {string|null} release der Token
 * @returns {Promise<{ ok: boolean, code: string|null, note: string|null, file: string|null }>}
 */
export async function spendRelease(release, { directory = RELEASE_LEDGER_DIR } = {}) {
  if (typeof release !== 'string' || release.length === 0) {
    return {
      ok: false,
      code: R36_LIVE_CODES.NO_RELEASE,
      note: 'no release token to spend',
      file: null,
    };
  }
  await mkdir(directory, { recursive: true });
  const digest = createHash('sha256').update(release, 'utf8').digest('hex');
  const file = path.join(directory, `${digest}.json`);
  const record = {
    // Der Token selbst wird **nicht** gespeichert — nur sein Digest.
    approvalSha256: digest,
    consumedAt: new Date().toISOString(),
    processId: process.pid,
    platform: process.platform,
    budget: R36_LIVE_BUDGET.providerRequests,
    model: R36_ROUTE.model,
  };
  try {
    await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') {
      return {
        ok: false,
        code: R36_LIVE_CODES.RELEASE_SPENT,
        note: `the release ${digest.slice(0, 16)}… was already spent (${file})`,
        file,
      };
    }
    return {
      ok: false,
      code: R36_LIVE_CODES.RELEASE_LEDGER_UNREADABLE,
      note: `the release marker could not be written: ${String(error?.code ?? error)}`,
      file,
    };
  }
  return { ok: true, code: null, note: null, file };
}

/**
 * Ob jeder Permit seinen Zustand kennt.
 *
 * Ein `reserved`-Permit ist ein Request, über den niemand sagen kann, ob er
 * gesendet wurde. Er ist **unbekannt**, und `usageComplete` darf ihn nicht
 * als vollständig zählen.
 *
 * @param {object[]} permits
 * @returns {boolean}
 */
function unsettledFree(permits) {
  return permits.every((permit) => permit.outcome !== 'reserved');
}
/**
 * Der Text einer Draht-Nachricht.
 *
 * Der Host schickt den Inhalt als Zeichenkette oder als Blockliste; beide
 * Formen kommen vor, und beide werden gelesen, statt eine zu raten.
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
  const report = await runR36Live({
    ompExe: arg('--omp'),
    release: arg('--i-have-live-release'),
    acknowledged: process.argv.includes('--acknowledge-cost'),
    // Kein `--key-present`: die Anwesenheit des Schlüssels wird aus der
    // Umgebung **gemessen**. Ein Schalter dafür wäre eine Behauptung über
    // eine Tatsache, die der Prozess selbst kennt.
  });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.started === true ? (report.ok ? 0 : 1) : 2;
}

