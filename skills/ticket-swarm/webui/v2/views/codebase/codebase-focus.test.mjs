// The focus of the Codebase view (#233, SPEC 5.10): what stays lit around a place, and the camera for it. A place is
// `{ part, area? }`, as the route `#codebase/<part>[/<area>]` names it. The ids of `litSet` are read by what they
// mention: a file by its path, an interface name by the name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCamera, focusCamera } from './codebase-camera.mjs';
import { litSet } from './codebase-focus.mjs';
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

/** The part of the viewport that `rect` takes through `camera`, and how far its middle is from the middle. */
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
