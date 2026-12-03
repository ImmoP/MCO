/**
 * TK-14/R45 — die **Erfolgsmessung** des Netto-Token-Effekts.
 *
 * ## Was dieses Modul misst
 *
 * R45 stellt die Frage: **Was kostet die taskbewusste Aggregation
 * _netto_?**
 *
 * Nicht: "wie viele Byte hat das Aggregat?" — das ist die **Wirkung**, die
 * MCO **beabsichtigt**. Sondern: **wie viele Token kostet der ganze
 * Ablauf** inklusive aller Nebenkosten?
 *
 * ### Der Unterschied zu R44
 *
 * R44 hat die **selektive Kompression** gemessen: das veröffentlichte
 * Frame trug nur einen Ausschnitt, der Restore war **notwendig**, und der
 * Restore-Turn ging als **zusätzlicher** Request in die Bilanz ein.
 *
 * R45 misst die **taskbewusste Aggregation**: das veröffentlichte
 * Aggregat trägt **beide** gefragten Zahlen (`Records: 180`,
 * `Sum(ERRORS): 365`). Der Restore ist damit **nicht** notwendig — und
 * **null** Restore-Aufrufe sind der erwartete Ausgang. Der Vertrag unten
 * fordert das deshalb **ausdrücklich**: ein Restore-Turn wäre ein
 * **zusätzlicher** Request ohne Nutzen und würde den Netto-Effekt
 * verschlechtern.

 * ## Die vier Tokenkategorien
 *
 * Anthropic-Semantik, wortgetreu vom Provider:
 *
 * | Kategorie | Bedeutung |
 * |---|---|
 * | `inputTokens` | der **nicht** gecachte Anteil der Eingabe |
 * | `outputTokens` | die erzeugte Ausgabe |
 * | `cacheReadTokens` | der aus dem Prompt-Cache **gelesene** Anteil |
 * | `cacheWriteTokens` | der in den Prompt-Cache **geschriebene** Anteil |
 *
 * `inputTokens` ist **nicht** die Summe der anderen drei: die Cache-Zähler
 * sind **eigene** Zähler. Deshalb rechnet dieses Modul **nichts**
 * zusammen, das der Provider nicht selbst zusammengerechnet hat.
 *
 * ### `null` ist **nie** `0`
 *
 * Ein Provider, der ein Feld **nicht** meldet, hat **keinen** Wert
 * geliefert. Aus `null` wird hier **nie** eine Null. Stattdessen trägt
 * jede Kategorie eine **Anwesenheitsangabe**:
 *
 * | Anwesenheit | Bedeutung |
 * |---|---|
 * | `COMPLETE` | die Kategorie wurde **in allen** weitergeleiteten Requests **beider** Quellen gemeldet und **stimmt überein** |
 * | `PARTIAL` | die Kategorie wurde in **mindestens einem** Request gemeldet, in **mindestens einem** aber **nicht** |
 * | `UNKNOWN` | die Kategorie wurde in **keinem** Request gemeldet — oder die beiden Quellen **weichen ab** |
 *
 * ### Keine **Gewichtung** in Geld
 *
 * Dieses Modul rechnet **keine** Tokenkategorien in einen Geldbetrag um.
 * Ein solcher Betrag wäre eine **Annahme**, keine Messung: die Gewichte
 * (Listenpreise, Cache-Abschläge, Abonnement-Zugang) sind **nicht**
 * robust und für den Zugangsweg dieser Route (`accessModel: 'subscription'`)
 * gar nicht der Abrechnungsweg. Wo eine Gewichtung **möglich** wäre,
 * nennt dieses Modul stattdessen die **Rohzählung**.
 *
 * @module scripts/tk14-r45-net-token
 */

/**
 * Die vier Kategorien, in der Reihenfolge des Providers.
 *
 * @type {ReadonlyArray<{ key: string, label: string }>}
 */
export const R45_TOKEN_CATEGORIES = Object.freeze([
  Object.freeze({ key: 'inputTokens', label: 'input' }),
  Object.freeze({ key: 'outputTokens', label: 'output' }),
  Object.freeze({ key: 'cacheReadTokens', label: 'cacheRead' }),
  Object.freeze({ key: 'cacheWriteTokens', label: 'cacheWrite' }),
]);

/**
 * Die **Anwesenheitsklassen** einer Kategorie.
 *
 * @type {ReadonlyArray<string>}
 */
export const R45_PRESENCE_CLASSES = Object.freeze([
  'COMPLETE', 'PARTIAL', 'UNKNOWN',
]);

/**
 * Die ** weitergeleiteten** Usage-Einträge eines Arms.
 *
 * Verweigerte Requests (`NOT_FORWARDED`) haben **keinen** Providerkontakt
 * und tragen **keine** Usage. Sie gehören **nicht** in eine Summe.
 *
 * @param {object|null} arm
 * @returns {Array<object>}
 */
export function forwardedEntries(arm) {
  return (arm?.usage?.requests ?? []).filter((entry) => entry.forwarded === true);
}

/**
 * Die **gemessene** Zahl einer Kategorie in einem Request.
 *
 * Ein Request zählt nur, wenn seine **beiden** Quellen vorhanden sind und
 * die Kategorie in **beiden** übereinstimmt (`classification` ist
 * `COMPLETE` oder `PARTIAL` — in beiden Fällen ist die Kategorie selbst
 * belegt).
 *
 * @param {object|null} entry
 * @param {string} category
 * @returns {number|null}
 */
export function categoryValue(entry, category) {
  if (entry === null || typeof entry !== 'object') return null;
  if (entry.forwarded !== true) return null;
  if (entry.classification !== 'COMPLETE' && entry.classification !== 'PARTIAL') {
    return null;
  }
  const value = entry.guard?.[category];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

/**
 * Die **Summe** einer Kategorie über alle weitergeleiteten Requests
 * eines Arms — **mit** Anwesenheitsangabe.
 *
 * ### Die Regel: `null` geht **nicht** in die Summe ein
 *
 * Wenn **ein** Request die Kategorie **nicht** meldet, ist die Summe
 * **unvollständig**. Sie wird trotzdem gebildet — aber sie wird mit
 * `complete: false` und einem **Grund** ausgewiesen, und der Aufrufer
 * darf sie **nicht** als vollständige Zahl lesen. Das ist der Unterschied
 * zwischen "gemessen" und "vollständig gemessen".
 *
 * @param {object|null} arm
 * @param {string} category
 * @returns {{ total: number|null, complete: boolean, measuredRequests: number, missingRequests: number, mismatchedRequests: number, presence: string }}
 */
export function categoryTotal(arm, category) {
  const entries = forwardedEntries(arm);
  let total = 0;
  let measuredRequests = 0;
  let missingRequests = 0;
  let mismatchedRequests = 0;

  for (const entry of entries) {
    const value = categoryValue(entry, category);
    if (value !== null) {
      total += value;
      measuredRequests += 1;
      continue;
    }
    // Der Request **wurde** weitergeleitet — es gab Providerkontakt. Er
    // trägt nur **keinen** brauchbaren Wert für diese Kategorie.
    if (entry.classification === 'UNKNOWN') mismatchedRequests += 1;
    else missingRequests += 1;
  }

  if (entries.length === 0) {
    return {
      total: null,
      complete: false,
      measuredRequests: 0,
      missingRequests: 0,
      mismatchedRequests: 0,
      presence: 'UNKNOWN',
    };
  }
  const complete = missingRequests === 0 && mismatchedRequests === 0;
  // ### Die **drei** Anwesenheitsklassen
  //
  // - `COMPLETE`: die Kategorie wurde in **jedem** weitergeleiteten Request
  //   **gemessen** und die Quellen **stimmten überein**.
  // - `PARTIAL`: die Kategorie wurde in **mindestens einem** Request
  //   gemessen, in **mindestens einem** aber **nicht** — die Summe ist
  //   unvollständig, aber es **gibt** eine Zahl.
  // - `UNKNOWN`: die Kategorie wurde in **keinem** Request gemessen, oder
  //   die beiden Quellen **weichen ab** — es gibt **keine** Zahl, die man
  //   nennen dürfte.
  let presence = 'COMPLETE';
  if (mismatchedRequests > 0) presence = 'UNKNOWN';
  else if (missingRequests > 0) presence = measuredRequests === 0 ? 'UNKNOWN' : 'PARTIAL';
  else if (measuredRequests === 0) presence = 'UNKNOWN';

  return {
    total: complete || measuredRequests > 0 ? total : null,
    complete,
    measuredRequests,
    missingRequests,
    mismatchedRequests,
    presence,
  };
}

/**
 * Die **Netto-Tokenwirkung** eines Arms.
 *
 * Das ist die **gesamte** Rechnung des Arms über **alle** weitergeleiteten
 * Requests: nicht der zweite Request, sondern **alle**. Der Restore-Turn,
 * der Schema-Overhead und die **zusätzlichen** Werkzeugaufrufe sind
 * **darin** enthalten — sie werden **nicht** herausgerechnet.
 *
 * @param {object|null} arm
 * @returns {object}
 */
export function armTokenTotals(arm) {
  const categories = {};
  for (const { key, label } of R45_TOKEN_CATEGORIES) {
    categories[key] = { label, ...categoryTotal(arm, key) };
  }

  const entries = forwardedEntries(arm);
  const allComplete = Object.values(categories).every((c) => c.presence === 'COMPLETE');
  const noneMeasured = Object.values(categories).every((c) => c.measuredRequests === 0);

  // Die **Gesamtsumme** ist nur dann eine Zahl, wenn **alle vier**
  // Kategorien **vollständig** sind. Sonst ist sie `null` — und der
  // Aufrufer bekommt stattdessen die Teilzahlen.
  const total = allComplete
    ? Object.values(categories).reduce((sum, c) => sum + (c.total ?? 0), 0)
    : null;

  return {
    forwardedRequests: entries.length,
    categories,
    total,
    totalIsComplete: allComplete,
    presence: noneMeasured ? 'UNKNOWN' : (allComplete ? 'COMPLETE' : 'PARTIAL'),
  };
}

/**
 * Der **Netto-Effekt** von Arm B gegenüber Arm A.
 *
 * ### Was **darin** enthalten ist
 *
 * - **alle** Kategorien, **aller** weitergeleiteten Requests;
 * - der **Restore-Turn** (er ist ein Request in Arm B);
 * - der **Schema-Overhead** des Restore-Werkzeugs (er steckt in **jedem**
 *   Arm-B-Request);
 * - die **zusätzlichen** Werkzeugaufrufe in Arm B (sie erzeugen Requests).
 *
 * ### Was **nicht** herausgerechnet wird
 *
 * **Nichts.** Ein „fairer" Vergleich, der die zusätzlichen Calls aus Arm B
 * entfernt, wäre eine **Zurechnung**, die es in der Realität nicht gibt:
 * der Restore **kostet** einen Turn. Wer ihn herausrechnet, misst nicht
 * den Effekt von MCO, sondern den Effekt von MCO **ohne** Restore.
 *
 * ### Die Vergleichbarkeit
 *
 * `comparable` ist **wahr** nur, wenn
 *
 * 1. die Usage in **beiden** Armen `COMPLETE` ist, **und**
 * 2. **keine** Confound-Blocker bestehen.
 *
 * Sonst ist der Effekt `NOT_COMPARABLE` — mit einer Notiz, die **nennt**,
 * welcher Unterschied ihn blockiert. Der Zahlenwert bleibt trotzdem
 * stehen: er ist eine **beobachtete Differenz**, keine **kausale**
 * Aussage.
 *
 * @param {object|null} armA
 * @param {object|null} armB
 * @param {{ blockers?: string[], confounds?: object }} [context]
 * @returns {object}
 */
export function netTokenEffect(armA, armB, { blockers = [], confounds = {} } = {}) {
  const a = armTokenTotals(armA);
  const b = armTokenTotals(armB);

  const perCategory = {};
  for (const { key, label } of R45_TOKEN_CATEGORIES) {
    const ca = a.categories[key];
    const cb = b.categories[key];
    perCategory[key] = {
      label,
      armA: { total: ca.total, presence: ca.presence, complete: ca.complete },
      armB: { total: cb.total, presence: cb.presence, complete: cb.complete },
      // `null`, sobald **eine** Seite unvollständig ist — eine Differenz
      // aus unvollständigen Zahlen ist keine Differenz.
      delta: (ca.complete && cb.complete) ? (cb.total ?? 0) - (ca.total ?? 0) : null,
      presence: ca.presence === 'COMPLETE' && cb.presence === 'COMPLETE'
        ? 'COMPLETE'
        : (ca.presence === 'UNKNOWN' || cb.presence === 'UNKNOWN' ? 'UNKNOWN' : 'PARTIAL'),
    };
  }

  const usageCompleteBothArms = a.presence === 'COMPLETE' && b.presence === 'COMPLETE';
  const blockerList = blockers.slice();
  const comparable = usageCompleteBothArms && blockerList.length === 0;

  let classification = 'COMPLETE';
  if (!usageCompleteBothArms) classification = 'UNKNOWN';
  else if (blockerList.length > 0) classification = 'NOT_COMPARABLE';

  return {
    armA: a,
    armB: b,
    perCategory,
    // Die **beobachtete** Differenz der Gesamtzahlen. Sie steht auch dann
    // da, wenn die Läufe nicht vergleichbar sind — mit dem ausdrücklichen
    // Hinweis, dass sie **keine** kausale Aussage ist.
    observedTotalDelta: (a.totalIsComplete && b.totalIsComplete)
      ? (b.total ?? 0) - (a.total ?? 0)
      : null,
    usageCompleteBothArms,
    classification,
    comparable,
    blockers: blockerList,
    confounds,
    note: comparable
      ? null
      : `the two runs are not comparable: ${blockerList.length > 0 ? blockerList.join('; ') : 'the usage is not complete in both arms'}`,
    // Ausdrücklich: **keine** Geldumrechnung.
    monetaryValue: null,
    monetaryNote: 'no monetary value is computed: the token categories cannot be '
      + 'weighted robustly, and this route is accessed by subscription',
  };
}

/**
 * Der **Erfolgsvertrag** von R45.
 *
 * Er sagt, **wann** ein Lauf ein Erfolg ist. Die Definition ist **hart**:
 * jeder einzelne Punkt muss gelten.
 *
 * ### Der Unterschied zu R44
 *
 * R44 verlangte einen **beobachteten Restore** mit vollständigem
 * Original (`restoreDeliveredCompleteOriginal`). R45 verlangt das
 * **Gegenteil**: das Aggregat beantwortet die Aufgabe, also darf **kein**
 * Restore stattfinden. Ein Restore-Turn wäre ein **zusätzlicher**
 * Request ohne Nutzen — und würde den Netto-Effekt verschlechtern.
 *
 * @type {Readonly<object>}
 */
export const R45_SUCCESS_CONTRACT = Object.freeze({
  /** Beide Arme müssen die Aufgabe **vollständig und korrekt** lösen. */
  bothArmsSolved: true,
  /** Das Aggregat muss in Arm B **veröffentlicht** worden sein. */
  aggregatePublishedInArmB: true,
  /** Das Aggregat muss **beide** gefragten Zahlen nennen. */
  aggregateStatesTheCounts: true,
  /** In **keinem** Arm darf ein Restore-Turn stattgefunden haben. */
  noRestoreCalled: true,
  /** **Alle** Provider-Requests müssen erfasst sein — kein stiller Verlust. */
  allRequestsCaptured: true,
  /** Die Usage muss in **beiden** Armen `COMPLETE` sein. */
  usageCompleteBothArms: true,
  /** Das Budget darf **nicht** erschöpft sein. */
  budgetNotExhausted: true,
  /** **Keine** Wiederholung, **kein** Retry, **kein** Modellwechsel. */
  repeatNever: true,
  automaticRetries: false,
  modelFallback: false,
  /** Der **zusätzliche** Aufwand zählt **in** die Bilanz. */
  additionalToolCallsAreNotRemoved: true,
  /** Der Schema-Overhead zählt **in** die Bilanz. */
  restoreSchemaOverheadIsIncluded: true,
  /** **Keine** Geldumrechnung ohne robuste Gewichtung. */
  noMonetaryClaimWithoutRobustWeighting: true,
});
