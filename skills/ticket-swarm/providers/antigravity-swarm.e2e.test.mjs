// One ticket end to end on the Antigravity Provider, with a faked `agy`, faked tracker and a temporary repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { COMMANDS } from '../runner/commands.mjs';
import { Swarm } from '../runner/loop.mjs';
import { ALL, clearPause, readPauseFile } from '../runner/pause.mjs';
import { STARTS } from '../runner/start.mjs';
import { agyPermissions, antigravityProvider } from './antigravity.mjs';
import { claudeProvider } from './claude.mjs';
import { loopWhile } from '../runner/loop-while.mjs';

// A test run under Delamain inherits it: it must come from the code under test.
Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

const REAL = {
  spawn: childProcess.spawn,
  execFileSync: childProcess.execFileSync,
  sleep: timers.setTimeout,
};

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || ['CLAUDE_BIN', 'AGY_BIN', 'SWARM_EFFORT'].includes(name)) {
    Reflect.deleteProperty(process.env, name);
  }
}
// The idle wait of the run loop must not keep the test process alive.
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

const N = 200;
const OPTIONS = { timeout: 120_000 };
const M = 1_000_000;
/** Tokens of each fake run: on Neon 1M input and 100k output cost 3 + 1.5 USD. */
const USAGE = { input_tokens: M, output_tokens: 100_000, cache_read_tokens: 0 };
const NEON_RUN_USD = 4.5;

const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commitAll(cwd, name, text) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '-A'); // whatever the Provider generated in the worktree must not be picked up
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

function tempDir(t, prefix) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function makeRepo(t) {
  const root = tempDir(t, 'swarm-agy-');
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
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  git(root, 'add', '--', '.gitignore');
  git(root, 'commit', '-q', '-m', 'add .gitignore');
  git(root, 'branch', 'base');
  const agents = path.join(root, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  for (const role of ['coder', 'tester', 'reviewer', 'merger']) {
    writeFileSync(
      path.join(agents, `swarm-${role}.md`),
      `---\nname: swarm-${role}\ndescription: the ${role}\n---\nfake ${role}\n`,
    );
  }
  writeFileSync(path.join(root, '.claude', 'agy-fake'), '');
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
      agyBin: path.join(root, '.claude', 'agy-fake'),
      autoPause: false,
      slots: 1,
      checks: [],
      ...swarm,
    },
  };
}

const readState = (root, key) => JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', `${key}.json`), 'utf8'));

/** Fake `gh`: one open issue planned on `planned`, with no children. */
function fakeTracker(planned) {
  const issue = { state: 'OPEN', status: 'Ready', body: '## What to build\n\nOne file.\n' };
  return (args) => {
    if (args[0] === 'api') {
      if (args[1] !== 'graphql') {
        return '';
      }
      const number = Number(/(?:number|n)=(\d+)/u.exec(args.join(' '))?.[1] ?? N);
      const values = [
        { name: issue.status, field: { id: 'S' } },
        { name: planned, field: { id: 'M' } },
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
  commitAll(cwd, file, `${file} round ${index}\n`);
  const commit = git(cwd, 'rev-parse', '--short', 'HEAD');
  return { commit, summary: 'done', unmet: [], blocker: '', permission: '' };
}

/** The output of `agy --output-format stream-json`, as observed in #63. */
function agyStream(out, model, steps = []) {
  const events = [
    { type: 'init', event: 'init', conversation_id: 'conv-1', model },
    {
      type: 'step_update',
      event: 'step_update',
      step_update: { conversation_id: 'conv-1', step_type: 'tool', tool_name: 'run_command', tool_info: 'git commit' },
    },
    ...steps,
    {
      type: 'result',
      event: 'result',
      result: {
        conversation_id: 'conv-1',
        status: 'SUCCESS',
        response: '',
        error: null,
        structured_output: out,
        usage: USAGE,
      },
    },
  ];
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

/** A flag's value: inline JSON, or the path of a JSON file. */
function jsonArg(args, flag, cwd) {
  const at = args.indexOf(flag);
  if (at < 0) {
    return undefined;
  }
  const v = args[at + 1];
  try {
    return JSON.parse(v);
  } catch {
    const file = path.resolve(cwd ?? '.', v);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : v;
  }
}

/** Every string under a key named `deny`, at any depth. */
function denyRules(value) {
  if (!value || typeof value !== 'object') {
    return [];
  }
  return Object.entries(value).flatMap(([k, v]) =>
    k === 'deny' && Array.isArray(v) ? v.filter((x) => typeof x === 'string') : denyRules(v),
  );
}

/** The output of an `agy` run that failed for a reason that does not name a limit. */
function agyFailure() {
  const result = { conversation_id: 'conv-1', status: 'ERROR', response: '', error: 'agent crashed', usage: USAGE };
  return `${JSON.stringify({ type: 'result', event: 'result', result })}\n`;
}

/**
 * Fake `gh` and `agy`. Returns the agent runs: `{ role, args, cwd, stdin, defs, settings, schema }`.
 * `quota.text()` is what `agy usage` prints; `quota.fails(role, index)` makes that agent run fail.
 */
function fakeCli(t, root, planned = 'Sonnet', stepsOf = {}, quota = {}) {
  const agy = path.join(root, '.claude', 'agy-fake');
  const gh = fakeTracker(planned);
  const runs = [];
  runs.spawns = []; // every start of the fake, the usage query too
  childProcess.spawn = (cmd, args, opts) => {
    if (cmd !== agy) {
      return REAL.spawn(cmd, args, opts);
    }
    runs.spawns.push({ args: [...args], env: opts.env });
    const p = new EventEmitter();
    p.pid = 900_000_002;
    p.stdout = Object.assign(new EventEmitter(), { setEncoding: () => null });
    p.stderr = new EventEmitter();
    p.kill = () => p.emit('close', null);
    const defsDir = path.join(opts.cwd, '.agents', 'agents');
    const run = {
      role: roleOf(opts),
      env: opts.env,
      args: [...args],
      cwd: opts.cwd,
      defs: existsSync(defsDir) ? readdirSync(defsDir) : [],
      settings: jsonArg(args, '--settings', opts.cwd),
      schema: jsonArg(args, '--json-schema', opts.cwd),
    };
    p.stdin = {
      write(chunk) {
        run.stdin = (run.stdin ?? '') + String(chunk);
        return true;
      },
      async end(input) {
        if (args[0] === 'usage') {
          await REAL.sleep(0);
          p.stdout.emit('data', quota.text?.() ?? '');
          p.emit('close', 0);
          return;
        }
        run.stdin = (run.stdin ?? '') + (input === undefined ? '' : String(input));
        runs.push(run);
        await REAL.sleep(0);
        const at = args.indexOf('--model');
        const index = runs.filter((r) => r.role === run.role).length;
        const model = at >= 0 ? args[at + 1] : '';
        if (quota.fails?.(run.role, index)) {
          p.stdout.emit('data', agyFailure());
          p.emit('close', 1);
          return;
        }
        p.stdout.emit('data', agyStream(resultOf(run.role, opts.cwd, index), model, stepsOf[run.role]));
        p.emit('close', 0);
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

/** A home folder of its own: the run must not write the user's settings files. */
function fakeHome(t) {
  const home = tempDir(t, 'agy-home-');
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  t.after(() => {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) {
        Reflect.deleteProperty(process.env, k);
      } else {
        process.env[k] = v;
      }
    }
  });
  return home;
}

const flag = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

async function runTicket(t, planned, stepsOf) {
  const root = makeRepo(t);
  const home = fakeHome(t);
  const runs = fakeCli(t, root, planned, stepsOf);
  await STARTS.ticket({ cfg: configOf(root), current: '' }, [String(N), '--base', 'base', '--provider', 'antigravity']);
  const log = readFileSync(path.join(root, '.claude', 'swarm', `t${N}.log`), 'utf8');
  return { root, home, runs, log, state: readState(root, `t${N}`) };
}

void test(
  'a ticket completes on the faked agy, with each agent started with the Antigravity flags',
  OPTIONS,
  async (t) => {
    const { runs, log, state, home } = await runTicket(t, 'Sonnet');
    assert.equal(state.provider, 'antigravity', log);
    assert.equal(state.tickets[N].phase, 'done', log);
    assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
    for (const r of runs) {
      const why = `${r.role}: ${r.args.join(' ')}`;
      assert.equal(flag(r.args, '--input-format'), 'stream-json', why);
      assert.equal(flag(r.args, '--output-format'), 'stream-json', why);
      assert.equal(flag(r.args, '--model'), 'gemini-4-neon', why);
      assert.equal(flag(r.args, '--effort'), 'medium', why);
      assert.ok(r.schema && typeof r.schema === 'object', `${why}: a JSON schema for the result`);
      assert.match(flag(r.args, '--agent') ?? '', new RegExp(r.role, 'u'), why);
      assert.ok(
        r.defs.some((f) => f.includes(r.role)),
        `${r.role}: its definition is in .agents/agents/ when it starts (${r.defs.join(', ')})`,
      );
      assert.ok(!r.args.some((a) => /^--sandbox/iu.test(a)), `${why}: no sandbox flag`);
      assert.doesNotMatch(JSON.stringify(r.settings ?? ''), /sandbox\?"\s*:\s*true/iu, `${why}: no sandbox`);
      assert.ok(
        r.args.includes('--dangerously-skip-permissions') ||
          /always-proceed|turbo/iu.test(JSON.stringify(r.settings ?? '')),
        `${why}: turbo`,
      );
      const deny = denyRules(r.settings);
      for (const rule of agyPermissions(`swarm-${r.role}`).deny) {
        assert.ok(deny.includes(rule), `${r.role}: the run refuses ${rule}`);
      }
      const line = JSON.parse(r.stdin.trim().split(/\r?\n/u)[0]);
      assert.equal(line.event, 'user', `${r.role}: the prompt goes on stdin as a stream-json user event`);
      assert.equal(typeof line.message?.content, 'string');
      assert.ok(line.message.content.length > 0);
    }
    assert.ok(
      !readdirSync(home).some((f) => /gemini|agy|antigravity/iu.test(f)),
      `no user settings written: ${readdirSync(home).join(', ')}`,
    );
  },
);

void test('the effort is lowered to the highest the model offers', OPTIONS, async (t) => {
  process.env.SWARM_EFFORT = 'xhigh';
  t.after(() => Reflect.deleteProperty(process.env, 'SWARM_EFFORT'));
  const { runs, log, state } = await runTicket(t, 'Opus');
  assert.equal(state.tickets[N].phase, 'done', log);
  const coder = runs.find((r) => r.role === 'coder');
  assert.equal(flag(coder.args, '--model'), 'gemini-4-carbon');
  assert.equal(flag(coder.args, '--effort'), 'high', 'Carbon offers up to high');
});

void test('generated files never appear in a commit', OPTIONS, async (t) => {
  const { root, log, state } = await runTicket(t, 'Sonnet');
  assert.equal(state.tickets[N].phase, 'done', log);
  const files = new Set(git(root, 'log', '--all', '--name-only', '--format=').split(/\r?\n/u).filter(Boolean));
  assert.deepEqual([...files].toSorted(), ['.gitignore', 'source.test.js', 'source.txt']);
});

void test('the run records tokens and an estimated cost', OPTIONS, async (t) => {
  const { root, log, state } = await runTicket(t, 'Sonnet');
  assert.equal(state.tickets[N].phase, 'done', log);
  const records = readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((l) => JSON.parse(l));
  assert.ok(records.length >= 3);
  for (const rec of records) {
    assert.equal(rec.costEstimate, true);
    assert.ok(Math.abs(rec.costUsd - NEON_RUN_USD) < 1e-6, `${rec.role}: ${rec.costUsd}`);
    assert.match(JSON.stringify(rec.usage), /1000000/u, `${rec.role}: tokens recorded`);
    assert.match(JSON.stringify(rec.usage), /100000\b/u, `${rec.role}: output tokens recorded`);
  }
  assert.ok(Math.abs(state.tickets[N].cost - NEON_RUN_USD * records.length) < 1e-6, String(state.tickets[N].cost));
});

void test('without agy installed, the run is refused with how to set its path', (t) => {
  const root = makeRepo(t);
  const before = { PATH: process.env.PATH, LOCALAPPDATA: process.env.LOCALAPPDATA };
  process.env.PATH =
    process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32') : '/usr/bin:/bin';
  process.env.LOCALAPPDATA = path.join(root, 'empty');
  t.after(() => Object.assign(process.env, before));
  const cfg = configOf(root, { agyBin: undefined });
  assert.throws(
    () => new Swarm(cfg, `t${N}`, 'base', { provider: 'antigravity' }),
    (err) => /AGY_BIN/u.test(err.message) && /agyBin/u.test(err.message),
  );
});

/** A tool step that ended in an error, in the shape `agy` 1.5.24 reports it. */
function failedStep(name, parameters, message) {
  const info = { name, parameters, error: { type: 'TOOL_ERROR', message } };
  const step = { step_index: 2, state: 'ERROR', step_type: 'tool', tool_name: name, tool_info: info };
  return { type: 'step_update', event: 'step_update', step_update: step };
}

const refused = (what) => `Permission denied for ${what}. Matches user-configured deny rule.`;

/** A refused command of the coder and a refused file write of the reviewer. */
const REFUSED_STEPS = {
  coder: [failedStep('run_command', { CommandLine: 'git push origin main' }, refused('unsandboxed(git push)'))],
  reviewer: [failedStep('write_file', { Path: 'C:/work/note.txt' }, refused('write_file(C:/work/note.txt)'))],
};

const linesWith = (log, text) => log.split(/\r?\n/u).filter((l) => l.includes(text));

void test('each refusal is logged once, with the role and what was refused', OPTIONS, async (t) => {
  const { log, state } = await runTicket(t, 'Sonnet', REFUSED_STEPS);
  assert.equal(state.tickets[N].phase, 'done', log);
  for (const [role, what] of [
    ['coder', 'unsandboxed(git push)'],
    ['reviewer', 'note.txt'],
  ]) {
    const lines = linesWith(log, what);
    assert.equal(lines.length, 1, `${what}\n${log}`);
    assert.ok(lines[0].includes(`#${N}`) && lines[0].includes(role), lines[0]);
  }
});

void test("a refusal appears in the ticket's data", OPTIONS, async (t) => {
  const { log, state } = await runTicket(t, 'Sonnet', REFUSED_STEPS);
  const data = JSON.stringify(state.tickets[N]);
  assert.ok(data.includes('unsandboxed(git push)'), `${data}\n${log}`);
  assert.ok(data.includes('note.txt'), `${data}\n${log}`);
});

void test('a run with no refusal logs none, also after another tool error', OPTIONS, async (t) => {
  const failed = failedStep('run_command', { CommandLine: 'npm run missing' }, 'exit status 1');
  const { log, state } = await runTicket(t, 'Sonnet', { coder: [failed] });
  assert.equal(state.tickets[N].phase, 'done', log);
  assert.doesNotMatch(log, /refus|denied|denial/iu);
  assert.deepEqual(linesWith(log, 'npm run missing'), [], log);
});

void test('only the reviewer run is started without the file-writing tool', OPTIONS, async (t) => {
  const { runs, log } = await runTicket(t, 'Sonnet');
  assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
  for (const r of runs) {
    assert.equal(denyRules(r.settings).includes('write_file(*)'), r.role === 'reviewer', r.role);
  }
});

/** A time `hours` from now, in the form `agy usage` prints. */
const inHours = (hours) => new Date(Date.now() + hours * 3600e3).toISOString().replace(/\.\d+Z$/u, 'Z');

/** `agy usage` output, with the percent remaining of each window. */
function usageOutput({ reset, fiveHour = 80, weekly = 51, others = 90 }) {
  const rows = [
    ['Gemini Models', 'Weekly Limit Remaining', `${weekly}%`, reset],
    ['Gemini Models', 'Five Hour Limit Remaining', `${fiveHour}%`, reset],
    ['Claude and GPT Models', 'Weekly Limit Remaining', `${others}%`, reset],
    ['Claude and GPT Models', 'Five Hour Limit Remaining', `${others}%`, reset],
  ];
  return `${rows.map((r) => r.join('\t')).join('\n')}\n`;
}

/**
 * Run the ticket with the usage pause on. At the first auto pause, `onPause` runs and the pause is removed, as the
 * owner's resume does. Returns the pause (null when the run never paused), the agent runs, the log and the state.
 */
async function runWithQuota(t, quota, { atPercent = 95, onPause } = {}) {
  const root = makeRepo(t);
  fakeHome(t);
  const runs = fakeCli(t, root, 'Sonnet', {}, quota);
  const dir = path.join(root, '.claude', 'swarm');
  const alive = setInterval(() => null, 1000); // the held run waits on unreferenced timers
  t.after(() => clearInterval(alive));
  const ticket = { over: false };
  let failure = null;
  const cfg = configOf(root, { autoPause: { atPercent } });
  const done = STARTS.ticket({ cfg, current: '' }, [String(N), '--base', 'base', '--provider', 'antigravity'])
    .catch((error) => {
      failure = error;
    })
    .finally(() => {
      ticket.over = true;
    });
  let pause = null;
  let startedAtPause = 0;
  for await (const _ of loopWhile(() => !ticket.over)) {
    const found = readPauseFile(dir, ALL);
    if (found) {
      pause ??= found;
      await REAL.sleep(300);
      startedAtPause ||= runs.length;
      onPause?.();
      clearPause(dir, ALL);
    }
    await REAL.sleep(20);
  }
  await done;
  const log = readFileSync(path.join(dir, `t${N}.log`), 'utf8');
  assert.equal(failure, null, log);
  return { pause, startedAtPause, runs, log, state: readState(root, `t${N}`) };
}

for (const [atPercent, fiveHour] of [
  [95, 4],
  [80, 20],
]) {
  void test(
    `at ${100 - fiveHour}% used the run pauses until the reset (threshold ${atPercent})`,
    OPTIONS,
    async (t) => {
      const reset = inHours(3);
      const quota = { text: () => usageOutput({ reset, fiveHour }) };
      const { pause, startedAtPause, log, state } = await runWithQuota(t, quota, { atPercent });
      assert.ok(pause, `the run paused\n${log}`);
      assert.equal(pause.by, 'auto');
      assert.equal(Date.parse(pause.until), Date.parse(reset));
      assert.equal(startedAtPause, 0, 'no agent starts while the run is paused');
      assert.equal(state.tickets[N].phase, 'done', log);
    },
  );
}

void test(
  'below the threshold, and with the Claude and GPT group spent, the run does not pause',
  OPTIONS,
  async (t) => {
    const reset = inHours(3);
    const quota = { text: () => usageOutput({ reset, fiveHour: 6, weekly: 1, others: 0 }) };
    const { pause, log, state } = await runWithQuota(t, quota);
    assert.equal(pause, null, log);
    assert.equal(state.tickets[N].phase, 'done', log);
  },
);

/** The coder's first run fails; from then on `agy usage` prints the windows of `after`. */
function failingCoder(after) {
  const reset = inHours(3);
  let failed = false;
  return {
    reset,
    text: () => usageOutput({ reset, ...(failed ? after : {}) }),
    fails(role, index) {
      const fail = role === 'coder' && index === 1;
      failed ||= fail;
      return fail;
    },
    refill() {
      failed = false;
    },
  };
}

for (const window of ['fiveHour', 'weekly']) {
  void test(`a failure with no ${window} quota left pauses and is no failed attempt`, OPTIONS, async (t) => {
    const quota = failingCoder({ [window]: 0 });
    const { pause, runs, log, state } = await runWithQuota(t, quota, { onPause: () => quota.refill() });
    assert.ok(pause, `the run paused\n${log}`);
    assert.equal(Date.parse(pause.until), Date.parse(quota.reset));
    assert.doesNotMatch(log, /attempt \d+ failed/u);
    assert.equal(runs.filter((r) => r.role === 'coder').length, 2, log);
    assert.equal(state.tickets[N].phase, 'done', log);
  });
}

void test('a failure with Gemini quota left is a failed attempt, whatever the other group has', OPTIONS, async (t) => {
  const quota = failingCoder({ others: 0 });
  const { pause, log, state } = await runWithQuota(t, quota);
  assert.equal(pause, null, log);
  assert.match(log, /coder attempt 1 failed/u);
  assert.equal(state.tickets[N].phase, 'done', log);
});

/** The run gets the updater switch, and loses nothing of the environment of this process. */
function assertAgyEnv(env, more = {}) {
  assert.equal(env?.AGY_CLI_DISABLE_AUTO_UPDATE, 'true', 'agy starts with its updater off');
  for (const [name, value] of Object.entries({ PATH: process.env.PATH ?? process.env.Path, ...more })) {
    assert.equal(env[name] ?? env.Path, value, `${name} is kept`);
  }
}

/** Names that differ between two environments: a failure must not print the values. */
const differs = (a, b) => Object.keys({ ...a, ...b }).filter((name) => a[name] !== b[name]);

void test('only the Antigravity Provider adds to the environment of its CLI', () => {
  assert.deepEqual(antigravityProvider.env, { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' });
  assert.deepEqual(claudeProvider.env ?? {}, {});
});

void test('each swarm agent and each usage read of a run starts agy with its updater off', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeHome(t);
  const runs = fakeCli(t, root);
  const cfg = configOf(root, { autoPause: { atPercent: 95 } });
  await STARTS.ticket({ cfg, current: '' }, [String(N), '--base', 'base', '--provider', 'antigravity']);
  assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester']);
  for (const r of runs) {
    assertAgyEnv(r.env);
  }
  const usage = runs.spawns.filter((s) => s.args[0] === 'usage');
  assert.ok(usage.length > 0, 'the run reads the plan usage');
  for (const s of usage) {
    assertAgyEnv(s.env);
  }
});

void test('the usage command starts agy with its updater off', async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  await COMMANDS.usage(configOf(root, { provider: 'antigravity' }));
  assert.equal(runs.spawns.length, 1);
  assertAgyEnv(runs.spawns[0].env);
});

void test('the usage command starts Claude Code with the environment it had', async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  // The fake stands in for the program named as the Claude Code binary.
  await COMMANDS.usage(configOf(root, { provider: 'claude', claudeBin: path.join(root, '.claude', 'agy-fake') }));
  assert.equal(runs.spawns.length, 1);
  assert.deepEqual(differs(runs.spawns[0].env ?? process.env, process.env), []);
});
