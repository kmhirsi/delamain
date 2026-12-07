// The fake agent runners, tracker and repo of the run-provider end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { OWN_CHOICES, registerStandInProvider } from './stand-in-provider.mjs';
import { Swarm } from '../runner/loop.mjs';
import { STARTS } from '../runner/start.mjs';

/** The `--settings` of a stand-in agent carry this mark, to tell its permissions apart from Claude Code's. */
export const STAND_IN_RULES = 'stand-in-rules';
registerStandInProvider({
  ...OWN_CHOICES,
  permissionSettings: (allow = []) => JSON.stringify({ mark: STAND_IN_RULES, permissions: { allow } }),
});

export const REAL = {
  spawn: childProcess.spawn,
  execFileSync: childProcess.execFileSync,
  sleep: timers.setTimeout,
};

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}
// The idle wait of the run loop must not keep the test process alive.
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

export const N = 200;
export const PARENT = 7;
/** A safety limit, not a wait: a loaded machine runs a whole ticket in minutes. */
export const OPTIONS = { timeout: 300_000 };
export const UNFINISHED = ['new', 'running', 'resume', 'split', 'critical'];

export const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

export function commitFile(cwd, name, text) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

export function makeRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'swarm-run-provider-')));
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
  writeFileSync(path.join(root, '.claude', 'standin-fake'), '');
  return root;
}

export const FIELDS = {
  status: {
    id: 'S',
    options: Object.fromEntries(['Backlog', 'Ready', 'In progress', 'In review', 'Done'].map((s) => [s, s])),
  },
  planned: { id: 'M', options: Object.fromEntries(['Opus', 'Sonnet', 'Haiku'].map((s) => [s, s])) },
  rounds: { id: 'R' },
  cost: { id: 'C' },
};

/** The board config of the temp repo; `swarm` adds to or replaces the `swarm` section. */
export function configOf(root, swarm = {}) {
  return {
    root,
    repo: 'o/r',
    o: 'o',
    r: 'r',
    owner: 'o',
    number: 1,
    projectId: 'P',
    fields: FIELDS,
    swarm: {
      claudeBin: path.join(root, '.claude', 'claude-fake'),
      standinBin: path.join(root, '.claude', 'standin-fake'),
      autoPause: false,
      slots: 1,
      checks: [],
      ...swarm,
    },
  };
}

export const stateFile = (root, key) => path.join(root, '.claude', 'swarm', `${key}.json`);
export const readState = (root, key) => JSON.parse(readFileSync(stateFile(root, key), 'utf8'));

/**
 * Save a run state with one ticket per phase; `provider` omitted gives a run from before this change.
 * `attempts[i]` is the Provider recorded for the attempt of ticket `N + i`, if any.
 */
export function seedState(root, key, { base = 'base', provider, phases = [], attempts = [] }) {
  const tickets = Object.fromEntries(
    phases.map((phase, i) => [
      N + i,
      { phase, failures: 0, rounds: 0, rows: [], findings: [], ...(attempts[i] && { provider: attempts[i] }) },
    ]),
  );
  mkdirSync(path.dirname(stateFile(root, key)), { recursive: true });
  writeFileSync(stateFile(root, key), JSON.stringify({ key, base, ...(provider && { provider }), tickets }));
}

/** Fake `gh`: one open Sonnet issue with no children. */
export function fakeTracker() {
  const issues = new Map();
  const issueOf = (number) => {
    if (!issues.has(number)) {
      issues.set(number, { state: 'OPEN', status: 'Ready', body: '## What to build\n\nOne file.\n' });
    }
    return issues.get(number);
  };
  return (args) => {
    // `issue <verb> <n>` names the issue; a board edit names its item `I<n>`.
    const item = args.find((a) => /^I\d+$/u.test(a));
    const named = Number(item ? item.slice(1) : args[0] === 'issue' ? args[2] : N) || N;
    const issue = issueOf(named);
    if (args[0] === 'api') {
      if (args[1] !== 'graphql') {
        return '';
      }
      const number = Number(/(?:number|n)=(\d+)/u.exec(args.join(' '))?.[1] ?? N);
      const values = [
        { name: issueOf(number).status, field: { id: 'S' } },
        { name: 'Sonnet', field: { id: 'M' } },
      ];
      const asked = issueOf(number);
      const data = {
        id: `N${number}`,
        number,
        state: asked.state,
        title: 'One file',
        body: asked.body,
        projectItems: { nodes: [{ id: `I${number}`, project: { id: 'P' }, fieldValues: { nodes: values } }] },
        blockedBy: { nodes: [] },
        subIssues: { nodes: [] },
      };
      return JSON.stringify({ data: { repository: { issue: data } } });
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
      return JSON.stringify({ ...issue, number: named, title: 'One file', comments: [] });
    }
    return args[0] === 'issue' ? '' : '[]';
  };
}

export function roleOf(opts) {
  const base = path.basename(opts.cwd ?? '');
  if (base.endsWith('-coder')) {
    return 'coder';
  }
  if (base.endsWith('-tester')) {
    return 'tester';
  }
  return base.endsWith('-catchup') ? 'merger' : 'reviewer';
}

export function resultOf(role, cwd, index) {
  if (role === 'reviewer') {
    return { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
  }
  if (role === 'merger') {
    return { resolved: false, summary: 'cannot merge', permission: '' };
  }
  // The second ticket of a run writes its own files, so tickets that run side by side cannot conflict.
  const own = path.basename(cwd).includes(String(N + 1)) ? 'next-' : '';
  const file = `${own}${role === 'coder' ? 'source.txt' : 'source.test.js'}`;
  commitFile(cwd, file, `${file} round ${index}\n`);
  const commit = git(cwd, 'rev-parse', '--short', 'HEAD');
  return { commit, summary: 'done', unmet: [], blocker: '', permission: '' };
}

export function standInStream(out, model) {
  const events = [
    { type: 'system', subtype: 'init', session_id: 'stand-in', model },
    { type: 'result', subtype: 'success', structured_output: out, duration_ms: 100 },
  ];
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

/** True when `opts.cwd` is a ticket worktree (an agent run), not a usage probe. */
export const roleCwd = (opts) => /[\\/]\.claude[\\/]worktrees[\\/]/u.test(opts?.cwd ?? '');

/** A failed Claude Code stream-json output: an error result with its text and cost. */
export function claudeStream({ text = '', cost = 0 }) {
  const events = [
    { type: 'system', subtype: 'init', session_id: 'fake-claude', model: 'sonnet' },
    { type: 'result', subtype: 'success', is_error: true, result: text, total_cost_usd: cost, duration_ms: 100 },
  ];
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

/** End the fake CLI process `p` with a failed run. */
export function failRun(p, out) {
  p.stdout.emit('data', claudeStream(out));
  p.emit('close', out.code ?? 1);
}

/**
 * Fake `gh` and both agent CLIs. Returns the list of agent runs: `{ bin, role, model, prompt, cwd, at }`.
 * The fake stand-in answers with a result unless `standin.run` gives a failure; a run of the fake Claude is only
 * recorded and fails unless `claude.run` gives `{ ok: true }`. `claude.probe` is a text or a function giving it.
 */
export function fakeCli(t, root, { claude, standin } = {}) {
  const bins = new Map([
    [path.join(root, '.claude', 'claude-fake'), 'claude'],
    [path.join(root, '.claude', 'standin-fake'), 'standin'],
  ]);
  const gh = fakeTracker();
  const runs = [];
  childProcess.spawn = (cmd, args, opts) => {
    const bin = bins.get(cmd);
    if (!bin) {
      return REAL.spawn(cmd, args, opts);
    }
    const p = new EventEmitter();
    p.pid = 900_000_001;
    p.stdout = Object.assign(new EventEmitter(), { setEncoding: () => null });
    p.stderr = new EventEmitter();
    p.kill = () => p.emit('close', null);
    if (claude && !roleCwd(opts)) {
      // A usage probe outside the worktrees: it fails as the agents do.
      let done = false;
      p.stdin = { end: () => null, write: () => true, on: () => null };
      setImmediate(() => {
        if (!done) {
          done = true;
          const probe = bin === 'claude' ? claude.probe : '';
          const result = (typeof probe === 'function' ? probe() : probe) ?? '';
          p.stdout.emit('data', JSON.stringify({ type: 'result', is_error: true, result }));
          p.emit('close', 1);
        }
      });
      return p;
    }
    p.stdin = {
      async end(prompt) {
        const role = roleOf(opts);
        const at = args.indexOf('--model');
        const model = at >= 0 ? args[at + 1] : '';
        const settings = args.includes('--settings') ? args[args.indexOf('--settings') + 1] : '';
        runs.push({ bin, role, model, settings, prompt: String(prompt), cwd: opts.cwd, at: Date.now() });
        await REAL.sleep(0);
        const succeed = () => {
          const index = runs.filter((r) => r.role === role).length;
          p.stdout.emit('data', standInStream(resultOf(role, opts.cwd, index), model));
          p.emit('close', 0);
        };
        if (bin === 'standin') {
          const out = standin?.run(role, opts.cwd);
          if (out) {
            failRun(p, out);
          } else {
            succeed();
          }
        } else if (claude) {
          const index = runs.filter((r) => r.role === role && r.bin === 'claude').length;
          const out = claude.run(role, opts.cwd, index);
          if (out.ok) {
            succeed();
          } else {
            failRun(p, out);
          }
        } else {
          p.emit('close', 1);
        }
      },
    };
    return p;
  };
  childProcess.execFileSync = (cmd, args, opts) => (cmd === 'gh' ? gh(args) : REAL.execFileSync(cmd, args, opts));
  syncBuiltinESMExports();
  t.after(() => {
    Object.assign(childProcess, { spawn: REAL.spawn, execFileSync: REAL.execFileSync });
    syncBuiltinESMExports();
  });
  t.mock.method(console, 'log', () => null);
  t.mock.method(console, 'error', () => null);
  return runs;
}

/** Overrides of the default Provider (claude): a stand-in run must use none of them. */
export const FLAT = { modelMap: { sonnet: 'flat-sonnet' }, coAuthor: { sonnet: 'Flat Author' } };

/** Every agent of a full ticket round ran on the stand-in, with its models, co-author and cost estimates. */
export function assertStandInRound(root, key, runs, { runProvider = 'standin' } = {}) {
  const log = readFileSync(path.join(root, '.claude', 'swarm', `${key}.log`), 'utf8');
  const state = readState(root, key);
  assert.equal(state.provider, runProvider, log);
  assert.equal(
    state.tickets[N].provider,
    'standin',
    `the attempt records its Provider
${log}`,
  );
  assert.equal(state.tickets[N].phase, 'done', log);
  assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
  for (const r of runs) {
    assert.equal(r.bin, 'standin', `${r.role} must run on the stand-in`);
    assert.equal(r.model, 'standin-sonnet', `${r.role} must not get the flat modelMap`);
    assert.match(r.settings, new RegExp(STAND_IN_RULES, 'u'), `${r.role} must get the stand-in permissions`);
    assert.doesNotMatch(r.prompt, /Flat Author|noreply@anthropic\.com/u);
  }
  assert.match(runs.find((r) => r.role === 'coder').prompt, /Co-Authored-By: Stand-in \(standin-sonnet\)/u);
  const records = readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line));
  assert.equal(records.length, 3);
  for (const rec of records) {
    assert.equal(rec.costEstimate, true, 'the cost comes from the stand-in');
    assert.ok(rec.costUsd > 0);
  }
  assert.ok(state.tickets[N].cost > 0);
}

export const LIMIT_TEXT = "You've hit your session limit · resets 3am";
export const CLAUDE_COST = 0.25;

/** The usage records of the run. */
export function usageRecords(root) {
  return readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line));
}

/** True when `commit` is reachable from `ref` in `root`. */
export function reaches(root, ref, commit) {
  try {
    git(root, 'merge-base', '--is-ancestor', commit, ref);
    return true;
  } catch {
    return false;
  }
}

/** Run `ticket <N>` with a backup on; a fake Claude that answers every agent with `text`. */
export async function runOnClaude(t, root, text, run = () => ({ text, cost: CLAUDE_COST })) {
  const runs = fakeCli(t, root, { claude: { run, probe: text } });
  const cfg = configOf(root, { backup: 'standin' });
  try {
    await STARTS.ticket({ cfg, current: '' }, [String(N), '--base', 'base']);
  } catch {
    // A ticket that fails may stop the run; its state is what the test reads.
  }
  const log = readFileSync(path.join(root, '.claude', 'swarm', `t${N}.log`), 'utf8');
  return { runs, log, state: readState(root, `t${N}`) };
}

// Near resets, the return to the priority and both Providers out. The tests run on a fake clock: the runner's
// waits move it on, so a pause of an hour ends in seconds and only by the runner itself.

export const MIN = 60e3;

/**
 * Mock `Date` from now on; a wait of the runner (or any sleep during a pause) moves the clock by its length,
 * after `hold` resolves.
 */
export function fakeClock(t, root, hold = () => null) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const pauseFile = path.join(root, '.claude', 'swarm', '_all.pause.json');
  const usual = timers.setTimeout;
  timers.setTimeout = async (ms, value, options) => {
    if (ms >= 5e3 || existsSync(pauseFile)) {
      await hold();
      t.mock.timers.tick(ms);
      return REAL.sleep(2, value, options);
    }
    return REAL.sleep(Math.min(ms, 50), value, options);
  };
  syncBuiltinESMExports();
  t.after(() => {
    timers.setTimeout = usual;
    syncBuiltinESMExports();
  });
}

/** The whole minute at least `minutes` from now. */
export const inMinutes = (minutes) => Math.ceil((Date.now() + minutes * MIN) / MIN) * MIN;

/** A reset time as Claude Code writes it, like `Dec 4, 3:05pm`. */
export function resetText(ms) {
  const d = new Date(ms);
  const month = d.toLocaleString('en-US', { month: 'short' });
  const minute = String(d.getMinutes()).padStart(2, '0');
  const half = d.getHours() < 12 ? 'am' : 'pm';
  return `${month} ${d.getDate()}, ${d.getHours() % 12 || 12}:${minute}${half}`;
}

export const limitError = (reset) => ({
  text: `You've hit your session limit · resets ${resetText(reset)}`,
  cost: CLAUDE_COST,
});

/** A fake Claude with no usage left until `reset`: its `/usage` says so and its agents fail. */
export function emptyUntil(reset) {
  return {
    probe: () => `Current session: ${Date.now() < reset ? 100 : 5}% used · resets ${resetText(reset)}`,
    run: () => (Date.now() < reset ? limitError(reset) : { ok: true }),
  };
}

export const AUTO = { autoPause: { atPercent: 95 } };

/** Run `ticket <N>` with a backup on and auto pause; returns the agent runs, the log and the state. */
export async function runWithBackup(t, root, fakes, swarm = {}) {
  const runs = fakeCli(t, root, fakes);
  const cfg = configOf(root, { backup: 'standin', ...AUTO, ...swarm });
  await STARTS.ticket({ cfg, current: '' }, [String(N), '--base', 'base']);
  const log = readFileSync(path.join(root, '.claude', 'swarm', `t${N}.log`), 'utf8');
  return { runs, log, state: readState(root, `t${N}`) };
}

export const binsOf = (runs) => [...new Set(runs.map((r) => r.bin))];

// Changing the priority and the backup of a run with `swarm.mjs provider <key>`.

export const SWARM = path.join(import.meta.dirname, '..', 'swarm.mjs');
export const REGISTER = pathToFileURL(path.join(import.meta.dirname, 'stand-in-register.mjs')).href;

/** `swarm.mjs <args>` in the temp repo, as the operator runs it, with the stand-in registered. */
export const swarmCli = (root, ...args) =>
  REAL.execFileSync(process.execPath, ['--import', REGISTER, SWARM, ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: 'pipe',
  });

/** Write the board config that a `swarm.mjs` process reads. */
export function writeBoard(root, swarm = {}) {
  const { repo, fields, projectId, owner, number, swarm: section } = configOf(root, swarm);
  const cfg = { repo, fields, projectId, owner, number, swarm: section };
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(cfg));
  appendFileSync(path.join(root, '.git', 'info', 'exclude'), 'docs/\n');
}

export const KEY = `t${N}-${N + 1}`;
export const isTicket = (cwd, n) => path.basename(cwd).includes(String(n));

/**
 * Run tickets N and N+1 one after the other; `swarm.mjs provider <key> <flags>` runs while the first agent of
 * ticket N works. `next` is what the fake Claude answers for ticket N+1; `clock` runs on the fake clock.
 */
export async function changeMidRun(t, flags, { swarm = {}, next = () => ({ ok: true }), probe = LIMIT_TEXT, clock } = {}) {
  const root = makeRepo(t);
  writeBoard(root, swarm);
  if (clock) {
    fakeClock(t, root);
  }
  let changed = false;
  const claude = {
    probe,
    run: (role, cwd) => {
      if (!changed) {
        changed = true;
        swarmCli(root, 'provider', KEY, ...flags);
      }
      return isTicket(cwd, N) ? { ok: true } : next(role);
    },
  };
  const runs = fakeCli(t, root, { claude });
  const run = new Swarm(configOf(root, swarm), KEY, 'base');
  await run.holdRun(() => run.loop({ only: [N, N + 1] }));
  const log = readFileSync(path.join(root, '.claude', 'swarm', `${KEY}.log`), 'utf8');
  const of = (n) => runs.filter((x) => isTicket(x.cwd, n));
  return { root, log, of, state: readState(root, KEY) };
}

/** A new runner of run t200, after it started: it takes the pending choice then. */
export async function startRun(root, swarm = {}) {
  const run = new Swarm(configOf(root, swarm), 't200', 'base');
  await run.holdRun(async () => {});
  return run;
}

/**
 * The gate of the finished-run tests: records its argument and whether it ran on the tip of branch `base`.
 * With `.claude/fail-on-base`, it fails there.
 */
export const BASE_GATE = `
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
const at = (name) => path.join(import.meta.dirname, name);
const rev = (ref) => execFileSync('git', ['rev-parse', ref], { encoding: 'utf8', stdio: 'pipe' }).trim();
const onBase = rev('HEAD') === rev('base');
appendFileSync(at('base-gate.log'), JSON.stringify({ arg: process.argv[2], onBase }) + '\\n');
if (onBase && existsSync(at('fail-on-base'))) {
  console.error('the final gate failed on purpose');
  process.exit(1);
}
`;

/** Run ticket N to the end on the stand-in with the base gate as its test gate. Returns its gate runs and log. */
export async function finishedTicketRun(t, { fail = false, ticketChecks = false } = {}) {
  const root = makeRepo(t);
  fakeCli(t, root);
  const gate = path.join(root, '.claude', 'base-gate.mjs');
  writeFileSync(gate, BASE_GATE);
  if (fail) {
    writeFileSync(path.join(root, '.claude', 'fail-on-base'), '');
  }
  const cmd = `node "${gate}" full`;
  const levels = ticketChecks
    ? { ticketChecks: [`node "${gate}" unit`] }
    : { affected: { [cmd]: `node "${gate}" affected {files}` } };
  // The gate's result depends on the branch it runs on, not only on the tree, so it is never cached.
  const cfg = configOf(root, { ...FLAT, checks: [cmd], nocache: [cmd], ...levels });
  let error = null;
  try {
    await STARTS.ticket({ cfg, current: '' }, [String(N), '--base', 'base', '--provider', 'standin']);
  } catch (error_) {
    error = error_;
  }
  const logFile = path.join(root, '.claude', 'base-gate.log');
  const runs = existsSync(logFile)
    ? readFileSync(logFile, 'utf8')
        .trim()
        .split(/\r?\n/u)
        .map((line) => JSON.parse(line))
    : [];
  const log = readFileSync(path.join(root, '.claude', 'swarm', `t${N}.log`), 'utf8');
  return { root, runs, log, cmd, error };
}
