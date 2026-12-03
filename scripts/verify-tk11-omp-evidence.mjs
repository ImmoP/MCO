#!/usr/bin/env node
/**
 * TK-11: local-only OMP session / mock-wire evidence checker.
 *
 * Does not launch an agent or enable any extension. Input must be taken from
 * an isolated native Windows OMP 18.18.6 + loopback mock-provider run.
 * NEVER provide production session files or live credentials.
 * Output is a content-free gate verdict (nothing from the files is echoed).
 */
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';
import { verifyOmpSafeModeEvidence } from '../packages/mco-adapter-omp/src/tk11-safe-mode.js';

const MAX_BYTES = 32 * 1024 * 1024;
const REQUIRED_FILES = Object.freeze(['session', 'mutated-wire', 'baseline-wire', 'bypass-wire']);
const REQUIRED_VALUES = Object.freeze(['tool-call-id', 'sentinel']);

export async function runTk11EvidenceCli(args, io = process) {
  let code = 'ARGUMENTS_INVALID';
  try {
    const options = new Map();
    for (let i = 0; i < args.length; i += 2) {
      const key = args[i];
      const value = args[i + 1];
      if (typeof key !== 'string' || !key.startsWith('--')
          || typeof value !== 'string' || !value
          || options.has(key.slice(2))) throw Error('invalid arguments');
      options.set(key.slice(2), value);
    }
    const exactKeys = [...REQUIRED_FILES, ...REQUIRED_VALUES].sort();
    if (options.size !== exactKeys.length
        || exactKeys.some((key) => !options.has(key))) throw Error('invalid arguments');

    async function inputFile(key) {
      const path = options.get(key);
      const metadata = await stat(path);
      if (!metadata.isFile() || metadata.size === 0 || metadata.size > MAX_BYTES) {
        throw Error('invalid file');
      }
      const bytes = await readFile(path);
      // UTF-8 decoder refuses silent replacement of malformed bytes.
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    const [sessionJsonl, mutatedWireBody, baselineWireBody, bypassWireBody]
      = await Promise.all(REQUIRED_FILES.map((key) => inputFile(key)));
    const result = verifyOmpSafeModeEvidence({
      sessionJsonl, mutatedWireBody, baselineWireBody, bypassWireBody,
      toolCallId: options.get('tool-call-id'),
      sentinel: options.get('sentinel'),
    });
    code = result.code;
    io.stdout.write(`TK-11 GATE ${result.pass ? 'PASS' : 'BLOCKED'}: ${code}`
      + `${result.error_class === null ? '' : ' class=' + result.error_class}\n`);
    if (!result.pass) io.exitCode = 1;
    return result;
  } catch {
    // Never print file paths, parse errors or raw session/wire/credential bytes.
    io.stderr.write(`TK-11 GATE BLOCKED: ${code}\n`);
    io.exitCode = 2;
    return Object.freeze({ pass: false, code, error_class: null });
  }
}

const isMain = process.argv[1] !== undefined
  && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1]);
if (isMain) await runTk11EvidenceCli(process.argv.slice(2));
