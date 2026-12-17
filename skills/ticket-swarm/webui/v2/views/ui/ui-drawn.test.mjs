import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawnOf, lookOf, withDrawn } from './ui-drawn.mjs';

const low = (fg, count, need = 4.5) => ({
  fg,
  bg: '#0a0c0d',
  ratio: 2.5,
  worst: 2,
  need,
  count,
  samples: ['a'],
  boxes: [],
});

const place = (id, drawn, extra = {}) => ({ id, name: id, shot: `explore/${id}.jpg`, drawn, ...extra });

const walk = {
  maps: {
    'web-pc-dark': {
      places: [
        place('home', { checked: 20, busy: 0, low: [low('#31373a', 3)], overflow: false, canvases: 2 }),
        place('about', {
          checked: 10,
          busy: 0,
          low: [low('#31373a', 2), low('#464a4d', 1)],
          overflow: false,
          canvases: 0,
        }),
      ],
    },
    'web-mobile-light': {
      places: [
        place('home', { checked: 8, busy: 0, low: [], overflow: true, canvases: 0 }),
        place('about', null, { absent: true }),
      ],
    },
  },
};

test('lookOf names a look in words', () => {
  assert.equal(lookOf('web-pc-dark'), 'PC dark');
  assert.equal(lookOf('web-mobile-light'), 'Phone light');
});

test('drawnOf adds up each look and merges colour pairs across places', () => {
  const found = drawnOf(walk);
  assert.equal(found.state, 'fail');
  const [pc, phone] = found.looks;
  assert.equal(pc.checked, 30);
  assert.equal(pc.low, 6);
  assert.equal(pc.worst.id, 'home');
  assert.equal(pc.canvases, 2);
  assert.deepEqual(
    pc.groups.map((one) => [one.fg, one.count, one.places]),
    [
      ['#31373a', 5, ['home', 'about']],
      ['#464a4d', 1, ['about']],
    ],
  );
  assert.equal(phone.places.length, 1);
  assert.deepEqual(phone.overflow, ['home']);
});

test('drawnOf passes a walk with nothing faint and nothing too wide', () => {
  const clean = { maps: { 'web-pc-dark': { places: [place('home', { checked: 4, low: [], overflow: false })] } } };
  assert.equal(drawnOf(clean).state, 'pass');
});

test('drawnOf marks a gap with no walk, and with a walk older than the measurement', () => {
  assert.deepEqual(drawnOf(null), { walked: false, looks: [], state: 'gap' });
  const old = drawnOf({ maps: { 'web-pc-dark': { places: [place('home', undefined)] } } });
  assert.equal(old.walked, true);
  assert.equal(old.state, 'gap');
});

test('withDrawn puts the section after colour, in its group, for the rail', () => {
  const sections = [
    { id: 'tokens', group: 'Foundations', state: 'pass' },
    { id: 'colour', group: 'Foundations', state: 'warn' },
    { id: 'type', group: 'Foundations', state: 'pass' },
  ];
  const out = withDrawn(sections, walk);
  assert.deepEqual(
    out.map((one) => [one.id, one.group, one.state]),
    [
      ['tokens', 'Foundations', 'pass'],
      ['colour', 'Foundations', 'warn'],
      ['drawn', 'Foundations', 'fail'],
      ['type', 'Foundations', 'pass'],
    ],
  );
  assert.equal(withDrawn([{ id: 'type' }], walk).length, 1);
});
