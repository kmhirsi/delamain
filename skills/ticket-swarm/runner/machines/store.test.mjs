import { test } from 'node:test';
import assert from 'node:assert/strict';
import { machinesFixture } from '../../fixtures/machines-harness.mjs';
import { portable } from '../commands/lock.mjs';
import { setupCommand, setupScript } from './setup-script.mjs';
import {
  addMachine,
  cooling,
  ensureKey,
  listMachines,
  machinesServe,
  markDown,
  removeMachine,
  trialOf,
  writeTrial,
} from './store.mjs';
import { devicesIn, sendSetup } from './tailnet.mjs';

test('a machine is added once, with a plain name and address', (t) => {
  const { home } = machinesFixture(t);
  assert.equal(addMachine({ name: 'My Laptop', host: '100.64.0.10' }, home).id, 'my-laptop');
  assert.throws(() => addMachine({ name: 'other', host: '100.64.0.10' }, home), /already there/u);
  for (const host of ['', '-oProxyCommand=x', 'a b', 'x;y', '$(x)']) {
    assert.throws(() => addMachine({ name: 'bad', host }, home), /name or an address/u, host);
  }
  removeMachine('my-laptop', home);
  assert.deepEqual(listMachines(home), []);
});

test('a machine serves only the repos it joined', (t) => {
  const f = machinesFixture(t);
  assert.equal(machinesServe(f.root, f.home), false);
  f.join('atlas');
  assert.equal(machinesServe(f.root, f.home), true);
  assert.equal(machinesServe(machinesFixture(t).root, f.home), false);
});

test('a machine that is down is tried again after a minute', (t) => {
  const { home } = machinesFixture(t);
  markDown('a', 'why', home, 1000);
  assert.equal(cooling({ triedAt: 1000 }, 50e3), true);
  assert.equal(cooling({ triedAt: 1000 }, 62e3), false);
  assert.equal(cooling(null), false);
});

test('a dry run whose process is gone did not pass', (t) => {
  const { home } = machinesFixture(t);
  writeTrial('a', { pid: 999999999, state: 'run', step: 2 }, home);
  assert.deepEqual([trialOf('a', home).state, trialOf('a', home).step], ['fail', 2]);
});

test('the setup file is whole and carries only the public key', (t) => {
  const { home } = machinesFixture(t);
  const text = setupScript(home);
  assert.ok(text.includes(ensureKey(home)));
  assert.doesNotMatch(text, /@@|PRIVATE KEY|\r/u);
  assert.match(text, /^#!\/bin\/bash\n/u);
  assert.match(text, /--cap-add NET_ADMIN/u);
  assert.doesNotMatch(text, /--privileged|--mount/u);
  const starts = text.match(/docker run (?:.*\\\n)*.*/gu);
  assert.equal(starts.length, 1);
  assert.doesNotMatch(starts[0], /docker\.sock/u);
  assert.deepEqual(starts[0].match(/(?<= -v )\S+/gu), ['$NAME:/work', '$NAME-key:/etc/ssh/worker']);
  assert.match(setupCommand('windows'), /wsl bash delamain-worker\.sh always$/u);
});

const peer = (name, OS, more = {}) => ({
  UserID: 1,
  DNSName: `${name}.x.ts.net.`,
  OS,
  Online: true,
  TailscaleIPs: ['100.1.1.1', 'fd7a::1'],
  ...more,
});

test('the devices to choose from are the computers of the owner, those online first', () => {
  const status = {
    Self: { UserID: 1 },
    Peer: {
      a: peer('phone', 'iOS'),
      b: peer('asleep', 'linux', { Online: false }),
      c: peer('forge', 'windows'),
      d: peer('guest', 'windows', { UserID: 2 }),
    },
  };
  assert.deepEqual(
    devicesIn(status).map((d) => [d.name, d.host, d.online]),
    [
      ['forge', '100.1.1.1', true],
      ['asleep', '100.1.1.1', false],
    ],
  );
  assert.deepEqual(devicesIn(null), []);
});

test('a setup file that could not be sent says why', async (t) => {
  const { home } = machinesFixture(t);
  assert.equal(await sendSetup({ host: 'h' }, home, async () => ({ code: 0, err: '' })), null);
  assert.equal(
    await sendSetup({ host: 'h' }, home, async () => ({ code: 1, err: 'x\npeer is offline' })),
    'peer is offline',
  );
});

test('a path of this PC becomes a path of the repo', (t) => {
  const { root } = machinesFixture(t);
  assert.deepEqual(portable(['node', '--test', `${root}/docs/agents/board.json`], root), [
    'node',
    '--test',
    'docs/agents/board.json',
  ]);
  assert.deepEqual(portable(['-e', String.raw`a\nb`], root), ['-e', String.raw`a\nb`]);
});
