import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { findTailscale, remoteAllowed, selfOf, stepsOf, servesOf, serveOn, serveOff } from './webui-tailscale.mjs';
import { tailscaleStandIn } from '../../fixtures/tailscale-stand-in.mjs';
import { Swarm } from '../../runner/interface-commands.mjs';
import { loopWhile } from '../../runner/interface-processes.mjs';
import { gateEnv } from '../../runner/merge/gates.mjs';

const USER_ID = 1001;
const OTHER_USER_ID = 2002;
const MACHINE = 'demo-pc.example-net.ts.net';

function statusOf({ login = 'pat@example.test', state = 'Running', tagged = false, certs = true, peers } = {}) {
  const self = {
    DNSName: `${MACHINE}.`,
    UserID: USER_ID,
    OS: 'windows',
    TailscaleIPs: ['100.64.0.1', 'fd7a:115c:a1e0::1'],
  };
  if (tagged) {
    self.Tags = ['tag:demo'];
  }
  return {
    BackendState: state,
    Self: self,
    User: { [USER_ID]: { LoginName: login } },
    CertDomains: certs ? [MACHINE] : [],
    Peer: peers ?? {
      'nodekey:phone': {
        DNSName: 'phone-one.example-net.ts.net.',
        UserID: USER_ID,
        OS: 'iOS',
        TailscaleIPs: ['100.64.0.2'],
      },
      'nodekey:laptop': {
        DNSName: 'laptop-two.example-net.ts.net.',
        UserID: USER_ID,
        OS: 'linux',
        TailscaleIPs: ['100.64.0.3'],
      },
      'nodekey:stranger': {
        DNSName: 'stranger.other-net.ts.net.',
        UserID: OTHER_USER_ID,
        OS: 'iOS',
        TailscaleIPs: ['100.64.0.9'],
      },
    },
  };
}

function stateOf(steps, id) {
  return steps.find((step) => step.id === id)?.state;
}

function failedIds(steps) {
  return steps.filter((step) => step.state === 'failed').map((step) => step.id);
}

function recording(calls, reply = { code: 0, stdout: '', stderr: '' }) {
  return async (args) => {
    calls.push(args);
    return reply;
  };
}

function replying(reply) {
  return async () => reply;
}

function norm(p) {
  return typeof p === 'string' ? p.replace(/\\/g, '/').toLowerCase() : p;
}

test('selfOf reads machine, login, https, tags, state and same-user peers', () => {
  const self = selfOf(statusOf());
  assert.equal(self.machine, MACHINE);
  assert.equal(self.login, 'pat@example.test');
  assert.equal(self.https, true);
  assert.equal(self.tagged, false);
  assert.equal(self.state, 'Running');
  const names = self.peers.map((peer) => peer.name).toSorted();
  assert.deepEqual(names, ['laptop-two.example-net.ts.net', 'phone-one.example-net.ts.net']);
  const phone = self.peers.find((peer) => peer.name === 'phone-one.example-net.ts.net');
  assert.equal(phone.os, 'iOS');
  assert.deepEqual(phone.ips, ['100.64.0.2']);
});

test('selfOf reports a tagged PC and missing CertDomains', () => {
  const self = selfOf(statusOf({ tagged: true, certs: false }));
  assert.equal(self.tagged, true);
  assert.equal(self.https, false);
});

test('selfOf reports NeedsLogin and Stopped states', () => {
  assert.equal(selfOf(statusOf({ state: 'NeedsLogin' })).state, 'NeedsLogin');
  assert.equal(selfOf(statusOf({ state: 'Stopped' })).state, 'Stopped');
});

test('stepsOf gives four steps in order and all done for a healthy PC', () => {
  const steps = stepsOf({ found: true, self: selfOf(statusOf()) });
  assert.deepEqual(
    steps.map((step) => step.id),
    ['installed', 'signed-in', 'https', 'phone'],
  );
  assert.deepEqual(
    steps.map((step) => step.state),
    ['done', 'done', 'done', 'done'],
  );
  for (const step of steps) {
    assert.equal(typeof step.words, 'string');
  }
});

test('stepsOf fails sign-in for NeedsLogin and Stopped and leaves other steps alone', () => {
  for (const state of ['NeedsLogin', 'Stopped']) {
    const steps = stepsOf({ found: true, self: selfOf(statusOf({ state })) });
    assert.equal(stateOf(steps, 'signed-in'), 'failed', state);
    assert.equal(stateOf(steps, 'installed'), 'done', state);
    assert.equal(typeof steps.find((step) => step.id === 'signed-in').words, 'string');
    assert.ok(steps.find((step) => step.id === 'signed-in').words.length > 0, state);
  }
});

test('the sign-in step says each state in words, never by the name Tailscale has for it', () => {
  const names = ['NeedsLogin', 'NeedsMachineAuth', 'Stopped', 'Starting', 'NoState', 'InUseOtherUser'];
  const said = names.map((state) => {
    const steps = stepsOf({ found: true, self: selfOf(statusOf({ state })) });
    return steps.find((step) => step.id === 'signed-in').words;
  });
  for (const words of said) {
    assert.doesNotMatch(words, /[a-z][A-Z]|undefined/u);
  }
  assert.equal(said[0], 'Sign in to Tailscale on this PC');
  assert.equal(new Set(said.slice(0, 4)).size, 4);
});

test('stepsOf fails only sign-in with a reason for a tagged PC', () => {
  const steps = stepsOf({ found: true, self: selfOf(statusOf({ tagged: true })) });
  assert.deepEqual(failedIds(steps), ['signed-in']);
  assert.ok(steps.find((step) => step.id === 'signed-in').words.length > 0);
});

test('stepsOf fails only the https step when CertDomains is missing', () => {
  const steps = stepsOf({ found: true, self: selfOf(statusOf({ certs: false })) });
  assert.deepEqual(failedIds(steps), ['https']);
});

test('stepsOf fails only the phone step when no phone is among the peers', () => {
  const peers = {
    'nodekey:laptop': {
      DNSName: 'laptop-two.example-net.ts.net.',
      UserID: USER_ID,
      OS: 'linux',
      TailscaleIPs: ['100.64.0.3'],
    },
  };
  const steps = stepsOf({ found: true, self: selfOf(statusOf({ peers })) });
  assert.deepEqual(failedIds(steps), ['phone']);
});

test('stepsOf fails the first step when the program is missing and opens the rest', () => {
  const steps = stepsOf({ found: false, self: null });
  assert.equal(stateOf(steps, 'installed'), 'failed');
  assert.equal(stateOf(steps, 'signed-in'), 'open');
  assert.equal(stateOf(steps, 'https'), 'open');
  assert.equal(stateOf(steps, 'phone'), 'open');
});

test('servesOf reads serve entries and marks Funnel-opened ones', () => {
  const status = {
    TCP: { 8443: { HTTPS: true } },
    Web: {
      [`${MACHINE}:8443`]: {
        Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } },
      },
      [`${MACHINE}:9443`]: {
        Handlers: { '/': { Proxy: 'http://127.0.0.1:4000' } },
      },
    },
    AllowFunnel: { [`${MACHINE}:9443`]: true },
  };
  const serves = servesOf(status);
  assert.equal(serves.length, 2);
  const plain = serves.find((entry) => entry.port === 8443);
  const open = serves.find((entry) => entry.port === 9443);
  assert.equal(plain.target, '3000');
  assert.equal(plain.funnel, false);
  assert.equal(open.target, '4000');
  assert.equal(open.funnel, true);
});

test('servesOf gives an empty list for an empty status', () => {
  assert.deepEqual(servesOf({}), []);
});

test('findTailscale finds the Windows install path with a stand-in exists', () => {
  const found = findTailscale({
    platform: 'win32',
    env: { PATH: 'C:\\Windows\\System32' },
    exists: (p) => norm(p) === 'c:/program files/tailscale/tailscale.exe',
  });
  assert.equal(norm(found), 'c:/program files/tailscale/tailscale.exe');
});

test('findTailscale finds the macOS app path with a stand-in exists', () => {
  const found = findTailscale({
    platform: 'darwin',
    env: { PATH: '/usr/bin:/bin' },
    exists: (p) => p === '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  });
  assert.equal(found, '/Applications/Tailscale.app/Contents/MacOS/Tailscale');
});

test('findTailscale finds the program on PATH first', () => {
  const found = findTailscale({
    platform: 'linux',
    env: { PATH: '/usr/bin:/opt/demo-bin' },
    exists: (p) => norm(p) === '/opt/demo-bin/tailscale',
  });
  assert.equal(norm(found), '/opt/demo-bin/tailscale');
});

test('findTailscale returns null when the program is nowhere', () => {
  const found = findTailscale({
    platform: 'win32',
    env: { PATH: 'C:\\Windows\\System32' },
    exists: () => false,
  });
  assert.equal(found, null);
});

test('serveOn runs serve --bg with the https port and loopback target', async () => {
  const calls = [];
  const run = recording(calls);
  const result = await serveOn({ run, port: 8443, target: 3000 });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['serve', '--bg', '--https=8443', 'http://127.0.0.1:3000']);
});

test('serveOn returns the sign-in link when the output has one', async () => {
  const run = replying({
    code: 1,
    stdout: 'To sign in, open https://login.tailscale.com/a/demo123',
    stderr: '',
  });
  const result = await serveOn({ run, port: 8443, target: 3000 });
  assert.equal(result.ok, false);
  assert.equal(result.link, 'https://login.tailscale.com/a/demo123');
});

test('serveOn returns the operator command on a Linux rights refusal', async () => {
  const run = replying({
    code: 1,
    stdout: '',
    stderr: 'Access denied: serve config denied. To not require root, use `sudo tailscale set --operator=$USER` once.',
  });
  const result = await serveOn({ run, port: 8443, target: 3000 });
  assert.equal(result.ok, false);
  assert.match(result.command, /tailscale set --operator/);
});

test('serveOff runs serve --https=<port> off', async () => {
  const calls = [];
  const run = recording(calls);
  const result = await serveOff({ run, port: 8443 });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [['serve', '--https=8443', 'off']]);
});

test('stand-in reports a running status with the given login and phone', async () => {
  const standIn = tailscaleStandIn({ login: 'pat@example.test', state: 'Running', https: true, phone: true });
  const out = await standIn.run(['status', '--json']);
  assert.equal(out.code, 0);
  const self = selfOf(JSON.parse(out.stdout));
  assert.equal(self.login, 'pat@example.test');
  assert.equal(self.state, 'Running');
  assert.equal(self.https, true);
  assert.ok(self.peers.length > 0);
});

test('stand-in keeps serve entries after serveOn and drops them after serveOff', async () => {
  const standIn = tailscaleStandIn({});
  const before = servesOf(JSON.parse((await standIn.run(['serve', 'status', '--json'])).stdout));
  assert.deepEqual(before, []);

  assert.equal((await serveOn({ run: standIn.run, port: 8443, target: 3000 })).ok, true);
  const during = servesOf(JSON.parse((await standIn.run(['serve', 'status', '--json'])).stdout));
  assert.equal(during.find((entry) => entry.port === 8443)?.target, '3000');

  assert.equal((await serveOff({ run: standIn.run, port: 8443 })).ok, true);
  const after = servesOf(JSON.parse((await standIn.run(['serve', 'status', '--json'])).stdout));
  assert.equal(
    after.some((entry) => entry.port === 8443),
    false,
  );
});

test('no call holds the word funnel and none runs serve reset', async () => {
  const standIn = tailscaleStandIn({ https: true, phone: true });
  await serveOn({ run: standIn.run, port: 8443, target: 3000 });
  await serveOff({ run: standIn.run, port: 8443 });
  await standIn.run(['status', '--json']);
  assert.ok(standIn.calls.length > 0);
  for (const args of standIn.calls) {
    const joined = args.join(' ').toLowerCase();
    assert.equal(joined.includes('funnel'), false, joined);
    assert.equal(joined.includes('serve reset'), false, joined);
    assert.equal(args.includes('reset'), false, joined);
  }
});

const REAL = { spawn: childProcess.spawn, spawnSync: childProcess.spawnSync, execFileSync: childProcess.execFileSync };
const WEBUI = fileURLToPath(new URL('../../webui.mjs', import.meta.url));
const WINDOWS = process.platform === 'win32';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || ['CLAUDE_BIN', 'SWARM_EFFORT', 'DELAMAIN_REMOTE'].includes(name)) {
    Reflect.deleteProperty(process.env, name);
  }
}

function tempDir(t, prefix, running = []) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  t.after(async () => {
    await Promise.all(running.map((stop) => stop()));
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  });
  return dir;
}

function repoIn(dir) {
  const git = (...args) => REAL.execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  mkdirSync(dir, { recursive: true });
  git('init', '-q', '-b', 'main');
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=.git/no-hooks',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'start',
  );
  return dir;
}

function programStandIn(top) {
  const bin = path.join(top, 'bin');
  const marker = path.join(top, 'tailscale-ran.txt');
  mkdirSync(bin);
  const env = {};
  if (WINDOWS) {
    const program = path.join(bin, 'tailscale.exe');
    try {
      linkSync(process.execPath, program);
    } catch {
      copyFileSync(process.execPath, program);
    }
    const preload = path.join(top, 'preload.cjs');
    writeFileSync(
      preload,
      [
        "const path = require('node:path');",
        "if (path.basename(process.execPath).toLowerCase() === 'tailscale.exe') {",
        `  require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'ran\\n');`,
        '  process.exit(1);',
        '}',
      ].join('\n'),
    );
    env.NODE_OPTIONS = `--require "${preload.replaceAll('\\', '/')}"`;
    return { bin, marker, program, env };
  }
  const program = path.join(bin, 'tailscale');
  writeFileSync(program, `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`);
  chmodSync(program, 0o755);
  return { bin, marker, program, env };
}

async function startWebui(t, change) {
  const running = [];
  const top = tempDir(t, 'swarm-remote-webui-', running);
  const home = path.join(top, 'home');
  const root = repoIn(path.join(top, 'repo'));
  mkdirSync(path.join(home, '.claude', 'swarm'), { recursive: true });
  writeFileSync(path.join(home, '.claude', 'swarm', 'remote.json'), JSON.stringify({ on: true, awake: false }));
  const standIn = programStandIn(top);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(?:path|node_options)$/iu.test(name)),
  );
  const searched = `${standIn.bin}${path.delimiter}${process.env.PATH}`;
  Object.assign(env, standIn.env, { PATH: searched, HOME: home, USERPROFILE: home });
  change(env);

  assert.equal(findTailscale({ env }), standIn.program, 'the stand-in must be the program that is found');
  REAL.spawnSync(standIn.program, ['status'], { env, cwd: top, windowsHide: true });
  assert.equal(existsSync(standIn.marker), true, 'the stand-in records that it ran');
  rmSync(standIn.marker);

  const child = REAL.spawn(process.execPath, [WEBUI, '--root', root, '--port', '0', '--no-open'], {
    cwd: root,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = new Promise((resolve) => child.once('close', resolve));
  running.push(() => {
    child.kill();
    return closed;
  });
  let said = '';
  const url = await new Promise((resolve, reject) => {
    const hear = (chunk) => {
      said += chunk;
      const found = /Delamain Web UI: (\S+)/u.exec(said)?.[1];
      if (found) resolve(found);
    };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.once('close', () => reject(new Error(`webui.mjs ended: ${said}`)));
  });
  return { url, marker: standIn.marker };
}

async function assertNeverRan({ url, marker }) {
  const page = await fetch(url);
  assert.equal(page.status, 200);
  await page.text();
  await (await fetch(new URL('remote', url))).text();
  const end = Date.now() + 3000;
  for await (const _ of loopWhile(() => !existsSync(marker) && Date.now() < end)) {
    await sleep(100);
  }
  assert.equal(existsSync(marker), false, 'webui.mjs ran the tailscale program');
}

test('remoteAllowed is true with neither variable set', () => {
  assert.equal(remoteAllowed({}), true);
});

test('remoteAllowed is false when DELAMAIN_REMOTE is off', () => {
  assert.equal(remoteAllowed({ DELAMAIN_REMOTE: 'off' }), false);
});

test('remoteAllowed is false inside a test run', () => {
  assert.equal(remoteAllowed({ NODE_TEST_CONTEXT: 'child-v8' }), false);
  assert.equal(remoteAllowed(), false);
});

test('webui.mjs started from a test never runs the tailscale program', { timeout: 60_000 }, async (t) => {
  const started = await startWebui(t, (env) => {
    assert.ok(env.NODE_TEST_CONTEXT, 'the test runner sets NODE_TEST_CONTEXT');
  });
  await assertNeverRan(started);
});

test('webui.mjs with DELAMAIN_REMOTE=off never runs the tailscale program', { timeout: 60_000 }, async (t) => {
  const started = await startWebui(t, (env) => {
    delete env.NODE_TEST_CONTEXT;
    env.DELAMAIN_REMOTE = 'off';
  });
  await assertNeverRan(started);
});

test('the environment of a gate holds DELAMAIN_REMOTE=off', (t) => {
  const root = tempDir(t, 'swarm-remote-gate-');
  assert.equal(gateEnv(root, {}).DELAMAIN_REMOTE, 'off');
  assert.equal(process.env.DELAMAIN_REMOTE, undefined, 'the runner process is left as it was');
});

const STAND_IN_AGENT = `
process.stdin.resume();
process.stdin.on('end', () => {
  process.stdout.write(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, permission_denials: [],
    structured_output: {
      commit: '', summary: String(process.env.DELAMAIN_REMOTE), unmet: [], blocker: '', permission: '',
    },
  }) + '\\n');
});
`;

const ROLES = ['coder', 'tester', 'reviewer', 'ui-reviewer', 'merger', 'optimizer', 'demonstrator'];

test('the environment of each agent holds DELAMAIN_REMOTE=off', { timeout: 60_000 }, async (t) => {
  const top = tempDir(t, 'swarm-remote-agent-');
  const root = repoIn(path.join(top, 'repo'));
  const script = path.join(top, 'agent.mjs');
  const bin = path.join(top, 'claude-fake');
  writeFileSync(script, STAND_IN_AGENT);
  writeFileSync(bin, '');
  childProcess.spawn = (cmd, args, options) =>
    cmd === bin ? REAL.spawn(process.execPath, [script], options) : REAL.spawn(cmd, args, options);
  syncBuiltinESMExports();
  t.after(() => {
    childProcess.spawn = REAL.spawn;
    syncBuiltinESMExports();
  });
  t.mock.method(console, 'log', () => null);
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: {} };
  const swarm = new Swarm({ ...cfg, swarm: { claudeBin: bin, autoPause: false } }, 't47', 'main');
  const tier = { model: 'sonnet', effort: 'medium' };
  const runAs = async (name) => {
    const out = await swarm.agent({ role: `swarm-${name}`, n: 47, cwd: root, tier, prompt: 'go', schema: {} });
    assert.equal(out.summary, 'off', name);
  };
  await ROLES.reduce((done, name) => done.then(() => runAs(name)), Promise.resolve());
  assert.equal(process.env.DELAMAIN_REMOTE, undefined, 'the runner process is left as it was');
});
