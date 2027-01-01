import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMessages, pushTo } from './webui-server.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

const clientsOn = (...keys) => new Set(keys.map((key) => ({ key, sent: '' })));

test('clients on one key share one build and one serialization', () => {
  const calls = [];
  const model = { runs: [], webui: { parent: null } };
  const build = (key) => {
    calls.push(key);
    return model;
  };
  const real = JSON.stringify;
  let stringified = 0;
  JSON.stringify = (value, ...rest) => {
    if (value === model) {
      stringified += 1;
    }
    return real(value, ...rest);
  };
  let messages;
  try {
    messages = buildMessages(clientsOn('a', 'a', 'a'), build);
  } finally {
    JSON.stringify = real;
  }
  assert.deepEqual(calls, ['a']);
  assert.equal(stringified, 1);
  assert.equal(messages.size, 1);
  assert.equal(messages.get('a'), real(model));
});

test('clients on different keys each get their own message', () => {
  const calls = [];
  const build = (key) => {
    calls.push(key);
    return { key };
  };
  const messages = buildMessages(clientsOn('a', 'b', 'a', null), build);
  assert.equal(calls.length, 3);
  assert.deepEqual(new Set(calls), new Set(['a', 'b', null]));
  assert.equal(messages.get('a'), JSON.stringify({ key: 'a' }));
  assert.equal(messages.get('b'), JSON.stringify({ key: 'b' }));
  assert.equal(messages.get(null), JSON.stringify({ key: null }));
});

const never = () => assert.fail('build must not run');

test('no clients builds nothing', () => {
  assert.equal(buildMessages(new Set(), never).size, 0);
});

test('a new client with an empty sent gets a message to write at once', () => {
  const [client] = clientsOn('a');
  const messages = buildMessages([client], (key) => ({ key }));
  assert.notEqual(messages.get(client.key), client.sent);
});

void test('a scene with a recorded clock renders at that time through the push path', async (t) => {
  const { cpSync, mkdtempSync, readFileSync, writeFileSync, utimesSync, readdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { startServer } = await import('./webui-server.mjs');
  const root = mkdtempSync(path.join(tmpdir(), 'webui-push-'));
  t.after(() => removeLater(root));
  cpSync(path.join(import.meta.dirname, '../..', 'fixtures', 'webui'), root, { recursive: true });
  const NOW = new Date('2026-11-20T12:00:00.000Z');
  const file = path.join(root, 'webui-data.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), now: NOW.toISOString() }));
  const dir = path.join(root, '.claude', 'swarm');
  const recent = new Date(NOW.getTime() - 5000);
  for (const name of readdirSync(dir).filter((n) => n.startsWith('p200'))) {
    utimesSync(path.join(dir, name), recent, recent);
  }
  const server = await startServer({
    root,
    port: 0,
    exec: async () => ({ code: 0, out: '' }),
    spawn: () => assert.fail('no process starts'),
    kill: () => assert.fail('no process ends'),
    home: root,
  });
  t.after(() => server.close());
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10e3);
  let model = null;
  try {
    const response = await fetch(`${server.url.replace(/\/$/u, '')}/events`, { signal: abort.signal });
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
      const blocks = text.split('\n\n');
      text = blocks.pop();
      model = blocks.filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)))[0] ?? null;
      if (model) {
        break;
      }
    }
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
  assert.ok(model, 'the stream gave a model');
  const run = model.runs.find((r) => r.key === 'p200');
  assert.ok(run, 'the scene run is there');
  assert.equal(run.live, true, 'the recorded pid counts as running, at the recorded time');
  assert.equal(run.old, false, 'a run changed 5 s before the recorded time is not old');
});

void test('every open stream gets a beat each 15 s', async (t) => {
  const { cpSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { startServer } = await import('./webui-server.mjs');
  const root = mkdtempSync(path.join(tmpdir(), 'webui-beat-'));
  t.after(() => removeLater(root));
  cpSync(path.join(import.meta.dirname, '../..', 'fixtures', 'webui'), root, { recursive: true });
  t.mock.timers.enable({ apis: ['setInterval'] });
  const server = await startServer({ root, port: 0, exec: async () => ({ code: 0, out: '' }), home: root });
  t.after(() => server.close());
  const response = await fetch(`${server.url}events`, { signal: AbortSignal.timeout(20e3) });
  const beats = async (text = '') => {
    if (text.includes('event: beat\ndata: {}\n\n')) {
      return true;
    }
    const { value, done } = await reader.read();
    return done ? false : beats(text + new TextDecoder().decode(value));
  };
  const reader = response.body.getReader();
  await reader.read();
  t.mock.timers.tick(15e3);
  assert.equal(await beats(), true);
  await reader.cancel();
});

const locked = () => {
  throw new Error('EPERM: operation not permitted');
};

test('a push that cannot read a file leaves the server up, and the next one goes out', (t) => {
  const said = t.mock.method(console, 'error', () => {});
  const sent = [];
  const send = (client, texts) => sent.push(texts.get(client.key));
  pushTo(clientsOn('a'), { build: locked, send });
  assert.deepEqual(sent, []);
  assert.match(said.mock.calls[0].arguments[0], /EPERM/u);
  pushTo(clientsOn('a'), { build: (key) => ({ key }), send });
  assert.deepEqual(sent, ['{"key":"a"}']);
});
