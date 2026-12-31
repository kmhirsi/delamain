import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { bindTrust, makeTrust } from '../server/webui-trust.mjs';
import { terminalRoutes, vendorFiles } from './terminal-routes.mjs';
import { rawRequest } from '../../fixtures/raw-request.mjs';
import { SHELL, standInPty } from '../../fixtures/terminal-stand-in.mjs';

const AWAY = { origin: 'https://pc.tail1.ts.net', login: 'me@x' };

const trust = () => AWAY;

async function serve(t, { pty = standInPty() } = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'terminal-routes-'));
  let routes = null;
  const server = createServer((req, res) => {
    bindTrust(req, makeTrust({ port: req.socket.localPort, remote: trust }));
    if (!routes.http({ req, res, url: new URL(req.url, 'http://127.0.0.1') })) {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  routes = terminalRoutes({ root: home, home, port, trust, env: {}, pty, profiles: async () => [SHELL] });
  server.on('upgrade', routes.upgrade);
  t.after(async () => {
    routes.close();
    server.closeAllConnections();
    server.close();
    await rm(home, { recursive: true, force: true });
  });
  return { home, port, pty, routes, origin: `http://127.0.0.1:${port}` };
}

const send = ({ port, origin }, { method = 'POST', to = '/terminal/pair', headers = {}, body = '{}' }) =>
  new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        port,
        host: '127.0.0.1',
        path: to,
        method,
        headers: { origin, 'content-type': 'application/json', ...headers },
      },
      async (res) => {
        let text = '';
        for await (const part of res) {
          text += part;
        }
        resolve({ status: res.statusCode, ...JSON.parse(text || '{}') });
      },
    );
    req.on('error', reject);
    req.end(method === 'GET' ? undefined : body);
  });

const knock = ({ port, origin }, { key, headers = {}, to = '/terminal/socket' }) =>
  new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${to}`, ['delamain-terminal', ...(key ? [`key.${key}`] : [])], {
      headers: { origin, ...headers },
    });
    socket.heard = [];
    socket.on('message', (data) => socket.heard.push(JSON.parse(data.toString())));
    socket.on('open', () => resolve({ status: 101, socket }));
    socket.on('unexpected-response', (req, res) => {
      res.resume();
      resolve({ status: res.statusCode });
    });
    socket.on('error', () => null);
  });

const pairUp = async (at) => (await send(at, { body: JSON.stringify({ code: at.routes.link() }) })).key;

async function until(find) {
  for await (const wait of Array.from({ length: 300 }, () => 10)) {
    const found = find();
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  throw new Error('It did not come.');
}

test('the socket refuses a foreign origin, a client with no key, and a phone, and takes a paired page', async (t) => {
  const at = await serve(t);
  const key = await pairUp(at);
  assert.equal((await knock(at, { key, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await knock(at, { key, headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await knock(at, {})).status, 401);
  assert.equal((await knock(at, { key: '0'.repeat(64) })).status, 401);
  assert.equal((await knock(at, { key, to: '/events' })).status, 404);
  const phone = { host: 'pc.tail1.ts.net', origin: AWAY.origin, 'tailscale-user-login': AWAY.login };
  assert.equal((await knock(at, { key, headers: phone })).status, 403);
  assert.equal(at.pty.made.length, 0);
  assert.equal((await knock(at, { key })).status, 101);
});

test('a socket address that cannot be read is refused, and the server lives on', async (t) => {
  const at = await serve(t);
  const headers = { Connection: 'Upgrade', Upgrade: 'websocket' };
  assert.equal(await rawRequest(at.port, '//', headers), 404);
  const key = await pairUp(at);
  assert.equal((await knock(at, { key })).status, 101);
});

test('a foreign page can neither pair nor turn the terminal on', async (t) => {
  const at = await serve(t);
  const body = JSON.stringify({ code: at.routes.link() });
  const foreign = { origin: 'https://evil.example' };
  assert.equal((await send(at, { body, headers: foreign })).status, 403);
  assert.equal((await send(at, { body, headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await send(at, { to: '/terminal/on', headers: foreign })).status, 403);
  assert.match((await send(at, { body })).key, /^[0-9a-f]{64}$/u);
});

test('the status names the file with the code on this PC only', async (t) => {
  const at = await serve(t);
  const status = await send(at, { method: 'GET', to: '/terminal' });
  assert.equal(status.open, true);
  assert.match(readFileSync(status.codeFile, 'utf8'), /^\w{4}-\w{4}\n$/u);
  const phone = { host: 'pc.tail1.ts.net', origin: AWAY.origin, 'tailscale-user-login': AWAY.login };
  const away = await send(at, { method: 'GET', to: '/terminal', headers: phone });
  assert.equal(away.open, false);
  assert.equal(away.codeFile, null);
});

test('the status says when the terminal part is missing', async (t) => {
  const there = await serve(t);
  assert.equal((await send(there, { method: 'GET', to: '/terminal' })).missing, null);
  const at = await serve(t, { pty: null });
  assert.match((await send(at, { method: 'GET', to: '/terminal' })).missing, /not installed for this system/u);
});

test('an agent is asked for by its name, and starts in the repo folder; no other word starts a thing', async (t) => {
  const at = await serve(t);
  const { socket } = await knock(at, { key: await pairUp(at) });
  const open = (more) => socket.send(JSON.stringify({ t: 'open', ...more }));
  const words = ['claude --help', 'dir', 'constructor', '', ['claude', 'dir'], 7];
  for (const agent of words) {
    open({ agent });
  }
  await until(() => socket.heard.filter((one) => one.t === 'error').length === words.length);
  assert.equal(at.pty.made.length, 0);
  open({ ask: 1 });
  const { terminal } = await until(() => socket.heard.find((one) => one.t === 'opened'));
  const [first] = at.pty.made;
  mkdirSync(path.join(at.home, 'deep'));
  first.mark(`P;${path.join(at.home, 'deep')}`);
  first.mark('A');
  first.mark('B');
  await until(() => socket.heard.some((one) => one.t === 'state' && one.terminal.cwd.endsWith('deep')));
  open({ ask: 2, agent: 'antigravity', beside: terminal.id, first: 'dir', command: 'dir' });
  await until(() => at.pty.made.length === 2);
  const [, agy] = at.pty.made;
  assert.equal(agy.options.cwd, at.home);
  agy.mark('A');
  agy.mark('B');
  await until(() => agy.written.length > 0);
  assert.deepEqual(agy.written, ['agy\r']);
  assert.deepEqual(first.written, []);
});

test('a terminal lives on when its page goes, and the next page gets its screen', async (t) => {
  const at = await serve(t);
  const key = await pairUp(at);
  const { socket: first } = await knock(at, { key });
  first.send(JSON.stringify({ t: 'open', size: { cols: 60, rows: 10 }, ask: 1 }));
  const { terminal } = await until(() => first.heard.find(({ t: kind }) => kind === 'opened'));
  const [child] = at.pty.made;
  child.say('hello \u001B[31mred\u001B[0m');
  first.close();
  await once(first, 'close');
  child.say(' and more');
  const { socket: second } = await knock(at, { key });
  second.send(JSON.stringify({ t: 'show', id: terminal.id, size: { cols: 60, rows: 10 } }));
  const screen = await until(() => second.heard.find(({ t: kind }) => kind === 'snapshot'));
  assert.match(screen.d, /hello .*red.* and more/u);
  second.send(JSON.stringify({ t: 'in', id: terminal.id, d: 'dir' }));
  await until(() => child.written.includes('dir'));
});

test('forgetting the browsers closes their sockets at once', async (t) => {
  const at = await serve(t);
  const key = await pairUp(at);
  const { socket } = await knock(at, { key });
  socket.send(JSON.stringify({ t: 'unpair' }));
  const [code] = await once(socket, 'close');
  assert.equal(code, 4403);
  assert.equal((await knock(at, { key })).status, 401);
});

test('a phone that may use the terminal cannot change who may use it', async (t) => {
  const at = await serve(t);
  const key = await pairUp(at);
  const { socket: pc } = await knock(at, { key });
  pc.send(JSON.stringify({ t: 'set', change: { remote: true } }));
  await until(() => pc.heard.some((one) => one.t === 'settings' && one.settings.remote));
  const headers = { host: 'pc.tail1.ts.net', origin: AWAY.origin, 'tailscale-user-login': AWAY.login };
  const { socket: phone, status } = await knock(at, { key, headers });
  assert.equal(status, 101);
  phone.send(JSON.stringify({ t: 'set', change: { remote: false } }));
  phone.send(JSON.stringify({ t: 'unpair' }));
  await until(() => phone.heard.filter((one) => one.t === 'error').length === 2);
  pc.send(JSON.stringify({ t: 'set', change: { remote: false } }));
  const [code] = await once(phone, 'close');
  assert.equal(code, 4403);
});

test('each file of the page that comes from a package is there', () => {
  assert.equal(Object.keys(vendorFiles()).length, 9);
});
