#!/usr/bin/env node
/**
 * TK-14 / R45 — der **Guard-Relay** vor MiniMax.
 *
 * ## Was dieses Modul ist
 *
 * Ein lokaler HTTP-Relay auf `127.0.0.1`, der genau eine Sache tut: er nimmt
 * den Anthropic-Request von OMPs eigenem Transport entgegen, leitet ihn
 * **einmal** an den echten MiniMax-Endpunkt weiter und reicht die Antwort
 * **chunkweise** zurück. Der Guard ist die einzige Stelle, die einen echten
 * Upstream-Socket öffnet.
 *
 * ## Die Grenzen
 *
 * 1. **Budget**: höchstens `R45_GUARD_MAX_UPSTREAM_REQUESTS` (4) echte
 *    Upstream-Requests **pro Guard** — und der Guard ist **pro Arm**
 *    (`maxUpstreamRequests`: 4 für Arm A, 4 für Arm B). Der fünfte
 *    eingehende Request wird **nicht** weitergeleitet, sondern mit HTTP 400
 *    und `MCO_R45_BUDGET_EXHAUSTED` abgewiesen — **ohne** einen fünften
 *    Socket zum Upstream.
 * 2. **Keine Retries, kein Fallback, kein Redirect**: ein Upstream-Status
 *    außerhalb 2xx wird nicht weitergereicht. OMP antwortet HTTP 400 mit
 *    `MCO_R45_UPSTREAM_ERROR`. Grund (gemessen, nicht geraten): OMPs
 *    Anthropic-Transport wiederholt 429/503 intern, bei 400 nicht.
 *    Aus dem Fehlerkörper des Upstreams werden **nur** `upstreamErrorCode`
 *    und `upstreamErrorMessage` übernommen — beide **redigiert** (Key
 *    ersetzt, Steuerzeichen entfernt, Meldung auf 240 Zeichen gekürzt). Die
 *    Meldung ist der einzige Diagnoseweg: ein Live-400 von MiniMax (z. B.
 *    `cache_control` oder `thinking: adaptive`) ist ohne sie nicht
 *    klassifizierbar, weil der Fehlercode nur die Fehlerart nennt.
 * 3. **Key nur aus der Umgebung**: der Key ist ein Parameter, wird **nie**
 *    in Journal, Record, Fehlertext oder Log geschrieben und **nie**
 *    ausgegeben. Vor dem Forwarding **ersetzt** der Guard die
 *    Authentifizierung durch `authorization: Bearer <apiKey>` **und**
 *    `x-api-key: <apiKey>` — OMPs Anthropic-Transport kann je nach
 *    Provider-Konfiguration den einen oder den anderen Header benutzen.
 * 3b. **Header-Fidelity**: alle übrigen eingehenden Header werden
 *    **unverändert** weitergereicht (`anthropic-beta`, `user-agent`, `x-app`,
 *    `x-claude-code-session-id`, `anthropic-dangerous-direct-browser-access`
 *    usw.). Ausgeschlossen sind nur `host`, `content-length` (neu berechnet),
 *    `authorization`/`x-api-key` (ersetzt), die Hop-by-hop-Header und
 *    `accept-encoding` (der Guard dekodiert keinen Upstream-Body).
 * 4. **Usage wird gemessen, nicht geraten**: der Guard **teed** den
 *    Antwortstrom (er schreibt die Bytes weiter *und* wertet sie aus) und
 *    liest die SSE-Datenzeilen. Ohne gesehenes `usage`-Objekt ist
 *    `usage.known === false` — und **nie** `0` als Tokenwert.
 *
 * ## Die Korrektur von R45 gegenüber R39 (die Usage)
 *
 * R39 hat die Usage **unvollständig** gemessen:
 *
 * - `message_delta.usage.input_tokens` wurde **nie** gelesen. MiniMax meldet
 *   im `message_start` `input_tokens: 0`; der **gemessene** Wert kommt im
 *   `message_delta`. OMP (omp.exe 18.22.0) benutzt genau diesen späteren
 *   Wert (`usage.input` wird überschrieben, wenn er nicht `null` ist).
 * - `cache_creation_input_tokens` wurde **nie** gelesen — der Wirt kannte
 *   `usage.cacheWrite`, der Guard nicht.
 *
 * R45 liest deshalb **beide** Events, führt **vier** Kategorien getrennt
 * (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`) und
 * hält die **Herkunft** jedes Wertes fest (`usage.sources`). Ein **fehlendes**
 * Feld bleibt `null` und wird **nie** zu `0`.
 *
 * ## Die Byte-Zuordnung von R45 (der Frame gegen den Rest)
 *
 * R39 hat nur die **Gesamtgröße** des Werkzeugergebnisses gezählt
 * (`toolResultBytes`, `publishedBytes`). Damit war der **Rest** — der vom
 * Host angehängte Zeitvermerk — nicht vom **MCO-Frame** trennbar.
 *
 * R45 misst **zusätzlich** die Bytezahl des **reinen Frames**
 * (`frameBytes`). Die Regel steht in `frameBytesOf()`: der Frame endet mit
 * der schließenden Klammer der Fußzeile `[mco-v1 full=[mco-ref:…]]`.
 * `toolResultBytes - frameBytes` ist damit der **Rest** — und der Rest ist
 * **nicht** MCO.
 *
 * ## Der Abbruch nach dem ersten Providerfehler
 *
 * **Nach dem ersten Providerfehler ist der Guard für diesen Arm beendet**:
 * jeder weitere Request wird **vor** dem Socket mit `MCO_R45_UPSTREAM_ERROR`
 * abgewiesen — **kein** Forward, **kein** weiterer Upstream-Kontakt,
 * `upstreamStatus` bleibt `null`. Ein Upstream-Fehler kostet damit **genau
 * einen** Socket. Der Zustand wird durch **keinen** weiteren Request und
 * durch `close()` **nicht** zurückgesetzt: der Guard ist für diesen Arm
 * endgültig beendet.
 *
 * ## Was dieses Modul nicht ist
 *
 * Kein MCO-Transport, keine Kompression, kein E3-Token, kein Anbieter-Code.
 * Der echte Lauf benutzt OMPs **nativen** MiniMax-Provider; der Runner legt
 * im isolierten Agent-Verzeichnis eine `models.yml` mit
 * `baseUrl: http://127.0.0.1:<port>/anthropic` an, damit OMP hier landet.
 *
 * @module scripts/tk14-r45-guard-relay
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

/**
 * Die Marker, mit denen der Guard eine Ablehnung begründet.
 *
 * @type {Readonly<{ BUDGET: string, UPSTREAM: string, BAD_REQUEST: string }>}
 */
export const R45_GUARD_CODES = Object.freeze({
  BUDGET: 'MCO_R45_BUDGET_EXHAUSTED',
  UPSTREAM: 'MCO_R45_UPSTREAM_ERROR',
  BAD_REQUEST: 'MCO_R45_BAD_REQUEST',
});

/**
 * Die **Vorgabe-Obergrenze** der echten Upstream-Requests **pro Guard**.
 *
 * Der Guard ist **pro Arm**: R45 legt 4 für Arm A und 4 für Arm B fest. Der
 * Default ist die **größte** der beiden — er ist eine Vorgabe, kein Recht:
 * der Runner übergibt den Wert **explizit**, und ein Request über der
 * Grenze wird **vor** dem Socket abgewiesen.
 */
export const R45_GUARD_MAX_UPSTREAM_REQUESTS = 4;

/** Der einzige eingehende Pfad. Alles andere ist `BAD_REQUEST`. */
const R45_GUARD_PATH = '/anthropic/v1/messages';

/** Die Anthropic-Version, wenn der eingehende Request sie nicht mitbringt. */
const R45_GUARD_DEFAULT_ANTHROPIC_VERSION = '2023-06-01';

/** Die längste Redaktion eines Upstream-Fehlercodes. */
const R45_GUARD_MAX_ERROR_CODE = 120;

/** Die größte Menge, die vom eingehenden Request gelesen wird. */
const R45_GUARD_MAX_BODY_BYTES = 8 * 1024 * 1024;

/** Die größte Menge, die vom Upstream-Fehlerkörper gelesen wird — nur für den Code. */
const R45_GUARD_MAX_ERROR_BODY_BYTES = 64 * 1024;

/** Die längste gespeicherte Upstream-Fehlermeldung. */
const R45_GUARD_MAX_ERROR_MESSAGE = 240;

/** Der Präfix eines veröffentlichten MCO-v1-Frames. */
const R45_GUARD_FRAME_PREFIX = '[mco-v1 ';

/** Der Präfix eines MCO-Referenzmarkers. */
const R45_GUARD_REFERENCE_PREFIX = '[mco-ref:';

/**
 * Der Präfix der **Fußzeile** eines veröffentlichten MCO-v1-Frames.
 *
 * Die Fußzeile ist `[mco-v1 full=[mco-ref:…]]` — sie ist das **letzte**
 * Stück des Frames, und ihre schließende Klammer markiert das **Ende** des
 * Frames. Siehe `frameBytesOf()`.
 */
const R45_GUARD_FOOTER_PREFIX = '[mco-v1 full=';

/**
 * Der Präfix eines veröffentlichten MCO-**Aggregats**.
 *
 * Das Aggregat ist **kein** v1-Frame: es trägt weder Referenz noch
 * Fußzeile. Es ist der eigene Veröffentlichungsweg der R45-Aggregation.
 */
const R45_GUARD_AGGREGATE_PREFIX = '[mco-aggregate';

/** Das Werkzeug, dessen Aufrufe der Runner zählt. */
const R45_GUARD_RESTORE_TOOL = 'mco_restore_original';

/**
 * Die Hop-by-hop-Header, die **nie** an den Client durchgereicht werden.
 * `content-length` bleibt: die Bytes sind identisch, also stimmt er.
 */
const R45_GUARD_HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/**
 * Die eingehenden Header, die der Guard **nicht** aus dem Request übernimmt.
 *
 * - `host` und `content-length` gehören zum **Ziel**, nicht zum Aufrufer:
 *   `content-length` wird neu berechnet, `host` setzt der Client auf das
 *   Upstream.
 * - `authorization` und `x-api-key` werden **ersetzt** (sie stehen unten).
 * - `accept-encoding` wird **entfernt**: der Guard puffert den Antwortstrom
 *   nicht und dekodiert keinen Upstream-Body. Fragt der Guard nach `gzip`,
 *   `deflate`, `br` oder `zstd`, bekäme der Upstream einen **komprimierten**
 *   Body, den der Guard weder dekodieren noch dem Client korrekt ausliefern
 *   könnte. Ohne `accept-encoding` verlangt der Guard implizit `identity`.
 */
const R45_GUARD_DROPPED_REQUEST_HEADERS = new Set([
  'host',
  'content-length',
  'authorization',
  'x-api-key',
  'accept-encoding',
]);

/**
 * Eine Zahl oder `null` — nie `0` als Platzhalter für "nicht gemessen".
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Der **Text** eines Blockes — Anthropic-Form: `content` als String oder als
 * Liste von Text-Blöcken.
 *
 * @param {unknown} block
 * @returns {string}
 */
function textOfBlock(block) {
  if (block === null || typeof block !== 'object') return '';
  const content = block.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = content
      .filter((part) => part !== null && typeof part === 'object' && part.type === 'text')
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('\n');
    if (parts.length > 0) return parts;
  }
  return typeof block.text === 'string' ? block.text : '';
}

/**
 * Die Bytezahl des **reinen MCO-Frames** eines Werkzeugergebnisses.
 *
 * ### Die Regel, die hier implementiert wird
 *
 * Ein Veröffentlichungs-Frame hat **genau** diese Form:
 *
 *     [mco-v1 chunks=<ids> lines=<ranges> bytes=<n>/<m>\n
 *     <Auszug>\n
 *     [mco-v1 full=[mco-ref:<64hex>:<kind>:<size>:<session>:<authority>]
 *
 * Der Rahmen beginnt mit dem Präfix `[mco-v1 ` und **endet** mit dem
 * **abschließenden Zeilenumbruch** der Fußzeile.
 *
 * Die Fußzeile wird von `renderV1Footer(reference)` erzeugt:
 * `` `[mco-v1 full=${reference}` `` — und `reference` ist der
 * `formatStoreRef()`-Token `[mco-ref:<id>:<kind>:<size>:<session>:<authority>]`.
 * Der Referenztoken enthält **genau eine** schließende Klammer, und die
 * Fußzeile **erbt** sie — die gerenderte Fußzeile hat also **eine**
 * schließende Klammer, **nicht** zwei.
 *
 * Die Suche läuft deshalb:
 *
 * 1. vom Ende des Textes zum **letzten** Vorkommen des Fußzeilenmarkers
 *    `[mco-v1 full=`;
 * 2. von dort zum **nächsten** `]` — das ist die schließende Klammer des
 *    Referenzmarkers (der Token enthält **kein** `]` in sich);
 * 3. `frameBytes` ist die Bytezahl des Textes **bis einschließlich** des
 *    Zeilenumbruchs, der die Fußzeile abschließt.
 *
 * ### Warum der abschließende Zeilenumbruch **dazugehört**
 *
 * Der Rahmen wird von der Produktfunktion `render()` erzeugt:
 * `` `${header}\n${body}${separator}${renderV1Footer(reference)}\n` `` — der
 * Frame endet also **immer** mit `]\n`. Ohne diesen Umbruch würde **ein
 * Byte** des MCO-Frames dem **Host** zugeschlagen: der Rest wäre um eins
 * zu groß. Der Rest muss aber **genau** der vom Host angehängte Suffix
 * sein (`\n\nWall time: N.NN seconds`), sonst ist die Byte-Zuordnung
 * falsch.
 *
 * Findet der Text **keinen** vollständigen Frame (kein Fußzeilenmarker, kein
 * schließendes `]`), ist das Ergebnis `null`: es gibt **keine** gemessene
 * Frame-Größe, und `null` wird **nie** zu `0` verfälscht.
 *
 * @param {string} text
 * @returns {number|null}
 */
function frameBytesOf(text) {
  if (typeof text !== 'string' || text.length === 0) return null;
  if (!text.startsWith(R45_GUARD_FRAME_PREFIX)) return null;
  const footerAt = text.lastIndexOf(R45_GUARD_FOOTER_PREFIX);
  if (footerAt === -1) return null;
  const closingAt = text.indexOf(']', footerAt);
  if (closingAt === -1) return null;
  // Der Frame endet mit `]\n`. Ist der Zeilenumbruch da (der Normalfall),
  // gehört er **zum Frame**; fehlt er (ein abgeschnittener Text), endet
  // der Frame an der Klammer.
  const end = text[closingAt + 1] === '\n' ? closingAt + 2 : closingAt + 1;
  return Buffer.byteLength(text.slice(0, end), 'utf8');
}

/**
 * Die Bytezahl des **Restes** — des Suffixes, den der Host angehängt hat.
 *
 * `null`, wenn es keine Frame-Größe gibt: ein nicht gemessener Rest wird
 * **nicht** zu `0`.
 *
 * @param {string} text
 * @returns {number|null}
 */
function residualBytesOf(text) {
  const frame = frameBytesOf(text);
  if (frame === null) return null;
  return Buffer.byteLength(text, 'utf8') - frame;
}

/**
 * Die Bytezahl des **veröffentlichten Aggregats**.
 *
 * Das Aggregat ist ein Block, der mit `[mco-aggregate v1]` beginnt und mit
 * der Zeile `Transformation: …` **endet**. Der Guard misst genau diesen
 * Block — der Rest des Werkzeugergebnisses (der vom Host angehängte
 * Zeitvermerk) bleibt **Rest**.
 *
 * `null`, wenn der Text **kein** Aggregat trägt: ein nicht gemessenes
 * Aggregat wird **nicht** zu `0` verfälscht.
 *
 * @param {string} text
 * @returns {number|null}
 */
function aggregateBytesOf(text) {
  if (typeof text !== 'string' || text.length === 0) return null;
  if (!text.startsWith(R45_GUARD_AGGREGATE_PREFIX)) return null;
  const marker = text.lastIndexOf('Transformation:');
  if (marker === -1) return null;
  const lineEnd = text.indexOf('\n', marker);
  const end = lineEnd === -1 ? text.length : lineEnd + 1;
  return Buffer.byteLength(text.slice(0, end), 'utf8');
}

/**
 * Die **Fakten** eines Request-Bodies: Zahlen, Namen und Flags.
 *
 * Der Body wird **nicht** gespeichert, nicht geloggt und nicht in den Record
 * übernommen — diese Funktion liest ihn, misst und gibt die Ergebnisse
 * zurück. Ein Body, der kein JSON ist, liefert die **neutralen** Werte:
 * kein Fehler, kein Abbruch, kein Retry. Der Guard ist ein Relais, kein
 * Validator.
 *
 * @param {Buffer} raw
 * @returns {{ model: string|null, toolNames: string[], assistantToolUseCount: number, toolResultCount: number, toolResultBytes: number, frameBytes: number, residualBytes: number, publishedBytes: number, aggregateBytes: number, aggregateSeen: boolean, frameSeen: boolean, referenceSeen: boolean, restoreCalls: number }}
 */
function parseRequestFacts(raw) {
  const facts = {
    model: null,
    toolNames: [],
    assistantToolUseCount: 0,
    toolResultCount: 0,
    toolResultBytes: 0,
    // Die Bytezahl des **reinen MCO-Frames** — **getrennt** von der
    // Gesamtgröße des Werkzeugergebnisses. `toolResultBytes - frameBytes`
    // ist der Rest, den der **Host** angehängt hat (sein Zeitvermerk), nicht
    // MCO.
    frameBytes: 0,
    residualBytes: 0,
    assistantTextBytes: 0,
    publishedBytes: 0,
    // Die **Aggregation** ist der eigene Veröffentlichungsweg: sie trägt
    // **keinen** v1-Frame. Ihre Bytezahl wird getrennt gemessen, damit die
    // Bytezuordnung vollständig bleibt.
    aggregateBytes: 0,
    aggregateSeen: false,
    frameSeen: false,
    referenceSeen: false,
    restoreCalls: 0,
  };

  let body = null;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return facts;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return facts;

  facts.model = typeof body.model === 'string' ? body.model : null;

  if (Array.isArray(body.tools)) {
    for (const tool of body.tools) {
      const name = tool?.name ?? tool?.function?.name;
      if (typeof name === 'string' && name.length > 0) facts.toolNames.push(name);
    }
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (const message of messages) {
    const role = message?.role;
    const blocks = Array.isArray(message?.content) ? message.content : [];
    if (role === 'assistant' && typeof message?.content === 'string') {
      // Eine Assistant-Nachricht kann auch **ganzer Text** sein — dann ist
      // dieser Text der Antworttext des Modells.
      facts.assistantTextBytes += Buffer.byteLength(message.content, 'utf8');
    }
    for (const block of blocks) {
      if (block === null || typeof block !== 'object') continue;
      const type = block.type ?? null;
      if (type === 'tool_use') {
        // Der Beleg, dass das Modell **strukturiert** ein Werkzeug gerufen hat.
        if (role === 'assistant') facts.assistantToolUseCount += 1;
        if (block.name === R45_GUARD_RESTORE_TOOL) facts.restoreCalls += 1;
      }
      if (type === 'tool_result') {
        facts.toolResultCount += 1;
        const text = textOfBlock(block);
        // Die **exakte** Nutzlast: die Summe der Ergebnistexte. Sie ist die
        // Nutzlast-Differenz zwischen zwei Armen (roh vs. komprimiert).
        const textBytes = Buffer.byteLength(text, 'utf8');
        facts.toolResultBytes += textBytes;
        if (text.startsWith(R45_GUARD_FRAME_PREFIX)) {
          facts.frameSeen = true;
          facts.publishedBytes += textBytes;
          // Die **Frame-Größe** — **getrennt** von der Gesamtgröße. Die
          // Differenz `toolResultBytes - frameBytes` ist der **Rest**: der
          // vom Host angehängte Suffix (sein Zeitvermerk), **nicht** MCO.
          const frame = frameBytesOf(text);
          if (frame !== null) {
            facts.frameBytes += frame;
            facts.residualBytes += textBytes - frame;
          }
        }
        // Die **Aggregation** — der eigene Veröffentlichungsweg der R45.
        // Sie trägt **keinen** Frame; ihre Größe wird getrennt gemessen,
        // damit die Bytezuordnung vollständig bleibt.
        if (text.startsWith(R45_GUARD_AGGREGATE_PREFIX)) {
          facts.aggregateSeen = true;
          facts.publishedBytes += textBytes;
          const aggregate = aggregateBytesOf(text);
          if (aggregate !== null) {
            facts.aggregateBytes += aggregate;
            facts.residualBytes += textBytes - aggregate;
          }
        }
      }
      if (type === 'text' && role === 'assistant') {
        // Der **Denk-/Antworttext** des Modells im Kontext: das Rauschen,
        // das zwischen den Läufen entsteht.
        facts.assistantTextBytes += Buffer.byteLength(textOfBlock(block), 'utf8');
      }
      // `referenceSeen` gilt für **jeden** Block, nicht nur für die Frames.
      if (facts.referenceSeen !== true && textOfBlock(block).includes(R45_GUARD_REFERENCE_PREFIX)) {
        facts.referenceSeen = true;
      }
    }
  }
  return facts;
}

/**
 * Die **Kategorien** der Usage. Jede Kategorie wird **getrennt** geführt:
 * Anthropic zählt `input_tokens` (der **nicht** gecachte Anteil), `output_tokens`,
 * `cache_read_input_tokens` und `cache_creation_input_tokens` als **eigene**
 * Zähler. R39 hat den Cache-Schreibzähler nie gelesen und den
 * `message_delta.usage.input_tokens` ignoriert — der Guard meldete `0`,
 * während OMP (omp.exe 18.22.0) den **späteren** Wert benutzte. Damit war
 * jede Request-Usage `UNKNOWN`, obwohl der Host eine echte Zahl gemessen
 * hatte.
 *
 * @type {ReadonlyArray<string>}
 */
export const R45_GUARD_USAGE_CATEGORIES = Object.freeze([
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
]);

/**
 * Der **Sammler** der Usage aus einem SSE-Strom.
 *
 * Er puffert **nicht** den Strom: er hält nur die unvollständige letzte Zeile
 * und liest daraus die `data:`-Zeilen. `known` wird ausschließlich dann
 * `true`, wenn ein `usage`-Objekt gesehen wurde — gemessen, nicht vermutet.
 *
 * ### Die Semantik von `message_start` und `message_delta`
 *
 * Anthropic liefert die Usage an **zwei** Stellen:
 *
 * - `message_start.usage` trägt die **anfänglichen** Zähler
 *   (`input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`);
 * - `message_delta.usage` trägt die **abschließenden** Zähler
 *   (`output_tokens` und — je nach Anbieter — erneut `input_tokens` und die
 *   Cache-Zähler).
 *
 * R45 liest deshalb **beide** Events und führt **vier** Kategorien getrennt:
 * `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`.
 *
 * ### Das Überschreibungsregel
 *
 * Ein **späteres** `message_delta` **überschreibt** einen früheren Wert
 * derselben Kategorie — aber **nur**, wenn das Feld **vorhanden** und
 * **nicht `null`** ist. Ein `message_delta` **ohne** `input_tokens` **löscht**
 * einen previously gesehenen Wert **nicht**: das Feld war schlicht nicht
 * gemessen.
 *
 * ### „Nicht gemessen" ist nicht „null"
 *
 * Ein **fehlendes** Feld bleibt `null` (`UNKNOWN`) und wird **nie** zu `0`.
 * `numberOrNull()` erzwingt das: nur eine endliche Zahl ist ein Wert, alles
 * andere ist `null`. `0` ist ein **gemessener** Wert und wird als solcher
 * geführt.
 */
class SseUsageCollector {
  constructor() {
    /** @type {boolean} */
    this.known = false;
    /** @type {number|null} */
    this.inputTokens = null;
    /** @type {number|null} */
    this.outputTokens = null;
    /** @type {number|null} */
    this.cacheReadTokens = null;
    /** @type {number|null} */
    this.cacheWriteTokens = null;
    /**
     * Die **Herkunft** jedes Endwerts: das Event, das ihn geliefert hat.
     * `null` ⇒ die Kategorie wurde nie gemessen.
     *
     * @type {{ inputTokens: string|null, outputTokens: string|null, cacheReadTokens: string|null, cacheWriteTokens: string|null }}
     */
    this.sources = {
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    };
    /**
     * **Präsenz** jedes Feldes im Usage-Block des Providers.
     *
     * `null` ⇒ das Feld war **nicht vorhanden** (der Provider hat es nicht
     * gemeldet). `true` ⇒ das Feld war vorhanden — und dann ist der Wert
     * eine **gemessene** Zahl, auch `0`.
     *
     * Ohne diese Unterscheidung ist ein fehlendes Provider-Feld (`null`)
     * von einem gemessenen `0` nicht zu unterscheiden — und der Vergleich
     * mit dem Host-Journal meldet dann fälschlich einen Widerspruch.
     *
     * @type {{ inputTokens: boolean|null, outputTokens: boolean|null, cacheReadTokens: boolean|null, cacheWriteTokens: boolean|null }}
     */
    this.present = {
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    };
    /** @type {string|null} */
    this.reason = null;
    this._decoder = new StringDecoder('utf8');
    this._pending = '';
  }

  /**
   * Füttert einen Chunk des Antwortstroms.
   *
   * @param {Buffer} chunk
   */
  push(chunk) {
    this._pending += this._decoder.write(chunk);
    let index = this._pending.indexOf('\n');
    while (index !== -1) {
      const line = this._pending.slice(0, index).replace(/\r$/, '');
      this._pending = this._pending.slice(index + 1);
      this._line(line);
      index = this._pending.indexOf('\n');
    }
  }

  /**
   * Schließt den Strom ab und setzt den Grund, falls nichts gemessen wurde.
   */
  finish() {
    this._pending += this._decoder.end();
    if (this._pending.length > 0) {
      this._line(this._pending.replace(/\r$/, ''));
      this._pending = '';
    }
    if (this.known !== true) this.reason = 'no_usage_in_stream';
  }

  /**
   * Wertet **eine** SSE-Zeile aus.
   *
   * @param {string} line
   */
  _line(line) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice('data:'.length).trim();
    if (payload.length === 0 || payload === '[DONE]') return;
    let parsed = null;
    try {
      parsed = JSON.parse(payload);
    } catch {
      // Kein JSON: keine Usage. Das ist ein Befund, kein Fehler.
      return;
    }
    if (parsed === null || typeof parsed !== 'object') return;
    const usage = parsed?.message?.usage ?? parsed?.usage ?? null;
    if (usage === null || typeof usage !== 'object') return;
    this.known = true;
    // **Beide** Events tragen Usage. Das Event-Typ-Feld entscheidet nur
    // darüber, **woher** der Wert stammt (`sources`) — nicht darüber, **ob**
    // er gilt.
    const event = parsed.type === 'message_start'
      ? 'message_start'
      : (parsed.type === 'message_delta' ? 'message_delta' : null);
    if (event === null) return;

    // `input_tokens`: der **nicht** gecachte Anteil. Er kommt aus
    // `message_start` **und** aus `message_delta` — MiniMax meldet im
    // `message_start` `0`, und der **spätere** `message_delta`-Wert ist der
    // gemessene. Genau hier lag der Fehler von R39.
    this._take('inputTokens', usage.input_tokens, event);
    // `output_tokens`: der Abschlusszähler.
    this._take('outputTokens', usage.output_tokens, event);
    // `cache_read_input_tokens`: die **gelesenen** Cache-Token.
    this._take('cacheReadTokens', usage.cache_read_input_tokens, event);
    // `cache_creation_input_tokens`: die **geschriebenen** Cache-Token.
    // R39 hat dieses Feld **nie** gelesen — damit war der Vergleich mit dem
    // Host-Journal (das `usage.cacheWrite` kennt) strukturell ungleich.
    this._take('cacheWriteTokens', usage.cache_creation_input_tokens, event);
  }

  /**
   * Übernimmt einen Wert — **nur** wenn das Feld vorhanden und nicht `null`
   * ist.
   *
   * Ein fehlendes Feld lässt den bisherigen Wert **stehen**: es wurde
   * schlicht nicht gemessen. Ein `null` ist dasselbe wie „nicht vorhanden“.
   *
   * Die **Präsenz** wird getrennt von der **Herkunft** geführt: ein
   * vorhandenes Feld mit dem Wert `0` ist ein **gemessener Nullwert** und
   * kein fehlendes Feld. Genau diese Unterscheidung braucht der Vergleich
   * mit dem Host-Journal.
   *
   * @param {'inputTokens'|'outputTokens'|'cacheReadTokens'|'cacheWriteTokens'} category
   * @param {unknown} raw
   * @param {string} event
   */
  _take(category, raw, event) {
    if (raw === undefined || raw === null) return;
    const value = numberOrNull(raw);
    if (value === null) return;
    this[category] = value;
    this.sources[category] = event;
    this.present[category] = true;
  }
}

/**
 * Redigiert einen Upstream-Fehlercode: kein Zeilenumbruch, keine
 * Steuerzeichen, höchstens 120 Zeichen, und der Key kommt **nie** hinein.
 *
 * @param {unknown} code
 * @param {string|null} apiKey
 * @returns {string|null}
 */
function redactUpstreamErrorCode(code, apiKey) {
  if (typeof code !== 'string') return null;
  let redacted = '';
  for (const character of code) {
    const point = character.codePointAt(0);
    redacted += point < 32 || point === 127 ? ' ' : character;
  }
  redacted = redacted.trim();
  if (typeof apiKey === 'string' && apiKey.length > 0 && redacted.includes(apiKey)) {
    redacted = redacted.split(apiKey).join('[redacted]');
  }
  if (redacted.length === 0) return null;
  return redacted.slice(0, R45_GUARD_MAX_ERROR_CODE);
}

/**
 * Redigiert eine Upstream-Fehlermeldung.
 *
 * Der Key wird **ersetzt**, Steuerzeichen und Zeilenumbrüche werden zu einem
 * Leerzeichen, und die Meldung wird auf 240 Zeichen gekürzt. Der rohe Body
 * wird **nie** übernommen.
 *
 * @param {unknown} message
 * @param {string|null} apiKey
 * @returns {string|null}
 */
function redactUpstreamErrorMessage(message, apiKey) {
  if (typeof message !== 'string') return null;
  // **Zuerst** der Key: ein Key, der über die Kürzungsgrenze reicht, darf
  // nicht halb im Text stehen bleiben.
  let redacted = message;
  if (typeof apiKey === 'string' && apiKey.length > 0 && redacted.includes(apiKey)) {
    redacted = redacted.split(apiKey).join('[redacted]');
  }
  let cleaned = '';
  for (const character of redacted) {
    const point = character.codePointAt(0);
    cleaned += point < 32 || point === 127 ? ' ' : character;
  }
  cleaned = cleaned.trim();
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, R45_GUARD_MAX_ERROR_MESSAGE);
}

/**
 * Der **Datensatz** eines eingehenden Requests. Dieselbe Form steht im
 * JSONL-Journal — ohne Body, ohne Header, ohne Key.
 *
 * `requestBytes` ist die Bytezahl des **weitergeleiteten** Request-Bodies —
 * eine Zahl, nie der Body. Für einen Request, der **nicht** weitergeleitet
 * wurde (falscher Pfad, Budget, kein Key), bleibt sie `null`.
 *
 * Die **Faktenfelder** (`model`, `toolNames`, `assistantToolUseCount`,
 * `toolResultCount`, `publishedBytes`, `frameSeen`, `referenceSeen`,
 * `restoreCalls`) sind aus dem Body **abgeleitet**, nie der Body selbst. Sie
 * starten neutral und werden nur für einen weitergeleiteten Request gesetzt.
 *
 * @param {number} n
 * @param {string} method
 * @param {string} requestPath
 * @returns {object}
 */
function newRecord(n, method, requestPath) {
  return {
    n,
    at: new Date().toISOString(),
    method,
    path: requestPath,
    requestBytes: null,
    model: null,
    toolNames: [],
    assistantToolUseCount: 0,
    toolResultCount: 0,
    toolResultBytes: 0,
    // Die Bytezahl des **reinen MCO-Frames** — getrennt von
    // `toolResultBytes`. Die Differenz ist der **Rest**, den der Host
    // angehängt hat, nicht MCO.
    frameBytes: 0,
    residualBytes: 0,
    assistantTextBytes: 0,
    publishedBytes: 0,
    // Die **Aggregation** — der eigene Veröffentlichungsweg der R45. Sie
    // trägt **keinen** Frame; ihre Größe wird getrennt gemessen.
    aggregateBytes: 0,
    aggregateSeen: false,
    frameSeen: false,
    referenceSeen: false,
    restoreCalls: 0,
    forwarded: false,
    refusal: null,
    upstreamStatus: null,
    upstreamErrorCode: null,
    upstreamErrorMessage: null,
    usage: {
      known: false,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      // Die **Herkunft** jedes Endwerts: `message_start` oder
      // `message_delta` — `null` ⇒ nicht gemessen.
      sources: {
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
      },
      reason: 'not_forwarded',
    },
  };
}

/**
 * Startet den **Guard-Relay**.
 *
 * @param {object} [options]
 * @param {string} [options.upstreamBaseUrl] der echte Upstream ohne `/anthropic`
 * @param {string|null} [options.apiKey] der MiniMax-Key; `null` ⇒ kein Forward
 * @param {number} [options.maxUpstreamRequests] die Budgetgrenze
 * @param {string|null} [options.journalPath] der optionale JSONL-Pfad
 * @param {number} [options.forwardTimeoutMs] die Frist einer Weiterleitung
 * @returns {Promise<{ port: number, baseUrl: string, records: object[], forwardedCount: number, close: () => Promise<void> }>}
 */
export async function startGuardRelay({
  upstreamBaseUrl = 'https://api.minimax.io',
  apiKey = null,
  maxUpstreamRequests = R45_GUARD_MAX_UPSTREAM_REQUESTS,
  journalPath = null,
  forwardTimeoutMs = 120_000,
} = {}) {
  if (!Number.isInteger(maxUpstreamRequests) || maxUpstreamRequests < 0) {
    throw new TypeError('MCO_R45_GUARD_BAD_BUDGET: maxUpstreamRequests must be a non-negative integer');
  }
  if (!Number.isFinite(forwardTimeoutMs) || forwardTimeoutMs <= 0) {
    throw new TypeError('MCO_R45_GUARD_BAD_TIMEOUT: forwardTimeoutMs must be a positive number');
  }
  if (typeof upstreamBaseUrl !== 'string' || upstreamBaseUrl.length === 0) {
    throw new TypeError('MCO_R45_GUARD_BAD_UPSTREAM: upstreamBaseUrl must be a non-empty string');
  }

  // Der Upstream wird **gepinnt**: `https` für den echten Lauf, `http` nur
  // für den Loopback-Mock im Test. Kein Redirect, kein Fallback.
  const target = new URL(`${upstreamBaseUrl.replace(/\/+$/, '')}${R45_GUARD_PATH}`);
  const transport = target.protocol === 'https:' ? https : http;

  if (typeof journalPath === 'string' && journalPath.length > 0) {
    mkdirSync(path.dirname(path.resolve(journalPath)), { recursive: true });
  }

  /** @type {object[]} */
  const records = [];
  /** @type {Set<import('node:net').Socket>} */
  const clientSockets = new Set();
  /** @type {Set<import('node:net').Socket>} */
  const upstreamSockets = new Set();
  /** Der eine Abbruch für alle laufenden Weiterleitungen. */
  const closeAbort = new AbortController();

  let forwarded = 0;
  let closed = false;
  /**
   * **Der erste Providerfehler beendet den Arm.** Ab diesem Zeitpunkt wird
   * jeder weitere eingehende Request **vor** dem Socket abgewiesen — es
   * entsteht kein zweiter Upstream-Kontakt. Der Zustand wird **nicht**
   * zurückgesetzt.
   */
  let upstreamFailed = false;
  /** @type {Promise<void>|null} */
  let closePromise = null;

  /**
   * Schreibt **eine** Journalzeile — ohne Body, ohne Header, ohne Key.
   *
   * @param {object} record
   */
  function journal(record) {
    if (typeof journalPath !== 'string' || journalPath.length === 0) return;
    appendFileSync(path.resolve(journalPath), `${JSON.stringify(record)}\n`, 'utf8');
  }

  /**
   * Antwortet mit einem Marker und HTTP 400.
   *
   * @param {import('node:http').ServerResponse} response
   * @param {string} code
   */
  function refuse(response, code) {
    if (response.writableEnded || response.destroyed) return;
    const body = JSON.stringify({
      error: { type: 'mco_r45_guard_error', code, message: code },
      code,
    });
    try {
      response.writeHead(400, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      });
      response.end(body);
    } catch {
      // Der Client ist fort. Das ist kein Fehler des Guards.
    }
  }

  /**
   * **Eine** Weiterleitung. Kein Retry, kein Redirect, kein Pool: `agent: false`
   * legt genau einen Socket an.
   *
   * @param {Buffer} raw
   * @param {Record<string, string>} headers
   * @returns {Promise<import('node:http').IncomingMessage>}
   */
  function forwardOnce(raw, headers) {
    return new Promise((resolve, reject) => {
      const request = transport.request({
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port === '' ? undefined : target.port,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: {
          // Die **unveränderten** Header des eingehenden Requests …
          ...headers,
          // … und die **beiden** Authentifizierungsformen, **ersetzt**, nie
          // übernommen: OMPs Anthropic-Transport kann je nach
          // Provider-Konfiguration den einen oder den anderen Header benutzen.
          authorization: `Bearer ${apiKey}`,
          'x-api-key': apiKey,
          // **Neu** berechnet, nie vom eingehenden Request übernommen.
          'content-length': Buffer.byteLength(raw),
        },
        agent: false,
      }, (response) => {
        cleanup();
        resolve(response);
      });

      request.on('socket', (socket) => {
        upstreamSockets.add(socket);
        socket.on('close', () => upstreamSockets.delete(socket));
      });

      /** @type {NodeJS.Timeout|null} */
      let timer = null;
      let settled = false;

      function cleanup() {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        closeAbort.signal.removeEventListener('abort', onAbort);
      }

      function fail(code) {
        if (settled) return;
        settled = true;
        cleanup();
        // `destroy` beendet den Socket; es legt keinen neuen an.
        request.destroy(Object.assign(new Error(code), { code }));
        reject(Object.assign(new Error(code), { code }));
      }

      function onAbort() {
        fail('MCO_R45_GUARD_CLOSED');
      }

      timer = setTimeout(() => {
        fail('MCO_R45_UPSTREAM_TIMEOUT');
      }, forwardTimeoutMs);
      timer.unref?.();

      closeAbort.signal.addEventListener('abort', onAbort, { once: true });
      if (closeAbort.signal.aborted) onAbort();

      request.on('error', (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      });

      request.end(raw);
    });
  }

  /**
   * Liest aus einem Upstream-Fehlerkörper **nur** den Fehlercode und die
   * Fehlermeldung. Der Körper selbst wird nicht gespeichert und nicht
   * weitergereicht; beide Werte werden redigiert.
   *
   * @param {import('node:http').IncomingMessage} response
   * @returns {Promise<{ code: string|null, message: string|null }>}
   */
  function readUpstreamErrorDetails(response) {
    return new Promise((resolve) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        if (size >= R45_GUARD_MAX_ERROR_BODY_BYTES) return;
        size += chunk.length;
        chunks.push(chunk);
      });
      response.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          parsed = null;
        }
        const code = parsed?.error?.code ?? parsed?.error?.type ?? parsed?.code ?? null;
        // Die **Meldung** in dieser Reihenfolge: `error.message`, `message`,
        // `error` als String. Der Fehlercode allein sagt nicht, **was**
        // abgelehnt wurde — die Meldung ist der einzige Diagnoseweg.
        const candidates = [
          parsed?.error?.message,
          parsed?.message,
          typeof parsed?.error === 'string' ? parsed.error : null,
        ];
        const message = candidates.find((candidate) => typeof candidate === 'string' && candidate.length > 0) ?? null;
        resolve({
          code: redactUpstreamErrorCode(code, apiKey),
          message: redactUpstreamErrorMessage(message, apiKey),
        });
      });
      response.on('error', () => resolve({ code: null, message: null }));
      response.on('aborted', () => resolve({ code: null, message: null }));
    });
  }

  /**
   * Behandelt einen vollständig gelesenen Request.
   *
   * @param {import('node:http').IncomingMessage} request
   * @param {import('node:http').ServerResponse} response
   * @param {string} requestPath
   * @param {Buffer} raw
   * @param {boolean} overflow
   */
  async function handle(request, response, requestPath, raw, overflow) {
    const record = newRecord(records.length + 1, request.method ?? 'UNKNOWN', requestPath);
    records.push(record);

    const refuseWith = (code) => {
      record.refusal = code;
      journal(record);
      refuse(response, code);
    };

    if (request.method !== 'POST' || requestPath !== R45_GUARD_PATH || overflow === true) {
      refuseWith(R45_GUARD_CODES.BAD_REQUEST);
      return;
    }
    if (closed === true) {
      record.usage.reason = 'guard_closed';
      refuseWith(R45_GUARD_CODES.UPSTREAM);
      return;
    }
    if (forwarded >= maxUpstreamRequests) {
      // **Kein** Socket: das Budget wird **vor** dem Forward geprüft.
      refuseWith(R45_GUARD_CODES.BUDGET);
      return;
    }
    if (upstreamFailed === true) {
      // **Kein** Socket: nach dem ersten Providerfehler ist der Arm
      // beendet. Der Request wird **vor** dem Forward abgewiesen — es
      // entsteht kein zweiter Upstream-Kontakt.
      record.usage.reason = 'upstream_failed';
      refuseWith(R45_GUARD_CODES.UPSTREAM);
      return;
    }
    if (typeof apiKey !== 'string' || apiKey.length === 0) {
      record.usage.reason = 'no_api_key';
      refuseWith(R45_GUARD_CODES.UPSTREAM);
      return;
    }

    // **Header-Fidelity**: der Guard übernimmt **alle** eingehenden Header,
    // die nicht ausgeschlossen sind — unverändert. Das ist wichtig, weil der
    // Upstream die Header des Aufrufers sehen soll (u. a. `anthropic-beta`,
    // `user-agent`, `x-app`, `x-claude-code-session-id`).
    const headers = {};
    for (const [name, value] of Object.entries(request.headers)) {
      const lower = name.toLowerCase();
      if (R45_GUARD_DROPPED_REQUEST_HEADERS.has(lower)) continue;
      if (R45_GUARD_HOP_BY_HOP.has(lower)) continue;
      headers[name] = value;
    }
    // Die drei Header mit **Default**, falls der Eingang sie nicht mitbringt.
    headers['content-type'] = request.headers['content-type'] ?? 'application/json';
    headers.accept = request.headers.accept ?? 'application/json';
    headers['anthropic-version'] = request.headers['anthropic-version'] ?? R45_GUARD_DEFAULT_ANTHROPIC_VERSION;

    forwarded += 1;
    record.forwarded = true;
    // Die **Wire-Größe** des weitergeleiteten Bodies: eine Zahl, damit der
    // Runner die Payload-Differenz der beiden Arme tokenisierungsunabhängig
    // messen kann. Der Body selbst wird nirgends gespeichert.
    record.requestBytes = raw.length;
    // Die **Fakten** aus dem Body — **einmal** geparst, bevor der Body
    // weitergereicht wird. Nur Zahlen, Namen und Flags; der Body selbst
    // wird nicht gespeichert, nicht geloggt und nicht übernommen.
    Object.assign(record, parseRequestFacts(raw));

    let upstream = null;
    try {
      upstream = await forwardOnce(raw, headers);
    } catch (error) {
      // Auch ein **Transportfehler** ist ein Providerfehler: der Arm ist
      // beendet, es entsteht kein zweiter Socket.
      upstreamFailed = true;
      record.upstreamStatus = null;
      record.refusal = R45_GUARD_CODES.UPSTREAM;
      record.usage.reason = error?.code === 'MCO_R45_UPSTREAM_TIMEOUT'
        ? 'upstream_timeout'
        : (error?.code === 'MCO_R45_GUARD_CLOSED' ? 'guard_closed' : 'upstream_unreachable');
      journal(record);
      refuse(response, R45_GUARD_CODES.UPSTREAM);
      return;
    }

    const status = upstream.statusCode ?? 0;
    record.upstreamStatus = status;

    if (status < 200 || status >= 300) {
      // **Der erste Providerfehler beendet den Arm**: jeder weitere
      // Request wird **vor** dem Socket abgewiesen — genau ein Socket.
      upstreamFailed = true;
      // **Kein** Weiterreichen des Upstream-Bodies. Nur der Fehlercode und
      // die Fehlermeldung werden redigiert übernommen.
      record.refusal = R45_GUARD_CODES.UPSTREAM;
      const details = await readUpstreamErrorDetails(upstream);
      record.upstreamErrorCode = details.code;
      record.upstreamErrorMessage = details.message;
      record.usage.reason = 'upstream_error';
      upstream.destroy();
      journal(record);
      refuse(response, R45_GUARD_CODES.UPSTREAM);
      return;
    }

    // **Erfolgsfall**: Status und Header des Upstreams werden durchgereicht,
    // der Körper chunkweise — ohne ihn zu puffern.
    const passthrough = {};
    for (const [name, value] of Object.entries(upstream.headers)) {
      if (R45_GUARD_HOP_BY_HOP.has(name.toLowerCase())) continue;
      passthrough[name] = value;
    }
    response.writeHead(status, passthrough);

    const usage = new SseUsageCollector();
    await new Promise((resolve) => {
      // Bricht der Client ab, endet der Upstream-Socket mit — ohne einen
      // zweiten Request und ohne einen unbehandelten `error`.
      response.on('error', () => {
        upstream.destroy();
      });
      response.on('close', () => {
        if (response.writableEnded !== true) upstream.destroy();
      });
      upstream.on('data', (chunk) => {
        usage.push(chunk);
        if (response.write(chunk) === false) {
          upstream.pause();
          response.once('drain', () => upstream.resume());
        }
      });
      upstream.on('end', () => {
        usage.finish();
        record.usage = {
          known: usage.known,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          cacheWriteTokens: usage.cacheWriteTokens,
          sources: { ...usage.sources },
          present: { ...usage.present },
          reason: usage.known === true ? null : usage.reason,
        };
        journal(record);
        response.end();
        resolve();
      });
      upstream.on('error', () => {
        usage.finish();
        record.usage = {
          known: usage.known,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          cacheWriteTokens: usage.cacheWriteTokens,
          sources: { ...usage.sources },
          present: { ...usage.present },
          reason: usage.known === true ? null : (usage.reason ?? 'upstream_stream_error'),
        };
        record.refusal = R45_GUARD_CODES.UPSTREAM;
        journal(record);
        response.destroy();
        resolve();
      });
    });
  }

  const server = http.createServer((request, response) => {
    const requestPath = (request.url ?? '').split('?')[0];
    // Der Client darf verschwinden: ein unbehandelter `error` auf der
    // Antwort wäre ein Prozesabsturz.
    response.on('error', () => undefined);
    const chunks = [];
    let size = 0;
    let overflow = false;

    request.on('data', (chunk) => {
      if (overflow === true) return;
      size += chunk.length;
      if (size > R45_GUARD_MAX_BODY_BYTES) {
        overflow = true;
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      handle(request, response, requestPath, Buffer.concat(chunks), overflow).catch(() => {
        record_failure(response);
      });
    });
    request.on('error', () => {
      response.destroy();
    });
  });

  /**
   * Das Fallback, wenn die Behandlung selbst scheitert.
   *
   * @param {import('node:http').ServerResponse} response
   */
  function record_failure(response) {
    if (response.writableEnded || response.destroyed) return;
    try {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: R45_GUARD_CODES.BAD_REQUEST }, code: R45_GUARD_CODES.BAD_REQUEST }));
    } catch {
      // Der Client ist fort.
    }
  }

  server.on('connection', (socket) => {
    clientSockets.add(socket);
    socket.on('close', () => clientSockets.delete(socket));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    // **Nur** Loopback: der Guard ist von außen nicht erreichbar.
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;

  /**
   * Beendet den Guard: keine neuen Verbindungen, offene Sockets schließen,
   * laufende Weiterleitungen abbrechen — **ohne** einen neuen Request.
   *
   * @returns {Promise<void>}
   */
  function close() {
    if (closePromise !== null) return closePromise;
    closePromise = (async () => {
      closed = true;
      // Laufende Weiterleitungen abbrechen: ein Abbruch erzeugt keinen Request.
      closeAbort.abort(Object.assign(new Error('MCO_R45_GUARD_CLOSED'), { code: 'MCO_R45_GUARD_CLOSED' }));
      for (const socket of clientSockets) socket.destroy();
      clientSockets.clear();
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      for (const socket of upstreamSockets) socket.destroy();
      upstreamSockets.clear();
    })();
    return closePromise;
  }

  return {
    port,
    baseUrl: `http://127.0.0.1:${port}/anthropic`,
    records,
    /** Die Zahl der **echten** Upstream-Forwards — ein Getter, damit sie stimmt. */
    get forwardedCount() {
      return forwarded;
    },
    close,
  };
}

export default startGuardRelay;
