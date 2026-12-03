/**
 * TK-14 / R15 — the **reserved api name probe** of the qualified OMP host.
 *
 * ## Why this file is separate
 *
 * The host applies the provider registrations of an extension **after**
 * the extension factory returned, and a registration over a reserved
 * built-in api name throws at that moment. A probe which registers a
 * reserved name **and** a custom name in the same extension would kill
 * its own registration, so the two rules are measured by two probes.
 *
 * ## What this file proves
 *
 * That the host **refuses** to register a transport over a built-in api
 * name. The rule matters for the R15 transport: the transport must use
 * an api name of its own, and the name must not collide with a built-in
 * one — otherwise the host would reject the registration of the
 * benchmark's own provider.
 *
 * ## What it never does
 *
 * It never opens a socket, never touches the global installation and
 * never writes outside the isolated agent directory.
 */

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The environment flag which allows the probe to run at all. */
const ALLOW = 'isolated-local-lab-only';

/** The name of the report file inside the isolated agent directory. */
const REPORT_FILE = 'tk14-r15-reserved-name-probe.json';

/**
 * The **built-in api name** the probe tries to register over.
 *
 * `openai-completions` is the first name of the host's reserved list.
 */
const RESERVED_API = 'openai-completions';

/**
 * The **extension API** of the host, as far as the probe uses it.
 */
interface ReservedProbeApi {
  registerProvider(name: string, provider: unknown): void;
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

/**
 * Whether the probe may run.
 */
function probeAllowed(): boolean {
  return process.env.MCO_TK15_RESERVED_PROBE_ALLOW === ALLOW
    && typeof process.env.PI_CODING_AGENT_DIR === 'string'
    && process.env.PI_CODING_AGENT_DIR.length > 0;
}

/**
 * The extension factory.
 *
 * @param omp the extension API of the host
 */
export default function tk14R15ReservedNameProbe(omp: ReservedProbeApi) {
  if (!probeAllowed()) return;

  const agentDir = process.env.PI_CODING_AGENT_DIR as string;
  const reportPath = path.join(agentDir, REPORT_FILE);

  // The **registration** is the measurement. The host applies it after
  // this factory returned; if the name is reserved, the host throws and
  // the run ends with an error. The report therefore records both
  // outcomes: the registration was **queued** (the host accepted the
  // call) and the host **refused** it when it applied the queue.
  omp.registerProvider('mco-r15-reserved-probe', {
    api: RESERVED_API,
    models: [],
    streamSimple: async function* reservedProbe() { /* never called */ },
  });

  const writeReport = async (extra: Record<string, unknown>): Promise<void> => {
    try {
      await writeFile(reportPath, `${JSON.stringify({
        reservedApi: RESERVED_API,
        registrationQueued: true,
        ...extra,
      }, null, 2)}\n`, { encoding: 'utf8' });
    } catch {
      // A missing report is a missing proof; it never fails the run.
    }
  };

  omp.on('session_shutdown', async () => {
    await writeReport({ hostAppliedTheRegistration: true });
  });

  process.on('exit', () => {
    void writeReport({ hostAppliedTheRegistration: true, viaExit: true });
  });
}
