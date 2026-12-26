import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { machinesFixture } from '../../fixtures/machines-harness.mjs';
import { sampleMachines } from '../../journeys/demo-machines.mjs';
import { findMachine, trialOf } from '../../runner/interface-commands.mjs';
import { factsOf, machinesBrief, machinesModel } from './webui-machines.mjs';
import { machinesRoutes } from './webui-machines-routes.mjs';

const fixtureOf = (t) => {
  const { root, home } = machinesFixture(t, { checks: ['npm test'] });
  return { root, home };
};

const settled = () => new Promise((resolve) => setImmediate(resolve));

async function serve(t, given, tools = {}) {
  const started = [];
  const make = {
    devices: () => [],
    send: () => null,
    stop: () => false,
    start: (id) => started.push(id) && process.ppid,
    ...tools,
  };
  const { reads, posts } = machinesRoutes({ ...given, tools: make });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    void (req.method === 'GET' ? reads[url.pathname]({ req, res, url }) : posts[url.pathname](req, res));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => (await fetch(`${origin}/machines${path}`)).json();
  const post = async (path, body, headers = { origin, 'content-type': 'application/json' }) => {
    const response = await fetch(`${origin}/machines/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, ...(await response.json()) };
  };
  return { get, post, started, origin };
}

test('the page shows each machine with what runs now and what ran in the last hour, the newest first', (t) => {
  const given = fixtureOf(t);
  const now = Date.now();
  sampleMachines({ ...given, now });
  const model = machinesModel({ ...given, now });

  assert.deepEqual(
    model.machines.map((m) => [m.name, m.state]),
    [
      ['kiln', 'fail'],
      ['nimbus', 'down'],
      ['forge', 'ready'],
      ['atlas', 'ready'],
    ],
  );
  assert.deepEqual([model.busy, model.places, model.command], [3, 3, 'npm test']);
  const atlas = model.machines.at(-1);
  assert.deepEqual(
    atlas.lanes.map((lane) => [lane.kind, lane.now.map((run) => run.ticket), lane.past.length]),
    [
      ['gate', [14], 6],
      ['gate', [16], 4],
      ['quick', [15], 5],
    ],
  );
  const [{ gate }] = atlas.lanes[0].now;
  assert.deepEqual([gate.mode, gate.pct, gate.done, gate.total], ['count', 72, 338, 470]);
  assert.deepEqual(machinesBrief(given), { places: 3, ready: 2, down: 1, failed: 1, trials: 0 });
});

test('a repo with no machine shows none', (t) => {
  const given = fixtureOf(t);

  assert.deepEqual([machinesModel(given).machines, machinesModel(given).places], [[], 0]);
  assert.equal(machinesBrief(given), null);
});

test('adding a machine sends it the setup file and starts its dry run', async (t) => {
  const given = fixtureOf(t);
  const devices = [
    { name: 'anvil', host: '100.64.0.15', os: 'windows', online: true },
    { name: 'attic', host: '100.64.0.17', os: 'linux', online: false },
  ];
  const { get, post, started } = await serve(t, given, { devices: () => devices });

  assert.equal((await post('add', devices[0])).id, 'anvil');
  await settled();
  const [machine] = (await get('')).machines;
  assert.deepEqual(started, ['anvil']);
  assert.deepEqual([machine.state, machine.known, machine.sent.state], ['trial', false, 'sent']);
  assert.match(machine.setup, /wsl bash delamain-worker\.sh/u);
  assert.deepEqual(
    (await get('/devices')).devices.map((d) => d.name),
    ['attic'],
  );
  const again = await post('add', devices[0]);
  assert.deepEqual([again.status, again.error], [400, 'anvil is already there.']);
});

test('a setup file that Tailscale cannot send is said, with the reason', async (t) => {
  const { get, post } = await serve(t, fixtureOf(t), { send: () => 'file transfer is off' });
  await post('add', { name: 'anvil', host: '100.64.0.15', os: 'linux' });
  await settled();

  assert.deepEqual((await get('')).machines[0].sent, { state: 'failed', why: 'file transfer is off' });
});

test('a machine that is removed is gone with its dry run', async (t) => {
  const given = fixtureOf(t);
  sampleMachines(given);
  const { post } = await serve(t, given);

  assert.equal((await post('remove', { id: 'kiln' })).status, 200);
  assert.deepEqual([findMachine('kiln', given.home), trialOf('kiln', given.home)], [null, null]);
  assert.equal((await post('remove', { id: 'kiln' })).status, 400);
});

test('only the page itself may change the machines', async (t) => {
  const given = fixtureOf(t);
  const { post, started } = await serve(t, given);
  const headers = { origin: 'http://elsewhere.test', 'content-type': 'application/json' };

  assert.equal((await post('add', { name: 'anvil', host: '100.64.0.15' }, headers)).status, 403);
  assert.deepEqual([started, findMachine('anvil', given.home)], [[], null]);
});

test('the setup file holds the public key and never the private one', async (t) => {
  const { origin } = await serve(t, fixtureOf(t));
  const script = await (await fetch(`${origin}/machines/setup`)).text();

  assert.match(script, /^#!/u);
  assert.match(script, /ssh-ed25519 /u);
  assert.doesNotMatch(script, /PRIVATE KEY/u);
});

const eta = (facts) => factsOf({ startedAt: 1e6, total: 100, ...facts }, 1e6 + 60e3).eta;

test('the first tests of a gate say nothing about the time left', () => {
  assert.equal(eta({ done: 1 }), undefined);
  assert.equal(eta({ done: 1, expectMs: 200e3 }), 140e3);
  assert.equal(eta({ done: 50, expectMs: 200e3 }), 60e3);
});

test('a sign-in sets the machine up, and Cancel stops it', async (t) => {
  const given = fixtureOf(t);
  const ended = [];
  const gate = Promise.withResolvers();
  const connect = ({ user, password }) => ({
    run: async (command) => {
      ended.push([user, password, command]);
      await gate.promise;
      return { code: 255, out: '', err: 'Connection refused' };
    },
    stop: () => ended.push('stopped'),
  });
  const { get, post } = await serve(t, given, { login: { connect } });
  await post('add', { name: 'anvil', host: '100.64.0.15', os: 'windows' });
  assert.equal((await get('')).machines[0].setting, null);
  assert.equal((await post('login', { id: 'anvil', user: '-oProxyCommand=x' })).status, 400);
  assert.equal((await post('login', { id: 'anvil', user: 'jane', password: 'secret' })).status, 200);
  assert.equal((await post('login', { id: 'anvil', user: 'jane' })).status, 400);
  const [machine] = (await get('')).machines;
  assert.deepEqual([machine.setting.state, machine.setting.what], ['run', 'Signing in']);
  assert.doesNotMatch(JSON.stringify(machine), /secret/u);
  await post('remove', { id: 'anvil' });
  gate.resolve();
  assert.deepEqual(ended, [['jane', 'secret', 'uname -s || ver'], 'stopped']);
});
