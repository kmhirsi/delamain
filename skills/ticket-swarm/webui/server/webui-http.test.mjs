import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { guard, listenOn, ownHost } from './webui-http.mjs';
import { bindTrust, makeTrust } from './webui-trust.mjs';

const WEBUI = fileURLToPath(new URL('..', import.meta.url));
const PORT = 4321;
const LOCAL = `127.0.0.1:${PORT}`;
const REMOTE_HOST = 'pc.tail1.ts.net:8443';
const REMOTE = { origin: `https://${REMOTE_HOST}`, login: 'me@x' };

const plain = (headers) => ({
  headers: { 'content-type': 'application/json', ...headers },
  socket: { localPort: PORT },
});

const throughTunnel = (headers) => {
  const req = plain({ origin: REMOTE.origin, host: REMOTE_HOST, 'tailscale-user-login': REMOTE.login, ...headers });
  bindTrust(req, makeTrust({ port: PORT, remote: () => REMOTE }));
  return req;
};

const failing = (codes) => {
  const server = new EventEmitter();
  server.calls = 0;
  server.listen = (port, host, done) => {
    const code = codes[server.calls];
    server.calls += 1;
    queueMicrotask(() => (code ? server.emit('error', Object.assign(new Error(code), { code })) : done()));
  };
  return server;
};

void test('listenOn tries again when Windows has no socket buffer free (ENOBUFS), then listens', async () => {
  const server = failing(['ENOBUFS', 'ENOBUFS']);
  await listenOn(server, 0, '127.0.0.1', { waitMs: 1 });
  assert.equal(server.calls, 3);
  assert.equal(server.listenerCount('error'), 0);
});

void test('listenOn gives up on ENOBUFS after its tries', async () => {
  const server = failing(['ENOBUFS', 'ENOBUFS', 'ENOBUFS']);
  await assert.rejects(listenOn(server, 0, '127.0.0.1', { tries: 3, waitMs: 1 }), { code: 'ENOBUFS' });
  assert.equal(server.calls, 3);
});

void test('listenOn does not try again on any other error, such as a port in use', async () => {
  const server = failing(['EADDRINUSE']);
  await assert.rejects(listenOn(server, 0, '127.0.0.1', { waitMs: 1 }), { code: 'EADDRINUSE' });
  assert.equal(server.calls, 1);
});

void test('listenOn listens on a real port', async (t) => {
  const server = createServer();
  t.after(() => server.close());
  await listenOn(server, 0, '127.0.0.1');
  assert.ok(server.address().port > 0);
});

void test('a request with no bound trust gets the local trust of its own port', () => {
  guard(plain({ origin: `http://${LOCAL}`, host: LOCAL }));
  assert.equal(ownHost(plain({ host: LOCAL })), true);
  for (const origin of [undefined, 'null', 'http://127.0.0.1:1', `http://${LOCAL}.evil.example`, REMOTE.origin]) {
    assert.throws(() => guard(plain({ origin, host: LOCAL })), { status: 403 }, `origin ${origin}`);
  }
  for (const host of [undefined, '127.0.0.1:1', 'evil.example', REMOTE_HOST]) {
    assert.equal(ownHost(plain({ host })), false, `host ${host}`);
  }
});

void test('with a remote, the owner is accepted under the remote Host and under the local Host', () => {
  for (const host of [REMOTE_HOST, LOCAL]) {
    guard(throughTunnel({ host }));
    assert.equal(ownHost(throughTunnel({ host })), true, `host ${host}`);
  }
});

void test('with a remote, the local page is still accepted', () => {
  const req = plain({ origin: `http://${LOCAL}`, host: LOCAL });
  bindTrust(req, makeTrust({ port: PORT, remote: () => REMOTE }));
  guard(req);
  assert.equal(ownHost(req), true);
});

void test('with a remote, a foreign Origin gives 403 even with the right login', () => {
  const foreign = [
    undefined,
    'null',
    'https://evil.example',
    'https://pc.tail1.ts.net',
    'https://pc.tail1.ts.net:9443',
    'http://pc.tail1.ts.net:8443',
    'https://other.tail1.ts.net:8443',
    `${REMOTE.origin}.evil.example`,
  ];
  for (const origin of foreign) {
    for (const host of [REMOTE_HOST, LOCAL]) {
      assert.throws(() => guard(throughTunnel({ origin, host })), { status: 403 }, `origin ${origin}, host ${host}`);
    }
  }
});

void test('with a remote, a foreign Host is not the own host', () => {
  for (const host of [undefined, 'evil.example', 'pc.tail1.ts.net', 'pc.tail1.ts.net:9443', '127.0.0.1:1']) {
    assert.equal(ownHost(throughTunnel({ host })), false, `host ${host}`);
  }
});

void test('the guard still refuses a request that is not JSON, local or remote', () => {
  const type = { 'content-type': 'text/plain' };
  assert.throws(() => guard(plain({ origin: `http://${LOCAL}`, host: LOCAL, ...type })), { status: 415 });
  assert.throws(() => guard(throughTunnel(type)), { status: 415 });
});

void test('no module of the Web UI builds the origin of a check itself', () => {
  const found = readdirSync(WEBUI, { recursive: true })
    .filter((file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs') && path.basename(file) !== 'webui-trust.mjs')
    .filter((file) => {
      const source = readFileSync(path.join(WEBUI, file), 'utf8');
      return /(?<![.\w])guard\(\s*\w+\s*,/u.test(source) || /`http:\/\/[^`]*localPort/u.test(source);
    });
  assert.deepEqual(found, []);
});
