import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runKeys } from '../../runner/files.mjs';
import { REQUEST_FILE } from '../../runner/commands/options.mjs';
import { featuresModel } from '../model/webui-features.mjs';
import { inboxModel } from '../inbox/webui-inbox.mjs';
import { snapshot } from '../model/webui-model.mjs';
import { landingView } from '../inbox/webui-landing.mjs';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const MINUTE = 60e3;

function record(step, state, { since = MINUTE, beat = 5e3, checks = [], reason = null, now = NOW.getTime() } = {}) {
  const at = (ms) => new Date(now - ms).toISOString();
  return { parent: 7, step, state, since: at(since), beat: at(beat), checks, reason };
}

const CHECKS = [
  { name: 'test', bucket: 'pass' },
  { name: 'lint', bucket: 'pass' },
  { name: 'build', bucket: 'pending' },
];

void test('no record gives no view', () => {
  assert.equal(landingView(null, NOW), null);
});

for (const [name, rec, expected] of [
  [
    'catch up',
    record('catchup', 'run'),
    {
      bars: ['run', 'wait', 'wait', 'wait'],
      label: 'catch up · 1 min',
      tone: 'run',
      chip: 'landing',
    },
  ],
  [
    'tests',
    record('tests', 'run', { since: 8 * MINUTE }),
    {
      bars: ['done', 'run', 'wait', 'wait'],
      label: 'tests · 8 min',
      tone: 'run',
      chip: 'landing',
    },
  ],
  [
    'CI',
    record('ci', 'run', { since: 4 * MINUTE, checks: CHECKS }),
    {
      bars: ['done', 'done', 'run', 'wait'],
      label: 'CI 2/3 · 4 min',
      tone: 'run',
      chip: 'waiting for CI',
    },
  ],
  [
    'merged',
    record('merged', 'done', { beat: 60 * MINUTE }),
    { bars: ['done', 'done', 'done', 'done'], label: 'merged', tone: 'done', chip: null },
  ],
  [
    'ready',
    record('ready', 'done', { beat: 60 * MINUTE }),
    { bars: ['done', 'done', 'done', 'wait'], label: 'ready for you', tone: 'done', chip: null },
  ],
  [
    'CI with findings',
    { ...record('ci', 'fixing'), fixes: [61, 62] },
    { bars: ['done', 'done', 'run', 'wait'], label: 'fixing #61 #62', tone: 'run', chip: 'fixing' },
  ],
]) {
  void test(`the step ${name} gives its bars, line, tone and chip`, () => {
    assert.deepEqual(landingView(rec, NOW), expected);
  });
}

void test('a finished catch-up shows catch up and tests as done', () => {
  assert.deepEqual(landingView(record('tests', 'done'), NOW).bars, ['done', 'done', 'wait', 'wait']);
});

for (const [step, bars] of [
  ['catchup', ['bad', 'wait', 'wait', 'wait']],
  ['tests', ['done', 'bad', 'wait', 'wait']],
  ['ci', ['done', 'done', 'bad', 'wait']],
]) {
  void test(`a stale beat on the running step ${step} reads "runner crashed" in red`, () => {
    const view = landingView(record(step, 'run', { since: 10 * MINUTE, beat: 3 * MINUTE }), NOW);
    assert.deepEqual(view, { bars, label: 'runner crashed', tone: 'bad', chip: 'held' });
  });
}

void test('a beat younger than 2 minutes is not a died runner', () => {
  const view = landingView(record('tests', 'run', { since: 8 * MINUTE, beat: 1.5 * MINUTE }), NOW);
  assert.equal(view.tone, 'run');
  assert.equal(view.label, 'tests · 8 min');
});

for (const [name, rec, bars, label] of [
  [
    'a red CI',
    record('ci', 'held', {
      reason: 'CI failed (test)',
      checks: [{ name: 'test', bucket: 'fail' }],
    }),
    ['done', 'done', 'bad', 'wait'],
    'CI failed',
  ],
  [
    'a held PR',
    record('ci', 'held', { reason: 'the PR is not mergeable (CONFLICTING): settle its conflicts' }),
    ['done', 'done', 'bad', 'wait'],
    'held',
  ],
  [
    'failed tests',
    record('tests', 'failed', { reason: 'catch-up gate failed: npm test' }),
    ['done', 'bad', 'wait', 'wait'],
    'tests failed',
  ],
]) {
  void test(`${name} is red and reads "${label}"`, () => {
    assert.deepEqual(landingView(rec, NOW), { bars, label, tone: 'bad', chip: 'held' });
  });
}

void test('a done tests step reads "tests passed", with no age', () => {
  assert.deepEqual(landingView(record('tests', 'done', { since: 190 * MINUTE, beat: 190 * MINUTE }), NOW), {
    bars: ['done', 'done', 'wait', 'wait'],
    label: 'tests passed',
    tone: 'done',
    chip: null,
  });
});

for (const step of ['catchup', 'tests', 'ci', 'merged']) {
  void test(`the done step ${step} shows no minutes`, () => {
    const view = landingView(record(step, 'done', { since: 190 * MINUTE, beat: 190 * MINUTE }), NOW);
    assert.doesNotMatch(view.label, /\bmin\b/u);
  });
}

function tempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-landing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  return root;
}

const board = {
  parent: {
    n: 7,
    title: 'Feature',
    state: 'OPEN',
    pr: { n: 9, url: 'https://x/pull/9', state: 'OPEN' },
  },
  children: [{ n: 8, title: 'Child', state: 'CLOSED', status: 'Done' }],
};

void test('the feature of the view model carries the landing record, or null', (t) => {
  const root = tempRoot(t);
  assert.equal(featuresModel({ root, boards: [board] }).features[0].landing, null);
  const rec = record('ci', 'run', { checks: CHECKS });
  writeFileSync(path.join(root, '.claude', 'swarm', 'p7-landing.json'), JSON.stringify(rec));
  assert.deepEqual(featuresModel({ root, boards: [board] }).features[0].landing, rec);
});

function landingRoot(t) {
  const root = tempRoot(t);
  const dir = path.join(root, '.claude', 'swarm');
  writeFileSync(path.join(dir, 'p7-landing.json'), JSON.stringify(record('tests', 'done', { now: Date.now() })));
  return { root, dir };
}

const writeState = (dir) =>
  writeFileSync(path.join(dir, 'p7.json'), JSON.stringify({ key: 'p7', base: 'parent/7', tickets: {} }));

void test('the landing record counts as a file that is no run state', () => {
  assert.equal(REQUEST_FILE.test('p7-landing.json'), true);
  assert.equal(REQUEST_FILE.test('p7.json'), false);
});

void test('a landing record is no run key, with or without a run of its parent', (t) => {
  const { dir } = landingRoot(t);
  assert.deepEqual(runKeys(dir), []);
  writeState(dir);
  assert.deepEqual(runKeys(dir), ['p7']);
});

void test('the Web UI snapshot lists no run for a landing record', (t) => {
  const { root, dir } = landingRoot(t);
  const alone = snapshot(root, new Date(), {});
  assert.deepEqual(alone.runs, []);
  assert.equal(alone.run, null);
  writeState(dir);
  assert.deepEqual(
    snapshot(root, new Date(), {}).runs.map((r) => r.key),
    ['p7'],
  );
});

void test('swarm.mjs status, peers and gc list no run for a landing record', (t) => {
  const { root } = landingRoot(t);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root, env, stdio: 'pipe' });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r' }));
  const script = path.join(import.meta.dirname, '../..', 'swarm.mjs');
  const swarm = (...args) =>
    execFileSync(process.execPath, [script, ...args], { cwd: root, env, encoding: 'utf8', stdio: 'pipe' });
  assert.equal(swarm('status').trim(), '');
  assert.equal(swarm('status', 'p7-landing').trim(), '');
  assert.deepEqual(JSON.parse(swarm('peers', '--json')), []);
  assert.doesNotMatch(swarm('gc', '--dry'), /p7-landing/u);
});

const feature = (landing, over = {}) => ({
  n: 7,
  title: 'Feature',
  pr: { n: 9, url: 'https://x/pull/9', state: 'OPEN' },
  base: 'parent/7',
  done: 1,
  total: 1,
  costUsd: 0,
  lane: 'pr',
  tickets: [{ n: 8, title: 'Child', state: 'Done', blockedBy: [], openBlockers: [] }],
  landing,
  ...over,
});

const inboxOf = (f) => inboxModel({ features: { features: [f], loose: [] }, now: NOW });

const orchestrated = (f, state) =>
  inboxModel({ features: { features: [f], loose: [] }, now: NOW, orchestrators: [{ parent: 7, state }] });

const ready = (head) => feature({ ...record('ready', 'done'), head });

const kinds = (items) => items.map((i) => i.kind);

void test('only a complete review shows "Ready to review", with an id of its own for each head', () => {
  const [item, ...more] = inboxOf(ready('aaaa1111aaaa'));
  assert.deepEqual([item.kind, more], ['pr', []]);
  assert.deepEqual(item.answers[0].action, { page: 'feature/7?lens=demo' });
  assert.notEqual(item.id, inboxOf(ready('bbbb2222bbbb'))[0].id);
});

void test('an open PR that nothing lands offers to prepare its review, not a review', () => {
  for (const landing of [null, record('tests', 'done')]) {
    const [item, ...more] = inboxOf(feature(landing));
    assert.deepEqual([item.kind, more], ['land', []]);
    assert.deepEqual(item.answers[0], {
      letter: 'A',
      label: 'Prepare the review',
      action: { key: 'p7', action: 'land', args: {} },
    });
  }
});

void test('an open PR asks nothing while its orchestrator works, or while its demo runs', () => {
  assert.deepEqual(orchestrated(feature(null), 'live'), []);
  assert.deepEqual(orchestrated(feature(null), 'idle'), []);
  assert.deepEqual(kinds(orchestrated(feature(null), 'ended')), ['land']);
  const proofs = { 7: { pr: [{ running: true }] } };
  assert.deepEqual(inboxModel({ features: { features: [feature(null)], loose: [] }, now: NOW, proofs }), []);
});

void test('a landing that died offers to go on, one that is held or fixes its findings asks nothing', () => {
  const died = record('ci', 'run', { beat: 3 * MINUTE });
  assert.equal(inboxOf(feature(died))[0].answers[0].label, 'Go on');
  assert.deepEqual(orchestrated(feature(died), 'live'), []);
  assert.deepEqual(inboxOf(feature(record('ci', 'held', { reason: 'no CI checks' }))), []);
  assert.deepEqual(inboxOf(feature(record('ci', 'fixing'))), []);
});

for (const [step, state] of [
  ['catchup', 'run'],
  ['tests', 'run'],
  ['ci', 'run'],
]) {
  void test(`while the landing runs ${step}, no "PR ready" and no "needs you"`, () => {
    const f = feature(record(step, state));
    const inbox = inboxOf(f);
    assert.deepEqual(inbox, []);
  });
}
