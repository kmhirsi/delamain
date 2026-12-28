import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { keptDrafts } from '../codebase/webui-codebase-kept.mjs';
import { estimates, setupEngine } from './setup-engine.mjs';
import { readState, repairOffer, setupBrief, STEPS, stepsOf, writeState } from './setup-state.mjs';

function repo(t, files = { 'src/a.js': 'a\n' }) {
  const root = mkdtempSync(path.join(tmpdir(), 'setup-engine-'));
  t.after(() => removeLater(root));
  write(root, files);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  execFileSync('git', ['-C', root, 'add', '-A']);
  return root;
}

function write(root, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
}

const RULES = [{ name: 'Tests', command: 'npm test', from: 'package.json', on: true }];

function engineOf(root, more = {}) {
  const ran = [];
  const did =
    (id, done) =>
    async ({ input }) => {
      ran.push([id, input]);
      return typeof done === 'function' ? done() : done;
    };
  const work = {
    who: did('who', () => {
      writeState(root, { who: 'team' });
      return { state: 'done', result: 'The whole team' };
    }),
    health: did('health', { state: 'done', result: '6 of 6 ready' }),
    map: did('map', { state: 'review', costUsd: 0.8 }),
    stories: did('stories', { state: 'review', costUsd: 2 }),
    ui: did('ui', { state: 'review', data: { look: {} } }),
    rules: did('rules', { state: 'review', data: { rules: RULES } }),
    board: did('board', { state: 'done', result: 'Board 4 of acme' }),
    ...more.work,
  };
  const accept = Object.fromEntries(
    ['map', 'stories', 'ui', 'rules'].map((id) => [id, did(`accept ${id}`, { state: 'done', result: `${id} kept` })]),
  );
  const { health } = more;
  return { engine: setupEngine({ root, work, accept, run: async () => ({ code: 0 }), health }), ran, did };
}

async function settle(engine) {
  await turn();
  if (engine.running()) {
    await settle(engine);
  }
}

const states = (root) => Object.fromEntries(stepsOf(root).steps.map((step) => [step.id, step.state]));
const names = (ran) => ran.map(([id]) => id);

void test('git is asked once who works here, and again after a press', async (t) => {
  const root = repo(t);
  const { engine } = engineOf(root);
  assert.equal((await engine.read()).who.remote, null);
  execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git']);
  assert.equal((await engine.read()).who.remote, null);
  await engine.act({ act: 'mode', mode: 'stop' });
  assert.equal((await engine.read()).who.remote, 'acme/shop');
});

void test('nothing is written before the first choice, and no other step can go first', async (t) => {
  const root = repo(t);
  const { engine } = engineOf(root);
  assert.equal((await engine.read()).started, false);
  await assert.rejects(engine.act({ act: 'run', step: 'map' }), /First say who sees Delamain/u);
  await assert.rejects(engine.act({ act: 'skip', step: 'who' }), /cannot be skipped/u);
  await assert.rejects(engine.act({ act: 'toString' }), /no such action/u);
  await assert.rejects(engine.act({ act: 'run', step: 'nope' }), /no such step/u);
  assert.equal(readState(root), null);
  assert.equal(setupBrief(root).fresh, true);
});

void test('free steps follow by themselves, and a step that costs money waits for a press', async (t) => {
  const root = repo(t);
  const { engine, ran } = engineOf(root);
  await engine.act({ act: 'run', step: 'who', input: { who: 'team' } });
  await settle(engine);
  assert.deepEqual(names(ran), ['who', 'health']);
  assert.deepEqual(ran[0][1], { who: 'team' });
  const seen = await engine.read();
  assert.equal(seen.steps[seen.at].id, 'map');
  assert.equal(seen.steps[seen.at].state, 'next');
  await engine.act({ act: 'skip', step: 'map' });
  await engine.act({ act: 'skip', step: 'stories' });
  await settle(engine);
  assert.deepEqual(names(ran), ['who', 'health', 'ui']);
  await assert.rejects(engine.act({ act: 'accept', step: 'health' }), /nothing to accept/u);
  await engine.act({ act: 'accept', step: 'ui' });
  await settle(engine);
  assert.equal(states(root).rules, 'review');
  await assert.rejects(
    engine.act({ act: 'accept', step: 'rules', input: { rules: [{ command: '' }] } }),
    /one command/u,
  );
  await engine.act({ act: 'accept', step: 'rules', input: { rules: RULES } });
  await settle(engine);
  assert.equal(states(root).board, 'next', 'the board is never made without a press');
});

void test('an empty project goes past the steps that read code, for free', async (t) => {
  const root = repo(t, { 'README.md': '# x\n' });
  const nothing = { state: 'skipped', result: 'No code to read yet' };
  const { engine } = engineOf(root, {
    work: { map: async () => nothing, stories: async () => nothing, ui: async () => nothing },
  });
  await engine.act({ act: 'run', step: 'who', input: {} });
  await settle(engine);
  assert.deepEqual(
    ['map', 'stories', 'ui', 'rules'].map((id) => states(root)[id]),
    ['skipped', 'skipped', 'skipped', 'review'],
  );
});

void test('Run them all says yes to each result and stops at the board', async (t) => {
  const root = repo(t);
  const { engine, ran } = engineOf(root);
  await engine.act({ act: 'run', step: 'who', input: {} });
  await settle(engine);
  await engine.act({ act: 'mode', mode: 'all' });
  await settle(engine);
  assert.deepEqual(names(ran), [
    'who',
    'health',
    'map',
    'accept map',
    'stories',
    'accept stories',
    'ui',
    'accept ui',
    'rules',
    'accept rules',
  ]);
  assert.deepEqual(ran.at(-1)[1], { rules: RULES });
  assert.deepEqual(Object.values(states(root)), ['done', 'done', 'done', 'done', 'done', 'done', 'next', 'next']);
  assert.equal((await engine.read()).spentUsd, 2.8);
  await assert.rejects(engine.act({ act: 'mode', mode: 'fast' }), /stop or all/u);
});

void test('a step that fails keeps its reason, stops the ones after it, and can be tried again', async (t) => {
  const root = repo(t);
  const answers = [() => assert.fail('no login'), () => ({ state: 'done', result: 'ok' })];
  const { engine } = engineOf(root, { work: { health: async () => answers.shift()() } });
  await engine.act({ act: 'run', step: 'who', input: {} });
  await settle(engine);
  const failed = await engine.read();
  assert.deepEqual([failed.steps[failed.at].id, failed.steps[failed.at].state], ['health', 'failed']);
  assert.equal(failed.steps[failed.at].error, 'no login');
  assert.equal(engine.brief().state, 'failed');
  await engine.act({ act: 'again', step: 'health' });
  await settle(engine);
  assert.equal(states(root).health, 'done');
});

void test('one step at a time, and what runs cannot be skipped', async (t) => {
  const root = repo(t);
  const gate = Promise.withResolvers();
  const { engine } = engineOf(root, {
    work: { health: () => gate.promise.then(() => ({ state: 'done', result: 'ok' })) },
  });
  await engine.act({ act: 'run', step: 'who', input: {} });
  await turn();
  await turn();
  assert.equal(engine.brief().state, 'running');
  await assert.rejects(engine.act({ act: 'run', step: 'map' }), /still works on the step before/u);
  await assert.rejects(engine.act({ act: 'skip', step: 'health' }), /Stop this step/u);
  gate.resolve();
  await settle(engine);
  assert.equal(states(root).health, 'done');
});

void test('a draft that is gone sends the step back to its start, with the reason', async (t) => {
  const root = repo(t);
  writeState(root, { who: 'team', steps: { health: { state: 'done' }, map: { state: 'review' } } });
  const { engine } = engineOf(root);
  const seen = await engine.read();
  assert.deepEqual([seen.steps[seen.at].id, seen.steps[seen.at].state], ['map', 'next']);
  assert.match(seen.steps[seen.at].error, /draft is gone/u);
});

void test('later, close, open and finish decide if the bar is there', async (t) => {
  const root = repo(t);
  const { engine } = engineOf(root);
  await engine.act({ act: 'later' });
  assert.deepEqual([engine.brief().fresh, engine.brief().later], [false, true]);
  await engine.act({ act: 'close' });
  assert.equal(engine.brief(), null);
  await engine.act({ act: 'open' });
  assert.equal(engine.brief().n, 1);
  await engine.act({ act: 'finish' });
  assert.equal(engine.brief(), null);
});

void test('a repo with a real map or a board never sees the setup, one with the starting text does', (t) => {
  const mapped = repo(t, { 'docs/MAP.md': '# Map\n\n## Features\n\n- **Shop**: sells. `src/`\n' });
  assert.equal(setupBrief(mapped), null);
  assert.equal(setupBrief(repo(t, { 'docs/agents/board.json': '{"number":4}' })), null);
  const bare = repo(t, {
    'docs/MAP.md': '# Map\n\n## Features\n\nAdd key modules and feature folders here as the codebase grows.\n',
  });
  assert.equal(setupBrief(bare).of, STEPS.length);
});

void test('checks the setup found by itself are not yet rules a person agreed to', (t) => {
  const root = repo(t);
  writeState(root, { who: 'team' });
  write(root, { 'docs/agents/board.json': JSON.stringify({ swarm: { checks: ['npm test'] } }) });
  assert.equal(states(root).rules, 'next');
  const had = repo(t, { 'docs/agents/board.json': JSON.stringify({ number: 4, swarm: { checks: ['npm test'] } }) });
  writeState(had, {});
  assert.deepEqual([states(had).who, states(had).rules, states(had).board], ['done', 'done', 'done']);
});

void test('a broken state file starts over instead of breaking the page', (t) => {
  const root = repo(t);
  writeState(root, { who: 'team' });
  writeFileSync(path.join(root, '.claude', 'swarm', 'setup.json'), '{ half');
  assert.equal(readState(root), null);
  writeState(root, { later: true });
  assert.equal(JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', 'setup.json'), 'utf8')).later, true);
});

void test('the price of a step grows with the files, near what a real run costs', () => {
  assert.deepEqual(estimates(955), { map: { minutes: 8, usd: 0.9 }, stories: { minutes: 5, usd: 2.9 } });
  assert.deepEqual(estimates(3), { map: { minutes: 2, usd: 0.1 }, stories: { minutes: 3, usd: 0.1 } });
});

const steps = { who: { state: 'done' }, health: { state: 'done' }, map: { state: 'done' }, stories: { state: 'done' } };

void test('while the rules are tried the page is told so, and no second try or yes gets in', async (t) => {
  const waits =
    "const { existsSync } = require('node:fs'); setInterval(() => existsSync('go') && process.exit(), 50);\n";
  const root = repo(t, { 'src/a.js': 'a\n', 'waits.cjs': waits });
  writeState(root, { who: 'team', steps: { ...steps, ui: { state: 'done' }, rules: { state: 'review' } } });
  const { engine } = engineOf(root);
  const rules = [{ name: 'Tests', command: 'node waits.cjs', on: true }];
  const during = await engine.act({ act: 'try', input: { rules } });
  assert.equal(during.trying, true);
  await assert.rejects(engine.act({ act: 'try', input: { rules } }), /still run/u);
  await assert.rejects(engine.act({ act: 'accept', step: 'rules', input: { rules } }), /still run/u);
  write(root, { go: '' });
  const over = await (async function wait() {
    await turn();
    const now = await engine.read();
    return now.trying ? wait() : now;
  })();
  const [rule] = over.steps.find((step) => step.id === 'rules').data.rules;
  assert.deepEqual([rule.on, rule.tried.ok, rule.trying], [true, true, undefined]);
});

void test('a try that was cut off by a restart does not say waits for ever', async (t) => {
  const root = repo(t);
  const cut = [{ name: 'Tests', command: 'npm test', on: true, trying: 'waits' }];
  const rules = { state: 'review', data: { rules: cut } };
  writeState(root, { who: 'team', steps: { ...steps, ui: { state: 'done' }, rules } });
  const read = await engineOf(root).engine.read();
  assert.equal(read.trying, false);
  assert.equal(read.steps.find((step) => step.id === 'rules').data.rules[0].trying, undefined);
});

void test('Stop ends the try, and the rules not tried yet stay as they were', async (t) => {
  const root = repo(t, { 'src/a.js': 'a\n', 'ever.cjs': 'setInterval(() => {}, 1000);\n' });
  writeState(root, { who: 'team', steps: { ...steps, ui: { state: 'done' }, rules: { state: 'review' } } });
  const { engine } = engineOf(root);
  const rules = ['node ever.cjs', 'git --version'].map((command) => ({ name: 'Check', command, on: true }));
  await engine.act({ act: 'try', input: { rules } });
  await engine.act({ act: 'stop-try' });
  const over = await (async function wait() {
    await turn();
    const now = await engine.read();
    return now.trying ? wait() : now;
  })();
  const left = over.steps.find((step) => step.id === 'rules').data.rules;
  assert.deepEqual(
    left.map((rule) => [rule.on, rule.tried, rule.trying]),
    [
      [true, undefined, undefined],
      [true, undefined, undefined],
    ],
  );
});

const REPAIR = {
  checks: [
    { id: 'agent-cli', status: 'pass', detail: '2.1.0' },
    {
      id: 'map-doc',
      status: 'fail',
      detail: 'docs/MAP.md is in a form Architecture cannot draw: 0 of 1 file on the map',
    },
    { id: 'stories-doc', status: 'warn', detail: '2 stories, 3 steps with no link in the code' },
    { id: 'design-spec', status: 'pass', detail: 'docs/design/design-spec.json' },
    { id: 'lint-strict', status: 'pass', detail: 'no weakened rule, warnings denied' },
    {
      id: 'board-config',
      status: 'fail',
      detail: 'board.json lacks: fields.planned.options.tier4, fields.planned.options.tier5',
    },
    { id: 'git-hooks', status: 'fail', detail: 'none' },
  ],
};

const OLD = {
  'src/a.js': 'a\n',
  'docs/MAP.md': '# Map\n\n## Shop\n\nSells.\n',
  'docs/agents/board.json': JSON.stringify({
    owner: 'acme',
    number: 4,
    repo: 'acme/shop',
    swarm: { checks: ['npm test'] },
  }),
};

const live = (checks, id) => ({
  checks: checks.map((check) => (check.id === id ? { ...check, status: 'pass' } : check)),
});

void test('a repo that was set up before is offered a repair with only what is wrong as steps', async (t) => {
  const root = repo(t, OLD);
  let found = null;
  const { engine, ran } = engineOf(root, { health: () => found });
  assert.deepEqual((await engine.read()).repair, { reading: true, left: 0, parts: [] });
  await assert.rejects(engine.act({ act: 'repair' }), /Health is still being read/u);
  assert.equal(readState(root), null);
  found = REPAIR;
  const offer = (await engine.read()).repair;
  assert.equal(offer.left, 3);
  assert.deepEqual(
    offer.parts.filter((part) => !part.ok).map(({ name, words }) => [name, words]),
    [
      ['Architecture', 'The map is in an old form: no file is on it'],
      ['UX', '2 stories, 3 steps with no link in the code'],
      ['Board', 'The board lacks 2 things that Delamain needs'],
    ],
  );
  const begun = await engine.act({ act: 'repair' });
  await settle(engine);
  assert.deepEqual(names(ran), [], 'a map costs money, so it waits for a press');
  assert.deepEqual(
    begun.steps.map((step) => step.state),
    ['done', 'done', 'next', 'next', 'done', 'done', 'next', 'next'],
  );
  assert.deepEqual([begun.steps[begun.at].id, begun.steps[begun.at].anew, begun.repair.left], ['map', true, 3]);
  assert.deepEqual(engine.brief().repair, { left: 3, skipped: 0, total: 3 });
  assert.equal(engine.brief().open.length, STEPS.length, 'no view is dimmed');
});

void test('a repair counts down with what is done, skipped or right by itself, and ends clean', async (t) => {
  const root = repo(t, OLD);
  let found = REPAIR;
  const { engine } = engineOf(root, { health: () => found });
  await engine.act({ act: 'repair' });
  await engine.act({ act: 'run', step: 'map' });
  await settle(engine);
  assert.deepEqual(engine.brief().repair, { left: 3, skipped: 0, total: 3 });
  await engine.act({ act: 'accept', step: 'map' });
  assert.deepEqual(engine.brief().repair, { left: 2, skipped: 0, total: 3 });
  found = live(REPAIR.checks, 'stories-doc');
  assert.deepEqual(engine.brief().repair, { left: 1, skipped: 0, total: 3 }, 'a chat repaired the stories');
  const last = await engine.act({ act: 'skip', step: 'board' });
  assert.equal(last.steps[last.at].id, 'build');
  assert.deepEqual([last.repair.left, last.repair.skipped], [0, 1]);
  await engine.act({ act: 'finish' });
  assert.equal(engine.brief(), null);
  assert.equal(readState(root).repair, null);
  assert.equal((await engine.read()).repair.left, 2, 'what was skipped is offered again');
});

void test('a repair counts a part that Health finds wrong only after it began', async (t) => {
  const root = repo(t, OLD);
  let found = live(REPAIR.checks, 'stories-doc');
  const { engine } = engineOf(root, { health: () => found });
  await engine.act({ act: 'repair' });
  assert.deepEqual(engine.brief().repair, { left: 2, skipped: 0, total: 2 });
  found = REPAIR;
  assert.deepEqual(engine.brief().repair, { left: 3, skipped: 0, total: 3 });
  await engine.act({ act: 'skip', step: 'stories' });
  assert.deepEqual(engine.brief().repair, { left: 2, skipped: 1, total: 3 });
});

void test('a repair keeps a draft that was paid for when it is hidden and opened again', async (t) => {
  const root = repo(t, OLD);
  const { engine } = engineOf(root, { health: () => REPAIR });
  await engine.act({ act: 'repair' });
  keptDrafts('map').set(`${root}\nfirst`, { before: null, after: '# Map\n', diff: '', cost: 1 });
  await engine.act({ act: 'run', step: 'map' });
  await settle(engine);
  await engine.act({ act: 'close' });
  assert.equal(engine.brief(), null);
  await engine.act({ act: 'repair' });
  assert.equal(readState(root).steps.map.state, 'review');
});

void test('in a repair the commands of the repo stay, and open lint rules are asked even in Run them all', async (t) => {
  const root = repo(t, OLD);
  const rules = [{ id: 'eqeqeq', rule: 'eqeqeq', state: 'open' }];
  const checks = [{ id: 'lint-strict', status: 'warn', detail: '1 rule is off', rules }];
  const { engine, ran } = engineOf(root, {
    health: () => ({ checks }),
    work: { rules: async () => ({ state: 'review', data: { rules: [], kept: 1 }, asks: true }) },
  });
  await engine.act({ act: 'repair' });
  await engine.act({ act: 'mode', mode: 'all' });
  await settle(engine);
  const seen = await engine.read();
  assert.deepEqual([seen.steps[seen.at].id, seen.steps[seen.at].state], ['rules', 'review']);
  assert.deepEqual(seen.repair.wrong[0].rules, rules);
  await engine.act({ act: 'accept', step: 'rules' });
  await settle(engine);
  assert.equal(ran.at(-1)[0], 'accept rules');
  assert.equal(ran.at(-1)[1].kept, true);
});

void test('a repo that never met Delamain, a setup still open and a recorded run have no repair', (t) => {
  assert.equal(repairOffer(repo(t), REPAIR), null);
  const open = repo(t, OLD);
  writeState(open, { who: 'team' });
  assert.equal(repairOffer(open, REPAIR), null);
  writeState(open, { finishedAt: 'x' });
  assert.equal(repairOffer(open, REPAIR).left, 3);
  assert.equal(repairOffer(repo(t, { ...OLD, 'webui-data.json': '{}' }), REPAIR), null);
});
