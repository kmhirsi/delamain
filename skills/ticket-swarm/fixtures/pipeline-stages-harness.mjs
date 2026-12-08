// The fake tracker, agents and repo of the pipeline-stages end-to-end tests, shared by their files.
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
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

// A dynamic import: the file keeps to the dependency limit.
export const { DEFAULT_PIPELINE } = await import('../runner/pipeline.mjs');

export const N = 100;
/** A safety limit, not a wait: a loaded machine runs a whole ticket in minutes. */
export const OPTIONS = { timeout: 300_000 };
export const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

export function commitFile(cwd, name, text = `${name}\n`) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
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
  const is = { n: N, title: 'Two files', body, state: 'OPEN', item, comments: [] };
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
  return { is, gh };
}

// --- the fake agent runner (`claude`) ---

export const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
export const PASS = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
export const fail = (problem) => ({
  verdict: 'FAIL',
  commands: ['check: fail'],
  findings: [{ role: 'coder', file: 'coder.txt', problem, size: 'large' }],
  permission: '',
});

export const REVIEWERS = new Set(['reviewer', 'ui']);

/** A worker commits one file of its role; a reviewer gives the verdict of its run in `verdicts`, else PASS. */
export function act(run, verdicts) {
  if (REVIEWERS.has(run.role)) {
    return verdicts[run.role]?.[run.index - 1] ?? PASS;
  }
  commitFile(run.cwd, `${run.role}.txt`, `${run.role} round ${run.index}\n`);
  return work;
}

export const streamOf = (out) =>
  `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, structured_output: out })}\n`;

export const emitter = () => new EventEmitter();

export function fakeProcess(pid, play, delay) {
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

export function fakeAgents({ tracker, bin, delays = {}, verdicts = {} }) {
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
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  return runs;
}

// --- the repo and the run ---

/** A gate that fails until the coder has worked a second round. */
export const GATE = [
  "import { readFileSync } from 'node:fs';",
  "process.exit(/round [2-9]/u.test(readFileSync('coder.txt', 'utf8')) ? 0 : 1);",
  '',
].join('\n');
export const GATE_CMD = 'node gate.mjs';

export function makeRepo(t, roles) {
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

export const BODY = ['## What to build', '', 'Files.', '', '## Acceptance criteria', '', '- [ ] the files exist'].join('\n');

/** Run the loop on ticket N with an optional `pipeline` file, and the board gates `checks`. */
export async function runSwarm(t, { pipeline = null, checks = [], delays, verdicts } = {}) {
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

export const stageOf = (p, kind) => p.stages.find((s) => s.kind === kind);

/** The default, with `checks` between the merge and the land. */
export function withChecks(...checks) {
  const p = structuredClone(DEFAULT_PIPELINE);
  p.stages = [stageOf(p, 'work'), stageOf(p, 'merge'), ...checks, stageOf(p, 'land')];
  return p;
}

export const review = (id, roles) => ({
  id,
  kind: 'review',
  agents: roles.map((role) => ({ role, agent: `swarm-${role}` })),
  fail: 'hard',
});
export const gates = (id, failAs, commands = [GATE_CMD]) => ({ id, kind: 'gates', commands, rerun: [], fail: failAs });

export const of = (run, role) => run.runs.filter((r) => r.role === role);
export const tierOf = (r) => `${r.model} ${r.effort}`;
export const overlap = (a, b) => a.startedAt < b.endedAt && b.startedAt < a.endedAt;
export const twoReviewers = () => withChecks(gates('gates', 'soft', []), review('review', ['reviewer', 'ui']));
