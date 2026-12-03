/**
 * TK-11 NATIVE LAB ONLY — never install in a real agent profile.
 *
 * The parent pilot must supply both PI_CODING_AGENT_DIR (isolated temporary
 * profile) and MCO_TK11_PROBE_ALLOW. No real provider, proxy, gateway or
 * restored OriginalStore is involved. This is specifically a test of whether
 * OMP 18.20.0 accepts and PERSISTS the content+details patch.
 *
 * A synthetic candidate is deliberately NOT from a compressor: this hook
 * cannot demonstrate compression quality, persistence or restore semantics.
 */
import { prepareOmpSafePatch } from '../packages/mco-adapter-omp/src/tk11-safe-mode.js';

const CANDIDATE =
  '[mco-log-summary:v1 lines=100 kept=3 omitted=97]\n'
  + 'PASS test/module-000.js\n'
  + '[mco-omitted: 97 lines: passing-test]\n'
  + 'PASS test/module-099.js\n';

export default function tk11NativeProbe(omp: { on: (name: string, handler: (event: unknown) => unknown) => void }) {
  omp.on('tool_result', (event: any) => {
    try {
      if (process.env.MCO_TK11_PROBE_ALLOW !== 'synthetic-local-only'
          || !process.env.PI_CODING_AGENT_DIR
          || event?.toolName !== 'bash' || event?.isError) return undefined;
      if (process.env.MCO_TK11_PROBE_MODE !== 'mutate') return undefined;
      return prepareOmpSafePatch(event, CANDIDATE);
    } catch {
      return undefined;
    }
  });
}
