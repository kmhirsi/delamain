import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RUNS_FILE, specRunOf, specRuns } from './webui-design-spec-run.mjs';

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'design-spec-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}

function ticking() {
  let at = Date.parse('2026-12-17T10:00:00.000Z');
  return () => {
    at += 1000;
    return new Date(at);
  };
}

const told = [
  { at: 'list', listed: 12, excluded: 2, scanned: 10, t: '2026-12-17T10:00:01.000Z' },
  { at: 'stacks', stacks: [{ label: 'CSS and markup', files: 4, read: 4 }], t: '2026-12-17T10:00:02.000Z' },
  { at: 'read', file: 'app.css', values: 7, read: 1, t: '2026-12-17T10:00:03.000Z' },
  { at: 'read', file: 'page.css', values: 3, read: 2, t: '2026-12-17T10:00:04.000Z' },
];

const finished = [
  ...told,
  { at: 'values', read: 2, values: 10, scanned: 10, t: '2026-12-17T10:00:05.000Z' },
  { at: 'census', skipped: true, t: '2026-12-17T10:00:06.000Z' },
  { at: 'infer', tokens: 4, literals: 1, near: 2, t: '2026-12-17T10:00:07.000Z' },
  {
    at: 'grade',
    letter: 'B',
    score: 88,
    verdict: 'clean',
    checks: [{ title: 'Tokens', weight: 2, score: 90, status: 'pass' }],
    t: '2026-12-17T10:00:08.000Z',
  },
];

void test('a read under way marks the steps done so far and counts the files read', () => {
  const run = specRunOf({ status: 'running', startedAt: '2026-12-17T10:00:00.000Z', events: told });
  assert.deepEqual(
    run.steps.map((s) => s.state),
    ['done', 'done', 'running', 'next', 'next', 'next'],
  );
  assert.equal(run.steps[0].detail, '10 of 12 files to read · 2 left out');
  assert.equal(run.steps[2].detail, '2 files read so far');
  assert.equal(run.steps[1].startedAt, '2026-12-17T10:00:01.000Z');
  assert.deepEqual(run.stacks, [{ label: 'CSS and markup', files: 4, read: 4 }]);
  assert.deepEqual(
    run.feed.map((row) => `${row.verb} ${row.text}`),
    [
      'lists 12 files, 2 left out',
      'finds CSS and markup · 4 files',
      'reads app.css · 7 values',
      'reads page.css · 3 values',
    ],
  );
  assert.equal(run.grade, null);
  assert.equal(run.files, null);
});

void test('a finished read shows every step, the checks and the grade', () => {
  const run = specRunOf({
    status: 'done',
    startedAt: '2026-12-17T10:00:00.000Z',
    endedAt: '2026-12-17T10:00:09.000Z',
    events: finished,
  });
  assert.ok(run.steps.every((s) => s.state === 'done'));
  assert.equal(run.steps[3].detail, 'No web pages: left out');
  assert.equal(run.steps[5].detail, 'B · 88 · Clean');
  assert.deepEqual(run.grade, { letter: 'B', score: 88, verdict: 'clean' });
  assert.deepEqual(run.files, { read: 2, scanned: 10, values: 10 });
  assert.equal(run.checks.length, 1);
  assert.equal(run.feed.at(-1).text, 'B 88: Clean');
});

void test('a read that stops marks its first missing step failed', () => {
  const run = specRunOf({ status: 'failed', startedAt: '2026-12-17T10:00:00.000Z', events: told.slice(0, 1) });
  assert.equal(run.steps[1].state, 'failed');
  assert.equal(run.steps[2].state, 'next');
});

void test('runs keep the current read live and save each finished one as an earlier read', (t) => {
  const root = repo(t);
  const runs = specRuns(root, { clock: ticking() });
  assert.deepEqual(runs.status(), { run: null, earlier: [] });
  const one = runs.start('main');
  for (const event of told) {
    one.told(event);
  }
  one.told({ nothing: true });
  assert.equal(runs.status().run.status, 'running');
  assert.equal(runs.status().run.steps[2].state, 'running');
  for (const event of finished.slice(told.length)) {
    one.told(event);
  }
  one.end();
  const after = runs.status();
  assert.equal(after.run.status, 'done');
  assert.deepEqual(after.earlier, []);
  const saved = JSON.parse(readFileSync(path.join(root, RUNS_FILE), 'utf8'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].branch, 'main');
  assert.deepEqual(saved[0].grade, { letter: 'B', score: 88, verdict: 'clean' });
  const two = runs.start(null);
  two.end(new Error('spec.mjs stopped'));
  const last = runs.status();
  assert.equal(last.run.status, 'failed');
  assert.equal(last.run.error, 'spec.mjs stopped');
  assert.deepEqual(
    last.earlier.map((r) => r.branch),
    ['main'],
  );
});

void test('a broken runs file reads as no earlier reads', (t) => {
  const root = repo(t);
  const runs = specRuns(root);
  runs.start().end();
  assert.ok(existsSync(path.join(root, RUNS_FILE)));
  writeFileSync(path.join(root, RUNS_FILE), 'not json');
  assert.deepEqual(specRuns(root).status().earlier, []);
});
