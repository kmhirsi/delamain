import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { createServer, request } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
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
const AWAKE = /(powershell|pwsh|caffeinate|systemd-inhibit)(\.exe)?$/iu;
const awakes = [];
let awakeFails = false;

class AwakeChild extends EventEmitter {
  pid = 9001;
  exitCode = null;
  signalCode = null;
  killed = false;
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();

  constructor(file, args) {
    super();
    this.file = file;
    this.args = args;
    const missing = awakeFails;
    setImmediate(() => {
      if (!missing) return this.emit('spawn');
      this.exitCode = -2;
      this.emit('error', Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' }));
      return this.emit('close', -2, null);
    });
  }

  get running() {
    return !this.killed && this.exitCode === null;
  }

  kill() {
    if (!this.running) return false;
    this.killed = true;
    setImmediate(() => this.end(null, 'SIGTERM'));
    return true;
  }

  end(code, signal = null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.stderr.end();
    this.stdout.end();
    this.emit('exit', code, signal);
    this.emit('close', code, signal);
  }

  unref() {}

  ref() {}
}
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const real = childProcess[name];
  childProcess[name] = new Proxy(real, {
    apply(target, self, args) {
      if (/tailscale(\.exe)?$/iu.test(String(args[0]))) {
        realRuns.push(String(args[0]));
        throw new Error('a test never runs the real tailscale');
      }
      if (name === 'spawn' && AWAKE.test(String(args[0]))) {
        const child = new AwakeChild(String(args[0]), args[1]);
        awakes.push(child);
        return child;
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
    spawn: childProcess.spawn,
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
    options.remote = remoteControl({
      home,
      root,
      port: () => port,
      run: w.run,
      spawn: childProcess.spawn,
      alive: async () => true,
    });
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

test('with the setting off no tailscale command runs, and the open page only reads the status', async (t) => {
  const { w, port } = await served(t, checkout(t), { setting: false });
  await sleep(6000);
  assert.deepEqual(w.calls, []);
  assert.equal((await call(port)).body.on, false);
  assert.deepEqual(w.calls, [['status', '--json']]);
});

test('the view model names the PC and says why Remote control stopped', async (t) => {
  const { w, port } = await served(t, checkout(t), { setting: true });
  const page = await events(t, port);
  await until(() => page.last()?.state === 'on', 'on');
  assert.match(page.last().machine, /\.ts\.net$/u);
  assert.equal(page.last().error, null);
  w.tailscale.funnel(443);
  await until(() => page.last().error, 'the reason', 120_000);
  assert.equal(page.last().on, false);
  assert.match(page.last().error.words, /Funnel/u);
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

const awakeSince = (from) => awakes.slice(from);
const running = (from) => awakeSince(from).filter((child) => child.running);

const commandText = ({ args }) => {
  const at = args.findIndex((arg) => /^-e(c|nc|ncodedcommand)?$/iu.test(arg));
  if (at === -1) return args.join(' ');
  return Buffer.from(args[at + 1], 'base64').toString('utf16le');
};

const held = async (control, from) => {
  await control.tick();
  await until(() => control.state().awake.held, 'the PC is held awake', 5000);
  assert.equal(running(from).length, 1);
};

test('Remote control on and wanted starts one child, and more ticks start no other', async (t) => {
  const from = awakes.length;
  const { control, port } = await turnedOn(t);
  await held(control, from);
  await Promise.all([control.tick(), control.tick(), control.tick()]);
  assert.equal(awakeSince(from).length, 1);
  assert.match(commandText(awakes[from]), new RegExp(`\\b${process.pid}\\b`, 'u'));
  assert.deepEqual((await call(port)).body.awake, { wanted: true, held: true, error: null });
});

test('turning Remote control off ends the child', async (t) => {
  const from = awakes.length;
  const { control, port } = await turnedOn(t);
  await held(control, from);
  await control.turn(false);
  await control.tick();
  await until(() => running(from).length === 0, 'the child ends', 5000);
  assert.equal((await call(port)).body.awake.held, false);
});

test('close ends the child', async (t) => {
  const from = awakes.length;
  const { control } = await turnedOn(t);
  await held(control, from);
  await control.close();
  await until(() => running(from).length === 0, 'the child ends', 5000);
});

test('no child runs while Remote control is off', async (t) => {
  const from = awakes.length;
  const { control, port } = await routed(t);
  await control.tick();
  await control.tick();
  assert.equal(awakeSince(from).length, 0);
  assert.deepEqual((await call(port)).body.awake, { wanted: true, held: false, error: null });
});

test('Keep PC awake not wanted starts no child', async (t) => {
  const from = awakes.length;
  const { control, port, home } = await routed(t);
  writeSetting(home, { awake: false });
  await control.turn(true);
  await control.tick();
  assert.equal(awakeSince(from).length, 0);
  assert.deepEqual((await call(port)).body.awake, { wanted: false, held: false, error: null });
});

const assertStillOnNotHeld = async (port) => {
  await until(async () => (await call(port)).body.awake.error, 'the reason', 5000);
  const { body } = await call(port);
  assert.equal(body.awake.wanted, true);
  assert.equal(body.awake.held, false);
  assert.equal(typeof body.awake.error, 'string');
  assert.equal(body.on, true);
  assert.equal(body.state, 'on');
};

test('a missing program gives a reason and Remote control stays on', async (t) => {
  awakeFails = true;
  t.after(() => {
    awakeFails = false;
  });
  const { control, port, home } = await turnedOn(t);
  await control.tick();
  await assertStillOnNotHeld(port);
  assert.equal(readSetting(home).on, true);
});

test('a program that ends early gives a reason and Remote control stays on', async (t) => {
  const from = awakes.length;
  const { control, port, home } = await turnedOn(t);
  await held(control, from);
  awakes.at(-1).end(1);
  await assertStillOnNotHeld(port);
  assert.equal(readSetting(home).on, true);
});

const awakePost = (port, body) =>
  call(port, {
    method: 'POST',
    url: '/remote/awake',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
    body,
  });

const joined = async (t) => {
  const from = awakes.length;
  const made = await served(t, checkout(t), { setting: true });
  await until(async () => (await call(made.port)).body.awake?.held === true, 'the PC is held awake');
  return { ...made, from };
};

test('POST /remote/awake writes the setting and ends or starts the child, until the server closes', async (t) => {
  const { port, home, close, from } = await joined(t);
  assert.equal(running(from).length, 1);
  assert.equal((await awakePost(port, { awake: 'no' })).status, 400);
  assert.equal((await awakePost(port, {})).status, 400);
  const stranger = await call(port, {
    method: 'POST',
    url: '/remote/awake',
    headers: { 'content-type': 'application/json', origin: 'https://elsewhere.example.test' },
    body: { awake: false },
  });
  assert.ok(stranger.status >= 400);
  assert.equal(readSetting(home).awake, true);
  assert.equal((await awakePost(port, { awake: false })).status, 200);
  assert.equal(readSetting(home).awake, false);
  assert.equal(readSetting(home).on, true);
  await until(() => running(from).length === 0, 'the child ends');
  assert.deepEqual((await call(port)).body.awake, { wanted: false, held: false, error: null });
  const fromPhone = await call(port, {
    method: 'POST',
    url: '/remote/awake',
    headers: { ...awayHeaders, 'content-type': 'application/json', origin: `https://${HOST}` },
    body: { awake: true },
  });
  assert.equal(fromPhone.status, 200);
  assert.equal(readSetting(home).awake, true);
  await until(async () => (await call(port)).body.awake.held, 'held again');
  assert.equal(running(from).length, 1);
  await close();
  await until(() => running(from).length === 0, 'the child ends', 5000);
});
