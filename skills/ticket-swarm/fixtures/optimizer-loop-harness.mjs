// The fake tracker, agents and repo of the optimizer-loop end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { Swarm } from '../runner/interface-commands.mjs';
import { boardWrite } from './board-write.mjs';

export const REAL = {
  spawn: childProcess.spawn,
  spawnSync: childProcess.spawnSync,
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

export const SOURCE = 100;
export const ACCEPTANCE = ['the a file exists', 'the b file exists'];
export const LIMITS = { compactions: 3, failRounds: 9, cost: 1000 };
// A fake agent runs real git, so a loaded machine needs seconds: only a test with a hung run has a short limit.
export const TIMEOUT_MIN = 10;
export const HANG_TIMEOUT_MIN = 0.1; // 6 s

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
    options: Object.fromEntries(['Tier 3', 'Tier 2', 'Tier 1', 'Human', 'Parent'].map((s) => [s, s])),
  },
  rounds: { id: 'R' },
  cost: { id: 'C' },
};

export const flag = (args, name) => args[args.indexOf(name) + 1];
export const valueOf = (args, prefix) => args.find((a) => a.startsWith(prefix))?.slice(prefix.length);

export function issueStore() {
  const issues = new Map();
  const events = []; // what happened, in order: closes here, agent starts from the fake agent runner
  let next = 200;
  const takeNumber = () => next++;
  const add = (n, { title, body, planned = null }) => {
    const item = planned ? { status: 'Ready', planned } : null;
    issues.set(n, { n, title, body, state: 'OPEN', item, comments: [], children: [], blockedBy: [] });
  };
  const get = (n) => {
    const issue = issues.get(Number(n));
    if (!issue) {
      throw new Error(`no issue #${n}`);
    }
    return issue;
  };
  return { add, get, events, issues, takeNumber };
}

export function graphql({ get }, args) {
  const is = get(valueOf(args, 'n='));
  const ref = (n) => ({ number: n, state: get(n).state });
  const nodes = [];
  if (is.item) {
    const select = Object.entries({ S: is.item.status, M: is.item.planned }).filter(([, name]) => name);
    nodes.push({
      id: `I${is.n}`,
      project: { id: 'P' },
      fieldValues: { nodes: select.map(([id, name]) => ({ name, field: { id } })) },
    });
  }
  const issue = {
    id: `N${is.n}`,
    number: is.n,
    state: is.state,
    title: is.title,
    body: is.body,
    projectItems: { nodes },
    blockedBy: { nodes: is.blockedBy.map((n) => ref(n)) },
    subIssues: { nodes: is.children.map((n) => ref(n)) },
  };
  return JSON.stringify({ data: { repository: { issue } } });
}

export function api(store, args) {
  const { get } = store;
  const write = boardWrite(args);
  if (write) {
    const { item } = store.get(write.itemId.slice(1));
    if (write.fieldId === 'S') {
      item.status = write.value;
    } else if (write.fieldId === 'M') {
      item.planned = write.value;
    }
    return write.answer;
  }
  if (args[1] === 'graphql') {
    return graphql(store, args);
  }
  const url = args.find((a) => a.startsWith('repos/'));
  const [, n, list] = /issues\/(?<n>\d+)(?:\/(?<list>.+))?$/u.exec(url);
  if (!list) {
    return String(Number(n) + 10_000); // the database id
  }
  const links = list === 'sub_issues' ? get(n).children : get(n).blockedBy;
  if (args.includes('POST')) {
    links.push(Number(valueOf(args, 'sub_issue_id=') ?? valueOf(args, 'issue_id=')) - 10_000);
    return '';
  }
  return links.join('\n');
}

export function project({ get }, args) {
  if (args[1] === 'item-add') {
    get(args[args.indexOf('--url') + 1].split('/').pop()).item ??= { status: null, planned: null };
  }
  return '';
}

export const issueCommands = ({ add, get, issues, events, takeNumber }) => ({
  create(args) {
    const n = takeNumber();
    add(n, { title: flag(args, '--title'), body: flag(args, '--body') });
    return `https://github.com/o/r/issues/${n}`;
  },
  list: () => JSON.stringify([...issues.values()].map((i) => ({ number: i.n, body: i.body, state: i.state }))),
  view(args) {
    const is = get(args[2]);
    return JSON.stringify({ ...is, number: is.n, comments: is.comments.map((body) => ({ body })) });
  },
  comment(args) {
    get(args[2]).comments.push(flag(args, '--body'));
    return '';
  },
  close(args) {
    get(args[2]).state = 'CLOSED';
    events.push(`close ${args[2]}`);
    return '';
  },
  edit(args) {
    if (args.includes('--body')) {
      get(args[2]).body = flag(args, '--body');
    }
    return '';
  },
});

export function fakeTracker() {
  const store = issueStore();
  const commands = issueCommands(store);
  const gh = (args) => {
    if (args[0] === 'api') {
      return api(store, args);
    }
    if (args[0] === 'project') {
      return project(store, args);
    }
    if (args[0] === 'issue' && commands[args[1]]) {
      return commands[args[1]](args);
    }
    return '[]';
  };
  return { ...store, gh };
}

// --- the fake agent runner (`claude`) ---

export const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
export const pass = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
export const fail = {
  verdict: 'FAIL',
  commands: [],
  findings: [{ role: 'coder', file: 'source.txt', problem: 'half of the work is not done', size: 'large' }],
  permission: '',
};

export const child = (id, acceptance, blockedBy = []) => ({
  id,
  title: `Part ${id}`,
  what: `make the ${id} file`,
  acceptance: [acceptance],
  covers: [],
  testSeam: 'Tests: none',
  files: [`part-${id}.txt`],
  model: 'tier1',
  blockedBy,
});

// The blocked child comes first: the order must come from the links, not from the answer.
export const SPLIT = {
  action: 'split',
  reason: 'the ticket is too big for one run',
  model: '',
  children: [child('b', ACCEPTANCE[1], ['a']), child('a', ACCEPTANCE[0])],
  permission: '',
};
export const KEEP = { action: 'keep', reason: 'it cannot be split', model: '', children: [], permission: '' };

/** What each role does unless a script says otherwise. A worker commits one file in its worktree. */
export function defaultAct(run, tracker) {
  if (run.role === 'reviewer') {
    return { out: pass };
  }
  if (run.role === 'optimizer') {
    return { out: SPLIT };
  }
  if (run.n !== SOURCE && run.role === 'coder') {
    const file = `${tracker.get(run.n).title.toLowerCase().replaceAll(' ', '-')}.txt`;
    if (!existsSync(path.join(run.cwd, file))) {
      commitFile(run.cwd, file);
    }
  } else if (run.role === 'coder' || run.role === 'tester') {
    const file = run.role === 'coder' ? 'source.txt' : 'source.test.js';
    commitFile(run.cwd, file, `${file} round ${run.index}\n`);
  }
  return { out: work };
}

/** The stream-json lines of one agent run. */
export function streamOf({ out, cost = 0.01, compactions = 0, hang = false }) {
  const lines = Array.from({ length: compactions }, () => ({ type: 'system', subtype: 'compact_boundary' }));
  if (!hang) {
    lines.push({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: cost, structured_output: out });
  }
  return lines.map((line) => `${JSON.stringify(line)}\n`).join('');
}

export const emitter = () => new EventEmitter();

/** A process that plays one agent run when it gets its prompt. */
export function fakeProcess(pid, play) {
  const p = emitter();
  p.pid = pid;
  p.stdout = Object.assign(emitter(), { setEncoding: () => null });
  p.stderr = emitter();
  let timer = null;
  let ended = false;
  const end = (code) => {
    if (!ended) {
      ended = true;
      clearTimeout(timer);
      setImmediate(() => {
        p.emit('close', code);
      });
    }
  };
  p.kill = () => {
    end(null);
  };
  p.stdin = {
    end(prompt) {
      const answer = () => {
        const act = play(String(prompt));
        p.stdout.emit('data', streamOf(act));
        if (act.hang) {
          // Alive until the runner kills it.
          timer = setInterval(() => {
            assert.ok(!ended);
          }, 1000);
        } else {
          end(0);
        }
      };
      setImmediate(answer);
    },
  };
  return p;
}

/** Hold the answer of process `p` back for `ms`. */
export function delayed(p, ms) {
  const answer = p.stdin.end;
  p.stdin.end = async (prompt) => {
    await REAL.sleep(ms);
    answer(prompt);
  };
  return p;
}

/** Route the child processes of the runner: `claude` to `start`, `gh` to the tracker, the rest to the real ones. */
export function patchProcesses({ bin, tracker, start, procs }) {
  childProcess.spawn = (cmd, args, opts) => (cmd === bin ? start(args, opts) : REAL.spawn(cmd, args, opts));
  childProcess.spawnSync = (cmd, args, opts) => {
    const fake = cmd === 'taskkill' ? procs.get(Number(args[1])) : null;
    if (fake) {
      fake.kill();
      return { status: 0, stdout: '', stderr: '' };
    }
    return REAL.spawnSync(cmd, args, opts);
  };
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
}

/** The new entry of an agent run, from the arguments of the `claude` call. */
export function runOf(runs, args, cwd) {
  const role = flag(args, '--agent').replace(/^swarm-/u, '');
  const n = Number(/^[tp](?<n>\d+)-/u.exec(path.basename(cwd))?.groups.n ?? SOURCE);
  const index = runs.filter((r) => r.n === n && r.role === role).length + 1;
  return { role, n, cwd, model: flag(args, '--model'), effort: flag(args, '--effort'), index };
}

/** What the agent of `run` does once it has its prompt. */
export function perform({ run, plan, tracker, prompt }) {
  run.prompt = prompt;
  // What the worktree holds when the agent starts.
  const names = ['source.txt', 'wip.txt', 'part-a.txt'];
  run.has = Object.fromEntries(names.map((f) => [f, existsSync(path.join(run.cwd, f))]));
  plan.before?.(run);
  // A script that gives its own answer, or that hangs, does none of the default work.
  const act = plan.hang || plan.out ? plan : { ...defaultAct(run, tracker), ...plan };
  run.ended = !act.hang;
  return act;
}

/**
 * `script(run)` returns what one agent run does: `{ out, cost, compactions, hang, delay, before }`, or nothing for
 * the default of its role. `run` is `{ role, n, cwd, model, effort, index }`; `index` counts from 1 per ticket
 * and role.
 */
export function fakeAgents({ tracker, bin, script }) {
  const runs = [];
  const procs = new Map();
  let pid = 900_000_000;
  const start = (args, opts) => {
    const run = runOf(runs, args, opts.cwd);
    runs.push(run);
    tracker.events.push(`start ${run.role} ${run.n}`);
    const plan = script(run) ?? {};
    const p = fakeProcess(++pid, (prompt) => perform({ run, plan, tracker, prompt }));
    const { kill } = p;
    p.kill = () => {
      run.killed = true;
      kill();
    };
    procs.set(p.pid, p);
    return plan.delay ? delayed(p, plan.delay) : p;
  };
  patchProcesses({ bin, tracker, start, procs });
  const of = (role, n = SOURCE) => runs.filter((r) => r.role === role && r.n === n);
  return { runs, of };
}

// --- the repo and the run ---

/** A repository with a `base` branch that no checkout holds, and the agent definitions. */
export function makeRepo(t) {
  const prefix = path.join(tmpdir(), 'swarm-optimizer-');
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

export const CHECKLIST = ACCEPTANCE.map((a) => `- [ ] ${a}`);
export const SOURCE_BODY = ['## What to build', '', 'Two files.', '', '## Acceptance criteria', '', ...CHECKLIST].join('\n');

/** Run the loop on the source ticket. `optimizer: null` omits the `swarm.optimizer` key; `false` sets it. */
export async function runSwarm(t, { optimizer = LIMITS, script = () => null, parent = null, timeoutMin = TIMEOUT_MIN } = {}) {
  const root = makeRepo(t);
  const bin = path.join(root, '.claude', 'claude-fake');
  const tracker = fakeTracker();
  tracker.add(SOURCE, { title: 'Two files', body: SOURCE_BODY, planned: 'Tier 2' });
  if (parent) {
    tracker.add(parent, { title: 'Parent', body: 'parent', planned: 'Parent' });
    tracker.get(parent).children.push(SOURCE);
  }
  t.after(() => {
    Object.assign(childProcess, {
      spawn: REAL.spawn,
      spawnSync: REAL.spawnSync,
      execFileSync: REAL.execFileSync,
    });
    syncBuiltinESMExports();
  });
  const agents = fakeAgents({ tracker, bin, script });
  t.mock.method(console, 'log', () => null);
  const swarmCfg = {
    claudeBin: bin,
    autoPause: false,
    agentTimeoutMin: timeoutMin,
    slots: 2,
    ...(optimizer === null ? {} : { optimizer }),
  };
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: FIELDS };
  const swarm = new Swarm({ ...cfg, swarm: swarmCfg }, parent ? `p${parent}` : `t${SOURCE}`, 'base');
  await swarm.loop(parent ? { parent } : { only: [SOURCE] });
  const log = readFileSync(swarm.logPath, 'utf8');
  const files = git(root, 'ls-tree', '-r', '--name-only', 'base').split('\n');
  const subs = [...tracker.issues.values()].filter((i) => i.n >= 200);
  const sub = (id) => subs.find((i) => i.title === `Part ${id}`);
  return { root, tracker, agents, log, files, subs, sub, swarm };
}

/** Every agent of the source ran at the planned model and the first effort: no ladder step. */
export function noLadderStep({ agents, log }) {
  const climbed = agents.runs.filter(
    (r) =>
      r.n === SOURCE &&
      ['coder', 'tester', 'reviewer'].includes(r.role) &&
      !(r.model === 'sonnet' && r.effort === 'medium'),
  );
  assert.deepEqual(
    climbed.map((r) => `${r.role} ${r.model} ${r.effort}`),
    [],
    log,
  );
}

export const optimizerRuns = ({ agents }) => agents.runs.filter((r) => r.role === 'optimizer');

/** A safety limit, not a wait: a loaded machine runs a whole ticket in minutes. */
export const OPTIONS = { timeout: 300_000 };

/** A split after the source committed work: the coder compacts too often. */
export const tooBig = (r) => {
  if (r.n === SOURCE && r.role === 'coder') {
    return { compactions: 7, before: (it) => commitFile(it.cwd, 'source.txt', `half ${it.index}\n`), out: work };
  }
  return r.role === 'reviewer' && r.n === SOURCE && r.index === 1 ? { out: fail } : null;
};

/** The sub-tickets ran in order on the source's work, the result is on the base and every ticket is closed. */
export function splitRanToTheEnd(run) {
  const { tracker, agents, log, files, sub } = run;
  assert.ok(sub('a') && sub('b'), log);
  const a = sub('a').n;
  const b = sub('b').n;
  assert.equal(agents.of('coder', a).length, 1, log);
  assert.equal(agents.of('coder', b).length, 1, log);
  const at = (event) => {
    const i = tracker.events.indexOf(event);
    assert.notEqual(i, -1, `no "${event}" in ${tracker.events.join(', ')}\n${log}`);
    return i;
  };
  assert.ok(at(`close ${a}`) < at(`start coder ${b}`), `#${b} started before its blocker closed\n${log}`);
  assert.ok(agents.of('coder', a)[0].has['source.txt'], 'the first sub-ticket lacks the source work');
  assert.ok(agents.of('coder', b)[0].has['source.txt'], 'the second sub-ticket lacks the source work');
  assert.ok(agents.of('coder', b)[0].has['part-a.txt'], 'the second sub-ticket lacks the first one');
  for (const file of ['source.txt', 'part-a.txt', 'part-b.txt']) {
    assert.ok(files.includes(file), `${file} did not reach the base\n${log}`);
  }
  assert.ok(at(`close ${a}`) < at(`close ${SOURCE}`) && at(`close ${b}`) < at(`close ${SOURCE}`), log);
  assert.equal(tracker.get(SOURCE).state, 'CLOSED', log);
}

/** The coder fills its context many times and leaves part of the work undone: a size trigger. */
export const sizeScript = (r) => {
  if (r.role === 'coder' && r.n === SOURCE) {
    return {
      compactions: 7,
      before: (it) => commitFile(it.cwd, 'source.txt', `half ${it.index}
`),
      out: { ...work, unmet: ['the b file: no context left'] },
    };
  }
  return r.role === 'reviewer' && r.n === SOURCE ? { out: fail } : null;
};
