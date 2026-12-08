// The fake tracker, agents and repo of the pipeline-copy end-to-end tests, shared by their files.
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { Swarm } from '../runner/loop.mjs';
import { boardWrite } from './board-write.mjs';

export const REAL = {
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
export const { DEFAULT_PIPELINE } = await import('../runner/pipeline.mjs');

export const N = 100;
export const KEY = `t${N}`;
/** A safety limit, not a wait: a loaded machine runs a whole ticket in minutes. */
export const OPTIONS = { timeout: 300_000 };
export const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

export function commitFile(cwd, name, text = `${name}\n`) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

// --- the two pipelines ---

export const stageOf = (p, kind) => p.stages.find((s) => s.kind === kind);
export const workRoles = (p) => stageOf(p, 'work').agents.map((a) => a.role);
export const reviewRoles = (p) => p.stages.filter((s) => s.kind === 'review').flatMap((s) => s.agents.map((a) => a.role));

/** The pipeline of the start of the run: the default with a third worker, `docs`. */
export function oldPipeline() {
  const p = structuredClone(DEFAULT_PIPELINE);
  stageOf(p, 'work').agents.push({ role: 'docs', agent: 'swarm-docs', owns: '^docs' });
  stageOf(p, 'merge').order.push('docs');
  return p;
}

/** The changed file: two workers, and a second review by `ui`. */
export function newPipeline() {
  const p = structuredClone(DEFAULT_PIPELINE);
  const ui = { id: 'ui-review', kind: 'review', agents: [{ role: 'ui', agent: 'swarm-ui' }], fail: 'hard' };
  p.stages.splice(-1, 0, ui);
  return p;
}

export function writePipeline(root, pipeline) {
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline, null, 2));
}

// --- the fake tracker (`gh`) ---

export const FIELDS = {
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

export const flag = (args, name) => args[args.indexOf(name) + 1];

export function graphqlOf(is) {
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

export const issueCommands = (is) => ({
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

export function fakeTracker(body) {
  const item = { status: 'Ready', planned: 'Sonnet' };
  const is = { n: N, title: 'Some files', body, state: 'OPEN', item, comments: [] };
  const issueCmd = issueCommands(is);
  const gh = (args) => {
    const write = boardWrite(args);
    if (write) {
      if (write.fieldId === 'S') {
        is.item.status = write.value;
      }
      return write.answer;
    }
    if (args[0] === 'api') {
      if (args[1] === 'graphql') {
        return graphqlOf(is);
      }
      return /issues\/\d+$/u.test(args.find((a) => a.startsWith('repos/')) ?? '') ? String(N + 10_000) : '';
    }
    if (args[0] === 'issue' && issueCmd[args[1]]) {
      return issueCmd[args[1]](args);
    }
    return args[0] === 'project' ? '' : '[]';
  };
  return { gh };
}

// --- the fake agent runner (`claude`) ---

export const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
export const PASS = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
/** A hard review FAIL with one large finding for the coder. */
export const FAIL = {
  verdict: 'FAIL',
  commands: ['check: fail'],
  findings: [{ role: 'coder', file: 'coder.txt', problem: 'broken', size: 'large' }],
  permission: '',
};

/** A worker commits one file of its role; the reviewers pass. */
export function act(run) {
  if (run.role === 'reviewer' || run.role === 'ui') {
    return PASS;
  }
  commitFile(run.cwd, `${run.role}.txt`, `${run.role} round ${run.index}\n`);
  return work;
}

export const streamOf = (out) =>
  `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, structured_output: out })}\n`;

export const emitter = () => new EventEmitter();

export function fakeProcess(pid, play) {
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
export function fakeAgents(t, { tracker, bin, hooks }) {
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
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  return runs;
}

// --- the repo and the runners ---

export function makeRepo(t) {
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

export const BODY = ['## What to build', '', 'Files.', '', '## Acceptance criteria', '', '- [ ] the files exist'].join('\n');

/** A repo with a fake tracker and agents. `runner()` is a new runner process of a run: it reads the state file. */
export function setup(t, { body = BODY } = {}) {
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

export const rolesOf = (runs) => [...new Set(runs.map((r) => r.role))].toSorted((a, b) => a.localeCompare(b));
export const OLD_ROLES = ['coder', 'docs', 'reviewer', 'tester'];

/** The coder stops the ticket in its first run. */
export const blockFirstCoder = (run) =>
  run.role === 'coder' && run.index === 1 ? { ...work, blocker: 'needs a decision' } : null;
