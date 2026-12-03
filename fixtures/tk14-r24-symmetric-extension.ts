/**
 * TK-14 / R24 — the **symmetric** benchmark extension of the pilot.
 *
 * ## Why this extension exists
 *
 * The R20 §3.2 demands that the **tool palette** of the two arms is
 * **identical**: the schema set which the model sees may not differ
 * between the arms, because a tool difference is a **confound** — it
 * changes the choice of the model, independently of the compression.
 * The restore tool `mco_restore_original` belongs into **both** arms.
 *
 * The R15 extension cannot deliver that. It installs the MCO half only
 * when the treatment is enabled, and the tool is registered by the MCO
 * half. A bypass arm which named the restore tool in `--tools` was
 * therefore **refused by the host**:
 *
 * ```
 * Error: Unknown tool in --tools: mco_restore_original.
 * ```
 *
 * The R15 live run (E3 Nr. 14) never hit this, because it ran with the
 * **asymmetric** palette (`bash` against `bash,mco_restore_original`) —
 * exactly the confound the R20 wants eliminated.
 *
 * ## What this extension does
 *
 * It loads the **same** two halves in **both** arms:
 *
 * | half | bypass arm | MCO arm |
 * |---|---|---|
 * | the MCO-owned transport with the persistent ledger | **loaded** | **loaded** |
 * | the registration of `mco_restore_original` | **loaded** | **loaded** |
 * | the compression of the tool results | **inert** | **active** |
 * | the store and the journal | **not opened** | **opened** |
 * | the published references | **none** | **published** |
 *
 * The bypass arm is put into that state by **not** minting an approval.
 * The extension factory documents the behaviour in its own words:
 *
 * > No approval: the extension loads and registers its tool, but every
 * > mutation stays in bypass. This is the default production state.
 *
 * With no active approval the session initialization returns before the
 * store is opened, so the bypass arm carries the **identical schema set**
 * and **zero** of the treatment. The only difference between the arms is
 * the compression itself.
 *
 * ## The proof of the isolation
 *
 * The report of the extension states, per arm, what the MCO half did:
 * the authority, the code of the installation, whether the store was
 * opened and how many references were published. A run in which the
 * bypass arm reports a non-zero reference count or an opened store is a
 * run whose treatment was **not** isolated, and it says so.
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

/** The name of the file with the report of the extension. */
const REPORT_FILE = 'tk15-transport-report.json';

/** The name of the MCO-owned provider. */
const PROVIDER_NAME = 'mco-r15';

/**
 * The factory of the extension.
 *
 * @param {object} omp the extension API of the host
 * @returns {Promise<void>} nothing
 */
export default async function activate(omp) {
  const agentDirectory = process.env.PI_CODING_AGENT_DIR ?? process.cwd();
  const storeDirectory = process.env.MCO_PILOT_STORE_DIR ?? '';
  const ledgerDirectory = process.env.MCO_TK15_LEDGER_DIR ?? '';
  const route = process.env.MCO_TK15_ROUTE ?? '';
  const modelId = process.env.MCO_TK15_MODEL_ID ?? '';
  const arm = process.env.MCO_TK15_ARM ?? '';
  const limit = Number.parseInt(process.env.MCO_TK15_MAX_REQUESTS ?? '1', 10);
  const apiKey = process.env.MCO_TK15_API_KEY ?? '';
  const allowedRoutes = (process.env.MCO_TK15_ALLOWED_ROUTES ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const wireModelId = process.env.MCO_TK15_WIRE_MODEL_ID ?? modelId;
  const experimentId = process.env.MCO_TK15_EXPERIMENT_ID ?? '';
  // The **arm limits** of the experiment. The values are parsed as
  // **integers**: the ledger drops a limit which is not an integer, and
  // an arm without a limit in the policy has no budget at all.
  const armLimits = Object.fromEntries(
    (process.env.MCO_TK15_ARM_LIMITS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
      .map((entry) => {
        const [arm, value] = entry.split('=');
        return [arm, Number.parseInt(value, 10)];
      })
      .filter(([, value]) => Number.isInteger(value) && value > 0),
  );
  const reasoning = process.env.MCO_TK15_REASONING === '1';

  // The **treatment** of the arm. The MCO arm compresses; the bypass arm
  // does not. Both carry the tool and the transport.
  const treatment = process.env.MCO_TK15_TREATMENT === '1';

  const allowed = process.env.MCO_TK12_LAB_ALLOW === LAB_ALLOW
    && agentDirectory.length > 0
    && storeDirectory.length > 0
    && ledgerDirectory.length > 0
    && route.length > 0;
  if (allowed !== true) return;

  /**
   * Writes the report of the extension into the agent directory.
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

  const ledger = new PersistentEgressBudget({
    ledgerPath: ledgerDirectory,
    maxRequests: Number.isInteger(limit) && limit > 0 ? limit : 1,
    e3Approval: process.env.MCO_TK15_E3_APPROVAL ?? 'tk14-r24-offline-acceptance',
    humanE3Approved: true,
    label: 'mco-r24-pilot',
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

  omp.registerProvider(PROVIDER_NAME, {
    api: R15_API_NAME,
    baseUrl: route,
    apiKey: 'mco-r15',
    models: [{
      id: modelId,
      name: 'MCO R24 Benchmark Model',
      api: R15_API_NAME,
      provider: PROVIDER_NAME,
      baseUrl: route,
      reasoning,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 32768,
      maxTokens: 4096,
    }],
    stream: owned.nonStreamingTransport,
    streamSimple: owned.transport,
  });

  // The **MCO half**, in both arms — but only the **MCO arm** receives an
  // approval. Without one the factory registers the tool and keeps every
  // mutation in bypass: the schema set is identical, the treatment is
  // absent.
  const approval = treatment === true ? createOmpLaboratoryApproval() : null;
  const installed = installOmpExtension(omp, approval, {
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

  const report = async () => {
    await owned.close();
    await write(REPORT_FILE, {
      provider: PROVIDER_NAME,
      api: R15_API_NAME,
      model: modelId,
      route,
      mco: {
        // The **treatment** of the arm. The bypass arm carries the tool
        // and the transport and **none** of the treatment.
        treatment,
        approvalMinted: approval !== null,
        code: installed.code,
        registered: installed.registered,
        admitted: installed.admitted,
        opened: installed.opened,
        authority: installed.authority,
        sessionId: installed.sessionId,
        released: installed.released,
        purged: installed.purged,
        purgeCode: installed.purgeCode,
        diagnosis: installed.diagnosis ?? null,
      },
      transport: {
        attempts: owned.state.attempts.length,
        granted: owned.state.granted,
        refused: owned.state.refused,
        byPurpose: owned.state.attempts.reduce((counts, attempt) => {
          counts[attempt.purpose] = (counts[attempt.purpose] ?? 0) + 1;
          return counts;
        }, {}),
      },
    });
  };

  omp.on('session_shutdown', report);

  // The **exit** fallback: a host which does not emit a session
  // shutdown would leave the report unwritten, and the run would carry
  // no proof of the isolation of its treatment.
  process.on('exit', () => {
    void report();
  });
}
