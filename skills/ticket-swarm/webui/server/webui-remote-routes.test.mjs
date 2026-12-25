import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { tailscaleStandIn } from '../../fixtures/tailscale-stand-in.mjs';
import { dataSource } from '../model/webui-git.mjs';
import { readSetting, remoteControl, writeSetting } from './webui-remote.mjs';
import { remoteRoutes } from './webui-remote-routes.mjs';
import { startServer } from './webui-server.mjs';
import { bindTrust, makeTrust } from './webui-trust.mjs';

const HOST = 'maple-desk.tailnet-example.ts.net';
const LOGIN = 'pat@example.test';
const PHONE_IP = '100.64.0.2';

const realRuns = [];
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const real = childProcess[name];
  childProcess[name] = new Proxy(real, {
    apply(target, self, args) {
      if (/tailscale(\.exe)?$/iu.test(String(args[0]))) {
        realRuns.push(String(args[0]));
        throw new Error('a test never runs the real tailscale');
      }
      return Reflect.apply(target, self, args);
    },
  });
}
syncBuiltinESMExports();

function folder(t, name) {
  const dir = mkdtempSync(path.join(tmpdir(), `${name}-`));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function checkout(t) {
  const root = folder(t, 'remote-repo');
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  return root;
}

function recorded(t, data) {
  const root = folder(t, 'remote-recorded');
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify(data));
  return root;
}

async function until(find, what, ms = 20_000) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile()) {
    const found = await find();
    if (found) return found;
    assert.ok(Date.now() < end, `${what}: not within ${ms} ms`);
    await sleep(50);
  }
}

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

function call(port, { method = 'GET', url = '/remote', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const sent = request({ host: '127.0.0.1', port, method, path: url, headers, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    sent.on('error', reject);
    sent.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const localPost = (port, body) =>
  call(port, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
    body,
  });

const awayHeaders = {
  host: HOST,
  'tailscale-user-login': LOGIN,
  'x-forwarded-for': PHONE_IP,
  'x-forwarded-host': HOST,
};

const remotePost = (port, body) =>
  call(port, {
    method: 'POST',
    headers: { ...awayHeaders, 'content-type': 'application/json', origin: `https://${HOST}` },
    body,
  });

function standIn() {
  const tailscale = tailscaleStandIn();
  const w = { tailscale, calls: [], hold: null };
  w.run = async (args, options) => {
    w.calls.push([...args]);
    if (args.at(-1) === 'off') await w.hold;
    return tailscale.run(args, options);
  };
  return w;
}

async function routed(t) {
  const w = standIn();
  const home = folder(t, 'remote-home');
  const port = await freePort();
  const control = remoteControl({
    home,
    root: folder(t, 'remote-root'),
    port: () => port,
    run: w.run,
    alive: async () => true,
  });
  const routes = remoteRoutes({ control });
  const server = createServer((req, res) => {
    bindTrust(req, makeTrust({ port: req.socket.localPort, remote: () => control.trust() }));
    if (req.method === 'POST') void routes.post(req, res);
    else void routes.read({ req, res, url: new URL(req.url, 'http://127.0.0.1') });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await control.close();
  });
  return { ...w, w, home, port, control };
}

const turnedOn = async (t) => {
  const made = await routed(t);
  await made.control.turn(true);
  assert.equal(made.control.state().state, 'on');
  return made;
};

test('GET /remote gives the state of the switch', async (t) => {
  const { port } = await routed(t);
  const answer = await call(port);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.on, false);
  assert.equal(answer.body.state, 'off');
  assert.deepEqual(answer.body.devices, []);
});

test('POST /remote turns Remote control on and off from the PC with no confirm', async (t) => {
  const { port, home, tailscale } = await routed(t);
  const on = await localPost(port, { on: true });
  assert.equal(on.status, 200);
  assert.equal(readSetting(home).on, true);
  await until(async () => (await call(port)).body.state === 'on', 'on');
  assert.equal(tailscale.entries().length, 1);
  const off = await localPost(port, { on: false });
  assert.equal(off.status, 200);
  assert.equal(readSetting(home).on, false);
  await until(() => tailscale.entries().length === 0, 'the entry goes');
});

test('a remote turn off without confirm is refused with 409 and changes nothing', async (t) => {
  const { port, home, tailscale } = await turnedOn(t);
  const answer = await remotePost(port, { on: false });
  assert.equal(answer.status, 409);
  assert.equal(readSetting(home).on, true);
  assert.equal(tailscale.entries().length, 1);
});

test('a confirmed remote turn off is answered before the entries go', async (t) => {
  const { port, home, tailscale, w } = await turnedOn(t);
  let release;
  w.hold = new Promise((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  let answer = null;
  const sent = remotePost(port, { on: false, confirm: true }).then((got) => {
    answer = got;
  });
  await until(() => answer, 'the answer while the entries are still there', 5000);
  assert.equal(answer.status, 200);
  assert.equal(tailscale.entries().length, 1);
  release();
  await sent;
  await until(() => tailscale.entries().length === 0, 'the entry goes');
  assert.equal(readSetting(home).on, false);
});

test('a POST from another origin does not turn Remote control on', async (t) => {
  const { port, home } = await routed(t);
  const answer = await call(port, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://elsewhere.example.test' },
    body: { on: true },
  });
  assert.ok(answer.status >= 400);
  assert.equal(readSetting(home).on, false);
});

async function served(t, root, { setting, control = true } = {}) {
  const w = standIn();
  const home = folder(t, 'remote-home');
  if (setting !== undefined) writeSetting(home, { on: setting });
  const port = await freePort();
  const options = { root, home, port };
  if (control) {
    options.remote = remoteControl({ home, root, port: () => port, run: w.run, alive: async () => true });
  }
  const server = await startServer(options);
  let open = true;
  const close = async () => {
    if (!open) return;
    open = false;
    await server.close();
  };
  t.after(close);
  await server.loaded();
  return { w, home, port, close };
}

async function events(t, port, headers = {}) {
  const seen = { models: [] };
  await new Promise((resolve, reject) => {
    const sent = request({ host: '127.0.0.1', port, path: '/events', headers, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
        const blocks = text.split('\n\n');
        text = blocks.pop();
        for (const block of blocks) {
          if (block.startsWith('data: ')) seen.models.push(JSON.parse(block.slice(6)));
        }
      });
      res.on('error', () => {});
      assert.equal(res.statusCode, 200);
      resolve();
    });
    sent.on('error', reject);
    sent.end();
    seen.close = () => sent.destroy();
    t.after(() => sent.destroy());
  });
  seen.last = () => seen.models.at(-1)?.webui?.remote;
  return seen;
}

test('a server started with the setting on joins with no press and removes its entry on close', async (t) => {
  const { w, port, close } = await served(t, checkout(t), { setting: true });
  await until(() => w.tailscale.entries().length === 1, 'the server joins');
  assert.equal(Number(w.tailscale.entries()[0].target), port);
  await until(async () => (await call(port)).body.state === 'on', 'on');
  await close();
  assert.deepEqual(w.tailscale.entries(), []);
});

test('the server answers a remote request of the owner once it has joined', async (t) => {
  const { port } = await served(t, checkout(t), { setting: true });
  await until(async () => (await call(port)).body.state === 'on', 'on');
  const answer = await call(port, { headers: awayHeaders });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.on, true);
});

test('a server started with the setting off runs no tailscale command', async (t) => {
  const { w, port } = await served(t, checkout(t), { setting: false });
  await sleep(6000);
  assert.equal((await call(port)).body.on, false);
  assert.deepEqual(w.calls, []);
});

test('startServer with no Remote control runs no tailscale command', async (t) => {
  const before = realRuns.length;
  const { port, close } = await served(t, checkout(t), { setting: true, control: false });
  const page = await events(t, port);
  await until(() => page.models.length > 0, 'the view model');
  await sleep(6000);
  page.close();
  await close();
  assert.equal(realRuns.length, before);
});

test('the view model names the remote device and empties when its last page closes', async (t) => {
  const { port } = await served(t, checkout(t), { setting: true });
  await until(async () => (await call(port)).body.state === 'on', 'on');
  const local = await events(t, port);
  await until(() => local.last(), 'webui.remote');
  assert.equal(local.last().on, true);
  assert.deepEqual(local.last().devices, []);
  const phone = await events(t, port, awayHeaders);
  await until(() => local.last().state === 'on' && local.last().devices.length === 1, 'the phone is listed');
  assert.match(JSON.stringify(local.last().devices), /phone-pat/u);
  assert.match(JSON.stringify((await call(port)).body.devices), /phone-pat/u);
  phone.close();
  await until(() => local.last().devices.length === 0, 'the phone leaves');
  assert.deepEqual((await call(port)).body.devices, []);
});

const RECORDED = {
  on: true,
  state: 'on',
  url: `https://${HOST}/`,
  login: LOGIN,
  machine: HOST,
  steps: [],
  error: null,
  devices: [{ name: 'phone-pat', os: 'iOS' }],
};

test('a recorded repo gives its remote field', async (t) => {
  const root = recorded(t, { remote: RECORDED });
  const source = await dataSource(root);
  assert.deepEqual(await source.remote(), RECORDED);
  const { port } = await served(t, root, { control: false });
  const answer = await call(port);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, RECORDED);
  const page = await events(t, port);
  await until(() => page.last(), 'webui.remote');
  assert.equal(page.last().on, true);
  assert.equal(page.last().state, 'on');
  assert.deepEqual(page.last().devices, RECORDED.devices);
});

test('a recorded repo with no remote field gives off', async (t) => {
  const root = recorded(t, {});
  assert.equal(await (await dataSource(root)).remote(), null);
  const { port } = await served(t, root, { control: false });
  const answer = await call(port);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.on, false);
  assert.equal(answer.body.state, 'off');
  const page = await events(t, port);
  await until(() => page.last(), 'webui.remote');
  assert.equal(page.last().on, false);
  assert.equal(page.last().state, 'off');
});
