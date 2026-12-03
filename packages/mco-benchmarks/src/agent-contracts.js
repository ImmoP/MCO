import { createHash } from 'node:crypto';

export const CONTRACT_IDS = Object.freeze([
  'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11',
]);

const sha256 = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const wireBody = trace => trace?.rawBody ?? trace;
const roles = request => request?.messages?.map(message => message.role);
const toolMessage = request => request?.messages?.find(message => message.role === 'tool');
const textOf = message => {
  const content = message?.content;
  return typeof content === 'string' ? content
    : Array.isArray(content) ? content.map(item => item.text ?? '').join('') : '';
};

function report(id, passed, note) {
  return { id, passed: Boolean(passed), note: passed ? undefined : note };
}

/**
 * One verifier for OMP and Pi. Snapshots originate from an isolated real-agent
 * runner or deterministic synthetic fixtures; no model, provider or gateway is
 * contacted by this function. It deliberately does not hide failures.
 *
 * Expected shape:
 * { originalText, marker, secretSentinel, baseline:{messages}, passthrough:{messages},
 *   mutate:{messages}, unknownTool:{messages}, session:{role,content,details},
 *   restore:{ok,content,loops}, lost:{lost,error,fallback} }
 */
export function verifyAgentContract(snapshot) {
  const { originalText, marker = '[MCO]', secretSentinel } = snapshot;
  const base = snapshot.baseline;
  const pass = snapshot.passthrough;
  const mutate = snapshot.mutate;
  const baselineTool = toolMessage(base);
  const passthroughTool = toolMessage(pass);
  const mutateTool = toolMessage(mutate);
  const mutatedText = textOf(mutateTool);
  const passthroughText = textOf(passthroughTool);
  const callId = 'call_mco_stable_0001';
  const hasSecret = value => Boolean(secretSentinel) &&
    typeof value === 'string' && value.includes(secretSentinel);
  const sessionText = textOf(snapshot.session);
  const sessionDetails = JSON.stringify(snapshot.session?.details ?? null);
  const badDetails = hasSecret(sessionDetails);

  return [
    report('C1', [base, pass, mutate].every(request =>
      request?.messages?.some(message =>
        message.role === 'assistant' && message.tool_calls?.some(call => call.id === callId)
      ) && toolMessage(request)?.tool_call_id === callId),
    'tool_call ID or tool-result pairing changed'),
    report('C2', [base, pass, mutate].every(request =>
      JSON.stringify(roles(request)) === JSON.stringify(['system', 'user', 'assistant', 'tool'])),
    'message roles/order changed'),
    report('C3', mutatedText.includes(marker) && Buffer.byteLength(mutatedText) < 500 &&
      Buffer.byteLength(originalText) > 500, 'mutated result not bounded or missing marker'),
    report('C4', passthroughText === originalText && !passthroughText.includes(marker) &&
      hasSecret(passthroughText), 'passthrough must remain unmodified'),
    report('C5', snapshot.session?.role === 'toolResult' &&
      sessionText === mutatedText && !hasSecret(sessionText) && !badDetails,
    'session storage exposes raw secret or differs from mutation'),
    report('C6', !hasSecret(mutatedText), 'mutated wire contains secret'),
    report('C7', /not found/i.test(textOf(toolMessage(snapshot.unknownTool))),
    'unknown tool should report not found without interruption'),
    report('C8', sha256(wireBody(base)) === sha256(wireBody(pass)), 'passthrough changed request bytes'),
    report('C9', sha256(wireBody(base)) !== sha256(wireBody(mutate)), 'mutation did not change request bytes'),
    report('C10', snapshot.restore?.ok === true &&
      snapshot.restore.loops === 0 &&
      (snapshot.restore.transport === 'tool' && snapshot.restore.registeredName === 'mco_restore_original' ||
       snapshot.restore.transport === 'mco-uri' && /^mco:\/\/original\/[a-z0-9]+$/.test(snapshot.restore.uri ?? '')) &&
      typeof snapshot.restore.content === 'string',
    'restore is missing, indirect or looping'),
    report('C11', snapshot.lost?.lost === true &&
      (typeof snapshot.lost.error === 'string' && snapshot.lost.error.length > 0 ||
       snapshot.lost.fallback === true),
    'lost original must explicitly fail or safely fall back'),
  ];
}

export function assertAgentContract(snapshot) {
  const results = verifyAgentContract(snapshot);
  const failures = results.filter(result => !result.passed);
  if (failures.length > 0) {
    throw new Error('Agent contracts failed: ' +
      failures.map(result => result.id + ' (' + result.note + ')').join('; '));
  }
  return results;
}
