/**
 * TK-14/R38 — das **dauerhafte Minimaljournal** eines Laufs.
 *
 * ## Warum es vor dem Start existiert
 *
 * R37 hat die Freigabe verbraucht und ist danach mit Exitcode 13 gestorben,
 * **ohne** einen Bericht zu schreiben: der Arbeitsbereich lag in `%TEMP%`
 * und enthielt nur leere Verzeichnisse. Aus dem Lauf selbst war nicht
 * ablesbar, wie weit er gekommen war — die Aussage „null Requests" hing an
 * einem Beweis, den niemand geführt hatte.
 *
 * Dieses Journal wird deshalb **vor** der ersten Vorbedingung angelegt, es
 * liegt **außerhalb** des flüchtigen Arbeitsbereichs, und jeder Datensatz
 * trägt den vollständigen Minimalzustand. Ein Lauf, dessen Cleanup
 * fehlschlägt, verliert seinen Arbeitsbereich — nicht sein Journal.
 *
 * ## Warum synchron geschrieben wird
 *
 * Die Datensätze sind klein (wenige hundert Byte). `appendFileSync` ist
 * die einzige Form, die auch dann noch schreibt, wenn der Prozess über
 * `process.on('exit')` oder ein Signal verlässt — ein asynchrones
 * `appendFile` in einem Exit-Handler schreibt nichts mehr. Die Kosten sind
 * eine Handvoll Millisekunden pro Phase, und die Phasen sind gezählt.
 *
 * @module scripts/tk14-r38-journal
 */

import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Die Schema-Kennung des Journals. */
export const R38_JOURNAL_SCHEMA = 'mco-r38-journal/v1';

/** Die Version, an die das Journal gebunden ist. */
export const R38_JOURNAL_VERSION = 'R38';

/**
 * Die Felder, die **jeder** Datensatz trägt. Der Auftrag nennt sie; hier
 * sind sie eine Liste, damit ein Test sie prüfen kann, statt sie zu
 * wiederholen.
 *
 * @type {readonly string[]}
 */
export const R38_JOURNAL_REQUIRED_FIELDS = Object.freeze([
  'phase',
  'releaseConsumed',
  'grantedDispatches',
  'dispatchedDispatches',
  'openRequests',
  'httpStatus',
  'childExitCode',
  'relayShutdown',
  'errorClassification',
]);

/**
 * Der Minimalzustand. Er wird bei jedem Datensatz mitgeschrieben, damit
 * eine abgeschnittene Datei (Absturz mitten im Lauf) trotzdem lesbar ist:
 * die **letzte** Zeile ist der Zustand, nicht ein Delta.
 *
 * @returns {object}
 */
function initialState() {
  return {
    releaseConsumed: false,
    grantedDispatches: 0,
    dispatchedDispatches: 0,
    openRequests: 0,
    httpStatus: null,
    childExitCode: null,
    relayShutdown: 'not-started',
    errorClassification: 'NONE',
  };
}

/**
 * Ein laufendes Journal.
 *
 * @typedef {object} RunJournal
 * @property {string} id
 * @property {string} file
 * @property {(record: object) => object} write
 * @property {(patch: object) => object} update
 * @property {() => object[]} read
 * @property {boolean} degraded
 * @property {object} state
 */

/**
 * Legt das Journal an und schreibt den **ersten** Datensatz (`phase:
 * 'start'`), bevor der Aufrufer irgendetwas anderes tut.
 *
 * Ein Fehlschlag hier ist ein Grund, den Lauf **nicht** zu starten: der
 * Auftrag verlangt ein Journal vor dem Start, nicht nach dem Lauf.
 *
 * @param {object} options
 * @param {string} options.directory das dauerhafte Verzeichnis
 * @param {string} options.implementationDigest der R38-Digest
 * @param {string|null} [options.runId] eine feste Kennung (Tests)
 * @param {() => string} [options.clock]
 * @returns {RunJournal}
 */
export function createRunJournal({
  directory, implementationDigest, runId = null, clock = () => new Date().toISOString(),
} = {}) {
  if (typeof directory !== 'string' || directory.length === 0) {
    throw new TypeError('MCO_R38_JOURNAL_NO_DIRECTORY: a durable journal directory is required');
  }
  if (typeof implementationDigest !== 'string' || !/^[0-9a-f]{64}$/.test(implementationDigest)) {
    throw new TypeError('MCO_R38_JOURNAL_NO_DIGEST: the journal must name the version it belongs to');
  }
  mkdirSync(directory, { recursive: true });

  const id = typeof runId === 'string' && runId.length > 0
    ? runId
    : `${clock().replace(/[:.]/g, '-')}-${process.pid}-${randomBytes(4).toString('hex')}`;
  const file = path.join(directory, `${id}.jsonl`);

  let seq = 0;
  let degraded = false;
  const state = initialState();

  const write = (record = {}) => {
    const line = {
      schema: R38_JOURNAL_SCHEMA,
      version: R38_JOURNAL_VERSION,
      implementationDigest,
      runId: id,
      seq: seq++,
      at: clock(),
      ...state,
      ...record,
    };
    try {
      appendFileSync(file, `${JSON.stringify(line)}\n`, 'utf8');
    } catch {
      // Ein Journal, das mitten im Lauf nicht mehr schreiben kann, darf den
      // Lauf nicht in einen anderen Zustand bringen — aber es darf auch
      // nicht behaupten, es sei vollständig.
      degraded = true;
    }
    return line;
  };

  const update = (patch = {}) => {
    Object.assign(state, patch);
    return state;
  };

  const read = () => {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    return text
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { schema: R38_JOURNAL_SCHEMA, unparsable: line.slice(0, 200) };
        }
      });
  };

  // Der erste Datensatz entsteht **hier**, nicht beim Aufrufer.
  write({ phase: 'start' });

  return {
    id,
    file,
    write,
    update,
    read,
    get degraded() { return degraded; },
    get state() { return { ...state }; },
  };
}
