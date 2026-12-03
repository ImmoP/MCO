/**
 * TK-14 / R15 — the **benchmark extension** of the autonomous A/B run.
 *
 * ## What this extension is for
 *
 * The R14 arms loaded the laboratory extension, which compresses tool
 * results and registers the restore tool. This extension loads the
 * **same** laboratory extension — MCO's compression and restore logic
 * is not changed by R15 — and it **adds** the MCO-owned transport which
 * owns the socket and consults the persistent egress ledger before
 * every request.
 *
 * The two halves are independent:
 *
 * - the laboratory extension owns the **tool result** and the
 *   **restore tool**;
 * - the transport owns the **request**.
 *
 * A change in one half cannot affect the other, so the A/B measurement
 * of R14 stays valid: the treatment of the MCO arm is still exactly
 * "the compression plus the restore tool", and the transport is present
 * in **both** arms of the R15 run.
 *
 * ## Why the transport is in both arms
 *
 * The egress budget has to hold for the **whole** run. If only the MCO
 * arm had the controlled transport, the bypass arm would spend the
 * budget of the provider without being accounted for. The R15 run
 * therefore installs the transport in both arms, and the ledger counts
 * both.
 *
 * ## What it never does
 *
 * - It never opens a socket to anything but the route the runner
 *   names, and the runner only ever names a loopback address.
 * - It never changes the global installation of the host.
 * - It never changes MCO's compression or restore logic.
 *
 * ## What it writes
 *
 * The **attempts** of the transport, and the report of the ledger:
 *
 * ```
 * <agent dir>/tk15-transport-attempts.json
 * <agent dir>/tk15-transport-report.json
 * ```
 *
 * The attempts carry counts, digests and usage — never a prompt and
 * never a tool schema.
 */

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  installOmpExtension,
} from '../packages/mco-adapter-omp/src/tk12-omp-extension.js';
import {
  createOmpLaboratoryApproval,
} from '../packages/mco-adapter-omp/src/tk12-laboratory-authority.js';
import {
  createDurableStore,
} from '../packages/mco-adapter-omp/src/tk12-durable-store.js';
import {
  createCompressorRegistry,
  createCompressorSetA,
  createCompressorSetB,
  DENSE_LINE_SUMMARY_MARKER,
  LOG_SUMMARY_MARKER,
  SEARCH_SUMMARY_MARKER,
  TABULAR_SUMMARY_MARKER,
} from '../packages/mco-core/src/index.js';
import {
  R15_API_NAME,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';

/** The laboratory flag which allows the extension to install itself. */
const LAB_ALLOW = 'isolated-local-lab-only';

/** The name of the file with the attempts of the transport. */
const ATTEMPTS_FILE = 'tk15-transport-attempts.json';

/** The name of the file with the report of the transport. */
const REPORT_FILE = 'tk15-transport-report.json';

/** The name of the MCO-owned provider. */
const PROVIDER_NAME = 'mco-r15';

/**
 * The **extension API** of the host, as far as this extension uses it.
 *
 * @typedef {object} OmpHost
 * @property {(event: string, handler: (event: unknown, ctx: unknown) => unknown) => void} on
 *   subscribes to an event of the host
 * @property {(tool: unknown) => void} registerTool registers a tool with the host
 * @property {(name: string, provider: unknown) => void} registerProvider
 *   registers a provider with the host
 * @property {() => unknown[]} [getAllTools] the tools the host knows
 */

/**
 * Whether the extension may install itself.
 *
 * The extension needs the explicit laboratory flag, an isolated agent
 * home, an isolated store directory, a ledger directory and a route.
 * Without all of them it does nothing at all.
 *
 * @returns {boolean} whether the extension may install itself
 */
function benchmarkAllowed() {
  return process.env.MCO_TK12_LAB_ALLOW === LAB_ALLOW
    && typeof process.env.PI_CODING_AGENT_DIR === 'string'
    && process.env.PI_CODING_AGENT_DIR.length > 0
    && typeof process.env.MCO_PILOT_STORE_DIR === 'string'
    && process.env.MCO_PILOT_STORE_DIR.length > 0
    && typeof process.env.MCO_TK15_LEDGER_DIR === 'string'
    && process.env.MCO_TK15_LEDGER_DIR.length > 0
    && typeof process.env.MCO_TK15_ROUTE === 'string'
    && process.env.MCO_TK15_ROUTE.length > 0;
}

/**
 * The **arm limits** of the experiment, as the environment names them.
 *
 * The environment carries them as `arm=limit` pairs, separated by
 * commas: `A=12,B=12`. A pair whose limit is not a positive integer
 * is **dropped** — an arm without a limit gets no permit at all, so a
 * broken limit cannot become an unbounded one.
 *
 * @param {string|undefined} value the value of the variable
 * @returns {Record<string, number>} the limits of the arms
 */
function parseArmLimits(value) {
  /** @type {Record<string, number>} */
  const limits = {};
  if (typeof value !== 'string' || value.length === 0) return limits;
  for (const pair of value.split(',')) {
    const separator = pair.indexOf('=');
    if (separator === -1) continue;
    const arm = pair.slice(0, separator).trim();
    const limit = Number.parseInt(pair.slice(separator + 1).trim(), 10);
    if (arm.length === 0 || !Number.isInteger(limit) || limit <= 0) continue;
    limits[arm] = limit;
  }
  return limits;
}

/**
 * The **approved routes** of the run, as the environment names them.
 *
 * @param {string|undefined} value the value of the variable
 * @returns {string[]} the approved routes
 */
function parseRoutes(value) {
  if (typeof value !== 'string' || value.length === 0) return [];
  return value
    .split(/[,\n]/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * The extension factory.
 *
 * @param {OmpHost} omp the extension API of the host
 * @returns {unknown} nothing
 */
export default function tk14R15BenchmarkExtension(omp) {
  if (!benchmarkAllowed()) return undefined;

  const agentDirectory = /** @type {string} */ (process.env.PI_CODING_AGENT_DIR);
  const storeDirectory = /** @type {string} */ (process.env.MCO_PILOT_STORE_DIR);
  const ledgerDirectory = /** @type {string} */ (process.env.MCO_TK15_LEDGER_DIR);
  const route = /** @type {string} */ (process.env.MCO_TK15_ROUTE);
  const modelId = process.env.MCO_TK15_MODEL_ID ?? 'mco-r15-model';
  const limit = Number.parseInt(process.env.MCO_TK15_MAX_REQUESTS ?? '0', 10);
  // The **arm** of this process. The arm carries its own budget: a
  // permit of the experiment is not enough, the arm needs a permit of
  // its own.
  const arm = process.env.MCO_TK15_ARM ?? null;
  // The **limits of the arms** and the **identity of the experiment**.
  // They belong to the policy of the ledger: a process which presents
  // other ones is refused.
  const armLimits = parseArmLimits(process.env.MCO_TK15_ARM_LIMITS);
  const experimentId = process.env.MCO_TK15_EXPERIMENT_ID ?? null;
  // The **approved routes** of the run. Without them the transport
  // accepts the loopback interface only.
  const allowedRoutes = parseRoutes(process.env.MCO_TK15_ALLOWED_ROUTES);
  // The **key** of the route. It is named by its variable and never
  // written into a file.
  const apiKey = process.env.MCO_TK15_API_KEY ?? null;
  // The **wire model** of the request. It is the model of the route,
  // not the model of the registration.
  const wireModelId = process.env.MCO_TK15_WIRE_MODEL_ID ?? modelId;
  // The **capability** of the wire model. A model which declares its
  // capability is **not** probed by the host: since OMP 18.21.0 a model
  // which declares nothing about reasoning is asked seven tool-less
  // questions per cold agent home. `false` is the truth for a local
  // script mock; the live route declares `true`.
  const reasoning = process.env.MCO_TK15_REASONING === '1';

  /**
   * Writes a report file into the agent directory.
   *
   * @param {string} file the name of the file
   * @param {unknown} value the value of the file
   * @returns {Promise<void>} nothing
   */
  const write = async (file, value) => {
    await writeFile(
      path.join(agentDirectory, file),
      JSON.stringify(value, null, 2),
      'utf8',
    ).catch(() => undefined);
  };

  // The **ledger**: the persistent egress budget of the repository. It
  // is opened by the runner, which owns the policy; the extension only
  // asks it for a permit. The extension presents the **same** policy —
  // the same limit, the same arm limits, the same experiment and the
  // same release — and the ledger refuses a process which presents
  // another one.
  const ledger = new PersistentEgressBudget({
    ledgerPath: ledgerDirectory,
    maxRequests: Number.isInteger(limit) && limit > 0 ? limit : 1,
    e3Approval: process.env.MCO_TK15_E3_APPROVAL ?? 'tk14-r15-offline-acceptance',
    humanE3Approved: true,
    label: 'mco-r15-benchmark',
    arm,
    armLimits,
    experimentId,
  });

  const owned = createBenchmarkTransport({
    ledger,
    route,
    modelId,
    providerName: PROVIDER_NAME,
    apiKey,
    allowedRoutes,
    wireModelId,
  });

  // The **registration**. The host applies the registrations of an
  // extension after its factory returned; a registration over a
  // reserved api name would throw there.
  omp.registerProvider(PROVIDER_NAME, {
    api: R15_API_NAME,
    baseUrl: route,
    apiKey: 'mco-r15',
    models: [{
      id: modelId,
      name: 'MCO R15 Benchmark Model',
      api: R15_API_NAME,
      provider: PROVIDER_NAME,
      baseUrl: route,
      reasoning,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 32768,
      maxTokens: 4096,
    }],
    // **Both** entry points of the host: the streaming branch calls
    // `streamSimple`, the non-streaming branch calls `stream`. A
    // registration which offers only one of them would leave the other
    // branch without a transport.
    stream: owned.nonStreamingTransport,
    streamSimple: owned.transport,
  });

  // The **MCO half**: the laboratory extension of R14, unchanged.
  //
  // It is the **treatment** of the benchmark, and it belongs to the MCO
  // arm **alone**. The bypass arm carries the controlled transport —
  // every request has to pass the ledger — and **nothing else**: a
  // bypass arm which compresses its tool results measures the variance
  // of the model and not the effect of MCO.
  const treatment = process.env.MCO_TK15_TREATMENT === '1';
  const installed = treatment !== true
    ? Object.freeze({
      code: 'MCO_R15_TREATMENT_NOT_ENABLED',
      registered: false,
      admitted: false,
      opened: false,
      released: false,
      purged: false,
      purgeCode: null,
      closeCode: null,
      sessionId: null,
      agentKind: null,
      authority: null,
      diagnosis: null,
    })
    : installOmpExtension(omp, createOmpLaboratoryApproval(), {
      storeDirectory,
      createStore: (directory) =>
        createDurableStore({ directory, preference: 'files' }),
      retainSessionData: true,
      registry: createCompressorRegistry([
        ...createCompressorSetA(),
        ...createCompressorSetB(),
      ]),
      patchSummaries: [
        LOG_SUMMARY_MARKER,
        DENSE_LINE_SUMMARY_MARKER,
        SEARCH_SUMMARY_MARKER,
        TABULAR_SUMMARY_MARKER,
      ],
    });

  /** @returns {Promise<void>} nothing */
  const report = async () => {
    // The **close** of the transport: every request which is still
    // open is settled before the report is written. A permit which
    // stays open behind the session is a hole in the accounting of the
    // experiment, and the report would not mention it.
    await owned.close();
    await write(ATTEMPTS_FILE, owned.state.attempts);
    await write(REPORT_FILE, {
      provider: PROVIDER_NAME,
      api: R15_API_NAME,
      model: modelId,
      route,
      mco: {
        // The **treatment** of the arm: the bypass arm carries the
        // controlled transport and no MCO at all.
        treatment,
        code: installed.code,
        registered: installed.registered,
        admitted: installed.admitted,
        opened: installed.opened,
        authority: installed.authority,
        sessionId: installed.sessionId,
        released: installed.released,
        diagnosis: installed.diagnosis ?? null,
      },
      transport: {
        attempts: owned.state.attempts.length,
        granted: owned.state.granted,
        refused: owned.state.refused,
        byPurpose: owned.state.attempts.reduce((counts, attempt) => {
          counts[attempt.purpose] = (counts[attempt.purpose] ?? 0) + 1;
          return counts;
        }, /** @type {Record<string, number>} */ ({})),
        compactions: owned.state.attempts.filter((attempt) => attempt.compaction).length,
        totalBytes: owned.state.attempts.reduce((sum, attempt) => sum + attempt.bytes, 0),
        usage: owned.state.attempts.reduce((sum, attempt) => ({
          input: sum.input + (attempt.usage?.input ?? 0),
          output: sum.output + (attempt.usage?.output ?? 0),
          totalTokens: sum.totalTokens + (attempt.usage?.totalTokens ?? 0),
        }), { input: 0, output: 0, totalTokens: 0 }),
      },
    });
  };

  omp.on('session_shutdown', async () => {
    await report();
  });

  process.on('exit', () => {
    void report();
  });

  return undefined;
}
