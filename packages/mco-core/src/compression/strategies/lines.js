/**
 * Line-record helpers for the TK-07 strategies (`log`, `diff`).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §6.2`–`§6.5`,
 * `docs/development/tk-07-implementation.md § Scope and order`.
 *
 * **Why a record instead of `split('\\n')`.** `'\r\n'` and `'\n'` are different
 * bytes, and §6.4/§6.5 require a diff's and a log's line bytes to survive. A
 * plain split cannot tell `a\r\nb` from `a\nb`, so every retained line keeps
 * its own terminator and the strategies re-emit it verbatim. Only the
 * *structural* lines a strategy adds (summary header, elision marker,
 * reference token) use the input's dominant terminator.
 */

/**
 * Splits `text` into records without losing a byte.
 *
 * @param {string} text
 * @returns {readonly { text: string, eol: '\n' | '\r\n' | '' }[]}
 */
export function splitLines(text) {
  const records = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) !== 0x0a) continue;
    const crlf = index > start && text.charCodeAt(index - 1) === 0x0d;
    const end = crlf ? index - 1 : index;
    records.push(Object.freeze({ text: text.slice(start, end), eol: crlf ? '\r\n' : '\n' }));
    start = index + 1;
  }
  if (start < text.length) {
    records.push(Object.freeze({ text: text.slice(start), eol: '' }));
  }
  return records;
}

/**
 * The terminator a strategy uses for its own structural lines: the majority
 * form of the input, ties resolved to `\n`.
 *
 * @param {readonly { eol: string }[]} records
 * @returns {string}
 */
export function dominantEol(records) {
  let crlf = 0;
  let lf = 0;
  for (const record of records) {
    if (record.eol === '\r\n') crlf += 1;
    else if (record.eol === '\n') lf += 1;
  }
  return crlf > lf ? '\r\n' : '\n';
}

/**
 * Emits one retained record with its original terminator.
 *
 * A record that ended the text without a terminator receives the dominant one
 * here, because a structural line follows it. Nothing else is added, trimmed
 * or re-encoded.
 *
 * @param {{ text: string, eol: string }} record
 * @param {string} dominant
 * @returns {string}
 */
export function emitRecord(record, dominant) {
  return `${record.text}${record.eol === '' ? dominant : record.eol}`;
}
