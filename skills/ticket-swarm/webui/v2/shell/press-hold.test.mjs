import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pressHold } from './press-hold.mjs';

const control = { closest: () => ({}) };
const empty = { closest: () => null };

function held() {
  const heard = new Map();
  const timers = new Map();
  let drawn = 0;
  const holds = pressHold(
    () => {
      drawn += 1;
    },
    {
      target: { addEventListener: (name, act) => heard.set(name, act) },
      later: (act, ms) => {
        const id = timers.size + 1;
        timers.set(id, { act, ms });
        return id;
      },
      drop: (id) => timers.delete(id),
    },
  );
  const fire = (name, target) => heard.get(name)({ target });
  const run = (ms) => {
    for (const [id, one] of [...timers].filter(([, { ms: at }]) => at === ms)) {
      timers.delete(id);
      one.act();
    }
  };
  return { holds, fire, run, drawn: () => drawn };
}

test('a redraw during a press waits for the release, and then comes once', () => {
  const page = held();
  assert.equal(page.holds(), false);
  page.fire('pointerdown', control);
  assert.deepEqual([page.holds(), page.holds()], [true, true]);
  page.fire('pointerup', control);
  assert.equal(page.drawn(), 0, 'the click comes first');
  page.run(0);
  assert.equal(page.drawn(), 1);
  assert.equal(page.holds(), false);
});

test('a press held for long, or beside a control, does not stop the page', () => {
  const page = held();
  page.fire('pointerdown', control);
  assert.equal(page.holds(), true);
  page.run(1000);
  assert.deepEqual([page.drawn(), page.holds()], [1, false]);
  page.fire('pointerdown', empty);
  assert.equal(page.holds(), false);
});

test('a press with no redraw in it draws nothing', () => {
  const page = held();
  page.fire('pointerdown', control);
  page.fire('pointerup', control);
  page.run(0);
  assert.equal(page.drawn(), 0);
});
