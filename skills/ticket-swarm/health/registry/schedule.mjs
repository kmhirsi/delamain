import { realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { ciWatch, gatesMode, warnIgnoredLocal } from '../standards/ci-state.mjs';
import { runChecks } from '../index.mjs';
import { summarize } from '../registry.mjs';
import { modelCheck } from '../runtime/model-check.mjs';
import { recordQuality } from '../quality/quality-history.mjs';
import { searchReachable } from '../context/search-reachable.mjs';
import { checkoutOf } from '../architecture/checkout.mjs';
import { execAll, result } from './shared.mjs';

export { ciState } from '../standards/ci-state.mjs';

const FAST_MS = 5 * 60e3;
const TICK_MS = 10e3;
const GATES = { id: 'repo-gates', group: 'standards', title: 'Repo gates green on main', blocking: true };
const TESTS = { id: 'tests-ran', group: 'standards', title: 'Tests ran on main', blocking: false };
function gateCheck(root, { exec, now, ciState }) {
  let outcome = result('skip', 'not run yet');
  let tests = outcome;
  const watch = ciWatch(root, { exec, now, read: ciState });
  let drawn = null;
  let drawing = false;
  const draw = async () => {
    const checkout = await checkoutOf(root, undefined, exec);
    if (!checkout || checkout.stamp === drawn) {
      return;
    }
    drawn = checkout.stamp;
    await recordQuality({ root, exec, now, checkout });
  };
  const redraw = () => {
    if (drawing) {
      return;
    }
    drawing = true;
    draw()
      .catch((error) => {
        process.stderr.write(`quality record of the checkout: ${error.message}\n`);
      })
      .finally(() => {
        drawing = false;
      });
  };
  const tick = (again) => {
    redraw();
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
    if (again || text !== sent) {
      sent = text;
      process.stdout.write(`${text}\n`);
    }
  };
  step(false);
  setInterval(() => step(false), TICK_MS);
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
