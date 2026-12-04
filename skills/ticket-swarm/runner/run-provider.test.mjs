// The Provider of a run and of each ticket attempt: chosen with `--provider`, saved in the state, kept by a resume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { OWN_CHOICES, registerStandInProvider } from '../fixtures/stand-in-provider.mjs';
import { getProvider } from '../providers/index.mjs';
import { debug } from './debug.mjs';
import { Swarm } from './loop.mjs';
import { STARTS } from './start.mjs';

/** The `--settings` of a stand-in agent carry this mark, to tell its permissions apart from Claude Code's. */
const STAND_IN_RULES = 'stand-in-rules';
registerStandInProvider({
  ...OWN_CHOICES,
  permissionSettings: (allow = []) => JSON.stringify({ mark: STAND_IN_RULES, permissions: { allow } }),
});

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
// The idle wait of the run loop must not keep the test process alive.
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

const N = 200;
const PARENT = 7;
const OPTIONS = { timeout: 120_000 };
const UNFINISHED = ['new', 'running', 'resume', 'split', 'critical'];

const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commitFile(cwd, name, text) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

function makeRepo(t) {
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

const FIELDS = {
  status: {
    id: 'S',
    options: Object.fromEntries(['Backlog', 'Ready', 'In progress', 'In review', 'Done'].map((s) => [s, s])),
  },
  planned: { id: 'M', options: Object.fromEntries(['Opus', 'Sonnet', 'Haiku'].map((s) => [s, s])) },
  rounds: { id: 'R' },
  cost: { id: 'C' },
};

/** The board config of the temp repo; `swarm` adds to or replaces the `swarm` section. */
function configOf(root, swarm = {}) {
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

const stateFile = (root, key) => path.join(root, '.claude', 'swarm', `${key}.json`);
const readState = (root, key) => JSON.parse(readFileSync(stateFile(root, key), 'utf8'));

/**
 * Save a run state with one ticket per phase; `provider` omitted gives a run from before this change.
 * `attempts[i]` is the Provider recorded for the attempt of ticket `N + i`, if any.
 */
function seedState(root, key, { base = 'base', provider, phases = [], attempts = [] }) {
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
function fakeTracker() {
  const issue = { state: 'OPEN', status: 'Ready', body: '## What to build\n\nOne file.\n' };
  return (args) => {
    if (args[0] === 'api') {
      if (args[1] !== 'graphql') {
        return '';
      }
      const number = Number(/(?:number|n)=(\d+)/u.exec(args.join(' '))?.[1] ?? N);
      const values = [
        { name: issue.status, field: { id: 'S' } },
        { name: 'Sonnet', field: { id: 'M' } },
      ];
      const data = {
        id: `N${number}`,
        number,
        state: issue.state,
        title: 'One file',
        body: issue.body,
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
      return JSON.stringify({ ...issue, number: N, title: 'One file', comments: [] });
    }
    return args[0] === 'issue' ? '' : '[]';
  };
}

function roleOf(opts) {
  const base = path.basename(opts.cwd ?? '');
  if (base.endsWith('-coder')) {
    return 'coder';
  }
  if (base.endsWith('-tester')) {
    return 'tester';
  }
  return base.endsWith('-catchup') ? 'merger' : 'reviewer';
}

function resultOf(role, cwd, index) {
  if (role === 'reviewer') {
    return { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };
  }
  if (role === 'merger') {
    return { resolved: false, summary: 'cannot merge', permission: '' };
  }
  const file = role === 'coder' ? 'source.txt' : 'source.test.js';
  commitFile(cwd, file, `${file} round ${index}\n`);
  const commit = git(cwd, 'rev-parse', '--short', 'HEAD');
  return { commit, summary: 'done', unmet: [], blocker: '', permission: '' };
}

function standInStream(out, model) {
  const events = [
    { type: 'system', subtype: 'init', session_id: 'stand-in', model },
    { type: 'result', subtype: 'success', structured_output: out, duration_ms: 100 },
  ];
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

/** True when `opts.cwd` is a ticket worktree (an agent run), not a usage probe. */
const roleCwd = (opts) => /[\\/]\.claude[\\/]worktrees[\\/]/u.test(opts?.cwd ?? '');

/** A failed Claude Code stream-json output: an error result with its text and cost. */
function claudeStream({ text = '', cost = 0 }) {
  const events = [
    { type: 'system', subtype: 'init', session_id: 'fake-claude', model: 'sonnet' },
    { type: 'result', subtype: 'success', is_error: true, result: text, total_cost_usd: cost, duration_ms: 100 },
  ];
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

/**
 * Fake `gh` and both agent CLIs. Returns the list of agent runs: `{ bin, role, model, prompt }`.
 * Only the fake stand-in answers with a result; a run of the fake Claude is only recorded and fails.
 */
function fakeCli(t, root, { claude } = {}) {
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
    if (claude && bin === 'claude' && !roleCwd(opts)) {
      // A usage probe outside the worktrees: it fails as the agents do.
      let done = false;
      p.stdin = { end: () => null, write: () => true, on: () => null };
      setImmediate(() => {
        if (!done) {
          done = true;
          p.stdout.emit('data', JSON.stringify({ type: 'result', is_error: true, result: claude.probe ?? '' }));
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
        runs.push({ bin, role, model, settings, prompt: String(prompt) });
        await REAL.sleep(0);
        if (bin === 'standin') {
          const index = runs.filter((r) => r.role === role).length;
          p.stdout.emit('data', standInStream(resultOf(role, opts.cwd, index), model));
          p.emit('close', 0);
        } else if (claude) {
          const index = runs.filter((r) => r.role === role && r.bin === 'claude').length;
          const out = claude.run(role, opts.cwd, index);
          p.stdout.emit('data', claudeStream(out));
          p.emit('close', out.code ?? 1);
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
const FLAT = { modelMap: { sonnet: 'flat-sonnet' }, coAuthor: { sonnet: 'Flat Author' } };

/** Every agent of a full ticket round ran on the stand-in, with its models, co-author and cost estimates. */
function assertStandInRound(root, key, runs, { runProvider = 'standin' } = {}) {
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

void test('getProvider takes the id, else the configured default, else claude', () => {
  const cfg = { swarm: { provider: 'standin' } };
  assert.equal(getProvider(cfg, 'claude').id, 'claude');
  assert.equal(getProvider({}, 'standin').id, 'standin');
  assert.equal(getProvider(cfg).id, 'standin');
  assert.equal(getProvider({}).id, 'claude');
  assert.throws(() => getProvider({}, 'nope'), /nope[\s\S]*claude,[\s\S]*standin/u);
});

void test('getProvider with an id keeps the flat overrides on the default Provider', () => {
  const cfg = { swarm: { ...FLAT } };
  assert.equal(getProvider(cfg, 'standin').mapModel('sonnet', cfg), 'standin-sonnet');
  assert.equal(getProvider(cfg, 'claude').mapModel('sonnet', cfg), 'flat-sonnet');
  assert.equal(cfg.swarm.provider, undefined);
});

void test('a new run takes the given Provider and save() records it', (t) => {
  const root = makeRepo(t);
  const swarm = new Swarm(configOf(root), 't200', 'base', { provider: 'standin' });
  assert.equal(swarm.provider.id, 'standin');
  swarm.save();
  assert.equal(readState(root, 't200').provider, 'standin');
});

void test('with no flag and nothing saved, the repo default is used and saved', (t) => {
  const root = makeRepo(t);
  const fresh = new Swarm(configOf(root, { provider: 'standin' }), 't200', 'base');
  assert.equal(fresh.provider.id, 'standin');
  fresh.save();
  assert.equal(readState(root, 't200').provider, 'standin');

  seedState(root, 't201', { phases: ['resume'] });
  const old = new Swarm(configOf(root), 't201', 'base');
  assert.equal(old.provider.id, 'claude');
  old.save();
  assert.equal(readState(root, 't201').provider, 'claude');
});

void test('a saved Provider wins over a changed default', (t) => {
  const root = makeRepo(t);
  const first = new Swarm(configOf(root), 't200', 'base');
  first.t(N).phase = 'critical';
  first.save();
  const again = new Swarm(configOf(root, { provider: 'standin' }), 't200', 'base');
  assert.equal(again.provider.id, 'claude');
  again.save();
  assert.equal(readState(root, 't200').provider, 'claude');
});

void test('a different --provider is refused while a ticket is unfinished, naming the saved one', (t) => {
  const root = makeRepo(t);
  for (const [i, phase] of UNFINISHED.entries()) {
    const key = `t${300 + i}`;
    seedState(root, key, { provider: 'standin', phases: ['done', phase] });
    const before = readFileSync(stateFile(root, key), 'utf8');
    assert.throws(() => new Swarm(configOf(root), key, 'base', { provider: 'claude' }), /standin/u, phase);
    assert.equal(readFileSync(stateFile(root, key), 'utf8'), before, `${phase}: state unchanged`);
    assert.equal(new Swarm(configOf(root), key, 'base', { provider: 'standin' }).provider.id, 'standin');
  }
});

void test('when every ticket is done or closed, a new --provider replaces the saved one', (t) => {
  const root = makeRepo(t);
  seedState(root, 't200', { provider: 'standin', phases: ['done', 'closed'] });
  const swarm = new Swarm(configOf(root), 't200', 'base', { provider: 'claude' });
  assert.equal(swarm.provider.id, 'claude');
  swarm.save();
  assert.equal(readState(root, 't200').provider, 'claude');
});

void test('an unknown Provider is refused with the registered ones and writes no state', (t) => {
  const root = makeRepo(t);
  assert.throws(
    () => new Swarm(configOf(root), 't200', 'base', { provider: 'nope' }),
    /nope[\s\S]*claude,[\s\S]*standin/u,
  );
  assert.equal(existsSync(stateFile(root, 't200')), false);
});

void test('model and co-author overrides follow the Provider of the run', (t) => {
  const root = makeRepo(t);
  const cfg = configOf(root, { ...FLAT });
  const other = new Swarm(cfg, 't200', 'base', { provider: 'standin' });
  assert.equal(other.provider.mapModel('sonnet', other.cfg), 'standin-sonnet');
  assert.equal(other.coAuthor('sonnet'), 'Co-Authored-By: Stand-in (standin-sonnet) <noreply@example.com>');
  const usual = new Swarm(cfg, 't201', 'base');
  assert.equal(usual.provider.mapModel('sonnet', usual.cfg), 'flat-sonnet');
  assert.match(usual.coAuthor('sonnet'), /Flat Author/u);
});

void test('`run <parent> --provider` saves the Provider in the run state', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeCli(t, root);
  const args = [String(PARENT), '--base', 'base', '--provider', 'standin'];
  await STARTS.run({ cfg: configOf(root), current: '' }, args);
  assert.equal(readState(root, `p${PARENT}`).provider, 'standin');
});

void test('`run` and `ticket` refuse a conflicting or unknown --provider', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const env = { cfg: configOf(root), current: '' };
  seedState(root, `p${PARENT}`, { provider: 'standin', phases: ['critical'] });
  seedState(root, `t${N}`, { provider: 'standin', phases: ['critical'] });
  await assert.rejects(
    async () => STARTS.run(env, [String(PARENT), '--base', 'base', '--provider', 'claude']),
    /standin/u,
  );
  await assert.rejects(
    async () => STARTS.ticket(env, [String(N), '--base', 'base', '--provider', 'claude']),
    /standin/u,
  );
  await assert.rejects(
    async () => STARTS.run(env, ['8', '--base', 'base', '--provider', 'nope']),
    /nope[\s\S]*claude,[\s\S]*standin/u,
  );
  await assert.rejects(
    async () => STARTS.ticket(env, ['201', '--base', 'base', '--provider', 'nope']),
    /nope[\s\S]*claude,[\s\S]*standin/u,
  );
  assert.equal(existsSync(stateFile(root, 'p8')), false);
  assert.equal(existsSync(stateFile(root, 't201')), false);
  assert.equal(runs.length, 0);
});

void test('`ticket <n> --provider standin` runs every agent and cost record on the stand-in', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const args = [String(N), '--base', 'base', '--provider', 'standin'];
  await STARTS.ticket({ cfg: configOf(root, { ...FLAT }), current: '' }, args);
  assertStandInRound(root, `t${N}`, runs);
});

void test('a rerun resumes a stopped ticket on the saved Provider, not the default', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const first = new Swarm(configOf(root, { ...FLAT }), `t${N}`, 'base', { provider: 'standin' });
  first.t(N).phase = 'critical';
  first.save();
  await STARTS.ticket({ cfg: configOf(root, { ...FLAT }), current: '' }, [String(N), '--base', 'base']);
  assertStandInRound(root, `t${N}`, runs);
});

void test('debug runs its agent on the saved Provider', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const first = new Swarm(configOf(root), `t${N}`, 'base', { provider: 'standin' });
  first.t(N).phase = 'critical';
  first.save();
  await debug(configOf(root), [`t${N}`, String(N), '--prompt', 'look again']);
  assert.deepEqual(
    runs.map((r) => r.bin),
    ['standin'],
  );
  assert.equal(readState(root, `t${N}`).provider, 'standin');
});

void test('catch-up uses the Provider saved in the run of the parent', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const branch = `parent/${PARENT}`;
  git(root, 'checkout', '-q', '-b', branch);
  commitFile(root, 'clash.txt', 'parent side\n');
  git(root, 'checkout', '-q', 'main');
  commitFile(root, 'clash.txt', 'main side\n');
  seedState(root, `p${PARENT}`, { base: branch, provider: 'standin', phases: ['done'] });
  // The fake merger does not settle the conflict, so the catch-up stops.
  await assert.rejects(
    async () => STARTS.catchup({ cfg: configOf(root, { ...FLAT }), current: 'main' }, [String(PARENT)]),
    /not settled/u,
  );
  assert.deepEqual(
    runs.map((r) => r.bin),
    ['standin'],
  );
  assert.match(runs[0].prompt, /Co-Authored-By: Stand-in \(/u);
});

void test('the command help and the ticket-swarm skill document --provider', () => {
  const dir = path.resolve(import.meta.dirname, '..');
  const help = REAL.execFileSync(process.execPath, [path.join(dir, 'swarm.mjs'), 'help'], { encoding: 'utf8' });
  assert.match(help, /--provider/u);
  assert.match(readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /--provider/u);
});

void test('providerFor(n) gives the Provider recorded for the attempt, else the priority one', (t) => {
  const root = makeRepo(t);
  seedState(root, 't200', { provider: 'claude', phases: ['critical', 'new'], attempts: ['standin'] });
  const swarm = new Swarm(configOf(root), 't200', 'base');
  assert.equal(swarm.provider.id, 'claude', 'the run keeps its priority Provider');
  assert.equal(swarm.providerFor(N).id, 'standin');
  assert.equal(swarm.providerFor(N + 1).id, 'claude');
  swarm.save();
  const state = readState(root, 't200');
  assert.equal(state.provider, 'claude');
  assert.equal(state.tickets[N].provider, 'standin', 'save() keeps the Provider of the attempt');
});

void test('a run without a backup gives every ticket the Provider of the run', (t) => {
  const root = makeRepo(t);
  const usual = new Swarm(configOf(root), 't200', 'base');
  usual.t(N).phase = 'new';
  assert.equal(usual.providerFor(N).id, 'claude');
  const other = new Swarm(configOf(root), 't201', 'base', { provider: 'standin' });
  other.t(N).phase = 'new';
  assert.equal(other.providerFor(N).id, 'standin');
});

void test('a restart resumes the attempt on its own Provider, not the priority one', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  seedState(root, `t${N}`, { provider: 'claude', phases: ['critical'], attempts: ['standin'] });
  await STARTS.ticket({ cfg: configOf(root, { ...FLAT }), current: '' }, [String(N), '--base', 'base']);
  assertStandInRound(root, `t${N}`, runs, { runProvider: 'claude' });
});

void test('debug runs its agent on the Provider of the ticket attempt', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  seedState(root, `t${N}`, { provider: 'claude', phases: ['critical'], attempts: ['standin'] });
  await debug(configOf(root), [`t${N}`, String(N), '--prompt', 'look again']);
  assert.deepEqual(
    runs.map((r) => r.bin),
    ['standin'],
  );
  assert.match(runs[0].settings, new RegExp(STAND_IN_RULES, 'u'));
  const state = readState(root, `t${N}`);
  assert.equal(state.provider, 'claude');
  assert.equal(state.tickets[N].provider, 'standin');
});

const LIMIT_TEXT = "You've hit your session limit · resets 3am";
const CLAUDE_COST = 0.25;

/** The usage records of the run. */
function usageRecords(root) {
  return readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line));
}

/** True when `commit` is reachable from `ref` in `root`. */
function reaches(root, ref, commit) {
  try {
    git(root, 'merge-base', '--is-ancestor', commit, ref);
    return true;
  } catch {
    return false;
  }
}

/** Run `ticket <N>` with a backup on; a fake Claude that answers every agent with `text`. */
async function runOnClaude(t, root, text, run = () => ({ text, cost: CLAUDE_COST })) {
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

void test('out of usage on its Provider, a ticket restarts on the backup from the base branch', OPTIONS, async (t) => {
  const root = makeRepo(t);
  let old = '';
  const { runs, log, state } = await runOnClaude(t, root, LIMIT_TEXT, (role, cwd) => {
    if (role === 'coder' && !old) {
      commitFile(cwd, 'old-work.txt', 'claude attempt\n');
      old = git(cwd, 'rev-parse', 'HEAD');
    }
    return { text: LIMIT_TEXT, cost: CLAUDE_COST };
  });
  assert.ok(old, `the Claude coder ran first\n${log}`);
  assert.equal(state.provider, 'claude', 'the priority Provider of the run stays');
  assert.equal(state.tickets[N].provider, 'standin', `the attempt moved to the backup\n${log}`);
  assert.equal(state.tickets[N].phase, 'done', log);
  const standin = runs.filter((r) => r.bin === 'standin');
  assert.deepEqual(standin.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
  assert.match(standin.find((r) => r.role === 'coder').prompt, /Co-Authored-By: Stand-in \(/u);
  assert.doesNotMatch(log, /waiting 10 min/u, 'a backup is no wait');

  // From the base branch: the new attempt does not build on the old work.
  // The squash drops the ticket branches, so read the result on the base branch.
  assert.match(git(root, 'show', 'base:source.txt'), /source\.txt/u, `the stand-in coder landed\n${log}`);
  assert.equal(reaches(root, 'base', old), false, 'the base branch must not build on the old attempt');
  assert.throws(() => git(root, 'show', 'base:old-work.txt'), 'the old work is not on the base branch');

  // The old work is kept on a ref the log names.
  const tokens = log.split(/\s+/u).map((w) => w.replace(/^[`'"([]+|[`'"),.;:\]]+$/gu, ''));
  const named = tokens.filter((w) => w.length > 0 && !/^[0-9a-f]{7,40}$/u.test(w) && reaches(root, w, old));
  assert.ok(named.length > 0, `a ref in the log keeps ${old}\n${log}`);
});

void test('the cost of a ticket sums the attempt on each Provider', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const { runs, log, state } = await runOnClaude(t, root, LIMIT_TEXT);
  const claudeRuns = runs.filter((r) => r.bin === 'claude').length;
  assert.ok(claudeRuns > 0, log);
  const standinCost = usageRecords(root)
    .filter((rec) => rec.costEstimate === true)
    .reduce((sum, rec) => sum + rec.costUsd, 0);
  assert.ok(standinCost > 0, log);
  const both = claudeRuns * CLAUDE_COST + standinCost;
  assert.ok(Math.abs(state.tickets[N].cost - both) < 1e-6, `cost ${state.tickets[N].cost}, want ${both}\n${log}`);
});

for (const [what, text] of [
  ['a crash', 'Segmentation fault (core dumped)'],
  ['a sign-in error', 'Invalid API key · Please run /login'],
]) {
  void test(`with a backup on, ${what} fails the ticket and never switches`, OPTIONS, async (t) => {
    const root = makeRepo(t);
    const { runs, log, state } = await runOnClaude(t, root, text);
    assert.ok(
      runs.some((r) => r.bin === 'claude'),
      log,
    );
    assert.deepEqual(
      runs.filter((r) => r.bin === 'standin').map((r) => r.role),
      [],
      `no agent ran on the backup\n${log}`,
    );
    assert.notEqual(state.tickets[N].provider, 'standin', log);
    assert.notEqual(state.tickets[N].phase, 'done', 'the ticket failed');
  });
}

void test('a failed ticket is not restarted on the backup', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root, { claude: { run: () => ({ text: 'boom', cost: CLAUDE_COST }), probe: 'boom' } });
  seedState(root, `t${N}`, { provider: 'claude', phases: ['critical'], attempts: ['claude'] });
  try {
    await STARTS.ticket({ cfg: configOf(root, { backup: 'standin' }), current: '' }, [String(N), '--base', 'base']);
  } catch {
    // The resumed attempt fails again.
  }
  assert.deepEqual(
    runs.filter((r) => r.bin === 'standin').map((r) => r.role),
    [],
  );
  assert.equal(readState(root, `t${N}`).tickets[N].provider, 'claude');
});

void test('the command help and the ticket-swarm skill document --backup and --no-backup', () => {
  const dir = path.resolve(import.meta.dirname, '..');
  const help = REAL.execFileSync(process.execPath, [path.join(dir, 'swarm.mjs'), 'help'], { encoding: 'utf8' });
  const skill = readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  for (const text of [help, skill]) {
    assert.match(text, /--backup/u);
    assert.match(text, /--no-backup/u);
  }
});
