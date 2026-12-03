/**
 * TK-14 / R3 — LAB-ONLY native OMP probe for the **offline acceptance of
 * the two reproducible tasks**.
 *
 * **NEVER install, bundle or ship this file.** It is the disposable half
 * of an explicitly marked offline laboratory.
 *
 * It is the **TK-12 contract probe** with one difference: it installs the
 * **production** extension factory with the **laboratory** authority and
 * with the arm's **isolated** store, and it writes the **diagnosis** of
 * the compression path next to the lifecycle record.
 *
 * Two things make it a laboratory and not a product:
 *
 * 1. It refuses to do anything at all unless the laboratory marker, an
 *    isolated agent home and an isolated store directory are present.
 * 2. It writes **content-free** observations only: counts and codes. No
 *    payload, no secret and no complete store reference is ever written.
 *
 * The extension is what the acceptance drives: the **host** executes the
 * bash tool, the hook sees the tool result, MCO compresses it, and the
 * agent receives the compressed bytes. The mock is only the model.
 */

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
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const LAB_ALLOW = 'isolated-local-lab-only';

/** Where the lifecycle report of this run is written. */
const REPORT_FILE = 'mco-r3-extension.json';

interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
  registerTool(tool: unknown): void;
  getAllTools?(): unknown[];
}

/** The isolated laboratory of this run, or nothing at all. */
function laboratoryAllowed(): boolean {
  return process.env.MCO_TK12_LAB_ALLOW === LAB_ALLOW
    && typeof process.env.PI_CODING_AGENT_DIR === 'string'
    && process.env.PI_CODING_AGENT_DIR.length > 0
    && typeof process.env.MCO_PILOT_STORE_DIR === 'string'
    && process.env.MCO_PILOT_STORE_DIR.length > 0;
}

export default function tk14R3NativeProbe(omp: OmpHost): unknown {
  if (!laboratoryAllowed()) return undefined;
  const storeDirectory = process.env.MCO_PILOT_STORE_DIR as string;
  const agentDirectory = process.env.PI_CODING_AGENT_DIR as string;
  const write = async (file: string, value: unknown) => {
    await writeFile(
      path.join(agentDirectory, file),
      JSON.stringify(value, null, 2),
      'utf8',
    ).catch(() => undefined);
  };

  const approval = createOmpLaboratoryApproval();
  const installed = installOmpExtension(
    omp as unknown as Record<string, unknown>,
    approval,
    {
      // The isolated store of this arm, named **and** validated: the
      // laboratory authority must never fall back to the platform's
      // per-user default.
      storeDirectory,
      createStore: (directory: string) =>
        createDurableStore({ directory, preference: 'files' }),
      // The laboratory keeps the session's data, so that the acceptance
      // can read the store after the agent's session ended.
      retainSessionData: true,
      // The **compressor set** of the laboratory: set A + set B, the same
      // set the offline A/B proof measured.
      registry: createCompressorRegistry([
        ...createCompressorSetA(),
        ...createCompressorSetB(),
      ]),
      // The summary markers the safe-patch producer may accept. The list
      // is **additive** to the product's own: the log summary belongs to
      // set A and is in the product's list, and the two below belong to
      // the compressors which the TK-14 admissibility measurement
      // admitted. Naming a narrower list would refuse the product's own
      // summaries — and the probe would measure its own configuration
      // instead of the product.
      patchSummaries: [
        LOG_SUMMARY_MARKER,
        DENSE_LINE_SUMMARY_MARKER,
        SEARCH_SUMMARY_MARKER,
        TABULAR_SUMMARY_MARKER,
      ],
    },
  );
  const report = () => ({
    code: installed.code,
    registered: installed.registered,
    admitted: installed.admitted,
    opened: installed.opened,
    authority: installed.authority,
    sessionId: installed.sessionId,
    purged: installed.purged,
    purgeCode: installed.purgeCode,
    released: installed.released,
    closeCode: installed.closeCode,
    /**
     * The **diagnosis** of the compression path: counts and codes only.
     * It never carries a payload and never a store reference.
     */
    diagnosis: installed.diagnosis ?? null,
  });

  omp.on('session_shutdown', async () => {
    await installed.settled;
    await write(REPORT_FILE, report());
    return undefined;
  });

  void write(REPORT_FILE, report());
  return installed;
}
