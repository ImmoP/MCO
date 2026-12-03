#!/usr/bin/env node
/**
 * Toolchain guard — rejects use of any Node.js built-in API that does not
 * exist on the Node 22 runtime floor.
 *
 * Spec §11.3 demands version-agnostic code: the core must load in a Bun host
 * and on Node 22 alike, so one call to an API that only exists from Node 24
 * onward must fail the pull request instead of surfacing as a runtime crash on
 * a user's machine.
 *
 * The oracle is `tools/guards/node22-builtin-baseline.json`, captured from real
 * pinned Node binaries (see build-node22-baseline.mjs), not from prose. It
 * records, per specifier, the members present on the floor plus the members
 * that appeared later.
 *
 * Checks:
 *   1. import/require of a specifier that does not exist on the floor
 *      (`node:sqlite`, `node:sea`, `node:test/reporters`);
 *   2. named imports of a member added after the floor;
 *   3. member access through a namespace import (`fs.openAsBlobSync(...)`);
 *   4. destructured `require` of an added member;
 *   5. globals and global statics added after the floor (`Promise.try`,
 *      `RegExp.escape`, `Uint8Array.fromBase64`).
 *
 * Matches inside comments and string literals are ignored, so documenting an
 * API in prose is never a violation and a test fixture that *names* a
 * forbidden API is not a false positive.
 *
 * Exemptions are explicit, line-scoped and justified in the file itself:
 *   // toolchain-guard-allow: <member> — <reason>
 *
 * Usage: node tools/guards/toolchain.mjs [--json] [paths…]
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

export const BASELINE_FILE = nodePath.join('tools', 'guards', 'node22-builtin-baseline.json');
const SCANNED_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts']);
const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', 'coverage', 'dist', 'build', '.tmp']);
const ALLOW_DIRECTIVE = /toolchain-guard-allow:\s*([^—\n]+)/;
const SPECIFIER_PATTERN = /(?:\bfrom\s*|\brequire\s*\(\s*)["']((?:node:)?[\w@/.-]+)["']/g;

/**
 * Lexes just enough JavaScript to distinguish code from comments and string
 * literal content. Template literal `${…}` substitutions stay code.
 *
 * Returns spans with `start` (inclusive) and `end` (exclusive) offsets.
 */
export function tokenize(source) {
  const comments = [];
  const strings = [];
  const length = source.length;
  let index = 0;

  function quote(delimiter) {
    const start = index;
    index += 1;
    while (index < length) {
      const char = source[index];
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === delimiter) {
        index += 1;
        break;
      }
      if (char === '\n') break;
      index += 1;
    }
    strings.push({ start, end: index });
  }

  function template() {
    let segmentStart = index;
    index += 1;
    while (index < length) {
      const char = source[index];
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === '`') {
        index += 1;
        strings.push({ start: segmentStart, end: index });
        return;
      }
      if (char === '$' && source[index + 1] === '{') {
        // Literal part ends at the substitution opener; `${` itself is syntax.
        index += 2;
        strings.push({ start: segmentStart, end: index });
        code(true);
        segmentStart = index - 1;
        continue;
      }
      index += 1;
    }
    strings.push({ start: segmentStart, end: index });
  }

  /** Scans code; with `untilBrace`, stops after the `}` closing a `${…}`. */
  function code(untilBrace) {
    let depth = 0;
    while (index < length) {
      const char = source[index];
      if (char === '/' && source[index + 1] === '/') {
        const start = index;
        index += 2;
        while (index < length && source[index] !== '\n') index += 1;
        comments.push({ start, end: index });
        continue;
      }
      if (char === '/' && source[index + 1] === '*') {
        const start = index;
        index += 2;
        while (index < length && !(source[index] === '*' && source[index + 1] === '/')) index += 1;
        index = Math.min(length, index + 2);
        comments.push({ start, end: index });
        continue;
      }
      if (char === '"' || char === "'") {
        quote(char);
        continue;
      }
      if (char === '`') {
        template();
        continue;
      }
      if (untilBrace) {
        if (char === '{') {
          depth += 1;
          index += 1;
          continue;
        }
        if (char === '}') {
          index += 1;
          if (depth === 0) return;
          depth -= 1;
          continue;
        }
      }
      index += 1;
    }
  }

  code(false);
  return { comments, strings };
}

/** True when `offset` sits inside a span, excluding the span's first character. */
function insideSpan(offset, spans) {
  return spans.some((span) => offset > span.start && offset < span.end);
}

/** Line number (1-based) of a character offset. */
function lineAt(source, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i += 1) if (source[i] === '\n') line += 1;
  return line;
}

const escapeRegExp = (text) => text.replace(/[$.*+?^${}()|[\]\\]/g, '\\$&');

export const normalizeSpecifier = (specifier) => specifier.replace(/^node:/, '');

/**
 * Collects import/require bindings.
 *
 *   namespace:    alias -> specifier        `import * as fs`, `import fs`, `import { promises as fs }`
 *   named:        local -> {specifier, member}
 *   destructured: local -> {specifier, member}
 */
export function parseBindings(source, tokens) {
  const namespace = new Map();
  const named = new Map();
  const destructured = new Map();

  const declaration = /\b(?:import|const|let|var)\b[^;\n]*?\{([^}]*)\}[^;\n]*?(?:\bfrom\s*)?["']((?:node:)?[\w@/.-]+)["']/g;
  for (const match of source.matchAll(declaration)) {
    if (insideSpan(match.index, tokens.comments) || insideSpan(match.index, tokens.strings)) continue;
    const specifier = normalizeSpecifier(match[2]);
    for (const part of match[1].split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const [importedRaw, localRaw] = trimmed.split(/\s+as\s+/);
      const imported = importedRaw.replace(/^type\s+/, '').trim();
      const local = (localRaw ?? imported).trim();
      if (!imported || imported === 'default') continue;
      named.set(local, { specifier, member: imported });
    }
  }

  const starImport = /\bimport\s+\*\s+as\s+([\w$]+)\s+from\s*["']((?:node:)?[\w@/.-]+)["']/g;
  for (const match of source.matchAll(starImport)) {
    if (insideSpan(match.index, tokens.comments) || insideSpan(match.index, tokens.strings)) continue;
    namespace.set(match[1], normalizeSpecifier(match[2]));
  }

  const defaultImport = /\bimport\s+([\w$]+)\s*(?:,\s*\{[^}]*\})?\s*from\s*["']((?:node:)?[\w@/.-]+)["']/g;
  for (const match of source.matchAll(defaultImport)) {
    if (insideSpan(match.index, tokens.comments) || insideSpan(match.index, tokens.strings)) continue;
    namespace.set(match[1], normalizeSpecifier(match[2]));
  }

  const requireCall = /\b(?:const|let|var)\s+([\w$]+)\s*=\s*require\s*\(\s*["']((?:node:)?[\w@/.-]+)["']\s*\)/g;
  for (const match of source.matchAll(requireCall)) {
    if (insideSpan(match.index, tokens.comments) || insideSpan(match.index, tokens.strings)) continue;
    namespace.set(match[1], normalizeSpecifier(match[2]));
  }

  const requireDestructure = /\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\s*\(\s*["']((?:node:)?[\w@/.-]+)["']\s*\)/g;
  for (const match of source.matchAll(requireDestructure)) {
    if (insideSpan(match.index, tokens.comments) || insideSpan(match.index, tokens.strings)) continue;
    const specifier = normalizeSpecifier(match[2]);
    for (const part of match[1].split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const [imported, local] = trimmed.split(':');
      destructured.set((local ?? imported).trim(), { specifier, member: imported.trim() });
    }
  }

  return { namespace, named, destructured };
}

/** Collects `toolchain-guard-allow:` members by line. */
export function parseAllows(source) {
  const allows = new Map();
  const lines = source.split(/\r?\n/);
  lines.forEach((line, index) => {
    const match = ALLOW_DIRECTIVE.exec(line);
    if (!match) return;
    for (const member of match[1].split(',')) {
      const key = member.trim();
      // Reject prose: an exemption must name a member, not a sentence.
      if (!/^[\w.$]+$/.test(key)) continue;
      if (!allows.has(key)) allows.set(key, new Set());
      allows.get(key).add(index + 1);
    }
  });
  return allows;
}

/** A member is exempt only on its own directive line — not file-wide. */
function isAllowed(allows, member, line) {
  const lines = allows.get(member);
  if (!lines) return false;
  return lines.has(line) || lines.has(line - 1) || lines.has(line + 1);
}

/**
 * Checks one source file. Pure: no I/O, so the guard's own tests exercise the
 * same code path the CLI uses.
 */
export function checkSource({ file, source, baseline }) {
  const tokens = tokenize(source);
  const allows = parseAllows(source);
  const { namespace, named, destructured } = parseBindings(source, tokens);
  const violations = [];

  const floorModules = baseline.modules ?? {};
  const above = baseline.aboveFloor ?? {};
  const aboveSpecifiers = new Set(above.specifiers ?? []);
  const aboveMembers = above.members ?? {};
  const aboveGlobals = new Set(above.globals ?? []);
  const aboveGlobalMembers = above.globalMembers ?? {};

  const report = (member, offset, kind) => {
    const line = lineAt(source, offset);
    if (isAllowed(allows, member, line)) return;
    violations.push({ file, line, member, kind });
  };

  const isCode = (offset) =>
    !insideSpan(offset, tokens.comments) && !insideSpan(offset, tokens.strings);

  // 1. Specifier level: node:sqlite / node:sea / node:test/reporters.
  for (const match of source.matchAll(SPECIFIER_PATTERN)) {
    if (!isCode(match.index)) continue;
    const specifier = normalizeSpecifier(match[1]);
    if (aboveSpecifiers.has(specifier)) report(specifier, match.index, 'specifier');
  }

  // Resolve `import { promises as fs }` to the subpath namespace so member
  // access through the alias is still checked.
  const namespaceAliases = new Map(namespace);
  for (const [local, { specifier, member }] of named) {
    if (floorModules[`${specifier}/${member}`] !== undefined) {
      namespaceAliases.set(local, `${specifier}/${member}`);
    }
  }

  // 2. Named import of an added member, but only when the binding is used.
  for (const [local, { specifier, member }] of named) {
    const added = aboveMembers[specifier];
    if (!added || !added.includes(member)) continue;
    const usage = new RegExp(`\\b${escapeRegExp(local)}\\b`, 'g');
    for (const match of source.matchAll(usage)) {
      if (!isCode(match.index)) continue;
      report(member, match.index, 'import');
      break;
    }
  }

  // 3. Member access through a namespace alias.
  for (const [alias, specifier] of namespaceAliases) {
    const added = aboveMembers[specifier];
    if (!added?.length) continue;
    for (const member of added) {
      const pattern = new RegExp(`\\b${escapeRegExp(alias)}\\s*\\.\\s*${escapeRegExp(member)}\\b`, 'g');
      for (const match of source.matchAll(pattern)) {
        if (!isCode(match.index)) continue;
        report(member, match.index, 'member');
      }
    }
  }

  // 4. Destructured require of an added member.
  for (const [local, { specifier, member }] of destructured) {
    const added = aboveMembers[specifier];
    if (!added || !added.includes(member)) continue;
    const usage = new RegExp(`\\b${escapeRegExp(local)}\\b`, 'g');
    for (const match of source.matchAll(usage)) {
      if (!isCode(match.index)) continue;
      report(member, match.index, 'destructured');
      break;
    }
  }

  // 5. Globals and global statics added after the floor.
  for (const globalName of aboveGlobals) {
    const pattern = new RegExp(
      `\\bnew\\s+${escapeRegExp(globalName)}\\b|\\b${escapeRegExp(globalName)}\\s*\\.`,
      'g'
    );
    for (const match of source.matchAll(pattern)) {
      if (!isCode(match.index)) continue;
      report(globalName, match.index, 'global');
    }
  }
  for (const [globalName, members] of Object.entries(aboveGlobalMembers)) {
    for (const member of members) {
      const pattern = new RegExp(
        `\\b${escapeRegExp(globalName)}\\s*\\.\\s*${escapeRegExp(member)}\\b`,
        'g'
      );
      for (const match of source.matchAll(pattern)) {
        if (!isCode(match.index)) continue;
        report(`${globalName}.${member}`, match.index, 'global-member');
      }
    }
  }

  // `process.<added>` is reachable without an import.
  for (const member of aboveMembers.process ?? []) {
    const pattern = new RegExp(`\\bprocess\\s*\\.\\s*${escapeRegExp(member)}\\b`, 'g');
    for (const match of source.matchAll(pattern)) {
      if (!isCode(match.index)) continue;
      report(`process.${member}`, match.index, 'member');
    }
  }

  const seen = new Set();
  return violations
    .filter((violation) => {
      const key = `${violation.line}:${violation.member}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line || a.member.localeCompare(b.member));
}

export async function collectSourceFiles(root, { skip = SKIPPED_DIRECTORIES } = {}) {
  const out = [];
  const stats = await stat(root).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stats) return out;
  if (stats.isFile()) {
    if (SCANNED_EXTENSIONS.has(nodePath.extname(root))) out.push(root);
    return out;
  }

  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        if (skip.has(entry.name)) continue;
        await walk(nodePath.join(directory, entry.name));
      } else if (entry.isFile() && SCANNED_EXTENSIONS.has(nodePath.extname(entry.name))) {
        out.push(nodePath.join(directory, entry.name));
      }
    }
  }
  await walk(root);
  return out;
}

export async function loadBaseline(repoRoot) {
  return JSON.parse(await readFile(nodePath.join(repoRoot, BASELINE_FILE), 'utf8'));
}

export async function runGuard({ repoRoot, paths = [] } = {}) {
  const baseline = await loadBaseline(repoRoot);
  const targets = paths.length
    ? paths
    : ['packages', 'tools', 'scripts', 'test'].map((dir) => nodePath.join(repoRoot, dir));
  const files = [];
  for (const target of targets) files.push(...(await collectSourceFiles(target)));
  const violations = [];
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const violation of checkSource({ file, source, baseline })) {
      violations.push({ ...violation, file: nodePath.relative(repoRoot, violation.file) });
    }
  }
  return { files: files.length, violations, baseline };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1]);
if (isMain) {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json');
  const paths = argv.filter((arg) => !arg.startsWith('--')).map((arg) => nodePath.resolve(arg));
  const { files, violations, baseline } = await runGuard({ repoRoot, paths });

  if (asJson) {
    console.log(JSON.stringify({ files, violations, floor: baseline.floor }, null, 2));
  } else if (violations.length) {
    console.error(
      `[toolchain] Node ${baseline.floor.version} floor violated in ${violations.length} place(s):`
    );
    for (const violation of violations) {
      console.error(`  ${violation.file}:${violation.line}  ${violation.member}  (${violation.kind})`);
    }
    console.error(
      `\n[toolchain] ${violations.length} violation(s) across ${files} scanned file(s). See docs/development/toolchain-guard.md.`
    );
  } else {
    console.log(
      `[toolchain] OK: ${files} file(s) scanned, no API above the Node ${baseline.floor.version} floor.`
    );
  }
  process.exitCode = violations.length ? 1 : 0;
}
