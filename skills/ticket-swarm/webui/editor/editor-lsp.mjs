import { spawn as nodeSpawn } from 'node:child_process';
import { stopped } from './editor-programs.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HEAD_END = '\r\n\r\n';
const START_MS = 30e3;
const ASK_MS = 15e3;
const PUSH_MS = 2500;
const SAID_MAX = 200;

export function framer(each) {
  let held = Buffer.alloc(0);
  return (chunk) => {
    held = Buffer.concat([held, chunk]);
    for (;;) {
      const at = held.indexOf(HEAD_END);
      const size = at === -1 ? null : /content-length: *(?<n>\d+)/iu.exec(held.subarray(0, at).toString('latin1'));
      if (at === -1) {
        return;
      }
      const from = at + HEAD_END.length;
      const until = from + Number(size?.groups.n ?? 0);
      if (held.length < until) {
        return;
      }
      const body = held.subarray(from, until).toString('utf8');
      held = held.subarray(until);
      if (body) {
        each(JSON.parse(body));
      }
    }
  };
}

export function framed(message) {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message });
  return `Content-Length: ${Buffer.byteLength(body)}${HEAD_END}${body}`;
}

const sameUri = (uri) => {
  try {
    const file = fileURLToPath(uri);
    return process.platform === 'win32' ? file.toLowerCase() : file;
  } catch {
    return uri;
  }
};

export const fileOfUri = (uri) => (String(uri).startsWith('file:') ? fileURLToPath(uri) : null);

const CAPABILITIES = {
  window: { workDoneProgress: true },
  general: { positionEncodings: ['utf-16'] },
  workspace: {
    configuration: true,
    workspaceFolders: true,
    workspaceEdit: { documentChanges: true },
    didChangeWatchedFiles: { dynamicRegistration: false },
  },
  textDocument: {
    synchronization: { didSave: true },
    diagnostic: {},
    publishDiagnostics: { tagSupport: { valueSet: [1, 2] }, codeDescriptionSupport: true },
    completion: {
      completionItem: {
        snippetSupport: true,
        documentationFormat: ['markdown', 'plaintext'],
        labelDetailsSupport: true,
        insertReplaceSupport: false,
        resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
      },
    },
    hover: { contentFormat: ['markdown', 'plaintext'] },
    signatureHelp: {
      signatureInformation: {
        documentationFormat: ['markdown', 'plaintext'],
        parameterInformation: { labelOffsetSupport: true },
        activeParameterSupport: true,
      },
    },
    definition: {},
    references: {},
    documentHighlight: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    rename: { prepareSupport: true },
    codeAction: {
      codeActionLiteralSupport: { codeActionKind: { valueSet: ['quickfix', 'refactor', 'source.fixAll'] } },
      isPreferredSupport: true,
      dataSupport: true,
      resolveSupport: { properties: ['edit'] },
    },
  },
};

const CAPABILITIES_HEARD = {
  ...CAPABILITIES,
  workspace: { ...CAPABILITIES.workspace, diagnostics: { refreshSupport: true } },
};

export function languageServer({
  cwd,
  command,
  args = [],
  env = process.env,
  settings = {},
  heard = null,
  spawn = nodeSpawn,
}) {
  const waiting = new Map();
  const open = new Map();
  const found = new Map();
  const pushed = new Map();
  let child = null;
  let last = 0;
  let able = null;
  let said = '';
  let ready = null;
  let ended = null;
  const atWork = new Set();

  const send = (message) => {
    if (child && !ended) {
      child.stdin.write(framed(message));
    }
  };

  const ask = (method, params, ms = ASK_MS) =>
    new Promise((resolve, reject) => {
      if (ended) {
        reject(ended);
        return;
      }
      last += 1;
      const id = last;
      const timer = setTimeout(() => {
        waiting.delete(id);
        send({ method: '$/cancelRequest', params: { id } });
        reject(new Error('The language server did not answer in time.'));
      }, ms);
      waiting.set(id, { resolve, reject, timer });
      send({ id, method, params });
    });

  const answers = {
    'workspace/configuration': ({ items = [] }) => items.map(({ section }) => settings[section] ?? null),
    'workspace/workspaceFolders': () => [{ uri: pathToFileURL(cwd).href, name: 'repo' }],
    'workspace/applyEdit': () => ({ applied: false }),
  };

  const take = (message) => {
    if (message.method && message.id !== undefined) {
      if (message.method === 'workspace/diagnostic/refresh') {
        heard?.(null);
      }
      send({ id: message.id, result: answers[message.method]?.(message.params ?? {}) ?? null });
      return;
    }
    if (message.method === '$/progress') {
      const { token, value } = message.params;
      if (value?.kind === 'begin') {
        atWork.add(token);
      } else if (value?.kind === 'end' && atWork.delete(token) && atWork.size === 0) {
        heard?.(null);
      }
      return;
    }
    if (message.method === 'textDocument/publishDiagnostics') {
      const key = sameUri(message.params.uri);
      found.set(key, message.params);
      if (pushed.has(key)) {
        pushed.get(key)(message.params);
      } else {
        heard?.(fileOfUri(message.params.uri));
      }
      return;
    }
    const call = waiting.get(message.id);
    if (call) {
      waiting.delete(message.id);
      clearTimeout(call.timer);
      if (message.error) {
        call.reject(new Error(message.error.message));
      } else {
        call.resolve(message.result ?? null);
      }
    }
  };

  const lose = (error) => {
    if (ended) {
      return;
    }
    ended = error;
    for (const { reject, timer } of waiting.values()) {
      clearTimeout(timer);
      reject(error);
    }
    waiting.clear();
  };

  const start = () => {
    ready ??= (async () => {
      child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      child.on('error', (error) => lose(new Error(`The language server did not start: ${error.message}`)));
      child.on('exit', () => {
        const first = said.split('\n').find((line) => line.trim());
        lose(new Error(first ? `It ended: ${first.trim().slice(0, SAID_MAX)}` : 'It ended at once.'));
      });
      child.stderr?.on('data', (chunk) => {
        said = able ? '' : `${said}${chunk}`.slice(0, 20 * SAID_MAX);
      });
      child.stdin.on('error', () => {});
      child.stdout.on('data', framer(take));
      const uri = pathToFileURL(cwd).href;
      const answer = await ask(
        'initialize',
        {
          processId: process.pid,
          clientInfo: { name: 'Delamain' },
          rootUri: uri,
          workspaceFolders: [{ uri, name: 'repo' }],
          capabilities: heard ? CAPABILITIES_HEARD : CAPABILITIES,
          initializationOptions: settings.start ?? {},
        },
        START_MS,
      );
      able = answer?.capabilities ?? {};
      send({ method: 'initialized', params: {} });
      const { start: _, ...now } = settings;
      if (Object.keys(now).length > 0) {
        send({ method: 'workspace/didChangeConfiguration', params: { settings: now } });
      }
      return able;
    })();
    return ready;
  };

  const sync = async (full, text, languageId) => {
    await start();
    const uri = pathToFileURL(full).href;
    const had = open.get(uri);
    if (!had) {
      open.set(uri, { version: 1, text });
      found.delete(sameUri(uri));
      send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId, version: 1, text } } });
    } else if (had.text !== text) {
      open.set(uri, { version: had.version + 1, text });
      found.delete(sameUri(uri));
      send({
        method: 'textDocument/didChange',
        params: { textDocument: { uri, version: had.version + 1 }, contentChanges: [{ text }] },
      });
    }
    return uri;
  };

  const shut = (full) => {
    const uri = pathToFileURL(full).href;
    if (open.delete(uri)) {
      send({ method: 'textDocument/didClose', params: { textDocument: { uri } } });
    }
  };

  const diagnostics = async (full, text, languageId) => {
    const uri = await sync(full, text, languageId);
    const key = sameUri(uri);
    if (able.diagnosticProvider) {
      const pulled = (await ask('textDocument/diagnostic', { textDocument: { uri } }))?.items ?? [];
      return [...pulled, ...(found.get(key)?.diagnostics ?? [])];
    }
    if (found.has(key)) {
      return found.get(key).diagnostics;
    }
    const { promise, resolve } = Promise.withResolvers();
    const timer = setTimeout(() => resolve({ diagnostics: [] }), PUSH_MS);
    pushed.set(key, resolve);
    const { diagnostics: items } = await promise;
    clearTimeout(timer);
    if (pushed.get(key) === resolve) {
      pushed.delete(key);
    }
    return items;
  };

  return {
    start,
    sync,
    shut,
    diagnostics,
    ask: async (method, params, ms) => {
      await start();
      return ask(method, params, ms);
    },
    able: () => able ?? {},
    reading: () => atWork.size > 0,
    isOpen: (full) => open.has(pathToFileURL(full).href),
    saved: (full, text) => {
      const uri = pathToFileURL(full).href;
      if (open.has(uri)) {
        send({ method: 'textDocument/didSave', params: { textDocument: { uri }, text } });
      }
    },
    told: (method, params) => send({ method, params }),
    ended: () => ended !== null,
    close: () => {
      lose(new Error('The language server was closed.'));
      return stopped(child);
    },
  };
}
