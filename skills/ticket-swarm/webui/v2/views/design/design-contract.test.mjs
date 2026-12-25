import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../agents/agent-test-dom.mjs';
import { contractItems } from '../contract/contract-items.mjs';
import { appliesTo, contractOn, onWords, reachWords, wayWords } from './design-contract.mjs';
import { MAP } from './design-map.fixture.mjs';

const SMALL = {
  ...MAP,
  places: MAP.places.filter(({ id }) => id !== 'ticket'),
  edges: MAP.edges.filter(({ to }) => to !== 'ticket'),
};
const DATA = {
  kinds: [
    { id: 'web-pc', name: 'PC web', target: true },
    { id: 'web-mobile', name: 'Mobile web', target: true },
  ],
  schemes: ['dark', 'light'],
  maps: { 'web-pc-dark': MAP, 'web-mobile-dark': SMALL },
};
const IMPACT = {
  places: [
    { id: 'plan', change: 'edit', note: 'A new box. It holds the idea.' },
    { id: 'ticket', change: 'extend', on: ['web-pc'] },
    { id: 'map', change: 'modify', on: ['web-mobile'] },
    { id: 'phones', change: 'new', name: 'Phones' },
    { id: 'nowhere', change: 'modify', name: 'Nowhere' },
  ],
  ways: [
    { from: 'plan', to: 'phones', change: 'new', label: 'Opens it' },
    { from: 'ticket', to: 'plan', change: 'remove' },
  ],
  screens: [{ id: 'phones', title: 'Phones page', place: 'phones' }],
};

const on = (variant, change = (items) => items, impact = IMPACT) =>
  contractOn({ data: DATA, variant, impact, items: change(contractItems(impact).story) });

const whyOf = ({ items }, key) => items.find((one) => one.key === key).why;

test('the contract is drawn on the captured map: changed and new places, ways and mockups', () => {
  const { map, places, ways, screens, ids } = on('web-pc-dark');
  assert.equal(map.places.length, MAP.places.length + 1);
  assert.deepEqual(
    [...places].map(([id, mark]) => [id, mark.change, mark.tone, mark.word]),
    [
      ['plan', 'modify', 'amber', 'Changed'],
      ['ticket', 'extend', 'blue', 'Extended'],
      ['phones', 'new', 'green', 'New'],
    ],
  );
  assert.equal(wayWords(ways.get('plan>phones')), '+ Opens it');
  assert.deepEqual([...screens], [['phones', ['Phones page']]]);
  assert.deepEqual(ids.toSorted(), ['phones', 'plan', 'ticket']);
});

test('what the map cannot show stays in the list, with why and where it is', () => {
  const pc = on('web-pc-dark');
  assert.equal(pc.items.length, 7);
  assert.equal(whyOf(pc, 'place:nowhere'), 'Not on the map');
  assert.equal(whyOf(pc, 'way:ticket>plan'), 'The map has no such way');
  assert.equal(whyOf(pc, 'place:plan'), null);
  const phone = on('web-mobile-dark', (items) => items.map((one) => Object.assign(one, { on: [] })));
  assert.equal(whyOf(phone, 'place:ticket'), 'Not on the map. It is on PC web, dark');
});

test('a change for one target is a mark only there, and says so everywhere', () => {
  const pc = on('web-pc-dark');
  const phone = on('web-mobile-dark');
  assert.equal(pc.places.has('map'), false);
  assert.equal(whyOf(pc, 'place:map'), 'Only on Mobile web');
  assert.equal(phone.places.get('map').only, 'Only on Mobile web');
  assert.equal(whyOf(phone, 'place:map'), null);
  assert.equal(appliesTo(['light'], 'web-pc-dark'), false);
  assert.equal(appliesTo(['web-pc-dark'], 'web-pc-dark'), true);
  assert.equal(onWords(DATA, ['light', 'web-mobile-dark']), 'Only on the light scheme and Mobile web, dark');
});

const tone = (state) => {
  const { places, ways } = on('web-pc-dark', (items) => items.map((one) => Object.assign(one, { state })));
  return [places.get('plan').tone, wayWords(ways.get('plan>phones'))];
};

test('a mark takes the colour of its state, and one that waits stays as planned', () => {
  assert.deepEqual(tone('respected'), ['green', '✓ + Opens it']);
  assert.deepEqual(tone('missing'), ['red', '! + Opens it']);
  assert.deepEqual(tone('off'), ['amber', '! + Opens it']);
  assert.deepEqual(tone('waiting'), ['amber', '+ Opens it']);
});

test('a new place that the map has by now is marked on it, not lost, and the reason of the host is kept', () => {
  const impact = {
    places: [
      { id: 'plan', change: 'new' },
      { id: 'gone', change: 'modify' },
    ],
    ways: [],
  };
  const { map, places, items } = on(
    'web-pc-dark',
    (own) => own.map((one) => Object.assign(one, { why: 'Changed since' })),
    impact,
  );
  assert.equal(map.places.length, MAP.places.length);
  assert.equal(places.get('plan').change, 'new');
  assert.deepEqual(
    items.map(({ why }) => why),
    ['Changed since', 'Changed since. Not on the map'],
  );
});

test('it says how many changes each captured screen loses, and counts a scoped change only on its own', () => {
  const small = {
    places: [
      { id: 'ticket', change: 'extend' },
      { id: 'plan', change: 'edit' },
    ],
  };
  const scoped = { places: [{ id: 'ticket', change: 'extend', on: ['web-pc'] }] };
  assert.deepEqual(on('web-pc-dark', undefined, small).reach, { lost: true, text: 'Not on Mobile web (1).' });
  assert.deepEqual(on('web-mobile-dark', undefined, small).reach, {
    lost: true,
    text: '1 change not on Mobile web, dark.',
  });
  assert.deepEqual(on('web-mobile-dark', undefined, scoped).reach, {
    lost: false,
    text: 'Every change is on all 2 screens.',
  });
});

const screen = (key, target, scheme, lost) => ({ key, target, name: `${target}, ${scheme}`, lost });

test('screens of a target that lose the same are one, and one captured screen has nothing to compare', () => {
  const reach = [
    screen('a-dark', 'PC web', 'dark', 2),
    screen('a-light', 'PC web', 'light', 0),
    screen('b-dark', 'Mobile web', 'dark', 1),
    screen('b-light', 'Mobile web', 'light', 1),
  ];
  assert.equal(reachWords(reach, 'a-dark').text, '2 changes not on PC web, dark. Also not on Mobile web (1).');
  assert.equal(
    reachWords(reach, 'b-dark').text,
    '1 change not on Mobile web, dark. Also not on PC web, dark (2), Mobile web (1).',
  );
  assert.equal(reachWords([screen('a-dark', 'PC web', 'dark', 0)], 'a-dark'), null);
});

test('a removed place that is gone is not a loss', () => {
  const gone = { places: [{ id: 'old-page', change: 'remove' }] };
  const { reach } = on('web-pc-dark', (items) => items.map((one) => Object.assign(one, { state: 'respected' })), gone);
  assert.equal(reach.lost, false);
});
