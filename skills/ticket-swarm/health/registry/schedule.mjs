// When the health checks run: the fast ones at the start and each 5 min, the repo gates, and the search
// probe of each Provider once for each HEAD. The repo gates come from CI on main (`ci-state.mjs`), and each new HEAD
// of main gets its quality record from the files in git and the git log (`quality-history.mjs`); no test runs and
// no lock is taken. Run it as a program with the repo root: it prints the result
// as one JSON line each time it changes, until its input closes. A line on its input runs the fast checks again
// and prints the result, and a line `run <provider> [check]` runs the search probe (or the named check) of that Provider now. The Web UI server
// does that, so no check blocks it.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { ciWatch, gatesMode, warnIgnoredLocal } from '../standards/ci-state.mjs';
import { runChecks } from '../index.mjs';
import { summarize } from '../registry.mjs';
import { modelCheck } from '../runtime/model-check.mjs';
import { recordQuality } from '../quality/quality-history.mjs';
import { searchReachable } from '../context/search-reachable.mjs';
import { execAll, mainBranch, result, tryExec } from './shared.mjs';

export { ciState } from '../standards/ci-state.mjs';

const FAST_MS = 5 * 60e3;
const TICK_MS = 10e3;
const GATES = { id: 'repo-gates', group: 'standards', title: 'Repo gates green on main', blocking: true };
const TESTS = { id: 'tests-ran', group: 'standards', title: 'Tests ran on main', blocking: false };
/** The gates check and the tests check: the CI state of main, or skipped in a repo with no CI. Runs no test. */
function gateCheck(root, { exec, now, ciState }) {
  let outcome = result('skip', 'not run yet');
  let tests = outcome;
  const watch = ciWatch(root, { exec, now, read: ciState });
  /**
   * The quality record of a new HEAD of main, with its architecture record, from the files in git and the git log:
   * no gate, no test, no coverage and no lock.
   */
  let drawn = null;
  const draw = () => {
    const ref = `refs/heads/${mainBranch(root, exec)}`;
    const sha = tryExec(exec, 'git', ['-C', root, 'rev-parse', '--verify', ref]);
    if (!sha || sha === drawn) {
      return;
    }
    drawn = sha;
    recordQuality({ root, sha, exec, now }).catch((error) => {
      process.stderr.write(`quality record at ${sha.slice(0, 8)}: ${error.message}
`);
    });
  };
  const tick = (again) => {
    draw();
    const { mode, ignoredLocal } = gatesMode(root);
    if (ignoredLocal) {
      warnIgnoredLocal();
    }
    if (mode === 'none') {
      outcome = result('skip', 'no CI to read');
      tests = result('skip', 'not counted: CI runs the tests');
      return;
    }
    outcome = watch(again);
    tests = result('skip', 'not counted: CI runs the tests');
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
 * the time in ms, `lock` is accepted and never called, and `ciState` gives the CI outcome of a HEAD.
 * @param {{ root: string, exec?: (cmd: string, args: string[], options?: object) => any, now?: () => number,
 *   lock?: <T>(name: string, run: () => Promise<T>) => Promise<T>,
 *   ciState?: (root: string, sha: string) => import('../index.mjs').Outcome }} opts
 * @returns {{ tick: (again?: boolean) => void, run: (provider: string, check?: string) => void,
 *   result: () => import('../index.mjs').Health }}
 */
export function scheduleChecks({ root, exec = execAll, now = Date.now, ciState }) {
  const gates = gateCheck(root, { exec, now, ciState });
  const search = searchReachable(root, exec);
  const models = modelCheck(root);
  let fast = [];
  let warnings = [];
  let fastAt = null;
  const tick = (again = false) => {
    const at = now();
    if (again || fastAt === null || at - fastAt >= FAST_MS) {
      fastAt = at;
      ({ checks: fast, warnings } = runChecks({ root, exec, now }));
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
