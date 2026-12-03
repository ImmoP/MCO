import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import nodePath from 'node:path';
import nodeOs from 'node:os';


import { resolveUserHome } from './platform-home.js';

// Only backends belong here. Redaction, TTL, session cleanup and error
// taxonomy are enforced by the OriginalStore seam in TK-05.
const META_FIELDS = ['kind', 'toolName', 'toolCallId', 'sessionId', 'createdAt', 'sizeBytes'];
const ID_PATTERN = /^[0-9a-f]{64}$/;
const ENVELOPE_VERSION = 2;
const LOCK_TTL_MS = 10 * 60 * 1000;
/**
 * The host a lock was acquired on. Both shipped backends live on a local
 * filesystem, so a holder from another hostname cannot be probed for
 * liveness — and a lock whose holder cannot be proven dead is **never**
 * taken over (review finding P1, round 2).
 */
const LOCK_HOST = nodeOs.hostname();
/** Filesystems without hard links fall back to exclusive create + write. */
const LINK_UNSUPPORTED = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL', 'ENOSYS']);

/**
 * The key an entry is stored under.
 *
 * Without an explicit id the entry is content-addressed by `sha256(bytes)`.
 * The seam stores session-isolated copies under a derived namespace key and the
 * journal under a reserved id, so an explicit id is accepted only when the
 * caller also declares the bytes' content id. The backend then verifies the
 * stored bytes against that content id on every read — a namespace key is
 * never trusted merely because it is well formed.
 */
function entryId(contentId, options) {
  const requested = options?.id;
  if (requested === undefined) return contentId;
  if (typeof requested !== 'string' || !ID_PATTERN.test(requested.toLowerCase())) {
    throw new TypeError('OriginalStore explicit id must be a SHA-256 hex id');
  }
  const id = requested.toLowerCase();
  if (id === contentId) return id;
  // A namespace key needs two independent declarations: the caller's predicate
  // must claim this exact id, and the content id the bytes are addressed by must
  // be declared so every later read can verify the payload. Neither alone is
  // enough — a well-formed id must never become a way to write arbitrary bytes.
  const isReservedId = typeof options.isReservedId === 'function'
    ? options.isReservedId : () => false;
  const declaredContentId = typeof options.contentId === 'string'
    ? options.contentId.toLowerCase() : undefined;
  if (isReservedId(id) === true && declaredContentId === contentId) return id;
  throw new TypeError('OriginalStore explicit id must match the content hash or be declared');
}

function normalizedInput(content, meta, options) {
  if (typeof content !== 'string' && !(content instanceof Uint8Array)) {
    throw new TypeError('OriginalStore content must be text or bytes');
  }
  if (!meta || typeof meta.kind !== 'string' || !meta.kind) {
    throw new TypeError('OriginalStore requires kind');
  }
  const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);
  const contentId = createHash('sha256').update(bytes).digest('hex');
  const id = entryId(contentId, options);
  const filteredMeta = {};
  for (const key of META_FIELDS) {
    if (Object.hasOwn(meta, key) && meta[key] !== undefined) filteredMeta[key] = meta[key];
  }
  return {
    ref: { id, kind: meta.kind, sizeBytes: bytes.byteLength },
    contentId,
    bytes,
    format: typeof content === 'string' ? 'text' : 'bytes',
    meta: filteredMeta,
  };
}

function canonicalId(ref) {
  if (!ref || typeof ref.id !== 'string' || !/^[0-9a-f]{64}$/i.test(ref.id)) {
    throw new TypeError('OriginalStore ref must contain a SHA-256 hex id');
  }
  return ref.id.toLowerCase();
}

function contentIdOf(envelope) {
  if (typeof envelope.contentId === 'string' && ID_PATTERN.test(envelope.contentId)) {
    return envelope.contentId;
  }
  // Version 1 envelopes were content-addressed without a separate field.
  return canonicalId(envelope);
}

function verifyEnvelope(envelope, requestedId) {
  const id = canonicalId({ id: requestedId });
  if (envelope.id !== id || !['text', 'bytes'].includes(envelope.format)) {
    throw new Error('OriginalStore envelope integrity failure');
  }
  const bytes = Buffer.from(envelope.content, 'base64');
  const contentId = contentIdOf(envelope);
  if (bytes.byteLength !== envelope.sizeBytes ||
      createHash('sha256').update(bytes).digest('hex') !== contentId) {
    throw new Error('OriginalStore content integrity failure');
  }
  return bytes;
}

function lockedError() {
  return Object.assign(new Error('OriginalStore is locked by another writer'), {
    code: 'MCO_STORE_LOCKED',
  });
}

/**
 * A lock record this backend can attribute to a writer. Anything else — a
 * truncated write, a record from an incompatible version, a missing token — is
 * `null`: it names no holder, so no liveness claim can be made about it.
 */
function parseLockRecord(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object') return null;
  if (typeof value.owner !== 'string' || value.owner.length === 0) return null;
  if (typeof value.token !== 'string' || !/^[0-9a-f]{32,}$/.test(value.token)) return null;
  if (typeof value.host !== 'string' || value.host.length === 0) return null;
  if (!Number.isInteger(value.pid) || value.pid <= 0) return null;
  return {
    owner: value.owner,
    token: value.token,
    host: value.host,
    pid: value.pid,
    at: Number.isFinite(value.at) ? value.at : null,
  };
}

/**
 * Whether an existing lock may be taken over — `'reap'` — or must be
 * respected — `'refuse'`.
 *
 * The rule the second security review asked for: **age alone never
 * authorises a takeover.** A holder this host can identify as alive keeps its
 * lock however old the record is, so a slow but working writer can no longer
 * lose its lock to a time-based heuristic (and with it its read-modify-write
 * window on the journal).
 *
 * Reaping is allowed in exactly two situations:
 *
 * - the holder is on this host and its process is provably gone;
 * - the record names no holder at all and is older than `ttlMs`, i.e. it is
 *   debris no live writer can be identified by.
 *
 * A holder on another host cannot be probed (`processAlive` is local), so it is
 * never reaped. That is deliberate: a leaked lock is recoverable by an
 * operator, a stolen one is silent data loss.
 */
function lockVerdict(record, { ttlMs, ageMs }) {
  if (record === null) {
    return Number.isFinite(ageMs) && ageMs > ttlMs ? 'reap' : 'refuse';
  }
  if (record.host !== LOCK_HOST) return 'refuse';
  // Our own pid is alive by definition, even when the record belongs to a
  // different seam instance in this process.
  if (record.pid === process.pid) return 'refuse';
  return processAlive(record.pid) ? 'refuse' : 'reap';
}

/** A fresh 64-hex lock token — one per acquisition, never reused. */
function createLockToken() {
  return randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
}

function lockRecord(owner, token) {
  return JSON.stringify({
    owner,
    token,
    host: LOCK_HOST,
    pid: process.pid,
    at: Date.now(),
  });
}
function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export async function retryFileOperation(operation, { maxRetries = 4, retryDelay = 25,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code) || attempt >= maxRetries) throw error;
      await sleep(retryDelay * (attempt + 1));
    }
  }
}

/**
 * Creates the lock file with `record` as its content, atomically.
 *
 * The primary path writes a sibling temporary file and links it into place:
 * `link` fails with `EEXIST` when the destination exists and never exposes a
 * half-written lock document to a contender. Filesystems that cannot link fall
 * back to an exclusive create, which is still atomic in the decision — only
 * the record may be observed partially, and `parseLockRecord` treats that as
 * "unattributable" (never as a live holder).
 *
 * @throws {NodeJS.ErrnoException} `EEXIST` when the lock is held
 */
async function writeLockFile(path, record) {
  const temporary = nodePath.join(nodePath.dirname(path), '.mco-' + randomUUID() + '.lock.tmp');
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(record, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
  } finally {
    if (handle) await handle.close();
  }
  try {
    await link(temporary, path);
  } catch (error) {
    if (LINK_UNSUPPORTED.has(error?.code)) {
      let fallback;
      try {
        fallback = await open(path, 'wx', 0o600);
        await fallback.writeFile(record, 'utf8');
        await fallback.sync();
      } finally {
        if (fallback) await fallback.close();
      }
    } else {
      throw error;
    }
  } finally {
    await unlink(temporary).catch(error => {
      if (error?.code !== 'ENOENT') throw error;
    });
  }
}

/**
 * Reads the lock document with its modification time, or `undefined` when the
 * lock is absent. The mtime is the only age signal available for a record that
 * names no parseable holder.
 */
async function readLockFile(path) {
  try {
    const [raw, stats] = await Promise.all([readFile(path, 'utf8'), stat(path)]);
    return { raw, mtimeMs: stats.mtimeMs };
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * Removes the lock file only while it still holds exactly `expected` bytes.
 *
 * This keeps a reap or a release from deleting a lock that changed hands in
 * between: a new holder writes a fresh random token, so its document can never
 * be byte-equal to the judged one. The comparison-to-unlink window is still not
 * a compare-and-swap on every platform; the residual race is documented as an
 * open risk rather than papered over.
 */
async function removeLockFileIfUnchanged(path, expected) {
  let current;
  try {
    current = await readFile(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }
  if (current !== expected) return;
  await unlink(path).catch(error => {
    if (error?.code !== 'ENOENT') throw error;
  });
}

/**
 * The **productive per-user originals directory** of a platform.
 *
 * The home directory is resolved by the **shared rule** of
 * `./platform-home.js`: an explicit value, then the environment of the
 * platform (`USERPROFILE` on Windows, `HOME` on Linux and macOS), then
 * `os.homedir()`. The configuration (`@mco/config`) resolves its own home
 * by the same rule, so the configuration and the originals always live in
 * the same tree — a user who relocates `HOME` relocates both.
 *
 * @param {object} [options]
 * @param {string} [options.platform]
 * @param {Record<string, string|undefined>} [options.env]
 * @param {string|null} [options.home]
 * @returns {string}
 */
export function defaultOriginalStoreDirectory({ platform = process.platform, env = process.env,
  home = null } = {}) {
  const path = platform === 'win32' ? nodePath.win32 : nodePath.posix;
  const lookup = key => {
    const found = platform === 'win32'
      ? Object.keys(env).find(x => x.toUpperCase() === key.toUpperCase()) : key;
    return found ? env[found] : undefined;
  };
  const resolvedHome = resolveUserHome({ platform, env, home });
  if (platform === 'win32') {
    const localAppData = lookup('LOCALAPPDATA');
    const base = localAppData && path.isAbsolute(localAppData)
      ? localAppData : path.join(resolvedHome, 'AppData', 'Local');
    return path.join(base, 'mco', 'originals');
  }
  if (platform === 'darwin') return path.join(resolvedHome, 'Library', 'Application Support', 'mco', 'originals');
  const xdg = lookup('XDG_DATA_HOME');
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(resolvedHome, '.local', 'share');
  return path.join(base, 'mco', 'originals');
}

export class FileOriginalStore {
  /**
   * @param {object} [options]
   * @param {string} [options.directory]
   * @param {object} [options.retryOptions]
   * @param {number} [options.lockTtlMs] stale-lock threshold
   */
  constructor({ directory = defaultOriginalStoreDirectory(), retryOptions = {},
    lockTtlMs = LOCK_TTL_MS } = {}) {
    this.directory = directory;
    this.retryOptions = retryOptions;
    this.lockTtlMs = lockTtlMs;
    this.lockOwner = null;
    this.lockToken = null;
  }

  pathFor(ref) {
    return nodePath.join(this.directory, canonicalId(ref) + '.json');
  }

  lockPath() {
    return nodePath.join(this.directory, '.mco.lock');
  }

  async put(content, meta, options = {}) {
    const record = normalizedInput(content, meta, options);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const destination = this.pathFor(record.ref);
    const temporary = nodePath.join(this.directory, '.mco-' + randomUUID() + '.tmp');
    const envelope = JSON.stringify({
      version: ENVELOPE_VERSION,
      id: record.ref.id,
      contentId: record.contentId,
      kind: record.ref.kind,
      sizeBytes: record.ref.sizeBytes,
      format: record.format,
      content: record.bytes.toString('base64'),
      meta: record.meta,
    });
    let handle;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(envelope, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await retryFileOperation(() => rename(temporary, destination), this.retryOptions);
    } finally {
      if (handle) await handle.close();
      await unlink(temporary).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    return record.ref;
  }

  async get(ref) {
    let raw;
    try {
      raw = await readFile(this.pathFor(ref), 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return undefined;
      throw error;
    }
    const envelope = JSON.parse(raw);
    const bytes = verifyEnvelope(envelope, canonicalId(ref));
    return envelope.format === 'text' ? bytes.toString('utf8') : Uint8Array.from(bytes);
  }

  async delete(ref) {
    try {
      await retryFileOperation(() => unlink(this.pathFor(ref)), this.retryOptions);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }

  async list() {
    let names;
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
    const entries = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -'.json'.length).toLowerCase();
      if (!ID_PATTERN.test(id)) continue;
      try {
        const raw = await readFile(nodePath.join(this.directory, name), 'utf8');
        const envelope = JSON.parse(raw);
        entries.push({ id: canonicalId({ id: envelope.id ?? id }), meta: envelope.meta ?? {} });
      } catch {
        // A corrupt entry is still an entry: report it by its file name so the
        // seam's orphan sweep can delete it instead of leaking it forever.
        entries.push({ id, meta: {} });
      }
    }
    return entries;
  }

  async acquireLock(owner) {
    if (typeof owner !== 'string' || owner.length === 0) {
      throw new TypeError('OriginalStore lock requires an owner token');
    }
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const path = this.lockPath();
    const token = createLockToken();
    const record = lockRecord(owner, token);
    // One reap-and-retry: if a dead holder's record is cleared, the next
    // exclusive create decides between the contenders. A second failure means
    // somebody else won the race, and that writer keeps the lock.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await writeLockFile(path, record);
        this.lockOwner = owner;
        this.lockToken = token;
        return;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
        const existing = await readLockFile(path);
        if (existing === undefined) continue;
        const verdict = lockVerdict(parseLockRecord(existing.raw), {
          ttlMs: this.lockTtlMs,
          ageMs: Date.now() - existing.mtimeMs,
        });
        if (attempt > 0 || verdict !== 'reap') throw lockedError();
        // Only a provably dead holder is reaped, and the unlink is guarded by
        // the exact bytes that were judged: a lock that changed hands between
        // the read and the unlink is not deleted from under its new owner.
        await removeLockFileIfUnchanged(path, existing.raw);
      }
    }
    throw lockedError();
  }

  async releaseLock(owner) {
    // Only the acquisition that created the record may remove it: an owner name
    // alone is not an authorisation (round 2, P1a). Without a token this
    // instance holds nothing, so it releases nothing.
    if (this.lockToken === null) {
      this.forgetLock(owner);
      return;
    }
    let existing;
    try {
      existing = await readLockFile(this.lockPath());
    } catch {
      return;
    }
    if (existing === undefined) {
      this.forgetLock(owner);
      return;
    }
    const current = parseLockRecord(existing.raw);
    // Both the caller's name and this acquisition's token must match: a later
    // acquisition by the same caller must not release this lock, and an earlier
    // holder must not release the *new* holder's lock.
    if (current === null || current.owner !== owner
        || current.token !== this.lockToken) return;
    await removeLockFileIfUnchanged(this.lockPath(), existing.raw);
    this.forgetLock(owner);
  }

  /** Drops the local lock bookkeeping, but only for the owner that held it. */
  forgetLock(owner) {
    if (this.lockOwner === owner) {
      this.lockOwner = null;
      this.lockToken = null;
    }
  }

  async close() {
    if (this.lockOwner) await this.releaseLock(this.lockOwner);
    this.lockOwner = null;
  }
}

export class SqliteOriginalStore {
  /**
   * @param {object} options
   * @param {object} options.database an open `DatabaseSync`
   * @param {object} [options.retryOptions]
   * @param {number} [options.lockTtlMs] stale-lock threshold
   */
  constructor({ database, retryOptions = {}, lockTtlMs = LOCK_TTL_MS }) {
    if (!database || typeof database.prepare !== 'function') {
      throw new TypeError('SqliteOriginalStore requires DatabaseSync');
    }
    this.db = database;
    this.retryOptions = retryOptions;
    this.lockTtlMs = lockTtlMs;
    this.lockOwner = null;
    this.lockToken = null;
    this.db.exec('CREATE TABLE IF NOT EXISTS originals (id TEXT PRIMARY KEY, content_id TEXT, kind TEXT NOT NULL, size_bytes INTEGER NOT NULL, format TEXT NOT NULL, content BLOB NOT NULL, meta TEXT NOT NULL)');
    const columns = this.db.prepare('PRAGMA table_info(originals)').all();
    if (!columns.some((column) => column.name === 'content_id')) {
      this.db.exec('ALTER TABLE originals ADD COLUMN content_id TEXT');
    }
    this.db.exec('CREATE TABLE IF NOT EXISTS store_lock (id INTEGER PRIMARY KEY CHECK (id = 1), owner TEXT NOT NULL, token TEXT, host TEXT, pid INTEGER, acquired_at INTEGER NOT NULL)');
    // Older builds wrote only owner + acquired_at. The extra columns are what
    // make liveness attributable, so a lock row from such a build parses as
    // unattributable and can only be reaped as debris older than the TTL —
    // never mistaken for a "live owner".
    const lockColumns = this.db.prepare('PRAGMA table_info(store_lock)').all()
      .map((column) => column.name);
    for (const column of ['token', 'host', 'pid']) {
      if (!lockColumns.includes(column)) {
        this.db.exec(
          `ALTER TABLE store_lock ADD COLUMN ${column}` + (column === 'pid' ? ' INTEGER' : ' TEXT'),
        );
      }
    }
    this.wal = false;
    try {
      const result = this.db.prepare('PRAGMA journal_mode = WAL').get();
      this.wal = Object.values(result ?? {}).some(value => String(value).toLowerCase() === 'wal');
    } catch {
      // Unsupported filesystem: keep the database's previous journal mode.
    }
  }

  async put(content, meta, options = {}) {
    const record = normalizedInput(content, meta, options);
    this.db.prepare('INSERT OR REPLACE INTO originals (id,content_id,kind,size_bytes,format,content,meta) VALUES (?,?,?,?,?,?,?)')
      .run(record.ref.id, record.contentId, record.ref.kind, record.ref.sizeBytes, record.format,
        record.bytes, JSON.stringify(record.meta));
    return record.ref;
  }

  async get(ref) {
    const id = canonicalId(ref);
    const row = this.db.prepare('SELECT content_id,size_bytes,format,content FROM originals WHERE id = ?').get(id);
    if (!row) return undefined;
    const bytes = Buffer.from(row.content);
    const contentId = ID_PATTERN.test(row.content_id ?? '') ? row.content_id : id;
    if (row.size_bytes !== bytes.byteLength ||
        createHash('sha256').update(bytes).digest('hex') !== contentId) {
      throw new Error('OriginalStore content integrity failure');
    }
    return row.format === 'text' ? bytes.toString('utf8') : Uint8Array.from(bytes);
  }

  async delete(ref) {
    this.db.prepare('DELETE FROM originals WHERE id = ?').run(canonicalId(ref));
  }

  async list() {
    return this.db.prepare('SELECT id, meta FROM originals').all().map((row) => ({
      id: canonicalId({ id: row.id }),
      meta: (() => {
        try {
          return JSON.parse(row.meta);
        } catch {
          return {};
        }
      })(),
    }));
  }

  async acquireLock(owner) {
    if (typeof owner !== 'string' || owner.length === 0) {
      throw new TypeError('OriginalStore lock requires an owner token');
    }
    const token = createLockToken();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        this.db.prepare('INSERT INTO store_lock (id, owner, token, host, pid, acquired_at) VALUES (1, ?, ?, ?, ?, ?)')
          .run(owner, token, LOCK_HOST, process.pid, Date.now());
        this.lockOwner = owner;
        this.lockToken = token;
        return;
      } catch (error) {
        const current = this.db.prepare('SELECT owner, token, host, pid, acquired_at FROM store_lock WHERE id = 1').get();
        // No row means the insert failed for a reason that is not contention;
        // reporting it as a held lock would hide a broken database.
        if (current === undefined) throw error;
        // A row written by an older build has no token/host/pid; it then parses
        // as unattributable, and `lockVerdict` reaps it only as debris older
        // than the TTL — never as a "live owner".
        const parsed = parseLockRecord(JSON.stringify({
          owner: current.owner,
          token: current.token,
          host: current.host,
          pid: current.pid,
          at: current.acquired_at,
        }));
        const verdict = lockVerdict(parsed, {
          ttlMs: this.lockTtlMs,
          ageMs: Number.isFinite(current?.acquired_at) ? Date.now() - current.acquired_at : NaN,
        });
        if (attempt > 0 || verdict !== 'reap') throw lockedError();
        // Delete exactly the row that was judged: the token is unique per
        // acquisition, so a lock that changed hands is not removed.
        if (parsed === null) {
          this.db.prepare('DELETE FROM store_lock WHERE id = 1 AND owner = ? AND acquired_at = ?')
            .run(current.owner, current.acquired_at);
        } else {
          this.db.prepare('DELETE FROM store_lock WHERE id = 1 AND owner = ? AND token = ?')
            .run(parsed.owner, parsed.token);
        }
      }
    }
    throw lockedError();
  }

  async releaseLock(owner) {
    // Only the acquisition that created this row may remove it. Without a
    // token this instance holds nothing, so it releases nothing: an owner name
    // alone is not an authorisation (round 2, P1a).
    if (this.lockToken === null) {
      this.forgetLock(owner);
      return;
    }
    this.db.prepare('DELETE FROM store_lock WHERE id = 1 AND owner = ? AND token = ?')
      .run(owner, this.lockToken);
    this.forgetLock(owner);
  }

  /** Drops the local lock bookkeeping, but only for the owner that held it. */
  forgetLock(owner) {
    if (this.lockOwner === owner) {
      this.lockOwner = null;
      this.lockToken = null;
    }
  }

  async close() {
    if (this.lockOwner) await this.releaseLock(this.lockOwner);
    this.lockOwner = null;
    if (this.wal) this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all();
    this.db.close();
  }
}

export function createBackendSelector({
  directory = defaultOriginalStoreDirectory(),
  preference = 'auto',
  loadSqlite = () => import('node:' + 'sqlite'),
  // Native add-on use requires E5; disabled by default for the current MVP tranche.
  loadBetterSqlite = null,
} = {}) {
  if (!['auto', 'files', 'node-sqlite', 'better-sqlite3'].includes(preference)) {
    throw new TypeError('Invalid OriginalStore backend preference');
  }
  let selected;
  const openSqlite = async module => {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const db = new module.DatabaseSync(nodePath.join(directory, 'originals.sqlite'));
    return new SqliteOriginalStore({ database: db });
  };
  return async function selectBackend() {
    if (!selected) {
      selected = (async () => {
        if (preference === 'files') return new FileOriginalStore({ directory });
        if (preference === 'auto' || preference === 'node-sqlite') {
          let module;
          try {
            module = await loadSqlite();
          } catch (error) {
            if (preference === 'node-sqlite') throw error;
          }
          // Once a module is available, database open/IO failures must
          // propagate. Silently using a different store can lose originals.
          if (module) return openSqlite(module);
        }
        if (loadBetterSqlite && (preference === 'auto' || preference === 'better-sqlite3')) {
          let module;
          try {
            module = await loadBetterSqlite();
          } catch (error) {
            if (preference === 'better-sqlite3') throw error;
          }
          if (module) return openSqlite({ DatabaseSync: module.default ?? module });
        }
        if (preference === 'better-sqlite3') throw new Error('better-sqlite3 requires E5 authorization');
        return new FileOriginalStore({ directory });
      })();
    }
    return selected;
  };
}
