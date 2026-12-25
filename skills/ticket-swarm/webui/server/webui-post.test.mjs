import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startServer } from './webui-server.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));

function fixtureCopy(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-post-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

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

function heldAnswer() {
  const waiting = [];
  const answer = async () =>
    new Promise((resolve) => {
      waiting.push(() => resolve({ code: 0, out: '' }));
    });
  const release = () => {
    for (const done of waiting.splice(0)) {
      done();
    }
  };
  return { answer, release };
}

const drainOnlySucceeds = async (argv) => {
  await sleep(0);
  return { code: argv[0] === 'drain' ? 0 : 3, out: '' };
};

const printing = (out) => async () => {
  await sleep(0);
  return { code: 0, out };
};

const isOutput = (block) => /^event: ?action$/mu.test(block) && block.includes('drain-output-marker');

async function actionServer(t, answer = printing('done')) {
  const root = fixtureCopy(t);
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = { repo: 'o/r', swarm: { slotsMax: 4 } };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  const alive = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 200' };
  for (const key of ['p100', 'p200']) {
    writeFileSync(path.join(root, '.claude', 'swarm', `${key}.alive`), JSON.stringify(alive));
  }
  const calls = [];
  const exec = async (argv) => {
    calls.push(argv);
    return answer(argv);
  };
  const server = await startServer({ root, port: 0, exec });
  t.after(() => server.close());
  const url = server.url.replace(/\/$/u, '');
  return { root, url, calls };
}

async function post(url, body, headers = {}) {
  const all = { origin: url, 'content-type': 'application/json', ...headers };
  const response = await fetch(`${url}/action`, {
    method: 'POST',
    headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)),
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(10e3),
  });
  return response.status;
}

function logLines(root, key) {
  const file = path.join(root, '.claude', 'swarm', `${key}.actions.jsonl`);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  return text.split('\n').filter(Boolean);
}

const accepted = (status) => status >= 200 && status < 300;
const rejected = (status) => status >= 400 && status < 500;
const DRAIN = { key: 'p200', action: 'drain', args: {} };

void test('POST /action runs the argv of each action', { timeout: 30e3 }, async (t) => {
  const { url, calls } = await actionServer(t);
  const cases = [
    ['retry', { n: 202, model: 'opus' }, ['retry', 'p200', '202', '--model', 'tier3']],
    ['slots', { k: 3 }, ['slots', 'p200', '3']],
    ['drain', {}, ['drain', 'p200']],
    ['catchup', { note: 'a; b && c' }, ['catchup', '200', '--note', 'a; b && c']],
    ['gc', { dry: true }, ['gc', '--dry']],
    ['debug', { n: 201, prompt: '$(rm -rf .)' }, ['debug', 'p200', '201', '--prompt', '$(rm -rf .)']],
  ];
  for await (const [i, [action, args, argv]] of cases.entries()) {
    const status = await post(url, { key: 'p200', action, args });
    assert.ok(accepted(status), `${action}: status ${status}`);
    await within(5000, () => calls[i], `exec of ${action}`);
    assert.deepEqual(calls[i], argv);
  }
  assert.equal(calls.length, cases.length);
});

void test('POST /action refuses bad input and runs nothing', { timeout: 30e3 }, async (t) => {
  const { url, calls, root } = await actionServer(t);
  const bad = [
    { key: 'p200', action: 'run', args: {} },
    { key: 'p200', action: 'retry', args: { n: 999 } },
    { key: 'p200', action: 'retry', args: { n: 101 } },
    { key: 'p200', action: 'retry', args: { n: 202, model: 'gpt' } },
    { key: 'p200', action: 'slots', args: { k: 0 } },
    { key: 'p200', action: 'slots', args: { k: 5 } },
    { key: 'p200', action: 'debug', args: { n: 201, prompt: 'x', effort: 'max' } },
    { key: 'p999', action: 'drain', args: {} },
    { key: '../p200', action: 'drain', args: {} },
    'not json',
    'null',
  ];
  for await (const body of bad) {
    const status = await post(url, body);
    assert.ok(rejected(status), `${JSON.stringify(body)}: status ${status}`);
  }
  await sleep(100);
  assert.deepEqual(calls, []);
  assert.deepEqual(logLines(root, 'p200'), []);
});

void test('POST /action refuses a cross-origin or non-JSON request', { timeout: 30e3 }, async (t) => {
  const { url, calls } = await actionServer(t);
  const bad = [
    { origin: 'http://evil.example' },
    { origin: 'http://127.0.0.1:1' },
    { origin: `${url}.evil.example` },
    { origin: 'null' },
    { origin: undefined },
    { 'content-type': 'text/plain' },
    { 'content-type': 'application/x-www-form-urlencoded' },
  ];
  for await (const headers of bad) {
    const status = await post(url, DRAIN, headers);
    assert.ok(rejected(status), `${JSON.stringify(headers)}: status ${status}`);
  }
  await sleep(100);
  assert.deepEqual(calls, []);
});

void test('POST /refresh refuses a cross-origin request', { timeout: 30e3 }, async (t) => {
  const { url } = await actionServer(t);
  for await (const origin of ['http://evil.example', 'http://127.0.0.1:1', 'https://pc.tail1.ts.net:8443']) {
    const response = await fetch(`${url}/refresh`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(10e3),
    });
    assert.equal(response.status, 403, origin);
  }
});

void test('POST /action refuses a second action of one kind while one runs', { timeout: 30e3 }, async (t) => {
  const { answer, release } = heldAnswer();
  const { url, calls } = await actionServer(t, answer);
  t.after(release);
  const first = post(url, DRAIN);
  await within(5000, () => calls[0], 'first exec');
  const second = await post(url, DRAIN);
  assert.ok(rejected(second), `second drain: status ${second}`);
  assert.equal(calls.length, 1);
  const kind = post(url, { key: 'p200', action: 'slots', args: { k: 2 } });
  await within(5000, () => calls[1], 'exec of another kind');
  const run = post(url, { key: 'p100', action: 'drain', args: {} });
  await within(5000, () => calls[2], 'exec in another run');
  release();
  for (const status of await Promise.all([first, kind, run])) {
    assert.ok(accepted(status), `status ${status}`);
  }
  await sleep(100);
  const again = post(url, DRAIN);
  await within(5000, () => calls[3], 'exec after the first one ended');
  release();
  assert.ok(accepted(await again));
});

void test('a second change of a limit waits for the first one, and is not refused', { timeout: 30e3 }, async (t) => {
  const { answer, release } = heldAnswer();
  const { url, calls } = await actionServer(t, answer);
  t.after(release);
  const slots = (k) => post(url, { key: 'p200', action: 'slots', args: { k } });
  assert.ok(accepted(await slots(2)));
  const second = slots(3);
  await sleep(100);
  assert.equal(calls.length, 1);
  release();

  assert.ok(accepted(await second));
  assert.deepEqual(
    calls.map((argv) => argv.at(-1)),
    ['2', '3'],
  );
});

void test('each action is logged with its time and exit code', { timeout: 30e3 }, async (t) => {
  const { url, root } = await actionServer(t, drainOnlySucceeds);
  const start = Date.now();
  await post(url, DRAIN);
  await within(5000, () => logLines(root, 'p200')[0], 'first log line');
  await post(url, { key: 'p200', action: 'slots', args: { k: 2 } });
  await within(5000, () => logLines(root, 'p200')[1], 'second log line');
  const lines = logLines(root, 'p200');
  assert.equal(lines.length, 2);
  const expected = [
    ['drain', 0],
    ['slots', 3],
  ];
  for (const [i, [action, code]] of expected.entries()) {
    const entry = JSON.parse(lines[i]);
    assert.match(lines[i], new RegExp(action, 'u'));
    assert.ok(Object.values(entry).includes(code), `no exit code ${code}: ${lines[i]}`);
    const timed = Object.values(entry).some((v) => typeof v === 'string' && Date.parse(v) >= start - 1000);
    assert.ok(timed, `no time: ${lines[i]}`);
  }
});

void test('the output of an action reaches /events as an action event', { timeout: 30e3 }, async (t) => {
  const { url } = await actionServer(t, printing('drain-output-marker'));
  const abort = new AbortController();
  t.after(() => abort.abort());
  const response = await fetch(`${url}/events?key=p200`, { signal: abort.signal });
  let text = '';
  const read = async () => {
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
    }
  };
  void Promise.allSettled([read()]);
  await within(5000, () => text || undefined, 'first event');
  await post(url, DRAIN);
  const blocks = () => text.replaceAll('\r\n', '\n').split('\n\n');
  await within(5000, () => blocks().find((block) => isOutput(block)), 'the action event');
});
