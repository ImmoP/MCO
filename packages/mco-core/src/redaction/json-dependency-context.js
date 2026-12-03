/**
 * Analysis of dependency maps in JSON documents — **diagnostic only**.
 *
 * Issue #44 background: `structured-secret-pair` is a regex over unstructured
 * text, so the dependency entry `"cookie": "^0.7.1"` in a `package.json` is
 * indistinguishable from a credential assignment and the compressor bypasses
 * with `MCO_COMPRESS_SECRET`.
 *
 * Phase 2 turned this analysis into a detection exemption. **Phase 2.1 removed
 * that exemption from every decision path**, because the analysis proves only
 * the *syntactic* dependency context, never that a value is not a credential:
 * `"password": "12345678"` and `"password": "20240101"` are realistic weak
 * passwords and valid version references, and no property of the document can
 * tell a genuine `package.json` from an untrusted document shaped like one.
 *
 * What remains is the measurement half, which is still useful and still
 * correct: given a document, which dependency values *would* a syntactic
 * analysis identify? That is how the affected share of a corpus is counted
 * without weakening any verdict. The module is:
 *
 * - **not imported** by `detect.js`, `redact.js`, `preview.js`,
 *   `store-redaction.js` or `integration.js`;
 * - unable to change a detection verdict, because nothing consumes its output
 *   for that purpose (a test pins the separation);
 * - free of any claim about credential-ness.
 *
 * The structural rules, all fail-closed:
 *
 * 1. The **entire** input must be one valid JSON value followed only by
 *    whitespace. A log line, a Markdown block, a header, or JSON embedded in
 *    prose never qualifies.
 * 2. **No duplicate keys anywhere** in the document: with repeated keys, which
 *    member owns a span is ambiguous.
 * 3. A dependency map only counts inside a **package descriptor**: an object
 *    with a valid npm `name` and a strict SemVer `version`. This is a *shape*
 *    test, not an authenticity test.
 * 4. The dependency **value must be a JSON string whose raw text contains no
 *    escape**, so the reported span and the decoded value cannot diverge.
 * 5. The value must be a **conservative version reference**: digits, dots,
 *    `x`/`*`, optional comparison operator and optional prerelease/build
 *    suffix. `sk-…`, `ghp_…`, `eyJ…`, `s3cr3t-p4ssw0rd` are excluded by the
 *    grammar. **This does not exclude a numeric password** — see above.
 * 6. Sizing is bounded: length, nesting depth and node count. Over budget means
 *    "no answer", never "assume fine".
 *
 * Returning `null` means "nothing identified", which for a measurement is the
 * conservative answer.
 */

/** Largest document this analysis will look at. */
export const MAX_JSON_CONTEXT_LENGTH = 1024 * 1024;
/** Deepest nesting that still counts as parseable structure. */
export const MAX_JSON_CONTEXT_DEPTH = 64;
/** Node budget, so a pathological document cannot exhaust memory. */
export const MAX_JSON_CONTEXT_NODES = 200_000;

/**
 * Keys whose object values are dependency maps of a package descriptor.
 */
export const DEPENDENCY_MAP_KEYS = Object.freeze([
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
]);

/** npm package-name grammar, kept to the documented lowercase subset. */
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/u;
const MAX_NPM_NAME_LENGTH = 214;

const NUM = '(?:0|[1-9]\\d*)';
const IDENT = '[0-9A-Za-z-]+';
const PRE = `-(?:${IDENT})(?:\\.(?:${IDENT}))*`;
const BUILD = `\\+(?:${IDENT})(?:\\.(?:${IDENT}))*`;
// `1`, `1.2`, `1.2.3`, with `x`/`X`/`*` wildcards in the minor/patch slots.
const PARTIAL = `v?${NUM}(?:\\.(?:${NUM}|[xX*]))?(?:\\.(?:${NUM}|[xX*]))?`;
// A full triple may additionally carry a prerelease/build suffix.
const FULL = `v?${NUM}\\.${NUM}\\.${NUM}(?:${PRE})?(?:${BUILD})?`;

/**
 * One whitespace-free version reference: an optional comparison operator and a
 * partial or full version. A union (`||`) is validated token by token.
 *
 * Ranges that contain a space (`>=1 <2`, `1.2.3 - 2.0.0`) are *not* accepted
 * here: the structured-pair regex stops its value at whitespace, so such a
 * value can never present a whole-value span anyway. Rejecting them keeps this
 * grammar honest instead of aspirational.
 */
const VERSION_TOKEN = new RegExp(`^(?:[\\^~]|>=|<=|>|<|=)?(?:${FULL}|${PARTIAL})$`, 'u');
const WILDCARD = /^[xX*]$/u;

/** Strict SemVer `MAJOR.MINOR.PATCH` with optional prerelease/build. */
const STRICT_SEMVER = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}(?:${PRE})?(?:${BUILD})?$`, 'u');

/**
 * Whether a string is a whitespace-free, conservative package version
 * reference.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isVersionReference(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) return false;
  if (value !== value.trim()) return false;
  for (const alternative of value.split('||')) {
    if (WILDCARD.test(alternative)) continue;
    if (!VERSION_TOKEN.test(alternative)) return false;
  }
  return true;
}

/**
 * @param {string} value
 * @returns {boolean}
 */
export function isStrictSemver(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
    && STRICT_SEMVER.test(value);
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isPackageName(value) {
  return typeof value === 'string' && value.length > 0
    && value.length <= MAX_NPM_NAME_LENGTH && NPM_NAME.test(value);
}

class JsonContextError extends Error {}

/**
 * A minimal, bounded, offset-preserving JSON reader.
 *
 * `JSON.parse` cannot be used for this job: it discards the character offsets
 * the exemption is anchored to, and it silently keeps the last of a set of
 * duplicate keys. This reader returns a tree of spans instead, and it reports
 * duplicate keys rather than resolving them.
 */
class Reader {
  constructor(text) {
    this.text = text;
    this.index = 0;
    this.nodes = 0;
  }

  fail() {
    throw new JsonContextError('invalid');
  }

  peek() {
    return this.text[this.index];
  }

  skipWhitespace() {
    while (this.index < this.text.length) {
      const code = this.text.charCodeAt(this.index);
      // JSON whitespace only: space, tab, LF, CR.
      if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) this.index += 1;
      else return;
    }
  }

  node(node) {
    this.nodes += 1;
    if (this.nodes > MAX_JSON_CONTEXT_NODES) this.fail();
    return node;
  }

  parseDocument() {
    this.skipWhitespace();
    const value = this.parseValue(0);
    this.skipWhitespace();
    if (this.index !== this.text.length) this.fail();
    return value;
  }

  parseValue(depth) {
    if (depth > MAX_JSON_CONTEXT_DEPTH) this.fail();
    const ch = this.peek();
    if (ch === '{') return this.parseObject(depth);
    if (ch === '[') return this.parseArray(depth);
    if (ch === '"') return this.parseString();
    if (ch === '-' || (ch >= '0' && ch <= '9')) return this.parseNumber();
    if (this.text.startsWith('true', this.index)) {
      const start = this.index;
      this.index += 4;
      return this.node({ type: 'literal', start, end: this.index });
    }
    if (this.text.startsWith('false', this.index)) {
      const start = this.index;
      this.index += 5;
      return this.node({ type: 'literal', start, end: this.index });
    }
    if (this.text.startsWith('null', this.index)) {
      const start = this.index;
      this.index += 4;
      return this.node({ type: 'literal', start, end: this.index });
    }
    return this.fail();
  }

  parseObject(depth) {
    const start = this.index;
    this.index += 1;
    const members = [];
    const seen = new Set();
    let duplicate = false;
    this.skipWhitespace();
    if (this.peek() === '}') {
      this.index += 1;
      return this.node({ type: 'object', start, end: this.index, members, duplicate });
    }
    for (;;) {
      this.skipWhitespace();
      if (this.peek() !== '"') this.fail();
      const key = this.parseString();
      this.skipWhitespace();
      if (this.peek() !== ':') this.fail();
      this.index += 1;
      this.skipWhitespace();
      const value = this.parseValue(depth + 1);
      if (seen.has(key.value)) duplicate = true;
      seen.add(key.value);
      members.push({ key: key.value, keyRaw: this.text.slice(key.start + 1, key.end - 1), key_node: key, value });
      this.skipWhitespace();
      const next = this.peek();
      if (next === ',') { this.index += 1; continue; }
      if (next === '}') { this.index += 1; break; }
      this.fail();
    }
    return this.node({ type: 'object', start, end: this.index, members, duplicate });
  }

  parseArray(depth) {
    const start = this.index;
    this.index += 1;
    const items = [];
    this.skipWhitespace();
    if (this.peek() === ']') {
      this.index += 1;
      return this.node({ type: 'array', start, end: this.index, items });
    }
    for (;;) {
      this.skipWhitespace();
      items.push(this.parseValue(depth + 1));
      this.skipWhitespace();
      const next = this.peek();
      if (next === ',') { this.index += 1; continue; }
      if (next === ']') { this.index += 1; break; }
      this.fail();
    }
    return this.node({ type: 'array', start, end: this.index, items });
  }

  parseString() {
    const start = this.index;
    this.index += 1;
    let escaped = false;
    for (;;) {
      if (this.index >= this.text.length) this.fail();
      const code = this.text.charCodeAt(this.index);
      if (code === 0x22) {
        this.index += 1;
        break;
      }
      if (code < 0x20) this.fail();
      if (code === 0x5c) {
        escaped = true;
        this.index += 2;
        continue;
      }
      this.index += 1;
    }
    const raw = this.text.slice(start + 1, this.index - 1);
    let value;
    try {
      value = JSON.parse(this.text.slice(start, this.index));
    } catch {
      return this.fail();
    }
    return this.node({ type: 'string', start, end: this.index, escaped, value, raw });
  }

  parseNumber() {
    const start = this.index;
    if (this.peek() === '-') this.index += 1;
    if (this.peek() === '0') {
      this.index += 1;
    } else {
      if (!(this.peek() >= '1' && this.peek() <= '9')) this.fail();
      while (this.peek() >= '0' && this.peek() <= '9') this.index += 1;
    }
    if (this.peek() === '.') {
      this.index += 1;
      if (!(this.peek() >= '0' && this.peek() <= '9')) this.fail();
      while (this.peek() >= '0' && this.peek() <= '9') this.index += 1;
    }
    if (this.peek() === 'e' || this.peek() === 'E') {
      this.index += 1;
      if (this.peek() === '+' || this.peek() === '-') this.index += 1;
      if (!(this.peek() >= '0' && this.peek() <= '9')) this.fail();
      while (this.peek() >= '0' && this.peek() <= '9') this.index += 1;
    }
    return this.node({ type: 'number', start, end: this.index });
  }
}

/**
 * Visits every node of the parsed tree.
 *
 * @param {object} node
 * @param {(node: object) => void} visit
 */
function walk(node, visit) {
  visit(node);
  if (node.type === 'object') {
    for (const member of node.members) walk(member.value, visit);
  } else if (node.type === 'array') {
    for (const item of node.items) walk(item, visit);
  }
}

/**
 * Returns the value node for a member, or `undefined`. Duplicate keys are
 * rejected earlier, so at most one member matches.
 *
 * @param {object} objectNode
 * @param {string} key
 * @returns {object | undefined}
 */
function memberValue(objectNode, key) {
  for (const member of objectNode.members) {
    if (member.key === key) return member.value;
  }
  return undefined;
}

/**
 * Whether a node is *shaped* like a package descriptor: a JSON object with a
 * valid npm name and a strict SemVer version, neither of which contains an
 * escape (so the raw text and the decoded value cannot disagree). This is a
 * purely syntactic test and says nothing about provenance.
 *
 * @param {object} node
 * @returns {boolean}
 */
function isPackageDescriptor(node) {
  if (node.type !== 'object') return false;
  const name = memberValue(node, 'name');
  const version = memberValue(node, 'version');
  if (name === undefined || version === undefined) return false;
  if (name.type !== 'string' || version.type !== 'string') return false;
  if (name.escaped || version.escaped) return false;
  return isPackageName(name.value) && isStrictSemver(version.value);
}

/**
 * Collects the exact inner character spans of dependency-map values that are
 * conservative version references.
 *
 * The span is `[value.start + 1, value.end - 1)`: the content between the
 * quotes, i.e. the text a `structured-secret-pair` match captures. An escape in
 * the value disqualifies it, so the raw slice equals the decoded value.
 *
 * @param {object} descriptor a node for which `isPackageDescriptor` is true
 * @param {(start: number, end: number) => void} record
 * @param {string} text
 */
function collectDependencySpans(descriptor, record, text) {
  for (const mapKey of DEPENDENCY_MAP_KEYS) {
    const map = memberValue(descriptor, mapKey);
    if (map === undefined || map.type !== 'object') continue;
    for (const member of map.members) {
      // An escaped *key* means the raw member text and the decoded member name
      // disagree — an ambiguity a reader of the raw bytes cannot resolve. Such
      // an entry is not reported, even though its value offset is still exact.
      if (member.key_node.escaped) continue;
      const value = member.value;
      if (value.type !== 'string' || value.escaped) continue;
      if (!isVersionReference(value.value)) continue;
      const start = value.start + 1;
      const end = value.end - 1;
      if (end <= start) continue;
      // Belt and braces: the raw slice must be the decoded value.
      if (text.slice(start, end) !== value.value) continue;
      record(start, end);
    }
  }
}

/**
 * Analyses `text` as package-shaped JSON and returns the dependency value
 * spans a syntactic rule would identify.
 *
 * **The result carries no security meaning.** It says "these bytes are a
 * version-shaped value in a dependency map of a package-shaped document", not
 * "this value is safe to leave unredacted".
 *
 * @param {string} text
 * @returns {Map<string, {start: number, end: number}> | null}
 *   keyed by `"<start>:<end>"`; `null` when nothing was identified.
 */
export function analyzeDependencySpans(text) {
  if (typeof text !== 'string' || text.length < 2 || text.length > MAX_JSON_CONTEXT_LENGTH) return null;

  // Cheap pre-check before any scanning: JSON metadata is an object or array.
  let first = 0;
  while (first < text.length) {
    const code = text.charCodeAt(first);
    if (code !== 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) break;
    first += 1;
  }
  const firstChar = text[first];
  if (firstChar !== '{' && firstChar !== '[') return null;

  let root;
  try {
    root = new Reader(text).parseDocument();
  } catch (error) {
    if (error instanceof JsonContextError) return null;
    // Anything unexpected (including a stack-depth RangeError) is "no proof".
    return null;
  }

  // Duplicate keys anywhere make member ownership ambiguous.
  let ambiguous = false;
  walk(root, (node) => {
    if (node.type === 'object' && node.duplicate) ambiguous = true;
  });
  if (ambiguous) return null;

  const spans = new Map();
  walk(root, (node) => {
    if (!isPackageDescriptor(node)) return;
    collectDependencySpans(node, (start, end) => {
      spans.set(`${start}:${end}`, { start, end });
    }, text);
  });

  return spans.size === 0 ? null : spans;
}
