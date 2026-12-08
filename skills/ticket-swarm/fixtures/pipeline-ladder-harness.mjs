// The fake tracker, agents and repo of the pipeline-ladder end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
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
  return { is, gh };
}

// --- the fake agent runner (`claude`) ---

export const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
export const PASS = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
/** A hard review FAIL: one large finding for each role in `roles`. */
export const fail = (round, ...roles) => ({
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
export const fails = (count) => Array.from({ length: count }, (_, i) => fail(i + 1, 'coder'));

/** A worker commits one file of its role; the reviewer gives the verdict of its run in `verdicts`, else PASS. */
export function act(run, verdicts) {
  if (run.role === 'reviewer') {
    return verdicts[run.index - 1] ?? PASS;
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

export function fakeAgents({ tracker, bin, verdicts }) {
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
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  return runs;
}

// --- the repo and the run ---

/** A gate that fails until the coder has worked as many rounds as its argument says. */
export const GATE = [
  "import { readFileSync } from 'node:fs';",
  String.raw`const round = Number(/round (\d+)/u.exec(readFileSync('coder.txt', 'utf8'))[1]);`,
  'process.exit(round >= Number(process.argv[2]) ? 0 : 1);',
  '',
].join('\n');
export const gateAt = (round) => `node gate.mjs ${round}`;

export function makeRepo(t) {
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

export const BODY = ['## What to build', '', 'Files.', '', '## Acceptance criteria', '', '- [ ] the files exist'].join('\n');

/** Run the loop on ticket N with an optional `pipeline` file and `board` keys of the swarm config. */
export async function runSwarm(t, { pipeline = null, board = {}, verdicts = [], body = BODY } = {}) {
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

export const stageOf = (p, kind) => p.stages.find((s) => s.kind === kind);

/** The default pipeline, changed by `edit`. */
export function pipelineWith(edit) {
  const p = structuredClone(DEFAULT_PIPELINE);
  edit(p);
  return p;
}

export const withLadder = (ladder) => pipelineWith((p) => Object.assign(p.ladder, ladder));
export const withWho = (who) =>
  pipelineWith((p) => {
    p.back.who = who;
  });

/** The default with a third worker, `docs`. */
export const threeWorkers = (who) =>
  pipelineWith((p) => {
    stageOf(p, 'work').agents.push({ role: 'docs', agent: 'swarm-docs', owns: 'docs' });
    stageOf(p, 'merge').order.push('docs');
    p.back.who = who;
  });

/** The default with a soft gate that passes in coder round `round`. */
export const softGate = (round, ladder = {}) =>
  pipelineWith((p) => {
    stageOf(p, 'gates').commands = [gateAt(round)];
    Object.assign(p.ladder, ladder);
  });

export const of = (run, role) => run.runs.filter((r) => r.role === role);
export const tiers = (run, role) => of(run, role).map((r) => `${r.model} ${r.effort}`);
export const counts = (run, ...roles) => roles.map((role) => of(run, role).length);
export const closed = (run) => assert.equal(run.tracker.is.state, 'CLOSED', run.log);

// --- the default ladder ---

export const DEFAULT_CLIMB = ['sonnet medium', 'sonnet high', 'sonnet xhigh', 'opus medium'];
