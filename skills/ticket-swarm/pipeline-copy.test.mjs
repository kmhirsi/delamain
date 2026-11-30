/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// cspell:words gpgsign
// A run keeps a copy of its pipeline: the real runner and git, a fake agent runner and tracker.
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
timers.setTimeout = async (ms, value, options) => {
  const slept = await REAL.sleep(ms, value, { ...options, ref: false });
  return slept;
};
syncBuiltinESMExports();

// A dynamic import: the file keeps to the dependency limit.
const { DEFAULT_PIPELINE } = await import('./pipeline.mjs');

const N = 100;
const KEY = `t${N}`;
const OPTIONS = { timeout: 120_000 };
const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commitFile(cwd, name, text = `${name}\n`) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

// --- the two pipelines ---

const stageOf = (p, kind) => p.stages.find((s) => s.kind === kind);
const workRoles = (p) => stageOf(p, 'work').agents.map((a) => a.role);
const reviewRoles = (p) => p.stages.filter((s) => s.kind === 'review').flatMap((s) => s.agents.map((a) => a.role));

/** The pipeline of the start of the run: the default with a third worker, `docs`. */
function oldPipeline() {
  const p = structuredClone(DEFAULT_PIPELINE);
  stageOf(p, 'work').agents.push({ role: 'docs', agent: 'swarm-docs', owns: '^docs' });
  stageOf(p, 'merge').order.push('docs');
  return p;
}

/** The changed file: two workers, and a second review by `ui`. */
function newPipeline() {
  const p = structuredClone(DEFAULT_PIPELINE);
  const ui = { id: 'ui-review', kind: 'review', agents: [{ role: 'ui', agent: 'swarm-ui' }], fail: 'hard' };
  p.stages.splice(-1, 0, ui);
  return p;
}

function writePipeline(root, pipeline) {
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline, null, 2));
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
  const is = { n: N, title: 'Some files', body, state: 'OPEN', item, comments: [] };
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
  return { gh };
}

// --- the fake agent runner (`claude`) ---

const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
const PASS = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
/** A hard review FAIL with one large finding for the coder. */
const FAIL = {
  verdict: 'FAIL',
  commands: ['check: fail'],
  findings: [{ role: 'coder', file: 'coder.txt', problem: 'broken', size: 'large' }],
  permission: '',
};

/** A worker commits one file of its role; the reviewers pass. */
function act(run) {
  if (run.role === 'reviewer' || run.role === 'ui') {
    return PASS;
  }
  commitFile(run.cwd, `${run.role}.txt`, `${run.role} round ${run.index}\n`);
  return work;
}

const streamOf = (out) =>
  `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, structured_output: out })}\n`;

// oxlint-disable-next-line unicorn/prefer-event-target -- a fake ChildProcess, which is an EventEmitter
const emitter = () => new EventEmitter();

function fakeProcess(pid, play) {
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
    end() {
      setImmediate(() => {
        const out = play();
        p.stdout.emit('data', streamOf(out));
        setImmediate(() => {
          p.emit('close', 0);
        });
      });
    },
  };
  return p;
}

/** Fake `claude` and `gh`. `answer(run)` may return the output of an agent run; else `act` does. */
function fakeAgents(t, { tracker, bin, hooks }) {
  const runs = [];
  let pid = 900_000_000;
  const start = (args, opts) => {
    const role = flag(args, '--agent').replace(/^swarm-/u, '');
    const index = runs.filter((r) => r.role === role).length + 1;
    const run = { role, cwd: opts.cwd, index };
    runs.push(run);
    return fakeProcess(++pid, () => hooks.answer(run) ?? act(run));
  };
  t.after(() => {
    Object.assign(childProcess, {
      spawn: REAL.spawn,
      spawnSync: REAL.spawnSync,
      execFileSync: REAL.execFileSync,
    });
    syncBuiltinESMExports();
  });
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- a fake ChildProcess for `claude`
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  return runs;
}

// --- the repo and the runners ---

function makeRepo(t) {
  const prefix = path.join(tmpdir(), 'swarm-pipeline-copy-');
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
  for (const role of ['coder', 'tester', 'docs', 'reviewer', 'ui', 'merger', 'optimizer']) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

const BODY = ['## What to build', '', 'Files.', '', '## Acceptance criteria', '', '- [ ] the files exist'].join('\n');

/** A repo with a fake tracker and agents. `runner()` is a new runner process of a run: it reads the state file. */
function setup(t, { body = BODY } = {}) {
  const root = makeRepo(t);
  const bin = path.join(root, '.claude', 'claude-fake');
  const hooks = { answer: () => null };
  const runs = fakeAgents(t, { tracker: fakeTracker(body), bin, hooks });
  t.mock.method(console, 'log', () => null);
  const cfg = {
    root,
    repo: 'o/r',
    o: 'o',
    r: 'r',
    owner: 'o',
    number: 1,
    projectId: 'P',
    fields: FIELDS,
    swarm: { claudeBin: bin, autoPause: false, agentTimeoutMin: 10, slots: 3, checks: [] },
  };
  const dir = path.join(root, '.claude', 'swarm');
  const stateFile = (key = KEY) => path.join(dir, `${key}.json`);
  return {
    root,
    dir,
    runs,
    hooks,
    stateFile,
    runner: (key = KEY) => new Swarm(cfg, key, 'base'),
    state: (key = KEY) => JSON.parse(readFileSync(stateFile(key), 'utf8')),
  };
}

const rolesOf = (runs) => [...new Set(runs.map((r) => r.role))].toSorted((a, b) => a.localeCompare(b));
const OLD_ROLES = ['coder', 'docs', 'reviewer', 'tester'];

/** The coder stops the ticket in its first run. */
const blockFirstCoder = (run) =>
  run.role === 'coder' && run.index === 1 ? { ...work, blocker: 'needs a decision' } : null;

// --- the tests ---

void test('the state holds the pipeline of the run and of each ticket', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  for (const p of [state.pipeline, state.tickets[N].pipeline]) {
    assert.ok(p, 'the state has the key "pipeline"');
    assert.deepEqual(workRoles(p), ['coder', 'tester', 'docs']);
    assert.deepEqual(reviewRoles(p), ['reviewer']);
  }
});

void test('the ticket holds its resolved pipeline, the run holds the whole one', OPTIONS, async (t) => {
  const s = setup(t, { body: `${BODY}\n\nTests: none` });
  writePipeline(s.root, oldPipeline());
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.deepEqual(rolesOf(s.runs), ['coder', 'docs', 'reviewer']);
  assert.ok(state.tickets[N].pipeline, 'the ticket state has the key "pipeline"');
  assert.deepEqual(workRoles(state.tickets[N].pipeline), ['coder', 'docs']);
  assert.deepEqual(stageOf(state.tickets[N].pipeline, 'merge').order, ['base', 'coder', 'docs']);
  assert.deepEqual(workRoles(state.pipeline), ['coder', 'tester', 'docs']);
});

void test('a change of the file during a ticket does not change its next round', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  s.hooks.answer = (run) => {
    if (run.role === 'reviewer' && run.index === 1) {
      writePipeline(s.root, newPipeline());
      return FAIL;
    }
    return null;
  };
  await s.runner().loop({ only: [N] });
  assert.equal(s.state().tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), OLD_ROLES);
});

void test('a run that started before a change keeps its pipeline after a restart', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  await s.runner().loop({ only: [] });
  writePipeline(s.root, newPipeline());
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), OLD_ROLES);
  assert.deepEqual(workRoles(state.pipeline), ['coder', 'tester', 'docs']);
  assert.deepEqual(reviewRoles(state.tickets[N].pipeline), ['reviewer']);
});

void test('a ticket cut by a dead runner resumes with the old pipeline', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  s.hooks.answer = blockFirstCoder;
  await s.runner().loop({ only: [N] });
  // A runner that dies leaves the phase `running`.
  const cut = s.state();
  cut.tickets[N].phase = 'running';
  writeFileSync(s.stateFile(), JSON.stringify(cut));
  writePipeline(s.root, newPipeline());
  const before = s.runs.length;
  await s.runner().loop({ only: [N] });
  assert.equal(s.state().tickets[N].phase, 'done');
  assert.ok(s.runs.length > before, 'the restart runs agents');
  assert.deepEqual(rolesOf(s.runs), OLD_ROLES);
});

void test('a retry uses the old pipeline', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  s.hooks.answer = blockFirstCoder;
  await s.runner().loop({ only: [N] });
  assert.equal(s.state().tickets[N].phase, 'blocked');
  writePipeline(s.root, newPipeline());
  writeFileSync(path.join(s.dir, `${KEY}.retry-${N}.json`), '{}');
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), OLD_ROLES);
  assert.deepEqual(workRoles(state.tickets[N].pipeline), ['coder', 'tester', 'docs']);
});

void test('a change of the file applies to a later run', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, oldPipeline());
  await s.runner('first').loop({ only: [] });
  writePipeline(s.root, newPipeline());
  await s.runner('later').loop({ only: [N] });
  assert.equal(s.state('later').tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), ['coder', 'reviewer', 'tester', 'ui']);
  assert.deepEqual(reviewRoles(s.state('later').pipeline), ['reviewer', 'ui']);
});

void test('a state with no copy uses the default, not the file', OPTIONS, async (t) => {
  const s = setup(t);
  writePipeline(s.root, newPipeline());
  mkdirSync(s.dir, { recursive: true });
  writeFileSync(s.stateFile(), JSON.stringify({ key: KEY, base: 'base', tickets: {} }));
  await s.runner().loop({ only: [N] });
  const state = s.state();
  assert.equal(state.tickets[N].phase, 'done');
  assert.deepEqual(rolesOf(s.runs), ['coder', 'reviewer', 'tester']);
  assert.deepEqual(workRoles(state.tickets[N].pipeline), ['coder', 'tester']);
  assert.deepEqual(reviewRoles(state.tickets[N].pipeline), ['reviewer']);
});
