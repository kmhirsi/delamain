import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runDemo } from '../demo/demo.mjs';
import { gc, readRuns, runnerHeld, unknownHeldRun } from './gc.mjs';

const beat = (secondsAgo, pid = process.pid) => ({ pid, t: new Date(Date.now() - secondsAgo * 1e3).toISOString() });

/** A swarm folder with the files `files` (name to text); removed after the test. */
function swarmDir(t, files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'swarm-gc-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

void test('a runner with a late beat whose process still runs is held: gc keeps its tickets', () => {
  assert.equal(
    runnerHeld(beat(120), () => true),
    true,
  );
  assert.equal(
    runnerHeld(beat(120), () => false),
    false,
  );
  assert.equal(runnerHeld(null), false);
});

void test('readRuns marks a run held while its process runs, with a late beat', (t) => {
  const dir = swarmDir(t, {
    'p1.json': JSON.stringify({ base: 'parent/1', tickets: { 5: { phase: 'running' } } }),
    'p1.alive': JSON.stringify(beat(120)),
  });
  const [run] = readRuns(dir);
  assert.equal(run.live, false);
  assert.equal(run.held, true);
});

void test('a held run with a half-written state file makes its tickets unknown', (t) => {
  const dir = swarmDir(t, { 'p1.json': '{"base":"parent/1","tick', 'p1.alive': JSON.stringify(beat(1)) });
  assert.equal(unknownHeldRun(dir), true);
});

void test('a half-written state file of a run with no live process makes nothing unknown', (t) => {
  const dir = swarmDir(t, { 'p1.json': '{"base"', 'p1.alive': JSON.stringify(beat(1, 2 ** 22 + 7)) });
  assert.equal(unknownHeldRun(dir), false);
  assert.equal(unknownHeldRun(swarmDir(t, { 'notice.json': '{}' })), false);
});

/** A Git repo with one commit, removed after the test. */
function gitRepo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-gc-demo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'gc@test');
  run('config', 'user.name', 'gc');
  writeFileSync(path.join(root, 'a.txt'), 'a\n');
  run('add', 'a.txt');
  run('commit', '-q', '-m', 'a');
  return { root, run };
}

/** Fake demo deps whose clones are plain folders; `agent` gives the agent result. */
function demoDeps(agent) {
  const head = 'a'.repeat(40);
  return {
    git: (...args) => (args.flat().includes('merge-base') ? 'c'.repeat(40) : head),
    gh: () => ({ code: 0, out: '{"number":1,"body":"spec","title":"t","state":"OPEN"}', err: '' }),
    clone: (...args) => {
      for (const p of args.flat().filter((x) => typeof x === 'string' && x.includes('.tmp-demo'))) {
        mkdirSync(p, { recursive: true });
        writeFileSync(path.join(p, 'package.json'), '{}');
      }
      return true;
    },
    install: () => true,
    runAgent: agent,
    now: () => Date.now(),
    log: () => {},
    emit: () => {},
  };
}

const blocked = () => null;

void test('gc removes the .tmp-demo folder of an ended demo and keeps a runner worktree', async (t) => {
  const { root, run } = gitRepo(t);
  const cfg = { root, repo: 'kmhirsi/delamain', agents: {}, swarm: { install: 'npm ci' } };
  // A runner worktree of a ticket that a live run holds.
  const tree = path.join(root, '.claude', 'worktrees', 't9-coder');
  run('worktree', 'add', '-q', '-b', 'ticket/9-coder', tree);
  const swarm = path.join(root, '.claude', 'swarm');
  mkdirSync(swarm, { recursive: true });
  writeFileSync(path.join(swarm, 'p1.json'), JSON.stringify({ base: 'main', tickets: { 9: { phase: 'running' } } }));
  writeFileSync(path.join(swarm, 'p1.alive'), JSON.stringify(beat(1)));

  await runDemo({ cfg, parent: 1, milestone: 'human-2' }, demoDeps(blocked));
  const clones = path.join(root, '.tmp-demo', 'p1-human-2');
  assert.ok(existsSync(clones), 'the demo left its clones');

  gc(cfg);
  assert.equal(existsSync(clones), false, 'gc removed the clones of the ended demo');
  assert.ok(existsSync(path.join(tree, '.git')), 'the runner worktree stays');
  assert.match(run('worktree', 'list'), /t9-coder/u);
});

void test('gc keeps the .tmp-demo folder of a demo that still runs', async (t) => {
  const { root } = gitRepo(t);
  const cfg = { root, repo: 'kmhirsi/delamain', agents: {}, swarm: { install: 'npm ci' } };
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let reached;
  const started = new Promise((resolve) => {
    reached = resolve;
  });
  const demo = runDemo(
    { cfg, parent: 1, milestone: 'pr' },
    demoDeps(async () => {
      reached();
      await held;
      return null;
    }),
  );
  await Promise.race([
    started,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error('the agent not reached')), 2000).unref();
    }),
  ]);
  const clones = path.join(root, '.tmp-demo', 'p1-pr');
  try {
    assert.ok(existsSync(clones), 'the running demo has its clones');
    gc(cfg);
    assert.ok(existsSync(clones), 'gc keeps the clones of a running demo');
  } finally {
    release();
    await demo;
  }
});
