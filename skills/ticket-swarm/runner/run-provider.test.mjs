// The Provider of a run: chosen with `--provider`, saved in the state, kept for the life of the run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { getProvider } from '../providers/index.mjs';
import { debug } from './debug.mjs';
import { Swarm } from './loop.mjs';
import { STARTS } from './start.mjs';

const REAL = {
  spawn: childProcess.spawn,
  execFileSync: childProcess.execFileSync,
  sleep: timers.setTimeout,
};

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'GEMINI_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}
// The idle wait of the run loop must not keep the test process alive.
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

const N = 200;
const PARENT = 7;
const OPTIONS = { timeout: 120_000 };
const TS = '2026-12-02T12:00:00.000Z';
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
  writeFileSync(path.join(root, '.claude', 'gemini-fake'), '');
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
      geminiBin: path.join(root, '.claude', 'gemini-fake'),
      autoPause: false,
      slots: 1,
      checks: [],
      ...swarm,
    },
  };
}

const stateFile = (root, key) => path.join(root, '.claude', 'swarm', `${key}.json`);
const readState = (root, key) => JSON.parse(readFileSync(stateFile(root, key), 'utf8'));

/** Save a run state with one ticket per phase; `provider` omitted gives a run from before this change. */
function seedState(root, key, { base = 'base', provider, phases = [] }) {
  const tickets = Object.fromEntries(
    phases.map((phase, i) => [N + i, { phase, failures: 0, rounds: 0, rows: [], findings: [] }]),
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

function geminiStream(out, model) {
  const events = [
    { type: 'init', timestamp: TS, session_id: 'gem', model },
    { type: 'tool_use', timestamp: TS, tool_name: 'report_result', tool_id: 'c1', parameters: out },
    { type: 'tool_result', timestamp: TS, tool_id: 'c1', status: 'success', output: 'ok' },
    {
      type: 'result',
      timestamp: TS,
      status: 'success',
      stats: { total_tokens: 110_000, input_tokens: 100_000, output_tokens: 10_000, cached: 0, duration_ms: 100 },
    },
  ];
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

/**
 * Fake `gh` and both agent CLIs. Returns the list of agent runs: `{ bin, role, model, prompt }`.
 * Only the fake Gemini answers with a result; a run of the fake Claude is only recorded and fails.
 */
function fakeCli(t, root) {
  const bins = new Map([
    [path.join(root, '.claude', 'claude-fake'), 'claude'],
    [path.join(root, '.claude', 'gemini-fake'), 'gemini'],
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
    p.stdin = {
      async end(prompt) {
        const role = roleOf(opts);
        const at = args.indexOf('--model');
        const model = at >= 0 ? args[at + 1] : '';
        runs.push({ bin, role, model, prompt: String(prompt) });
        await REAL.sleep(0);
        if (bin === 'gemini') {
          const index = runs.filter((r) => r.role === role).length;
          p.stdout.emit('data', geminiStream(resultOf(role, opts.cwd, index), model));
          p.emit('close', 0);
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

/** Overrides of the default Provider (claude): a Gemini run must use none of them. */
const FLAT = { modelMap: { sonnet: 'flat-sonnet' }, coAuthor: { sonnet: 'Flat Author' } };

/** Every agent of a full ticket round ran on Gemini, with Gemini models, co-author and cost estimates. */
function assertGeminiRound(root, key, runs) {
  const log = readFileSync(path.join(root, '.claude', 'swarm', `${key}.log`), 'utf8');
  const state = readState(root, key);
  assert.equal(state.provider, 'gemini', log);
  assert.equal(state.tickets[N].phase, 'done', log);
  assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
  for (const r of runs) {
    assert.equal(r.bin, 'gemini', `${r.role} must run on gemini`);
    assert.equal(r.model, 'gemini-2.5-flash', `${r.role} must not get the flat modelMap`);
    assert.doesNotMatch(r.prompt, /Flat Author|noreply@anthropic\.com/u);
  }
  assert.match(runs.find((r) => r.role === 'coder').prompt, /Co-Authored-By: Gemini \(gemini-2\.5-flash\)/u);
  const records = readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((line) => JSON.parse(line));
  assert.equal(records.length, 3);
  for (const rec of records) {
    assert.equal(rec.costEstimate, true, 'Gemini cost is an estimate');
    assert.ok(rec.costUsd > 0);
  }
  assert.ok(state.tickets[N].cost > 0);
}

void test('getProvider takes the id, else the configured default, else claude', () => {
  const cfg = { swarm: { provider: 'gemini' } };
  assert.equal(getProvider(cfg, 'claude').id, 'claude');
  assert.equal(getProvider({}, 'gemini').id, 'gemini');
  assert.equal(getProvider(cfg).id, 'gemini');
  assert.equal(getProvider({}).id, 'claude');
  assert.throws(() => getProvider({}, 'nope'), /nope[\s\S]*claude, gemini/u);
});

void test('getProvider with an id keeps the flat overrides on the default Provider', () => {
  const cfg = { swarm: { ...FLAT } };
  assert.equal(getProvider(cfg, 'gemini').mapModel('sonnet', cfg), 'gemini-2.5-flash');
  assert.equal(getProvider(cfg, 'claude').mapModel('sonnet', cfg), 'flat-sonnet');
  assert.equal(cfg.swarm.provider, undefined);
});

void test('a new run takes the given Provider and save() records it', (t) => {
  const root = makeRepo(t);
  const swarm = new Swarm(configOf(root), 't200', 'base', { provider: 'gemini' });
  assert.equal(swarm.provider.id, 'gemini');
  swarm.save();
  assert.equal(readState(root, 't200').provider, 'gemini');
});

void test('with no flag and nothing saved, the repo default is used and saved', (t) => {
  const root = makeRepo(t);
  const fresh = new Swarm(configOf(root, { provider: 'gemini' }), 't200', 'base');
  assert.equal(fresh.provider.id, 'gemini');
  fresh.save();
  assert.equal(readState(root, 't200').provider, 'gemini');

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
  const again = new Swarm(configOf(root, { provider: 'gemini' }), 't200', 'base');
  assert.equal(again.provider.id, 'claude');
  again.save();
  assert.equal(readState(root, 't200').provider, 'claude');
});

void test('a different --provider is refused while a ticket is unfinished, naming the saved one', (t) => {
  const root = makeRepo(t);
  for (const [i, phase] of UNFINISHED.entries()) {
    const key = `t${300 + i}`;
    seedState(root, key, { provider: 'gemini', phases: ['done', phase] });
    const before = readFileSync(stateFile(root, key), 'utf8');
    assert.throws(() => new Swarm(configOf(root), key, 'base', { provider: 'claude' }), /gemini/u, phase);
    assert.equal(readFileSync(stateFile(root, key), 'utf8'), before, `${phase}: state unchanged`);
    assert.equal(new Swarm(configOf(root), key, 'base', { provider: 'gemini' }).provider.id, 'gemini');
  }
});

void test('when every ticket is done or closed, a new --provider replaces the saved one', (t) => {
  const root = makeRepo(t);
  seedState(root, 't200', { provider: 'gemini', phases: ['done', 'closed'] });
  const swarm = new Swarm(configOf(root), 't200', 'base', { provider: 'claude' });
  assert.equal(swarm.provider.id, 'claude');
  swarm.save();
  assert.equal(readState(root, 't200').provider, 'claude');
});

void test('an unknown Provider is refused with the registered ones and writes no state', (t) => {
  const root = makeRepo(t);
  assert.throws(() => new Swarm(configOf(root), 't200', 'base', { provider: 'nope' }), /nope[\s\S]*claude, gemini/u);
  assert.equal(existsSync(stateFile(root, 't200')), false);
});

void test('model and co-author overrides follow the Provider of the run', (t) => {
  const root = makeRepo(t);
  const cfg = configOf(root, { ...FLAT });
  const other = new Swarm(cfg, 't200', 'base', { provider: 'gemini' });
  assert.equal(other.provider.mapModel('sonnet', other.cfg), 'gemini-2.5-flash');
  assert.equal(other.coAuthor('sonnet'), 'Co-Authored-By: Gemini (gemini-2.5-flash) <noreply@google.com>');
  const usual = new Swarm(cfg, 't201', 'base');
  assert.equal(usual.provider.mapModel('sonnet', usual.cfg), 'flat-sonnet');
  assert.match(usual.coAuthor('sonnet'), /Flat Author/u);
});

void test('`run <parent> --provider` saves the Provider in the run state', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeCli(t, root);
  const args = [String(PARENT), '--base', 'base', '--provider', 'gemini'];
  await STARTS.run({ cfg: configOf(root), current: '' }, args);
  assert.equal(readState(root, `p${PARENT}`).provider, 'gemini');
});

void test('`run` and `ticket` refuse a conflicting or unknown --provider', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const env = { cfg: configOf(root), current: '' };
  seedState(root, `p${PARENT}`, { provider: 'gemini', phases: ['critical'] });
  seedState(root, `t${N}`, { provider: 'gemini', phases: ['critical'] });
  await assert.rejects(
    async () => STARTS.run(env, [String(PARENT), '--base', 'base', '--provider', 'claude']),
    /gemini/u,
  );
  await assert.rejects(
    async () => STARTS.ticket(env, [String(N), '--base', 'base', '--provider', 'claude']),
    /gemini/u,
  );
  await assert.rejects(
    async () => STARTS.run(env, ['8', '--base', 'base', '--provider', 'nope']),
    /nope[\s\S]*claude, gemini/u,
  );
  await assert.rejects(
    async () => STARTS.ticket(env, ['201', '--base', 'base', '--provider', 'nope']),
    /nope[\s\S]*claude, gemini/u,
  );
  assert.equal(existsSync(stateFile(root, 'p8')), false);
  assert.equal(existsSync(stateFile(root, 't201')), false);
  assert.equal(runs.length, 0);
});

void test('`ticket <n> --provider gemini` runs every agent and cost record on Gemini', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const args = [String(N), '--base', 'base', '--provider', 'gemini'];
  await STARTS.ticket({ cfg: configOf(root, { ...FLAT }), current: '' }, args);
  assertGeminiRound(root, `t${N}`, runs);
});

void test('a rerun resumes a stopped ticket on the saved Provider, not the default', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const first = new Swarm(configOf(root, { ...FLAT }), `t${N}`, 'base', { provider: 'gemini' });
  first.t(N).phase = 'critical';
  first.save();
  await STARTS.ticket({ cfg: configOf(root, { ...FLAT }), current: '' }, [String(N), '--base', 'base']);
  assertGeminiRound(root, `t${N}`, runs);
});

void test('debug runs its agent on the saved Provider', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const first = new Swarm(configOf(root), `t${N}`, 'base', { provider: 'gemini' });
  first.t(N).phase = 'critical';
  first.save();
  await debug(configOf(root), [`t${N}`, String(N), '--prompt', 'look again']);
  assert.deepEqual(
    runs.map((r) => r.bin),
    ['gemini'],
  );
  assert.equal(readState(root, `t${N}`).provider, 'gemini');
});

void test('catch-up uses the Provider saved in the run of the parent', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const branch = `parent/${PARENT}`;
  git(root, 'checkout', '-q', '-b', branch);
  commitFile(root, 'clash.txt', 'parent side\n');
  git(root, 'checkout', '-q', 'main');
  commitFile(root, 'clash.txt', 'main side\n');
  seedState(root, `p${PARENT}`, { base: branch, provider: 'gemini', phases: ['done'] });
  // The fake merger does not settle the conflict, so the catch-up stops.
  await assert.rejects(
    async () => STARTS.catchup({ cfg: configOf(root, { ...FLAT }), current: 'main' }, [String(PARENT)]),
    /not settled/u,
  );
  assert.deepEqual(
    runs.map((r) => r.bin),
    ['gemini'],
  );
  assert.match(runs[0].prompt, /Co-Authored-By: Gemini \(/u);
});

void test('the command help and the ticket-swarm skill document --provider', () => {
  const dir = path.resolve(import.meta.dirname, '..');
  const help = REAL.execFileSync(process.execPath, [path.join(dir, 'swarm.mjs'), 'help'], { encoding: 'utf8' });
  assert.match(help, /--provider/u);
  assert.match(readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /--provider/u);
});
