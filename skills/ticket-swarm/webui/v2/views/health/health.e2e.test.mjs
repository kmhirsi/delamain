import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runChecks } from '../../../../health/index.mjs';
import { SKILLS } from '../../../../health/coverage-record.mjs';
import { summarize } from '../../../../health/registry.mjs';
import { render, row } from './health.mjs';

class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.dataset = {};
    this.style = { setProperty: (name, value) => (this.style[name] = value) };
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  append(...kids) {
    this.children.push(...kids);
  }

  replaceChildren(...kids) {
    this.children = kids;
  }

  addEventListener(type, listener) {
    this.listeners ??= new Map();
    this.listeners.set(type, listener);
  }

  querySelector() {
    return null;
  }
}

function fakeDom(t) {
  const before = globalThis.document;
  globalThis.document = { createElement: (tag) => new El(tag), createElementNS: (_, tag) => new El(tag) };
  t.after(() => {
    globalThis.document = before;
  });
}

const all = (node) => (node instanceof El ? [node, ...node.children.flatMap(all)] : []);
const texts = (node) => (node instanceof El ? node.children.flatMap(texts) : [String(node)]);
const seen = (node) => texts(node).join(' ').replaceAll(/\s+/gu, ' ').trim();
const by = (node, name, value) => all(node).find((e) => e.attrs.get(name) === value);
const buttonOf = (node, words) => all(node).find((e) => e.tag === 'button' && seen(e) === words);
const classOf = (node, name) => all(node).filter((e) => (e.attrs.get('class') ?? '').split(' ').includes(name));

const check = (id, group, status, more = {}) => ({
  id,
  group,
  title: id,
  blocking: false,
  status,
  detail: `${id} detail`,
  ...more,
});

const HARNESSES = [
  { id: 'antigravity', name: 'Antigravity', required: false, checked: false, bin: 'agy', install: 'install agy now' },
  { id: 'claude', name: 'Claude Code', required: true, checked: true, bin: 'claude', install: 'install claude' },
];

const healthOf = (checks, harnesses = HARNESSES) => ({ ...summarize(checks), harnesses });

const SETUP = [
  check('agent-cli', 'harness', 'pass', { provider: 'claude', title: 'CLI found' }),
  check('agent-signin', 'harness', 'pass', { provider: 'claude', title: 'Signed in' }),
  check('agent-definitions', 'harness', 'fail', {
    provider: 'claude',
    title: 'Swarm agents',
    fix: { command: 'delamain init --target claude' },
  }),
  check('model-check', 'harness', 'skip', { provider: 'claude', title: 'Models answer', optional: true }),
  check('agent-cli', 'harness', 'skip', {
    provider: 'antigravity',
    title: 'CLI found',
    optional: true,
    absent: true,
  }),
  check('git-hooks', 'gates', 'pass'),
  check('suppressions', 'gates', 'fail', { blocking: true }),
  check('pipeline-file', 'swarm', 'pass', { fix: { open: 'docs/agents/pipeline.json' } }),
  check('board-config', 'tracker', 'fail', { fix: { command: 'delamain board setup --owner <owner>' } }),
  check('claude-md', 'context', 'pass'),
  check('glossary', 'context', 'skip', { optional: true }),
  check('map-doc', 'views', 'warn', { view: 'architecture', fix: { prompt: 'Name the missing parts.' } }),
  check('accepted-findings', 'views', 'skip', { view: 'architecture', optional: true }),
  check('stories-doc', 'views', 'fail', { view: 'journeys', fix: { prompt: 'Write the stories.' } }),
  check('design-spec', 'views', 'fail', { view: 'ui', fix: { prompt: 'Read the UI.' } }),
  check('design-report', 'views', 'fail', { view: 'ui', fix: { prompt: 'Read the UI.' } }),
];

function show(t, { checks = SETUP, harnesses = HARNESSES, warnings = [] } = {}) {
  fakeDom(t);
  const calls = { posts: [], drafts: [], modes: [], hashes: [] };
  const el = new El('main');
  const model = { health: healthOf(checks, harnesses), warnings, webui: { repo: 'acme/widget' } };
  const nav = {
    post: (...args) => {
      calls.posts.push(args);
      return Promise.resolve(true);
    },
    draft: (text, more) => {
      calls.drafts.push(text);
      calls.modes.push(more?.mode ?? null);
    },
    go: (hash) => calls.hashes.push(hash),
    redraw: () => render(el, model, nav),
  };
  render(el, model, nav);
  return { el, calls, model };
}

void test('the head names the repo and the hero counts what is set up, without optional checks', (t) => {
  const { el } = show(t);
  assert.match(seen(el), /What widget needs so that agents work well in it\. Set up once\./u);
  const meter = classOf(el, 'meter')[0];
  assert.equal(meter.attrs.get('aria-label'), '5 of 12 set up');
  assert.match(seen(el), /7 things left to set up/u);
  assert.doesNotMatch(seen(el), /score/iu);
});

void test('the hero counts as the badge does: the rows of a tool nobody asked for are left out', (t) => {
  const rows = [check('git-hooks', 'gates', 'pass'), check('agy-agents', 'harness', 'warn', { extra: true })];
  const { el } = show(t, { checks: rows, harnesses: [] });
  assert.equal(classOf(el, 'meter')[0].attrs.get('aria-label'), '1 of 1 set up');
});

void test('copies of Delamain in git are a loud choice above the count: take them out, or keep them', (t) => {
  const choice = { files: 1023, changes: 900, mb: 11, old: true, version: '0.5.0', keep: 'Keep the copies' };
  const rows = [check('own-copies', 'swarm', 'warn', { choice, fix: { command: 'delamain copies out' } })];
  const { el, calls } = show(t, { checks: rows, harnesses: [] });
  assert.match(seen(el), /commits its copies of Delamain, and they are from another version/u);
  assert.match(seen(el), /Updating them to 0\.5\.0 changes 900 of 1,023 files/u);
  const box = classOf(el, 'loud-choice')[0];
  buttonOf(box, 'Take them out').listeners.get('click')();
  assert.deepEqual(calls.posts, [['/action', { action: 'health-fix', id: 'own-copies' }]]);
  buttonOf(box, 'Leave them out of the gates').listeners.get('click')();
  assert.deepEqual(calls.drafts, ['Keep the copies']);
  const kept = show(t, { checks: [check('own-copies', 'swarm', 'pass')], harnesses: [] });
  assert.equal(classOf(kept.el, 'loud-choice').length, 0);
});

void test('a part from another version of Delamain has Update', (t) => {
  const fix = { command: 'delamain init --target claude --force' };
  const { el } = show(t, { checks: [check('own-skills', 'gates', 'warn', { fix })], harnesses: [] });
  assert.ok(buttonOf(el, 'Update'));
});

void test('Set up this repo drafts a prompt in a new Delamain chat, and sends nothing', (t) => {
  const { el, calls } = show(t);
  const setup = buttonOf(el, 'Set up this repo');
  assert.ok(setup, 'a Set up this repo button');
  assert.ok(
    all(setup).some((e) => e.tag === 'img' && e.attrs.get('src') === '/v2/shell/logos/delamain.svg'),
    'it carries the Delamain mark',
  );
  setup.listeners.get('click')();
  assert.equal(calls.drafts.length, 1);
  assert.equal(calls.drafts[0], summarize(SETUP).setup);
  assert.match(calls.drafts[0], /^Finish the Delamain setup of this repo/u);
  assert.match(calls.drafts[0], /Swarm agents \(claude\)/u);
  assert.deepEqual(calls.modes, ['auto'], 'its chat opens on Acts alone');
  assert.deepEqual(calls.posts, []);
  assert.ok(buttonOf(el, 'Copy the command'), 'a Copy the command button');
});

void test('a repo with nothing left reads Ready for agents, with no setup button', (t) => {
  const checks = [check('git-hooks', 'gates', 'pass'), check('glossary', 'context', 'skip', { optional: true })];
  const { el } = show(t, { checks, harnesses: [] });
  assert.match(seen(el), /Ready for agents/u);
  assert.equal(buttonOf(el, 'Set up this repo'), undefined);
  assert.equal(classOf(el, 'meter')[0].attrs.get('data-tone'), 'green');
});

void test('each harness has a tab with its logo, and Claude Code comes first as required', (t) => {
  const { el } = show(t);
  const tabs = classOf(el, 'tab');
  assert.deepEqual(
    tabs.map((e) => e.attrs.get('data-tab')),
    ['claude', 'antigravity'],
  );
  for (const one of tabs) {
    const id = one.attrs.get('data-tab');
    assert.ok(all(one).some((e) => e.tag === 'img' && e.attrs.get('src') === `/v2/shell/logos/${id}.png`));
  }
  assert.match(seen(tabs[0]), /Claude Code 2 of 3/u);
  assert.match(seen(tabs[1]), /Antigravity not installed/u);
  const pane = by(el, 'data-pane', 'claude');
  assert.match(seen(pane), /required/u);
  assert.equal(classOf(pane, 'check').length, 4);
});

void test('an absent harness tab says how to install it and looks again', (t) => {
  const { el, calls } = show(t);
  const tab = classOf(el, 'tab').find((e) => e.attrs.get('data-tab') === 'antigravity');
  tab.listeners.get('click')();
  const pane = by(el, 'data-pane', 'antigravity');
  assert.ok(pane, 'the Antigravity pane shows');
  assert.match(seen(pane), /not on this machine: no agy on PATH/u);
  assert.match(seen(pane), /optional/u);
  assert.ok(buttonOf(pane, 'How to install'));
  buttonOf(pane, 'Look again').listeners.get('click')();
  assert.deepEqual(calls.posts, [['/health-again', {}]]);
  classOf(el, 'tab')
    .find((e) => e.attrs.get('data-tab') === 'claude')
    .listeners.get('click')();
  assert.ok(by(el, 'data-pane', 'claude'), 'the Claude Code pane shows again');
});

void test('the groups sit in two columns, Gates and Agent context left, Swarm and Tracker right', (t) => {
  const { el } = show(t);
  const [cols] = classOf(el, 'hcols');
  const groups = cols.children.map((col) => all(col).flatMap((e) => e.attrs.get('data-group') ?? []));
  assert.deepEqual(groups, [
    ['gates', 'context'],
    ['swarm', 'tracker'],
  ]);
  for (const group of classOf(cols, 'grp')) {
    assert.equal(classOf(group, 'gic').length, 1, 'a group icon');
    assert.ok(classOf(group, 'ri').length > 0, 'a row icon');
  }
  assert.match(seen(by(el, 'data-group', 'gates')), /1 of 2/u);
  assert.match(seen(by(el, 'data-group', 'context')), /✓ 1 of 1/u);
});

const LEVELS = [
  {
    id: 'coding',
    cmd: 'npm test',
    about: 'No command for one file, so agents run all',
    bad: true,
    time: '14 min',
    runs: 6,
  },
  { id: 'ticket', cmd: 'npm test', about: 'The same tests as a feature', bad: true, time: '14 min', runs: 6 },
  { id: 'feature', cmd: 'npm test', about: 'All tests', time: null, runs: 0 },
];

const TESTS = [
  check('tests-split', 'tests', 'fail', { fix: { prompt: 'Split the tests.' }, levels: LEVELS }),
  check('tests-parallel', 'tests', 'warn', { optional: true, fix: { command: 'delamain swarm try-tests two' } }),
  check('tests-flaky', 'tests', 'warn', { link: { text: 'Open #7', href: 'https://example.com/7' } }),
  check('tests-weakened', 'tests', 'pass'),
];

void test('Tests is a section of its own, with the three levels and their times', (t) => {
  const { el } = show(t, { checks: [...SETUP, ...TESTS] });
  const section = by(el, 'data-group', 'tests');
  assert.equal(all(classOf(el, 'hcols')[0]).includes(section), false, 'it is in no column');
  assert.equal(classOf(section, 'check').length, 4);
  const levels = classOf(section, 'ts-l');
  assert.deepEqual(
    levels.map((e) => e.attrs.has('data-bad')),
    [true, true, false],
  );
  assert.match(seen(levels[0]), /While coding 14 min npm test .* last 6 runs/u);
  assert.match(seen(levels[2]), /To finish a feature no runs yet npm test All tests$/u);
  assert.match(seen(el), /1 of 3/u, 'a try that never ran is not counted');
});

void test('a row of Tests asks an agent, tries it, or opens the issue', async (t) => {
  const { el, calls } = show(t, { checks: [...SETUP, ...TESTS] });
  assert.ok(buttonOf(by(el, 'data-check', 'tests-split'), 'Split them'));
  const link = all(by(el, 'data-check', 'tests-flaky')).find((e) => e.tag === 'a');
  assert.equal(link.attrs.get('href'), 'https://example.com/7');
  buttonOf(by(el, 'data-check', 'tests-parallel'), 'Try it').listeners.get('click')();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(
    calls.posts.map(([where]) => where),
    ['/action', '/health-again'],
    'the row says that it runs as soon as it does',
  );
});

void test('a blocking fail says it blocks Start, and an optional row is tagged', (t) => {
  const { el } = show(t);
  assert.match(seen(by(el, 'data-check', 'suppressions')), /blocks Start/u);
  assert.match(seen(by(el, 'data-check', 'glossary')), /optional/u);
});

void test('a command fix with no values runs at once, with its provider; one with values is shown to copy', (t) => {
  const { el, calls } = show(t);
  const agents = all(el).find((e) => e.attrs.get('data-check') === 'agent-definitions');
  buttonOf(agents, 'Install agents').listeners.get('click')();
  assert.deepEqual(calls.posts, [['/action', { action: 'health-fix', id: 'agent-definitions', provider: 'claude' }]]);
  const board = by(el, 'data-check', 'board-config');
  assert.ok(buttonOf(board, 'Copy'), 'a Copy button');
  assert.equal(buttonOf(board, 'Create the board'), undefined);
});

void test('Check models posts the provider and the check', (t) => {
  const { el, calls } = show(t);
  const models = all(el).find((e) => e.attrs.get('data-check') === 'model-check');
  buttonOf(models, 'Check models').listeners.get('click')();
  assert.deepEqual(calls.posts, [['/health-run', { provider: 'claude', check: 'model-check' }]]);
});

void test('the three view cards open their views and draft what is missing', (t) => {
  const { el, calls } = show(t);
  const cards = classOf(el, 'vw');
  assert.deepEqual(
    cards.map((e) => e.attrs.get('data-view')),
    ['architecture', 'journeys', 'ui'],
  );
  for (const card of cards) {
    buttonOf(card, 'Open the view').listeners.get('click')();
  }
  assert.deepEqual(calls.hashes, ['#codebase', '#design', '#ui']);
  assert.match(seen(cards[0]), /docs\/MAP\.md/u);
  assert.match(seen(cards[2]), /docs\/design\/design-spec\.json/u);
  buttonOf(cards[0], 'Update the map').listeners.get('click')();
  buttonOf(cards[1], 'Write the stories').listeners.get('click')();
  buttonOf(cards[2], 'Read the UI').listeners.get('click')();
  buttonOf(el, 'Write all three').listeners.get('click')();
  assert.deepEqual(calls.drafts.slice(0, 3), ['Name the missing parts.', 'Write the stories.', 'Read the UI.']);
  assert.match(calls.drafts[3], /1\. Name the missing parts\.\n2\. Write the stories\.\n3\. Read the UI\./u);
  assert.deepEqual(calls.posts, []);
});

void test('the Start strip lists what Start checks, and the tidy line cleans up', (t) => {
  const warnings = [
    { id: 'stale', text: '3 stale worktrees', command: 'swarm.mjs gc' },
    { id: 'branches', text: '4 merged branches' },
    { id: 'disk-space', text: 'Low disk space' },
  ];
  const { el, calls } = show(t, { warnings });
  const [strip] = classOf(el, 'strip');
  assert.match(seen(strip), /Checked when you press Start, not here/u);
  assert.match(seen(strip), /Gates are green on main/u);
  assert.match(seen(strip), /A planned model on each ticket/u);
  assert.match(seen(strip), /Plan usage shown in the status bar/u);
  assert.equal(
    all(strip)
      .find((e) => e.tag === 'a')
      .attrs.get('href'),
    '#map',
  );
  const tidy = by(el, 'data-check', 'stale');
  assert.match(seen(tidy), /Tidy up/u);
  buttonOf(tidy, 'Clean up').listeners.get('click')();
  assert.deepEqual(calls.posts, [['/action', { key: null, action: 'gc', args: {} }]]);
  assert.doesNotMatch(seen(el), /merged branches/u);
  assert.match(seen(el), /Low disk space/u);
});

void test('the row export draws one check for other views', (t) => {
  fakeDom(t);
  const item = row({
    id: 'node',
    group: 'tools',
    status: 'pass',
    title: 'Node on the PATH',
    detail: 'v22',
    machine: true,
  });
  assert.match(seen(item), /Node on the PATH this machine v22/u);
});

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'v2-health-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = { owner: 'acme', number: 9, repo: 'acme/widget', projectId: 'PVT_acme', fields: {} };
  const files = {
    'docs/agents/board.json': JSON.stringify({
      ...config,
      swarm: { checks: ['gate'], provider: 'claude', backup: 'antigravity', agyBin: 'agy-fake' },
    }),
    'agy-fake': '',
  };
  for (const dir of ['.claude/skills', '.agents/skills']) {
    for (const name of SKILLS) {
      files[`${dir}/${name}/SKILL.md`] = `# ${name}\n`;
    }
  }
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

const fakeExec = (command, args = []) => {
  const agy = /agy/iu.test(path.basename(String(command)));
  if (args.map(String).includes('--version')) {
    return agy ? '1.5.24\n' : '2.0.31 (Claude Code)\n';
  }
  return agy ? 'signed in\n' : '{"loggedIn":true}';
};

void test('the real harness checks give one tab per harness and rows in each pane', (t) => {
  const root = repo(t);
  const health = runChecks({ root, exec: fakeExec, only: ['harness'] });
  fakeDom(t);
  const el = new El('main');
  render(el, { health, warnings: [] }, { post: () => Promise.resolve(true), redraw: () => {} });
  const ids = classOf(el, 'tab').map((e) => e.attrs.get('data-tab'));
  assert.equal(ids[0], 'claude');
  assert.ok(ids.includes('antigravity'), `tabs: ${ids.join(', ')}`);
  const pane = by(el, 'data-pane', 'claude');
  assert.ok(classOf(pane, 'check').length >= 3, seen(pane));
  assert.ok(by(pane, 'data-check', 'agent-cli'));
});

const rule = (name, state, more = {}) => ({ id: `${name} off`, rule: name, level: 'off', scope: '', state, ...more });

test('a lint rule that is off is accepted with a reason, or turned on, from its row', async (t) => {
  const rules = [
    rule('no-magic-numbers', 'accepted', { reason: 'Game numbers are the design' }),
    rule('no-named-export', 'left', { opposite: 'no-default-export' }),
    rule('max-statements', 'open'),
    rule('id-length', 'open'),
  ];
  const { el, calls } = show(t, { checks: [check('lint-strict', 'gates', 'warn', { rules })] });
  const list = classOf(el, 'lint-rules')[0];
  assert.match(seen(list), /Give a reason or turn it on: 2 left/u);
  assert.match(seen(by(list, 'data-rule', 'no-magic-numbers off')), /Game numbers are the design Accepted Take back/u);
  assert.match(seen(by(list, 'data-rule', 'no-named-export off')), /Cannot be on with no-default-export Left out/u);
  const own = by(list, 'data-rule', 'max-statements off');
  await buttonOf(own, 'Accept').listeners.get('click')();
  assert.deepEqual(calls.posts, [], 'nothing is accepted with no reason');
  const type = (key, words) => {
    const box = by(list, 'data-reason', key);
    box.value = words;
    box.listeners.get('input')();
  };
  type('max-statements off', 'The game loop reads better whole');
  await buttonOf(own, 'Accept').listeners.get('click')();
  await buttonOf(own, 'Turn it on').listeners.get('click')();
  type('all:', 'Style only');
  await buttonOf(list, 'Accept all 2').listeners.get('click')();
  assert.deepEqual(calls.posts, [
    ['/health-lint', { act: 'accept', ids: ['max-statements off'], reason: 'The game loop reads better whole' }],
    ['/health-lint', { act: 'on', ids: ['max-statements off'] }],
    ['/health-lint', { act: 'accept', ids: ['max-statements off', 'id-length off'], reason: 'Style only' }],
  ]);
});
