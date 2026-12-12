import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chipsOf, loadOf, loadsOf, saidOf, speedOf, stateOf, timeOf, waysOf, BUDGET } from './design-perf.mjs';

const box = { x: 0.1, y: 0.1, w: 0.1, h: 0.05 };
const MAP = {
  places: [
    {
      id: 'map',
      kind: 'view',
      spots: [{ label: 'Inbox', shell: true, box }],
      gaps: [{ label: 'Use backup for #12', shell: false, box }],
    },
    { id: 'codebase', kind: 'view', spots: [], gaps: [] },
    { id: 'tray', kind: 'panel', spots: [{ label: 'Deny', shell: false, box }], gaps: [] },
    { id: 'docs', kind: 'view', spots: [], gaps: [] },
  ],
};
const problem = (view, zone, label, state, more = {}) => ({
  view,
  zone,
  label,
  via: null,
  state,
  ms: null,
  request: null,
  ...more,
});
const LOAD = {
  views: {
    map: { readyMs: 135, pressed: 175, instant: 142 },
    codebase: { readyMs: 341 },
    'health/docs': { readyMs: 1200 },
  },
  problems: [
    problem('map', 'view', 'Use backup for #0', 'silent', { request: 'POST /action 504ms' }),
    problem('map', 'shell', 'Deny', 'silent'),
    problem('map', 'shell', 'Deny', 'silent'),
    problem('map', 'shell', 'Inbox', 'slow', { ms: 241 }),
    problem('map', 'inspector', 'Start orchestrator', 'waits', { ms: 505 }),
  ],
  frames: [
    { gesture: 'drag, fitted', scale: '30%', paintMs: 15.6 },
    { gesture: 'zoom in', scale: '370%', paintMs: 66.2 },
  ],
};

test('a number is ok, slow or too slow against its budget', () => {
  assert.equal(stateOf(135, BUDGET.ready), 'ok');
  assert.equal(stateOf(437, BUDGET.ready), 'warn');
  assert.equal(stateOf(1200, BUDGET.ready), 'bad');
});

test('the load is the one the address names, or the first there is', () => {
  const perf = { loads: { large: {}, demo: {}, night: {} } };
  assert.deepEqual(loadsOf(perf), { have: ['demo', 'large', 'night'], names: ['demo', 'large', 'busy', 'night'] });
  assert.equal(loadOf({ load: 'large' }, perf), 'large');
  assert.equal(loadOf({ load: 'busy' }, perf), 'demo');
  assert.equal(loadOf({}, null), null);
});

test('a place has when its view was ready, and the Codebase its slowest paint', () => {
  const speed = speedOf(MAP, LOAD);
  assert.deepEqual(speed.get('map').ready, { ms: 135, state: 'ok' });
  assert.deepEqual(speed.get('docs').ready, { ms: 1200, state: 'bad' });
  assert.equal(speed.get('tray').ready, null);
  assert.deepEqual(speed.get('codebase').paint, { ms: 66.2, state: 'bad', gesture: 'zoom in', scale: '370%' });
  assert.equal(speed.get('codebase').worst, 'bad');
  assert.equal(speedOf(MAP, null).size, 0);
});

test('a press is of its view, or of the panel whose shot has its control, with the box of the control', () => {
  const speed = speedOf(MAP, LOAD);
  const map = speed.get('map');
  // The label of the press has its number as 0; the bar of every view owns no press.
  assert.deepEqual(
    map.problems.map((p) => [p.label, p.state, p.count, Boolean(p.box)]),
    [
      ['Use backup for #0', 'silent', 1, true],
      ['Inbox', 'slow', 1, false],
      ['Start orchestrator', 'waits', 1, false],
    ],
  );
  assert.deepEqual(map.counts, { silent: 1, slow: 1, waits: 1 });
  assert.equal(map.worst, 'bad');
  assert.deepEqual(
    speed.get('tray').problems.map((p) => [p.label, p.count, p.box]),
    [['Deny', 2, box]],
  );
  assert.equal(speed.get('tray').worst, 'bad');
});

test('the chips and the words of a press', () => {
  const speed = speedOf(MAP, LOAD);
  assert.deepEqual(chipsOf(speed.get('map')), [
    { text: 'ready 135 ms', state: 'ok' },
    { text: '1 silent', state: 'bad' },
    { text: '1 waits', state: 'warn' },
    { text: '1 slow', state: 'warn' },
  ]);
  assert.deepEqual(
    chipsOf(speed.get('codebase')).map((c) => c.text),
    ['ready 341 ms', '66 ms a paint'],
  );
  assert.equal(saidOf(speed.get('map').problems[0]), 'request 504 ms, nothing on screen');
  assert.equal(saidOf(speed.get('map').problems[1]), 'first change at 241 ms');
});

test('a way has the time of the press that takes it, the slowest of its uses, or of one story', () => {
  const map = {
    places: [
      { id: 'map', kind: 'view' },
      { id: 'tray', kind: 'panel', in: 'map' },
      { id: 'feature', kind: 'view' },
    ],
    edges: [
      {
        key: 'map>feature',
        from: 'map',
        to: 'feature',
        uses: [
          { story: 'a', label: '#12 Dark mode' },
          { story: 'b', label: 'Open the board' },
        ],
      },
      { key: 'tray>map', from: 'tray', to: 'map', uses: [{ story: 'a', label: 'Esc' }] },
    ],
  };
  const load = {
    presses: [
      { view: 'map', zone: 'view', label: '#14 Dark mode', ms: 40, state: 'ok' },
      { view: 'map', zone: 'view', label: 'Open the board', ms: 180, state: 'ok' },
    ],
  };
  const all = waysOf(map, load);
  // The label of a ticket card is alike whatever its number: the slowest of the two presses is the time.
  assert.deepEqual(all.get('map>feature'), { ms: 180, state: 'warn', label: 'Open the board' });
  assert.equal(waysOf(map, load, 'a').get('map>feature').ms, 40);
  // A key has no press of the benchmark.
  assert.equal(all.has('tray>map'), false);
  assert.equal(timeOf({ ms: 40.4 }), '40 ms');
  assert.equal(timeOf({ ms: null }), 'no change');
});
