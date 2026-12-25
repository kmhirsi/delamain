import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { CATEGORIES, PLACE_IDS, absentOf, mapOf, placeOfHash, sourcesOf, wordsOf } from './places.mjs';

const act = (step, view, label, area, effect = {}) => ({
  kind: 'pointer',
  control: { key: label, label, area },
  label,
  step,
  view,
  effect: { route: null, opened: [], closed: [], ...effect },
});

const journey = {
  id: 'demo',
  story: 'A demo',
  about: 'What a demo is.',
  category: 'build',
  size: { width: 1600, height: 1000 },
  steps: [
    { id: 'start', action: 'The owner opens the Map', caption: 'The Map.', shot: 'start.png' },
    { id: 'plan', action: 'presses New feature', caption: 'Plan.', shot: 'plan.png' },
    { id: 'back', action: 'goes back', caption: 'The Map again.', shot: 'back.png' },
  ],
  uses: {
    acts: [
      act('plan', 'map', 'New feature', 'shell', { route: { from: '#map', to: '#plan' } }),
      act('plan', 'plan', 'Title, of a quick ticket', 'plan'),
      act('back', 'plan', 'Open the map', 'plan', { route: { from: '#plan', to: '#map' } }),
    ],
    hashes: [
      { hash: '#map', step: 'start' },
      { hash: '#plan', step: 'plan' },
      { hash: '#map', step: 'back' },
    ],
  },
};

const coverage = [
  { area: 'Map view', place: 'map', features: [{ feature: 'The graph', at: 'demo/start' }] },
  { area: 'Shell', features: [{ feature: 'New feature button', at: 'demo/plan' }] },
];

test('the place of an address is its view; a plan session and the docs reader are places of their own', () => {
  assert.equal(placeOfHash('#feature/12?sel=3'), 'feature');
  assert.equal(placeOfHash('#plan'), 'plan');
  assert.equal(placeOfHash('#plan/s1'), 'session');
  assert.equal(placeOfHash('#health/docs/SPEC.md'), 'docs');
  assert.equal(placeOfHash(''), 'map');
  assert.equal(placeOfHash(null), 'map');
});

test('the words of a control stop at its first comma and leave the key of the command box out', () => {
  assert.equal(wordsOf('Title, of a quick ticket'), 'Title');
  assert.equal(wordsOf('Go to a ticket or run a command Ctrl K'), 'Go to a ticket or run a command');
  assert.ok(wordsOf('a'.repeat(80)).length <= 32);
});

test('a map has the places a story went through, and a way for each change of place', () => {
  const map = mapOf({ journeys: [journey], coverage });
  assert.deepEqual(map.places.map((place) => place.id).toSorted(), ['map', 'plan']);
  assert.deepEqual(map.edges.map((edge) => edge.key).toSorted(), ['map>plan', 'plan>map']);
  const [story] = map.stories;
  assert.equal(story.category, 'build');
  assert.deepEqual(
    story.steps.map((step) => [step.id, step.place, step.hops]),
    [
      ['start', 'map', []],
      ['plan', 'plan', ['map>plan']],
      ['back', 'map', ['plan>map']],
    ],
  );
});

test('a way of a control of the shell is a shell way; the loop back is not', () => {
  const { edges } = mapOf({ journeys: [journey], coverage });
  const out = edges.find((edge) => edge.key === 'map>plan');
  assert.equal(out.shell, true);
  assert.deepEqual(out.uses, [{ story: 'demo', step: 'plan', label: 'New feature', shell: true }]);
  assert.equal(edges.find((edge) => edge.key === 'plan>map').shell, false);
});

test('a place has the features of its part of the coverage map; a part with no place is of the shell', () => {
  const map = mapOf({ journeys: [journey], coverage });
  assert.deepEqual(
    map.places.find((place) => place.id === 'map').features.map((item) => item.feature),
    ['The graph'],
  );
  assert.deepEqual(
    map.shell.map((part) => part.area),
    ['Shell'],
  );
});

test('a place lists what a story did in it and did not leave it, each once', () => {
  const twice = { ...journey, uses: { ...journey.uses, acts: [...journey.uses.acts, journey.uses.acts[1]] } };
  const plan = mapOf({ journeys: [twice], coverage }).places.find((place) => place.id === 'plan');
  assert.deepEqual(plan.actions, ['Title']);
});

test('the map carries the categories that have a story, in their order', () => {
  const around = { ...journey, id: 'other', category: 'around' };
  const { categories } = mapOf({ journeys: [around, journey], coverage });
  assert.deepEqual(
    categories.map((category) => category.id),
    ['build', 'around'],
  );
  assert.equal(new Set(CATEGORIES.map((category) => category.id)).size, CATEGORIES.length);
  assert.ok(CATEGORIES.every((category) => category.id && category.name));
});

test('a place has a spot for each control on its shot that a story used from it, with where it leads', () => {
  const box = { x: 0.9, y: 0.01, w: 0.08, h: 0.03 };
  const on = (key, label, area) => ({ key, label, area, box });
  const steps = journey.steps.map((step) =>
    step.id === 'start'
      ? { ...step, controls: [on('New feature', 'New feature', 'shell'), on('Refresh', 'Refresh', 'shell')] }
      : { ...step, controls: [on('Title, of a quick ticket', 'Title', 'plan')] },
  );
  const map = mapOf({ journeys: [{ ...journey, steps }], coverage });
  const start = map.places.find((place) => place.id === 'map');
  assert.deepEqual(start.size, journey.size);
  assert.deepEqual(start.spots, [
    { box, label: 'New feature', shell: true, to: 'plan', way: 'map>plan', story: 'demo', step: 'plan' },
  ]);
  assert.deepEqual(start.gaps, [{ box, label: 'Refresh', shell: true }]);
  assert.equal(start.controls, 2);
  assert.deepEqual(map.places.find((place) => place.id === 'plan').spots, [
    { box, label: 'Title', shell: false, to: null, way: null, story: 'demo', step: 'plan' },
  ]);
});

test('a control of the shell is a spot on every shot that has it, with no step of its own', () => {
  const box = { x: 0.9, y: 0.01, w: 0.08, h: 0.03 };
  const bar = { key: 'New feature', label: 'New feature', area: 'shell', box };
  const steps = journey.steps.map((step) => ({ ...step, controls: [bar] }));
  const other = {
    ...journey,
    id: 'other',
    steps: [
      { id: 'inbox', action: 'The owner opens the Inbox', caption: 'The Inbox.', shot: 'inbox.png', controls: [bar] },
    ],
    uses: { acts: [], hashes: [{ hash: '#inbox', step: 'inbox' }] },
  };
  const { places } = mapOf({ journeys: [{ ...journey, steps }, other], coverage });
  const spots = (id) => places.find((place) => place.id === id).spots;
  assert.deepEqual(spots('inbox'), [
    { box, label: 'New feature', shell: true, to: 'plan', way: null, story: null, step: null },
  ]);
  assert.deepEqual(spots('plan'), [
    { box, label: 'New feature', shell: true, to: null, way: null, story: null, step: null },
  ]);
  assert.equal(spots('map')[0].step, 'plan');
});

test('a capture from before the spots gives places with none', () => {
  const { places } = mapOf({ journeys: [journey], coverage });
  assert.ok(places.every((place) => place.spots.length === 0 && place.gaps.length === 0 && place.controls === 0));
});

test('a step carries the frames of its move, under the folder of its story, and the box of what was pressed', () => {
  const trigger = { x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
  const clip = [
    { file: 'plan/000.jpg', at: 0 },
    { file: 'plan/001.jpg', at: 80 },
  ];
  const steps = journey.steps.map((step) => (step.id === 'plan' ? { ...step, trigger, clip } : step));
  const [story] = mapOf({ journeys: [{ ...journey, steps }], coverage }).stories;
  assert.deepEqual(story.steps[1].clip, [
    { file: 'demo/plan/000.jpg', at: 0 },
    { file: 'demo/plan/001.jpg', at: 80 },
  ]);
  assert.deepEqual(story.steps[1].trigger, trigger);
  assert.equal(story.steps[0].clip, null);
  assert.equal(story.steps[0].trigger, null);
});

test('a step says how it went on its target, and one not walked takes no way', () => {
  const phone = {
    id: 'j',
    base: 'variants/web-mobile-dark/j',
    story: 'J',
    category: 'around',
    size: { width: 390, height: 844 },
    steps: [
      { id: 'a', action: 'opens', caption: '', shot: 'a.png' },
      { id: 'b', action: 'clicks the bell', caption: '', none: 'A phone has no bell.' },
      { id: 'c', action: 'goes on', caption: '', shot: 'c.png', failed: 'Timeout' },
      { id: 'd', action: 'ends', caption: '', unreached: true },
    ],
    uses: {
      acts: [{ step: 'b', kind: 'click', label: 'Bell', effect: { route: { to: '#inbox' }, opened: [], closed: [] } }],
      hashes: [{ step: 'a', hash: '#map' }],
    },
  };
  const map = mapOf({ journeys: [phone], coverage });
  const [a, b, c, d] = map.stories[0].steps;
  assert.deepEqual([a.state, b.state, c.state, d.state], ['walked', 'none', 'failed', 'unreached']);
  assert.equal(b.why, 'A phone has no bell.');
  assert.equal(c.why, 'Timeout');
  assert.equal(a.shot, 'variants/web-mobile-dark/j/a.png');
  assert.equal(b.shot, null);
  assert.deepEqual(b.hops, []);
  assert.deepEqual(
    map.places.map((place) => place.id),
    ['map'],
  );
  assert.equal(map.stories[0].base, 'variants/web-mobile-dark/j');
});

test('a map has, as absent, the places and the ways of the reference that it does not reach', () => {
  const size = { width: 390, height: 844 };
  const map = {
    places: [{ id: 'map', name: 'Map', kind: 'view', size }],
    edges: [],
    stories: [],
  };
  const reference = {
    places: [
      { id: 'map', name: 'Map', kind: 'view', size: { width: 1280, height: 800 } },
      { id: 'tray', name: 'Inbox tray', kind: 'panel', features: [], shot: 'answer/tray.png' },
    ],
    edges: [{ key: 'map>tray', from: 'map', to: 'tray', uses: [], shell: true }],
  };
  const full = absentOf(map, reference);
  assert.deepEqual(full.absent, { places: 1, ways: 1 });
  const tray = full.places.find((place) => place.id === 'tray');
  assert.equal(tray.absent, true);
  assert.equal(tray.shot, null);
  assert.deepEqual(tray.size, size);
  assert.equal(full.edges[0].absent, true);
  assert.equal(reference.edges[0].absent, undefined);
  assert.deepEqual(absentOf(reference, reference).absent, { places: 0, ways: 0 });
});

test('a step can name its place: a tab of a screen is a place of its own, with a way in from where it was', () => {
  const named = {
    ...journey,
    steps: [
      ...journey.steps,
      {
        id: 'tab',
        action: 'opens the Timeline',
        caption: 'The Timeline.',
        shot: 'tab.png',
        place: { id: 'tl', name: 'Timeline', in: 'map' },
      },
      { id: 'read', action: 'reads it', caption: 'Still there.', shot: 'read.png' },
    ],
    uses: {
      ...journey.uses,
      acts: [...journey.uses.acts, act('tab', 'map', 'Timeline', 'map')],
      hashes: [...journey.uses.hashes, { hash: '#map', step: 'tab' }],
    },
  };
  const map = mapOf({ journeys: [named], coverage: [] });
  const tab = map.places.find((place) => place.id === 'tl');
  assert.deepEqual(
    { name: tab.name, kind: tab.kind, in: tab.in, shot: tab.shot },
    {
      name: 'Timeline',
      kind: 'tab',
      in: 'map',
      shot: 'demo/tab.png',
    },
  );
  const steps = map.stories[0].steps;
  assert.equal(steps.at(-2).place, 'tl');
  assert.deepEqual(steps.at(-2).hops, ['map>tl']);
  assert.equal(steps.at(-1).place, 'tl');
  assert.deepEqual(steps.at(-1).hops, []);
  assert.equal(map.edges.find((edge) => edge.key === 'map>tl').uses[0].label, 'Timeline');
});

test('a way that no control of the shot of its place takes starts where its step pressed', () => {
  const trigger = { x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
  const steps = journey.steps.map((step) => (step.id === 'plan' ? { ...step, trigger } : step));
  const map = mapOf({ journeys: [{ ...journey, steps }], coverage });
  const way = map.edges.find((edge) => edge.to === 'plan');
  const spot = map.places.find((place) => place.id === way.from).spots.find((one) => one.way === way.key);
  assert.deepEqual(spot.box, trigger);
  assert.equal(spot.to, 'plan');
  assert.equal(spot.story, journey.id);
});

test('each place has the folders of its code, and each folder is in webui/v2', () => {
  const v2 = path.join(import.meta.dirname, '..', 'webui', 'v2');
  for (const id of PLACE_IDS) {
    const folders = sourcesOf({ id });
    assert.ok(folders.length > 0, `${id} has no folder`);
    for (const folder of folders) assert.ok(existsSync(path.join(v2, folder)), `${id}: no ${folder}`);
  }
  assert.deepEqual(sourcesOf({ id: 'plan' }), ['views/plan/']);
  assert.deepEqual(sourcesOf({ id: 'command' }), ['shell/']);
});

test('Remote control has its view, its question, the Delamain sheet and the file viewer as places', () => {
  const known = Object.fromEntries(
    mapOf({
      journeys: [
        {
          ...journey,
          uses: {
            acts: [
              act('start', 'map', 'Delamain', 'shell', { opened: ['dialog.here-sheet "Where you are"'] }),
              act('plan', 'map', 'Remote control', 'here-sheet', {
                route: { from: '#map', to: '#remote' },
                closed: ['dialog.here-sheet "Where you are"'],
              }),
              act('plan', 'remote', 'Remote control', 'remote', { opened: ['dialog.ask.remote-ask "Turn off"'] }),
              act('back', 'remote', 'Open', 'remote', {
                opened: ['dialog.fv "settings.js"'],
                closed: ['dialog.ask.remote-ask "Turn off"'],
              }),
            ],
            hashes: [{ hash: '#map', step: 'start' }],
          },
        },
      ],
      coverage: [],
    }).places.map((place) => [place.id, [place.name, place.kind]]),
  );
  assert.deepEqual(known.sheet, ['Delamain sheet', 'panel']);
  assert.deepEqual(known.remote, ['Remote control', 'view']);
  assert.deepEqual(known.turnoff, ['Turn off Remote control?', 'dialog']);
  assert.deepEqual(known.file, ['File viewer', 'dialog']);
});

test('one press into a named place is one way, and a press out of it starts there', () => {
  const steps = [
    { id: 'start', action: 'opens the sheet', caption: '', shot: 'a.png' },
    {
      id: 'plan',
      action: 'presses the repo',
      caption: '',
      shot: 'b.png',
      place: { id: 'repos', name: 'Repo menu', in: 'map' },
    },
    { id: 'back', action: 'opens a file', caption: '', shot: 'c.png' },
  ];
  const uses = {
    acts: [
      act('start', 'map', 'Delamain', 'shell', { opened: ['dialog.here-sheet "Where you are"'] }),
      act('plan', 'map', 'Repo', 'here-sheet', { closed: ['dialog.here-sheet "Where you are"'] }),
      act('back', 'map', 'Open', 'repo-menu', { opened: ['dialog.fv "settings.js"'] }),
    ],
    hashes: [{ hash: '#map', step: 'start' }],
  };
  const map = mapOf({ journeys: [{ ...journey, steps, uses }], coverage: [] });
  assert.deepEqual(
    map.edges.map((edge) => edge.key),
    ['map>sheet', 'sheet>repos', 'repos>file'],
  );
});

test('a place that a step names has the folders of the place it is in, and an unknown one has none', () => {
  assert.deepEqual(sourcesOf({ id: 'plan-take', name: 'A take', kind: 'panel', in: 'plan' }), ['views/plan/']);
  assert.deepEqual(sourcesOf({ id: 'nowhere' }), []);
  assert.deepEqual(sourcesOf({ id: 'loop', in: 'loop' }), []);
});

test('a step the screen cannot do is a divergence, with what hid it; the steps after it say what they are behind', () => {
  const stuck = {
    ...journey,
    steps: [
      journey.steps[0],
      {
        ...journey.steps[1],
        diverged: { kind: 'hidden', selector: '#bell', by: '.titlebar', media: '(width < 900px)', why: 'Hidden.' },
      },
      { ...journey.steps[2], unreached: true, behind: 'plan' },
    ],
  };
  const [first, second, third] = mapOf({ journeys: [stuck], coverage }).stories[0].steps;
  assert.equal(first.state, 'walked');
  assert.equal(second.state, 'diverged');
  assert.equal(second.why, 'Hidden.');
  assert.deepEqual(second.diverged, {
    kind: 'hidden',
    label: null,
    selector: '#bell',
    by: '.titlebar',
    media: '(width < 900px)',
  });
  assert.equal(third.state, 'unreached');
  assert.equal(third.behind, 'plan');
});
