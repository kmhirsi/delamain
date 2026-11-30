/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// cspell:words gpgsign
// The way back and the ladder come from the pipeline: the real runner and git, a fake agent runner and tracker.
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
  return { is, gh };
}

// --- the fake agent runner (`claude`) ---

const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
const PASS = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
/** A hard review FAIL: one large finding for each role in `roles`. */
const fail = (round, ...roles) => ({
  verdict: 'FAIL',
  commands: ['check: fail'],
  findings: roles.map((role) => ({
    role,
    file: `${role}.txt`,
    problem: `broken-${role}-${round}`,
    size: 'large',
  })),
  permission: '',
});
/** `count` hard review FAILs for the coder; the next review passes. */
const fails = (count) => Array.from({ length: count }, (_, i) => fail(i + 1, 'coder'));

/** A worker commits one file of its role; the reviewer gives the verdict of its run in `verdicts`, else PASS. */
function act(run, verdicts) {
  if (run.role === 'reviewer') {
    return verdicts[run.index - 1] ?? PASS;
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
    end(prompt) {
      setImmediate(() => {
        const out = play(String(prompt));
        p.stdout.emit('data', streamOf(out));
        setImmediate(() => {
          p.emit('close', 0);
        });
      });
    },
  };
  return p;
}

function fakeAgents({ tracker, bin, verdicts }) {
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
    };
    runs.push(run);
    const play = (prompt) => {
      run.prompt = prompt;
      return act(run, verdicts);
    };
    return fakeProcess(++pid, play);
  };
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- a fake ChildProcess for `claude`
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  return runs;
}

// --- the repo and the run ---

/** A gate that fails until the coder has worked as many rounds as its argument says. */
const GATE = [
  "import { readFileSync } from 'node:fs';",
  String.raw`const round = Number(/round (\d+)/u.exec(readFileSync('coder.txt', 'utf8'))[1]);`,
  'process.exit(round >= Number(process.argv[2]) ? 0 : 1);',
  '',
].join('\n');
const gateAt = (round) => `node gate.mjs ${round}`;

function makeRepo(t) {
  const prefix = path.join(tmpdir(), 'swarm-pipeline-ladder-');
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
  for (const role of ['coder', 'tester', 'docs', 'reviewer', 'merger', 'optimizer']) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

const BODY = ['## What to build', '', 'Files.', '', '## Acceptance criteria', '', '- [ ] the files exist'].join('\n');

/** Run the loop on ticket N with an optional `pipeline` file and `board` keys of the swarm config. */
async function runSwarm(t, { pipeline = null, board = {}, verdicts = [], body = BODY } = {}) {
  const root = makeRepo(t);
  if (pipeline) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline, null, 2));
  }
  const bin = path.join(root, '.claude', 'claude-fake');
  const tracker = fakeTracker(body);
  t.after(() => {
    Object.assign(childProcess, {
      spawn: REAL.spawn,
      spawnSync: REAL.spawnSync,
      execFileSync: REAL.execFileSync,
    });
    syncBuiltinESMExports();
  });
  const runs = fakeAgents({ tracker, bin, verdicts });
  t.mock.method(console, 'log', () => null);
  const swarmCfg = {
    claudeBin: bin,
    autoPause: false,
    agentTimeoutMin: 10,
    slots: 3,
    checks: [],
    ...board,
  };
  const cfg = {
    root,
    repo: 'o/r',
    o: 'o',
    r: 'r',
    owner: 'o',
    number: 1,
    projectId: 'P',
    fields: FIELDS,
  };
  const swarm = new Swarm({ ...cfg, swarm: swarmCfg }, `t${N}`, 'base');
  await swarm.loop({ only: [N] });
  const log = readFileSync(swarm.logPath, 'utf8');
  const state = JSON.parse(readFileSync(swarm.statePath, 'utf8')).tickets[N];
  return { tracker, runs, log, state };
}

const stageOf = (p, kind) => p.stages.find((s) => s.kind === kind);

/** The default pipeline, changed by `edit`. */
function pipelineWith(edit) {
  const p = structuredClone(DEFAULT_PIPELINE);
  edit(p);
  return p;
}

const withLadder = (ladder) => pipelineWith((p) => Object.assign(p.ladder, ladder));
const withWho = (who) =>
  pipelineWith((p) => {
    p.back.who = who;
  });

/** The default with a third worker, `docs`. */
const threeWorkers = (who) =>
  pipelineWith((p) => {
    stageOf(p, 'work').agents.push({ role: 'docs', agent: 'swarm-docs', owns: 'docs' });
    stageOf(p, 'merge').order.push('docs');
    p.back.who = who;
  });

/** The default with a soft gate that passes in coder round `round`. */
const softGate = (round, ladder = {}) =>
  pipelineWith((p) => {
    stageOf(p, 'gates').commands = [gateAt(round)];
    Object.assign(p.ladder, ladder);
  });

const of = (run, role) => run.runs.filter((r) => r.role === role);
const tiers = (run, role) => of(run, role).map((r) => `${r.model} ${r.effort}`);
const counts = (run, ...roles) => roles.map((role) => of(run, role).length);
const closed = (run) => assert.equal(run.tracker.is.state, 'CLOSED', run.log);

// --- who works again ---

void test('roles-in-findings: only the role a finding names works again', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    pipeline: withWho('roles-in-findings'),
    verdicts: [fail(1, 'tester')],
  });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester'), [1, 2], run.log);
  assert.match(of(run, 'tester')[1].prompt, /broken-tester-1/u);
});

void test('roles-in-findings: a finding for a third worker of the file goes to it alone', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    pipeline: threeWorkers('roles-in-findings'),
    verdicts: [fail(1, 'docs')],
  });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester', 'docs'), [1, 1, 2], run.log);
  assert.match(of(run, 'docs')[1].prompt, /broken-docs-1/u);
});

void test('all-workers: every worker works again, and the named one gets its finding', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    pipeline: threeWorkers('all-workers'),
    verdicts: [fail(1, 'tester')],
  });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester', 'docs'), [2, 2, 2], run.log);
  assert.match(of(run, 'tester')[1].prompt, /broken-tester-1/u);
});

void test('a finding for a role the pipeline does not have goes to all workers', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    pipeline: threeWorkers('roles-in-findings'),
    verdicts: [fail(1, 'designer')],
  });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester', 'docs'), [2, 2, 2], run.log);
  for (const role of ['coder', 'tester', 'docs']) {
    assert.match(of(run, role)[1].prompt, /broken-designer-1/u, `${role} gets the finding`);
  }
});

void test('with no file, a known and an unknown role together send all workers back', OPTIONS, async (t) => {
  const run = await runSwarm(t, { verdicts: [fail(1, 'coder', 'designer')] });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester'), [2, 2], run.log);
  assert.match(of(run, 'coder')[1].prompt, /broken-coder-1/u);
  assert.match(of(run, 'coder')[1].prompt, /broken-designer-1/u);
  assert.match(of(run, 'tester')[1].prompt, /broken-designer-1/u);
});

void test('a finding for a role that the ticket profile removed goes to the workers left', OPTIONS, async (t) => {
  const body = `${BODY}\n\nTests: none`;
  const run = await runSwarm(t, { body, verdicts: [fail(1, 'tester')] });
  closed(run);
  assert.deepEqual(counts(run, 'coder', 'tester'), [2, 0], run.log);
  assert.match(of(run, 'coder')[1].prompt, /broken-tester-1/u);
});

// --- the default ladder ---

const DEFAULT_CLIMB = ['sonnet medium', 'sonnet high', 'sonnet xhigh', 'opus medium'];

for (const { title, pipeline } of [
  { title: 'with no file', pipeline: null },
  { title: 'with the default pipeline as the file', pipeline: DEFAULT_PIPELINE },
]) {
  void test(`${title}, each hard FAIL climbs one tier and only the named role works`, OPTIONS, async (t) => {
    const run = await runSwarm(t, { pipeline, verdicts: fails(3) });
    closed(run);
    assert.deepEqual(tiers(run, 'coder'), DEFAULT_CLIMB, run.log);
    assert.deepEqual(tiers(run, 'reviewer'), DEFAULT_CLIMB);
    assert.equal(of(run, 'tester').length, 1);
  });
}

void test('with the default ladder, the second soft FAIL in a row climbs', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: softGate(4) });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet medium', 'sonnet high', 'sonnet high'], run.log);
});

// --- soft fails per tier ---

void test('softFailsPerTier 1: each soft FAIL climbs', OPTIONS, async (t) => {
  const run = await runSwarm(t, { pipeline: softGate(3, { softFailsPerTier: 1 }) });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet high', 'sonnet xhigh'], run.log);
});

void test('softFailsPerTier of the file wins over gateFailsPerTier of the board', OPTIONS, async (t) => {
  const pipeline = softGate(4, { softFailsPerTier: 3 });
  const run = await runSwarm(t, { pipeline, board: { gateFailsPerTier: 1 } });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet medium', 'sonnet medium', 'sonnet high'], run.log);
});

void test('with no file, gateFailsPerTier of the board is still obeyed', OPTIONS, async (t) => {
  const board = { gateFailsPerTier: 1, checks: [gateAt(2)] };
  const run = await runSwarm(t, { board });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet high'], run.log);
});

// --- pinned roles ---

void test('a pinned role keeps its model while the effort and the other roles climb', OPTIONS, async (t) => {
  const pipeline = withLadder({ pin: { reviewer: 'haiku' } });
  const run = await runSwarm(t, { pipeline, verdicts: fails(1) });
  closed(run);
  assert.deepEqual(tiers(run, 'reviewer'), ['haiku medium', 'haiku high'], run.log);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet high']);
});

void test('the pin of the file wins over roleModels of the board', OPTIONS, async (t) => {
  const pipeline = withLadder({ pin: { coder: 'opus' } });
  const run = await runSwarm(t, {
    pipeline,
    board: { roleModels: { coder: 'haiku', tester: 'haiku' } },
  });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['opus medium'], run.log);
  assert.deepEqual(tiers(run, 'tester'), ['sonnet medium'], 'the file has a pin, so the board pins no role');
});

void test('with no file, roleModels of the board still pins a role', OPTIONS, async (t) => {
  const run = await runSwarm(t, { board: { roleModels: { tester: 'haiku' } } });
  closed(run);
  assert.deepEqual(tiers(run, 'tester'), ['haiku medium'], run.log);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium']);
});

// --- the models and efforts ---

void test('the tiers are the models and efforts of the file', OPTIONS, async (t) => {
  const pipeline = withLadder({ models: ['sonnet', 'opus'], efforts: ['high', 'xhigh'] });
  const run = await runSwarm(t, { pipeline, verdicts: fails(3) });
  closed(run);
  assert.deepEqual(tiers(run, 'coder'), ['sonnet high', 'sonnet xhigh', 'opus high', 'opus xhigh'], run.log);
});

void test('the ladder of the file is exhausted after its last tier', OPTIONS, async (t) => {
  const pipeline = withLadder({ models: ['sonnet'], efforts: ['medium', 'high'] });
  const run = await runSwarm(t, { pipeline, verdicts: fails(2) });
  assert.deepEqual(tiers(run, 'coder'), ['sonnet medium', 'sonnet high'], run.log);
  assert.equal(run.state.phase, 'exhausted', run.log);
  assert.equal(run.tracker.is.state, 'OPEN');
});
