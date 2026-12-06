// When the health checks run: the fast ones at the start and each 5 min, the repo gates, and the search
// probe of each Provider once for each HEAD. The repo gates come from CI on main (`ci-state.mjs`); in `local` mode
// `swarm.checks` runs once for each new HEAD of main, under the swarm lock, followed by the quality record of that
// HEAD. Run it as a program with the repo root: it prints the result
// as one JSON line each time it changes, until its input closes. A line on its input runs the fast checks again
// and prints the result, and a line `run <provider> [check]` runs the search probe (or the named check) of that Provider now. The Web UI server
// does that, so no check blocks it.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { depsHash } from '../runner/deps.mjs';
import { withLock } from '../runner/lock.mjs';
import { sh } from '../runner/proc.mjs';
import { ciWatch, gatesMode } from './ci-state.mjs';
import { execFile, runChecks, summarize } from './index.mjs';
import { recordArchitecture } from './architecture.mjs';
import { modelCheck } from './model-check.mjs';
import { recordQuality } from './quality-history.mjs';
import { searchReachable } from './search-reachable.mjs';
import { configOf, mainBranch, result, tryExec } from './shared.mjs';
import { testsRan } from './test-count.mjs';

export { ciState } from './ci-state.mjs';

const FAST_MS = 5 * 60e3;
const TICK_MS = 10e3;
const GATE_MS = 60 * 60e3;
const SWARM = path.join(import.meta.dirname, '..', 'swarm.mjs');
const GATES = { id: 'repo-gates', group: 'standards', title: 'Repo gates green on main', blocking: true };
const TESTS = { id: 'tests-ran', group: 'standards', title: 'Tests ran on main', blocking: false };
/** The end of a failed gate's output that the detail holds. */
const TAIL = 400;

/** A failed step of a gate run, as the outcome of the gates check. */
function stepFail({ step, sha, fix }, error) {
  const tail = String(error.stderr || error.message || error)
    .trim()
    .slice(-TAIL);
  return result('fail', `"${step}" failed at ${sha.slice(0, 8)}: ${tail}`, fix);
}

/** Runs the gates in an own worktree of main, so the work in the checkout does not change their result. */
function gateRunner(root, exec) {
  const dir = path.join(root, '.claude', 'worktrees', 'health-gates');
  let installed = null;

  const checkout = async (sha) => {
    const args = existsSync(path.join(dir, '.git'))
      ? ['-C', dir, 'checkout', '--detach', '--force', sha]
      : ['-C', root, 'worktree', 'add', '--detach', '--force', dir, sha];
    await exec('git', args, { async: true });
  };

  const shell = async (line) => await exec(line, [], { cwd: dir, shell: true, timeout: GATE_MS, async: true });

  /** Install the dependencies. With `shareDeps`, only when the key files changed since the last install. */
  const install = async ({ install: command, shareDeps }) => {
    // With no key files named, any new HEAD may change the dependencies.
    const hash = shareDeps ? depsHash(shareDeps, dir) : null;
    if (command && (hash === null || installed !== hash)) {
      await shell(command);
      installed = hash;
    }
  };

  /** Runs a line in the gates worktree, under the browser lock when it starts with a `locked` command. */
  const guarded = async (line, { locked = [] }, name = line) => {
    const needsLock = locked.some((l) => name.startsWith(l));
    return await shell(needsLock ? `node "${SWARM}" lock --name browser -- ${line}` : line);
  };

  /**
   * Runs the gates at `sha`; the output of each gate, also of a failed one, goes to `outputs`. `state.checkedOut`
   * tells that the worktree is at `sha`.
   */
  const run = async (sha, swarm, outputs, state) => {
    let step = 'git checkout';
    let fix;
    try {
      await checkout(sha);
      state.checkedOut = true;
      step = 'install';
      await install(swarm);
      for await (const gate of swarm.checks) {
        step = gate;
        // Only a failed gate has a fix: run it again. The checkout and the install belong to the gates worktree.
        fix = { command: gate };
        outputs.push(await guarded(gate, swarm));
      }
    } catch (error) {
      // A failed program has its output in the message.
      outputs.push(error.message);
      return stepFail({ step, sha, fix }, error);
    }
    return result('pass', `${swarm.checks.length} gates green at ${sha.slice(0, 8)}`);
  };

  /** Records the quality of main at `sha`; its failure does not change the outcome of the gates. */
  const record = async (sha, swarm, now) => {
    // The test script runs here as it does under `npm test`, so a lock on that command holds for it too.
    const coverage = (line) => guarded(line, swarm, 'npm test');
    try {
      await recordQuality({ root, dir, sha, exec, run: coverage, now });
    } catch (error) {
      process.stderr.write(`quality history at ${sha.slice(0, 8)}: ${error.message}
`);
    }
  };
  return { run, record };
}

/**
 * The gates check and the tests check. In `ci` mode they show the CI state of main. In `local` mode they start a run
 * for a new HEAD of main and hold the outcomes of the last one.
 */
function gateCheck(root, { exec, lock, now, ciState }) {
  const runner = gateRunner(root, exec);
  let outcome = result('skip', 'not run yet');
  let tests = outcome;
  let ran = null;
  let running = false;

  const start = async (sha, swarm) => {
    ran = sha;
    running = true;
    // The last outcome stays while the new run works: a red main does not turn green by a new commit.
    outcome = { ...outcome, detail: `running at ${sha.slice(0, 8)}` };
    tests = { ...tests, detail: outcome.detail };
    try {
      await lock('gates', async () => {
        const outputs = [];
        const state = { checkedOut: false };
        outcome = await runner.run(sha, swarm, outputs, state);
        tests = testsRan(root, { sha, outputs, keep: outcome.status === 'pass' });
        if (state.checkedOut) {
          await runner.record(sha, swarm, now);
        }
      });
    } catch (error) {
      outcome = result('fail', `the gates did not run: ${error.message}`);
      tests = outcome;
    }
    running = false;
  };

  const watch = ciWatch(root, { exec, now, read: ciState });
  /** In `ci` mode only the architecture record of a new HEAD of main is written, with no gate run and no coverage. */
  let drawn = null;
  const draw = () => {
    const ref = `refs/heads/${mainBranch(root, exec)}`;
    const sha = tryExec(exec, 'git', ['-C', root, 'rev-parse', '--verify', ref]);
    if (!sha || sha === drawn) {
      return;
    }
    drawn = sha;
    recordArchitecture({ root, sha, exec }).catch((error) => {
      process.stderr.write(`architecture record at ${sha.slice(0, 8)}: ${error.message}
`);
    });
  };
  const tick = (again) => {
    const swarm = configOf(root)?.swarm;
    if (running) {
      return;
    }
    if (gatesMode(root) === 'ci') {
      outcome = watch(again);
      // CI output has no test count and no coverage, so this mode keeps no count and no quality record.
      tests = result('skip', 'not counted: CI runs the tests');
      ran = null;
      draw();
      return;
    }
    if (!swarm?.checks?.length) {
      outcome = result('skip', 'no swarm.checks in the board config');
      tests = outcome;
      ran = null;
      return;
    }
    const ref = `refs/heads/${mainBranch(root, exec)}`;
    const sha = tryExec(exec, 'git', ['-C', root, 'rev-parse', '--verify', ref]);
    if (sha && sha !== ran) {
      void start(sha, swarm);
    }
  };

  const checks = () => [
    { ...GATES, ...outcome },
    { ...TESTS, ...tests },
  ];
  return { tick, checks };
}

/**
 * The health checks of the repo `root` over time. `tick` runs what is due and returns at once: it does not wait
 * for the gates or the search probes. With `again` the fast checks are due now. `run` starts the check `check`
 * (`search-reachable` by default, or `model-check`) of `provider` now. `result` is the outcome of the last runs. `now` gives
 * the time in ms, `lock` runs a function under the named swarm lock, and `ciState` gives the CI outcome of a HEAD.
 * @param {{ root: string, exec?: (cmd: string, args: string[], options?: object) => any, now?: () => number,
 *   lock?: <T>(name: string, run: () => Promise<T>) => Promise<T>,
 *   ciState?: (root: string, sha: string) => import('./index.mjs').Outcome }} opts
 * @returns {{ tick: (again?: boolean) => void, run: (provider: string, check?: string) => void,
 *   result: () => import('./index.mjs').Health }}
 */
export function scheduleChecks({ root, exec = execAll, now = Date.now, lock, ciState }) {
  const locked = lock ?? (async (name, run) => withLock(name, run, { cwd: root, by: 'runner' }));
  const gates = gateCheck(root, { exec, lock: locked, now, ciState });
  const search = searchReachable(root, exec);
  const models = modelCheck(root);
  let fast = [];
  let warnings = [];
  let fastAt = null;
  const tick = (again = false) => {
    const at = now();
    if (again || fastAt === null || at - fastAt >= FAST_MS) {
      fastAt = at;
      ({ checks: fast, warnings } = runChecks({ root, exec }));
    }
    gates.tick(again);
    search.tick();
    models.tick();
  };
  const run = (provider, check = 'search-reachable') => {
    if (check === 'model-check') {
      // `run` of the model check never rejects: its outcome holds the error.
      void models.run(provider);
    } else if (check === 'search-reachable') {
      search.run(provider);
    }
  };
  const all = () => (fast.length > 0 ? [...fast, ...gates.checks(), ...search.checks(), ...models.checks()] : []);
  const outcome = () => ({ ...summarize(all()), warnings });
  return { tick, run, result: outcome };
}

/** The output and error output of a program that runs beside the others. Rejects when it fails. */
async function besides(cmd, args, options) {
  const { code, out, err } = await sh(cmd, args, options);
  if (code !== 0) {
    throw new Error(`${out}${err}`.trim() || `exit ${code}`);
  }
  // jest prints its summary on stderr.
  return `${out}
${err}`;
}

/**
 * The real `exec`. With `async` the program runs beside the others, and the result is a promise.
 * @returns {string | Promise<string>}
 */
function execAll(cmd, args, { async: beside, timeout, ...options } = {}) {
  return beside
    ? besides(cmd, args, { ...options, timeoutMs: timeout ?? GATE_MS })
    : execFile(cmd, args, { ...(timeout && { timeout }), ...options });
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  const checks = scheduleChecks({ root: path.resolve(process.argv[2] ?? '.') });
  let sent = '';
  const step = (again) => {
    checks.tick(again);
    const text = JSON.stringify(checks.result());
    // The reader waits for the answer to its request, also when nothing changed.
    if (again || text !== sent) {
      sent = text;
      process.stdout.write(`${text}\n`);
    }
  };
  step(false);
  setInterval(() => step(false), TICK_MS);
  // With the input closed the reader is gone: nothing reads the result.
  createInterface({ input: process.stdin })
    .on('line', (line) => {
      if (line.startsWith('run ')) {
        const [provider, check] = line.slice(4).split(' ');
        checks.run(provider, check);
      }
      step(true);
    })
    .on('close', () => process.exit(0));
}
