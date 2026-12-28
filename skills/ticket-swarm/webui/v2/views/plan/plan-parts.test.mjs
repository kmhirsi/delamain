import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../agents/agent-test-dom.mjs';

const { countWords, markOfFigure, marksKnown, partsIn, sidesOf, versionSides, whereWords } =
  await import('./plan-parts.mjs');

const drawn = (screen, uses) => ({ screen, versions: [{ version: 1, uses }] });
const session = (mockups = []) => ({
  impact: {
    components: [
      { name: 'Machine row', change: 'new', note: 'one shape for each machine' },
      { name: 'Switch', change: 'extend' },
      { name: 'Banner', change: 'reused' },
    ],
  },
  screens: [
    { id: 'on', title: 'All on' },
    { id: 'off', title: 'This PC off' },
    { id: 'switch', title: 'Switch component', component: 'Switch', exists: true },
  ],
  mockups,
});

test('partsIn: a row for each new or extended component with its drawing, and the used ones apart', () => {
  const { changed, same } = partsIn(session());
  assert.deepEqual(
    changed.map(({ name, change, drawing }) => [name, change, drawing?.id ?? null]),
    [
      ['Machine row', 'new', null],
      ['Switch', 'extend', 'switch'],
    ],
  );
  assert.deepEqual(
    same.map(({ name }) => name),
    ['Banner'],
  );
});

test('partsIn: a drawing that changes a component the plan calls unchanged moves it to the changes, and says so', () => {
  const uses = [
    { name: 'banner', change: 'changed' },
    { name: 'Stepper', change: 'new' },
    { name: 'Orb', change: 'same' },
    { name: 'Switch', change: 'changed' },
  ];
  const { changed, same } = partsIn(session([drawn('on', uses)]));
  const odd = Object.fromEntries(changed.map((one) => [one.name, one.odd]));
  assert.equal(odd.Banner, 'The plan says it stays as it is, but a drawing changes it: All on.');
  assert.equal(odd.Stepper, 'The plan does not name it, but a drawing changes it: All on.');
  assert.equal(odd.Switch, null);
  assert.deepEqual(
    same.map(({ name }) => name),
    ['Orb'],
  );
  assert.deepEqual(
    changed.find(({ name }) => name === 'Switch').on.map(({ id }) => id),
    ['on'],
  );
});

test('whereWords: nothing when no drawing is marked, and the older drawings are named as silent', () => {
  const old = session([drawn('on'), drawn('off')]);
  assert.deepEqual(marksKnown(old), { drawn: 2, marked: 0 });
  assert.equal(whereWords(partsIn(old).changed[1], marksKnown(old)), null);
  const mixed = session([drawn('on', [{ name: 'Switch', change: 'changed' }]), drawn('off')]);
  const known = marksKnown(mixed);
  assert.deepEqual(whereWords(partsIn(mixed).changed[1], known), {
    lead: 'On 1 screen:',
    older: '1 older drawing does not say.',
  });
  assert.equal(whereWords(partsIn(mixed).changed[0], known).lead, 'On no marked drawing.');
});

test('markOfFigure: its own mark, else what the drawing says in words, else unknown and never unchanged', () => {
  assert.equal(markOfFigure({ said: 'changed' }), 'changed');
  assert.equal(markOfFigure({ heading: 'Today' }), 'same');
  assert.equal(markOfFigure({ heading: 'New, beside a machine' }), 'new');
  assert.equal(markOfFigure({ words: ['New'] }), 'new');
  assert.equal(markOfFigure({}, true), 'new');
  assert.equal(markOfFigure({ heading: 'States' }), null);
});

test('sidesOf: a changed state stands beside the same state today; a state with no mark is loose', () => {
  const states = [
    { title: 'Off, today', state: 'off', change: 'today' },
    { title: 'Off', state: 'off', change: 'changed' },
    { title: 'Finishing', state: '', change: 'new' },
    { title: 'Old', state: '', change: 'removed' },
    { title: 'On', state: '', change: 'same' },
    { title: 'Large', state: '', change: null },
  ];
  const sides = sidesOf(states);
  assert.deepEqual(
    sides.pairs.map(({ title, today, next }) => [title, today?.title ?? null, next?.title ?? null]),
    [
      ['Off', 'Off, today', 'Off'],
      ['Finishing', null, 'Finishing'],
      ['Old', 'Old', null],
    ],
  );
  assert.equal(countWords(sides), '1 new · 1 changed · 1 removed · 1 as today · 1 not marked');
});

const sheet = (style, ...states) => ({ style, states });

test('versionSides: a state is the same only when its picture and the styles did not move', () => {
  const on = { title: 'On', markup: '<i>on</i>', change: 'same' };
  const off = { title: 'Off', markup: '<i>off</i>', change: 'same' };
  const was = sheet('a', on, off);
  const now = sheet('a', { ...on, change: 'new' }, { ...off, markup: '<i>no</i>' }, { ...off, change: 'today' });
  const sides = versionSides(was, now);
  assert.equal(countWords(sides), '1 changed · 1 as today');
  assert.equal(versionSides(was, sheet('b', on, off)).same.length, 0);
  assert.equal(versionSides(was, sheet('a', on)).pairs[0].change, 'removed');
});

test('partsIn: a component named for two targets is one row, with the stronger change', () => {
  const impact = {
    components: [
      { name: 'Switch', change: 'extend', note: 'On the PC.' },
      { name: 'Switch', change: 'reused' },
    ],
  };
  const { changed, same } = partsIn({ impact, screens: [] });
  assert.deepEqual([changed.map(({ name, change }) => [name, change]), same], [[['Switch', 'extend']], []]);
});
