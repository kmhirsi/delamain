// cspell:words gpgsign
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
// Pipeline profiles: the choice of one profile for a ticket, and a run that names it in its events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { DEFAULT_PIPELINE, resolvePipeline } from './pipeline.mjs';
import { boardWrite } from '../../fixtures/board-write.mjs';

const REAL = {
  spawn: childProcess.spawn,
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

// A dynamic import: the runner loads after the timer patch.
const { Swarm } = await import('../loop/loop.mjs');

// --- resolve ---

const stage = (p, kind) => p.stages.find((s) => s.kind === kind);
const workers = (p) => stage(p, 'work').agents.map((a) => a.role);

/** The default with the `profiles` of a file, in this order. */
const withProfiles = (profiles) => ({ ...structuredClone(DEFAULT_PIPELINE), profiles });

/** A profile that replaces one setting of the review stage and removes no worker. */
const smallReview = (when) => ({ when, remove: [], stages: { review: { splitAbove: 111 } } });

const ticket = ({ body = 'Do it.', labels = [] } = {}) => ({ body, labels });

void test('a profile removes a worker', () => {
  const p = resolvePipeline(withProfiles({ lean: { when: 'docs', remove: ['tester'] } }), ticket({ labels: ['docs'] }));
  assert.equal(p.profile, 'lean');
  assert.deepEqual(workers(p), ['coder']);
  assert.deepEqual(stage(p, 'merge').order, ['base', 'coder']);
});

void test('a profile replaces a stage setting and keeps the others', () => {
  const source = withProfiles({ small: smallReview('docs') });
  const before = structuredClone(source);
  const p = resolvePipeline(source, ticket({ labels: ['docs'] }));
  assert.equal(p.profile, 'small');
  assert.equal(stage(p, 'review').splitAbove, 111);
  assert.equal(stage(p, 'review').fail, 'hard');
  assert.deepEqual(stage(p, 'review').agents, stage(before, 'review').agents);
  assert.deepEqual(workers(p), ['coder', 'tester']);
  assert.deepEqual(source, before, 'the input pipeline does not change');
});

void test('a label matches, as a name or as a tracker object', () => {
  const source = withProfiles({ lean: { when: 'docs', remove: ['tester'] } });
  for (const labels of [['docs'], [{ name: 'docs' }], ['bug', 'docs']]) {
    const p = resolvePipeline(source, ticket({ labels }));
    assert.equal(p.profile, 'lean', JSON.stringify(labels));
    assert.deepEqual(workers(p), ['coder']);
  }
});

void test('a line of the ticket text matches', () => {
  const source = withProfiles({ lean: { when: 'Kind: docs', remove: ['tester'] } });
  const p = resolvePipeline(source, ticket({ body: 'Do it.\n\nKind: docs\n' }));
  assert.equal(p.profile, 'lean');
  assert.deepEqual(workers(p), ['coder']);
});

void test('a ticket with no match has no profile', () => {
  const source = withProfiles({ lean: { when: 'Kind: docs', remove: ['tester'] } });
  const p = resolvePipeline(source, ticket({ body: 'Do not write Kind: docs here.', labels: ['bug'] }));
  assert.ok(!p.profile, `profile: ${p.profile}`);
  assert.deepEqual(workers(p), ['coder', 'tester']);
});

void test('the first profile that matches wins', () => {
  const lean = { when: 'docs', remove: ['tester'] };
  const small = smallReview('Kind: small');
  const both = ticket({ labels: ['docs'], body: 'Kind: small' });
  const defaultSplit = stage(resolvePipeline(DEFAULT_PIPELINE, ticket()), 'review').splitAbove;

  const a = resolvePipeline(withProfiles({ lean, small }), both);
  assert.equal(a.profile, 'lean');
  assert.deepEqual(workers(a), ['coder']);
  assert.equal(stage(a, 'review').splitAbove, defaultSplit, 'the second profile does not apply');

  const b = resolvePipeline(withProfiles({ small, lean }), both);
  assert.equal(b.profile, 'small');
  assert.deepEqual(workers(b), ['coder', 'tester'], 'the second profile does not apply');
  assert.equal(stage(b, 'review').splitAbove, 111);
});

void test('a profile that does not match is passed over', () => {
  const profiles = { small: smallReview('Kind: small'), lean: { when: 'docs', remove: ['tester'] } };
  const p = resolvePipeline(withProfiles(profiles), ticket({ labels: ['docs'] }));
  assert.equal(p.profile, 'lean');
});

void test('Tests: none works with no file', () => {
  const p = resolvePipeline(DEFAULT_PIPELINE, ticket({ body: 'Do it.\n\nTests: none\n' }));
  assert.equal(p.profile, 'no-tests');
  assert.deepEqual(workers(p), ['coder']);
});

void test('Tests: none works with a file that has no profiles', () => {
  const source = structuredClone(DEFAULT_PIPELINE);
  delete source.profiles;
  const p = resolvePipeline(source, ticket({ body: 'Tests: none' }));
  assert.equal(p.profile, 'no-tests');
  assert.deepEqual(workers(p), ['coder']);
});

// --- a run: the real runner and git, a fake agent runner and a fake tracker ---

const N = 100;
/** A safety limit, not a wait: a loaded machine runs a whole ticket in minutes. */
const OPTIONS = { timeout: 300_000 };
const BODY = ['## What to build', '', 'Files.', '', '## Acceptance criteria', '', '- [ ] the files exist'].join('\n');
const STATUSES = ['Backlog', 'Ready', 'In progress', 'In review', 'Done'];
const FIELDS = {
  status: { id: 'S', options: Object.fromEntries(STATUSES.map((s) => [s, s])) },
  planned: { id: 'M', options: { 'Tier 2': 'Tier 2' } },
  rounds: { id: 'R' },
  cost: { id: 'C' },
};

const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const flag = (args, name) => args[args.indexOf(name) + 1];

function commitFile(cwd, name, text = `${name}\n`) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

function fakeTracker({ body, labels }) {
  const nodes = labels.map((name) => ({ name }));
  const is = { number: N, title: 'Two files', body, state: 'OPEN', comments: [] };
  let status = 'Ready';
  const values = () => [
    { name: status, field: { id: 'S' } },
    { name: 'Tier 2', field: { id: 'M' } },
  ];
  const issue = () => ({
    ...is,
    id: `N${N}`,
    labels: { nodes },
    projectItems: {
      nodes: [{ id: `I${N}`, project: { id: 'P' }, fieldValues: { nodes: values() } }],
    },
    blockedBy: { nodes: [] },
    subIssues: { nodes: [] },
  });
  const commands = {
    view: () => JSON.stringify({ ...is, labels: nodes, comments: is.comments.map((b) => ({ body: b })) }),
    comment: (args) => {
      is.comments.push(flag(args, '--body'));
      return '';
    },
    close: () => {
      is.state = 'CLOSED';
      return '';
    },
    list: () => JSON.stringify([{ number: N, body, state: is.state, labels: nodes }]),
    edit: () => '',
  };
  const gh = (args) => {
    const write = boardWrite(args);
    if (write) {
      if (write.fieldId === 'S') {
        status = write.value;
      }
      return write.answer;
    }
    if (args[0] === 'api') {
      if (args[1] === 'graphql') {
        return JSON.stringify({ data: { repository: { issue: issue() } } });
      }
      return /issues\/\d+$/u.test(args.find((a) => a.startsWith('repos/')) ?? '') ? String(N + 10_000) : '';
    }
    if (args[0] === 'issue' && commands[args[1]]) {
      return commands[args[1]](args);
    }
    return args[0] === 'project' ? '' : '[]';
  };
  return { is, gh };
}

const emitter = () => new EventEmitter();

/** A fake `claude` process: each worker commits one file of its role, the reviewer passes. */
function fakeProcess(pid, role, cwd) {
  const play = () => {
    if (role === 'reviewer') {
      return { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
    }
    commitFile(cwd, `${role}.txt`);
    return { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
  };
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
    async end() {
      await REAL.sleep(0);
      const result = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01 };
      p.stdout.emit('data', `${JSON.stringify({ ...result, structured_output: play() })}\n`);
      setImmediate(() => {
        p.emit('close', 0);
      });
    },
  };
  return p;
}

function makeRepo(t) {
  const prefix = path.join(tmpdir(), 'swarm-pipeline-profiles-');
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
  for (const role of ['coder', 'tester', 'reviewer', 'merger', 'optimizer']) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

/** Run the loop on ticket N. Returns the roles that ran, the events and the issue. */
async function runSwarm(t, { pipeline = null, body = BODY, labels = [] } = {}) {
  const root = makeRepo(t);
  if (pipeline) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline));
  }
  const bin = path.join(root, '.claude', 'claude-fake');
  const tracker = fakeTracker({ body, labels });
  t.after(() => {
    Object.assign(childProcess, { spawn: REAL.spawn, execFileSync: REAL.execFileSync });
    syncBuiltinESMExports();
  });
  const roles = [];
  let pid = 900_000_000;
  const start = (args, opts) => {
    const role = flag(args, '--agent').replace(/^swarm-/u, '');
    roles.push(role);
    return fakeProcess(++pid, role, opts.cwd);
  };
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  t.mock.method(console, 'log', () => null);
  const swarmCfg = { claudeBin: bin, autoPause: false, agentTimeoutMin: 10, slots: 2 };
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: FIELDS };
  const swarm = new Swarm({ ...cfg, swarm: swarmCfg }, `t${N}`, 'base');
  await swarm.loop({ only: [N] });
  return { roles, log: readFileSync(swarm.logPath, 'utf8'), issue: tracker.is };
}

const LEAN = 'lean-docs-loop';

const CHOICES = [
  { by: 'a label', when: 'docs', match: { labels: ['docs'] } },
  { by: 'a text line', when: 'Kind: docs', match: { body: `${BODY}\n\nKind: docs` } },
];

for (const { by, when, match } of CHOICES) {
  void test(`a run with a profile chosen by ${by} uses it and names it in the events`, OPTIONS, async (t) => {
    const pipeline = withProfiles({ [LEAN]: { when, remove: ['tester'] } });
    const run = await runSwarm(t, { pipeline, ...match });
    assert.equal(run.issue.state, 'CLOSED', run.log);
    const why = `the issue that the runner reads from the tracker must give ${by} to resolvePipeline\n${run.log}`;
    assert.deepEqual(run.roles, ['coder', 'reviewer'], why);
    assert.match(run.log, new RegExp(String.raw`#${N}\b.*${LEAN}`, 'u'));
  });
}

void test('a run of a Tests: none ticket names the built-in profile in the events', OPTIONS, async (t) => {
  const run = await runSwarm(t, { body: `${BODY}\n\nTests: none` });
  assert.equal(run.issue.state, 'CLOSED', run.log);
  assert.deepEqual(run.roles, ['coder', 'reviewer'], run.log);
  assert.match(run.log, new RegExp(String.raw`#${N}\b.*no-tests`, 'u'));
});

void test('a unit ladder climbs after one soft FAIL, and a reviewer with a model keeps it', OPTIONS, async (t) => {
  // A dynamic import: this harness has gates and review verdicts, which the fake of this file has not.
  const ladderRun = await import('../../fixtures/pipeline-ladder-harness.mjs');
  const pipeline = ladderRun.softGate(2);
  ladderRun.stageOf(pipeline, 'review').agents[0].model = 'tier3';
  pipeline.profiles = { quick: { when: 'Kind: quick', ladder: { softFailsPerTier: 1 } } };
  const { fails, tiers, closed } = ladderRun;
  const body = `${ladderRun.BODY}\n\nUnit: quick`;
  const done = await ladderRun.runSwarm(t, { pipeline, verdicts: fails(1), body });
  closed(done);
  // The repo goes when the test ends, so the cost records are read now.
  const [root] = done.runs[0].cwd.split(`${path.sep}.claude${path.sep}`);
  const usage = readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  // One soft gate FAIL climbs, then the reviewer's hard FAIL climbs the workers again.
  assert.deepEqual(tiers(done, 'coder'), ['sonnet medium', 'sonnet high', 'sonnet xhigh'], done.log);
  assert.deepEqual(tiers(done, 'reviewer'), ['opus high', 'opus xhigh'], done.log);
  const recorded = usage.filter((r) => r.role === 'reviewer').map((r) => `${r.model} ${r.effort}`);
  assert.deepEqual(recorded, ['tier3 high', 'tier3 xhigh'], 'the cost records carry the tier used');
});

void test('a run with no matching profile names none', OPTIONS, async (t) => {
  const pipeline = withProfiles({ [LEAN]: { when: 'docs', remove: ['tester'] } });
  const run = await runSwarm(t, { pipeline });
  assert.equal(run.issue.state, 'CLOSED', run.log);
  assert.ok(!run.log.includes(LEAN), run.log);
});
