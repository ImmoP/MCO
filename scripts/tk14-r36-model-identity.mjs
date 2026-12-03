#!/usr/bin/env node
/**
 * TK-14/R36 — die **Modellidentität** eines Live-Laufs.
 *
 * ## Warum dieses Modul existiert
 *
 * Der R35-Live-Lauf hat bewiesen, was ein Lauf **ohne** `--model` tut: der
 * Host löst sein Modell aus dem **lokalen** Katalog des isolierten
 * Agenten-Heims auf. Ein frisch angelegtes Heim hat keine `models.yml`, also
 * greift der Katalog des Hosts — im R35-Lauf `ollama/qwen25-coder-baseline:
 * latest`. Das Modell, das der Lauf messen sollte, war nie im Request.
 *
 * `[MESS]` R36 reproduziert das mit dem exakten R35-Argumentvektor: leerer
 * Home, kein `--model` → der Lauf endet ohne Modellantwort
 * (`Deadline exceeded`), und der Host hat sein eingebautes Modell gewählt.
 *
 * ## Was die Route ausmacht
 *
 * Die gepinnte Route ist keine Erfindung dieses Auftrags. Sie steht in den
 * historischen Messartefakten:
 *
 * | Ding | Wert | Quelle |
 * |---|---|---|
 * | Modellkennung (vollständig) | `manifest/minimax/MiniMax-M3-subscription` | `artifacts/e3-live-run-4.json` → `route.model` |
 * | Providerpräfix der Kennung | `manifest` | derselbe Wert, Präfix vor dem ersten `/` |
 * | Draht-ID | `minimax/MiniMax-M3-subscription` | `scripts/tk14-r31-a5-protocol.mjs` → `A5_WIRE_MODEL` |
 * | Endpunkt | `http://100.64.0.10:2100/v1` | `artifacts/e3-live-run-4.json` → `route.endpoint` |
 * | Abrechnung | `flat_rate` | ebd. → `route.accessModel` |
 *
 * **Was im Artefakt `route.provider` heißt, ist nicht das Präfix.** Dort
 * steht `pilot-provider`, die eigene Bezeichnung des Piloten für seinen Arm.
 * Der Name, unter dem der Host die Route führt, ist der **Präfix der
 * Modellkennung** (`manifest`), und genau ihn registriert die Erweiterung.
 * `[MESS]` `omp models find MiniMax-M3` löst ihn als `manifest/…` auf.
 *
 * `[MESS]` Ein Provider, den eine Erweiterung unter dem Namen `manifest`
 * registriert, wird vom Host angenommen, und
 * `--model=manifest/minimax/MiniMax-M3-subscription` löst **exakt** darauf
 * auf: der Host schickt `model: "minimax/MiniMax-M3-subscription"` auf den
 * Draht, zwei Requests für einen Tool-Aufruf plus Antwort, ohne
 * Zwischenrunde.
 *
 * ## Was dieses Modul **nicht** tut
 *
 * Es spricht mit keinem Provider. Es schreibt nur die Dateien, die den Host
 * binden, und es prüft die aufgelöste Identität **vor** dem ersten Request.
 *
 * @module scripts/tk14-r36-model-identity
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Die gepinnte Route. Jeder Wert ist aus einem historischen Artefakt
 * abgeleitet, keiner ist geraten.
 *
 * @type {Readonly<object>}
 */
export const R36_ROUTE = Object.freeze({
  /** Die **vollständige** Modellkennung, wie sie `--model` erwartet. */
  model: 'manifest/minimax/MiniMax-M3-subscription',
  /** Der Providername, unter dem der Host die Route führt. */
  provider: 'manifest',
  /** Die Modell-ID **auf dem Draht**. */
  wireModelId: 'minimax/MiniMax-M3-subscription',
  /** Die Modell-ID ohne Providerpräfix, wie sie in `models.yml` steht. */
  modelId: 'minimax/MiniMax-M3-subscription',
  /** Der Endpunkt (ohne `/chat/completions`). */
  endpoint: 'http://100.64.0.10:2100/v1',
  /** Die Abrechnungsklasse der Route. */
  accessModel: 'flat_rate',
  /** Ob die Route Denkschritte deklariert. */
  reasoning: true,
});

/** Die Namen der Umgebungsvariablen, die den Schlüssel tragen — nie ihr Wert. */
export const R36_KEY_VARIABLE = 'MANIFEST_API_KEY';

/**
 * Die **Ablehnungscodes** der Identitätsprüfung.
 *
 * Jeder Code ist ein Grund, aus dem der Lauf **nicht** startet. Keiner davon
 * ist ein Fallback: ein Lauf, dessen Modell nicht das erwartete ist, ist ein
 * anderer Lauf.
 */
export const R36_IDENTITY_CODES = Object.freeze({
  MODEL_NOT_EXPECTED: 'MCO_R36_MODEL_NOT_EXPECTED',
  MODEL_UNRESOLVED: 'MCO_R36_MODEL_UNRESOLVED',
  MODEL_FALLBACK: 'MCO_R36_MODEL_FALLBACK',
  PROVIDER_MISMATCH: 'MCO_R36_PROVIDER_MISMATCH',
  WIRE_MODEL_MISMATCH: 'MCO_R36_WIRE_MODEL_MISMATCH',
  TOOLS_NOT_DECLARED: 'MCO_R36_TOOLS_NOT_DECLARED',
  RETRY_NOT_BOUND: 'MCO_R36_RETRY_NOT_BOUND',
});

/**
 * Die **Provider-Kennung** einer vollständigen Modellkennung.
 *
 * `manifest/minimax/MiniMax-M3-subscription` → `manifest`. Eine Kennung ohne
 * Schrägstrich hat keinen Provider: sie wird **nicht** geraten.
 *
 * @param {string} model
 * @returns {string|null}
 */
export function providerOf(model) {
  if (typeof model !== 'string') return null;
  const separator = model.indexOf('/');
  if (separator <= 0 || separator === model.length - 1) return null;
  return model.slice(0, separator);
}

/**
 * Die Modell-ID **auf dem Draht** einer vollständigen Kennung.
 *
 * `manifest/minimax/MiniMax-M3-subscription` → `minimax/MiniMax-M3-subscription`.
 *
 * @param {string} model
 * @returns {string|null}
 */
export function wireModelOf(model) {
  if (typeof model !== 'string') return null;
  const separator = model.indexOf('/');
  if (separator <= 0 || separator === model.length - 1) return null;
  return model.slice(separator + 1);
}


/**
 * Die **Überlagerung**, die den Host bindet.
 *
 * Drei Zusicherungen in einer Datei, jede einzeln nötig:
 *
 * - `retry.enabled:false` und `maxRetries:0` — der Host wiederholt einen
 *   Request nicht von selbst. `[MESS]` Ohne diese Zeilen schickte der Host
 *   für eine triviale Aufgabe **zwölf** Requests, weil er nach einer
 *   „nicht handlungsfähigen" Antwort erneut fragte. Das wäre ein
 *   stiller Retry **und** ein Verbrauch, den niemand freigegeben hat.
 * - `retry.modelFallback:false` — kein stiller Wechsel auf ein anderes
 *   Modell. Der R35-Defekt in seiner zweiten Form.
 * - `tools.format: native` steht in `config.yml`, nicht hier.
 *
 * Die Datei ist eine **prozesslokale** Überlagerung (`--config`); sie
 * berührt die globale Installation nicht.
 *
 * @param {object} [options]
 * @param {boolean} [options.retry]
 * @param {number} [options.maxRetries]
 * @param {boolean} [options.modelFallback]
 * @returns {Readonly<object>} die Überlagerung
 */
export function bindingOverlay({
  retry = false, maxRetries = 0, modelFallback = false,
} = {}) {
  return Object.freeze({
    retry: Object.freeze({
      enabled: retry === true,
      maxRetries: Number.isInteger(maxRetries) ? maxRetries : 0,
      modelFallback: modelFallback === true,
    }),
  });
}

/**
 * Liest die `model_change`-Einträge eines Session-Protokolls.
 *
 * Der Host schreibt sie, wenn er ein Modell auflöst; sie tragen die
 * aufgelöste Kennung und die Angabe, ob sie ein **Fallback** war. Das ist
 * die einzige Stelle, an der die Identität von außen sichtbar ist.
 *
 * @param {string[]} sessionFiles die rohen Dateiinhalte
 * @returns {{ observed: boolean, models: string[], fallbacks: object[] }}
 */
export function observeModelIdentity(sessionFiles) {
  const models = [];
  const fallbacks = [];
  for (const content of sessionFiles) {
    for (const line of String(content).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'model_change') continue;
      const model = typeof entry.model === 'string' ? entry.model : null;
      if (model !== null && !models.includes(model)) models.push(model);
      if (entry.resolvedModelIsFallback === true) fallbacks.push({ model });
    }
  }
  return { observed: models.length > 0, models, fallbacks };
}

/**
 * Prüft die **aufgelöste** Modellidentität gegen die erwartete.
 *
 * Vier Fragen, vier Antworten — und jede falsche Antwort ist ein Abbruch:
 *
 * 1. Hat der Host überhaupt ein Modell aufgelöst?
 * 2. Ist es **genau** das erwartete?
 * 3. War es ein Fallback?
 * 4. Hat der Lauf den Werkzeugkanal deklariert?
 *
 * Ein Lauf, der keine Modellantwort erzeugt, hat auch keinen
 * `model_change` — und damit ist seine Identität **unbekannt**, nicht
 * „vermutlich richtig".
 *
 * @param {object} options
 * @param {{ observed: boolean, models: string[], fallbacks: object[] }} options.identity
 * @param {string} [options.expected]
 * @param {boolean|null} [options.toolsDeclared]
 * @param {object|null} [options.overlay]
 * @returns {{ ok: boolean, code: string|null, detail: object }}
 */
export function checkModelIdentity({
  identity, expected = R36_ROUTE.model, toolsDeclared = null, overlay = null,
} = {}) {
  const problems = [];
  const models = Array.isArray(identity?.models) ? identity.models : [];
  const fallbacks = Array.isArray(identity?.fallbacks) ? identity.fallbacks : [];
  if (identity?.observed !== true || models.length === 0) {
    problems.push({
      code: R36_IDENTITY_CODES.MODEL_UNRESOLVED,
      note: 'the host recorded no model_change: the resolved model is unknown, not assumed',
    });
  }
  const unexpected = models.filter((model) => model !== expected);
  if (unexpected.length > 0) {
    problems.push({
      code: R36_IDENTITY_CODES.MODEL_NOT_EXPECTED,
      note: `the host resolved ${unexpected.join(', ')} instead of ${expected}`,
    });
  }
  if (fallbacks.length > 0) {
    problems.push({
      code: R36_IDENTITY_CODES.MODEL_FALLBACK,
      note: `the host fell back to ${fallbacks.map((entry) => entry.model).join(', ')}`,
    });
  }
  if (providerOf(expected) === null) {
    problems.push({
      code: R36_IDENTITY_CODES.PROVIDER_MISMATCH,
      note: 'the expected model id carries no provider',
    });
  }
  if (toolsDeclared === false) {
    problems.push({
      code: R36_IDENTITY_CODES.TOOLS_NOT_DECLARED,
      note: 'the route declares no tool support: the host will not ask for a tool call',
    });
  }
  if (overlay !== null && overlay !== undefined) {
    const retry = overlay.retry ?? {};
    if (retry.enabled !== false || retry.maxRetries !== 0 || retry.modelFallback !== false) {
      problems.push({
        code: R36_IDENTITY_CODES.RETRY_NOT_BOUND,
        note: 'the host is allowed to retry or to fall back: the request count would be unbounded',
      });
    }
  }
  return {
    ok: problems.length === 0,
    code: problems.length === 0 ? null : problems[0].code,
    detail: {
      expected,
      expectedProvider: providerOf(expected),
      expectedWireModel: wireModelOf(expected),
      observed: models,
      fallbacks,
      problems,
    },
  };
}

/**
 * Liest den `--model`-Wert aus den Dateien, die ein Lauf tatsächlich benutzt
 * hat — als **Gegenprobe** zum Session-Protokoll.
 *
 * Der Session-Eintrag sagt, was der Host aufgelöst hat; `models.yml` sagt,
 * was er auflösen **konnte**. Ein Lauf, in dem beide übereinstimmen, hat
 * keine zweite Route.
 *
 * @param {string} agentDir
 * @returns {Promise<{ providers: string[], models: string[], raw: string|null }>}
 */
export async function readRouteConfiguration(agentDir) {
  const raw = await readFile(path.join(agentDir, 'models.yml'), 'utf8').catch(() => null);
  if (raw === null) return { providers: [], models: [], raw: null };
  const providers = [];
  const models = [];
  let currentProvider = null;
  for (const line of raw.split(/\r?\n/)) {
    const providerMatch = /^ {2}([A-Za-z0-9._-]+):\s*$/.exec(line);
    if (providerMatch !== null) {
      currentProvider = providerMatch[1];
      providers.push(currentProvider);
      continue;
    }
    const modelMatch = /^ {6}- id:\s*(\S+)\s*$/.exec(line);
    if (modelMatch !== null) {
      models.push(currentProvider === null ? modelMatch[1] : `${currentProvider}/${modelMatch[1]}`);
    }
  }
  return { providers, models, raw };
}
