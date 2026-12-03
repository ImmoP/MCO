/**
 * TK-13 native fixture — a **test-only** Pi extension.
 *
 * It registers the faux (offline) provider, drives one `bash` tool call
 * whose output is a compressible log, calls the registered restore tool with
 * the reference the adapter published, and prints what it observed. It
 * exists only to prove that the real `@mco/adapter-pi` extension works
 * inside the installed Pi 0.85.1.
 */
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider } from '@earendil-works/pi-ai';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as mcoPiModule from '../packages/mco-adapter-pi/src/index.js';
import { isObjectRecord } from './tk13-pi-native-guards.js';

/**
 * The parts of Pi's extension API this fixture touches. Pi's own types are
 * not imported here so the fixture stays loadable by the installed Pi 0.85.1
 * without a build step; the boundary is therefore described structurally.
 */
interface FixtureExtensionApi {
  registerProvider(name: string, provider: unknown): void;
  getAllTools(): Array<{ name: string }>;
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

interface FixtureSessionManager {
  getSessionId(): string;
  getHeader?(): unknown;
}

interface FixtureMessage {
  role: string;
  content: unknown;
}

type ExtensionFactory = (api: FixtureExtensionApi, options?: { storeDirectory?: string }) => {
  readonly registered: boolean;
  readonly admitted: boolean;
  readonly opened: boolean;
  readonly purged: boolean;
  readonly released: boolean;
  readonly sessionId: string | null;
  readonly agentKind: string | null;
  readonly code: string | null;
};

/**
 * Pi loads the extension through jiti, whose CommonJS interop may hand the
 * module namespace over either as the namespace itself or wrapped in
 * `default`. Both shapes are accepted; anything else is a hard error.
 */
function extensionFactoryOf(module: unknown): ExtensionFactory {
  if (!isObjectRecord(module)) {
    throw new TypeError('the TK-13 native fixture cannot read the MCO adapter module');
  }
  const candidate = module.default;
  if (typeof candidate === 'function') {
    return candidate as ExtensionFactory;
  }
  if (isObjectRecord(candidate) && typeof candidate.default === 'function') {
    return candidate.default as ExtensionFactory;
  }
  throw new TypeError('the TK-13 native fixture cannot find the MCO adapter factory');
}

function isExtensionApi(value: unknown): value is FixtureExtensionApi {
  if (!isObjectRecord(value)) return false;
  return typeof value.registerProvider === 'function'
    && typeof value.getAllTools === 'function'
    && typeof value.on === 'function';
}

function sessionManagerOf(ctx: unknown): FixtureSessionManager | null {
  if (!isObjectRecord(ctx)) return null;
  const manager = ctx.sessionManager;
  if (!isObjectRecord(manager)) return null;
  if (typeof manager.getSessionId !== 'function') return null;
  return manager as unknown as FixtureSessionManager;
}

function sessionIdOf(ctx: unknown): string {
  const manager = sessionManagerOf(ctx);
  if (manager === null) return '';
  const id = manager.getSessionId();
  return typeof id === 'string' ? id : '';
}

function headerOf(ctx: unknown): unknown {
  const manager = sessionManagerOf(ctx);
  if (manager === null || typeof manager.getHeader !== 'function') return null;
  return manager.getHeader();
}

function fieldOf(source: unknown, key: string): unknown {
  if (!isObjectRecord(source)) return undefined;
  return key in source ? source[key] : undefined;
}

function firstTextOf(content: unknown): string | null {
  if (!Array.isArray(content) || content.length === 0) return null;
  const first = content[0];
  if (!isObjectRecord(first)) return null;
  const text = first.text;
  return typeof text === 'string' ? text : null;
}

/** Every text block of a message, concatenated. */
function textsOf(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  const texts: string[] = [];
  for (const block of content) {
    if (!isObjectRecord(block)) continue;
    const text = block.text;
    if (typeof text === 'string') texts.push(text);
  }
  return texts;
}

/** The restore reference inside a conversation, if the adapter published one. */
function referenceInMessages(messages: unknown): string | null {
  if (!Array.isArray(messages)) return null;
  for (const message of messages) {
    if (!isObjectRecord(message)) continue;
    const role = message.role;
    if (role !== 'toolResult' && role !== 'tool') continue;
    for (const text of textsOf(message.content)) {
      const match = text.match(/\[mco-ref:[^\]\r\n]+\]/);
      if (match !== null) return match[0];
    }
  }
  return null;
}

/**
 * Reads every stored original of one store directory.
 *
 * The file backend writes one JSON envelope per record: the original bytes
 * are base64 in `content`, and `format` says whether they are text or raw
 * bytes. The journal record (`kind: "store-journal"`) is not an original.
 */
async function readStoredOriginals(directory: string | undefined): Promise<string[]> {
  if (directory === undefined) return [];
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return [];
  }
  const texts: string[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    let envelope: unknown;
    try {
      envelope = JSON.parse(await readFile(join(directory, name), 'utf8'));
    } catch {
      // A corrupt or non-JSON file is not evidence for anything.
      continue;
    }
    if (!isObjectRecord(envelope)) continue;
    if (envelope.kind === 'store-journal') continue;
    const content = envelope.content;
    if (typeof content !== 'string') continue;
    texts.push(Buffer.from(content, 'base64').toString('utf8'));
  }
  return texts;
}

const BASH_COMMAND = 'node -e "for(let i=0;i<52;i++){console.log(\'PASS test/module-\'+i+\'.test.js\');console.log(\'    \\u2713 handles the empty case\');}"';
export default function tk13NativeFixture(pi: unknown) {
  if (!isExtensionApi(pi)) {
    throw new TypeError('the TK-13 native fixture needs a Pi ExtensionAPI');
  }
  const api = pi;

  const faux = registerFauxProvider({
    api: 'faux',
    provider: 'tk13faux',
    models: [{ id: 'tk13-1', name: 'TK13 Faux' }],
  });
  faux.setResponses([
    fauxAssistantMessage([
      fauxToolCall('bash', { command: BASH_COMMAND }, { id: 'call_tk13_native_0001' }),
    ]),
    // The second turn reads the **mutated** tool result out of the
    // conversation and calls the registered restore tool with its
    // reference. This is the native restore path: the model calls the tool
    // Pi actually registered.
    (context) => {
      const reference = referenceInMessages(context.messages);
      if (reference === null) return fauxAssistantMessage('no reference found');
      return fauxAssistantMessage([
        fauxToolCall('mco_restore_original', { reference }, { id: 'call_tk13_native_0002' }),
      ]);
    },
    fauxAssistantMessage('done'),
  ]);
  api.registerProvider('tk13faux', {
    api: faux.api,
    baseUrl: 'http://127.0.0.1:0',
    apiKey: 'faux',
    models: faux.models.map((model) => ({
      id: model.id,
      name: model.name,
      api: faux.api,
      provider: 'tk13faux',
      baseUrl: 'http://127.0.0.1:0',
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 100000,
      maxTokens: 4096,
    })),
  });

  const report = extensionFactoryOf(mcoPiModule)(api, {
    storeDirectory: process.env.MCO_TK13_PI_STORE_DIR,
    storePreference: 'files',
  });

  api.on('tool_result', async (event: unknown) => {
    console.log('TK13_TOOL_RESULT ' + JSON.stringify({
      toolName: fieldOf(event, 'toolName'),
      content: fieldOf(event, 'content'),
      details: fieldOf(event, 'details') ?? null,
      usage: fieldOf(event, 'usage') ?? null,
    }));
  });

  api.on('tool_result', async (event: unknown) => {
    if (fieldOf(event, 'toolName') !== 'mco_restore_original') return;
    const restored = firstTextOf(fieldOf(event, 'content'));
    const stored = await readStoredOriginals(process.env.MCO_TK13_PI_STORE_DIR);
    console.log('TK13_RESTORE ' + JSON.stringify({
      isError: fieldOf(event, 'isError') ?? false,
      restoredLength: restored?.length ?? null,
      storedCount: stored.length,
      matchesStored: stored.some((entry) => entry === restored),
    }));
  });

  api.on('session_start', async (_event: unknown, ctx: unknown) => {
    console.log('TK13_SESSION ' + JSON.stringify({
      sessionId: sessionIdOf(ctx),
      header: headerOf(ctx),
      tools: api.getAllTools().map((tool) => tool.name),
    }));
  });

  api.on('session_shutdown', async () => {
    console.log('TK13_REPORT ' + JSON.stringify({
      registered: report.registered,
      admitted: report.admitted,
      opened: report.opened,
      purged: report.purged,
      released: report.released,
      sessionId: report.sessionId,
      agentKind: report.agentKind,
      code: report.code,
    }));
  });
}
