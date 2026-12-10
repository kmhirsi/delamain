// What the end-to-end harnesses of the runner share: a clean environment, git, a temp repo with the agent
// definitions, the board config, and the fake agent processes that stand in for `claude`.
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';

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

/** A safety limit, not a wait: a loaded machine runs a whole ticket in minutes. */
export const OPTIONS = { timeout: 300_000 };

export const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

export function commitFile(cwd, name, text = `${name}\n`) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

export const flag = (args, name) => args[args.indexOf(name) + 1];

// --- the repo and the board ---

const GIT_CONFIG = {
  'user.name': 'test',
  'user.email': 'test@example.com',
  'commit.gpgsign': 'false',
  'core.autocrlf': 'false',
  'core.hooksPath': '.git/no-hooks',
};

/**
 * A repo `swarm-<name>-*` with a `base` branch that no checkout holds, the agent definitions of `roles`, and the
 * empty fake CLIs `bins` in `.claude`. `commits` maps the files committed before `base` to their text.
 */
export function makeRepo(t, { name, roles, commits = {}, bins = ['claude-fake'] }) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `swarm-${name}-`)));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of Object.entries(GIT_CONFIG)) {
    git(root, 'config', key, value);
  }
  for (const [file, text] of Object.entries({ '.gitignore': '.claude/\n', ...commits })) {
    commitFile(root, file, text);
  }
  git(root, 'branch', 'base');
  const agents = path.join(root, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  for (const role of roles) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  for (const bin of bins) {
    writeFileSync(path.join(root, '.claude', bin), '');
  }
  return root;
}

const options = (names) => Object.fromEntries(names.map((s) => [s, s]));

/** The board fields, with the `planned` options named. */
export const fieldsWith = (...planned) => ({
  status: { id: 'S', options: options(['Backlog', 'Ready', 'In progress', 'In review', 'Done']) },
  planned: { id: 'M', options: options(planned) },
  rounds: { id: 'R' },
  cost: { id: 'C' },
});

/** The board config of the temp repo `root`, with its `swarm` section. */
export const boardOf = (root, fields, swarm) => ({
  root,
  repo: 'o/r',
  o: 'o',
  r: 'r',
  owner: 'o',
  number: 1,
  projectId: 'P',
  fields,
  swarm,
});

// --- the child processes ---

/**
 * Route the child processes of the runner until the test ends: a spawn to `start`, or the real one when it gives
 * nothing; `gh` to the fake tracker; the rest to the real ones.
 */
export function routeProcesses(t, { start, gh }) {
  childProcess.spawn = (cmd, args, opts) => start(cmd, args, opts) ?? REAL.spawn(cmd, args, opts);
  childProcess.execFileSync = (cmd, args, opts) => (cmd === 'gh' ? gh(args) : REAL.execFileSync(cmd, args, opts));
  syncBuiltinESMExports();
  t.after(() => {
    Object.assign(childProcess, { spawn: REAL.spawn, spawnSync: REAL.spawnSync, execFileSync: REAL.execFileSync });
    syncBuiltinESMExports();
  });
}

const emitter = () => new EventEmitter();

/** A child process with its streams and no stdin; a kill closes it. */
export function bareProcess(pid) {
  const p = emitter();
  p.pid = pid;
  p.stdout = Object.assign(emitter(), { setEncoding: () => null });
  p.stderr = emitter();
  p.kill = () => {
    setImmediate(() => {
      p.emit('close', null);
    });
  };
  return p;
}

/** One stream-json line of a successful agent run. */
export const streamOf = (out, cost = 0.01, denials = []) =>
  `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: cost, structured_output: out, permission_denials: denials })}\n`;

/** A process that plays one agent run when it gets its prompt: `play` gives `{ out, cost, delay, denials }`. */
export function fakeProcess(pid, play) {
  const p = bareProcess(pid);
  p.stdin = {
    async end(prompt) {
      const { out, cost, delay = 0, denials } = await play(String(prompt));
      await REAL.sleep(delay);
      p.stdout.emit('data', streamOf(out, cost, denials));
      setImmediate(() => {
        p.emit('close', 0);
      });
    },
  };
  return p;
}

/**
 * Fake `claude` at `bin` and `gh`. Each agent run is a record `{ role, cwd, index, model, effort, prompt, startedAt,
 * endedAt, ...details(args, opts) }` in the list returned; `index` counts the runs of a role from 1. A run waits
 * `delays[role]` ms, then `answer(run)` gives its `{ out, cost, delay, denials }`.
 */
export function fakeAgents(t, { bin, gh, answer, delays = {}, details = () => ({}) }) {
  const runs = [];
  let pid = 900_000_000;
  const start = (cmd, args, opts) => {
    if (cmd !== bin) {
      return null;
    }
    const role = flag(args, '--agent').replace(/^swarm-/u, '');
    const index = runs.filter((r) => r.role === role).length + 1;
    const run = { role, cwd: opts.cwd, index, model: flag(args, '--model'), effort: flag(args, '--effort') };
    Object.assign(run, details(args, opts), { startedAt: performance.now() });
    runs.push(run);
    return fakeProcess(++pid, async (prompt) => {
      await REAL.sleep(delays[role] ?? 0);
      run.prompt = prompt;
      const played = answer(run);
      run.endedAt = performance.now();
      return played;
    });
  };
  routeProcesses(t, { start, gh });
  return runs;
}
