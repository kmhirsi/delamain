import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { bindTrust, makeTrust } from '../server/webui-trust.mjs';
import { pairing, reachRefusal, socketRefusal, terminalSettings } from './terminal-access.mjs';

const PORT = 4321;
const LOCAL = `127.0.0.1:${PORT}`;
const AWAY = { origin: 'https://pc.tail1.ts.net:8443', login: 'me@x' };
const env = {};

function setUp(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'terminal-access-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const pairs = pairing({ home, port: PORT });
  pairs.ready();
  const code = () => readFileSync(pairs.codeFile, 'utf8').trim();
  return { home, pairs, code, settings: terminalSettings(home) };
}

function request(headers, remote = null) {
  const req = { headers, socket: { localPort: PORT } };
  bindTrust(req, makeTrust({ port: PORT, remote: () => remote }));
  return req;
}

const local = (key, more = {}) => ({
  host: LOCAL,
  origin: `http://${LOCAL}`,
  'sec-websocket-protocol': `delamain-terminal, key.${key}`,
  ...more,
});
const phone = (key, more = {}) => ({
  host: new URL(AWAY.origin).host,
  origin: AWAY.origin,
  'tailscale-user-login': AWAY.login,
  'x-forwarded-for': '100.64.0.9',
  'sec-websocket-protocol': `delamain-terminal, key.${key}`,
  ...more,
});

test('the page of this server with a key of this home gets a terminal', (t) => {
  const { pairs, settings, code } = setUp(t);
  const key = pairs.pair(code(), 'Chrome');
  assert.equal(socketRefusal(request(local(key)), { settings, pairs, env }), null);
});

test('a foreign origin, no origin, a foreign host and a rebound name are refused even with a key', (t) => {
  const { pairs, settings, code } = setUp(t);
  const key = pairs.pair(code(), 'Chrome');
  const wrong = [
    { origin: 'https://evil.example' },
    { origin: undefined },
    { origin: 'null' },
    { origin: `http://localhost:${PORT}` },
    { origin: 'http://127.0.0.1:9999' },
    { host: 'evil.example' },
    { host: `rebound.example:${PORT}`, origin: `http://rebound.example:${PORT}` },
  ];
  for (const headers of wrong) {
    const [status] = socketRefusal(request(local(key, headers)), { settings, pairs, env });
    assert.equal(status, 403, JSON.stringify(headers));
  }
});

test('the right page without a known key is refused', (t) => {
  const { pairs, settings } = setUp(t);
  for (const headers of [
    local('0'.repeat(64)),
    local('short'),
    local('', { 'sec-websocket-protocol': 'delamain-terminal' }),
    local('', { 'sec-websocket-protocol': undefined }),
  ]) {
    assert.equal(socketRefusal(request(headers), { settings, pairs, env })[0], 401);
  }
});

test('a phone is refused until the owner allows it, and then still needs Remote control, the login and a key', (t) => {
  const { pairs, settings, code } = setUp(t);
  const key = pairs.pair(code(), 'Safari');
  const ask = (headers, remote = AWAY) => socketRefusal(request(headers, remote), { settings, pairs, env });
  assert.match(ask(phone(key))[1], /off for other devices/u);
  settings.change({ remote: true });
  assert.equal(ask(phone(key)), null);
  assert.equal(ask(phone(key), null)[0], 403);
  assert.equal(ask(phone(key, { 'tailscale-user-login': 'you@x' }))[0], 403);
  assert.equal(ask(phone(key, { 'tailscale-user-login': undefined }))[0], 403);
  assert.equal(ask(phone(key, { origin: 'https://evil.example' }))[0], 403);
  assert.equal(ask(phone('1'.repeat(64)))[0], 401);
});

test('a local request that came through a proxy counts as remote', (t) => {
  const { pairs, settings, code } = setUp(t);
  const key = pairs.pair(code(), 'Chrome');
  const req = request(local(key, { 'x-forwarded-for': '10.0.0.2' }));
  assert.equal(socketRefusal(req, { settings, pairs, env })[0], 403);
});

test('the owner can turn the terminal off, in the settings or for one start', (t) => {
  const { settings } = setUp(t);
  const req = request({ host: LOCAL });
  assert.equal(reachRefusal(req, { settings, env }), null);
  assert.equal(reachRefusal(req, { settings, env: { DELAMAIN_TERMINAL: 'off' } })[0], 403);
  settings.change({ on: false });
  assert.deepEqual(reachRefusal(req, { settings, env }), [403, 'The terminal is off.']);
});

test('a code works once, and five wrong ones make a new code', (t) => {
  const { pairs, code } = setUp(t);
  const first = code();
  assert.match(first, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/u);
  const key = pairs.pair(first.toLowerCase().replace('-', ' '), 'Chrome');
  assert.equal(pairs.knows(key), true);
  assert.throws(() => pairs.pair(first, 'Chrome'), { status: 401 });
  const second = code();
  assert.notEqual(second, first);
  for (let n = 0; n < 4; n += 1) {
    assert.throws(() => pairs.pair('AAAA-AAAA', 'Chrome'), { status: 401 });
  }
  assert.notEqual(code(), second);
  assert.throws(() => pairs.pair(second, 'Chrome'), { status: 401 });
});

test('the code of the link that Delamain opens works once and for five minutes', (t) => {
  const { home } = setUp(t);
  let now = 1000;
  const pairs = pairing({ home, port: PORT, now: () => now });
  const link = pairs.link();
  assert.equal(pairs.knows(pairs.pair(link, 'Chrome')), true);
  assert.throws(() => pairs.pair(link, 'Chrome'), { status: 401 });
  const late = pairs.link();
  now += 5 * 60e3 + 1;
  assert.throws(() => pairs.pair(late, 'Chrome'), { status: 401 });
});

test('no key is written on the disk, and forgetting the browsers ends them all', (t) => {
  const { home, pairs, code } = setUp(t);
  const key = pairs.pair(code(), 'Chrome');
  assert.equal(readFileSync(path.join(home, '.claude/swarm/terminal/browsers.json'), 'utf8').includes(key), false);
  pairs.forget();
  assert.equal(pairs.knows(key), false);
});

test('a setting with a wrong name or value is refused and changes nothing', (t) => {
  const { settings } = setUp(t);
  const before = settings.read();
  for (const change of [
    { size: 400 },
    { remote: 'yes' },
    { __proto__: null, other: 1 },
    { profile: '../x y' },
    {},
    null,
  ]) {
    assert.throws(() => settings.change(change), { status: 400 });
  }
  assert.deepEqual(settings.read(), before);
  assert.equal(before.remote, false);
});
