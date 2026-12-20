import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { jobsOf, readRuns, runsOf, settleRuns, startRun, stopRun, withRun } from './webui-codebase-runs.mjs';

const dirOf = (root) => path.join(root, '.claude', 'swarm', 'discovery');

function rootOf(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-runs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const states = (record) => Object.fromEntries(record.steps.map((one) => [one.id, one.state]));
const line = (event) => `${JSON.stringify(event)}\n`;
const toolUse = (name, input) =>
  line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: name, name, input }] } });

void test('a map run walks its steps and waits for review, and an accept settles it', (t) => {
  const root = rootOf(t);
  const run = startRun(root, { kind: 'map', mode: 'update' });
  let [record] = readRuns(root);
  assert.equal(record.title, 'Updating the map');
  assert.equal(record.status, 'running');
  assert.deepEqual(
    record.steps.map((one) => one.id),
    ['read', 'gaps', 'agent', 'check', 'draw', 'review'],
  );
  assert.ok(record.steps.every((one) => one.state === 'next'));
  run.step('read');
  run.note('read', '12 files · 3 parts');
  run.step('gaps', '2 files on no part');
  run.model('haiku');
  run.step('agent');
  [record] = readRuns(root);
  assert.deepEqual(states(record), {
    read: 'done',
    gaps: 'done',
    agent: 'running',
    check: 'next',
    draw: 'next',
    review: 'next',
  });
  assert.equal(record.steps[0].detail, '12 files · 3 parts');
  assert.equal(record.steps[1].detail, '2 files on no part');
  assert.equal(record.model, 'haiku');
  run.step('check');
  run.step('draw');
  run.end('review', { costUsd: 0.18 });
  [record] = readRuns(root);
  assert.equal(record.status, 'review');
  assert.equal(record.endedAt, null);
  assert.equal(record.costUsd, 0.18);
  assert.equal(states(record).draw, 'done');
  assert.equal(states(record).review, 'waiting');
  settleRuns(root, 'map', 'accepted');
  [record] = readRuns(root);
  assert.equal(record.status, 'accepted');
  assert.equal(states(record).review, 'done');
  assert.ok(record.endedAt);
});

void test('a revised stories run has no gaps step, and starting it marks the run in review as redrafted', (t) => {
  const root = rootOf(t);
  startRun(root, { kind: 'stories', mode: 'update' }).end('review');
  startRun(root, { kind: 'stories', mode: 'update', revise: true });
  const [now, before] = readRuns(root);
  assert.equal(now.title, 'Redrafting the stories');
  assert.ok(!now.steps.some((one) => one.id === 'gaps'));
  assert.equal(before.status, 'revised');
});

void test('a failed run fails its running step with the error and skips the steps after it', async (t) => {
  const root = rootOf(t);
  await assert.rejects(
    withRun(root, { kind: 'map', mode: 'update' }, (run) => {
      run.step('read');
      run.step('agent');
      throw new Error('The agent gave no map');
    }),
    /no map/u,
  );
  const [record] = readRuns(root);
  assert.equal(record.status, 'failed');
  assert.equal(record.error, 'The agent gave no map');
  assert.deepEqual(states(record), {
    read: 'done',
    gaps: 'skipped',
    agent: 'failed',
    check: 'skipped',
    draw: 'skipped',
    review: 'skipped',
  });
  assert.equal(record.steps.find((one) => one.id === 'agent').detail, 'The agent gave no map');
});

void test('a run with nothing to change ends as nothing, not in review', async (t) => {
  const root = rootOf(t);
  await withRun(root, { kind: 'map', mode: 'update' }, (run) => {
    run.step('read');
    return { nothing: true, cost: 0 };
  });
  const [record] = readRuns(root);
  assert.equal(record.status, 'nothing');
  assert.equal(states(record).review, 'skipped');
});

void test('the agent stream is kept with a time on each line and read back as a feed of what it opens', (t) => {
  const root = rootOf(t);
  const run = startRun(root, { kind: 'map', mode: 'update', model: 'haiku' });
  run.step('agent');
  const read = toolUse('Read', { file_path: path.join(root, 'cli', 'export.mjs') });
  run.onOut(read.slice(0, 40));
  run.onOut(read.slice(40));
  run.onOut(toolUse('Grep', { pattern: 'export', path: 'cli/run.mjs' }));
  run.onOut(toolUse('Bash', { command: `cd "${root}" && git ls-files` }));
  run.onOut(toolUse('StructuredOutput', { map: '# Map' }).trimEnd());
  const [live] = runsOf(root);
  assert.equal(live.status, 'running');
  assert.equal(live.here, true);
  assert.deepEqual(
    live.feed.map(({ verb, text, file }) => ({ verb, text, file })),
    [
      { verb: 'reads', text: 'cli/export.mjs', file: 'cli/export.mjs' },
      { verb: 'searches', text: '"export" in cli/run.mjs', file: 'cli/run.mjs' },
      { verb: 'runs', text: '"git ls-files"', file: undefined },
    ],
    'a line not yet ended is not read, and a command loses its cd into the repo',
  );
  assert.ok(live.feed.every((row) => typeof row.t === 'string'));
  assert.equal(live.tools, 3);
  run.end('review');
  const [ended] = runsOf(root);
  assert.equal(ended.feed.length, 4);
  assert.equal(ended.feed[2].verb, 'runs');
  assert.deepEqual([ended.feed[3].verb, ended.feed[3].text], ['answers', 'with the draft']);
  assert.equal(ended.tools, 4);
  const kept = readFileSync(path.join(dirOf(root), `${ended.id}.jsonl`), 'utf8')
    .trim()
    .split('\n');
  assert.ok(kept.every((one) => JSON.parse(one).timestamp));
});

void test('a run the Web UI left running shows as stopped', (t) => {
  const root = rootOf(t);
  const at = new Date(Date.now() - 60e3).toISOString();
  mkdirSync(dirOf(root), { recursive: true });
  writeFileSync(
    path.join(dirOf(root), 'old-map.json'),
    JSON.stringify({
      id: 'old-map',
      kind: 'map',
      mode: 'update',
      title: 'Updating the map',
      startedAt: at,
      status: 'running',
      steps: [
        { id: 'read', state: 'done' },
        { id: 'agent', state: 'running', startedAt: at },
        { id: 'review', state: 'next' },
      ],
    }),
  );
  const [record] = runsOf(root);
  assert.equal(record.status, 'stopped');
  assert.deepEqual(states(record), { read: 'done', agent: 'failed', review: 'skipped' });
  assert.equal(readRuns(root)[0].status, 'stopped', 'the stop is saved');
});

void test('only the last 20 runs are kept', (t) => {
  const root = rootOf(t);
  for (let at = 0; at < 23; at += 1) {
    startRun(root, { kind: 'map', mode: 'update' }).end('nothing');
  }
  assert.equal(readRuns(root).length, 20);
  assert.ok(readdirSync(dirOf(root)).length <= 40);
  assert.equal(runsOf(root).length, 10);
});

void test('a run another live Web UI process holds stays running', (t) => {
  const root = rootOf(t);
  mkdirSync(dirOf(root), { recursive: true });
  writeFileSync(
    path.join(dirOf(root), 'other-map.json'),
    JSON.stringify({
      id: 'other-map',
      kind: 'map',
      mode: 'update',
      startedAt: new Date().toISOString(),
      status: 'running',
      pid: process.ppid,
      steps: [{ id: 'agent', state: 'running' }],
    }),
  );
  const [other] = runsOf(root);
  assert.equal(other.status, 'running');
  assert.equal(other.here, false, 'a page of this server does not join it');
});

void test('the jobs are the running runs and those that ended in the last ten minutes, and a stop aborts one', async (t) => {
  const root = rootOf(t);
  const old = startRun(root, { kind: 'stories', mode: 'first' });
  old.end('done');
  const run = startRun(root, { kind: 'passport', mode: 'first' });
  run.step('agent');

  const jobs = jobsOf(root).toSorted((a, b) => a.kind.localeCompare(b.kind));
  assert.deepEqual(
    jobs.map((one) => [one.kind, one.status, one.view, Boolean(one.step)]),
    [
      ['passport', 'running', 'home', true],
      ['stories', 'done', 'codebase', false],
    ],
  );
  assert.equal(jobsOf(root, { at: Date.now() + 11 * 60e3 }).length, 1);
  assert.equal(stopRun(run.id), true);
  assert.equal(run.signal.aborted, true);
  assert.equal(stopRun('nothing'), false);
});
