import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileSays, impactAreas, impactBounds, impactItems, placeImpact, touchedParts } from './codebase-impact.mjs';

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
