/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// cspell:words gpgsign
// The check stages run in the order of the pipeline: the real runner and git, a fake agent runner and tracker.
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
const PASS = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
const fail = (problem) => ({
  verdict: 'FAIL',
  commands: ['check: fail'],
  findings: [{ role: 'coder', file: 'coder.txt', problem, size: 'large' }],
  permission: '',
});

const REVIEWERS = new Set(['reviewer', 'ui']);

/** A worker commits one file of its role; a reviewer gives the verdict of its run in `verdicts`, else PASS. */
function act(run, verdicts) {
  if (REVIEWERS.has(run.role)) {
    return verdicts[run.role]?.[run.index - 1] ?? PASS;
  }
  commitFile(run.cwd, `${run.role}.txt`, `${run.role} round ${run.index}\n`);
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

function fakeAgents({ tracker, bin, delays = {}, verdicts = {} }) {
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
      startedAt: performance.now(),
    };
    runs.push(run);
    const play = (prompt) => {
      run.prompt = prompt;
      const out = act(run, verdicts);
      run.endedAt = performance.now();
      return out;
    };
    return fakeProcess(++pid, play, delays[role] ?? 0);
  };
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- a fake ChildProcess for `claude`
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  return runs;
}

// --- the repo and the run ---

/** A gate that fails until the coder has worked a second round. */
const GATE = [
  "import { readFileSync } from 'node:fs';",
  "process.exit(/round [2-9]/u.test(readFileSync('coder.txt', 'utf8')) ? 0 : 1);",
  '',
].join('\n');
const GATE_CMD = 'node gate.mjs';

function makeRepo(t, roles) {
  const prefix = path.join(tmpdir(), 'swarm-pipeline-stages-');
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
  commitFile(root, 'gate.mjs', GATE);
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

/** Run the loop on ticket N with an optional `pipeline` file, and the board gates `checks`. */
async function runSwarm(t, { pipeline = null, checks = [], delays, verdicts } = {}) {
  const root = makeRepo(t, ['ui']);
  if (pipeline) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline, null, 2));
  }
  const bin = path.join(root, '.claude', 'claude-fake');
  const tracker = fakeTracker(BODY);
  t.after(() => {
    Object.assign(childProcess, { spawn: REAL.spawn, spawnSync: REAL.spawnSync, execFileSync: REAL.execFileSync });
    syncBuiltinESMExports();
  });
  const runs = fakeAgents({ tracker, bin, delays, verdicts });
  t.mock.method(console, 'log', () => null);
  const swarmCfg = { claudeBin: bin, autoPause: false, agentTimeoutMin: 10, slots: 2, checks };
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: FIELDS };
  const swarm = new Swarm({ ...cfg, swarm: swarmCfg }, `t${N}`, 'base');
  await swarm.loop({ only: [N] });
  const log = readFileSync(swarm.logPath, 'utf8');
  const state = JSON.parse(readFileSync(swarm.statePath, 'utf8')).tickets[N];
  return { root, tracker, runs, log, state };
}

const stageOf = (p, kind) => p.stages.find((s) => s.kind === kind);

/** The default, with `checks` between the merge and the land. */
function withChecks(...checks) {
  const p = structuredClone(DEFAULT_PIPELINE);
  p.stages = [stageOf(p, 'work'), stageOf(p, 'merge'), ...checks, stageOf(p, 'land')];
  return p;
}

const review = (id, roles) => ({
  id,
  kind: 'review',
  agents: roles.map((role) => ({ role, agent: `swarm-${role}` })),
  fail: 'hard',
});
const gates = (id, failAs, commands = [GATE_CMD]) => ({ id, kind: 'gates', commands, rerun: [], fail: failAs });

const of = (run, role) => run.runs.filter((r) => r.role === role);
const tierOf = (r) => `${r.model} ${r.effort}`;
const overlap = (a, b) => a.startedAt < b.endedAt && b.startedAt < a.endedAt;
const twoReviewers = () => withChecks(gates('gates', 'soft', []), review('review', ['reviewer', 'ui']));

// --- tests ---

void test('with no file, a failing board gate fails the round before any reviewer runs', OPTIONS, async (t) => {
  const run = await runSwarm(t, { checks: [GATE_CMD] });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [first, second] = of(run, 'coder');
  assert.ok(second, `the gate sends the coder back: ${run.log}`);
  assert.equal(of(run, 'reviewer').length, 1, 'no reviewer runs in the round the gate fails');
  assert.ok(of(run, 'reviewer')[0].startedAt > second.endedAt);
  assert.equal(tierOf(second), tierOf(first), 'a soft gate FAIL keeps the tier');
});

void test('two reviewers of one stage run at the same time', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: twoReviewers(), delays: { reviewer: 400, ui: 400 } });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [a] = of(run, 'reviewer');
  const [b] = of(run, 'ui');
  assert.ok(a && b, `both reviewers run: ${run.log}`);
  assert.ok(overlap(a, b), 'the reviewers overlap');
  assert.equal(of(run, 'coder').length, 1, 'two PASS verdicts pass the round');
});

void test('one FAIL of two reviewers fails the round', OPTIONS, async (t) => {
  const verdicts = { ui: [fail('ui finding'), PASS] };
  const run = await runSwarm(t, { pipeline: twoReviewers(), verdicts });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  assert.equal(of(run, 'coder').length, 2, `the FAIL of one reviewer sends the coder back: ${run.log}`);
  assert.equal(of(run, 'ui').length, 2, run.log);
  assert.notEqual(run.state.history?.[0]?.verdict, 'pass', 'the first round is not a pass');
  assert.equal(run.state.history?.at(-1)?.verdict, 'pass', run.log);
});

void test('the findings of both reviewers go back to the worker', OPTIONS, async (t) => {
  const verdicts = { reviewer: [fail('alpha problem in coder file')], ui: [fail('beta problem in coder file')] };
  const run = await runSwarm(t, { pipeline: twoReviewers(), verdicts });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [, second] = of(run, 'coder');
  assert.ok(second, `the coder works again: ${run.log}`);
  assert.match(second.prompt, /alpha problem in coder file/u);
  assert.match(second.prompt, /beta problem in coder file/u);
});

void test('a second review stage runs only after the first passes', OPTIONS, async (t) => {
  const p = withChecks(gates('gates', 'soft', []), review('review', ['reviewer']), review('ui-review', ['ui']));
  const verdicts = { reviewer: [fail('first stage problem'), PASS] };
  const run = await runSwarm(t, { pipeline: p, verdicts });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const ui = of(run, 'ui');
  assert.equal(ui.length, 1, `the second stage does not run in the round the first fails: ${run.log}`);
  const reviewer = of(run, 'reviewer');
  assert.equal(reviewer.length, 2, run.log);
  assert.ok(ui[0].startedAt > reviewer[1].endedAt, 'the second stage starts after the first ends');
});

void test('a FAIL of the second review stage fails the round', OPTIONS, async (t) => {
  const p = withChecks(review('review', ['reviewer']), review('ui-review', ['ui']));
  const verdicts = { ui: [fail('second stage problem'), PASS] };
  const run = await runSwarm(t, { pipeline: p, verdicts });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const coders = of(run, 'coder');
  assert.equal(coders.length, 2, run.log);
  assert.match(coders[1].prompt, /second stage problem/u);
  assert.equal(of(run, 'reviewer').length, 2, 'the first stage runs again in the next round');
});

void test('a gate stage after the review runs after the reviewer', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: withChecks(review('review', ['reviewer']), gates('late', 'soft')) });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const reviewer = of(run, 'reviewer');
  const coders = of(run, 'coder');
  assert.equal(coders.length, 2, `the late gate fails the first round: ${run.log}`);
  assert.equal(reviewer.length, 2, 'the reviewer runs in each round, before the gate');
  assert.ok(reviewer[0].endedAt < coders[1].startedAt, 'the first review runs before the gate fails');
});

void test('a soft gate FAIL keeps the tier', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: withChecks(gates('gates', 'soft'), review('review', ['reviewer'])) });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [first, second] = of(run, 'coder');
  assert.ok(second, run.log);
  assert.equal(of(run, 'reviewer').length, 1, 'no reviewer runs in the round the gate fails');
  assert.equal(tierOf(second), tierOf(first));
});

void test('a hard gate FAIL climbs one tier', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: withChecks(gates('gates', 'hard'), review('review', ['reviewer'])) });
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  const [first, second] = of(run, 'coder');
  assert.ok(second, run.log);
  assert.notEqual(tierOf(second), tierOf(first), 'a hard FAIL climbs the ladder');
});
