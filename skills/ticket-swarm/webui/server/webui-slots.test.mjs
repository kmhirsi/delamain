// The live swarm size of the Web UI: the request file, the `slots` command and the Apply request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  promises,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startServer } from './webui-server.mjs';
import { requestSlots } from '../../runner/commands/manual.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const SWARM = fileURLToPath(new URL('../../swarm.mjs', import.meta.url));

/** An environment with no GIT_* variable, so git works on the temporary repo (also inside a commit hook). */
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

const cleanups = new WeakMap();

/** Runs `fn` after test `t`, the last one first: the stream and the server end before the root goes. */
function defer(t, fn) {
  if (!cleanups.has(t)) {
    const stack = [];
    cleanups.set(t, stack);
    t.after(async () => {
      for await (const run of stack.toReversed()) {
        await run();
      }
    });
  }
  cleanups.get(t).push(fn);
}

/** A private copy of the fixture that is a repo with a board config. Run p200 is live; p100 is not. */
function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-slots-'));
  defer(t, async () => {
    await promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  cpSync(FIXTURE, root, { recursive: true });
  execFileSync('git', ['init', '--quiet'], { cwd: root, env: ENV });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = { repo: 'o/r', swarm: { slotsMax: 4 } };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  const file = (name) => path.join(root, '.claude', 'swarm', name);
  const alive = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 200' };
  writeFileSync(file('p200.alive'), JSON.stringify(alive));
  rmSync(file('p100.slots.json'), { force: true });
  return { root, file };
}

const request = (file, key) => JSON.parse(readFileSync(file(`${key}.slots.json`), 'utf8'));

/** The first value of `find` that is not undefined, within `ms`. */
async function within(ms, find, what) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile()) {
    const found = find();
    if (found !== undefined) {
      return found;
    }
    assert.ok(Date.now() < end, `${what}: not within ${ms} ms`);
    await sleep(20);
  }
}

/** A server with the real `swarm.mjs` commands. */
async function serve(t, root) {
  const server = await startServer({ root, port: 0 });
  defer(t, () => server.close());
  return server.url.replace(/\/$/u, '');
}

/** Apply of the page: POST the `slots` action. */
async function apply(url, key, k) {
  const response = await fetch(`${url}/action`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify({ key, action: 'slots', args: { k } }),
    signal: AbortSignal.timeout(90e3),
  });
  return { status: response.status, body: await response.json() };
}

/** The `slots` of each model that the event stream of run `key` sends. */
async function slotEvents(t, url, key) {
  const abort = new AbortController();
  defer(t, () => abort.abort());
  const response = await fetch(`${url}/events?key=${key}`, { signal: abort.signal });
  const seen = [];
  const read = async () => {
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
      const blocks = text.split('\n\n');
      text = blocks.pop();
      for (const block of blocks.filter((b) => b.startsWith('data:'))) {
        seen.push(JSON.parse(block.slice(5)).run?.slots);
      }
    }
  };
  // The abort at the end of the test ends the read with an error.
  void Promise.allSettled([read()]);
  return seen;
}

void test('requestSlots writes the request file of the run', (t) => {
  const { root, file } = repo(t);
  requestSlots(root, 'p200', 3);
  assert.deepEqual(request(file, 'p200'), { slots: 3 });
  requestSlots(root, 'p200', 1);
  assert.deepEqual(request(file, 'p200'), { slots: 1 });
  assert.equal(existsSync(file('p100.slots.json')), false);
});

void test('the slots command writes the same request file', (t) => {
  const { root, file } = repo(t);
  execFileSync(process.execPath, [SWARM, 'slots', 'p200', '3'], { cwd: root, env: ENV, stdio: 'pipe' });
  assert.deepEqual(request(file, 'p200'), { slots: 3 });
});

void test(
  'Apply writes the request file, and the stream shows pending, then the new count',
  { timeout: 180e3 },
  async (t) => {
    const { root, file } = repo(t);
    const url = await serve(t, root);
    const seen = await slotEvents(t, url, 'p200');
    const first = await within(90e3, () => seen[0], 'first event');
    assert.deepEqual(first, { now: 3, pending: null, max: 4 });
    // A live runner beats all the time: a slow machine never sees its heartbeat go stale.
    const beat = () => {
      const alive = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 200' };
      writeFileSync(file('p200.alive'), JSON.stringify(alive));
    };
    beat();
    const beating = setInterval(beat, 1000);
    defer(t, () => clearInterval(beating));
    const { status } = await apply(url, 'p200', 4);
    assert.equal(status, 202);
    await within(30e3, () => (existsSync(file('p200.slots.json')) ? true : undefined), 'the request file');
    await within(30e3, () => seen.find((s) => s.pending === 4 && s.now === 3), 'the pending state');
    // The runner takes the request: it removes the file and logs the new count.
    await sleep(700);
    rmSync(file('p200.slots.json'));
    appendFileSync(file('p200.log'), '11:50 slots now 4\n');
    await within(30e3, () => seen.find((s) => s.now === 4 && s.pending === null), 'the new count');
  },
);

void test('a refused Apply gives a message and writes no request file', { timeout: 180e3 }, async (t) => {
  const { root, file } = repo(t);
  const url = await serve(t, root);
  for await (const [key, k] of [
    ['p200', 0],
    ['p200', 5],
    ['p100', 2],
  ]) {
    const { status, body } = await apply(url, key, k);
    assert.ok(status >= 400 && status < 500, `${key} ${k}: status ${status}`);
    assert.ok(typeof body.error === 'string' && body.error, `${key} ${k}: no message`);
  }
  await sleep(500);
  assert.equal(existsSync(file('p200.slots.json')), false);
  assert.equal(existsSync(file('p100.slots.json')), false);
});

void test('the Web UI section of SKILL.md tells about the slot control and its request file', () => {
  const text = readFileSync(new URL('../../SKILL.md', import.meta.url), 'utf8').replaceAll('\r', '');
  const section = text.split(/^(?=#{2,3} )/mu).find((s) => /^#{2,3} .*\bWeb UI\b/u.test(s));
  assert.ok(section, 'no Web UI heading');
  assert.match(section, /swarm\.mjs slots/u);
});
