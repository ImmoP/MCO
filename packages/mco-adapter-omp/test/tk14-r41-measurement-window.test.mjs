/**
 * TK-14/R41 — das **Messfenster** vor dem Store-Purge.
 *
 * ## Was hier festgehalten wird
 *
 * Der Store räumt den Namespace einer beendeten Sitzung auf. Das ist
 * richtig — eine beendete Sitzung hinterlässt nichts — und es bleibt so.
 * Aber es zerstört genau das, was eine Messung braucht: das
 * **persistierte Original**.
 *
 * Ein Leser, der **nach** dem Sessionende in den Store schaut, findet
 * nichts und kann nicht unterscheiden, ob der Restore funktioniert hat.
 * Das Messfenster öffnet dieses Fenster **innerhalb** der Sitzung: es
 * kopiert die Originale **vor** dem Purge.
 *
 * ## Die beiden Invarianten
 *
 * 1. **Der Roundtrip ist messbar.** Der Snapshot trägt das Original, und
 *    es ist **byteidentisch** mit dem, was der Restore liefert.
 * 2. **Der Purge bleibt.** Nach dem Sessionende ist der Store leer — der
 *    Snapshot ist ein **Messartefakt** und liegt außerhalb des Stores.
 *
 * Und die dritte, die Sicherheitsgrenze:
 *
 * 3. **Fremde Sitzungen bleiben fremd.** Der Snapshot kopiert nur die
 *    Originale **dieser** Sitzung.
 *
 * Alles offline, deterministisch, ohne Modell und ohne Provider.
 *
 * @module @mco/adapter-omp/test/tk14-r41-measurement-window
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';

import { validatePolicy } from '@mco/config';

import { installLocalBeta } from '../src/tk14-local-beta-entry.js';
import { resetV1RuntimeSwitch } from '../src/tk14-v1-runtime-switch.js';
import { resetLocalBetaNonces } from '../src/tk12-local-beta-authority.js';

/** Die Sitzung, um die es geht. */
const SESSION = 'tk41-measurement-session';
/** Der Aufruf des Werkzeugs. */
const CALL = 'call_tk41_measurement';

/**
 * Eine Nutzlast, die groß genug ist, um jedes Größengate zu überschreiten
 * (`MCO_V1_MIN_BYTES`, `DIAGNOSIS_MIN_TEXT_LENGTH` **und** die selektive
 * Schwelle von 4 KiB) und die Zeilen trägt, an denen sich der
 * Originalvergleich festmachen lässt.
 *
 * Unterhalb der selektiven Schwelle wird das Ergebnis **bewusst**
 * umgangen — dann trägt dieses Fenster nichts. Das ist der Grund für die
 * Größe: das Fenster prüft den **Restorpfad**, nicht den Bypass.
 */
const TABLE = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 180 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 3 ? 41 : index === 23 ? 58 : index === 41 ? 62 : (index % 4);
    const rate = index === 3 ? 4.0000 : index === 23 ? 3.4991 : index === 41 ? 2.1129 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
].join('\n') + '\n';

const roots = [];
function scratch(label) {
  const root = mkdtempSync(path.join(tmpdir(), `mco-r41-${label}-`));
  roots.push(root);
  return root;
}

test.after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
  resetV1RuntimeSwitch();
  resetLocalBetaNonces();
});

function betaPolicy(extra = {}) {
  return validatePolicy({ v1: { enabled: true, mode: 'local-beta', ...extra } });
}

function fakeApi() {
  const handlers = new Map();
  const tools = [];
  return {
    handlers,
    tools,
    zod: {
      string: () => ({ optional() { return { optional: true }; } }),
      number: () => ({ optional() { return { optional: true }; } }),
      object: (properties) => properties,
    },
    registerTool(config) { tools.push(config); },
    on(event, handler) { handlers.set(event, handler); },
    getAllTools() { return tools; },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      return handler === undefined ? undefined : handler(payload, ctx);
    },
  };
}

function context(sessionId = SESSION, kind = 'main') {
  return { agent: { kind }, sessionManager: { getSessionId: () => sessionId } };
}

function toolEvent(text = TABLE, overrides = {}) {
  return {
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text }],
    details: {
      wallTimeNoticeEmitted: false, timeoutSeconds: 120, wallTimeMs: 12, trace: {},
    },
    ...overrides,
  };
}

/**
 * Die Dateien des Beta-Stores, ohne den Marker der Beta-Autorität.
 */
function storeFiles(directory) {
  return readdirSync(directory).filter((name) => !name.startsWith('.')).sort();
}

/**
 * Der Snapshot des Messfensters, oder `null`.
 */
function readSnapshot(snapshotPath) {
  try {
    const raw = readFileSync(snapshotPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed?.schema === 'mco-measurement-snapshot/v1' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Die Envelopes des Beta-Stores mit einer **bestimmten** `kind`.
 *
 * Der Store hält nach dem Purge noch sein **Journal** — das muss
 * bleiben, es trägt die getilgten Einträge. Der Nachweis lautet daher
 * nicht "die Datei ist weg", sondern "**kein** `tool-result`-Envelope
 * ist mehr da".
 *
 * @param {string} directory
 * @param {string} kind
 * @returns {string[]}
 */
function envelopesOfKind(directory, kind) {
  /** @type {string[]} */
  const found = [];
  for (const name of storeFiles(directory)) {
    let parsed = null;
    try {
      parsed = JSON.parse(readFileSync(path.join(directory, name), 'utf8'));
    } catch {
      continue;
    }
    if (parsed?.kind === kind) found.push(name);
  }
  return found;
}

/**
 * Eine Beta, eine Sitzung, ein Werkzeugergebnis, ein Sessionende.
 *
 * @param {object} options
 * @param {string|null} [options.snapshotPath] where the snapshot is written
 * @returns {Promise<object>} the beta, the api and the paths
 */
async function withSession({ snapshotPath = null } = {}) {
  const root = scratch('session');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const api = fakeApi();
  const beta = await installLocalBeta(api, {
    policy: betaPolicy(),
    storeDirectory: store,
    ...(snapshotPath !== null ? { measurementSnapshotPath: snapshotPath } : {}),
  });
  const ctx = context();
  await api.emit('session_start', {}, ctx);
  return {
    root, store, api, beta, ctx,
    snapshotPath: snapshotPath ?? path.join(root, 'snapshot.json'),
  };
}

// ---------------------------------------------------------------------------

test('R41/1: das Messfenster trägt das Original — byteidentisch', async () => {
  const root = scratch('snapshot');
  const snapshotPath = path.join(root, 'measurement-snapshot.json');
  const { beta, api, ctx, store } = await withSession({ snapshotPath });
  try {
    assert.equal(beta.admitted, true, String(beta.code));

    // Das Werkzeugergebnis wird **veröffentlicht**: der V1-Rahmen trägt die
    // Referenz, das Original liegt im Store.
    const patch = await beta.toolResult(toolEvent(), ctx);
    assert.notEqual(patch, undefined, 'the V1 frame must be published');
    const reference = /\[mco-ref:[^\]\r\n]+\]/.exec(JSON.stringify(patch));
    assert.ok(reference !== null, 'the frame must carry a store reference');
    const contentId = /\[mco-ref:([0-9a-f]{64}):/.exec(reference[0])[1];

    // Das Sessionende: der Snapshot entsteht **vor** dem Purge.
    await api.emit('session_shutdown', {}, ctx);
    assert.equal(beta.purged, true, 'the purge must still run');
    assert.equal(beta.snapshotCode, 'MCO_MEASUREMENT_SNAPSHOT_OK');
    assert.ok(beta.snapshotEntries >= 1, 'the snapshot must hold the original');

    const snapshot = readSnapshot(snapshotPath);
    assert.ok(snapshot !== null, 'the snapshot must be readable');
    assert.equal(snapshot.sessionId, SESSION);
    const entry = snapshot.entries.find((candidate) => candidate.contentId === contentId);
    assert.ok(entry !== null, 'the snapshot must hold the published original');
    assert.equal(entry.kind, 'tool-result');
    assert.equal(entry.sizeBytes, Buffer.byteLength(TABLE, 'utf8'));

    // **Byteidentisch**: der Snapshot trägt die Originalbytes, nicht eine
    // Zusammenfassung von ihnen.
    const bytes = Buffer.from(entry.content, 'base64');
    assert.equal(bytes.byteLength, Buffer.byteLength(TABLE, 'utf8'));
    assert.equal(bytes.toString('utf8'), TABLE);

    // Und der Purge hat gewirkt: kein `tool-result`-Envelope ist mehr da.
    // Das **Journal** bleibt — es trägt die getilgten Einträge.
    assert.deepEqual(envelopesOfKind(store, 'tool-result'), [],
      'the purge must leave no tool-result envelope behind');
  } finally {
    beta.dispose();
  }
});

test('R41/2: der Purge löscht die Sitzung — auch mit Messfenster', async () => {
  const root = scratch('purge');
  const snapshotPath = path.join(root, 'measurement-snapshot.json');
  const { beta, api, ctx, store } = await withSession({ snapshotPath });
  try {
    await beta.toolResult(toolEvent(), ctx);

    // **Vor** dem Ende hält der Store das Original.
    assert.equal(envelopesOfKind(store, 'tool-result').length, 1,
      'the store must hold the original while the session lives');

    await api.emit('session_shutdown', {}, ctx);

    // **Nach** dem Ende: kein `kind=tool-result`-Envelope mehr.
    assert.equal(beta.purged, true, String(beta.purgeCode));
    assert.deepEqual(envelopesOfKind(store, 'tool-result'), [],
      'the purge must delete the session');
  } finally {
    beta.dispose();
  }
});

test('R41/3: ohne Messfenster ändert sich nichts', async () => {
  const { beta, api, ctx, store } = await withSession();
  try {
    await beta.toolResult(toolEvent(), ctx);
    await api.emit('session_shutdown', {}, ctx);
    // Ohne Pfad gibt es keinen Snapshot und keinen Code — die Beta
    // verhält sich exakt wie vorher.
    assert.equal(beta.snapshotCode, 'MCO_MEASUREMENT_SNAPSHOT_NO_PATH');
    assert.equal(beta.snapshotEntries, 0);
    assert.equal(beta.purged, true);
    assert.deepEqual(envelopesOfKind(store, 'tool-result'), []);
  } finally {
    beta.dispose();
  }
});

test('R41/4: das Messfenster kopiert nur die eigene Sitzung', async () => {
  const root = scratch('isolation');
  const snapshotPath = path.join(root, 'measurement-snapshot.json');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });

  const api = fakeApi();
  const beta = await installLocalBeta(api, {
    policy: betaPolicy(),
    storeDirectory: store,
    measurementSnapshotPath: snapshotPath,
  });
  const own = context('tk41-own-session');
  const foreign = context('tk41-foreign-session');
  try {
    await api.emit('session_start', {}, own);
    assert.equal(beta.admitted, true, String(beta.code));
    await beta.toolResult(toolEvent(TABLE), own);

    // Eine **fremde** Sitzung schreibt **direkt** in denselben Store — der
    // Store hält beide Sitzungen nebeneinander, das Messfenster darf nur
    // die eigene kopieren.
    const { createDurableStore } = await import('../src/tk12-durable-store.js');
    const handle = await createDurableStore({ directory: store, preference: 'files' });
    try {
      const seam = handle.store;
      await seam.start();
      const persisted = await seam.put('FREMDE SITZUNG\n'.repeat(80), {
        sessionId: 'tk41-foreign-session', kind: 'tool-result',
      });
      assert.equal(typeof persisted?.id, 'string',
        'the foreign original must be storable');
    } finally {
      await handle.close();
    }

    await api.emit('session_shutdown', {}, own);

    const snapshot = readSnapshot(snapshotPath);
    assert.ok(snapshot !== null, 'the snapshot must be readable');
    assert.equal(snapshot.sessionId, 'tk41-own-session',
      'the snapshot belongs to the session it was taken for');
    assert.ok(snapshot.entries.length >= 1);
    for (const entry of snapshot.entries) {
      const bytes = Buffer.from(entry.content, 'base64').toString('utf8');
      assert.equal(bytes.includes('FREMDE SITZUNG'), false,
        "a foreign session's original must never be copied");
    }
  } finally {
    beta.dispose();
  }
});
