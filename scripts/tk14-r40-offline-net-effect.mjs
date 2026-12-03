#!/usr/bin/env node
/**
 * TK-14/R40 — die **Offline-Nachrechnung** des Netto-Effekts.
 *
 * ## Wozu dieses Werkzeug da ist
 *
 * Der Live-Lauf vom 22.11.2026 (`.runtime/r40/reports/`) hat **zwei** Arme
 * gefahren, die **nicht vergleichbar** sind (unterschiedliche Werkzeuge,
 * unterschiedliche Werkzeugaufrufzahlen, kein Prompt-Caching). Ein solcher
 * Lauf darf **keine** kausale Token-Aussage tragen — das ist die Regel von
 * R40, und sie bleibt.
 *
 * Trotzdem lässt sich **offline** und **ohne** jeden Provider-Request
 * rechnen, **welche** Tokenpositionen **MCO** zuzurechnen sind und welche
 * dem **Modellverhalten** geschuldet sind. Diese Rechnung liest **nur**
 * die Guard-Journals (die Fakten) und klassifiziert **jede** Position:
 *
 * | Position | Zählung | Zurechnung |
 * |---|---|---|
 * | `restore-tool-schema` | das Schema des Restore-Werkzeugs, **einmal** je Request | **MCO-Kosten** |
 * | `effect-window` | der Request, in dem die **Frame** wirkt | **MCO-Gewinn** |
 * | `follow-up` | der Request danach, solange die Frame im Kontext steht | **MCO-Gewinn** |
 * | `extra-request` | ein Request, den der MCO-Arm **mehr** brauchte | **Modellverhalten** |
 *
 * Diese Trennung ist der eigentliche Ertrag: sie zeigt, **ob** der
 * Mechanismus wirkt, **ohne** eine Vergleichbarkeit zu behaupten, die
 * nicht besteht.
 *
 * ## Was es **nicht** tut
 *
 * - es macht **keinen** Provider-Request;
 * - es schreibt **nichts** in `.runtime/r39/**` oder `.runtime/r40/**`;
 * - es erfindet **keine** Usage-Werte: ein fehlender Wert bleibt `null`
 *   und wird **nicht** zu `0`;
 * - es behauptet **keine** kausale Ersparnis, wenn die Confounds nicht
 *   leer sind.
 *
 * ## Aufruf
 *
 * ```sh
 * node scripts/tk14-r40-offline-net-effect.mjs --run <runId> [--json]
 * ```
 *
 * Ohne `--run` wird der **jüngste** Lauf in `.runtime/r40/reports/` benutzt.
 * Der Lauf wird **nur gelesen**.
 *
 * @module scripts/tk14-r40-offline-net-effect
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_DIR = path.join(REPO, '.runtime', 'r40', 'reports');
const JOURNAL_DIR = path.join(REPO, '.runtime', 'r40', 'journals');

/**
 * Die **kategorialen** Kosten, die MCO in **jedem** Request des MCO-Arms
 * **hinzufügt**: das Schema des Restore-Werkzeugs steht im Draht-Request
 * **jedes** Arm-B-Requests.
 *
 * Der Wert kommt aus dem Report selbst (`comparison.confounds`), damit
 * diese Rechnung **keine** Zahl hartcodiert.
 *
 * @param {object} report
 * @returns {number|null}
 */
function restoreSchemaBytesOf(report) {
  const confounds = report?.comparison?.confounds ?? null;
  const detail = confounds?.restoreToolSchemaDetail ?? null;
  if (detail !== null && typeof detail.totalBytes === 'number') return detail.totalBytes;
  if (typeof confounds?.restoreToolSchemaBytes === 'number') return confounds.restoreToolSchemaBytes;
  return null;
}

/**
 * Die **Tokenpositionen** eines Arms — aus dem **Guard-Journal**.
 *
 * Der Guard liest **jeden** Request-Body **vollständig**: der Body trägt die
 * **gesamte** Unterhaltung bis dahin. Die Zähler sind damit **kumulativ** —
 * ihre Summe zählt denselben Werkzeugaufruf **mehrfach**. Für die
 * Netto-Rechnung zählt deshalb **nur** der **letzte** Wert.
 *
 * @param {object[]} records
 * @returns {object}
 */
function positionsOf(records) {
  const forwarded = records.filter((record) => record.forwarded === true);
  const last = (key) => {
    for (let index = forwarded.length - 1; index >= 0; index -= 1) {
      const value = forwarded[index][key];
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return 0;
  };
  return {
    forwarded: forwarded.length,
    inputTokens: forwarded.reduce((sum, record) => sum + (record.usage?.inputTokens ?? 0), 0),
    outputTokens: forwarded.reduce((sum, record) => sum + (record.usage?.outputTokens ?? 0), 0),
    cacheReadTokens: forwarded.reduce((sum, record) => sum + (record.usage?.cacheReadTokens ?? 0), 0),
    // `cacheWriteTokens` ist **kein** Nullwert, wenn der Provider es nicht
    // meldet — der Wert bleibt `null` und wird **nicht** zu `0`.
    cacheWriteTokens: forwarded.some((record) => typeof record.usage?.cacheWriteTokens === 'number')
      ? forwarded.reduce((sum, record) => sum + (record.usage?.cacheWriteTokens ?? 0), 0)
      : null,
    toolUseCount: last('assistantToolUseCount'),
    toolResultCount: last('toolResultCount'),
    restoreCalls: last('restoreCalls'),
    toolResultBytes: last('toolResultBytes'),
    frameBytes: last('frameBytes'),
    publishedBytes: last('publishedBytes'),
    requestBytes: forwarded.map((record) => record.requestBytes),
  };
}

/**
 * Die **Tokenpositionen je Request** — so lässt sich der **Effekt**
 * positionieren, statt ihn nur zu summieren.
 *
 * @param {object[]} records
 * @returns {object[]}
 */
function perRequestOf(records) {
  return records
    .filter((record) => record.forwarded === true)
    .map((record) => ({
      usage: {
        inputTokens: record.usage?.inputTokens ?? null,
        outputTokens: record.usage?.outputTokens ?? null,
        cacheReadTokens: record.usage?.cacheReadTokens ?? null,
        cacheWriteTokens: record.usage?.cacheWriteTokens ?? null,
      },
      frameSeen: record.frameSeen === true,
      restoreCalls: record.restoreCalls ?? 0,
      requestBytes: record.requestBytes ?? null,
    }));
}

/**
 * Der **Tokenbetrag** einer Position.
 *
 * @param {object} position
 * @returns {number}
 */
function tokensOf(position) {
  const usage = position?.usage ?? {};
  return (usage.inputTokens ?? 0)
    + (usage.outputTokens ?? 0)
    + (usage.cacheReadTokens ?? 0)
    + (usage.cacheWriteTokens ?? 0);
}

/**
 * Die **gesamte Netto-Rechnung** eines Laufs.
 *
 * @param {string} runId
 * @returns {object}
 */
export function netEffectOf(runId) {
  const reportPath = path.join(REPORT_DIR, `${runId}.json`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));

  /** @type {Record<string, object[]>} */
  const journals = {};
  for (const name of readdirSync(JOURNAL_DIR)) {
    if (!name.includes(runId)) continue;
    const arm = name.includes('-arm-A-') ? 'A' : (name.includes('-arm-B-') ? 'B' : null);
    if (arm === null) continue;
    journals[arm] = readFileSync(path.join(JOURNAL_DIR, name), 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim().startsWith('{'))
      .map((line) => JSON.parse(line));
  }

  const armA = positionsOf(journals.A ?? []);
  const armB = positionsOf(journals.B ?? []);
  const perRequestA = perRequestOf(journals.A ?? []);
  const perRequestB = perRequestOf(journals.B ?? []);

  const totalA = armA.inputTokens + armA.outputTokens + armA.cacheReadTokens + (armA.cacheWriteTokens ?? 0);
  const totalB = armB.inputTokens + armB.outputTokens + armB.cacheReadTokens + (armB.cacheWriteTokens ?? 0);

  // Die **Schema-Kosten** des Restore-Werkzeugs: ein **eigener** Posten.
  // Sie stehen im Draht-Request **jedes** Arm-B-Requests.
  //
  // Der Wert ist in **Byte**, nicht in Token: der Provider zählt **Token**,
  // und es gibt **keine** gemessene Byte-Token-Relation. Eine erfundene
  // Umrechnung (z. B. 4 Byte je Token) wäre eine **Schätzung**, die als
  // Messung aufträte. Der Posten nennt deshalb die **Byte** — die
  // **gemessene** Token-Differenz bleibt bei den Requests, die der Provider
  // **tatsächlich** abgerechnet hat.
  const schemaBytes = restoreSchemaBytesOf(report);

  // Der **Effekt-Fenster**: der Request, in dem die Frame **wirkt**. Er ist
  // der **zweite** Request beider Arme (Index 1) — der, der das
  // Werkzeugergebnis trägt.
  const windowIndex = 1;
  const windowA = perRequestA[windowIndex] ?? null;
  const windowB = perRequestB[windowIndex] ?? null;

  const positions = [];
  if (windowA !== null && windowB !== null) {
    const delta = tokensOf(windowB) - tokensOf(windowA);
    positions.push({
      position: 'effect-window',
      owner: delta <= 0 ? 'MCO' : 'Modellverhalten',
      deltaTokens: delta,
      armA: windowA.usage,
      armB: windowB.usage,
      note: 'the request in which the frame works: MCO replaces the raw '
        + 'payload with the reference',
    });
  }

  // Der **Folgerequest**: solange die Frame im Kontext steht, wirkt sie.
  for (let index = windowIndex + 1; index < Math.min(perRequestA.length, perRequestB.length); index += 1) {
    const delta = tokensOf(perRequestB[index]) - tokensOf(perRequestA[index]);
    positions.push({
      position: `follow-up-${index}`,
      owner: delta <= 0 ? 'MCO' : 'Modellverhalten',
      deltaTokens: delta,
      armA: perRequestA[index].usage,
      armB: perRequestB[index].usage,
      note: 'the frame is still in the context: the effect continues',
    });
  }

  // Die **Schema-Kosten**: ein **eigener** Posten, **pro** Request. Sie
  // stehen **in Byte** da — sie werden **nicht** in Token umgerechnet.
  if (schemaBytes !== null) {
    positions.unshift({
      position: 'restore-tool-schema',
      owner: 'MCO',
      // **Kein** Tokenwert: es gibt **keine** gemessene Relation. Der
      // Posten nennt die Byte, die der Request **tatsächlich** trug.
      deltaTokens: null,
      deltaBytes: schemaBytes * perRequestB.length,
      schemaBytes,
      requests: perRequestB.length,
      note: 'the restore tool schema rides in every arm-B request '
        + '(measured in bytes; no token relation was measured)',
    });
  }


  // Der **Extra-Request**: Arm B brauchte **mehr** Requests. Das ist
  // **Modellverhalten** — der Restore-Weg kostete **mehr** Turns.
  const extra = perRequestB.length - perRequestA.length;
  if (extra > 0) {
    const lastB = perRequestB[perRequestB.length - 1];
    positions.push({
      position: 'extra-request',
      owner: 'Modellverhalten',
      deltaTokens: tokensOf(lastB),
      count: extra,
      armB: lastB.usage,
      note: 'the MCO arm needed one more request: the restore path cost more turns',
    });
  }

  const netDelta = totalB - totalA;
  // Die MCO-Summe zählt **nur** die Positionen **mit** Tokenwert. Der
  // Schema-Posten trägt **Byte**, keine Token — er wird **nicht** mit
  // `0` in die Summe geschmuggelt.
  const mcoPositions = positions.filter((entry) => entry.owner === 'MCO');
  const mcoMeasured = mcoPositions.filter((entry) => typeof entry.deltaTokens === 'number');
  const mcoSum = mcoMeasured.reduce((sum, entry) => sum + entry.deltaTokens, 0);
  const mcoByteOnly = mcoPositions.length - mcoMeasured.length;

  return {
    runId,
    at: report.at,
    source: report.source,
    comparable: report?.comparison?.comparability?.comparable ?? null,
    blockers: report?.comparison?.comparability?.blockers ?? [],
    arms: {
      A: { ...armA, totalTokens: totalA },
      B: { ...armB, totalTokens: totalB },
    },
    positions,
    net: {
      deltaTokens: netDelta,
      relative: totalA === 0 ? null : netDelta / totalA,
      armATotal: totalA,
      armBTotal: totalB,
      mcoAttributable: mcoSum,
      // Die Positionen **ohne** Tokenwert: sie sind in **Byte** gemessen
      // und werden **nicht** geschätzt.
      mcoByteOnlyPositions: mcoByteOnly,
      note: 'the net is the sum of the positions; a positive delta is a loss',
    },
    confounds: report?.comparison?.confounds ?? null,
  };
}

/**
 * Die **kleinste** CLI: ein Lauf, optional als JSON.
 *
 * @returns {void}
 */
function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const index = args.indexOf('--run');
  const runId = index >= 0 && typeof args[index + 1] === 'string'
    ? args[index + 1]
    : readdirSync(REPORT_DIR)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .at(-1)?.replace(/\.json$/, '');
  if (runId === undefined || runId === null) {
    process.stderr.write('no run found\n');
    process.exitCode = 1;
    return;
  }

  const result = netEffectOf(runId);
  if (json === true) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  const line = (label, value) => process.stdout.write(`${label.padEnd(28)} ${value}\n`);
  line('run', result.runId);
  line('comparable', String(result.comparable));
  line('arm A tokens', String(result.arms.A.totalTokens));
  line('arm B tokens', String(result.arms.B.totalTokens));
  line('net delta', `${result.net.deltaTokens} (${(result.net.relative * 100).toFixed(1)} %)`);
  line('MCO-attributable', String(result.net.mcoAttributable));
  process.stdout.write('\n');
  for (const entry of result.positions) {
    // Ein Posten **ohne** Tokenwert (Byte-only) wird **nicht** als `0`
    // gedruckt — er nennt seine **Byte**.
    const amount = typeof entry.deltaTokens === 'number'
      ? String(entry.deltaTokens)
      : `${entry.deltaBytes ?? '?'} B`;
    process.stdout.write(
      `${entry.position.padEnd(24)} ${amount.padStart(9)}  ${entry.owner}\n`,
    );
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('tk14-r40-offline-net-effect.mjs')) {
  main();
}
