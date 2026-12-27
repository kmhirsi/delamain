import assert from 'node:assert/strict';
import { test } from 'node:test';
import { followed, lapseOf } from './recipe.mjs';

const WORKING = {
  status: { lead: 'blue' },
  features: [{ n: 1, done: 0 }],
  run: { tickets: [{ n: 2, step: 'build', round: 1, phase: 'building' }] },
  hive: { agents: [{ ticket: 2, role: 'coder', tool: 'Read' }] },
};
const usingTool = (tool) => ({ ...WORKING, hive: { agents: [{ ticket: 2, role: 'coder', tool }] } });

function rawOf(models) {
  const lines = models.map(([t, model], i) => ({ t, kind: 'event', event: 'message', body: String(i), model }));
  return { lines, body: (hash) => Buffer.from(JSON.stringify(models[Number(hash)][1])) };
}

const whole = { name: 'build', from: 0, to: 100, count: 100 };

test('a time-lapse takes each moment in which the work looks different, and names them in order', () => {
  const raw = rawOf([
    [1, WORKING],
    [2, { ...WORKING, usage: 'a number the eye does not follow' }],
    [3, usingTool('Edit')],
    [101, usingTool('Bash')],
  ]);
  assert.deepEqual(
    lapseOf(raw.lines, raw.body, whole).map(({ t, name, lapse }) => [t, name, lapse]),
    [
      [1, 'build-001', true],
      [3, 'build-002', true],
    ],
  );
});

test('a time-lapse leaves out the moments in which nobody works', () => {
  const raw = rawOf([
    [1, { ...WORKING, status: { lead: 'red' } }],
    [2, { ...WORKING, run: { ...WORKING.run, pause: { by: 'you' } } }],
    [3, { ...WORKING, health: { blocking: 1 } }],
    [4, { ...WORKING, run: { tickets: [{ n: 2, phase: 'blocked' }] } }],
    [5, { ...WORKING, hive: { agents: [] } }],
    [6, {}],
    [7, WORKING],
  ]);
  assert.deepEqual(
    lapseOf(raw.lines, raw.body, whole).map(({ t }) => t),
    [7],
  );
});

test('a time-lapse with too many moments keeps the first, the last and an even spread', () => {
  const raw = rawOf(Array.from({ length: 9 }, (_, i) => [i + 1, usingTool(`t${i}`)]));
  assert.deepEqual(
    lapseOf(raw.lines, raw.body, { ...whole, count: 3 }).map(({ t }) => t),
    [1, 5, 9],
  );
});

const namesOf = (raw) => raw.lines.filter(({ kind }) => kind === 'mark').map(({ name }) => name);

test('a recipe with its own scenes replaces the marks of the recording, and an empty one keeps them', () => {
  const lines = [
    { t: 1, kind: 'mark', name: 'recorded' },
    { t: 5, kind: 'answer' },
  ];
  assert.deepEqual(namesOf(followed({ lines }, {})), ['recorded']);
  const own = followed({ lines }, { at: { late: 9, early: 2 } });
  assert.deepEqual(namesOf(own), ['early', 'late']);
  assert.deepEqual(
    own.lines.map(({ t }) => t),
    [2, 5, 9],
  );
});
