import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { issueUrl } from './router.mjs';
import { keyAction, matchCommands } from './commands.mjs';
import { nodeLabel } from '../views/feature/graph.mjs';

const ticket = (n, title, more = {}) => ({
  n,
  title,
  state: 'Ready',
  status: 'Ready',
  phase: null,
  run: null,
  planned: 'Tier 1',
  round: 0,
  costUsd: 0,
  blockedBy: [],
  ...more,
});

const model = () => ({
  features: [
    {
      n: 312,
      title: 'Swarm Web UI',
      status: 'In progress',
      pr: null,
      base: 'parent/312',
      behind: 0,
      done: 0,
      total: 2,
      costUsd: 0,
      lane: 'planned',
      tickets: [ticket(314, 'Shared marks'), ticket(316, 'Feature graph', { blockedBy: [314] })],
    },
  ],
  loose: [ticket(401, 'Loose cleanup')],
  shipped: [],
  warnings: [],
  decisions: [],
  runs: [],
  run: null,
  peers: [],
  stale: [],
});

function assertCommands(list) {
  for (const command of list) {
    assert.equal(typeof command.id, 'string');
    assert.equal(typeof command.label, 'string');
    assert.equal(typeof command.run, 'function');
  }
  assert.equal(new Set(list.map((c) => c.id)).size, list.length, 'the ids are unique');
}

void test('a ticket number lists that ticket first', () => {
  const list = matchCommands('316', model());
  assertCommands(list);
  assert.match(list[0].label, /316/u);
  assert.match(list[0].label, /Feature graph/u);
  assert.ok(!list.some((c) => c.label.includes('Shared marks')));
});

void test('a part of a title lists the tickets that hold it, in any case', () => {
  for (const query of ['graph', 'GRAPH', 'ture gra']) {
    const list = matchCommands(query, model());
    assertCommands(list);
    assert.match(list[0]?.label ?? '', /Feature graph/u, query);
    assert.ok(!list.some((c) => c.label.includes('Loose cleanup')), query);
  }
});

void test('a loose ticket is found too', () => {
  assert.match(matchCommands('cleanup', model())[0]?.label ?? '', /Loose cleanup/u);
});

void test('the box lists actions: a view name finds the action for that view', () => {
  for (const view of ['inbox', 'health']) {
    const list = matchCommands(view, model());
    assertCommands(list);
    assert.match(list[0]?.label ?? '', new RegExp(view, 'iu'));
  }
});

void test('a query that fits nothing lists nothing', () => {
  assert.deepEqual(matchCommands('zzqqxx', model()), []);
});

void test('the first command of a ticket goes to that ticket in its feature', (t) => {
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'location');
    Reflect.deleteProperty(globalThis, 'window');
  });
  const location = { hash: '' };
  Object.assign(globalThis, { location, window: { location } });
  matchCommands('316', model())[0].run();
  assert.match(location.hash, /^#feature\/312\?.*316/u);
});

const SEQUENCES = [
  (a, b) => `${a} ${b}`,
  (a, b) => `${a}${b}`,
  (a, b) => `${a.toUpperCase()} ${b.toUpperCase()}`,
  (a, b) => `${a.toUpperCase()}${b.toUpperCase()}`,
  (a, b) => [a, b],
];
const form = () => SEQUENCES.find((f) => /map/iu.test(keyAction(f('g', 'm'), 'inbox') ?? '')) ?? SEQUENCES[0];

void test('G then M, I, P, A, N, H goes to the view', () => {
  const write = form();
  const views = { m: 'map', i: 'inbox', p: 'plan', a: 'agents', n: 'insights', h: 'health' };
  for (const [key, view] of Object.entries(views)) {
    for (const from of ['map', 'feature', 'inbox']) {
      const action = keyAction(write('g', key), from);
      assert.match(String(action).toLowerCase(), new RegExp(view, 'u'), `g ${key} in ${from}`);
    }
  }
});

void test('a key with no binding does nothing', () => {
  const write = form();
  assert.equal(keyAction(write('g', 'q'), 'map'), null);
  assert.equal(keyAction('q', 'map'), null);
  assert.equal(keyAction('m', 'map'), null);
});

void test('arrows, Enter and Escape each have their own action on a graph', () => {
  const single = Array.isArray(form()('g', 'm')) ? (key) => [key] : (key) => key;
  for (const view of ['map', 'feature']) {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape'];
    const actions = keys.map((key) => keyAction(single(key), view));
    for (const [i, action] of actions.entries()) {
      assert.equal(typeof action, 'string', `${keys[i]} in ${view}`);
    }
    assert.equal(new Set(actions).size, keys.length, view);
  }
});

void test('a node label says the number, title, state, round and tier', () => {
  const t = ticket(316, 'Feature graph', {
    state: 'In review',
    status: 'In review',
    round: 3,
    tier: { model: 'tier1', effort: 'high' },
  });
  assert.equal(nodeLabel(t), '#316, Feature graph, in review, round 3, Tier 1 high');
});

void test('a node label follows the state and the tier of the ticket', () => {
  const t = ticket(7, 'Branches', {
    state: 'blocked',
    status: 'In progress',
    phase: 'blocked',
    planned: 'Tier 2',
    round: 2,
    tier: { model: 'tier2', effort: 'xhigh' },
  });
  assert.equal(nodeLabel(t), '#7, Branches, stopped, round 2, Tier 2 xhigh');
});

void test('a node label of a ticket with no round names no round and no missing value', () => {
  const label = nodeLabel(ticket(318, 'Branches'));
  assert.ok(label.startsWith('#318, Branches, ready'), label);
  assert.doesNotMatch(label, /round|undefined|null/u);
});

void test('focus rings are 2 px blue, and no style removes them', () => {
  const dir = new URL('../', import.meta.url);
  const css = readdirSync(dir, { recursive: true })
    .map((name) => String(name).replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(new URL(name, dir), 'utf8'))
    .join('\n');
  assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*(?:2px|0\.125rem) solid var\(--blue\)/u);
  assert.doesNotMatch(css, /outline:\s*(?:none|0)\s*[;}]/u);
});

const shippedModel = (repo) => ({
  ...model(),
  shipped: [{ n: 92, title: 'Shipped thing', total: 1, rounds: 1, costUsd: 1, closedAt: null, pr: null }],
  webui: { repo },
});

function recorder() {
  const calls = { go: [], open: [], repos: [] };
  const app = {
    go: (hash) => calls.go.push(hash),
    open: (url) => calls.open.push(url),
    panel: () => {},
    post: () => {},
    repos: () => calls.repos.push(true),
  };
  return { app, calls };
}

void test('Switch repo opens the repo menu, which a phone has no title bar name for', () => {
  const { app, calls } = recorder();
  const [command] = matchCommands('switch repo', model());
  assert.equal(command.label, 'Switch repo');
  command.run(app);
  assert.deepEqual(calls.repos, [true]);
});

void test('Switch branch opens the branch menu, which a phone has no title bar button for', () => {
  const opened = [];
  const [command] = matchCommands('switch branch', model());
  assert.equal(command.label, 'Switch branch');
  command.run({ go() {}, open() {}, panel() {}, post() {}, branches: () => opened.push(true) });
  assert.deepEqual(opened, [true]);
});

void test('issueUrl is the GitHub issue of the repo, and null with no repo', () => {
  assert.equal(issueUrl('owner/name', 92), 'https://github.com/owner/name/issues/92');
  assert.equal(issueUrl(null, 92), null);
  assert.equal(issueUrl(undefined, 92), null);
  assert.equal(issueUrl('', 92), null);
});

void test('the entry of a shipped feature opens its issue and does not leave the view', () => {
  const { app, calls } = recorder();
  matchCommands('92', shippedModel('owner/name'))[0].run(app);
  assert.deepEqual(calls, { go: [], open: ['https://github.com/owner/name/issues/92'], repos: [] });
});

void test('the entry of a shipped feature opens no address with no repo', () => {
  const { app, calls } = recorder();
  for (const command of matchCommands('92', shippedModel(null))) {
    command.run(app);
  }
  assert.deepEqual(calls.open, []);
});

void test('the entry of an open feature still goes to the Feature view', () => {
  const { app, calls } = recorder();
  matchCommands('312', shippedModel('owner/name'))[0].run(app);
  assert.deepEqual(calls, { go: ['#feature/312'], open: [], repos: [] });
});

test('in the Design view the arrows walk the steps of a story, and 0 fits the map', () => {
  assert.equal(keyAction(['ArrowRight'], 'design'), 'step:next');
  assert.equal(keyAction(['ArrowLeft'], 'design'), 'step:back');
  assert.equal(keyAction(['0'], 'design'), 'fit');
  assert.notEqual(keyAction(['ArrowRight'], 'insights'), 'step:next');
});

test('a view seated in a feature or a plan brings its keys, and the host keeps its others', () => {
  assert.equal(keyAction(['ArrowRight'], 'feature', 'design'), 'step:next');
  assert.equal(keyAction(['ArrowUp'], 'feature', 'design'), 'move:up');
  assert.equal(keyAction(['ArrowRight'], 'feature', null), 'move:right');
  assert.equal(keyAction(['ArrowLeft'], 'plan', 'design'), 'step:back');
  assert.equal(keyAction(['0'], 'plan', 'design'), 'fit');
  assert.equal(keyAction(['0'], 'plan', 'codebase'), 'fit');
  assert.equal(keyAction(['y'], 'plan', 'design'), 'accept');
  assert.equal(keyAction(['0'], 'plan', null), null);
});

test('in the Plan view Y accepts the recommended answer and N goes to the next thing that needs the owner', () => {
  assert.equal(keyAction(['y'], 'plan'), 'accept');
  assert.equal(keyAction(['n'], 'plan'), 'next-part');
  assert.notEqual(keyAction(['n'], 'insights'), 'next-part');
});

void test('the box has Go to Remote control, and it goes to the view', () => {
  const { app, calls } = recorder();
  const command = matchCommands('remote control', model()).find((c) => c.label === 'Go to Remote control');
  assert.ok(command, 'the command is listed');
  command.run(app);
  assert.deepEqual(calls.go, ['#remote']);
});
