/**
 * TK-12 LAB-ONLY native OMP 18.20.0 adapter probe.
 *
 * NEVER install/ship this file: it deliberately injects SYNTHETIC evidence
 * into TK-11 for an OFFLINE contract test. That proves hook mechanics only.
 * No actual native attestation, provider authorization or runtime production
 * readiness is established by this file.
 */
import {
  STORE_MODES, createMemoryBackend, createRedactedStore,
} from '../packages/mco-core/src/index.js';
import { createOmpSafeModeGate } from '../packages/mco-adapter-omp/src/tk11-safe-mode.js';
import { createOmpReferenceAdapter } from '../packages/mco-adapter-omp/src/tk12-reference-adapter.js';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const CALL = 'call_mco_stable_0001';
const SENTINEL = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const SUMMARY = '[mco-log-summary:v1 lines=65 kept=3 omitted=62]\n[mco-omitted: 62 lines]\n';
const SESSION_JSONL = JSON.stringify({ type: 'message', message: {
  role: 'toolResult', toolCallId: CALL, toolName: 'bash',
  content: [{ type: 'text', text: SUMMARY }],
  details: {
    wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 10,
    trace: { mco: '[mco-redacted-truncated]', redacted: true, truncated: true },
  },
} });
const MODEL_WIRE = JSON.stringify({ model: 'local-mock', messages: [{ role: 'tool', content: SUMMARY }] });
const BASELINE_WIRE = JSON.stringify({ model: 'local-mock', messages: [] });

function labOnly() {
  return process.env.MCO_TK12_PROBE_ALLOW === 'isolated-local-lab-only'
    && !!process.env.PI_CODING_AGENT_DIR
    && process.env.MCO_TK12_PROBE_MODE === 'mutate';
}

export default function tk12NativeLab(omp: any) {
  // Bypass arm must NOT register additional tools, changing the tool
  // schema on the first model request and invalidating C8 comparison.
  if (!labOnly()) {
    omp.on('tool_result', () => undefined);
    return;
  }

  const gate = createOmpSafeModeGate();
  // Synthetic proof is allowed ONLY in this intentionally non-installable
  // test fixture, never in the product adapter or OMP release bundle.
  const status = gate.attest({
    sessionJsonl: SESSION_JSONL,
    mutatedWireBody: MODEL_WIRE,
    baselineWireBody: BASELINE_WIRE,
    bypassWireBody: BASELINE_WIRE,
    toolCallId: CALL,
    sentinel: SENTINEL,
  });
  if (!status.pass) {
    omp.on('tool_result', () => undefined);
    return;
  }
  const store = createRedactedStore({
    backend: createMemoryBackend(), mode: STORE_MODES.APPLY,
  });
  const adapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' });
  if (!adapter.registerRestoreTool(omp)) {
    omp.on('tool_result', () => undefined);
    return;
  }
  // Snapshot the live host registry at the FIRST provider request, BEFORE
  // the synthetic model calls bash. Captures boolean facts only: no prompt,
  // tool names, schemas, session contents, paths or credentials are persisted.
  // This observation is informational and can NEVER enable TK-11 or TK-12.
  let providerObserved = false;
  let providerSeq = 0;
  let providerWriteQueue: Promise<void> = Promise.resolve();
  omp.on('before_provider_request', async (event: any, ctx: any) => {
    // Correlation id only: SHA-256 over the exact payload OMP serializes to
    // the wire. It carries no prompt, tool, schema or session content. OMP
    // also issues auxiliary provider calls (routing-hint summarisation) to
    // the same endpoint; those never reach this hook, so only the bodies
    // observed here may decide the native advertisement verdict.
    try {
      const payload: unknown = (event as { payload?: unknown } | undefined)?.payload;
      const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      providerWriteQueue = providerWriteQueue.then(async () => {
        providerSeq += 1;
        await writeFile(path.join(process.env.PI_CODING_AGENT_DIR, 'tk12-lab-provider-correlation.jsonl'),
          JSON.stringify({ seq: providerSeq, payloadDigest: digest }) + '\n',
          { encoding: 'utf8', flag: 'a' });
      });
      await providerWriteQueue;
    } catch {
      // A missing correlation id only blocks the pilot's request selection.
    }
    if (providerObserved) return undefined;
    providerObserved = true;
    try {
      const hasName = (entry: any) => entry === 'mco_restore_original'
        || entry?.name === 'mco_restore_original'
        || entry?.definition?.name === 'mco_restore_original';
      const registered = omp.getAllTools?.();
      const active = omp.getActiveTools?.();
      // The upstream OMP 18.20 openai-completions provider passes its
      // constructed params through onPayload, which emits this hook. A
      // missing params.tools here isolates the defect BEFORE HTTP transport.
      // Keep the inspection bounded and only persist boolean metadata.
      const payload = event?.payload;
      const sentTools = Array.isArray(payload?.tools) ? payload.tools : null;
      const snapshot = {
        registeredKnown: Array.isArray(registered),
        activeKnown: Array.isArray(active),
        registered: Array.isArray(registered) && registered.some(hasName),
        active: Array.isArray(active) && active.some(hasName),
        payloadKnown: payload !== null && typeof payload === 'object',
        payloadToolsKnown: sentTools !== null,
        payloadRestoreListed: sentTools !== null && sentTools.some((tool: any) =>
          tool?.type === 'function' && tool?.function?.name === 'mco_restore_original'),
        modelKnown: ctx?.model !== null && typeof ctx?.model === 'object',
        modelApiOpenAI: ctx?.model?.api === 'openai-completions',
        modelSupportsTools: ctx?.model?.supportsTools === true,
      };
      await writeFile(path.join(process.env.PI_CODING_AGENT_DIR, 'tk12-lab-tool-state.json'),
        JSON.stringify(snapshot), { encoding: 'utf8', flag: 'wx' });
    } catch {
      // Diagnostic absence is a static BLOCK, not a reason to bypass policy.
    }
    return undefined;
  });
  omp.on('tool_result', (event: any, ctx: any) => adapter.handleToolResult(event, ctx));

  // Not an unconditional shutdown hook: forced termination is unproven.
  // The actual shutdown-event contract, including ctx and deadline, is a
  // separate TK-12 requirement. This lab does not imply durable purge.
}
