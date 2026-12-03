#!/usr/bin/env node
/**
 * TK-19 — build the standalone MCO OMP plugin bundle.
 *
 * Builds `packages/mco-adapter-omp/src/mco-extension.js` into a self-contained
 * ESM bundle with the OMP binary's embedded Bun, writes the package manifest
 * and plugin manifest beside it, verifies the bundle still carries the
 * restore tool name and the offload marker, and reports path, bytes and
 * SHA-256.
 *
 * The bundle always lands in a directory OUTSIDE the repository, and this
 * script never links it: `omp plugin link` is a separate, deliberate
 * installation step. The default directory is `/work/mco-Installed/tk19-<sha>`
 * (the short HEAD); the verified baseline installation
 * `/work/mco-Installed/1ffc5de` is refused.
 *
 * Usage: node scripts/tk19-build-bundle.mjs [--out <dir>]
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(REPO, 'packages/mco-adapter-omp/src/mco-extension.js');
const PROTECTED_INSTALL = path.resolve('/work/mco-Installed/1ffc5de').toLowerCase();
const PACKAGE = Object.freeze({
  name: 'mco-omp',
  version: '0.0.0-tk19',
  private: true,
  type: 'module',
  main: './mco-extension.js',
  pi: { extensions: ['./mco-extension.js'] },
});
/** String literals the bundle must still carry: the tool name and the marker. */
const REQUIRED_STRINGS = ['mco_restore_original', '[mco-offload:v1'];

function fail(message) {
  console.error(`tk19-build-bundle: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let out = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') {
      if (i + 1 >= argv.length) fail('--out requires a directory');
      out = argv[i + 1];
      i += 1;
    } else {
      fail(`unknown argument: ${argv[i]} (expected: --out <dir>)`);
    }
  }
  return out;
}

function defaultOutdir() {
  let sha;
  try {
    sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).toString('utf8').trim();
  } catch {
    fail(`cannot resolve the short SHA of HEAD in ${REPO}`);
  }
  return path.join('/work/mco-Installed', `tk19-${sha}`);
}

function runOmpBuild(entry, outfile) {
  return new Promise((resolve, reject) => {
    execFile(
      'omp',
      ['build', entry, '--outfile', outfile, '--target', 'bun', '--format', 'esm', '--minify'],
      {
        cwd: REPO,
        env: { ...process.env, BUN_BE_BUN: '1' },
        maxBuffer: 64 * 1024 * 1024,
        timeout: 300_000,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || stdout.trim() || error.message));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

const outFlag = parseArgs(process.argv.slice(2));
const outdir = path.resolve(outFlag ?? defaultOutdir());
if (path.resolve(outdir).toLowerCase() === PROTECTED_INSTALL) {
  fail(`refusing to write into the verified baseline installation ${PROTECTED_INSTALL}; pass --out <dir>`);
}

const bundle = path.join(outdir, 'mco-extension.js');
mkdirSync(outdir, { recursive: true });

try {
  await runOmpBuild(ENTRY, bundle);
} catch (error) {
  fail(`omp build failed:\n${error.message}`);
}

writeFileSync(path.join(outdir, 'package.json'), `${JSON.stringify(PACKAGE, null, 2)}\n`);
writeFileSync(path.join(outdir, 'plugin.json'), '{ "name": "mco-omp" }\n');

const text = readFileSync(bundle, 'utf8');
for (const marker of REQUIRED_STRINGS) {
  if (!text.includes(marker)) fail(`bundle does not contain ${marker}`);
}

const bytes = statSync(bundle).size;
const sha256 = createHash('sha256').update(readFileSync(bundle)).digest('hex');
console.log(`path: ${bundle}`);
console.log(`bytes: ${bytes}`);
console.log(`sha256: ${sha256}`);
