import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bindTrust, makeTrust, trustOf } from './webui-trust.mjs';
import { guard, ownHost } from './webui-http.mjs';

const PORT = 4321;
const LOCAL = `127.0.0.1:${PORT}`;
const REMOTE = { origin: 'https://pc.tail1.ts.net:8443', login: 'me@x' };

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
