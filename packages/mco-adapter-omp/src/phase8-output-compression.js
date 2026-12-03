/**
 * Phase 8 — command-aware compression of two additional formats.
 *
 * **Why only these two.** The core already carries a format-aware test-log
 * path. A build log is the same shape: a successful process whose noise is
 * progress chatter, and whose diagnostics are already protected by the core's
 * `log` strategy (classes `build-progress`, `install-chatter`, `progress`,
 * `blank`). A git status is not a log at all, so no core compressor claims it;
 * the one safe loss here is the `(use "git …")` hint block, which repeats in
 * every human-readable status and names no file and no state.
 *
 * **What is never lost.**
 *
 * - The two gates refuse a wrong shape before any strategy runs: an
 *   invocation that is not that tool (`cat build.log`, `echo`, `git log`),
 *   unknown format, `isError`, non-zero `details.trace.status`, native
 *   truncation, failure/diagnostic lines, install warnings, or a task that
 *   asks for the complete output. The answer is then the host's own bytes.
 * - Inside a build log the core keeps every line it cannot classify as noise,
 *   so errors, warnings, `file:line` references and code frames survive
 *   verbatim, and each elided run is replaced by one named marker.
 * - A git status loses only its hint lines. Every path, every section header
 *   and every state is copied byte-identically; the header marker says how
 *   many hint lines were removed and that no original was kept.
 *
 * **No store.** The build path uses one explicit `mco-original-unavailable`
 * token, the git path states `store=none` in its header, so no `StoreRef` is
 * minted and no restore turn is required.
 *
 * **No growth.** A candidate that is not strictly smaller than the original
 * is refused, and the host result stands.
 *
 * @module @mco/adapter-omp/phase8-output-compression
 */

import { LOG_SUMMARY_MARKER, createLogBuildStrategy } from '@mco/core';

import { createOmpSafePatchProducer } from './tk11-safe-mode.js';

/** The core's own summary prefix; the build path reuses the core strategy. */
export const BUILD_LOG_MARKER = LOG_SUMMARY_MARKER;

/**
 * The no-store notice. `reason` names the strategy in one word; the core's
 * own marker above already carries the omitted-line count and classes. The
 * verbose v1 phrase of the test-log path stays untouched: the historical
 * local-beta release path reproduces it verbatim.
 */
export const BUILD_LOG_ORIGINAL_MARKER =
  '[mco-original-unavailable:v1 reason=build store=none]';

/** The git-status header. `store=none` states the missing restore path. */
export const GIT_STATUS_MARKER = '[mco-git-status-summary:v1';

// The gate admits only `details.trace.status === 0`, so the observed code is
// the constant below; `source` named a field the reader cannot act on.
const PROCESS_EXIT_MARKER = '[mco-process-exit:v1 code=0]';

const LOG_STRATEGY = createLogBuildStrategy();

/**
 * A request for the **complete** output is a task that needs every line. The
 * pattern is narrow on purpose: "report the warnings" or "did the build pass"
 * is not such a request, and a false positive here only costs bytes.
 */
const DETAIL_REQUEST =
  /\b(?:full|complete|entire|raw|verbatim|unchanged|exact|all)\s+(?:build\s+|git\s+|status\s+|install\s+|compiler\s+)?(?:log|output|status|text|list|lines|warnings?|diagnostics?)\b|\b(?:unver(?:a|\u00e4)ndert|vollst(?:a|\u00e4)ndig(?:e|es|en)?\s+(?:ausgabe|log|status|protokoll))\b/i;

/** Builds that print a success banner in a closed, recognisable shape. */
const BUILD_SUCCESS = Object.freeze([
  /^ {4}Finished `[^`\n]+` profile/m, // cargo
  /^BUILD SUCCESSFUL in /m, // gradle
  /^\[INFO\] BUILD SUCCESS\b/m, // maven
  /^Build succeeded\.?$/m, // dotnet / msbuild
  /^\s*\d+ Warning\(s\)\s*$/m, // msbuild summary (with warnings)
  /^webpack \d+\.\S+ compiled successfully/m,
  /^\[\s*\d+%\] Built target /m, // cmake / make
  /^Successfully built \S+/m, // python build / docker
]);

/**
 * Failure and diagnostic shapes. The core protects most of them line by line;
 * this list is the **gate**, and a build that prints one is not compressed at
 * all, because the answer of a failed build is its untrimmed evidence.
 */
const BUILD_FAILURE = Object.freeze([
  /^error(?:\[|:)/m,
  /^error TS\d+:/m,
  /^npm ERR!/m,
  /^make(?:\[\d+\])?: \*\*\*/m,
  /\bError \d+\b/,
  /^FAIL(?:ED)?\b/m,
  /^BUILD FAILED\b/m,
  /^Build FAILED\b/m,
  /could not compile/m,
  /^Traceback \(most recent call last\):/m,
  /^panic: /m,
]);

/** Warnings that the core would classify as install chatter and elide. */
const INSTALL_WARNING = /\bnpm (?:WARN|warn)\b|\bdeprecated\b|found \d+ vulnerabilit/i;

/** The human-readable `git status` head, never the porcelain form. */
const GIT_STATUS_HEAD = /^(?:On branch |HEAD detached (?:at|from) )/;
const GIT_STATUS_SECTION =
  /^(?:Changes to be committed:|Changes not staged for commit:|Untracked files:|Unmerged paths:|No commits yet|You have unmerged paths)/m;
const GIT_HINT_LINE = /^ {2}\(use "[^"]+"[^\n]*\)\r?$/;

/**
 * The commands whose own output may be a **build log**.
 *
 * The format is not the evidence: `cat build.log`, `echo`, or a heredoc can
 * print a byte-identical cargo transcript without a build having run. Only
 * the invocation the `bash` call actually made is that evidence, and it
 * arrives as `event.input.command`.
 *
 * `SUBCOMMAND_TOOLS` need a building subcommand (`cargo build`, `go build`);
 * their bare name is a version/help banner, and `cargo test` belongs to the
 * test-log path. The package managers need a build script (`npm run build`,
 * `pnpm build`); `install` and `ci` only emit chatter. Everything else is a
 * direct builder.
 *
 * `cd <dir> && …` is stripped first: navigation is not the work.
 */
const BUILD_TOOLS = new Set([
  'ant', 'bazel', 'cargo', 'cmake', 'docker', 'dotnet', 'esbuild', 'gmake',
  'go', 'gradle', 'gradlew', 'make', 'mvn', 'mvnw', 'msbuild', 'ninja',
  'rollup', 'rustc', 'sbt', 'swift', 'tsc', 'vite', 'webpack', 'xcodebuild',
]);
const SUBCOMMAND_TOOLS = new Set(['bazel', 'cargo', 'docker', 'dotnet', 'go']);
const BUILD_SUBCOMMAND = new Set([
  'build', 'bundle', 'check', 'compile', 'dist', 'generate', 'install', 'pack',
]);
const PACKAGE_MANAGERS = new Set(['bun', 'deno', 'npm', 'npx', 'pnpm', 'yarn']);
const BUILD_SCRIPT = /(?:^|:)(?:build|bundle|compile)(?::|$|-)/;
const CD_PREFIX = /^cd\s+[^\s&;|]+\s*(?:&&|;)\s*/;

function commandWords(event) {
  const input = ownData(event, 'input');
  const command = ownData(input, 'command');
  if (typeof command !== 'string') return null;
  let rest = command.trim();
  for (let match = CD_PREFIX.exec(rest); match !== null; match = CD_PREFIX.exec(rest)) {
    rest = rest.slice(match[0].length);
  }
  const words = rest.split(/[\s;&|]+/).filter((word) => word.length > 0)
    .map((word) => word.replace(/^['"]|['"]$/g, ''));
  return words.length === 0 ? null : words;
}

function toolWord(words) {
  return (words[0] ?? '').toLowerCase().replace(/^.*[\\/]/, '');
}

/** Whether the bash call itself invoked a build. */
function isBuildCommand(words) {
  if (words === null) return false;
  const tool = toolWord(words);
  if (PACKAGE_MANAGERS.has(tool)) {
    // Only a build script. A bare `install` produces chatter, not a build
    // banner, and is not a build the success gate can speak for.
    // `pnpm build` / `yarn build` are script shorthands; npm has none.
    if ((tool === 'pnpm' || tool === 'yarn') && BUILD_SCRIPT.test(words[1] ?? '')) return true;
    if (words[1] !== 'run' && words[1] !== 'run-script') return false;
    return BUILD_SCRIPT.test(words[2] ?? '');
  }

  if (!BUILD_TOOLS.has(tool)) return false;
  if (SUBCOMMAND_TOOLS.has(tool)) return BUILD_SUBCOMMAND.has(words[1] ?? '');
  return true;
}

/** Whether the bash call itself invoked `git status`. */
function isGitStatusCommand(words) {
  return words !== null && toolWord(words) === 'git' && words.includes('status');
}

function ownData(object, key) {
  const descriptor = object !== null && typeof object === 'object'
    ? Object.getOwnPropertyDescriptor(object, key)
    : undefined;
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

/** The single text block of a result, or `null` for any other shape. */
function resultText(event) {
  const blocks = ownData(event, 'content');
  if (!Array.isArray(blocks) || blocks.length !== 1) return null;
  const block = blocks[0];
  if (ownData(block, 'type') !== 'text') return null;
  const text = ownData(block, 'text');
  return typeof text === 'string' ? text : null;
}

function eligible(event) {
  const details = ownData(event, 'details');
  const trace = ownData(details, 'trace');
  return ownData(event, 'toolName') === 'bash'
    && ownData(event, 'isError') === false
    // A native truncation already removed bytes: the elided range stays the
    // host's, and a second, unrecoverable loss on top of it is not offered.
    && ownData(ownData(details, 'meta'), 'truncation') === undefined
    && ownData(trace, 'status') === 0;
}

/**
 * Whether a successful build log may be compressed. `false` means the host's
 * bytes stand — the conservative answer for every ambiguous case.
 *
 * `words` is the parsed command of the `bash` call; the caller passes it when
 * it needs the same parse for the build step.
 */
export function isCompressibleBuildLog(event, prompt, text, words = commandWords(event)) {
  try {
    if (!eligible(event) || typeof text !== 'string' || text.length === 0) return false;
    if (!isBuildCommand(words)) return false;
    if (typeof prompt !== 'string' || prompt.trim().length === 0) return false;
    if (DETAIL_REQUEST.test(prompt)) return false;
    if (!BUILD_SUCCESS.some((pattern) => pattern.test(text))) return false;
    if (BUILD_FAILURE.some((pattern) => pattern.test(text))) return false;
    if (INSTALL_WARNING.test(text)) return false;
    if (text.includes(BUILD_LOG_MARKER)) return false;
    return true;
  } catch {
    return false;
  }
}

/** Builds the model-facing build-log candidate, or `null` to pass through. */
export function buildBuildLogCompression(event, prompt) {
  try {
    const original = resultText(event);
    const words = commandWords(event);
    if (!isCompressibleBuildLog(event, prompt, original, words)) return null;
    const originalBytes = Buffer.byteLength(original, 'utf8');
    const compressed = LOG_STRATEGY.compress({
      text: original,
      byteLength: originalBytes,
      storeRef: null,
      storeRefToken: BUILD_LOG_ORIGINAL_MARKER,
      toolHint: 'bash',
    });
    if (compressed?.kind !== 'ok' || compressed.reversibility !== 'R'
        || typeof compressed.text !== 'string') return null;

    const candidate = `${compressed.text}${compressed.text.endsWith('\n') ? '' : '\n'}`
      + `${PROCESS_EXIT_MARKER}\n`;
    if (!candidate.startsWith(BUILD_LOG_MARKER)
        || candidate.includes('[mco-ref:')
        || Buffer.byteLength(candidate, 'utf8') >= originalBytes) return null;
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Removes the `(use "git …")` hint lines from a human-readable git status.
 *
 * **Every other byte is copied.** The text is split on `\n` and joined on
 * `\n`, so no other line changes; the removed lines are exactly the hint
 * shape, which carries no path and no state.
 *
 * @param {string} text
 * @returns {string | null} the candidate, or `null` when nothing is removed or
 *   the candidate would not be smaller
 */
export function compressGitStatusText(text) {
  try {
    if (typeof text !== 'string' || !GIT_STATUS_HEAD.test(text)
        || !GIT_STATUS_SECTION.test(text)) return null;
    const lines = text.split('\n');
    const kept = [];
    let omitted = 0;
    for (const line of lines) {
      if (GIT_HINT_LINE.test(line)) {
        omitted += 1;
        continue;
      }
      kept.push(line);
    }
    if (omitted === 0) return null;
    const candidate = `${GIT_STATUS_MARKER} hints-omitted=${omitted} store=none]\n${kept.join('\n')}`;
    if (Buffer.byteLength(candidate, 'utf8') >= Buffer.byteLength(text, 'utf8')) return null;
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Whether a git status may be compressed.
 *
 * The candidate is the answer: the gate and the build step are one pass, so
 * the status is parsed once per result.
 */
export function isCompressibleGitStatus(event, prompt) {
  return buildGitStatusCompression(event, prompt) !== null;
}

export function buildGitStatusCompression(event, prompt) {
  try {
    if (!eligible(event) || !isGitStatusCommand(commandWords(event))) return null;
    if (typeof prompt !== 'string' || prompt.trim().length === 0) return null;
    if (DETAIL_REQUEST.test(prompt)) return null;
    const text = resultText(event);
    if (text === null || text.includes(GIT_STATUS_MARKER)) return null;
    return compressGitStatusText(text);
  } catch {
    return null;
  }
}

/**
 * Installs one independent result strategy: prompt capture, the fail-closed
 * gate, and the existing safe-patch producer. Nothing switches on at
 * construction; the configuration's own boolean is the only opt-in.
 */
function installResultStrategy(api, options, marker, build) {
  const inert = Object.freeze({
    active: false,
    transform: () => undefined,
    snapshot: () => Object.freeze({
      observed: 0,
      compressed: 0,
      passed: 0,
      patchRejected: 0,
      originalBytes: 0,
      transmittedBytes: 0,
    }),
  });
  if (options.enabled !== true || typeof api?.on !== 'function') return inert;

  const patcher = createOmpSafePatchProducer({ supportedSummaries: [marker] });
  let prompt = null;
  const counters = {
    observed: 0, compressed: 0, passed: 0, patchRejected: 0,
    originalBytes: 0, transmittedBytes: 0,
  };
  const resetCounters = () => {
    counters.observed = 0;
    counters.compressed = 0;
    counters.passed = 0;
    counters.patchRejected = 0;
    counters.originalBytes = 0;
    counters.transmittedBytes = 0;
  };

  api.on('before_agent_start', (event) => {
    prompt = ownData(event, 'prompt');
    return undefined;
  });
  api.on('tool_result', (event) => {
    counters.observed += 1;
    const candidate = build(event, prompt);
    if (candidate === null) {
      counters.passed += 1;
      return undefined;
    }
    const patch = patcher.transform(event, candidate);
    if (patch === undefined) {
      counters.patchRejected += 1;
      counters.passed += 1;
      return undefined;
    }
    counters.compressed += 1;
    counters.originalBytes += Buffer.byteLength(event.content[0].text);
    counters.transmittedBytes += Buffer.byteLength(patch.content[0].text);
    return patch;
  });
  // A switch or branch starts a different session in the same process, so the
  // counts would otherwise be attributed to the wrong session record.
  for (const event of ['session_switch', 'session_branch']) {
    api.on(event, () => {
      prompt = null;
      resetCounters();
      return undefined;
    });
  }
  api.on('session_shutdown', () => {
    prompt = null;
    return undefined;
  });

  return Object.freeze({
    active: true,
    transform(event, taskPrompt = prompt) {
      const candidate = build(event, taskPrompt);
      return candidate === null ? undefined : patcher.transform(event, candidate);
    },
    snapshot: () => Object.freeze({ ...counters }),
  });
}

/** The successful-build strategy; off unless its own key enables it. */
export function installBuildLogCompression(api, options = {}) {
  return installResultStrategy(api, options, BUILD_LOG_MARKER, buildBuildLogCompression);
}

/** The git-status strategy; off unless its own key enables it. */
export function installGitStatusCompression(api, options = {}) {
  return installResultStrategy(api, options, GIT_STATUS_MARKER, buildGitStatusCompression);
}
