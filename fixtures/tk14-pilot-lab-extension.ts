/**
 * TK-14 — the **laboratory extension** of the pilot's MCO arm.
 *
 * The pilot's MCO arm needs an extension which really compresses the
 * tool result and which really persists the original. This file is that
 * extension, and it is deliberately thin: it installs the **production**
 * extension factory — not a laboratory copy of it — with the
 * **laboratory** authority and with the isolated store of the arm.
 *
 * The authority is the important part. The approval which is minted here
 * carries the `laboratory` authority, and a **release** gate refuses it
 * (`MCO_OMP_RELEASE_AUTHORITY_MISMATCH`). The productive per-user store
 * is therefore unreachable from this file: the laboratory authority
 * demands an explicit, validated, isolated store directory, and the
 * platform default is never used for it.
 *
 * It refuses to do anything unless the isolated laboratory marker, an
 * isolated agent home and an isolated store directory are present.
 *
 * Three things are **laboratory-only** and are named here so that the
 * report of the run can say what was measured:
 *
 * - the **store** is the isolated directory of the arm;
 * - the session's data **survives** the session (`retainSessionData`),
 *   because the pilot's restore proof reads the store after the agent's
 *   session ended and the production lifecycle would have purged it;
 * - the **compressor set** and the **summary markers** are the ones the
 *   TK-14 admissibility measurement admitted (`search`, `tabular-config`,
 *   `text-lines` — the same set the offline A/B proof measured). The
 *   product's own defaults are **not** changed here: a registry and a
 *   marker list are product decisions of the release authority, which is
 *   locked.
 *
 * **Every handler is registered synchronously.** The host dispatches the
 * session events to the handlers which are registered when the extension
 * is loaded; a handler which is registered after the first `await` would
 * never see an event.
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
const REPORT_FILE = 'mco-pilot-extension.json';

/** Where the **shape** of the host's tool-result event is written. */
const SHAPE_FILE = 'mco-pilot-tool-result-shape.json';

/** Where the observed handler calls are written. */
const OBSERVED_FILE = 'mco-pilot-observed.json';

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

export default function tk14PilotLabExtension(omp: OmpHost): unknown {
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

  // The **observing proxy**: it forwards everything to the real host API
  // and records which handlers the host called and what they answered.
  // It changes nothing: the extension is installed on the proxy, and the
  // proxy forwards `on` to the host.
  const observed: unknown[] = [];
  const observing = new Proxy(omp, {
    get(target, property, receiver) {
      if (property === 'on') {
        return (event: string, handler: (event: unknown, ctx: unknown) => unknown) => {
          const wrapped = async (payload: unknown, ctx: unknown): Promise<unknown> => {
            observed.push({ event, phase: 'called' });
            const result = await handler(payload, ctx);
            observed.push({
              event,
              phase: 'answered',
              answered: result !== undefined && result !== null,
            });
            void write(OBSERVED_FILE, observed);
            return result;
          };
          target.on(event, wrapped);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });

  // The approval is minted by the **laboratory** authority for the
  // session which the host reports. It is bound to this process, this
  // runtime and this session; it cannot be replayed in another process
  // or another session, and it never opens a release gate.
  const approval = createOmpLaboratoryApproval();
  const installed = installOmpExtension(
    observing as unknown as Record<string, unknown>,
    approval,
    {
      // The isolated store of this arm, named **and** validated: the
      // laboratory authority must never fall back to the platform's
      // per-user default. The factory receives the canonical directory
      // the extension validated — it does not choose a directory of its
      // own.
      storeDirectory,
      createStore: (directory: string) =>
        createDurableStore({ directory, preference: 'files' }),
      // The laboratory keeps the session's data, so that the restore
      // proof can read it after the session ended.
      retainSessionData: true,
      // The **compressor set** of the laboratory: the same set the
      // offline A/B proof measured (`scripts/e3-preflight.mjs`), so that
      // the live run measures the same input on the same compressors.
      registry: createCompressorRegistry([
        ...createCompressorSetA(),
        ...createCompressorSetB(),
      ]),
      // The **summary markers** the safe-patch producer may accept. The
      // product's own list (`[mco-log-summary:v1`, `[mco-diff-summary:v1`)
      // covers the compressors of set A; the three markers below belong
      // to the compressors which the TK-14 admissibility measurement
      // **admitted** (`search`, `tabular-config`, `text-lines`).
      //
      // The `log` compressor of set A carries the **test log** of the R3
      // task, and its marker must be admitted for the live run to
      // publish the compressed log. It was left out of this list while
      // the pilot measured only the `add100.ts` listing; the R3 offline
      // acceptance (`fixtures/tk14-r3-native-probe.ts`) already admitted
      // it and proved the log summary byte for byte.
      //
      // The product's own list is not changed here: a wider list is a
      // decision of the release authority, which is locked. The report of
      // the run says which list was used.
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
    compressorSet: 'set A + set B (the offline A/B proof measured this set)',
    summaryMarkers: [
      LOG_SUMMARY_MARKER,
      DENSE_LINE_SUMMARY_MARKER,
      SEARCH_SUMMARY_MARKER,
      TABULAR_SUMMARY_MARKER,
    ],
    // The **diagnosis** of the compression path: counts and codes only.
    // It says what the path did — how many results were seen, how many
    // were eligible, how many were compressed, and why the others were
    // not. It never carries a payload and never a store reference.
    diagnosis: installed.diagnosis ?? null,
  });

  // The **shape** of the host's tool-result event: the keys only, never
  // the content. The adapter accepts one exact details shape, and the
  // shape of the host is the evidence for it.
  omp.on('tool_result', (event) => {
    const record = (event ?? {}) as Record<string, unknown>;
    const details = record.details;
    const block = Array.isArray(record.content)
      ? (record.content[0] as Record<string, unknown> | undefined)
      : undefined;
    void write(SHAPE_FILE, {
      eventKeys: Object.keys(record),
      detailsKeys: details !== null && typeof details === 'object'
        ? Object.keys(details as Record<string, unknown>)
        : null,
      toolName: record.toolName ?? null,
      isError: record.isError ?? null,
      toolCallId: record.toolCallId ?? null,
      contentBlocks: Array.isArray(record.content) ? record.content.length : null,
      blockKeys: block !== null && typeof block === 'object' ? Object.keys(block) : null,
      textLength: typeof block?.text === 'string' ? block.text.length : null,
    });
    return undefined;
  });

  // The lifecycle report is **evidence**: it says whether the extension
  // was admitted at all, and whether the store was opened and released.
  omp.on('session_shutdown', async () => {
    await installed.settled;
    await write(REPORT_FILE, report());
    return undefined;
  });

  void write(REPORT_FILE, report());
  return installed;
}
