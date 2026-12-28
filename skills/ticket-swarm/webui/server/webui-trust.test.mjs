import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bindTrust, isRemote, localPage, makeTrust, remoteRefusal, trustOf } from './webui-trust.mjs';
import { guard, ownHost } from './webui-http.mjs';
import { startServer } from './webui-server.mjs';

const PORT = 4321;
const LOCAL = `127.0.0.1:${PORT}`;
const REMOTE = { origin: 'https://pc.tail1.ts.net:8443', login: 'me@x' };

const REMOTE_HOST = new URL(REMOTE.origin).host;
const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const READS = ['/', '/v2/shell/shell.mjs', '/events', '/repos'];
const DRAIN = JSON.stringify({ key: 'p200', action: 'drain', args: {} });

const request = (headers) => ({
  headers: { 'content-type': 'application/json', ...headers },
  socket: { localPort: PORT },
});

void test('trustOf gives the trust that is bound to the request, and only to that request', () => {
  const trust = makeTrust({ port: PORT, remote: () => REMOTE });
  const bound = request({ host: LOCAL });
  const plain = request({ host: LOCAL });
  bindTrust(bound, trust);
  assert.equal(trustOf(bound), trust);
  assert.notEqual(trustOf(plain), trust);
});

void test('turning Remote control off or on counts from the next request', () => {
  let now = REMOTE;
  const trust = makeTrust({ port: PORT, remote: () => now });
  const ask = () => {
    const req = request({ origin: REMOTE.origin, host: 'pc.tail1.ts.net:8443', 'tailscale-user-login': 'me@x' });
    bindTrust(req, trust);
    return req;
  };
  guard(ask());
  assert.equal(ownHost(ask()), true);
  now = null;
  assert.throws(() => guard(ask()), { status: 403 });
  assert.equal(ownHost(ask()), false);
  now = REMOTE;
  guard(ask());
  assert.equal(ownHost(ask()), true);
});

void test('a trust with no remote takes the local page only', () => {
  const trust = makeTrust({ port: PORT });
  const local = request({ origin: `http://${LOCAL}`, host: LOCAL });
  const remote = request({ origin: REMOTE.origin, host: 'pc.tail1.ts.net:8443', 'tailscale-user-login': 'me@x' });
  bindTrust(local, trust);
  bindTrust(remote, trust);
  guard(local);
  assert.equal(ownHost(local), true);
  assert.throws(() => guard(remote), { status: 403 });
  assert.equal(ownHost(remote), false);
});

void test('webui-trust.mjs imports nothing from webui-http.mjs', () => {
  const source = readFileSync(new URL('./webui-trust.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /(?:from|import)\s*\(?\s*['"][^'"]*webui-http\.mjs['"]/u);
});

const boundTo = (remote, headers) => {
  const req = request(headers);
  bindTrust(req, makeTrust({ port: PORT, remote: () => remote }));
  return req;
};

void test('isRemote is false for the local page, with and without an Origin', () => {
  for (const remote of [null, REMOTE]) {
    assert.equal(isRemote(boundTo(remote, { host: LOCAL })), false);
    assert.equal(isRemote(boundTo(remote, { host: LOCAL, origin: `http://${LOCAL}` })), false);
    assert.equal(remoteRefusal(boundTo(remote, { host: LOCAL })), null);
  }
});

void test('isRemote is true for a foreign Host, a foreign Origin or any header of a proxy', () => {
  const away = [
    { host: REMOTE_HOST },
    { host: 'evil.example' },
    { host: LOCAL, origin: REMOTE.origin },
    { host: LOCAL, origin: 'https://evil.example' },
    { host: LOCAL, 'tailscale-user-login': REMOTE.login },
    { host: LOCAL, 'x-forwarded-for': '100.64.0.2' },
    { host: LOCAL, 'x-forwarded-host': REMOTE_HOST },
  ];
  for (const remote of [null, REMOTE]) {
    for (const headers of away) {
      assert.equal(isRemote(boundTo(remote, headers)), true, JSON.stringify(headers));
    }
  }
});

void test('remoteRefusal lets the owner in without regard to case, and gives a reason to anyone else', () => {
  const asked = (login) => boundTo(REMOTE, { host: REMOTE_HOST, ...(login && { 'tailscale-user-login': login }) });
  for (const login of ['me@x', 'ME@X', 'Me@x']) {
    assert.equal(remoteRefusal(asked(login)), null, login);
  }
  for (const login of [undefined, 'other@x', 'me@x.example', 'me@x, other@x']) {
    const reason = remoteRefusal(asked(login));
    assert.equal(typeof reason, 'string', `login ${login}`);
    assert.notEqual(reason, '');
  }
  const upper = { ...REMOTE, login: 'ME@X' };
  assert.equal(remoteRefusal(boundTo(upper, { host: REMOTE_HOST, 'tailscale-user-login': 'me@x' })), null);
});

async function webui(t, options) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-trust-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  cpSync(FIXTURE, root, { recursive: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = { repo: 'o/r', swarm: { slotsMax: 4 } };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  const alive = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 200' };
  writeFileSync(path.join(root, '.claude', 'swarm', 'p200.alive'), JSON.stringify(alive));
  const calls = [];
  const exec = async (argv) => {
    calls.push(argv);
    return Promise.resolve({ code: 0, out: '' });
  };
  const server = await startServer({ root, port: 0, exec, kill: () => {}, home: root, ...options });
  t.after(() => server.close());
  const { port, host } = new URL(server.url);
  const ask = async (target, headers = {}, { method = 'GET', body } = {}) =>
    new Promise((resolve, reject) => {
      const all = { host, ...(body && { 'content-type': 'application/json' }), ...headers };
      const req = httpRequest({ host: '127.0.0.1', port, path: target, method, headers: all }, (res) => {
        resolve(res.statusCode);
        res.destroy();
      });
      req.setTimeout(10e3, () => req.destroy(new Error(`${method} ${target}: no answer`)));
      req.on('error', reject);
      req.end(body);
    });
  const drain = async (headers) => ask('/action', headers, { method: 'POST', body: DRAIN });
  const drains = () => calls.filter(([name]) => name === 'drain').length;
  return { ask, drain, drains, local: `http://${host}` };
}

async function refusedEverywhere({ ask, drain, drains }, headers) {
  const before = drains();
  const what = JSON.stringify(headers);
  for await (const target of READS) {
    assert.equal(await ask(target, headers), 403, `GET ${target} ${what}`);
  }
  assert.equal(await drain(headers), 403, `POST /action ${what}`);
  assert.equal(drains(), before, `nothing runs for ${what}`);
}

async function servedEverywhere({ ask, drain, drains }, headers, origin) {
  const before = drains();
  const what = JSON.stringify(headers);
  for await (const target of READS) {
    assert.equal(await ask(target, headers), 200, `GET ${target} ${what}`);
  }
  const status = await drain({ ...headers, origin });
  assert.ok(status >= 200 && status < 300, `POST /action ${what} gives ${status}`);
  assert.equal(drains(), before + 1, `the action runs for ${what}`);
}

void test('the server takes the login of the owner in any case', { timeout: 60e3 }, async (t) => {
  const page = await webui(t, { remoteTrust: () => REMOTE });
  for await (const login of ['me@x', 'ME@X']) {
    const headers = { host: REMOTE_HOST, 'x-forwarded-for': '100.64.0.2', 'tailscale-user-login': login };
    await servedEverywhere(page, headers, REMOTE.origin);
  }
});

void test('the server refuses another login or none on every kind of route', { timeout: 60e3 }, async (t) => {
  const page = await webui(t, { remoteTrust: () => REMOTE });
  const strangers = [
    { host: REMOTE_HOST, origin: REMOTE.origin },
    { host: REMOTE_HOST, origin: REMOTE.origin, 'tailscale-user-login': 'other@x' },
    { host: REMOTE_HOST, origin: REMOTE.origin, 'tailscale-user-login': '' },
    { origin: page.local, 'tailscale-user-login': 'other@x' },
    { origin: page.local, 'x-forwarded-for': '100.64.0.2' },
    { origin: page.local, 'x-forwarded-host': REMOTE_HOST },
  ];
  for await (const headers of strangers) {
    await refusedEverywhere(page, headers);
  }
});

void test('the server refuses a foreign Host with no login, remote on or off', { timeout: 60e3 }, async (t) => {
  for await (const remote of [REMOTE, null]) {
    const page = await webui(t, { remoteTrust: () => remote });
    await refusedEverywhere(page, { host: 'evil.example' });
    await refusedEverywhere(page, { host: 'evil.example', origin: page.local });
  }
});

void test('with remote off, any header of a proxy is refused and the PC is served', { timeout: 60e3 }, async (t) => {
  for await (const options of [{}, { remoteTrust: () => null }]) {
    const page = await webui(t, options);
    const proxied = [
      { 'x-forwarded-for': '127.0.0.1' },
      { 'x-forwarded-host': REMOTE_HOST },
      { 'tailscale-user-login': REMOTE.login },
    ];
    for await (const headers of proxied) {
      await refusedEverywhere(page, { origin: page.local, ...headers });
    }
    await servedEverywhere(page, {}, page.local);
  }
});

void test('the refusal comes before any other answer of the server', { timeout: 60e3 }, async (t) => {
  const { ask } = await webui(t, { remoteTrust: () => REMOTE });
  const stranger = { host: REMOTE_HOST, 'tailscale-user-login': 'other@x' };
  assert.equal(await ask('/no-such-file', stranger), 403);
  assert.equal(await ask('/', stranger, { method: 'DELETE' }), 403);
  assert.equal(await ask('/action', stranger, { method: 'POST', body: 'not json' }), 403);
  assert.equal(await ask('/refresh', stranger, { method: 'POST', body: '{}' }), 403);
});

void test('a running server follows remoteTrust from the next request', { timeout: 60e3 }, async (t) => {
  let now = null;
  const { ask } = await webui(t, { remoteTrust: () => now });
  const owner = { host: REMOTE_HOST, 'tailscale-user-login': REMOTE.login };
  assert.equal(await ask('/', owner), 403);
  now = REMOTE;
  assert.equal(await ask('/', owner), 200);
  assert.equal(await ask('/'), 200);
  now = null;
  assert.equal(await ask('/', owner), 403);
  assert.equal(await ask('/'), 200);
});

void test('a page opened on localhost goes to 127.0.0.1, and nothing else does', async (t) => {
  const page = { method: 'GET', url: '/?key=p1' };
  const headers = { host: `localhost:${PORT}`, accept: 'text/html,*/*' };
  const from = (more = {}, over = {}) => localPage({ ...request({ ...headers, ...more }), ...page, ...over });
  assert.equal(from(), `http://${LOCAL}/?key=p1`);
  assert.equal(from({ accept: '*/*' }), null);
  assert.equal(from({ host: LOCAL }), null);
  assert.equal(from({ host: `localhost.evil.com:${PORT}` }), null);
  assert.equal(from({ 'x-forwarded-host': 'pc.ts.net' }), null);
  assert.equal(from({}, { method: 'POST' }), null);
  assert.equal(from({}, { url: 'http://evil.com/' }), null);
  const { ask, local } = await webui(t);
  const host = `localhost:${new URL(local).port}`;
  assert.equal(await ask('/', { host, accept: 'text/html' }), 302);
  assert.equal(await ask('/events', { host }), 403);
});
