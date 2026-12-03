#!/usr/bin/env node
/**
 * Generates tools/guards/node22-builtin-baseline.json.
 *
 * The baseline answers one question for the guard: *which module-level built-in
 * APIs exist on the Node 22 floor, and which appeared later?* It is captured
 * from the real pinned runtimes (`tools/guards/introspect-surface.mjs`) instead
 * of from documentation prose, so a doc page that forgets a member cannot make
 * the guard blind.
 *
 * Maintenance tool: run it manually when a pinned patch or comparison line
 * changes. CI never runs it — the guard reads the committed JSON, so the PR
 * gate stays offline and deterministic.
 *
 * Usage:
 *   node tools/guards/build-node22-baseline.mjs <node22> <node24> [<node26> ...]
 *   node tools/guards/build-node22-baseline.mjs --from <dir>   # <dir>/<version>/...
 */

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

const run = promisify(execFile);

/** Node 22 floor patch. Keep in sync with the Node 22 CI matrix row. */
export const FLOOR_VERSION = '22';
/** Exact releases the baseline was captured from. */
export const PINNED_VERSIONS = ['v22.23.4', 'v24.22.2', 'v26.13.0'];
export const BASELINE_PATH = nodePath.join('tools', 'guards', 'node22-builtin-baseline.json');
const INTROSPECTOR = nodePath.join('tools', 'guards', 'introspect-surface.mjs');

/**
 * Members that describe a function object instead of an API. Without this,
 * every newly introduced global class would report `length`/`name`/`prototype`
 * as an "added" API.
 */
const FUNCTION_INTROSPECTION = new Set(['length', 'name', 'caller', 'arguments', 'prototype']);

/**
 * Removes implementation detail and function-introspection noise, so the
 * baseline describes the API rather than one binary. Underscore-prefixed names
 * are internal (`_http_agent`, `_makeLong`).
 */
function isNoise(name) {
  return name.startsWith('_') || FUNCTION_INTROSPECTION.has(name);
}

/** Stable, sorted projection of one captured surface. */
export function normalizeSurface(captured) {
  const modules = {};
  for (const specifier of [...captured.specifiers].sort()) {
    const names = (captured.surface[specifier] ?? []).filter((name) => !isNoise(name));
    if (names.length) modules[specifier] = [...new Set(names)].sort();
  }
  return modules;
}

/**
 * Builds the baseline from captured surfaces. `floor` is the Node 22 capture,
 * `later` are later release lines in ascending order.
 */
export function buildBaseline(floor, later) {
  const floorModules = normalizeSurface(floor);

  const laterModules = new Map();
  const laterGlobals = new Set();
  const laterStatics = new Map();
  for (const capture of later) {
    for (const [specifier, names] of Object.entries(normalizeSurface(capture))) {
      const bucket = laterModules.get(specifier) ?? new Set();
      for (const name of names) bucket.add(name);
      laterModules.set(specifier, bucket);
    }
    for (const name of capture.globals) laterGlobals.add(name);
    for (const [name, statics] of Object.entries(capture.globalStatics ?? {})) {
      const bucket = laterStatics.get(name) ?? new Set();
      for (const entry of statics.filter((staticName) => !isNoise(staticName))) bucket.add(entry);
      laterStatics.set(name, bucket);
    }
  }

  const modules = {};
  const aboveFloor = { specifiers: [], members: {}, globals: [], globalMembers: {} };
  const allSpecifiers = new Set([...Object.keys(floorModules), ...laterModules.keys()]);

  for (const specifier of [...allSpecifiers].sort()) {
    const floorNames = floorModules[specifier];
    if (!floorNames) {
      aboveFloor.specifiers.push(specifier);
      continue;
    }
    modules[specifier] = floorNames;
    const added = [...(laterModules.get(specifier) ?? [])]
      .filter((name) => !floorNames.includes(name))
      .sort();
    if (added.length) aboveFloor.members[specifier] = added;
  }

  const floorGlobals = new Set(floor.globals);
  aboveFloor.globals = [...laterGlobals].filter((name) => !floorGlobals.has(name)).sort();

  for (const [globalName, statics] of [...laterStatics].sort(([a], [b]) => a.localeCompare(b))) {
    const floorStatics = new Set((floor.globalStatics ?? {})[globalName] ?? []);
    const added = [...statics].filter((name) => !floorStatics.has(name)).sort();
    if (added.length) aboveFloor.globalMembers[globalName] = added;
  }

  return {
    floor: {
      line: FLOOR_VERSION,
      version: floor.version,
      capturedFrom: `tools/guards/introspect-surface.mjs on ${floor.platform}-${floor.arch}`
    },
    comparisonVersions: later.map((capture) => capture.version),
    generatedBy: 'tools/guards/build-node22-baseline.mjs',
    modules,
    aboveFloor
  };
}

async function capture(nodeBinary, root) {
  const { stdout } = await run(nodeBinary, ['--no-warnings', nodePath.join(root, INTROSPECTOR)], {
    maxBuffer: 32 * 1024 * 1024
  });
  return JSON.parse(stdout);
}

/**
 * Runs each binary. Versions are read from the binaries themselves so the
 * manifest cannot drift from the file it names.
 */
async function main(argv) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const target = nodePath.join(root, BASELINE_PATH);

  const binaries = argv.filter((arg) => !arg.startsWith('--'));
  if (binaries.length < 2) {
    console.error(
      'usage: node tools/guards/build-node22-baseline.mjs <node22-binary> <node24-binary> [<node26-binary> ...]'
    );
    process.exitCode = 2;
    return;
  }

  const captures = [];
  for (const binary of binaries) captures.push(await capture(binary, root));
  const [floor, ...later] = captures;

  if (!floor.version.startsWith(`v${FLOOR_VERSION}.`)) {
    throw new Error(`first binary must be a Node ${FLOOR_VERSION} line, got ${floor.version}`);
  }
  if (!later.length) throw new Error('at least one comparison release is required');

  const rendered = `${JSON.stringify(buildBaseline(floor, later), null, 2)}\n`;

  if (argv.includes('--check')) {
    const current = await readFile(target, 'utf8');
    if (current.replace(/\r\n/g, '\n') !== rendered) {
      console.error(`[baseline] STALE: ${BASELINE_PATH} does not match the pinned runtimes`);
      process.exitCode = 1;
    } else {
      console.log('[baseline] up to date');
    }
    return;
  }

  await writeFile(target, rendered, 'utf8');
  console.log(
    `[baseline] wrote ${BASELINE_PATH}: floor ${floor.version}, compared ${later.map((c) => c.version).join(', ')}`
  );
}

/** Discovers `<dir>/node-v<version>-<platform>-<arch>/...` download folders. */
export async function discoverBinaries(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const found = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('node-v')) continue;
    const executable = process.platform === 'win32' ? 'node.exe' : 'node';
    found.push(nodePath.join(directory, entry.name, process.platform === 'win32' ? '' : 'bin', executable));
  }
  return found.sort();
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1]);
if (isMain) await main(process.argv.slice(2));
