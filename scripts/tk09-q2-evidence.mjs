/**
 * TK-09 -> TK-14 handoff: deterministic, content-free Q2/K2 evidence.
 *
 * This is NOT an A/B harness, validity checker, aggregator or an "actual"
 * usage/cost measurement. It maps already observed product failures to the
 * error class required by spec §10.7 / TC-F5 / TC-F6. TK-14 separately
 * determines whether a measurement run is valid, and aggregates its Q gates.
 */
const LOSS_CODES = new Set(['L1', 'L2', 'L3', 'L4']);
const F6_REASON = 'MCO_COMPRESS_ROUNDTRIP_FAILED';

export function classifyTk09Q2({ q2, restore, coreResult, storeStats } = {}) {
  if (q2?.id !== 'Q2' || q2.pass !== false) return null;

  const lossCode = LOSS_CODES.has(restore?.lost?.code)
    ? restore.lost.code
    : LOSS_CODES.has(q2.lostCode) ? q2.lostCode : null;
  const f5 = lossCode !== null && q2.code === 'STORE_REF_UNRESOLVED';
  const f6 = coreResult?.reason === F6_REASON
    && q2.code === 'ROUNDTRIP_REFUSED_BEFORE_PUBLISH';
  if (!f5 && !f6) return null;

  // The store counter is authoritative, not the number of restore attempts
  // recorded by this helper. Invalid counter values are not fabricated as 0.
  const originalsLost = Number.isSafeInteger(storeStats?.originals_lost)
    && storeStats.originals_lost >= 0 ? storeStats.originals_lost : null;
  return Object.freeze({
    tc: f5 ? 'TC-F5' : 'TC-F6',
    error_class: 'K2',
    quality_gates: Object.freeze({ Q2: 'fail' }),
    quality_qualified: false,
    // A valid *measurement* can be claimed only by TK-14 after route/prefix/
    // artifact checks. It must not silently exclude this product failure.
    measurement_validity: 'pending_TK14',
    originals_lost: originalsLost,
    ...(f5 ? { lost_reason: lossCode } : {}),
    reason_code: f5 ? 'STORE_REF_UNRESOLVED' : F6_REASON,
    accounting_complete: !f5 || (originalsLost !== null && originalsLost > 0),
  });
}
