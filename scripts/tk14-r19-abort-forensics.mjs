#!/usr/bin/env node
/**
 * TK-14 / R19 — die **Forensik** der Request-Abbrüche.
 *
 * ## Was diese Datei tut
 *
 * Sie rekonstruiert aus den **vorhandenen Artefakten** der Läufe E3
 * Nr. 12 und E3 Nr. 14 den Zustand **jedes** Permits:
 *
 * - den Zeitpunkt der Reservierung,
 * - den Zeitpunkt des Dispatchs,
 * - die Antwort-Header und den Lebenszyklus des Stroms,
 * - den Status des AbortSignals,
 * - die Host-Abbruch- und Generator-Abbruchspuren,
 * - den Zeitpunkt und den Grund des fehlenden Settlements,
 * - die Provider-Usage, falls vorhanden,
 * - die Zuordnung zu Agent-Turn, Sitzung und Modellrolle.
 *
 * Und sie **ordnet** jedes Permit einer von **fünf** Klassen zu:
 *
 * | # | Klasse |
 * |---|---|
 * | 1 | `permit-reserved-no-request` — das Permit wurde reserviert, aber **kein** Request dispatcht |
 * | 2 | `dispatched-no-response` — der Request wurde dispatcht, aber **keine** Antwort empfangen |
 * | 3 | `stream-aborted` — die Antwort **begann**, der Strom wurde abgebrochen |
 * | 4 | `usage-lost` — die Antwort kam, die Usage ging verloren |
 * | 5 | `unreconstructable` — der Zustand ist **nicht rekonstruierbar** |
 *
 * ## Was diese Datei nicht tut
 *
 * Sie schreibt **nichts** in die Artefakte der Läufe. Sie liest das
 * Ledger, die Sessions und die Transportprotokolle **ausschließlich**.
 * Ein Zustand, der sich nicht belegen lässt, bleibt **UNKNOWN**.
 *
 * ## Usage:
 *
 * ```bash
 * node scripts/tk14-r19-abort-forensics.mjs [--json]
 * ```
 *
 * @module scripts/tk14-r19-abort-forensics
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { classifyRequest } from './tk14-r19-usage-confidence.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACTS = path.resolve(SRC_DIR, '../artifacts');

/**
 * The **classes** of an abort.
 */
export const ABORT_CLASSES = Object.freeze({
  RESERVED_NO_REQUEST: 'permit-reserved-no-request',
  DISPATCHED_NO_RESPONSE: 'dispatched-no-response',
  STREAM_ABORTED: 'stream-aborted',
  USAGE_LOST: 'usage-lost',
  UNRECONSTRUCTABLE: 'unreconstructable',
});

/**
 * The **runs** which are examined.
 */
const FORENSIC_RUNS = Object.freeze([
  {
    id: 'e3-12',
    label: 'E3 Nr. 12 (OMP 18.20.3)',
    ledger: path.join(ARTIFACTS, 'tk14-e3-12', 'egress-ledger'),
    evaluation: path.join(ARTIFACTS, 'tk14-e3-12', 'live-evaluation.json'),
    controlled: path.join(ARTIFACTS, 'tk14-e3-12', 'controlled-run.json'),
  },
  {
    id: 'e3-14',
    label: 'E3 Nr. 14 (OMP 18.22.0)',
    ledger: path.join(ARTIFACTS, 'tk14-e3-14', 'egress-ledger'),
    evaluation: path.join(ARTIFACTS, 'tk14-e3-14', 'live-evaluation.json'),
    controlled: path.join(ARTIFACTS, 'tk14-e3-14', 'controlled-run.json'),
  },
]);

/**
 * Reads a **JSON** file, or `null` when it does not exist.
 *
 * @param {string} file the file
 * @returns {Promise<object|null>} the content
 */
async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The **permits** of a ledger.
 *
 * @param {string} directory the directory of the ledger
 * @returns {Promise<object[]>} the permits
 */
async function permitsOf(directory) {
  const permits = [];
  const names = (await readdir(path.join(directory, 'permits'))).sort();
  for (const name of names) {
    permits.push(JSON.parse(await readFile(path.join(directory, 'permits', name), 'utf8')));
  }
  return permits;
}

/**
 * The **transport attempts** of a run, if the agent home survived.
 *
 * The agent home of a Lauf lives in a temporary directory; the
 * controlled run writes its path into the artifact. When the directory
 * is gone, the evidence is gone with it — and the reconstruction says
 * so.
 *
 * @param {object} evaluation the evaluation artifact of the run
 * @returns {Promise<object[]>} the attempts
 */
async function attemptsOf(evaluation) {
  const homes = [];
  const visit = (value) => {
    if (value === null || typeof value !== 'object') return;
    if (typeof value.agentDir === 'string') homes.push(value.agentDir);
    for (const entry of Object.values(value)) visit(entry);
  };
  visit(evaluation);
  const attempts = [];
  for (const home of new Set(homes)) {
    const file = path.join(home, 'tk15-transport-attempts.json');
    const content = await readJson(file);
    if (content === null) continue;
    for (const attempt of content) attempts.push({ ...attempt, evidence: file });
  }
  return attempts;
}

/**
 * The **sessions** of a run, if the agent home survived.
 *
 * @param {object} evaluation the evaluation artifact of the run
 * @returns {Promise<object[]>} the turns of the sessions
 */
async function turnsOf(evaluation) {
  const homes = [];
  const visit = (value) => {
    if (value === null || typeof value !== 'object') return;
    if (typeof value.agentDir === 'string') homes.push(value.agentDir);
    for (const entry of Object.values(value)) visit(entry);
  };
  visit(evaluation);
  const turns = [];
  for (const home of new Set(homes)) {
    const sessions = path.join(home, 'sessions');
    let directories = [];
    try {
      directories = await readdir(sessions);
    } catch {
      continue;
    }
    for (const directory of directories) {
      const files = await readdir(path.join(sessions, directory)).catch(() => []);
      for (const file of files.filter((name) => name.endsWith('.jsonl') && name !== 'changes.jsonl')) {
        const content = await readFile(path.join(sessions, directory, file), 'utf8').catch(() => '');
        for (const line of content.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) continue;
          let entry = null;
          try {
            entry = JSON.parse(trimmed);
          } catch {
            continue;
          }
          const message = entry?.message;
          if (message?.role !== 'assistant') continue;
          const usage = message.usage ?? {};
          turns.push({
            at: entry.timestamp ?? null,
            stopReason: message.stopReason ?? null,
            usage: {
              input: usage.input ?? null,
              output: usage.output ?? null,
              cacheRead: usage.cacheRead ?? null,
              totalTokens: usage.totalTokens ?? null,
            },
            errorMessage: message.errorMessage ?? null,
            retryAttempt: message.retryRecovery?.attempt ?? null,
            retryStatus: message.retryRecovery?.status ?? null,
            toolCalls: (message.content ?? []).filter((part) => part?.type === 'toolCall').length,
          });
        }
      }
    }
  }
  return turns;
}

/**
 * The **classification** of one permit.
 *
 * @param {object} permit the permit of the ledger
 * @param {object|null} attempt the transport attempt of the permit
 * @param {object[]} turns the turns of the session
 * @returns {object} the classification
 */
export function classifyPermit(permit, attempt = null, turns = []) {
  const confidence = classifyRequest(permit);
  const dispatched = attempt?.dispatched ?? permit.dispatched ?? null;
  const evidence = [];
  // The **settlement**: a permit which still carries `reserved` was
  // never settled. The reason is in the transport's own record.
  if (permit.outcome === 'reserved') {
    evidence.push('the permit was never settled: the ledger has no outcome for it');
  }
  if (attempt !== null) {
    evidence.push(`the transport recorded the attempt: ${attempt.outcome}, dispatched=${String(attempt.dispatched)}, status=${String(attempt.status)}, bytes=${String(attempt.bytes)}`);
    if (typeof attempt.error === 'string') evidence.push(`the transport recorded the error: ${attempt.error}`);
  } else {
    evidence.push('the transport protocol of the run did not survive: no attempt record is available');
  }
  // The **turn**: a turn of the session with the same usage belongs to
  // the request. A request without a turn is a request whose answer
  // never became an assistant message.
  const matching = turns.filter((turn) => turn.usage.totalTokens !== null
    && permit.usage !== null
    && permit.usage !== undefined
    && turn.usage.totalTokens === permit.usage.reportedTotalTokens);
  const turn = matching[0] ?? null;
  if (turn !== null) {
    evidence.push(`the session holds the turn of the request: stopReason=${turn.stopReason}, ${turn.toolCalls} tool call(s)`);
  } else if (permit.usage === null || permit.usage === undefined) {
    evidence.push('the session holds no turn with this request: the answer never became an assistant message');
  }
  let cls = ABORT_CLASSES.UNRECONSTRUCTABLE;
  let reason = 'the state of the request cannot be reconstructed from the surviving artefacts';
  if (permit.outcome === 'reserved' && dispatched === false) {
    cls = ABORT_CLASSES.RESERVED_NO_REQUEST;
    reason = 'the permit was reserved and the request never left the machine';
  } else if (permit.outcome === 'reserved' && dispatched === true) {
    // The request left the machine and the answer never arrived: the
    // route saw the request, the host never saw the answer.
    const answered = permit.status !== null && permit.status !== undefined;
    cls = answered
      ? ABORT_CLASSES.STREAM_ABORTED
      : ABORT_CLASSES.DISPATCHED_NO_RESPONSE;
    reason = answered
      ? 'the route answered, the stream was cut off and the usage was lost'
      : 'the request left the machine and no answer arrived';
  } else if (permit.outcome !== 'reserved' && (permit.usage === null || permit.usage === undefined)) {
    cls = ABORT_CLASSES.USAGE_LOST;
    reason = 'the request was settled without a usage';
  } else if (permit.outcome !== 'reserved') {
    cls = null;
    reason = 'the request completed and reported its usage';
  }
  return {
    index: permit.index,
    arm: permit.arm ?? null,
    purpose: permit.purpose ?? null,
    outcome: permit.outcome ?? null,
    status: permit.status ?? null,
    dispatched,
    usage: permit.usage ?? null,
    reservedAt: permit.at ?? null,
    settledAt: permit.settledAt ?? null,
    class: cls,
    reason,
    turn,
    confidence: confidence.class,
    evidence,
  };
}

/**
 * The **forensics** of one run.
 *
 * @param {object} run the run
 * @returns {Promise<object>} the report of the run
 */
async function forensicsOf(run) {
  // The **artefacts** of the run: the evaluation of the live run and
  // the artifact of the controlled run. Both name the agent home, and
  // the agent home holds the session and the transport protocol.
  const artefacts = [];
  for (const file of [run.evaluation, run.controlled]) {
    if (typeof file !== 'string') continue;
    const content = await readJson(file);
    if (content !== null) artefacts.push(content);
  }
  const permits = await permitsOf(run.ledger);
  const attempts = [];
  const turns = [];
  for (const artefact of artefacts) {
    attempts.push(...await attemptsOf(artefact));
    turns.push(...await turnsOf(artefact));
  }
  const byIndex = new Map(attempts.map((attempt) => [attempt.index, attempt]));
  const records = permits.map((permit) => classifyPermit(
    permit,
    byIndex.get(permit.index) ?? null,
    turns,
  ));
  // The **cache** of the provider: the inference of the dispatch state
  // of a request whose own record did not survive.
  const inference = cacheInference(records);
  for (const record of records) {
    const found = inference.get(record.index);
    if (found === undefined) continue;
    record.inference = found;
  }
  return {
    id: run.id,
    label: run.label,
    permits: records.length,
    turns: turns.length,
    attempts: attempts.length,
    aborted: records.filter((record) => record.class !== null),
    records,
  };
}

/**
 * The **cache inference** of the permits whose record did not survive.
 *
 * The provider caches the **prefix** of a prompt and the next request
 * reads it back. A request which reads a prefix that **no** earlier
 * request of the arm carried proves that an earlier request carried
 * it: the request which was never settled **left the machine**.
 *
 * This is an **inference** from the provider's own figures, not an
 * observation of the request.
 *
 * @param {object[]} records the records of the run
 * @returns {Map<number, object>} the inference per permit index
 */
export function cacheInference(records) {
  const inferences = new Map();
  const byArm = new Map();
  for (const record of records) {
    const list = byArm.get(record.arm) ?? [];
    list.push(record);
    byArm.set(record.arm, list);
  }
  for (const list of byArm.values()) {
    list.sort((left, right) => left.index - right.index);
    for (let position = 0; position < list.length; position += 1) {
      const record = list[position];
      if (record.class !== ABORT_CLASSES.UNRECONSTRUCTABLE) continue;
      const next = list[position + 1];
      if (next === undefined || next.usage === null) continue;
      // The **largest** prefix any earlier request of the arm carried.
      let largest = 0;
      for (let earlier = 0; earlier < position; earlier += 1) {
        const usage = list[earlier].usage;
        if (usage === null) continue;
        largest = Math.max(largest, usage.inputTokens ?? 0);
      }
      const cached = next.usage.cacheReadTokens ?? 0;
      if (cached > largest) {
        inferences.set(record.index, {
          kind: 'cache-prefix',
          dispatched: true,
          detail: `the next request of the arm read ${cached} cached token(s), and no earlier request carried more than ${largest}: the missing request carried that prefix and left the machine`,
          note: 'an inference from the provider\'s own figures, not an observation of the request',
        });
      }
    }
  }
  return inferences;
}

/**
 * The **entry point** of the script.
 *
 * @returns {Promise<void>} nothing
 */
async function main() {
  const report = [];
  for (const run of FORENSIC_RUNS) {
    try {
      report.push(await forensicsOf(run));
    } catch (error) {
      report.push({ id: run.id, label: run.label, error: error.message });
    }
  }
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  for (const entry of report) {
    process.stdout.write(`${entry.label} — ${entry.id}\n`);
    if (entry.error !== undefined) {
      process.stdout.write(`      ${entry.error}\n`);
      continue;
    }
    process.stdout.write(`      ${entry.permits} permit(s), ${entry.turns} turn(s) in the session, ${entry.attempts} transport attempt(s)\n`);
    for (const record of entry.records) {
      const mark = record.class === null ? 'ok  ' : 'ABRT';
      process.stdout.write(`      ${mark} permit ${String(record.index).padStart(4, '0')} arm ${record.arm} ${record.purpose}: ${record.outcome} status=${String(record.status)} dispatched=${String(record.dispatched)} usage=${record.usage === null ? 'none' : record.usage.reportedTotalTokens}\n`);
      if (record.class !== null) {
        process.stdout.write(`            class: ${record.class}\n`);
        process.stdout.write(`            reason: ${record.reason}\n`);
        for (const line of record.evidence) process.stdout.write(`            evidence: ${line}\n`);
        if (record.inference !== undefined) {
          process.stdout.write(`            inference: ${record.inference.detail}\n`);
          process.stdout.write(`            inference note: ${record.inference.note}\n`);
        }
      }
    }
  }
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await main();
