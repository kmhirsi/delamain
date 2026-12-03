/* oxlint-disable max-lines, import/max-dependencies -- one test file for the seam; .test.ts files are exempt too */
// cspell:words gpgsign
// The round history of a ticket: the real runner and git, with a fake agent runner and a fake tracker.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { roundHistory } from './webui/webui-history.mjs';
import { snapshot } from './webui/webui-model.mjs';
import { Swarm } from './loop.mjs';

const REAL = {
  spawn: childProcess.spawn,
  execFileSync: childProcess.execFileSync,
  sleep: timers.setTimeout,
};

// No GIT_* variable, so git works on the temporary repo (also inside a commit hook).
for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}
// The idle wait of the run loop must not keep the test process alive.
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

const N = 100;
const OPTIONS = { timeout: 120_000 };

const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commitFile(cwd, name, text) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

// --- the fake tracker (`gh`): one ticket ---

function fakeTracker() {
  const issue = { state: 'OPEN', status: 'Ready', body: '## What to build\n\nOne file.\n' };
  const graphql = () => {
    const values = [
      { name: issue.status, field: { id: 'S' } },
      { name: 'Sonnet', field: { id: 'M' } },
    ];
    const data = {
      id: `N${N}`,
      number: N,
      state: issue.state,
      title: 'One file',
      body: issue.body,
      projectItems: { nodes: [{ id: `I${N}`, project: { id: 'P' }, fieldValues: { nodes: values } }] },
      blockedBy: { nodes: [] },
      subIssues: { nodes: [] },
    };
    return JSON.stringify({ data: { repository: { issue: data } } });
  };
  return (args) => {
    if (args[0] === 'api') {
      return args[1] === 'graphql' ? graphql() : '';
    }
    if (args[0] === 'project') {
      if (args[1] === 'item-edit' && args[args.indexOf('--field-id') + 1] === 'S') {
        issue.status = args[args.indexOf('--single-select-option-id') + 1];
      }
      return '';
    }
    if (args[0] === 'issue' && args[1] === 'close') {
      issue.state = 'CLOSED';
      return '';
    }
    if (args[0] === 'issue' && args[1] === 'view') {
      return JSON.stringify({ ...issue, number: N, title: 'One file', comments: [] });
    }
    return args[0] === 'issue' ? '' : '[]';
  };
}

// --- the fake agent runner (`claude`) ---

const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
const pass = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
const failWith = (problem, size = 'large') => ({
  verdict: 'FAIL',
  commands: [],
  findings: [{ role: 'coder', file: 'source.txt', problem, size }],
  permission: '',
});

/** What each role does unless a script says otherwise. A worker commits one file in its worktree. */
function defaultOut(run) {
  if (run.role === 'reviewer') {
    return pass;
  }
  if (run.role === 'merger') {
    return { resolved: false, summary: 'cannot merge', permission: '' };
  }
  const file = run.role === 'coder' ? 'source.txt' : 'source.test.js';
  commitFile(run.cwd, file, `${file} round ${run.index}\n`);
  return work;
}

// oxlint-disable-next-line unicorn/prefer-event-target -- a fake ChildProcess, which is an EventEmitter
const emitter = () => new EventEmitter();

/** A process that plays one agent run when it gets its prompt. */
function fakeProcess(play) {
  const p = emitter();
  p.pid = 900_000_000;
  p.stdout = Object.assign(emitter(), { setEncoding: () => null });
  p.stderr = emitter();
  p.kill = () => p.emit('close', null);
  p.stdin = {
    async end(prompt) {
      const { out, cost = 0.01, delay = 0, denials = [] } = play(String(prompt));
      await REAL.sleep(delay);
      const line = {
        type: 'result',
        subtype: 'success',
        is_error: false,
        total_cost_usd: cost,
        structured_output: out,
        permission_denials: denials,
      };
      p.stdout.emit('data', `${JSON.stringify(line)}\n`);
      p.emit('close', 0);
    },
  };
  return p;
}

/** Route the child processes of the runner: `claude` to `start`, `gh` to the tracker, the rest to the real ones. */
function patchProcesses({ bin, gh, start }) {
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) => (cmd === 'gh' ? gh(args) : REAL.execFileSync(cmd, args, opts));
  syncBuiltinESMExports();
}

/**
 * Route `claude` to the fake agents and `gh` to the fake tracker. `script(run)` returns `{ out, cost, delay,
 * before }`, or nothing for the default of the role. `index` counts the runs of a role from 1.
 */
function fakeProcesses(t, { bin, script, runs }) {
  const gh = fakeTracker();
  const start = (args, opts) => {
    const role = args[args.indexOf('--agent') + 1].replace(/^swarm-/u, '');
    const run = { role, cwd: opts.cwd, index: runs.filter((r) => r.role === role).length + 1 };
    runs.push(run);
    return fakeProcess((prompt) => {
      run.prompt = prompt;
      const plan = script(run) ?? {};
      plan.before?.(run);
      return { ...plan, out: plan.out ?? defaultOut(run) };
    });
  };
  patchProcesses({ bin, gh, start });
  t.after(() => {
    Object.assign(childProcess, { spawn: REAL.spawn, execFileSync: REAL.execFileSync });
    syncBuiltinESMExports();
  });
}

// --- the repo and the run ---

/** A repository with a `base` branch that no checkout holds, and the agent definitions. */
function makeRepo(t) {
  const prefix = path.join(tmpdir(), 'swarm-history-');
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
  for (const role of ['coder', 'tester', 'reviewer', 'merger']) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

const FIELDS = {
  status: {
    id: 'S',
    options: Object.fromEntries(['Backlog', 'Ready', 'In progress', 'In review', 'Done'].map((s) => [s, s])),
  },
  planned: { id: 'M', options: Object.fromEntries(['Opus', 'Sonnet', 'Haiku'].map((s) => [s, s])) },
  rounds: { id: 'R' },
  cost: { id: 'C' },
};

/** Set up the ticket. `run()` starts a runner on it, a new one each call; it returns the state of the ticket. */
function setup(t, { script = () => null, checks = [] } = {}) {
  const root = makeRepo(t);
  const bin = path.join(root, '.claude', 'claude-fake');
  const stateFile = path.join(root, '.claude', 'swarm', `t${N}.json`);
  const state = () => JSON.parse(readFileSync(stateFile, 'utf8')).tickets[N];
  const runs = [];
  fakeProcesses(t, { bin, runs, script: (r) => script(r, { root, state }) });
  t.mock.method(console, 'log', () => null);
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: FIELDS };
  const swarmCfg = { claudeBin: bin, autoPause: false, slots: 1, checks };
  let log = '';
  const run = async () => {
    const swarm = new Swarm({ ...cfg, swarm: swarmCfg }, `t${N}`, 'base');
    await swarm.loop({ only: [N] });
    log = existsSync(swarm.logPath) ? readFileSync(swarm.logPath, 'utf8') : '';
    return state();
  };
  const of = (role) => runs.filter((r) => r.role === role);
  return { root, run, state, of, log: () => log };
}

const verdicts = (history) => history.map((r) => r.verdict);
const numbers = (history) => history.map((r) => r.round);
const rolesOf = (round) => round.agents.map((a) => a.role).toSorted();
const time = (v) => new Date(v).getTime();
const viewTicket = (root) => snapshot(root, new Date()).run.tickets.find((x) => x.n === N);
const gates = (round) => round.gates.map((g) => [g.cmd, g.ok]);

function assertTimes(round) {
  assert.ok(Number.isFinite(time(round.startedAt)), `round ${round.round} has no startedAt`);
  assert.ok(time(round.endedAt) >= time(round.startedAt), `round ${round.round} has no endedAt`);
}

// --- tests ---

void test('a FAIL then a PASS gives 2 rounds in order, with tier, agents and the failed stage', OPTIONS, async (t) => {
  const ctx = setup(t, {
    script: (r) => {
      if (r.role === 'coder' && r.index === 1) {
        return { cost: 0.25, delay: 300 };
      }
      return r.role === 'reviewer' && r.index === 1 ? { out: failWith('half of the work is not done') } : null;
    },
  });
  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  const [first, second, ...rest] = T.history;
  assert.equal(rest.length, 0, ctx.log());
  assert.deepEqual(numbers(T.history), [1, 2]);
  assert.deepEqual(verdicts(T.history), ['fail', 'pass']);
  assert.equal(first.stage, 'review');
  assert.deepEqual(first.tier, { model: 'sonnet', effort: 'medium' });
  assert.deepEqual(second.tier, { model: 'sonnet', effort: 'high' });
  assertTimes(first);
  assertTimes(second);
  assert.ok(time(second.startedAt) >= time(first.startedAt));

  assert.deepEqual(rolesOf(first), ['coder', 'reviewer', 'tester']);
  assert.deepEqual(rolesOf(second), ['coder', 'reviewer'], 'round 2 reruns only the role of the finding');
  const coder = first.agents.find((a) => a.role === 'coder');
  assert.equal(coder.model, 'sonnet');
  assert.equal(coder.effort, 'medium');
  assert.ok(Math.abs(coder.costUsd - 0.25) < 1e-9, `cost ${coder.costUsd}`);
  assert.ok(coder.ms >= 250, `ms ${coder.ms}`);
  assert.equal(second.agents.find((a) => a.role === 'coder').effort, 'high');

  assert.equal(first.findings.length, 1);
  assert.equal(first.findings[0].role, 'coder');
  assert.match(first.findings[0].text, /half of the work is not done/u);
  assert.ok(typeof first.findings[0].severity === 'string' && first.findings[0].severity, 'no severity');
  assert.deepEqual(second.findings, []);

  // The log rows stay one per review.
  assert.deepEqual(
    T.rows.map((row) => row.split('|')[4].trim()),
    ['FAIL', 'PASS'],
  );

  const view = viewTicket(ctx.root);
  assert.deepEqual(numbers(view.history), [1, 2]);
  assert.deepEqual(verdicts(view.history), ['fail', 'pass']);
  assert.equal(view.history[0].stage, 'review');
  assert.deepEqual(roundHistory(T), view.history);
});

void test('findings of every round stay, the latest findings key works, a small FAIL is soft', OPTIONS, async (t) => {
  const problems = ['the first defect', 'the second defect'];
  const ctx = setup(t, {
    script: (r) => {
      if (r.role !== 'reviewer' || r.index > 2) {
        return null;
      }
      return { out: failWith(problems[r.index - 1], r.index === 1 ? 'large' : 'small') };
    },
  });
  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  assert.deepEqual(numbers(T.history), [1, 2, 3]);
  assert.deepEqual(verdicts(T.history), ['fail', 'soft', 'pass']);
  assert.equal(T.history[1].stage, 'review');
  assert.match(T.history[0].findings[0].text, /the first defect/u);
  assert.match(T.history[1].findings[0].text, /the second defect/u);
  assert.deepEqual(
    T.findings.map((f) => f.problem),
    ['the second defect'],
  );
  const third = ctx.of('coder')[2].prompt;
  assert.match(third, /the second defect/u);
  assert.doesNotMatch(third, /the first defect/u);
});

void test('each round records its gates with their time, and a gate FAIL names the stage', OPTIONS, async (t) => {
  const ok = 'node -e "0"';
  // Fails while the source is the one of the first coder run.
  const once = `node -e "process.exit(require('node:fs').readFileSync('source.txt','utf8').includes('round 1')?1:0)"`;
  const ctx = setup(t, { checks: [ok, once] });
  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  assert.deepEqual(numbers(T.history), [1, 2]);
  const [first, second] = T.history;
  assert.equal(first.verdict, 'soft');
  assert.equal(first.stage, 'gates');
  assert.equal(second.verdict, 'pass');
  assert.deepEqual(gates(first), [
    [ok, true],
    [once, false],
  ]);
  assert.deepEqual(gates(second), [
    [ok, true],
    [once, true],
  ]);
  for (const gate of [...first.gates, ...second.gates]) {
    assert.ok(Number.isFinite(gate.ms) && gate.ms > 0, `gate ms ${gate.ms}`);
  }
  assert.ok(!rolesOf(first).includes('reviewer'), 'no review after a failed gate');
  assert.ok(first.findings.length > 0, 'the gate failure is a finding of the round');
  assert.ok(first.findings.some((f) => f.role === 'coder' && f.text.includes('failed after the round merge')));
});

void test('a round that stops in the work of the agents names the stage build', OPTIONS, async (t) => {
  const ctx = setup(t, {
    script: (r) => (r.role === 'coder' ? { out: { ...work, blocker: 'no access to the data' } } : null),
  });
  const T = await ctx.run();
  assert.notEqual(T.phase, 'done', ctx.log());
  assert.deepEqual(numbers(T.history), [1]);
  assert.equal(T.history[0].stage, 'build', ctx.log());
  assert.equal(T.history[0].verdict, 'fail');
  assertTimes(T.history[0]);
});

void test('a round that stops at the round merge names the stage merge', OPTIONS, async (t) => {
  const ctx = setup(t, {
    script: (r, { root }) => {
      if (r.role !== 'coder') {
        return null;
      }
      // The base takes another source.txt while the coder works: a conflict the merger cannot settle.
      const before = () => {
        const wt = path.join(root, '.claude', 'base-edit');
        git(root, 'worktree', 'add', '-q', wt, 'base');
        commitFile(wt, 'source.txt', 'from the base\n');
        git(root, 'worktree', 'remove', '--force', wt);
      };
      return { before };
    },
  });
  const T = await ctx.run();
  assert.notEqual(T.phase, 'done', ctx.log());
  assert.deepEqual(numbers(T.history), [1]);
  assert.equal(T.history[0].stage, 'merge', ctx.log());
  assert.equal(T.history[0].verdict, 'fail');
  assert.ok(rolesOf(T.history[0]).includes('merger'), 'the merger run is in the round');
});

void test('the state shows the running round, and a restart keeps the recorded rounds', OPTIONS, async (t) => {
  let during = null;
  const ctx = setup(t, {
    script: (r, { state }) => {
      if (r.role !== 'reviewer') {
        return null;
      }
      if (r.index === 1) {
        return { out: failWith('half of the work is not done') };
      }
      if (r.index === 2) {
        during = state().history;
        const denials = [{ tool_name: 'Bash', tool_input: { command: 'deploy' } }];
        return { out: { ...pass, permission: 'Bash(deploy) for the check' }, denials };
      }
      return null;
    },
  });
  const stopped = await ctx.run();
  assert.equal(stopped.phase, 'permission', ctx.log());
  assert.deepEqual(verdicts(during), ['fail', 'running']);
  const [first] = stopped.history;

  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  assert.deepEqual(T.history[0], first, 'round 1 changed after the restart');
  assert.deepEqual(
    numbers(T.history),
    Array.from({ length: T.rounds }, (_, i) => i + 1),
    'one entry per round',
  );
  assert.equal(T.history.at(-1).verdict, 'pass');
});

void test('a permission note with no refused call does not stop the ticket', async (t) => {
  const note = { ...pass, permission: 'Note: delete the stray screenshots' };
  const ctx = setup(t, { script: (r) => (r.role === 'reviewer' ? { out: note } : null) });
  const T = await ctx.run();
  assert.equal(T.phase, 'done', ctx.log());
  assert.match(ctx.log(), /permission note with no refused call/u);
});

void test('a state with no history gives an empty list', (t) => {
  const old = { phase: 'done', failures: 1, rounds: 2, rows: [], findings: [] };
  assert.deepEqual(roundHistory(old), []);
  assert.deepEqual(roundHistory({}), []);

  const root = mkdtempSync(path.join(tmpdir(), 'swarm-history-old-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `t${N}.json`), JSON.stringify({ key: `t${N}`, base: 'base', tickets: { [N]: old } }));
  assert.deepEqual(viewTicket(root).history, []);
});
