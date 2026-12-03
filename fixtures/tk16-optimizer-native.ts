/**
 * TK-16 — the native fixture of the **tool-call optimizer**.
 *
 * **What it proves.** That the real OMP host delivers `tool_call` and
 * `tool_result` to the optimizer's observers, and that no observer changes a
 * call or a result. The extension is loaded with `-e` from the runner; this
 * fixture adds **one** thing the shipped module cannot: an append-only
 * observation file under `PI_CODING_AGENT_DIR`, so the runner can read what
 * the host delivered instead of trusting a claim about it.
 *
 * **What it does not do.** It does not register a tool, mutate an argument,
 * mutate a result, or answer the host with anything but `undefined`. It reads
 * two paths from the environment — `PI_CODING_AGENT_DIR` — and never a switch:
 * the opt-in is the configuration, exactly as in a normal session.
 */

import { appendFileSync } from 'node:fs';
import path from 'node:path';

import mcoExtension from '../packages/mco-adapter-omp/src/mco-extension.js';

const LOG_FILE = 'tk16-optimizer-probe.jsonl';

interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

let installed: { snapshot: () => object | null } | null = null;

function record(entry: unknown): void {
  const directory = process.env.PI_CODING_AGENT_DIR;
  if (typeof directory !== 'string' || directory.length === 0) return;
  try {
    appendFileSync(path.join(directory, LOG_FILE), JSON.stringify(entry) + '\n', 'utf8');
  } catch {
    // A probe which cannot log must not change the run it observes.
  }
}

/**
 * The observable surface: every event the host delivers, and what the handler
 * answered. The answer is logged because "the observer returns `undefined`" is
 * the shadow-mode claim, and a log is where a run shows it rather than asserts
 * it.
 */
function wrapping(omp: OmpHost): OmpHost {
  return {
    on(event: string, handler: (event: unknown, ctx: unknown) => unknown) {
      omp.on(event, (payload: unknown, context: unknown) => {
        const value = handler(payload, context);
        // `undefined` is not representable in JSON: the flag is the claim.
        record({ ev: 'handler', event, returnedUndefined: value === undefined });
        return value;
      });
    },
  };
}

export default async function tk16Probe(omp: OmpHost): Promise<void> {
  const handle = await mcoExtension(wrapping(omp));
  installed = handle ?? null;
  record({ ev: 'installed', active: handle?.active === true, code: handle?.optimizer?.code ?? null });

  // The counters are read **after every result**: that is the last point at
  // which they are both complete and still owned by the session.
  omp.on('tool_result', () => {
    record({ ev: 'snapshot', phase: 'result', snapshot: installed?.snapshot() ?? null });
    return undefined;
  });

  // Registered **after** the shipped module, so it runs after its `clear()`:
  // an empty record set here is the cleanup, measured rather than claimed.
  omp.on('session_shutdown', () => {
    record({ ev: 'snapshot', phase: 'shutdown', snapshot: installed?.snapshot() ?? null });
    return undefined;
  });
}
