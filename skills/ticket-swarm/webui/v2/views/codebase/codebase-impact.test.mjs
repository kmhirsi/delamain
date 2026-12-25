import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agreedMarks,
  fileSays,
  impactAreas,
  impactBounds,
  impactItems,
  impactSpots,
  pickBounds,
  placeImpact,
  rectsOf,
  spotAt,
  touchedParts,
  withPlaces,
} from './codebase-impact.mjs';

const rect = (x, y, width, height) => ({ x, y, width, height });

const world = {
  width: 1000,
  height: 600,
  parts: [
    {
      name: 'Web UI',
      rect: rect(0, 0, 400, 300),
      areas: [
        {
          name: 'Plan',
          rect: rect(10, 40, 380, 200),
          files: [
            { path: 'webui/plan/a.mjs', rect: rect(20, 50, 60, 40) },
            { path: 'webui/plan/b.mjs', rect: rect(90, 50, 60, 40) },
          ],
        },
      ],
      tags: [{ name: 'POST /plan', rect: rect(380, 100, 56, 10) }],
    },
    {
      name: 'Runner',
      rect: rect(500, 0, 400, 300),
      areas: [
        {
          name: 'Loop',
          rect: rect(510, 40, 380, 200),
          files: [{ path: 'runner/loop.mjs', rect: rect(520, 50, 60, 40) }],
        },
      ],
      tags: [],
    },
  ],
};

const flat = (items) => items.flatMap((item) => (item.kind === 'group' ? [item, ...flat(item.items)] : [item]));
const classes = (items) =>
  flat(items)
    .map((item) => item.cls)
    .filter(Boolean);
const tips = (items) =>
  flat(items)
    .filter((item) => item.kind === 'tip')
    .map((item) => item.value);

test('placeImpact: an edited file lands on its box, a new one in its area, an unknown part outside', () => {
  const { placed, outside } = placeImpact(world, {
    files: [
      { path: 'webui/plan/a.mjs', change: 'edit' },
      { path: 'webui/plan/c.mjs', change: 'new', part: 'Web UI', area: 'Plan' },
      { path: 'webui/plan/d.mjs', change: 'new', part: 'Web UI', area: 'Nowhere' },
      { path: 'docs/x.md', change: 'edit', part: null },
    ],
    interfaces: [],
  });
  assert.equal(placed.length, 3);
  assert.equal(placed[0].file.path, 'webui/plan/a.mjs');
  assert.equal(placed[1].file, null);
  assert.equal(placed[1].area.name, 'Plan');
  assert.equal(placed[2].area, null, 'a new area goes to its part');
  assert.deepEqual(
    outside.map((f) => f.path),
    ['docs/x.md'],
  );
});

test('touchedParts: the parts with a file, or with an interface that changes; one that is added touches none', () => {
  assert.deepEqual(
    [...touchedParts(world, { files: [{ path: 'runner/loop.mjs', change: 'remove' }], interfaces: [] })],
    ['Runner'],
  );
  assert.deepEqual(
    [...touchedParts(world, { files: [], interfaces: [{ name: 'POST /plan', change: 'change' }] })],
    ['Web UI'],
  );
  assert.deepEqual([...touchedParts(world, { files: [], interfaces: [{ name: 'POST /plan', change: 'add' }] })], []);
});

test('impactItems: an edge and a badge per changed file, a chip per new one, a count per area, an edge per interface', () => {
  const items = impactItems(world, {
    files: [
      { path: 'webui/plan/a.mjs', change: 'edit', delta: 12, tickets: ['t1'], read: true, note: 'adds the map' },
      { path: 'webui/plan/b.mjs', change: 'remove', delta: -40, read: false },
      { path: 'webui/plan/c.mjs', change: 'new', part: 'Web UI', area: 'Plan', delta: 80 },
    ],
    interfaces: [{ name: 'POST /plan', change: 'change', note: 'takes the impact' }],
  });
  const cls = classes(items);
  assert.ok(cls.includes('cb-impact edit'));
  assert.ok(cls.includes('cb-impact remove'));
  assert.ok(cls.includes('cb-impact-badge edit'));
  assert.ok(cls.includes('cb-impact-badge remove'));
  assert.equal(cls.filter((c) => c === 'cb-impact-chip').length, 1);
  assert.equal(cls.filter((c) => c === 'cb-impact-tag').length, 1, 'one tag for the one area');
  const said = tips(items);
  assert.ok(said.includes('edited webui/plan/a.mjs · +12 lines · #t1: adds the map'));
  assert.ok(said.includes('removed webui/plan/b.mjs · −40 lines · not read by the planner'));
  assert.ok(said.includes('Web UI › Plan: 1 new, 1 edited, 1 removed'));
  assert.ok(said.includes('changed interface POST /plan: takes the impact'));
  const tag = flat(items).find((item) => item.cls === 'cb-impact-tag-n');
  assert.equal(tag.value, '+1 ~1 −1');
});

test('impactItems: no impact draws nothing', () => {
  assert.deepEqual(impactItems(world, null), []);
});

test('fileSays: a new file says no lines read', () => {
  assert.equal(fileSays({ path: 'a.mjs', change: 'new', read: false }), 'new a.mjs');
});

test('impactBounds: the box of the touched parts with room; the whole world when none is touched', () => {
  const r = impactBounds(world, { files: [{ path: 'runner/loop.mjs', change: 'edit' }], interfaces: [] });
  assert.ok(r.x < 500 && r.x > 450);
  assert.ok(r.width > 400 && r.width < 460);
  assert.deepEqual(impactBounds(world, { files: [], interfaces: [] }), { x: 0, y: 0, width: 1000, height: 600 });
});

test('impactAreas: one area per part and area the files land in, in the order of the files, with room around it', () => {
  const areas = impactAreas(world, {
    files: [
      { path: 'runner/loop.mjs', change: 'edit' },
      { path: 'webui/plan/a.mjs', change: 'edit' },
      { path: 'webui/plan/c.mjs', change: 'new', part: 'Web UI', area: 'Plan' },
      { path: 'webui/top.mjs', change: 'new', part: 'Web UI', area: 'Nowhere' },
      { path: 'lost.mjs', change: 'new', part: 'No part' },
    ],
    interfaces: [],
  });
  assert.deepEqual(
    areas.map((a) => [a.key, a.label, a.paths]),
    [
      ['Runner›Loop', 'Loop', ['runner/loop.mjs']],
      ['Web UI›Plan', 'Plan', ['webui/plan/a.mjs', 'webui/plan/c.mjs']],
      ['Web UI›', 'Web UI', ['webui/top.mjs']],
    ],
  );
  const loop = areas[0].rect;
  assert.deepEqual([loop.x, loop.width], [320, 760]);
  assert.deepEqual(impactAreas(world, { files: [], interfaces: [] }), []);
});

test('placeImpact: an edited file of an asset tray lands on the tray, whatever the name of the tray', () => {
  const tray = {
    name: 'Assets · Web UI',
    of: 'Assets',
    asset: true,
    rect: rect(0, 320, 400, 100),
    areas: [
      {
        name: 'Icons',
        rect: rect(10, 350, 380, 60),
        files: [{ path: 'assets/logo.svg', rect: rect(20, 360, 60, 40) }],
      },
    ],
    tags: [],
  };
  const trayed = { ...world, parts: [...world.parts, tray] };
  const { placed, outside } = placeImpact(trayed, {
    files: [{ path: 'assets/logo.svg', change: 'edit' }],
    interfaces: [],
  });
  assert.deepEqual(outside, []);
  assert.equal(placed[0].part.name, 'Assets · Web UI');
  assert.deepEqual(
    [...touchedParts(trayed, { files: [{ path: 'assets/logo.svg', change: 'edit' }], interfaces: [] })],
    ['Assets · Web UI'],
  );
});

const A = 'webui/plan/a.mjs';
const LOOP = 'runner/loop.mjs';
const NEW = { path: 'webui/plan/c.mjs', change: 'new', part: 'Web UI', area: 'Plan' };
const item = (kind, id, state = null, more = {}) => ({
  key: `${kind}:${id}`,
  kind,
  at: [id],
  state,
  why: null,
  ...more,
});

test('agreedMarks: every agreed file, asset and interface with its state, and what nobody agreed', () => {
  const marks = agreedMarks(
    {
      files: [{ path: A, change: 'edit' }],
      assets: [{ path: 'logo.svg', change: 'new' }],
      interfaces: [{ name: 'POST /plan', change: 'change' }],
    },
    [
      item('file', A, 'respected'),
      item('asset', 'logo.svg', 'waiting'),
      item('face', 'POST /plan', 'off', { why: 'Not changed' }),
      { key: `file:${LOOP}`, at: [LOOP], change: 'edit', state: 'extra', why: null },
    ],
  );

  assert.deepEqual(
    marks.files.map(({ path, state }) => [path, state]),
    [
      [A, 'respected'],
      ['logo.svg', 'waiting'],
      [LOOP, 'extra'],
    ],
  );
  assert.deepEqual([marks.interfaces[0].state, marks.interfaces[0].why], ['off', 'Not changed']);
});

function drawnAs(state) {
  const items = impactItems(world, {
    files: [
      { path: A, change: 'edit', state },
      { ...NEW, state },
    ],
    interfaces: [],
  });
  const wordsOf = (cls) => flat(items).find((one) => one.cls === cls).value;
  const looks = classes(items).filter((one) => /^cb-impact(?:-chip|-tag)? ?[a-z ]*$/u.test(one));
  return [looks, wordsOf('cb-impact-badge-n'), wordsOf('cb-impact-chip-n')];
}

test('impactItems: a state gives the mark its colour and its sign, and what waits stays as planned', () => {
  const planned = [['cb-impact edit', 'cb-impact-chip', 'cb-impact-tag'], '~', '+ c.mjs'];

  assert.deepEqual(drawnAs('waiting'), planned);
  assert.deepEqual(drawnAs(null), planned);
  for (const [state, sign] of [
    ['respected', '✓'],
    ['missing', '✕'],
    ['off', '!'],
    ['extra', '!'],
  ]) {
    assert.deepEqual(drawnAs(state), [
      [`cb-impact edit ${state}`, `cb-impact-chip ${state}`, `cb-impact-tag ${state}`],
      sign,
      `${sign} c.mjs`,
    ]);
  }
});

test('impactItems: the count of an area takes the colour of its worst file, and a tip says why', () => {
  const items = impactItems(world, {
    files: [
      { path: A, change: 'edit', state: 'respected' },
      { path: 'webui/plan/b.mjs', change: 'edit', state: 'missing', why: 'It did not change.' },
    ],
    interfaces: [],
  });

  assert.ok(classes(items).includes('cb-impact-tag missing'));
  assert.ok(tips(items).includes('edited webui/plan/b.mjs\nIt did not change.'));
});

test('a new file that is built is marked on its own box, and one that is gone keeps its sign as a ghost', () => {
  const { placed } = placeImpact(world, { files: [{ path: A, change: 'new', state: 'respected' }], interfaces: [] });
  const gone = { path: 'webui/plan/old.mjs', change: 'remove', part: 'Web UI', area: 'Plan' };
  const ghost = flat(impactItems(world, { files: [gone], interfaces: [] })).find(
    (one) => one.cls === 'cb-impact-chip-n',
  );

  assert.equal(placed[0].file.path, A);
  assert.equal(ghost.value, '− old.mjs');
});

test('an interface is found by the name it starts with, when one part alone offers that name', () => {
  const face = { name: 'POST (of the plan)', change: 'change' };
  const tag = { name: 'POST', rect: rect(380, 120, 56, 10) };
  const offered = (...at) => ({
    ...world,
    parts: world.parts.map((part, i) => ({ ...part, tags: at.includes(i) ? [tag] : [] })),
  });
  const spot = (where) => impactSpots(where, { files: [], interfaces: [face] }).get(face.name);

  assert.deepEqual(spot(offered(0)), tag.rect);
  assert.equal(spot(offered(0, 1)), undefined);
});

test('a press finds the smallest mark under it, and an item finds the boxes of what it names', () => {
  const spots = impactSpots(world, { files: [{ path: A, change: 'edit' }, NEW], interfaces: [] });
  const r = spots.get(A);

  assert.equal(spotAt(spots, { x: r.x + 1, y: r.y + 1 }), A);
  assert.equal(spotAt(spots, { x: 900, y: 500 }), null);
  assert.deepEqual(rectsOf(spots, item('file', A)), [r]);
  assert.deepEqual(rectsOf(spots, null), []);
  const around = pickBounds([r]);
  assert.ok(around.x < r.x && around.width >= 200);
});

test('an agreed file that is not on the map stays in the list and says so', () => {
  const spots = impactSpots(world, { files: [{ path: A, change: 'edit' }], interfaces: [] });
  const why = withPlaces(spots, [
    item('file', A),
    item('file', 'docs/x.md'),
    item('file', 'docs/y.md', 'missing', { why: 'Not built' }),
    item('dep', 'left-pad'),
  ]).map((one) => one.why);

  assert.deepEqual(why, [null, 'Not on the map of the code', 'Not built. Not on the map of the code', null]);
});

test('a new file of an area that is too small for it stands under the area, and the area has no count', () => {
  const [part] = world.parts;
  const small = { ...part.areas[0], rect: rect(10, 40, 20, 8) };
  const tiny = { ...world, parts: [{ ...part, areas: [small] }] };
  const impact = { files: [NEW], interfaces: [] };
  const spot = impactSpots(tiny, impact).get(NEW.path);

  assert.ok(spot.y >= 48 && spot.width > 20);
  assert.ok(!classes(impactItems(tiny, impact)).includes('cb-impact-tag'));
  assert.ok(classes(impactItems(world, impact)).includes('cb-impact-tag'));
});
