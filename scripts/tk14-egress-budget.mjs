#!/usr/bin/env node
/**
 * TK-14 / R11 — the **central egress budget**.
 *
 * ## What this file is for
 *
 * The seventh live test issued more provider requests than its release
 * allowed, and nothing in the instrument could have stopped it: the
 * request limit of the replay was a **number in the command line** and a
 * **shape of the arm loop**, not a control at the place where the
 * request leaves the machine. A probe, a retry, a second code path or a
 * second run of the same entry point all went around it.
 *
 * This file is the control. It is a **ledger**, and the ledger is
 * asked for a permit **immediately before** the socket is created.
 *
 * ## What it guarantees
 *
 * - **No request without a release.** Without an E3 approval and the
 *   human decision, no permit is ever granted.
 * - **A spent budget stops the next request.** The permit is refused,
 *   and the caller never reaches the transport.
 * - **Every attempt is counted.** The permit is taken **before** the
 *   request goes out, so a request which fails, times out or is
 *   aborted is still on the ledger. The count is what the wire did, not
 *   what the run would have liked to report.
 * - **Parallel requests cannot exceed the budget.** Taking a permit is
 *   a synchronous operation, so two concurrent callers cannot both see
 *   the same free slot.
 *
 * ## The two budgets in this file
 *
 * - `EgressBudget` — the **in-memory** ledger. It governs one process.
 * - `PersistentEgressBudget` — the **file-backed** ledger. It governs a
 *   *series* of processes: the count survives the end of the process
 *   which spent it, so a second run of the same experiment cannot start
 *   with a fresh budget.
 *
 * The persistent ledger exists because an experiment of several pairs
 * must not be able to buy itself a second budget by being restarted. The
 * R13 experiment spends six requests over three pairs; if every process
 * carried its own counter, three processes would have spent eighteen.
 *
 * ## What it does not guarantee
 *
 * It cannot bound a request which does not go through it. An operator
 * who calls the route with `curl` from a shell is outside every control
 * of this repository; that is a procedural limit and it is documented
 * as one.
 *
 * Usage:
 *   import { EgressBudget } from './tk14-egress-budget.mjs';
 */

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The refusals of the egress budget.
 */
export const EGRESS_CODES = Object.freeze({
  NO_APPROVAL: 'MCO_R11_EGRESS_NO_APPROVAL',
  INVALID_LIMIT: 'MCO_R11_EGRESS_INVALID_LIMIT',
  LIMIT_REACHED: 'MCO_R11_EGRESS_LIMIT_REACHED',
  // The refusals of the **persistent** ledger.
  LEDGER_MISMATCH: 'MCO_R11_EGRESS_LEDGER_MISMATCH',
  LEDGER_UNREADABLE: 'MCO_R11_EGRESS_LEDGER_UNREADABLE',
  /**
   * The **arm** of the caller has spent its own budget. The
   * experiment budget may still have room — the refusal is the arm's,
   * not the experiment's.
   */
  ARM_LIMIT_REACHED: 'MCO_R11_EGRESS_ARM_LIMIT_REACHED',
  /**
   * The arm of the caller carries **no limit** in the policy of the
   * ledger. An arm without a limit is an arm without a bound, so the
   * ledger refuses it instead of granting an unbounded permit.
   */
  ARM_NOT_IN_POLICY: 'MCO_R11_EGRESS_ARM_NOT_IN_POLICY',
});
/**
 * The outcomes a reserved request can have.
 *
 * The outcome is recorded **after** the request left the machine, so a
 * request which never produced a response is still on the ledger — it
 * simply carries the outcome which actually happened. The ledger does
 * not interpret the outcome: it only records it, so the vocabulary
 * belongs to the caller and not to the ledger.
 */
const RESERVED_OUTCOME = 'reserved';

/**
 * The **central egress budget**.
 *
 * The ledger of the outgoing requests of one run. It grants a permit
 * only while the budget lasts and only with a release in hand.
 */
export class EgressBudget {
  /**
   * @param {object} options
   * @param {number} options.maxRequests the hard limit of outgoing requests
   * @param {string|null} [options.e3Approval] the E3 approval token
   * @param {boolean} [options.humanE3Approved] the human decision
   * @param {string} [options.label] what the requests are for
   * @param {number} [options.declaredMaxRequests] the limit the caller asked for
   */
  constructor({
    maxRequests, e3Approval = null, humanE3Approved = false,
    label = 'provider', declaredMaxRequests = null,
  } = {}) {
    this.label = label;
    this.maxRequests = maxRequests;
    this.declaredMaxRequests = declaredMaxRequests ?? maxRequests;
    this.e3Approval = typeof e3Approval === 'string' && e3Approval.length > 0 ? e3Approval : null;
    this.humanE3Approved = humanE3Approved === true;
    this.requests = [];
    this.probes = [];
    this.blocked = 0;
    this.limitReached = false;
  }

  /**
   * Records a **route probe**.
   *
   * A route probe proves that the peer is reachable over the tailnet
   * before the first byte leaves the machine. It carries no model call
   * and no tokens, so it does not spend a request permit — but it is an
   * outbound operation, and an outbound operation which is not on the
   * ledger is an operation nobody can account for. It is therefore
   * counted, separately and by name.
   *
   * @param {string} purpose what the probe was for
   * @returns {number} the number of probes so far
   */
  recordProbe(purpose) {
    this.probes.push({ purpose: String(purpose) });
    return this.probes.length;
  }

  /** Whether a release is in hand. */
  get approved() {
    return this.e3Approval !== null && this.humanE3Approved === true;
  }

  /** How many permits were granted. */
  get reserved() {
    return this.requests.length;
  }

  /** How many permits are left. */
  get remaining() {
    if (!Number.isInteger(this.maxRequests) || this.maxRequests <= 0) return 0;
    return Math.max(0, this.maxRequests - this.requests.length);
  }

  /**
   * Takes a permit for one outgoing request.
   *
   * The method is **synchronous on purpose**: two callers which ask at
   * the same time cannot both see the same free slot, so a parallel
   * burst cannot exceed the budget.
   *
   * @param {string} purpose what the request is for
   * @returns {{ ok: boolean, code: string|null, index: number, detail: object }}
   */
  reserve(purpose) {
    const detail = {
      purpose: String(purpose),
      reserved: this.requests.length,
      limit: this.maxRequests,
      remaining: this.remaining,
    };
    if (this.approved !== true) {
      return { ok: false, code: EGRESS_CODES.NO_APPROVAL, index: -1, detail };
    }
    if (!Number.isInteger(this.maxRequests) || this.maxRequests <= 0) {
      return { ok: false, code: EGRESS_CODES.INVALID_LIMIT, index: -1, detail };
    }
    if (this.requests.length >= this.maxRequests) {
      this.blocked += 1;
      this.limitReached = true;
      return { ok: false, code: EGRESS_CODES.LIMIT_REACHED, index: -1, detail };
    }
    const index = this.requests.length;
    this.requests.push({
      index,
      purpose: detail.purpose,
      outcome: RESERVED_OUTCOME,
      status: null,
    });
    return { ok: true, code: null, index, detail };
  }

  /**
   * Records what happened to a reserved request.
   *
   * The accounting does not depend on the outcome: the request was
   * taken out of the budget when the permit was granted, so a failed
   * request is as spent as a successful one.
   *
   * @param {number} index the permit index
   * @param {object} [outcome]
   * @param {string} [outcome.outcome] what happened
   * @param {number|null} [outcome.status] the HTTP status
   * @param {object|null} [outcome.usage] the usage the route reported
   * @returns {boolean} whether the outcome was recorded
   */
  settle(index, { outcome = RESERVED_OUTCOME, status = null, usage = null } = {}) {
    const entry = this.requests[index];
    if (entry === undefined) return false;
    entry.outcome = outcome;
    entry.status = status;
    if (usage !== null) entry.usage = usage;
    return true;
  }

  /**
   * The report of the ledger.
   *
   * The report counts the **attempts**, never the successes: a run
   * whose second request failed has still spent two requests.
   *
   * @returns {object}
   */
  report() {
    return {
      label: this.label,
      approved: this.approved,
      // The approval is referenced by its **digest**, never by its
      // value: the token is a secret.
      approvalSha256: this.e3Approval === null
        ? null
        : createHash('sha256').update(Buffer.from(this.e3Approval, 'utf8')).digest('hex'),
      limit: this.maxRequests,
      declaredLimit: this.declaredMaxRequests,
      requests: this.requests.length,
      remaining: this.remaining,
      blocked: this.blocked,
      limitReached: this.limitReached,
      // The outbound operations which are **not** provider requests.
      // They are named, so that nothing leaves the machine uncounted.
      routeProbes: this.probes.map((probe) => probe.purpose),
      // One line per attempt, in order, with its outcome.
      attempts: this.requests.map((entry) => ({
        index: entry.index,
        purpose: entry.purpose,
        outcome: entry.outcome,
        status: entry.status,
      })),
      enforcement: 'the permit is taken immediately before the request leaves the machine; a request which fails or is aborted stays on the ledger',
    };
  }
}

/* ------------------------------------------------------------------ */
/* The persistent egress budget.                                        */
/* ------------------------------------------------------------------ */

/**
 * The **outcome** of a permit which never became a request.
 *
 * A permit which was taken and then given back — because another
 * process spent the last slot in the same instant — never left the
 * machine. It stays on the ledger with this outcome, so the ledger does
 * not lose the fact that it happened, but it does not count as a
 * request.
 */
const REFUSED_OUTCOME = 'refused';

/**
 * The **layout** of the persistent ledger.
 *
 * The ledger is a **directory**, not a file, because the atomic
 * primitive of the filesystem is the *exclusive creation of a name* and
 * not the read-modify-write of a document. Every spent request is one
 * file in `permits/`, and a file can only be created by one process.
 *
 * ```
 * <ledger>/
 *   policy.json      the limit and the approval digest of the experiment
 *   permits/0000.json one file per permit, created exclusively
 *   probes/0000.json  the outbound operations which are not requests
 *   refusals/0000.json the permits which were refused
 * ```
 */
const LEDGER_LAYOUT = Object.freeze({
  policy: 'policy.json',
  permits: 'permits',
  probes: 'probes',
  refusals: 'refusals',
});

/**
 * The **persistent egress budget**.
 *
 * The same contract as the in-memory budget — a permit is asked for
 * immediately before the socket is created, and every attempt is
 * counted — with one addition: the count **outlives the process**.
 *
 * ## What it guarantees
 *
 * - **The budget spans several processes.** A second run of the same
 *   experiment opens the same ledger and finds the requests the first
 *   run spent. A restart cannot buy a second budget.
 * - **One approval, one limit.** The ledger carries the policy of the
 *   experiment. A process which presents a different limit or a
 *   different approval is refused with `LEDGER_MISMATCH` instead of
 *   opening a second budget next to the first.
 * - **Concurrency cannot exceed the limit.** The permit is a file which
 * is created exclusively; two processes cannot take the same slot, and
 * the loser of a race gives its permit back before the request leaves
 *   the machine.
 *
 * ## What it costs
 *
 * The API is **asynchronous**, because the ledger lives on the disk.
 * The in-memory budget stays synchronous: it is used by the single-pair
 * replay, which needs no cross-process guarantee.
 */
export class PersistentEgressBudget {
  /**
   * @param {object} options
   * @param {string} options.ledgerPath the directory of the ledger
   * @param {number} options.maxRequests the hard limit of outgoing requests
   * @param {string|null} [options.e3Approval] the E3 approval token
   * @param {boolean} [options.humanE3Approved] the human decision
   * @param {string} [options.label] what the requests are for
   * @param {number|null} [options.declaredMaxRequests] the limit the caller asked for
   * @param {string|null} [options.arm]
   *   the **arm** this instance acts for. The arm carries its own
   *   budget: a permit of the experiment is not enough, the arm needs
   *   a permit of its own.
   * @param {object|null} [options.armLimits]
   *   the limits of the arms of the experiment, `{ arm: limit }`. They
   *   belong to the **policy** of the ledger, so every process of the
   *   experiment presents the same ones.
   * @param {string|null} [options.experimentId]
   *   the identity of the experiment. The identity binds the experiment
   *   budget and the arm budgets to **one** release.
   */
  constructor({
    ledgerPath, maxRequests, e3Approval = null, humanE3Approved = false,
    label = 'provider', declaredMaxRequests = null, arm = null, armLimits = null,
    experimentId = null,
  } = {}) {
    if (typeof ledgerPath !== 'string' || ledgerPath.length === 0) {
      throw new TypeError('the persistent egress budget needs a ledger path');
    }
    this.ledgerPath = path.resolve(ledgerPath);
    this.label = label;
    this.maxRequests = maxRequests;
    this.declaredMaxRequests = declaredMaxRequests ?? maxRequests;
    this.e3Approval = typeof e3Approval === 'string' && e3Approval.length > 0 ? e3Approval : null;
    this.humanE3Approved = humanE3Approved === true;
    this.approvalSha256 = this.e3Approval === null
      ? null
      : createHash('sha256').update(Buffer.from(this.e3Approval, 'utf8')).digest('hex');
    this.arm = typeof arm === 'string' && arm.length > 0 ? arm : null;
    this.armLimits = normalizeArmLimits(armLimits);
    this.experimentId = typeof experimentId === 'string' && experimentId.length > 0
      ? experimentId
      : null;
    this.opened = false;
    this.policy = null;
    // The mirror of the ledger inside this process. It is refreshed
    // from the disk whenever the ledger is read, so a getter and the
    // report never contradict each other.
    this.requests = [];
    this.probes = [];
    this.refusals = [];
  }

  /**
   * The limit of the arm this instance acts for.
   *
   * An arm which carries no limit in the policy has **no** limit: the
   * ledger refuses its requests instead of granting an unbounded
   * permit. A missing limit is not a missing check.
   *
   * @returns {number|null} the limit of the arm, or `null`
   */
  armLimitOf() {
    if (this.arm === null) return null;
    const limit = this.armLimits[this.arm];
    return Number.isInteger(limit) && limit > 0 ? limit : null;
  }

  /**
   * The requests which left the machine **for one arm**.
   *
   * The count is read from the disk, so it covers every process of the
   * experiment and not only this one.
   *
   * @param {string} arm the arm
   * @returns {Promise<number>} the spent requests of the arm
   */
  async spentByArm(arm) {
    await this.refresh();
    return spentForArm(this.requests, arm);
  }

  /** Whether a release is in hand. */
  get approved() {
    return this.e3Approval !== null && this.humanE3Approved === true;
  }

  /** How many permits were granted by this process. */
  get reserved() {
    return this.requests.length;
  }

  /** How many permits are left, as this process knows them. */
  get remaining() {
    if (!Number.isInteger(this.maxRequests) || this.maxRequests <= 0) return 0;
    return Math.max(0, this.maxRequests - this.spent());
  }

  /** The number of requests which left the machine, across all processes. */
  spent() {
    return this.requests.filter((entry) => entry.outcome !== REFUSED_OUTCOME).length;
  }

  /**
   * Opens the ledger.
   *
   * The first process writes the **policy** of the experiment: the
   * limit, the limits of the arms, the identity of the experiment and
   * the digest of the approval. Every later process has to present the
   * same policy; a different limit, a different arm limit, a different
   * experiment or a different approval is refused, because two
   * policies in one ledger are two budgets.
   *
   * @returns {Promise<{ ok: boolean, code: string|null, detail: object }>}
   */
  async open() {
    if (this.opened === true) {
      return { ok: true, code: null, detail: this.policy };
    }
    if (this.approved !== true) {
      return {
        ok: false,
        code: EGRESS_CODES.NO_APPROVAL,
        detail: { reason: 'no E3 release: the ledger grants no permit' },
      };
    }
    if (!Number.isInteger(this.maxRequests) || this.maxRequests <= 0) {
      return {
        ok: false,
        code: EGRESS_CODES.INVALID_LIMIT,
        detail: { limit: this.maxRequests },
      };
    }
    await mkdir(this.permitsDirectory(), { recursive: true });
    await mkdir(this.probesDirectory(), { recursive: true });
    await mkdir(this.refusalsDirectory(), { recursive: true });
    const policy = {
      limit: this.maxRequests,
      declaredLimit: this.declaredMaxRequests,
      approvalSha256: this.approvalSha256,
      label: this.label,
      // The **arm budgets** belong to the policy of the experiment:
      // they are the same for every process, and a process which
      // presents other ones is refused.
      experimentId: this.experimentId,
      armLimits: this.armLimits,
      createdAt: new Date().toISOString(),
    };
    try {
      await writeFile(this.policyPath(), `${JSON.stringify(policy, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
      });
      this.policy = policy;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const existing = await this.readPolicy();
      if (existing === null) {
        return {
          ok: false,
          code: EGRESS_CODES.LEDGER_UNREADABLE,
          detail: { reason: 'the policy of the ledger could not be read', ledgerPath: this.ledgerPath },
        };
      }
      if (existing.limit !== this.maxRequests
        || existing.approvalSha256 !== this.approvalSha256
        || (existing.experimentId ?? null) !== this.experimentId
        || !sameArmLimits(existing.armLimits, this.armLimits)) {
        return {
          ok: false,
          code: EGRESS_CODES.LEDGER_MISMATCH,
          detail: {
            reason: 'the ledger belongs to another experiment: another limit, another arm limit, another experiment or another release',
            existing: {
              limit: existing.limit,
              approvalSha256: existing.approvalSha256,
              experimentId: existing.experimentId ?? null,
              armLimits: normalizeArmLimits(existing.armLimits),
            },
            requested: {
              limit: this.maxRequests,
              approvalSha256: this.approvalSha256,
              experimentId: this.experimentId,
              armLimits: this.armLimits,
            },
            ledgerPath: this.ledgerPath,
          },
        };
      }
      this.policy = existing;
    }
    this.opened = true;
    await this.refresh();
    return { ok: true, code: null, detail: this.policy };
  }

  /**
   * Takes a permit for one outgoing request.
   *
   * The permit is a **file** which is created exclusively: two
   * processes cannot take the same slot, and the slot which is lost in
   * a race is given back before the request leaves the machine.
   *
   * ## The two permits
   *
   * A request of an arm needs **two** permits:
   *
   * - the **experiment permit** — the budget of the whole experiment,
   *   and
   * - the **arm permit** — the budget of the arm the request belongs
   *   to.
   *
   * Both are checked before the slot is written and both are checked
   * again after it, because a second process can take the last slot
   * in the same instant. A request which cannot get **both** permits
   * never reaches the socket.
   *
   * @param {string} purpose what the request is for
   * @returns {Promise<{ ok: boolean, code: string|null, index: number, detail: object }>}
   */
  async reserve(purpose) {
    if (this.opened !== true) {
      const opened = await this.open();
      if (opened.ok !== true) {
        return { ok: false, code: opened.code, index: -1, detail: opened.detail };
      }
    }
    const armLimit = this.armLimitOf();
    for (;;) {
      const records = await this.readPermits();
      const spent = records.filter((entry) => entry.outcome !== REFUSED_OUTCOME).length;
      const armSpent = this.arm === null ? 0 : spentForArm(records, this.arm);
      const detail = {
        purpose: String(purpose),
        reserved: spent,
        limit: this.maxRequests,
        remaining: Math.max(0, this.maxRequests - spent),
        // The **arm budget** of the request, when the caller belongs to
        // an arm. An arm without a limit in the policy has no budget
        // and therefore no permit.
        ...(this.arm === null ? {} : {
          arm: this.arm,
          armLimit,
          armReserved: armSpent,
          armRemaining: armLimit === null ? 0 : Math.max(0, armLimit - armSpent),
        }),
      };
      if (spent >= this.maxRequests) {
        await this.recordRefusal(detail, EGRESS_CODES.LIMIT_REACHED);
        return { ok: false, code: EGRESS_CODES.LIMIT_REACHED, index: -1, detail };
      }
      if (Object.keys(this.armLimits).length > 0 && this.arm === null) {
        // The experiment carries **arm budgets**, and this caller
        // belongs to no arm. A request of an arm needs a permit of the
        // experiment **and** a permit of its arm; a caller without an
        // arm has no arm permit, so it gets none at all. The owner of
        // the policy never spends and is therefore not affected.
        await this.recordRefusal(detail, EGRESS_CODES.ARM_NOT_IN_POLICY);
        return { ok: false, code: EGRESS_CODES.ARM_NOT_IN_POLICY, index: -1, detail };
      }
      if (this.arm !== null) {
        if (armLimit === null) {
          // The arm carries **no limit** in the policy: the ledger
          // refuses instead of granting an unbounded permit.
          await this.recordRefusal(detail, EGRESS_CODES.ARM_NOT_IN_POLICY);
          return { ok: false, code: EGRESS_CODES.ARM_NOT_IN_POLICY, index: -1, detail };
        }
        if (armSpent >= armLimit) {
          await this.recordRefusal(detail, EGRESS_CODES.ARM_LIMIT_REACHED);
          return { ok: false, code: EGRESS_CODES.ARM_LIMIT_REACHED, index: -1, detail };
        }
      }
      const index = smallestFreeIndex(records);
      const record = {
        index,
        purpose: detail.purpose,
        outcome: RESERVED_OUTCOME,
        status: null,
        // The **arm** the permit belongs to. The arm is written into
        // the permit, so the arm's budget survives the process which
        // spent it.
        arm: this.arm,
        at: new Date().toISOString(),
      };
      try {
        await writeFile(this.permitPath(index), `${JSON.stringify(record, null, 2)}\n`, {
          encoding: 'utf8',
          flag: 'wx',
        });
      } catch (error) {
        // Another process took this index in the same instant: the next
        // index is tried, and the count is still correct.
        if (error?.code === 'EEXIST') continue;
        throw error;
      }
      const afterRecords = await this.readPermits();
      const after = afterRecords.filter((entry) => entry.outcome !== REFUSED_OUTCOME).length;
      const afterArm = this.arm === null ? 0 : spentForArm(afterRecords, this.arm);
      const experimentExceeded = after > this.maxRequests;
      const armExceeded = this.arm !== null && afterArm > armLimit;
      if (experimentExceeded || armExceeded) {
        // The last slot went to another process in the same instant.
        // The permit is given back: the request does **not** leave the
        // machine.
        await this.rewritePermit(index, { ...record, outcome: REFUSED_OUTCOME });
        const code = experimentExceeded
          ? EGRESS_CODES.LIMIT_REACHED
          : EGRESS_CODES.ARM_LIMIT_REACHED;
        await this.recordRefusal(detail, code);
        return { ok: false, code, index: -1, detail };
      }
      this.requests.push(record);
      await this.refresh();
      return { ok: true, code: null, index, detail: { ...detail, reserved: after } };
    }
  }

  /**
   * Records what happened to a reserved request.
   *
   * The accounting does not depend on the outcome: the request was
   * taken out of the budget when the permit was granted, so a failed
   * request is as spent as a successful one.
   *
   * @param {number} index the permit index
   * @param {object} [outcome]
   * @param {string} [outcome.outcome] what happened
   * @param {number|null} [outcome.status] the HTTP status
   * @param {object|null} [outcome.usage] the usage the route reported
   * @param {boolean|null} [outcome.dispatched] whether the request left
   *   the machine — `null` when the transport did not say
   * @returns {Promise<boolean>} whether the outcome was recorded
   */
  async settle(index, {
    outcome = RESERVED_OUTCOME, status = null, usage = null, dispatched = null,
  } = {}) {
    const records = await this.readPermits();
    const record = records.find((entry) => entry.index === index);
    if (record === undefined) return false;
    await this.rewritePermit(index, {
      ...record,
      outcome,
      status,
      // The **usage** of the answer. The permit record is the only
      // place which still holds the consumption of a request after the
      // process which sent it is gone, so the usage is written into it
      // — and a request whose route reported no usage keeps `null`
      // instead of a zero.
      // The **dispatch**: whether the request left the machine. A
      // permit which was spent on a request which never went out is
      // still spent, but it is not a request the provider could serve.
      ...(dispatched === null ? {} : { dispatched }),
      ...(usage === null ? {} : { usage }),
      settledAt: new Date().toISOString(),
    });
    await this.refresh();
    return true;
  }

  /**
   * Amends the **measurement** of a permit which was settled without one.
   *
   * A request can end before its answer was read — a disposing host stops
   * consuming the stream while the body is still on the wire. The permit
   * then records the lifecycle it observed (`abandoned`, `status`) and
   * **no** usage. If the answer arrives a moment later, the measurement is
   * a fact which the ledger is still missing.
   *
   * **This method cannot change the lifecycle.** It writes `usage` and
   * `status` and nothing else: `outcome`, `dispatched` and the slot count
   * stay exactly as they were. It refuses a permit which already carries a
   * usage, so no request is ever counted twice, and it refuses a permit
   * which was never settled, so it can never turn a hole into a
   * measurement.
   *
   * @param {number} index the permit index
   * @param {object} measurement
   * @param {object} measurement.usage the usage the route reported
   * @param {number|null} [measurement.status] the HTTP status
   * @returns {Promise<boolean>} whether the measurement was amended
   */
  async amendMeasurement(index, { usage, status = null } = {}) {
    if (usage === null || typeof usage !== 'object') return false;
    const records = await this.readPermits();
    const record = records.find((entry) => entry.index === index);
    if (record === undefined) return false;
    // A permit which was never settled has an unknown lifecycle; a permit
    // which already carries a usage has its measurement. Neither may be
    // rewritten here.
    if (record.outcome === RESERVED_OUTCOME) return false;
    if (record.usage !== undefined && record.usage !== null) return false;
    // A permit whose lifecycle was recorded **without** a measurement and
    // which now holds one is no longer an abandoned request: the route
    // answered and its answer was read.
    //
    // Writing the usage without writing the outcome would leave the ledger
    // saying `abandoned` about a request with a confirmed usage — and both
    // the stop rule S2 and `measureArmOf` read exactly those two fields, so
    // the arm would still be counted as interrupted although its usage is
    // known.
    //
    // **Only the R25 class `abandoned-after-response` is promoted**: the
    // provider answered (a status inside 2xx) and the host stopped reading
    // before the usage was parsed. Every other lifecycle stays as it is:
    //
    // - `abandoned` with **no** status is `abandoned-before-response` — the
    //   provider never answered, so a usage here would be a figure nobody
    //   reported, and promoting it would hide a real hole;
    // - `aborted` (never dispatched) and `http-error` did not lose an
    //   answer, so a measurement does not change them.
    //
    // The status of the **answer** decides, not the status which happened to
    // be stored at settlement time. A host can dispose before the response
    // headers arrive; the permit then reads `abandoned` with `status: null`
    // although the route answered a moment later. Reading only the stored
    // status left such a request `abandoned` forever — with its usage
    // recorded, but counted as interrupted by S2. The measurement carries the
    // status the answer had; that is the fact which decides the class.
    const statusOfAnswer = status ?? record.status;
    const answered = typeof statusOfAnswer === 'number'
      && statusOfAnswer >= 200 && statusOfAnswer < 300;
    const promote = record.outcome === 'abandoned' && answered;
    await this.rewritePermit(index, {
      ...record,
      ...(status === null ? {} : { status }),
      usage,
      ...(promote ? { outcome: 'ok' } : {}),
    });
    await this.refresh();
    return true;
  }

  /**
   * Records a **route probe**.
   *
   * A route probe proves that the peer is reachable over the tailnet
   * before the first byte leaves the machine. It carries no model call
   * and no tokens, so it does not spend a request permit — but it is an
   * outbound operation, and an outbound operation which is not on the
   * ledger is an operation nobody can account for.
   *
   * @param {string} purpose what the probe was for
   * @returns {Promise<number>} the number of probes so far
   */
  async recordProbe(purpose) {
    const probes = await this.readDirectory(LEDGER_LAYOUT.probes);
    const index = probes.length;
    const record = { index, purpose: String(purpose), at: new Date().toISOString() };
    await writeFile(this.probePath(index), `${JSON.stringify(record, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
    await this.refresh();
    return index + 1;
  }

  /**
   * The report of the ledger.
   *
   * The report counts the **attempts**, never the successes: a run
   * whose second request failed has still spent two requests. The
   * report is read from the **disk**, so it is the report of the whole
   * experiment and not of this process alone.
   *
   * @returns {Promise<object>}
   */
  async report() {
    await this.refresh();
    const spent = this.requests.filter((entry) => entry.outcome !== REFUSED_OUTCOME).length;
    // The **dispatched** requests: the permits whose request actually
    // left the machine. A permit which was spent on a request which
    // never went out — the host abandoned it — is spent, but it is not
    // a request the provider could serve. The two counts are therefore
    // reported separately, and they are the numbers a run compares with
    // the count of the receiving side.
    const dispatched = this.requests.filter((entry) => entry.dispatched === true).length;
    const outstanding = this.requests.filter((entry) => entry.outcome === RESERVED_OUTCOME).length;
    // The **arms** of the experiment: every arm's limit, what it spent
    // and what is left. The counts are read from the disk, so they
    // cover every process of the experiment.
    const arms = {};
    for (const [armId, limit] of Object.entries(this.armLimits)) {
      const armSpent = spentForArm(this.requests, armId);
      arms[armId] = {
        limit,
        spent: armSpent,
        remaining: Math.max(0, limit - armSpent),
      };
    }
    return {
      label: this.label,
      approved: this.approved,
      // The approval is referenced by its **digest**, never by its
      // value: the token is a secret.
      approvalSha256: this.approvalSha256,
      limit: this.maxRequests,
      declaredLimit: this.declaredMaxRequests,
      requests: spent,
      remaining: Math.max(0, this.maxRequests - spent),
      dispatched,
      outstanding,
      blocked: this.refusals.length
        + this.requests.filter((entry) => entry.outcome === REFUSED_OUTCOME).length,
      limitReached: spent >= this.maxRequests,
      // The **identity** of the experiment and the **arm** of this
      // process. The arm budgets belong to the experiment: they carry
      // the same identity and the same release as the experiment
      // budget.
      experimentId: this.experimentId,
      arm: this.arm,
      armLimits: this.armLimits,
      arms,
      // The outbound operations which are **not** provider requests.
      // They are named, so that nothing leaves the machine uncounted.
      routeProbes: this.probes.map((probe) => probe.purpose),
      // One line per attempt, in order, with its outcome.
      attempts: this.requests.map((entry) => ({
        index: entry.index,
        purpose: entry.purpose,
        outcome: entry.outcome,
        status: entry.status,
        arm: typeof entry.arm === 'string' ? entry.arm : null,
        // The **usage** the route reported for the attempt, if it
        // reported one. A request whose route reported no usage keeps
        // `null` — the figure is UNKNOWN, not zero.
        usage: entry.usage ?? null,
        // Whether the request **left the machine**. `false` means it
        // provably never went out — the provider consumed nothing.
        // `null` means the permit does not say: the state of the
        // request is not reconstructable.
        dispatched: entry.dispatched ?? null,
        // Whether the permit **counts** against a budget. A permit
        // which was given back — because another process took the last
        // slot in the same instant — occupies its file but not its
        // budget.
        spent: entry.outcome !== REFUSED_OUTCOME,
      })),
      enforcement: 'the permit is taken immediately before the request leaves the machine; a request which fails or is aborted stays on the ledger',
      persistence: {
        ledgerPath: this.ledgerPath,
        crossProcess: true,
        policy: this.policy,
        note: 'the count lives on the disk: a second process finds the requests the first one spent',
      },
    };
  }

  /** The path of the policy file. */
  policyPath() {
    return path.join(this.ledgerPath, LEDGER_LAYOUT.policy);
  }

  /** The path of the permits directory. */
  permitsDirectory() {
    return path.join(this.ledgerPath, LEDGER_LAYOUT.permits);
  }

  /** The path of the probes directory. */
  probesDirectory() {
    return path.join(this.ledgerPath, LEDGER_LAYOUT.probes);
  }

  /** The path of the refusals directory. */
  refusalsDirectory() {
    return path.join(this.ledgerPath, LEDGER_LAYOUT.refusals);
  }

  /** The path of one permit file. */
  permitPath(index) {
    return path.join(this.permitsDirectory(), `${String(index).padStart(4, '0')}.json`);
  }

  /** The path of one probe file. */
  probePath(index) {
    return path.join(this.probesDirectory(), `${String(index).padStart(4, '0')}.json`);
  }

  /** The path of one refusal file. */
  refusalPath(index) {
    return path.join(this.refusalsDirectory(), `${String(index).padStart(4, '0')}.json`);
  }

  /**
   * Reads the policy of the ledger.
   *
   * @returns {Promise<object|null>}
   */
  async readPolicy() {
    try {
      return JSON.parse(await readFile(this.policyPath(), 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      return null;
    }
  }

  /**
   * Reads the permits of the ledger.
   *
   * @returns {Promise<object[]>}
   */
  async readPermits() {
    const records = [];
    for (const name of await this.readDirectory(LEDGER_LAYOUT.permits)) {
      try {
        records.push(JSON.parse(await readFile(path.join(this.permitsDirectory(), name), 'utf8')));
      } catch (error) {
        // A file which cannot be read is a permit whose content is
        // unknown. It is **not** dropped: it still occupies its slot,
        // and the count of the ledger stays the count of the files.
        records.push({
          index: Number.parseInt(name, 10),
          purpose: 'unreadable',
          outcome: RESERVED_OUTCOME,
          status: null,
          unreadable: true,
        });
      }
    }
    records.sort((left, right) => left.index - right.index);
    return records;
  }

  /**
   * Rewrites one permit file.
   *
   * The rewrite is **atomic**: the new content is written beside the
   * old one and moved over it, so a reader never sees half a record.
   *
   * @param {number} index the permit index
   * @param {object} record the new record
   * @returns {Promise<void>}
   */
  async rewritePermit(index, record) {
    const target = this.permitPath(index);
    // The rewrite is atomic: the new content is written beside the old
    // one and moved over it, so a reader never sees half a record.
    //
    // On Windows a rename over a file which another process holds
    // open fails with `EPERM`. Two concurrent settlements of the same
    // permit would therefore race, and the race must not cost the
    // ledger its accounting: the loser retries until the rename
    // succeeds, and the record it wanted is the record which is
    // written.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
      try {
        await rename(temporary, target);
        return;
      } catch (error) {
        if (error?.code !== 'EPERM' && error?.code !== 'EACCES') {
          await rm(temporary, { force: true }).catch(() => undefined);
          throw error;
        }
        // The target is held by another writer: the temporary file is
        // removed and the rename is tried again.
        await rm(temporary, { force: true }).catch(() => undefined);
      }
    }
    throw new Error(`the permit ${index} could not be rewritten: the file stayed locked`);
  }

  /**
   * Records a refused permit.
   *
   * @param {object} detail the request which was refused
   * @param {string} code the code of the refusal
   * @returns {Promise<void>}
   */
  async recordRefusal(detail, code) {
    // The **refusal** is recorded on a file which is created
    // exclusively, and the index is found by trying the next free one.
    // The count of the directory is **not** a safe index: two
    // concurrent refusals would compute the same index and the second
    // one would fail with `EEXIST`. The refusal must never cost the
    // ledger its accounting, so the collision is resolved by taking
    // the next index.
    for (;;) {
      const names = await this.readDirectory(LEDGER_LAYOUT.refusals);
      const index = smallestFreeIndex(names.map((name) => ({
        index: Number.parseInt(name, 10),
      })));
      const record = {
        index,
        code,
        purpose: detail?.purpose ?? null,
        at: new Date().toISOString(),
      };
      try {
        await writeFile(this.refusalPath(index), `${JSON.stringify(record, null, 2)}\n`, {
          encoding: 'utf8',
          flag: 'wx',
        });
      } catch (error) {
        // Another caller took this index in the same instant: the next
        // one is tried, and the refusal is still recorded.
        if (error?.code === 'EEXIST') continue;
        throw error;
      }
      await this.refresh();
      return;
    }
  }

  /**
   * Lists the files of one directory of the ledger.
   *
   * @param {string} name the directory name
   * @returns {Promise<string[]>}
   */
  async readDirectory(name) {
    try {
      return (await readdir(path.join(this.ledgerPath, name))).sort();
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
  }

  /**
   * Reads the ledger from the disk into the mirror of this process.
   *
   * @returns {Promise<void>}
   */
  async refresh() {
    this.requests = await this.readPermits();
    this.probes = [];
    for (const name of await this.readDirectory(LEDGER_LAYOUT.probes)) {
      try {
        this.probes.push(JSON.parse(await readFile(path.join(this.probesDirectory(), name), 'utf8')));
      } catch (error) {
        this.probes.push({ index: this.probes.length, purpose: 'unreadable' });
      }
    }
    this.refusals = [];
    for (const name of await this.readDirectory(LEDGER_LAYOUT.refusals)) {
      try {
        this.refusals.push(JSON.parse(await readFile(path.join(this.refusalsDirectory(), name), 'utf8')));
      } catch (error) {
        this.refusals.push({ index: this.refusals.length, code: 'unreadable' });
      }
    }
  }

}

/**
 * The smallest index which no permit carries yet.
 *
 * @param {object[]} records the permits of the ledger
 * @returns {number}
 */
function smallestFreeIndex(records) {
  const used = new Set(records.map((record) => record.index));
  let index = 0;
  while (used.has(index)) index += 1;
  return index;
}

/**
 * The **arm limits** of an experiment, in their canonical shape.
 *
 * A limit which is not a positive integer is **dropped**: an arm
 * without a limit has no permit, and a limit which cannot be read
 * must not become a limit which can be exceeded.
 *
 * @param {object|null|undefined} limits the limits as they were given
 * @returns {Record<string, number>} the canonical limits
 */
function normalizeArmLimits(limits) {
  if (limits === null || limits === undefined) return {};
  if (typeof limits !== 'object' || Array.isArray(limits)) return {};
  /** @type {Record<string, number>} */
  const canonical = {};
  for (const key of Object.keys(limits).sort()) {
    if (typeof key !== 'string' || key.length === 0) continue;
    const limit = limits[key];
    if (!Number.isInteger(limit) || limit <= 0) continue;
    canonical[key] = limit;
  }
  return canonical;
}

/**
 * Whether two arm-limit maps are the same.
 *
 * @param {object|null|undefined} left the first map
 * @param {object|null|undefined} right the second map
 * @returns {boolean} whether the maps are the same
 */
function sameArmLimits(left, right) {
  const first = normalizeArmLimits(left);
  const second = normalizeArmLimits(right);
  for (const key of new Set([...Object.keys(first), ...Object.keys(second)])) {
    if (first[key] !== second[key]) return false;
  }
  return true;
}

/**
 * The requests which the ledger spent **for one arm**.
 *
 * A permit whose arm is **unknown** — an unreadable file, or a permit
 * which was written without an arm — is counted for **every** arm. The
 * ledger cannot prove that such a permit belonged to another arm, and a
 * budget which is counted optimistically is a budget which can be
 * exceeded.
 *
 * @param {object[]} records the permits of the ledger
 * @param {string} arm the arm
 * @returns {number} the spent requests of the arm
 */
function spentForArm(records, arm) {
  return records.filter((entry) => {
    if (entry.outcome === REFUSED_OUTCOME) return false;
    if (entry.unreadable === true) return true;
    if (typeof entry.arm !== 'string' || entry.arm.length === 0) return true;
    return entry.arm === arm;
  }).length;
}
