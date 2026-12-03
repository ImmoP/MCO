// Captures the importable, module-level API surface of a Node.js runtime.
//
// Maintenance tool for tools/guards/build-node22-baseline.mjs — it is executed
// with each pinned Node binary so the baseline describes what the runtime
// really exposes, not what a documentation page happens to list.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const isIdentifier = (name) => /^[A-Za-z_$][\w$]*$/.test(name);

/** Public specifiers: `builtinModules` omits `test` and the `node:`-only names. */
const candidates = new Set();
for (const name of require('node:module').builtinModules) {
  if (name.startsWith('_')) continue;
  candidates.add(name.replace(/^node:/, ''));
}
candidates.add('test');

/** Subpath entry points, probed rather than hard-coded per release line. */
const subpaths = new Map([
  ['promises', ['fs', 'dns', 'readline', 'stream', 'timers', 'inspector']],
  ['strict', ['assert']],
  ['web', ['stream']],
  ['consumers', ['stream']],
  ['types', ['util']],
  ['posix', ['path']],
  ['win32', ['path']]
]);
for (const [suffix, parents] of subpaths) {
  for (const parent of parents) candidates.add(`${parent}/${suffix}`);
}

function ownNames(target) {
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) return [];
  const names = [];
  for (const key of Object.getOwnPropertyNames(target)) {
    if (!isIdentifier(key)) continue;
    try {
      // Touch the property so getters that throw are simply skipped.
      void target[key];
      names.push(key);
    } catch {
      /* accessor without a value */
    }
  }
  return names.sort();
}

const surface = {};
for (const specifier of [...candidates].sort()) {
  let namespace;
  try {
    namespace = require(`node:${specifier}`);
  } catch {
    continue;
  }
  const names = ownNames(namespace);
  if (names.length) surface[specifier] = names;
}

const globals = ownNames(globalThis).filter((name) => name !== 'global' && name !== 'globalThis');
const globalStatics = {};
for (const name of globals) {
  const value = globalThis[name];
  if (typeof value !== 'function') continue;
  const statics = ownNames(value);
  if (statics.length) globalStatics[name] = statics;
}

process.stdout.write(
  JSON.stringify({
    version: process.version,
    platform: process.platform,
    arch: process.arch,
    specifiers: Object.keys(surface).sort(),
    surface,
    globals,
    globalStatics
  })
);
