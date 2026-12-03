/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// cspell:words gpgsign
// The work stage comes from the pipeline: the real runner and git, a fake agent runner and a fake tracker.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { Swarm } from './loop.mjs';
import { WATCH_MATCH } from './watch.mjs';

const REAL = {
  spawn: childProcess.spawn,
  spawnSync: childProcess.spawnSync,
  execFileSync: childProcess.execFileSync,
  sleep: timers.setTimeout,
};

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

// A dynamic import: the file keeps to the dependency limit.
const { DEFAULT_PIPELINE } = await import('./pipeline.mjs');

const N = 100;
const OPTIONS = { timeout: 120_000 };
const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commitFile(cwd, name, text = `${name}\n`) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

// --- the fake tracker (`gh`) ---

const FIELDS = {
  status: {
    id: 'S',
    options: Object.fromEntries(['Backlog', 'Ready', 'In progress', 'In review', 'Done'].map((s) => [s, s])),
  },
  planned: {
    id: 'M',
    options: Object.fromEntries(['Opus', 'Sonnet', 'Haiku', 'Human', 'Parent'].map((s) => [s, s])),
  },
  rounds: { id: 'R' },
  cost: { id: 'C' },
};

const flag = (args, name) => args[args.indexOf(name) + 1];
function graphqlOf(is) {
  const select = Object.entries({ S: is.item.status, M: is.item.planned }).filter(([, v]) => v);
  const node = {
    id: `I${N}`,
    project: { id: 'P' },
    fieldValues: { nodes: select.map(([id, name]) => ({ name, field: { id } })) },
  };
  const issue = {
    id: `N${N}`,
    number: N,
    state: is.state,
    title: is.title,
    body: is.body,
    projectItems: { nodes: [node] },
    blockedBy: { nodes: [] },
    subIssues: { nodes: [] },
  };
  return JSON.stringify({ data: { repository: { issue } } });
}

const issueCommands = (is) => ({
  view: () => JSON.stringify({ ...is, number: N, comments: is.comments.map((b) => ({ body: b })) }),
  comment: (args) => {
    is.comments.push(flag(args, '--body'));
    return '';
  },
  close: () => {
    is.state = 'CLOSED';
    return '';
  },
  list: () => JSON.stringify([{ number: N, body: is.body, state: is.state }]),
  edit: () => '',
});

function fakeTracker(body) {
  const item = { status: 'Ready', planned: 'Sonnet' };
  const is = { n: N, title: 'Two files', body, state: 'OPEN', item, comments: [] };
  const issueCmd = issueCommands(is);
  const gh = (args) => {
    if (args[0] === 'api') {
      if (args[1] === 'graphql') {
        return graphqlOf(is);
      }
      return /issues\/\d+$/u.test(args.find((a) => a.startsWith('repos/')) ?? '') ? String(N + 10_000) : '';
    }
    if (args[0] === 'project' && args[1] === 'item-edit' && flag(args, '--field-id') === 'S') {
      is.item.status = flag(args, '--single-select-option-id');
    }
    if (args[0] === 'issue' && issueCmd[args[1]]) {
      return issueCmd[args[1]](args);
    }
    return args[0] === 'project' ? '' : '[]';
  };
  return { is, gh };
}

// --- the fake agent runner (`claude`) ---

const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
const pass = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };

/** Each worker commits one file of its role; the reviewer passes. */
function act(run, writes) {
  if (run.role === 'reviewer') {
    return writes.skipped ? { ...pass, skipped: writes.skipped } : pass;
  }
  commitFile(run.cwd, `${run.role}.txt`, `${run.role} round ${run.index}\n`);
  // A file the worker wrote and never committed.
  if (writes[run.role]) {
    writeFileSync(path.join(run.cwd, writes[run.role]), 'left\n');
  }
  return work;
}

const streamOf = (out) =>
  `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, structured_output: out })}\n`;

// oxlint-disable-next-line unicorn/prefer-event-target -- a fake ChildProcess, which is an EventEmitter
const emitter = () => new EventEmitter();

function fakeProcess(pid, play, delay) {
  const p = emitter();
  p.pid = pid;
  p.stdout = Object.assign(emitter(), { setEncoding: () => null });
  p.stderr = emitter();
  p.kill = () => {
    setImmediate(() => {
      p.emit('close', null);
    });
  };
  p.stdin = {
    async end(prompt) {
      await REAL.sleep(delay);
      const out = play(String(prompt));
      p.stdout.emit('data', streamOf(out));
      setImmediate(() => {
        p.emit('close', 0);
      });
    },
  };
  return p;
}

function fakeAgents({ tracker, bin, delays = {}, writes = {} }) {
  const runs = [];
  let pid = 900_000_000;
  const start = (args, opts) => {
    const role = flag(args, '--agent').replace(/^swarm-/u, '');
    const index = runs.filter((r) => r.role === role).length + 1;
    const run = {
      role,
      cwd: opts.cwd,
      index,
      model: flag(args, '--model'),
      effort: flag(args, '--effort'),
      branch: git(opts.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'),
      startedAt: performance.now(),
    };
    runs.push(run);
    return fakeProcess(
      ++pid,
      () => {
        const out = act(run, writes);
        run.endedAt = performance.now();
        return out;
      },
      delays[role] ?? 0,
    );
  };
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- a fake ChildProcess for `claude`
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  return runs;
}

// --- the repo and the run ---

function makeRepo(t, roles) {
  const prefix = path.join(tmpdir(), 'swarm-pipeline-work-');
  const root = realpathSync(mkdtempSync(prefix));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    git(root, 'config', key, value);
  }
  commitFile(root, '.gitignore', '.claude/\n');
  git(root, 'branch', 'base');
  const agents = path.join(root, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  for (const role of ['coder', 'tester', 'reviewer', 'merger', 'optimizer', ...roles]) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

const BODY = ['## What to build', '', 'Files.', '', '## Acceptance criteria', '', '- [ ] the files exist'].join('\n');

/** Run the loop on ticket N with an optional `pipeline` file. */
async function runSwarm(t, { pipeline = null, body = BODY, extraRoles = [], delays, writes } = {}) {
  const root = makeRepo(t, extraRoles);
  if (pipeline) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline, null, 2));
  }
  const bin = path.join(root, '.claude', 'claude-fake');
  const tracker = fakeTracker(body);
  t.after(() => {
    Object.assign(childProcess, { spawn: REAL.spawn, spawnSync: REAL.spawnSync, execFileSync: REAL.execFileSync });
    syncBuiltinESMExports();
  });
  const runs = fakeAgents({ tracker, bin, delays, writes });
  t.mock.method(console, 'log', () => null);
  const steps = [];
  const swarmCfg = { claudeBin: bin, autoPause: false, agentTimeoutMin: 10, slots: 2 };
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: FIELDS };
  const swarm = new Swarm({ ...cfg, swarm: swarmCfg }, `t${N}`, 'base');
  const setStep = swarm.setStep.bind(swarm);
  swarm.setStep = (n, step) => {
    steps.push(step);
    setStep(n, step);
  };
  await swarm.loop({ only: [N] });
  const log = readFileSync(swarm.logPath, 'utf8');
  const files = git(root, 'ls-tree', '-r', '--name-only', 'base').split('\n');
  const state = JSON.parse(readFileSync(swarm.statePath, 'utf8')).tickets[N];
  return { root, tracker, runs, log, files, steps, state };
}

const withoutTester = () => {
  const p = structuredClone(DEFAULT_PIPELINE);
  const build = p.stages.find((s) => s.kind === 'work');
  build.agents = build.agents.filter((a) => a.role !== 'tester');
  const merge = p.stages.find((s) => s.kind === 'merge');
  merge.order = merge.order.filter((r) => r !== 'tester');
  delete p.profiles;
  return p;
};

const withDocs = () => {
  const p = structuredClone(DEFAULT_PIPELINE);
  p.stages.find((s) => s.kind === 'work').agents.push({ role: 'docs', agent: 'swarm-docs', owns: 'docs' });
  p.stages.find((s) => s.kind === 'merge').order.push('docs');
  return p;
};

/** The log lines of a run without the line that names the `Tests: none` text. */
const keep = (lines) => lines.filter((l) => !/Tests: none/u.test(l));

/** What a run did, with no time, path or random part. */
function shape(run) {
  const lines = run.log
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((l) => l.replace(/^\S+\s+/u, '').replaceAll(/\b[0-9a-f]{7,40}\b/gu, '<sha>'))
    .map((l) => l.replaceAll(/\d+(?:\.\d+)?\s?(?:ms|s|min)\b/gu, '<t>'));
  return {
    agents: run.runs.map((r) => `${r.role} ${path.basename(r.cwd)} ${r.branch} ${r.model} ${r.effort}`).toSorted(),
    steps: run.steps,
    files: run.files,
    closed: run.tracker.is.state,
    status: run.tracker.is.item.status,
    rounds: (run.state.history ?? []).map((h) => ({
      round: h.round,
      verdict: h.verdict,
      stage: h.stage,
      tier: h.tier,
      agents: h.agents.map((a) => `${a.role} ${a.costUsd}`).toSorted(),
    })),
    cost: run.state.cost,
    lines: lines.toSorted(),
  };
}

// --- tests ---

void test('with no file, the default run makes the coder, tester and merge worktrees and lands', OPTIONS, async (t) => {
  const run = await runSwarm(t);
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const workers = run.runs.filter((r) => r.role !== 'reviewer');
  assert.deepEqual(workers.map((r) => `${r.role} ${path.basename(r.cwd)} ${r.branch}`).toSorted(), [
    `coder t${N}-coder ticket/${N}-coder`,
    `tester t${N}-tester ticket/${N}-tester`,
  ]);
  assert.equal(path.basename(run.runs.find((r) => r.role === 'reviewer').cwd), `t${N}-merge`);
  assert.ok(run.files.includes('coder.txt') && run.files.includes('tester.txt'), run.log);
  const order = ['code+test', 'merge', 'gates', 'review'].map((s) => run.steps.indexOf(s));
  assert.ok(
    order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1])),
    `steps: ${run.steps.join(', ')}`,
  );
  assert.equal(run.state.history?.[0]?.verdict, 'pass', run.log);
});

void test('a file equal to the default gives the same run as no file', OPTIONS, async (t) => {
  const none = await runSwarm(t);
  const file = await runSwarm(t, { pipeline: DEFAULT_PIPELINE });
  assert.deepEqual(shape(file), shape(none));
});

void test('a pipeline with no tester gives the same run as Tests: none', OPTIONS, async (t) => {
  const label = await runSwarm(t, { body: `${BODY}\n\nTests: none` });
  const file = await runSwarm(t, { pipeline: withoutTester() });
  assert.equal(file.tracker.is.state, 'CLOSED', file.log);
  assert.deepEqual(
    file.runs.map((r) => r.role),
    ['coder', 'reviewer'],
    file.log,
  );
  const a = shape(label);
  const b = shape(file);
  assert.deepEqual({ ...b, lines: keep(b.lines) }, { ...a, lines: keep(a.lines) });
});

void test('a third worker gets its own worktree and branch and runs in parallel', OPTIONS, async (t) => {
  const delays = { coder: 400, tester: 400, docs: 400 };
  const run = await runSwarm(t, { pipeline: withDocs(), extraRoles: ['docs'], delays });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const docs = run.runs.filter((r) => r.role === 'docs');
  assert.equal(docs.length, 1, run.log);
  assert.equal(path.basename(docs[0].cwd), `t${N}-docs`);
  assert.equal(docs[0].branch, `ticket/${N}-docs`);
  const dirs = new Set(run.runs.filter((r) => r.role !== 'reviewer').map((r) => r.cwd));
  assert.equal(dirs.size, 3, 'each worker has its own worktree');
  const coder = run.runs.find((r) => r.role === 'coder');
  const tester = run.runs.find((r) => r.role === 'tester');
  for (const other of [coder, tester]) {
    assert.ok(docs[0].startedAt < other.endedAt && other.startedAt < docs[0].endedAt, 'the workers overlap');
  }
  assert.ok(run.files.includes('docs.txt'), `the docs work lands: ${run.files.join(', ')}`);
  const review = run.runs.find((r) => r.role === 'reviewer');
  assert.ok(review.startedAt > docs[0].endedAt, 'the review runs after the round merge');
});

void test('the round merge settles a conflict in a file of the third worker for its owner', OPTIONS, async (t) => {
  const p = withDocs();
  p.stages.find((s) => s.kind === 'work').agents.find((a) => a.role === 'docs').owns = 'docs.txt';
  const run = await runSwarm(t, { pipeline: p, extraRoles: ['docs'], writes: { coder: 'docs.txt' } });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const text = git(run.root, 'show', 'base:docs.txt');
  assert.match(text, /^docs round/u);
});

void test('work a worker leaves uncommitted is committed on its branch and lands', OPTIONS, async (t) => {
  const run = await runSwarm(t, { writes: { coder: 'left.txt' } });
  assert.ok(run.files.includes('left.txt'), run.log);
  assert.match(run.log, /#100 uncommitted coder work committed on ticket\/100-coder/u);
});

void test(
  'a check the reviewer could not run shows in the log and in watch, and the ticket lands',
  OPTIONS,
  async (t) => {
    const run = await runSwarm(t, { writes: { skipped: ['screenshot: no browser'] } });
    const line = run.log.split(/\r?\n/u).find((l) => l.includes('#100 check not run: screenshot: no browser'));
    assert.ok(line, run.log);
    assert.match(line, new RegExp(WATCH_MATCH, 'u'));
    assert.equal(run.tracker.is.state, 'CLOSED');
  },
);
