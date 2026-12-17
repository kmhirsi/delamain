// The fake agent runners, tracker and repo of the run-provider end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import timers from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { OWN_CHOICES, registerStandInProvider } from './stand-in-provider.mjs';
import { Swarm, STARTS } from '../runner/interface-commands.mjs';
import { ticketTracker } from './fake-tracker.mjs';
import {
  REAL,
  bareProcess,
  boardOf,
  commitFile,
  fieldsWith,
  git,
  makeRepo as baseRepo,
  routeProcesses,
} from './runner-harness.mjs';

export { OPTIONS, REAL, commitFile, git } from './runner-harness.mjs';

/** The `--settings` of a stand-in agent carry this mark, to tell its permissions apart from Claude Code's. */
export const STAND_IN_RULES = 'stand-in-rules';
registerStandInProvider({
  ...OWN_CHOICES,
  permissionSettings: (allow = []) => JSON.stringify({ mark: STAND_IN_RULES, permissions: { allow } }),
});

export const N = 200;
export const PARENT = 7;
export const UNFINISHED = ['new', 'running', 'resume', 'split', 'critical'];

export const makeRepo = (t) =>
  baseRepo(t, {
    name: 'run-provider',
    roles: ['coder', 'tester', 'reviewer', 'merger'],
    bins: ['claude-fake', 'standin-fake'],
  });

export const FIELDS = fieldsWith('Tier 3', 'Tier 2', 'Tier 1');

/** The board config of the temp repo; `swarm` adds to or replaces the `swarm` section. */
export function configOf(root, swarm = {}) {
  return boardOf(root, FIELDS, {
    claudeBin: path.join(root, '.claude', 'claude-fake'),
    standinBin: path.join(root, '.claude', 'standin-fake'),
    autoPause: false,
    slots: 1,
    checks: [],
    ...swarm,
  });
}

export const stateFile = (root, key) => path.join(root, '.claude', 'swarm', `${key}.json`);
export const readState = (root, key) => JSON.parse(readFileSync(stateFile(root, key), 'utf8'));
const logOf = (root, key) => readFileSync(path.join(root, '.claude', 'swarm', `${key}.log`), 'utf8');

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
export const fakeTracker = () => ticketTracker(N);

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

const streamOf = (...events) => `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;

export const standInStream = (out, model) =>
  streamOf(
    { type: 'system', subtype: 'init', session_id: 'stand-in', model },
    { type: 'result', subtype: 'success', structured_output: out, duration_ms: 100 },
  );

/** True when `opts.cwd` is a ticket worktree (an agent run), not a usage probe. */
export const roleCwd = (opts) => /[\\/]\.claude[\\/]worktrees[\\/]/u.test(opts?.cwd ?? '');

/** A failed Claude Code stream-json output: an error result with its text and cost. */
export const claudeStream = ({ text = '', cost = 0 }) =>
  streamOf(
    { type: 'system', subtype: 'init', session_id: 'fake-claude', model: 'sonnet' },
    { type: 'result', subtype: 'success', is_error: true, result: text, total_cost_usd: cost, duration_ms: 100 },
  );

/** End the fake CLI process `p` with a failed run. */
export function failRun(p, out) {
  p.stdout.emit('data', claudeStream(out));
  p.emit('close', out.code ?? 1);
}

/** A usage probe outside the worktrees: it fails as the agents do, with the text `probe` gives. */
function probeProcess(p, probe) {
  p.stdin = { end: () => null, write: () => true, on: () => null };
  setImmediate(() => {
    const result = (typeof probe === 'function' ? probe() : probe) ?? '';
    p.stdout.emit('data', JSON.stringify({ type: 'result', is_error: true, result }));
    p.emit('close', 1);
  });
  return p;
}

/** How an agent run of `bin` ends: `'ok'`, the failure `{ text, cost, code }` it gives, or null to just close. */
function outcomeOf(run, runs, { claude, standin }) {
  if (run.bin === 'standin') {
    return standin?.run(run.role, run.cwd) || 'ok';
  }
  if (!claude) {
    return null;
  }
  const out = claude.run(run.role, run.cwd, runs.filter((r) => r.role === run.role && r.bin === 'claude').length);
  return out.ok ? 'ok' : out;
}

/** An agent run of `bin` in a worktree: recorded in `runs`, and ended as `outcomeOf` says. */
function agentProcess(p, { bin, args, opts, runs, fakes }) {
  p.stdin = {
    async end(prompt) {
      const at = args.indexOf('--model');
      const model = at >= 0 ? args[at + 1] : '';
      const settings = args.includes('--settings') ? args[args.indexOf('--settings') + 1] : '';
      const run = { bin, role: roleOf(opts), model, settings, prompt: String(prompt), cwd: opts.cwd, at: Date.now() };
      runs.push(run);
      await REAL.sleep(0);
      const outcome = outcomeOf(run, runs, fakes);
      if (outcome === 'ok') {
        const index = runs.filter((r) => r.role === run.role).length;
        p.stdout.emit('data', standInStream(resultOf(run.role, opts.cwd, index), model));
        p.emit('close', 0);
      } else if (outcome) {
        failRun(p, outcome);
      } else {
        p.emit('close', 1);
      }
    },
  };
  return p;
}

/**
 * Fake `gh` and both agent CLIs. Returns the list of agent runs: `{ bin, role, model, prompt, cwd, at }`.
 * The fake stand-in answers with a result unless `standin.run` gives a failure; a run of the fake Claude is only
 * recorded and fails unless `claude.run` gives `{ ok: true }`. `claude.probe` is a text or a function giving it.
 */
export function fakeCli(t, root, fakes = {}) {
  const bins = new Map([
    [path.join(root, '.claude', 'claude-fake'), 'claude'],
    [path.join(root, '.claude', 'standin-fake'), 'standin'],
  ]);
  const runs = [];
  const start = (cmd, args, opts) => {
    const bin = bins.get(cmd);
    if (!bin) {
      return null;
    }
    const p = bareProcess(900_000_001);
    if (fakes.claude && !roleCwd(opts)) {
      return probeProcess(p, bin === 'claude' ? fakes.claude.probe : '');
    }
    return agentProcess(p, { bin, args, opts, runs, fakes });
  };
  routeProcesses(t, { start, gh: fakeTracker() });
  t.mock.method(console, 'log', () => null);
  t.mock.method(console, 'error', () => null);
  return runs;
}

/** Overrides of the default Provider (claude): a stand-in run must use none of them. */
export const FLAT = { modelMap: { tier2: 'flat-tier2' }, coAuthor: { tier2: 'Flat Author' } };

/** The usage records of the run. */
export function usageRecords(root) {
  return readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line));
}

/** Every agent of a full ticket round ran on the stand-in, with its models, co-author and cost estimates. */
export function assertStandInRound(root, key, runs, { runProvider = 'standin' } = {}) {
  const log = logOf(root, key);
  const state = readState(root, key);
  assert.equal(state.provider, runProvider, log);
  assert.equal(state.tickets[N].provider, 'standin', `the attempt records its Provider\n${log}`);
  assert.equal(state.tickets[N].phase, 'done', log);
  assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
  for (const r of runs) {
    assert.equal(r.bin, 'standin', `${r.role} must run on the stand-in`);
    assert.equal(r.model, 'standin-tier2', `${r.role} must not get the flat modelMap`);
    assert.match(r.settings, new RegExp(STAND_IN_RULES, 'u'), `${r.role} must get the stand-in permissions`);
    assert.doesNotMatch(r.prompt, /Flat Author|noreply@anthropic\.com/u);
  }
  assert.match(runs.find((r) => r.role === 'coder').prompt, /Co-Authored-By: Stand-in \(standin-tier2\)/u);
  const records = usageRecords(root);
  assert.equal(records.length, 3);
  for (const rec of records) {
    assert.equal(rec.costEstimate, true, 'the cost comes from the stand-in');
    assert.ok(rec.costUsd > 0);
  }
  assert.ok(state.tickets[N].cost > 0);
}

function hoursAhead(hours) {
  const at = new Date(Date.now() + hours * 3_600e3).getHours();
  return `${at % 12 || 12}${at < 12 ? 'am' : 'pm'}`;
}

export const LIMIT_TEXT = `You've hit your session limit · resets ${hoursAhead(6)}`;
export const CLAUDE_COST = 0.25;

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
  return { runs, log: logOf(root, `t${N}`), state: readState(root, `t${N}`) };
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
  return { runs, log: logOf(root, `t${N}`), state: readState(root, `t${N}`) };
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
  const of = (n) => runs.filter((x) => isTicket(x.cwd, n));
  return { root, log: logOf(root, KEY), of, state: readState(root, KEY) };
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

/** The runs the base gate recorded in `root`: `{ arg, onBase }` each. */
function gateRuns(root) {
  const logFile = path.join(root, '.claude', 'base-gate.log');
  if (!existsSync(logFile)) {
    return [];
  }
  return readFileSync(logFile, 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line));
}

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
  return { root, runs: gateRuns(root), log: logOf(root, `t${N}`), cmd, error };
}
