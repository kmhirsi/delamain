import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureRunOf, captureRuns, screenName } from './webui-journeys-run.mjs';

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'journeys-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  mkdirSync(path.join(root, '.claude', 'journeys'), { recursive: true });
  return root;
}

const capture = [
  'capture: stories plan-a-feature, run-a-command',
  'capture: screens web-pc-dark, web-mobile-dark',
  'web-pc-dark: Plan a feature',
  '  [web-pc-dark/plan-a-feature] 2 steps',
  'web-mobile-dark: Plan a feature',
  '  [web-mobile-dark/plan-a-feature] 2 steps',
  '  [web-pc-dark/plan-a-feature] step open',
  '  [web-mobile-dark/plan-a-feature] step open',
  '  [web-pc-dark/plan-a-feature] step send: FAILED, the button never showed',
  '  [web-pc-dark/plan-a-feature] no stale pin',
];

void test('screenName names a screen by its kind and scheme', () => {
  assert.equal(screenName('web-pc-dark'), 'PC web · dark');
  assert.equal(screenName('web-mobile-light'), 'Mobile web · light');
  assert.equal(screenName('elsewhere'), 'elsewhere');
});

void test('a running capture shows a bar per story, its steps and each frame as it is kept', () => {
  const run = captureRunOf(capture.join('\n'), { running: true });
  assert.equal(run.status, 'running');
  assert.deepEqual(
    run.bars.map(({ id, done, total, failed, state }) => ({ id, done, total, failed, state })),
    [
      { id: 'plan-a-feature', done: 3, total: 4, failed: 1, state: 'failed' },
      { id: 'run-a-command', done: 0, total: 0, failed: 0, state: 'next' },
    ],
  );
  assert.equal(run.bars[0].name, 'Plan a feature');
  assert.deepEqual(
    run.steps.map((step) => step.state),
    ['done', 'running', 'next'],
  );
  assert.equal(run.kept, 3);
  assert.equal(run.failed, 1);
  assert.deepEqual(
    run.frames.map((frame) => [frame.file, frame.failed]),
    [
      ['plan-a-feature/send.png', true],
      ['variants/web-mobile-dark/plan-a-feature/open.png', false],
      ['plan-a-feature/open.png', false],
    ],
    'newest first, in the folder of each screen',
  );
  assert.deepEqual(
    run.feed.map((row) => row.verb),
    ['opens', 'opens', 'keeps', 'keeps', 'fails'],
  );
  assert.match(run.feed.at(-1).text, /PC web · dark · Plan a feature · send: the button never showed/u);
  assert.equal(run.error, null);
});

void test('a capture is done once it writes the report, and stopped with the reason when it does not', () => {
  const done = captureRunOf(
    [
      'capture: stories run-a-command',
      'capture: screens web-pc-dark',
      'web-pc-dark: Run a command',
      '  [web-pc-dark/run-a-command] 1 steps',
      '  [web-pc-dark/run-a-command] step go',
      '  [web-pc-dark/run-a-command] no stale pin',
      'wrote /repo/.claude/journeys/index.html',
    ].join('\n'),
  );
  assert.equal(done.status, 'done');
  assert.equal(done.bars[0].state, 'done');
  assert.deepEqual(
    done.steps.map((step) => step.state),
    ['done', 'done', 'done'],
  );
  const stopped = captureRunOf(`${capture.join('\n')}\nError: the browser could not start\n`);
  assert.equal(stopped.status, 'failed');
  assert.equal(stopped.error, 'Error: the browser could not start');
  assert.equal(stopped.steps[1].state, 'failed');
});

void test('a walk of another app shows a bar per screen, and the frames it keeps', () => {
  const lines = [
    'explore: starting the vite app in web on port 5300',
    '  [web-pc-dark] up to 40 places',
    'web-pc-dark: Home',
    '  [web-pc-dark] kept explore/000.jpg',
    'web-pc-dark: Settings',
    '  [web-pc-dark] kept explore/001.jpg',
    '  [web-pc-light] 2 places',
    'web-pc-light: Home',
    '  [web-pc-light] kept variants/web-pc-light/explore/000.jpg',
  ];
  const run = captureRunOf(lines.join('\n'), { kind: 'explore', running: true });
  assert.equal(run.unit, 'places');
  assert.deepEqual(
    run.bars.map(({ id, done, total, state }) => [id, done, total, state]),
    [
      ['web-pc-dark', 2, 2, 'done'],
      ['web-pc-light', 1, 2, 'running'],
      ['web-mobile-dark', 0, 0, 'next'],
      ['web-mobile-light', 0, 0, 'next'],
    ],
  );
  assert.deepEqual(
    run.steps.map((step) => step.state),
    ['done', 'done', 'done', 'running', 'next'],
  );
  assert.equal(run.frames[0].file, 'variants/web-pc-light/explore/000.jpg');
  assert.equal(run.frames[0].label, 'PC web · light · Home');
  const none = captureRunOf('explore: no web app found in this repo\n', { kind: 'explore' });
  assert.equal(none.status, 'failed');
  assert.equal(none.error, 'no web app found in this repo');
});

void test('captureRuns keeps a history of runs and settles one when its process ends', (t) => {
  const root = repo(t);
  const since = '2026-12-17T10:00:00.000Z';
  const now = Date.parse('2026-12-17T10:01:00.000Z');
  const out = path.join(root, '.claude', 'journeys.out');
  writeFileSync(out, `${capture.slice(0, 8).join('\n')}\n`);
  const shot = path.join(root, '.claude', 'journeys', 'plan-a-feature', 'open.png');
  mkdirSync(path.dirname(shot), { recursive: true });
  writeFileSync(shot, 'png');
  utimesSync(shot, new Date(since), new Date('2026-12-17T10:00:20.000Z'));
  const busy = captureRuns(root, { since, stories: [], parent: 7 }, { now });
  assert.equal(busy.run.status, 'running');
  assert.equal(busy.run.parent, 7);
  assert.deepEqual(busy.earlier, []);
  assert.equal(busy.run.frames.at(-1).url, '/journeys/plan-a-feature/open.png');
  assert.equal(busy.run.feed.find((row) => row.file === 'plan-a-feature/open.png').t, '2026-12-17T10:00:20.000Z');
  writeFileSync(out, `${capture.join('\n')}\nwrote index.html\n`);
  utimesSync(out, new Date(now), new Date('2026-12-17T10:02:00.000Z'));
  const ended = captureRuns(root, null, { now: Date.parse('2026-12-17T10:03:00.000Z') });
  assert.equal(ended.run.status, 'done');
  assert.equal(ended.run.endedAt, '2026-12-17T10:02:00.000Z');
  const saved = JSON.parse(readFileSync(path.join(root, '.claude', 'journeys-runs.json'), 'utf8'));
  assert.deepEqual(
    saved.map(({ status, kept, failed }) => ({ status, kept, failed })),
    [{ status: 'done', kept: 3, failed: 1 }],
  );
  const later = captureRuns(root, null, { now: Date.parse('2026-12-17T11:00:00.000Z') });
  assert.equal(later.run, null, 'an old run leaves the panel');
  assert.equal(later.earlier.length, 1);
  assert.equal(later.earlier[0].kind, 'capture');
});

void test('captureRuns writes nothing while no capture has run', (t) => {
  const root = repo(t);
  assert.deepEqual(captureRuns(root, null), { run: null, earlier: [] });
  assert.equal(existsSync(path.join(root, '.claude', 'journeys-runs.json')), false);
});

void test('a step the screen cannot do is a line of its own, and is not a failure', () => {
  const lines = [
    'capture: stories plan-a-feature',
    'capture: screens web-mobile-dark',
    'web-mobile-dark: Plan a feature',
    '  [web-mobile-dark/plan-a-feature] 2 steps',
    '  [web-mobile-dark/plan-a-feature] step open: diverged, #bell is in the page and hidden by .titlebar at (width < 900px).',
  ];
  const run = captureRunOf(lines.join('\n'), { running: true });
  assert.equal(run.failed, 0);
  assert.deepEqual(
    run.feed.find((one) => one.verb === 'misses'),
    {
      verb: 'misses',
      text: 'Mobile web · dark · Plan a feature · open: #bell is in the page and hidden by .titlebar at (width < 900px).',
      file: 'variants/web-mobile-dark/plan-a-feature/open.png',
    },
  );
});
