import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCamera, focusCamera } from './codebase-camera.mjs';
import { boxesOf, hitAt, knownPlace, litSet, ownerOf, placeRect } from './codebase-focus.mjs';
import { layoutWorld } from './codebase-layout.mjs';

const VIEWPORT = { width: 1440, height: 800 };

const FILES = [
  ['cli/export.mjs', 'Command line', 'Export command'],
  ['webui/play.mjs', 'Web UI', 'Play screen'],
  ['webui/hud.mjs', 'Web UI', 'Play screen'],
  ['saves/index.mjs', 'Saves', 'Save store'],
  ['saves/store.mjs', 'Saves', 'Save store'],
  ['saves/format.mjs', 'Saves', 'Save store'],
  ['rendering/draw.mjs', 'Rendering', 'Draw'],
  ['rendering/palette.mjs', 'Rendering', 'Draw'],
  ['physics/index.mjs', 'Physics', 'Motion'],
];

const use = (user, part, file, name, from, extra = {}) => ({
  user,
  part,
  file,
  names: [name],
  uses: 1,
  userFiles: [from],
  around: false,
  noInterface: false,
  ...extra,
});

const USES = [
  use('Command line', 'Web UI', 'webui/hud.mjs', 'score', 'cli/export.mjs', { noInterface: true }),
  use('Command line', 'Saves', 'saves/index.mjs', 'loadSave', 'cli/export.mjs'),
  use('Web UI', 'Saves', 'saves/store.mjs', 'writeRecord', 'webui/play.mjs', { around: true }),
  use('Web UI', 'Physics', 'physics/index.mjs', 'step', 'webui/play.mjs'),
  use('Physics', 'Rendering', 'rendering/draw.mjs', 'draw', 'physics/index.mjs', { noInterface: true }),
];

const name = (value, file, used) => ({ name: value, file, used });

const face = (part, extra = {}) => ({
  part,
  files: [],
  hasInterface: false,
  names: [],
  reliedOnBy: [],
  around: [],
  reached: [],
  packages: [],
  ...extra,
});

const snapshot = {
  parts: [
    { name: 'Command line', surface: 'game export' },
    { name: 'Web UI', surface: 'the browser page' },
    { name: 'Saves', interfaceFiles: ['saves/index.mjs'] },
    { name: 'Rendering' },
    { name: 'Physics', interfaceFiles: ['physics/index.mjs'] },
  ],
  areas: [...new Set(FILES.map(([, part, area]) => `${part}\n${area}`))].map((key) => {
    const [part, area] = key.split('\n');
    return { part, name: area };
  }),
  files: FILES.map(([path, part, area]) => ({ path, part, area, lines: 900 })),
  interfaces: [
    face('Command line'),
    face('Web UI'),
    face('Saves', {
      files: ['saves/index.mjs'],
      hasInterface: true,
      names: [name('loadSave', 'saves/index.mjs', true), name('writeSave', 'saves/index.mjs', false)],
      reliedOnBy: ['Command line', 'Web UI'],
      around: [USES[2]],
    }),
    face('Rendering'),
    face('Physics', {
      files: ['physics/index.mjs'],
      hasInterface: true,
      names: [name('step', 'physics/index.mjs', true)],
      reliedOnBy: ['Web UI'],
    }),
  ],
  uses: USES,
  stories: [],
  findings: [],
};

const mentions = (set, needle) => [...set].some((id) => String(id).includes(needle));

function check(place, { lit, dim }) {
  const result = litSet(snapshot, place);
  assert.ok(result.lit instanceof Set && result.dim instanceof Set, 'lit and dim are sets');
  assert.deepEqual(
    [...result.lit].filter((id) => result.dim.has(id)),
    [],
    'nothing is both lit and dim',
  );
  for (const needle of lit) {
    assert.ok(mentions(result.lit, needle), `${needle} is lit`);
  }
  for (const needle of dim) {
    assert.ok(mentions(result.dim, needle), `${needle} is dim`);
  }
  return result;
}

void test('a part in focus keeps the names and files its wires end on, and dims the rest', () => {
  check(
    { part: 'Command line' },
    {
      lit: ['cli/export.mjs', 'loadSave', 'webui/hud.mjs'],
      dim: ['writeSave', 'saves/store.mjs', 'rendering/palette.mjs', 'physics/index.mjs'],
    },
  );
});

void test('a part in focus keeps its own files, and the parts that its wires come from', () => {
  check(
    { part: 'Saves' },
    {
      lit: ['saves/format.mjs', 'saves/store.mjs', 'loadSave', 'Command line', 'Web UI'],
      dim: ['rendering/palette.mjs', 'rendering/draw.mjs', 'physics/index.mjs'],
    },
  );
});

void test('the wires of a part in focus also light what the part itself uses', () => {
  check({ part: 'Physics' }, { lit: ['rendering/draw.mjs', 'step'], dim: ['loadSave', 'saves/format.mjs'] });
});

void test('an area in focus keeps its files and dims other parts', () => {
  check(
    { part: 'Saves', area: 'Save store' },
    { lit: ['saves/index.mjs', 'saves/store.mjs', 'saves/format.mjs'], dim: ['rendering/palette.mjs'] },
  );
});

function onScreen(rect, camera) {
  const width = rect.width * camera.scale;
  const height = rect.height * camera.scale;
  const x = rect.x * camera.scale + camera.x;
  const y = rect.y * camera.scale + camera.y;
  assert.ok(x >= -1 && y >= -1, 'the place starts inside the canvas');
  assert.ok(x + width <= VIEWPORT.width + 1 && y + height <= VIEWPORT.height + 1, 'the place ends inside the canvas');
  assert.ok(Math.abs(x + width / 2 - VIEWPORT.width / 2) < VIEWPORT.width * 0.15, 'in the middle across');
  assert.ok(Math.abs(y + height / 2 - VIEWPORT.height / 2) < VIEWPORT.height * 0.15, 'in the middle down');
  return Math.max(width / VIEWPORT.width, height / VIEWPORT.height);
}

void test('the camera of a part shows it large, with room around it', () => {
  const world = layoutWorld(snapshot);
  const part = world.parts.find((one) => one.name === 'Saves');
  const camera = focusCamera(world, { part: 'Saves' }, VIEWPORT);
  assert.ok(camera.scale > fitCamera(world, VIEWPORT).scale, 'closer than the whole repo');
  const share = onScreen(part.rect, camera);
  assert.ok(share > 0.5 && share < 0.99, `fills the canvas with room around it: ${share}`);
});

void test('the camera of an area fills the canvas with it', () => {
  const world = layoutWorld(snapshot);
  const area = world.parts.find((one) => one.name === 'Web UI').areas[0];
  const camera = focusCamera(world, { part: 'Web UI', area: area.name }, VIEWPORT);
  const share = onScreen(area.rect, camera);
  assert.ok(share > 0.7 || camera.scale === 9, `the area fills the canvas: ${share}`);
});

const ASSETS = [
  ['assets/logo.svg', 'Icons'],
  ['assets/font.woff', 'Icons'],
  ['assets/seed.json', 'Seeds'],
];

function withAssets() {
  return {
    ...snapshot,
    parts: [...snapshot.parts, { name: 'Assets', tier: 'assets' }],
    areas: [...snapshot.areas, ...['Icons', 'Seeds'].map((area) => ({ part: 'Assets', name: area }))],
    files: [...snapshot.files, ...ASSETS.map(([path, area]) => ({ path, part: 'Assets', area, lines: 400 }))],
    uses: [
      ...USES,
      use('Web UI', 'Assets', 'assets/logo.svg', 'logo', 'webui/play.mjs', { noInterface: true }),
      use('Web UI', 'Assets', 'assets/font.woff', 'font', 'webui/hud.mjs', { noInterface: true }),
      use('Saves', 'Assets', 'assets/seed.json', 'seed', 'saves/store.mjs', { noInterface: true }),
    ],
  };
}

const middle = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

const trays = (world) => world.parts.filter((part) => part.asset);

void test('an asset part is a tray under each part that uses its areas most, named after both', () => {
  const world = layoutWorld(withAssets());
  assert.deepEqual(
    trays(world)
      .map((tray) => tray.name)
      .toSorted(),
    ['Assets · Saves', 'Assets · Web UI'],
  );
  for (const tray of trays(world)) {
    assert.equal(tray.of, 'Assets');
    assert.ok(
      world.parts.some((part) => part.name === tray.beside && !part.asset),
      `${tray.name} is beside a part`,
    );
    const owner = world.parts.find((part) => part.name === tray.beside);
    assert.equal(tray.rect.x, owner.rect.x, 'in the column of the part');
    assert.ok(tray.rect.y >= owner.rect.y + owner.rect.height, 'under the part');
  }
});

void test('every box of an asset part answers to the name of the part', () => {
  const world = layoutWorld(withAssets());
  const [first] = trays(world);
  assert.equal(ownerOf(first), 'Assets');
  assert.equal(ownerOf(world.parts.find((part) => !part.asset)), world.parts.find((part) => !part.asset).name);
  assert.deepEqual(
    boxesOf(world, 'Assets')
      .map((box) => box.name)
      .toSorted(),
    trays(world)
      .map((box) => box.name)
      .toSorted(),
  );
  assert.deepEqual(
    boxesOf(world, 'Saves').map((box) => box.name),
    ['Saves'],
  );
  assert.deepEqual(boxesOf(world, 'Nowhere'), []);
});

void test('a place of an asset part is known by the name of the part, with the area of any of its trays', () => {
  const world = layoutWorld(withAssets());
  assert.deepEqual(knownPlace(world, { part: 'Assets' }), { part: 'Assets', area: null });
  assert.deepEqual(knownPlace(world, { part: 'Assets', area: 'Seeds' }), { part: 'Assets', area: 'Seeds' });
  assert.deepEqual(knownPlace(world, { part: 'Assets', area: 'Icons' }), { part: 'Assets', area: 'Icons' });
  assert.deepEqual(knownPlace(world, { part: 'Assets', area: 'Nope' }), { part: 'Assets', area: null });
  assert.equal(knownPlace(world, { part: 'Assets · Saves' }), null, 'the name of a tray is no place');
  assert.equal(knownPlace(world, { part: 'Nowhere' }), null);
  assert.equal(knownPlace(world, null), null);
});

void test('the rect of an asset part holds all its trays, and the rect of an area is its own', () => {
  const world = layoutWorld(withAssets());
  const rect = placeRect(world, { part: 'Assets', area: null });
  for (const tray of trays(world)) {
    assert.ok(rect.x <= tray.rect.x && rect.y <= tray.rect.y);
    assert.ok(rect.x + rect.width >= tray.rect.x + tray.rect.width);
    assert.ok(rect.y + rect.height >= tray.rect.y + tray.rect.height);
  }
  const seeds = trays(world)
    .flatMap((tray) => tray.areas)
    .find((area) => area.name === 'Seeds');
  assert.deepEqual(placeRect(world, { part: 'Assets', area: 'Seeds' }), seeds.rect);
  const part = world.parts.find((one) => one.name === 'Saves');
  const whole = placeRect(world, { part: 'Saves', area: null });
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(whole[key] - part.rect[key]) < 1e-6, `${key} of a part is its own`);
  }
});

void test('a click on a tray, on its area name or on a file gives the owner by name', () => {
  const world = layoutWorld(withAssets());
  const [tray] = trays(world);
  const [area] = tray.areas;
  const [file] = area.files;
  assert.deepEqual(hitAt(world, middle(file.rect)), { file: file.path });
  const title = middle(tray.title.rect);
  assert.deepEqual(hitAt(world, title), { place: { part: 'Assets', area: null } });
  const strip = tray.areas.find((one) => one.strip > 0);
  if (strip) {
    const row = { x: strip.rect.x + strip.rect.width / 2, y: strip.rect.y + strip.strip / 2 };
    assert.deepEqual(hitAt(world, row), { place: { part: 'Assets', area: strip.name } });
  }
});

void test('a click on the strip of an area gives the area, and one on its files the file', () => {
  const split = {
    ...snapshot,
    files: snapshot.files.map((file) =>
      file.path === 'saves/format.mjs' ? Object.assign({}, file, { area: 'Save format', lines: 20000 }) : file,
    ),
  };
  const world = layoutWorld(split);
  const saves = world.parts.find((one) => one.name === 'Saves');
  const strips = saves.areas.filter((area) => area.strip > 0);
  assert.ok(strips.length > 0, 'an area with room has a strip for its name');
  for (const area of strips) {
    const row = { x: area.rect.x + area.rect.width / 2, y: area.rect.y + area.strip / 2 };
    assert.deepEqual(hitAt(world, row), { place: { part: 'Saves', area: area.name } });
    const [file] = area.files;
    const at = { x: file.rect.x + file.rect.width / 2, y: file.rect.y + file.rect.height / 2 };
    assert.deepEqual(hitAt(world, at), { file: file.path });
  }
});

void test('a part in focus keeps the asset part it reads, and an asset part in focus lights the parts that use it', () => {
  const lit = litSet(withAssets(), { part: 'Web UI' });
  assert.ok(mentions(lit.lit, 'assets/logo.svg'));
  assert.deepEqual(
    [...lit.lit].filter((id) => lit.dim.has(id)),
    [],
  );
  const owner = litSet(withAssets(), { part: 'Assets' });
  assert.ok(mentions(owner.lit, 'assets/seed.json'));
  assert.ok(mentions(owner.lit, 'Web UI'));
});

test('a pin that is drawn larger far out is hit where it is drawn', () => {
  const part = {
    name: 'Store',
    areas: [],
    tags: [],
    rect: { x: 0, y: 0, width: 100, height: 100 },
  };
  const pin = { on: 'part', point: { x: 50, y: 50 }, rect: { x: 43, y: 43, width: 14, height: 14 } };
  const world = {
    parts: [{ ...part, name: 'Other', rect: { x: 60, y: 0, width: 40, height: 100 } }, part],
    pins: [pin],
  };
  assert.equal(hitAt(world, { x: 62, y: 50 }).place.part, 'Other');
  assert.equal(hitAt(world, { x: 62, y: 50 }, 2).place.part, 'Store');
});
