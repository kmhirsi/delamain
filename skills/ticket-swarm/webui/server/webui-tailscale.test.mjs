import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findTailscale, selfOf, stepsOf, servesOf, serveOn, serveOff } from './webui-tailscale.mjs';
import { tailscaleStandIn } from '../../fixtures/tailscale-stand-in.mjs';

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
