/**
 * TK-14-R6 — the **tool-result byte comparison** of the offline
 * acceptances.
 *
 * ## What this module is for
 *
 * The R3/R4 offline acceptances compare the **restored** original with the
 * **file** the task reads. That comparison failed in **one** of twelve R4
 * runs, and the difference was **25 bytes**: the OMP host's own
 * `Wall time: N.NN seconds` notice.
 *
 * The host appends that notice to a bash result whenever the command took
 * **≥ 1000 ms** (`wallTimeMs >= 1000`, and the host reports the decision in
 * `details.wallTimeNoticeEmitted`). Whether it appears therefore depends on
 * the **machine's load**, not on the payload and not on MCO.
 *
 * ## What the spec says
 *
 * `docs/spec/mco-mvp-spec.md` §"Original-Fassung" defines the original as
 * *"der unveränderte, vollständige Inhalt eines Tool-Results, **wie ihn
 * der Agent vor jeder Bearbeitung durch MCO erzeugt hat**"*. The host's
 * notice **is** part of what the agent produced, so MCO persisting it
 * verbatim is **correct**. The acceptance's reference — the file on disk —
 * is the wrong reference.
 *
 * ## The two comparisons this module makes
 *
 * | # | comparison | what it proves |
 * | --- | --- | --- |
 * | 1 | the **round trip**: the restored bytes are the persisted bytes | the product's own promise (§"Verlustbedingung" L4: *"Restore liefert nicht den persistierten Inhalt"*) |
 * | 2 | the **payload**: the persisted bytes are the payload, or the payload **plus the host's notice** | the task's bytes are what the agent got, and a difference is **named**, never silently accepted |
 *
 * A difference which the notice explains is **not** a silent pass: it is
 * reported as `payload_plus_wall_time_notice`, which is a **distinct,
 * named** outcome. Nothing is normalised away.
 */

/**
 * The **wall-time notice** the host appends to a bash result.
 *
 * The host builds the result as `[text, '', notice].join("\n")`, so the
 * notice is preceded by a **blank line**. A payload which ends with a
 * newline therefore comes back with that newline **kept** and the notice's
 * blank line **added** after it.
 *
 * The shape of the notice is fixed by the host: a number with an optional
 * fraction, then the word "seconds". The removal is **narrow**: it removes
 * the notice and the blank line in front of it, and nothing else. A
 * payload which merely mentions a wall time in another form is untouched.
 */
const WALL_TIME_NOTICE = /\n\nWall time: \d+(?:\.\d+)? seconds\n?/g;

/**
 * Removes the host's wall-time notice from a tool result.
 *
 * @param {string} body
 * @returns {string}
 */
export function stripWallTimeNotice(body) {
  if (typeof body !== 'string') return '';
  return body.replace(WALL_TIME_NOTICE, '');
}

/**
 * Whether a text **carries** the host's wall-time notice.
 *
 * @param {string} body
 * @returns {boolean}
 */
export function carriesWallTimeNotice(body) {
  if (typeof body !== 'string') return false;
  return /\n\nWall time: \d+(?:\.\d+)? seconds\n?/.test(body);
}

/**
 * The **byte comparison** of a restored original against a payload.
 *
 * The outcome is one of four **named** states, and every one of them says
 * what was compared:
 *
 * | status | meaning |
 * | --- | --- |
 * | `identical` | the bytes are the payload, byte for byte |
 * | `payload_plus_wall_time_notice` | the bytes are the payload plus the host's own notice — **named**, not normalised away |
 * | `different_length` | the byte counts differ and the notice does not explain it |
 * | `different_bytes` | the byte counts agree and the bytes differ |
 *
 * @param {string} restored what the host returned
 * @param {string} payload what the task reads
 * @returns {{ status: string, bytes: number, payloadBytes: number, reason: string }}
 */
export function compareToolResultBytes(restored, payload) {
  if (typeof restored !== 'string') {
    return {
      status: 'different_length',
      bytes: 0,
      payloadBytes: Buffer.byteLength(payload ?? '', 'utf8'),
      reason: 'the host returned no text',
    };
  }
  const restoredBytes = Buffer.from(restored, 'utf8');
  const payloadBytes = Buffer.from(payload ?? '', 'utf8');
  if (restoredBytes.length === payloadBytes.length && restoredBytes.equals(payloadBytes)) {
    return {
      status: 'identical',
      bytes: restoredBytes.length,
      payloadBytes: payloadBytes.length,
      reason: `the bytes are the payload, byte for byte (${restoredBytes.length} bytes)`,
    };
  }
  const stripped = stripWallTimeNotice(restored);
  if (stripped.length !== restored.length
      && Buffer.from(stripped, 'utf8').equals(payloadBytes)) {
    return {
      status: 'payload_plus_wall_time_notice',
      bytes: restoredBytes.length,
      payloadBytes: payloadBytes.length,
      reason: `the bytes are the payload (${payloadBytes.length} bytes) plus the host's own `
        + `wall-time notice (${restoredBytes.length - payloadBytes.length} bytes)`,
    };
  }
  if (restoredBytes.length !== payloadBytes.length) {
    return {
      status: 'different_length',
      bytes: restoredBytes.length,
      payloadBytes: payloadBytes.length,
      reason: `the bytes have ${restoredBytes.length} bytes, the payload has ${payloadBytes.length}`,
    };
  }
  return {
    status: 'different_bytes',
    bytes: restoredBytes.length,
    payloadBytes: payloadBytes.length,
    reason: `the bytes have the same length (${restoredBytes.length} bytes) and differ`,
  };
}

/**
 * The **round-trip comparison**: the restored bytes against the persisted
 * bytes.
 *
 * This is the product's own promise and it has **no** tolerance: the
 * restore must return exactly what the store holds.
 *
 * @param {string} restored what the host returned
 * @param {string} persisted what the store holds
 * @returns {{ status: string, bytes: number, persistedBytes: number, reason: string }}
 */
export function compareRoundTripBytes(restored, persisted) {
  if (typeof restored !== 'string') {
    return {
      status: 'different_length',
      bytes: 0,
      persistedBytes: Buffer.byteLength(persisted ?? '', 'utf8'),
      reason: 'the host returned no text',
    };
  }
  const restoredBytes = Buffer.from(restored, 'utf8');
  const persistedBytes = Buffer.from(persisted ?? '', 'utf8');
  if (restoredBytes.length !== persistedBytes.length) {
    return {
      status: 'different_length',
      bytes: restoredBytes.length,
      persistedBytes: persistedBytes.length,
      reason: `the restore has ${restoredBytes.length} bytes, the store holds ${persistedBytes.length}`,
    };
  }
  if (!restoredBytes.equals(persistedBytes)) {
    return {
      status: 'different_bytes',
      bytes: restoredBytes.length,
      persistedBytes: persistedBytes.length,
      reason: `the restore and the store have the same length (${restoredBytes.length} bytes) and differ`,
    };
  }
  return {
    status: 'identical',
    bytes: restoredBytes.length,
    persistedBytes: persistedBytes.length,
    reason: `the restore is the store's own bytes, byte for byte (${restoredBytes.length} bytes)`,
  };
}
