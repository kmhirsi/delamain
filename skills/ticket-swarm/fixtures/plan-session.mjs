// The plan session of the Web UI (SPEC 5.5) under test: the recorded stream lines of Claude, a fake Claude that
// plays them, and a real server whose plan turns run that fake.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdtempSync, promises } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { PLAN_TOOL } from '../mcp/plan-mcp.mjs';
import { startServer } from '../webui/server/webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, 'webui');
export const CLAUDE_SESSION = '5e5a1b2c-3333-4444-8555-666677778888';
export const IDEA = 'idea-marker: save the board layout per room';

/** A folder removed after the test. */
export function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(async () => {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

/** A copy of the Web UI fixture and a home, in folders named after `name`. */
export function places(t, name) {
  const root = tempDir(t, `webui-${name}-root-`);
  cpSync(FIXTURE, root, { recursive: true });
  return { root, home: tempDir(t, `webui-${name}-home-`) };
}

export const line = (value) => `${JSON.stringify(value)}\n`;
export const init = line({ type: 'system', subtype: 'init', session_id: CLAUDE_SESSION });
export const result = (extra = {}) =>
  line({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: CLAUDE_SESSION,
    total_cost_usd: 0.01,
    ...extra,
  });
export const asks = (input) =>
  line({
    type: 'assistant',
    session_id: CLAUDE_SESSION,
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'call-1', name: PLAN_TOOL, input }],
    },
  });

/** A child process that starts nothing: `call` records its stdin. */
function fakeChild(call) {
  const child = new EventEmitter();
  child.pid = process.pid;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.kill = () => true;
  child.stdin.on('data', (chunk) => {
    call.stdin += String(chunk);
  });
  return child;
}

/** Ends `child` with `output`, after `wait` resolves when there is one. */
function play(child, { wait, output }) {
  const finish = () => {
    child.stdout.end(output);
    child.stderr.end();
    setImmediate(() => {
      child.exitCode = 0;
      child.emit('exit', 0, null);
      child.emit('close', 0, null);
    });
  };
  if (wait) {
    void wait.then(finish);
  } else {
    setImmediate(finish);
  }
}

/**
 * A `spawn` that starts no process. Each plan turn plays the next recorded stream and records its call; once they
 * are played, it plays `rest`. A stream may be `{ wait, output }`: the turn ends after `wait` resolves.
 */
export function fakeClaude(streams, rest = '') {
  const calls = [];
  const queue = [...streams];
  const spawn = (command, argv, options = {}) => {
    const plan = Array.isArray(argv) && argv.includes('--mcp-config');
    const call = { command, argv, options, stdin: '' };
    const child = fakeChild(call);
    if (plan) {
      calls.push(call);
    }
    const next = plan ? (queue.shift() ?? rest) : '';
    play(child, typeof next === 'string' ? { wait: null, output: next } : next);
    return child;
  };
  return { calls, spawn };
}

/** An `exec` that runs nothing. */
const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

/** Calls `route` of the server at `url`: its status and its body, parsed when it is JSON. A turn that renders may take long under load. */
async function callOf(url, route, options) {
  const response = await fetch(`${url}${route}`, { ...options, signal: AbortSignal.timeout(60e3) });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

/** The real server on `places`, whose plan turns play `streams` and then `rest`; closed after the test. */
export async function planServer(t, { root, home }, streams, rest) {
  const claude = fakeClaude(streams, rest);
  const server = await startServer({ root, port: 0, exec, spawn: claude.spawn, home });
  let open = true;
  const close = () => {
    if (open) {
      open = false;
      server.close();
    }
  };
  t.after(close);
  await server.loaded?.();
  const url = server.url.replace(/\/$/u, '');
  const headers = { origin: url, 'content-type': 'application/json' };
  return {
    url,
    calls: claude.calls,
    close,
    get: async (route) => callOf(url, route, {}),
    post: async (route, body) => callOf(url, route, { method: 'POST', headers, body: JSON.stringify(body) }),
  };
}

/** The values after `flag` up to the next flag. */
export function valuesOf(argv, flag) {
  const at = argv.indexOf(flag);
  if (at === -1) {
    return [];
  }
  const after = argv.slice(at + 1);
  const end = after.findIndex((a) => a.startsWith('--'));
  return end === -1 ? after : after.slice(0, end);
}

/** A plan session started on `IDEA`, on a server named after `name` whose turns play `streams` and then `rest`. */
export async function startedPlan(t, name, streams, rest) {
  const where = places(t, name);
  const server = await planServer(t, where, streams, rest);
  const created = await server.post('/plan', { idea: IDEA });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  return { ...where, server, session: created.body };
}
