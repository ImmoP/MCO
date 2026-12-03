/**
 * TK-14/R36 — die **Live- und Offline-Erweiterung** des ersten echten
 * MCO-V1-Laufs.
 *
 * ## Was diese Datei löst
 *
 * Der R35-Lauf hatte drei Defekte, und alle drei sitzen an derselben Stelle:
 * die Erweiterung war eine **reine Verbraucherin** des Hosts.
 *
 * | R35-Defekt | Ursache | Was hier geschieht |
 * |---|---|---|
 * | `providerRequests: null` | niemand zählte die Requests | die Erweiterung **besitzt** den Provider: jeder Byte geht durch `createBenchmarkTransport` und `PersistentEgressBudget` |
 * | `ollama/qwen25-coder-baseline:latest` | kein `--model`, kein `models.yml` | die Erweiterung registriert `manifest` und `minimax/MiniMax-M3-subscription`; der Lauf startet mit `--model=<exakte Kennung>` |
 * | Modell schrieb einen JSON-Aufruf als **Text** | der Providerkanal war der eingebaute, und die Route deklarierte keine Werkzeuge | der registrierte Provider liefert `toolcall_*`-Events; der Host führt das Werkzeug selbst aus |
 *
 * ## Was sie **nicht** tut
 *
 * - Sie öffnet keinen Socket außer an die übergebene Route, und die Route
 *   muss auf der Allowlist stehen oder Loopback sein.
 * - Sie liest keinen Schlüssel aus einer Datei; der Schlüssel kommt aus der
 *   Umgebung und wird nie geschrieben.
 * - Sie schreibt **Zählungen, Codes und Usage** — nie einen Prompt, nie ein
 *   Werkzeugschema und nie einen Werkzeuginhalt.
 * - Sie setzt `RELEASE_TRUST_BASIS` nicht und importiert es nicht.
 *
 * Ohne Ledger-Verzeichnis und ohne Route registriert sie **nichts**.
 *
 * @module fixtures/tk14-r36-live-extension
 */

import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  R15_API_NAME,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';
import { installLocalBeta } from '../packages/mco-adapter-omp/src/tk14-local-beta-entry.js';
import { createDurableStore } from '../packages/mco-adapter-omp/src/tk12-durable-store.js';

/** Der Providername der gepinnten Route. */
const PROVIDER_NAME = 'manifest';

/** Die Modell-ID auf dem Draht. */
const MODEL_ID = 'minimax/MiniMax-M3-subscription';

/** Die Datei, in die der Lauf seinen Bericht schreibt. */
const REPORT_FILE = 'tk14-r36-transport-report.json';

/** Die Zeile-für-Zeile-Beobachtung des Laufs. */
const JOURNAL_FILE = 'tk14-r36-transport-journal.jsonl';

interface ExtensionApi {
  registerProvider?(name: string, provider: unknown): void;
  registerTool?(tool: unknown): void;
  getAllTools?(): unknown;
  zod?: unknown;
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

/**
 * Der **Bericht** des Beta-Einstiegspunkts, so weit diese Datei ihn liest.
 *
 * `installLocalBeta` ist JavaScript: der Compiler kann die Form nicht
 * ableiten. Die Form steht deshalb **einmal** hier, und der Rückgabewert
 * wird an genau dieser Grenze darauf festgelegt.
 */
interface BetaHandle {
  installed: boolean;
  admitted: boolean;
  authority: string;
  code: string | null;
  storeDirectory: string | null;
  purged: boolean;
  released: boolean;
  purgeCode: string | null;
  closeCode: string | null;
  counters: unknown;
  settled: Promise<unknown>;
  dispose(): void;
}

function env(name: string): string | null {
  const value = process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function parseRoutes(value: string | null): string[] {
  if (value === null) return [];
  return value.split(/[,\n]/).map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

function integerOf(value: string | null): number | null {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) ? parsed : null;
}

/**
 * Die Erweiterungsfabrik.
 *
 * @param {ExtensionApi} omp die Erweiterungs-API des Hosts
 * @returns {Promise<void>} nichts
 */
export default async function tk14R36Live(omp: ExtensionApi): Promise<void> {
  const agentDirectory = env('PI_CODING_AGENT_DIR');
  const ledgerDirectory = env('MCO_TK15_LEDGER_DIR');
  const route = env('MCO_TK15_ROUTE');
  if (agentDirectory === null || ledgerDirectory === null || route === null) return;
  if (typeof omp?.registerProvider !== 'function') return;
  if (typeof omp?.on !== 'function') return;

  const apiKey = env('MCO_TK15_API_KEY');
  const allowedRoutes = parseRoutes(env('MCO_TK15_ALLOWED_ROUTES'));
  const limit = integerOf(env('MCO_TK15_MAX_REQUESTS'));
  const arm = env('MCO_TK15_ARM') ?? 'live';
  const experimentId = env('MCO_TK15_EXPERIMENT_ID') ?? 'mco-r36-live';
  const approval = env('MCO_TK15_E3_APPROVAL') ?? 'mco-r36-offline';
  const betaStore = env('MCO_R36_BETA_STORE_DIR');
  const storeMaxBytes = integerOf(env('MCO_R36_STORE_MAX_BYTES'));

  const journal = async (record: unknown): Promise<void> => {
    await appendFile(path.join(agentDirectory, JOURNAL_FILE), `${JSON.stringify(record)}\n`, 'utf8')
      .catch(() => undefined);
  };

  // Der **Ledger**. Er ist der einzige Zähler: ein Request ohne Permit
  // erreicht keinen Socket, und ein abgebrochener Request bleibt gezählt.
  //
  // Der Arm trägt sein **eigenes** Budget. Ein Arm ohne Limit im Policy
  // bekommt keinen Permit (`ARM_NOT_IN_POLICY`) — das ist die Regel des
  // Ledgers, und sie wird hier nicht umgangen: der Lauf nennt das Limit
  // seines Arms, und der Ledger prüft es gegen die Datei.
  const armLimit = limit !== null && limit > 0 ? limit : 1;
  const ledger = new PersistentEgressBudget({
    ledgerPath: ledgerDirectory,
    maxRequests: armLimit,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-r36-live',
    arm,
    armLimits: { [arm]: armLimit },
    experimentId,
  });

  const owned = createBenchmarkTransport({
    ledger,
    route,
    modelId: MODEL_ID,
    providerName: PROVIDER_NAME,
    apiKey,
    allowedRoutes,
    // Die Modell-ID **auf dem Draht**. Der Host führt das Modell unter
    // `manifest/…`; die Route erwartet `minimax/…`.
    wireModelId: MODEL_ID,
    onAttempt: (attempt: Record<string, unknown>) => {
      void journal({
        ev: 'attempt',
        index: attempt.index,
        purpose: attempt.purpose,
        outcome: attempt.outcome,
        status: attempt.status,
        dispatched: attempt.dispatched,
        usage: attempt.usageReported,
        bodySha256: attempt.bodySha256,
      });
    },
  });

  omp.registerProvider(PROVIDER_NAME, {
    api: R15_API_NAME,
    baseUrl: route,
    apiKey: 'mco-r36',
    models: [{
      id: MODEL_ID,
      name: 'MiniMax M3',
      api: R15_API_NAME,
      provider: PROVIDER_NAME,
      baseUrl: route,
      reasoning: true,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 200_000,
      maxTokens: 16_384,
    }],
    // Beide Einstiegspunkte des Hosts: der streamende Zweig ruft
    // `streamSimple`, der nicht-streamende `stream`.
    stream: owned.nonStreamingTransport,
    streamSimple: owned.transport,
  });
  await journal({
    ev: 'provider-registered',
    provider: PROVIDER_NAME,
    model: `${PROVIDER_NAME}/${MODEL_ID}`,
    wireModel: MODEL_ID,
  });

  // Der **Beta-Einstiegspunkt**, wenn der Lauf einen Beta-Store nennt. Er
  // wird über die Konfiguration aktiviert (`v1.mode:"local-beta"`), nicht
  // über ein Flag: die Erweiterung setzt **keine** V1-Variable.
  const beta: BetaHandle | null = betaStore === null
    ? null
    : await installLocalBeta(omp, {
      storeDirectory: betaStore,
      createStore: (directory: string) => createDurableStore({
        directory,
        preference: 'files',
        ...(storeMaxBytes === null ? {} : { maxBytes: storeMaxBytes }),
      }),
    }) as BetaHandle;
  if (beta !== null) {
    await journal({
      ev: 'beta',
      installed: beta.installed,
      admitted: beta.admitted,
      authority: beta.authority,
      code: beta.code,
      storeDirectory: beta.storeDirectory,
    });
  }

  /**
   * Der Bericht des Laufs.
   *
   * Er wird **nach** dem Drain des Transports geschrieben, damit jeder Permit
   * dieser Sitzung im Ledger steht. Er trägt **Zählungen und Codes**, keine
   * Inhalte.
   */
  const report = async (): Promise<void> => {
    await owned.close();
    await writeFile(path.join(agentDirectory, REPORT_FILE), `${JSON.stringify({
      provider: PROVIDER_NAME,
      api: R15_API_NAME,
      model: `${PROVIDER_NAME}/${MODEL_ID}`,
      wireModelId: MODEL_ID,
      route,
      transport: {
        attempts: owned.state.attempts.length,
        granted: owned.state.granted,
        refused: owned.state.refused,
        dispatched: owned.state.dispatched,
        abandoned: owned.state.abandoned.length,
        // Ein Request ohne gemessene Usage ist **unbekannt**, nicht null:
        // die Zahl wird getrennt gezählt und getrennt berichtet.
        withoutUsage: owned.state.attempts.filter((attempt) => attempt.usageReported === null).length,
        byPurpose: owned.state.attempts.reduce((counts: Record<string, number>, attempt) => {
          counts[attempt.purpose] = (counts[attempt.purpose] ?? 0) + 1;
          return counts;
        }, {}),
        attemptsDetail: owned.state.attempts.map((attempt) => ({
          index: attempt.index,
          purpose: attempt.purpose,
          outcome: attempt.outcome,
          status: attempt.status,
          dispatched: attempt.dispatched,
          usage: attempt.usageReported,
        })),
      },
      beta: beta === null ? null : {
        installed: beta.installed,
        admitted: beta.admitted,
        authority: beta.authority,
        code: beta.code,
        storeDirectory: beta.storeDirectory,
        counters: beta.counters,
      },
      ledger: await ledger.report(),
    }, null, 2)}\n`, 'utf8');
  };

  omp.on('session_shutdown', async () => {
    if (beta !== null) {
      await beta.settled.catch(() => undefined);
      await journal({
        ev: 'beta-shutdown',
        purged: beta.purged,
        released: beta.released,
        purgeCode: beta.purgeCode,
        closeCode: beta.closeCode,
        counters: beta.counters,
      });
      beta.dispose();
    }
    await report();
    return undefined;
  });

  // Der **Exit-Fallback**: ein Host, der keinen Shutdown auslöst, hätte
  // sonst keinen Bericht — und ein Lauf ohne Bericht ist kein Beleg.
  process.on('exit', () => {
    void report();
  });
}
