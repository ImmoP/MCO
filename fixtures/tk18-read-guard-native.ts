/**
 * TK-18 native fixture: loads the shipped extension with the guard enabled and
 * logs what the host delivered, so the runner can check the wire instead of
 * trusting a claim.
 */
import { appendFileSync } from 'node:fs';
import path from 'node:path';

import mcoExtension from '../packages/mco-adapter-omp/src/mco-extension.js';

const LOG_FILE = 'p3b-native.jsonl';

interface OmpHost { on(event: string, handler: (e: unknown, c: unknown) => unknown): void }

let installed: { snapshot: () => unknown } | null = null;

function record(entry: unknown): void {
  const d = process.env.PI_CODING_AGENT_DIR;
  if (typeof d !== 'string' || !d) return;
  try { appendFileSync(path.join(d, LOG_FILE), JSON.stringify(entry) + '\n', 'utf8'); } catch {}
}

function wrapping(omp: OmpHost): OmpHost {
  return {
    on(event, handler) {
      omp.on(event, (payload: unknown, context: unknown) => {
        const value = handler(payload, context);
        record({ ev: 'handler', event, returned: value === undefined ? 'undefined' : JSON.stringify(value) });
        return value;
      });
    },
  };
}

export default async function probe(omp: OmpHost): Promise<void> {
  const handle = await mcoExtension(wrapping(omp));
  installed = (handle ?? null) as { snapshot: () => unknown } | null;
  record({ ev: 'installed', active: (handle as any)?.active === true, snapshot: installed?.snapshot() });
  omp.on('tool_result', () => {
    record({ ev: 'snapshot', phase: 'result', snapshot: installed?.snapshot() });
    return undefined;
  });
  omp.on('session_shutdown', () => {
    record({ ev: 'snapshot', phase: 'shutdown', snapshot: installed?.snapshot() });
    return undefined;
  });
}
