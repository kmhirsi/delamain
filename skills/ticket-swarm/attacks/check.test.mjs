import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEdits } from '../mcp/draft-edits.mjs';
import { checkAttack } from './check.mjs';

const BEFORE = 'if (bad(name)) {\n  refuse();\n}\n';
const SABOTAGES = {
  removed: { old: 'bad(name)', new: 'false', what: 'It stops nothing.' },
  weakened: { old: 'bad(name)', new: 'bad(name) && name.length < 9', what: 'Long names pass.' },
};
const held = { state: 'held', tries: 50, seconds: 15, told: 'HOLDS 50' };
const broken = { state: 'broken', input: '"../x"', told: 'BROKEN "../x"' };
const error = { state: 'error', told: 'TypeError' };

const next = (list) => (list.length > 1 ? list.shift() : list[0]);

const mended = (attack) => ({ cause: 'attack', attack, mistake: `${attack} was wrong` });

function stage({ real = [held], removed = broken, weakened = broken, repairs = [], sabotages = [SABOTAGES] } = {}) {
  const seen = { runs: [], phases: [], refused: [], repairs: [] };
  return {
    seen,
    before: BEFORE,
    applyEdits,
    phase: (name) => seen.phases.push(name),
    run: async (attack, text = null) => {
      seen.runs.push([attack, text]);
      if (text === null) {
        return next(real);
      }
      return text.includes('false') ? removed : weakened;
    },
    repair: async (given) => {
      seen.repairs.push(given);
      return next(repairs);
    },
    sabotage: async ({ refused }) => {
      seen.refused.push(refused);
      return next(sabotages);
    },
  };
}

test('an attack counts when it holds on the real code and breaks without the guard and with a weaker one', async () => {
  const given = stage();
  const { result, sabotages } = await checkAttack({ attack: 'A', ...given });
  assert.deepEqual(result, { state: 'held', tries: 50, seconds: 15 });
  assert.deepEqual(sabotages, SABOTAGES);
  assert.deepEqual(given.seen.phases, ['real', 'sabotage', 'removed', 'weakened']);
  assert.deepEqual(
    given.seen.runs.map(([, text]) => text),
    [null, BEFORE.replace('bad(name)', 'false'), BEFORE.replace('bad(name)', 'bad(name) && name.length < 9')],
  );
});

test('an attack that misses the removed or the weakened guard is too weak, whatever it tried', async () => {
  const removed = await checkAttack({ attack: 'A', ...stage({ removed: held }) });
  assert.deepEqual(removed.result, { state: 'weak', tries: 50, seconds: 15, missed: 'removed' });
  const weakened = await checkAttack({ attack: 'A', ...stage({ weakened: held }) });
  assert.deepEqual(weakened.result, { state: 'weak', tries: 50, seconds: 15, missed: 'weakened' });
});

test('a wrong attack is mended twice at most, and whoever mends it never sees the sabotages', async () => {
  const given = stage({ real: [error, broken, held], repairs: [mended('B'), mended('C')] });
  const { result, attack, mends } = await checkAttack({ attack: 'A', ...given });
  assert.deepEqual([result.state, attack], ['held', 'C']);
  assert.deepEqual(
    mends.map((one) => one.broke),
    [false, true],
  );
  assert.deepEqual(Object.keys(given.seen.repairs[0]), ['attack', 'told']);
  const never = stage({ real: [error], repairs: [mended('B'), mended('C'), mended('D')] });
  const lost = await checkAttack({ attack: 'A', ...never });
  assert.deepEqual([lost.result.state, lost.mends.length, never.seen.runs.length], ['failed', 2, 3]);
});

test('a break on the real code is a hole when the reader says so, and no sabotage is asked for', async () => {
  const hole = { cause: 'guard', title: 'A dotted name gets out' };
  const given = stage({ real: [broken], repairs: [hole] });
  const { result } = await checkAttack({ attack: 'A', ...given });
  assert.deepEqual(result, { state: 'broken', input: '"../x"', hole });
  assert.deepEqual(given.seen.refused, []);
  const only = await checkAttack({ attack: 'A', ...stage({ real: [error], repairs: [hole] }) });
  assert.equal(only.result.state, 'failed');
});

test('a sabotage that cannot be used is asked for once more, and without one the attack does not count', async () => {
  const twice = { ...SABOTAGES, removed: { old: 'not there', new: 'x' } };
  const second = stage({ sabotages: [twice, SABOTAGES] });
  assert.equal((await checkAttack({ attack: 'A', ...second })).result.state, 'held');
  assert.match(second.seen.refused[1], /is not in the file/u);
  const never = await checkAttack({ attack: 'A', ...stage({ sabotages: [twice] }) });
  assert.equal(never.result.state, 'unchecked');
  const stops = await checkAttack({ attack: 'A', ...stage({ removed: error }) });
  assert.deepEqual([stops.result.state, stops.sabotages], ['unchecked', null]);
  const same = { ...SABOTAGES, weakened: { old: 'bad(name)', new: 'bad(name)' } };
  assert.equal((await checkAttack({ attack: 'A', ...stage({ sabotages: [same] }) })).result.state, 'unchecked');
});

test('it runs again with the old sabotages and no agent', async () => {
  const { run, before, seen } = stage();
  const given = { attack: 'A', sabotages: SABOTAGES, run, before, applyEdits };
  assert.equal((await checkAttack(given)).result.state, 'held');
  assert.equal(seen.runs.length, 3);
  const changed = await checkAttack({ ...given, before: 'other code' });
  assert.equal(changed.result.state, 'unchecked');
  const again = await checkAttack({ ...given, run: async () => broken });
  assert.deepEqual(again.result, { state: 'broken', input: '"../x"' });
});

test('an attack that needs another program waits for the owner', async () => {
  const given = stage({ real: [{ ...error, needs: 'programs' }] });
  assert.equal((await checkAttack({ attack: 'A', ...given })).result.state, 'asks');
  assert.equal(given.seen.repairs.length, 0);
});
