// The fake agy, tracker and repo of the antigravity-swarm end-to-end tests, shared by their files.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { ALL, clearPause, readPauseFile } from '../runner/interface-decisions.mjs';
import { STARTS } from '../runner/interface-commands.mjs';
import { loopWhile } from '../runner/interface-processes.mjs';
import { boardWrite } from './board-write.mjs';

// A test run under Delamain inherits it: it must come from the code under test.
Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

export const REAL = {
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

export const N = 200;
/** A safety limit, not a wait: a loaded machine runs a whole ticket in minutes. */
export const OPTIONS = { timeout: 300_000 };
export const M = 1_000_000;
/** Tokens of each fake run: on Neon 1M input and 100k output cost 3 + 1.5 USD. */
export const USAGE = { input_tokens: M, output_tokens: 100_000, cache_read_tokens: 0 };
export const NEON_RUN_USD = 4.5;

export const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

export function commitAll(cwd, name, text) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '-A'); // whatever the Provider generated in the worktree must not be picked up
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

export function tempDir(t, prefix) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

export function makeRepo(t) {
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

export const FIELDS = {
  status: {
    id: 'S',
    options: Object.fromEntries(['Backlog', 'Ready', 'In progress', 'In review', 'Done'].map((s) => [s, s])),
  },
  planned: { id: 'M', options: Object.fromEntries(['Tier 3', 'Tier 2', 'Tier 1'].map((s) => [s, s])) },
  rounds: { id: 'R' },
  cost: { id: 'C' },
};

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
      agyBin: path.join(root, '.claude', 'agy-fake'),
      autoPause: false,
      slots: 1,
      checks: [],
      ...swarm,
    },
  };
}

export const readState = (root, key) => JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', `${key}.json`), 'utf8'));

/** Fake `gh`: one open issue planned on `planned`, with no children. */
export function fakeTracker(planned) {
  const issue = { state: 'OPEN', status: 'Ready', body: '## What to build\n\nOne file.\n' };
  return (args) => {
    const write = boardWrite(args);
    if (write) {
      if (write.fieldId === 'S') {
        issue.status = write.value;
      }
      return write.answer;
    }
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
  const file = role === 'coder' ? 'source.txt' : 'source.test.js';
  commitAll(cwd, file, `${file} round ${index}\n`);
  const commit = git(cwd, 'rev-parse', '--short', 'HEAD');
  return { commit, summary: 'done', unmet: [], blocker: '', permission: '' };
}

/** The output of `agy --output-format stream-json`, as observed in #63. */
export function agyStream(out, model, steps = []) {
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
export function jsonArg(args, flag, cwd) {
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
export function denyRules(value) {
  if (!value || typeof value !== 'object') {
    return [];
  }
  return Object.entries(value).flatMap(([k, v]) =>
    k === 'deny' && Array.isArray(v) ? v.filter((x) => typeof x === 'string') : denyRules(v),
  );
}

/** The output of an `agy` run that failed for a reason that does not name a limit. */
export function agyFailure() {
  const result = { conversation_id: 'conv-1', status: 'ERROR', response: '', error: 'agent crashed', usage: USAGE };
  return `${JSON.stringify({ type: 'result', event: 'result', result })}\n`;
}

/**
 * Fake `gh` and `agy`. Returns the agent runs: `{ role, args, cwd, stdin, defs, settings, schema }`.
 * `quota.text()` is what `agy usage` prints; `quota.fails(role, index)` makes that agent run fail.
 */
export function fakeCli(t, root, planned = 'Tier 2', stepsOf = {}, quota = {}) {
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
export function fakeHome(t) {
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

export const flag = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

export async function runTicket(t, planned, stepsOf) {
  const root = makeRepo(t);
  const home = fakeHome(t);
  const runs = fakeCli(t, root, planned, stepsOf);
  await STARTS.ticket({ cfg: configOf(root), current: '' }, [String(N), '--base', 'base', '--provider', 'antigravity']);
  const log = readFileSync(path.join(root, '.claude', 'swarm', `t${N}.log`), 'utf8');
  return { root, home, runs, log, state: readState(root, `t${N}`) };
}

/** A tool step that ended in an error, in the shape `agy` 1.5.24 reports it. */
export function failedStep(name, parameters, message) {
  const info = { name, parameters, error: { type: 'TOOL_ERROR', message } };
  const step = { step_index: 2, state: 'ERROR', step_type: 'tool', tool_name: name, tool_info: info };
  return { type: 'step_update', event: 'step_update', step_update: step };
}

export const refused = (what) => `Permission denied for ${what}. Matches user-configured deny rule.`;

/** A refused command of the coder and a refused file write of the reviewer. */
export const REFUSED_STEPS = {
  coder: [failedStep('run_command', { CommandLine: 'git push origin main' }, refused('unsandboxed(git push)'))],
  reviewer: [failedStep('write_file', { Path: 'C:/work/note.txt' }, refused('write_file(C:/work/note.txt)'))],
};

export const linesWith = (log, text) => log.split(/\r?\n/u).filter((l) => l.includes(text));

/** A time `hours` from now, in the form `agy usage` prints. */
export const inHours = (hours) => new Date(Date.now() + hours * 3600e3).toISOString().replace(/\.\d+Z$/u, 'Z');

/** `agy usage` output, with the percent remaining of each window. */
export function usageOutput({ reset, fiveHour = 80, weekly = 51, others = 90 }) {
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
export async function runWithQuota(t, quota, { atPercent = 95, onPause } = {}) {
  const root = makeRepo(t);
  fakeHome(t);
  const runs = fakeCli(t, root, 'Tier 2', {}, quota);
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

/** The coder's first run fails; from then on `agy usage` prints the windows of `after`. */
export function failingCoder(after) {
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

/** The run gets the updater switch, and loses nothing of the environment of this process. */
export function assertAgyEnv(env, more = {}) {
  assert.equal(env?.AGY_CLI_DISABLE_AUTO_UPDATE, 'true', 'agy starts with its updater off');
  for (const [name, value] of Object.entries({ PATH: process.env.PATH ?? process.env.Path, ...more })) {
    assert.equal(env[name] ?? env.Path, value, `${name} is kept`);
  }
}

/** Names that differ between two environments: a failure must not print the values. */
export const differs = (a, b) => Object.keys({ ...a, ...b }).filter((name) => a[name] !== b[name]);
