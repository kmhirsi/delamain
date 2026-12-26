import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { tailscaleStandIn } from '../../fixtures/tailscale-stand-in.mjs';
import { claimPort, claims, readSetting, remoteControl, writeSetting } from './webui-remote.mjs';

const HOST = 'maple-desk.tailnet-example.ts.net';
const ORIGIN = `https://${HOST}`;
const LOGIN = 'pat@example.test';
const LATER = 31_000;

const wordsOf = (steps) => steps.map((step) => step.state === 'done');

function world(t, options) {
  const base = mkdtempSync(path.join(tmpdir(), 'remote-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const folder = (name) => {
    const dir = path.join(base, name);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  const w = {
    home: folder('home'),
    folder,
    tailscale: tailscaleStandIn(options),
    calls: [],
    dead: new Set(),
    clock: 1_800_000_000_000,
    answer: null,
  };
  w.run = async (args, more) => {
    w.calls.push([...args]);
    return (await w.answer?.(args)) ?? w.tailscale.run(args, more);
  };
  w.control = (name, port) =>
    remoteControl({
      home: w.home,
      root: folder(name),
      port: () => port,
      run: w.run,
      alive: async (entry) => !w.dead.has(Number(entry.port)),
      now: () => w.clock,
    });
  w.later = async (control) => {
    w.clock += LATER;
    await control.tick();
  };
  return w;
}

const isServe = (args) => args[0] === 'serve' && args.includes('--bg');
const isOff = (args) => args[0] === 'serve' && args.at(-1) === 'off';
const served = (w) => w.tailscale.entries().map((e) => [e.port, Number(e.target)]);
const claimed = (w) => claims(w.home).toSorted((a, b) => a.port - b.port);

test('the setting is off with Keep PC awake on until it is written', (t) => {
  const { home } = world(t);
  assert.deepEqual(readSetting(home), { on: false, awake: true });
});

test('a written setting is kept in remote.json and a change keeps the rest', (t) => {
  const { home } = world(t);
  writeSetting(home, { on: true });
  assert.deepEqual(readSetting(home), { on: true, awake: true });
  writeSetting(home, { awake: false });
  assert.deepEqual(readSetting(home), { on: true, awake: false });
  const dir = path.join(home, '.claude', 'swarm');
  const saved = JSON.parse(readFileSync(path.join(dir, 'remote.json'), 'utf8'));
  assert.equal(saved.on, true);
  assert.equal(saved.awake, false);
  assert.deepEqual(
    readdirSync(dir).filter((name) => name.startsWith('remote.json')),
    ['remote.json'],
  );
});

test('a claim takes 443, then 8443 and up, and skips ports in use', (t) => {
  const w = world(t);
  const claim = (name, taken = []) => claimPort({ home: w.home, root: w.folder(name), taken });
  assert.equal(claim('one'), 443);
  assert.equal(claim('two'), 8443);
  assert.equal(claim('three', [8444]), 8445);
  assert.ok(existsSync(path.join(w.home, '.claude', 'swarm', 'remote', '443.json')));
  assert.deepEqual(claimed(w), [
    { port: 443, root: w.folder('one') },
    { port: 8443, root: w.folder('two') },
    { port: 8445, root: w.folder('three') },
  ]);
});

test('a repo that claims again gets the port it had', (t) => {
  const w = world(t);
  const claim = (name) => claimPort({ home: w.home, root: w.folder(name), taken: [] });
  claim('one');
  const port = claim('two');
  assert.equal(claim('two'), port);
  assert.equal(claims(w.home).length, 2);
});

test('a repo claims one port, by whatever path of its folder it is opened', (t) => {
  const w = world(t);
  const root = w.folder('one');
  const link = `${root}-link`;
  symlinkSync(root, link, 'junction');
  const claim = (at) => claimPort({ home: w.home, root: at, taken: [] });
  assert.equal(claim(link), 443);
  assert.equal(claim(root), 443);
  assert.equal(claims(w.home).length, 1);
});

test('a look before the switch reads the setup, serves nothing and trusts nothing', async (t) => {
  const w = world(t, { state: 'NeedsLogin', https: false, phone: false });
  const control = w.control('oak', 4401);
  assert.equal(control.state().state, 'off');
  await control.look();
  assert.equal(control.state().state, 'setup');
  assert.equal(control.state().on, false);
  assert.equal(control.state().ready, false);

  w.tailscale.change({ state: 'Running', https: true });
  await control.look();
  assert.equal(control.state().ready, false, 'a second look at once reads nothing');
  w.clock += 3000;
  await control.look();
  assert.equal(control.state().ready, true);
  assert.deepEqual(wordsOf(control.state().steps), [true, true, true, false]);

  w.tailscale.change({ phone: true });
  w.clock += 3000;
  await control.look();
  assert.equal(control.state().state, 'off', 'with every step done the page is the plain off page');
  assert.deepEqual(w.calls.filter(isServe), []);
  assert.equal(control.trust(), null);
});

test('an open page ticks the steps of a switch that is on and then opens the repo', async (t) => {
  const w = world(t, { https: false });
  const control = w.control('oak', 4401);
  await control.turn(true);
  assert.equal(control.state().state, 'setup');
  w.tailscale.change({ https: true });
  w.clock += 3000;
  await control.look();
  assert.equal(control.state().state, 'on');
});

test('a look during a turn answers at once', async (t) => {
  const w = world(t);
  const control = w.control('oak', 4401);
  let free;
  const held = new Promise((resolve) => {
    free = resolve;
  });
  w.answer = async () => {
    await held;
    return null;
  };
  const turning = control.turn(true);
  await control.look();
  assert.equal(control.state().state, 'starting');
  free();
  await turning;
  assert.equal(control.state().state, 'on');
});

test('Tailscale that is installed later is found with no restart', async (t) => {
  const w = world(t);
  let installed = false;
  const control = remoteControl({
    home: w.home,
    root: w.folder('oak'),
    port: () => 4401,
    find: () => (installed ? w.run : undefined),
    alive: async () => true,
    now: () => w.clock,
  });
  await control.look();
  assert.equal(control.state().state, 'setup');
  assert.equal(control.state().ready, false);
  assert.equal(control.state().steps[0].state === 'done', false);
  installed = true;
  w.clock += 3000;
  await control.look();
  assert.equal(control.state().ready, true);
  await control.turn(true);
  assert.equal(control.state().state, 'on');
});

test('the state lists each repo that is served, this one first', async (t) => {
  const w = world(t);
  const oak = w.control('oak', 4401);
  const elm = w.control('elm', 4402);
  await oak.turn(true);
  await elm.tick();
  assert.deepEqual(elm.state().repos, [
    { name: 'elm', url: `${ORIGIN}:8443/`, here: true },
    { name: 'oak', url: `${ORIGIN}/`, here: false },
  ]);
  w.clock += 3000;
  await oak.look();
  assert.deepEqual(
    oak.state().repos.map((repo) => repo.name),
    ['oak', 'elm'],
  );
  await elm.close();
  w.clock += 3000;
  await oak.look();
  assert.deepEqual(
    oak.state().repos.map((repo) => repo.name),
    ['oak'],
  );
});

test('before it is turned on the control is off and trusts nothing', async (t) => {
  const w = world(t);
  const control = w.control('one', 7001);
  await control.tick();
  const state = control.state();
  assert.equal(state.on, false);
  assert.equal(state.state, 'off');
  assert.equal(state.url, null);
  assert.equal(state.error, null);
  assert.deepEqual(state.devices, []);
  assert.equal(control.trust(), null);
  assert.deepEqual(w.calls.filter(isServe), []);
});

test('on gives exactly one serve call for the repo and trusts the owner', async (t) => {
  const w = world(t);
  const control = w.control('one', 7001);
  await control.turn(true);
  await control.tick();
  await w.later(control);
  assert.deepEqual(w.calls.filter(isServe), [['serve', '--bg', '--https=443', 'http://127.0.0.1:7001']]);
  assert.equal(readSetting(w.home).on, true);
  assert.deepEqual(control.trust(), { origin: ORIGIN, login: LOGIN });
  const state = control.state();
  assert.equal(state.on, true);
  assert.equal(state.state, 'on');
  assert.equal(new URL(state.url).origin, ORIGIN);
  assert.equal(state.login, LOGIN);
  assert.match(state.machine, /maple-desk/u);
  assert.equal(state.error, null);
  assert.deepEqual(state.devices, []);
});

test('off removes every claimed entry and no other, and the claims stay', async (t) => {
  const w = world(t, { serves: [{ port: 10000, target: 9999 }] });
  const one = w.control('one', 7001);
  const two = w.control('two', 7002);
  await one.turn(true);
  await two.tick();
  assert.deepEqual(served(w), [
    [443, 7001],
    [8443, 7002],
    [10000, 9999],
  ]);
  const before = claimed(w);
  await one.turn(false);
  assert.deepEqual(served(w), [[10000, 9999]]);
  assert.deepEqual(claimed(w), before);
  assert.equal(readSetting(w.home).on, false);
  assert.equal(one.state().state, 'off');
  assert.equal(one.trust(), null);
});

test('off trusts nothing before the entries are gone', async (t) => {
  const w = world(t);
  const control = w.control('one', 7001);
  await control.turn(true);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  w.answer = async (args) => {
    if (isOff(args)) await gate;
    return null;
  };
  const turned = control.turn(false);
  await settle();
  const during = control.trust();
  release();
  await turned;
  assert.equal(during, null);
});

test('two controls that claim at the same time get different ports', async (t) => {
  const w = world(t);
  const one = w.control('one', 7001);
  const two = w.control('two', 7002);
  writeSetting(w.home, { on: true });
  await Promise.all([one.tick(), two.tick()]);
  assert.deepEqual(
    claimed(w).map((c) => c.port),
    [443, 8443],
  );
  assert.deepEqual(
    served(w).map(([port]) => port),
    [443, 8443],
  );
  assert.notEqual(one.trust().origin, two.trust().origin);
});

test('a repo gets the same port again after a restart', async (t) => {
  const w = world(t);
  const one = w.control('one', 7001);
  const two = w.control('two', 7002);
  await one.turn(true);
  await two.tick();
  await one.close();
  await two.close();
  assert.deepEqual(served(w), []);
  const again = w.control('two', 7012);
  await again.tick();
  assert.deepEqual(served(w), [[8443, 7012]]);
  assert.equal(again.trust().origin, `${ORIGIN}:8443`);
});

test('close removes its own entry only and leaves the switch on', async (t) => {
  const w = world(t, { serves: [{ port: 10000, target: 9999 }] });
  const one = w.control('one', 7001);
  const two = w.control('two', 7002);
  await one.turn(true);
  await two.tick();
  await one.close();
  assert.deepEqual(served(w), [
    [8443, 7002],
    [10000, 9999],
  ]);
  assert.equal(readSetting(w.home).on, true);
  assert.equal(claims(w.home).length, 2);
});

test('an entry of another program on 443 is left alone and the repo gets 8443', async (t) => {
  const w = world(t, { serves: [{ port: 443, target: 9999 }] });
  const control = w.control('one', 7001);
  await control.turn(true);
  assert.deepEqual(served(w), [
    [443, 9999],
    [8443, 7001],
  ]);
  assert.equal(control.trust().origin, `${ORIGIN}:8443`);
  assert.equal(new URL(control.state().url).origin, `${ORIGIN}:8443`);
  await control.turn(false);
  assert.deepEqual(served(w), [[443, 9999]]);
});

test('a setting changed by another server is followed at the next tick', async (t) => {
  const w = world(t);
  const control = w.control('one', 7001);
  await control.tick();
  writeSetting(w.home, { on: true });
  await control.tick();
  assert.equal(control.state().state, 'on');
  assert.deepEqual(served(w), [[443, 7001]]);
  writeSetting(w.home, { on: false });
  await control.tick();
  assert.equal(control.state().on, false);
  assert.equal(control.state().state, 'off');
  assert.equal(control.trust(), null);
});

test('its own entry is added again when it is missing after 30 s', async (t) => {
  const w = world(t);
  const control = w.control('one', 7001);
  await control.turn(true);
  await w.tailscale.run(['serve', '--https=443', 'off']);
  await w.later(control);
  assert.deepEqual(served(w), [[443, 7001]]);
  assert.equal(w.calls.filter(isServe).length, 2);
});

test('the entry of a dead repo goes after two failed checks and not after one', async (t) => {
  const w = world(t);
  const one = w.control('one', 7001);
  const two = w.control('two', 7002);
  await one.turn(true);
  await two.tick();
  w.dead.add(7002);
  await w.later(one);
  assert.deepEqual(served(w), [
    [443, 7001],
    [8443, 7002],
  ]);
  await w.later(one);
  assert.deepEqual(served(w), [[443, 7001]]);
  assert.equal(claims(w.home).length, 2);
});

test('failed checks that are not in a row leave the entry', async (t) => {
  const w = world(t);
  const one = w.control('one', 7001);
  const two = w.control('two', 7002);
  await one.turn(true);
  await two.tick();
  w.dead.add(7002);
  await w.later(one);
  w.dead.delete(7002);
  await w.later(one);
  w.dead.add(7002);
  await w.later(one);
  assert.deepEqual(served(w), [
    [443, 7001],
    [8443, 7002],
  ]);
});

test('Funnel on a claimed port turns the switch off and keeps the reason', async (t) => {
  const w = world(t);
  const control = w.control('one', 7001);
  await control.turn(true);
  w.tailscale = tailscaleStandIn({ serves: [{ port: 443, target: 7001, funnel: true }] });
  await w.later(control);
  await w.later(control);
  assert.equal(readSetting(w.home).on, false);
  assert.equal(control.state().on, false);
  assert.match(control.state().error.words, /funnel/iu);
  assert.equal(control.trust(), null);
  assert.deepEqual(served(w), []);
  assert.ok(!w.calls.some((args) => args[0] === 'funnel'));
});

const failures = [
  {
    name: 'words',
    stderr: 'the serve config is locked',
    check: (error) => assert.match(error.words, /the serve config is locked/u),
  },
  {
    name: 'link',
    stderr: 'Serve is not enabled. Visit https://login.tailscale.com/f/serve?node=example',
    check: (error) => assert.equal(error.link, 'https://login.tailscale.com/f/serve?node=example'),
  },
  {
    name: 'command',
    stderr: 'Access denied: serve config denied',
    check: (error) => assert.match(error.command, /tailscale set --operator/u),
  },
];

for (const failure of failures) {
  test(`a failed serve gives the state error with the ${failure.name} and trusts nothing`, async (t) => {
    const w = world(t);
    w.answer = (args) => (isServe(args) ? { code: 1, stdout: '', stderr: failure.stderr } : null);
    const control = w.control('one', 7001);
    await control.turn(true);
    const state = control.state();
    assert.equal(state.state, 'error');
    assert.ok(state.error.words);
    failure.check(state.error);
    assert.equal(control.trust(), null);
  });
}

test('a PC that is not signed in shows setup, serves nothing and trusts nothing', async (t) => {
  const w = world(t, { state: 'NeedsLogin' });
  const control = w.control('one', 7001);
  await control.turn(true);
  const state = control.state();
  assert.equal(state.state, 'setup');
  assert.ok(state.steps.some((step) => step.state === 'failed'));
  assert.deepEqual(w.calls.filter(isServe), []);
  assert.equal(control.trust(), null);
});
