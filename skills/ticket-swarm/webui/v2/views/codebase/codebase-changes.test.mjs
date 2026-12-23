import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeLook, changedWorld, changesOn, freshFindings } from './codebase-changes.mjs';
import { drawWorld } from './codebase-draw.mjs';
import { layoutWorld } from './codebase-layout.mjs';
import { changeShares } from './codebase-paint.mjs';

const file = (path, part, lines = 400) => ({ path, part, area: part, lines });
const SNAPSHOT = {
  parts: [
    { name: 'Pages', tier: 'front' },
    { name: 'Store', tier: 'back' },
  ],
  files: [
    file('pages/a.mjs', 'Pages'),
    file('pages/b.mjs', 'Pages'),
    file('store/x.mjs', 'Store'),
    { ...file('pages/a.test.mjs', 'Pages', 90), dev: true },
  ],
  uses: [
    {
      user: 'Pages',
      part: 'Store',
      file: 'store/x.mjs',
      names: ['x'],
      uses: 2,
      userFiles: ['pages/a.mjs', 'pages/b.mjs'],
      noInterface: true,
    },
  ],
  findings: [
    {
      id: 'rule:Pages->Store',
      kind: 'rule',
      severity: 'error',
      text: 'Pages must not use Store.',
      measure: '2 imports',
      files: ['pages/a.mjs', 'pages/b.mjs', 'store/x.mjs'],
      pairs: [
        ['pages/a.mjs', 'store/x.mjs'],
        ['pages/b.mjs', 'store/x.mjs'],
      ],
      place: 'Pages',
    },
  ],
};
const FRESH = [{ id: 'rule:Pages->Store', pairs: [['pages/b.mjs', 'store/x.mjs']] }];
const FILES = [
  { path: 'pages/b.mjs', added: 40, removed: 5 },
  { path: 'pages/a.test.mjs', added: 7, removed: 0 },
  { path: 'logo.png', added: 0, removed: 0 },
];
const WORLD = layoutWorld(SNAPSHOT);
const CHANGES = changesOn(WORLD, { files: FILES, fresh: FRESH });
const flat = (items) => items.flatMap((item) => (item.kind === 'group' ? [item, ...flat(item.items)] : [item]));

void test('the changes are summed by the box they are in, and a file with no box is apart', () => {
  assert.deepEqual([CHANGES.total.added, CHANGES.total.removed, CHANGES.total.files], [47, 5, 3]);
  assert.equal(CHANGES.parts.get('Pages').added, 40);
  assert.equal(CHANGES.parts.get('Pages: tests').added, 7);
  assert.equal(CHANGES.parts.has('Store'), false);
  assert.deepEqual(
    CHANGES.apart.map((one) => one.path),
    ['logo.png'],
  );
});

void test('a part has its lines beside its name, and an icon for its new rule breaks only', () => {
  const world = changedWorld(WORLD, CHANGES);
  const [pages, store] = ['Pages', 'Store'].map((name) => world.parts.find((part) => part.name === name));
  assert.deepEqual(
    pages.badges.map((badge) => [badge.id, badge.n]),
    [['ban', 1]],
    'the old break of a.mjs is not counted',
  );
  assert.deepEqual([pages.delta.added, pages.delta.removed], [40, 5]);
  assert.deepEqual([store.badges, store.delta], [[], null]);
  assert.equal(world.fold.delta.added, 7, 'the closed tests say theirs');
  assert.equal(WORLD.parts.find((part) => part.name === 'Pages').badges[0].n, 2, 'the world is not changed');
});

void test('on the map a file is quiet but for the changed ones, and the icon shows the new imports alone', () => {
  const world = changedWorld(WORLD, CHANGES);
  const draw = (trace) => flat(drawWorld(world, SNAPSHOT, { calm: true, changes: CHANGES, trace }));
  const files = draw(null).filter((item) => item.cls?.startsWith('cb-file quiet'));
  assert.equal(files.filter((item) => item.cls === 'cb-file quiet changed').length, 2);
  assert.equal(files.length, SNAPSHOT.files.length);
  assert.equal(draw(null).filter((item) => item.kind === 'change').length, 2);
  const lines = (trace) => draw(trace).filter((item) => item.cls?.startsWith('cb-wire-line'));
  const ban = { part: 'Pages', kind: 'forbidden' };
  assert.equal(lines(ban).length, 2);
  assert.equal(lines({ ...ban, pairs: CHANGES.pairs }).length, 1);
});

const shares = (change) => changeShares({ height: 100, lines: 100, added: 0, removed: 0, least: 2, ...change });

void test('the bars of a file are to scale, are seen when they are small, and never leave the file', () => {
  assert.deepEqual(shares({ added: 25 }), { added: 25, removed: 0 });
  assert.deepEqual(shares({ added: 100 }), { added: 100, removed: 0 }, 'a new file is all green');
  assert.deepEqual(shares({ added: 1, removed: 1 }), { added: 2, removed: 2 });
  const rewritten = shares({ added: 100, removed: 900 });
  assert.equal(rewritten.removed, 50);
  assert.ok(rewritten.added + rewritten.removed <= 100);
});

void test('a new finding has its new imports only', () => {
  const [found] = freshFindings(SNAPSHOT, FRESH);
  assert.equal(found.measure, '1 new import');
  assert.deepEqual(found.files, ['pages/b.mjs', 'store/x.mjs']);
  assert.deepEqual(freshFindings(SNAPSHOT, [{ id: 'gone' }]), []);
});

void test('the head says that it reads, that it failed, how many files changed, and is red for a new problem', () => {
  assert.equal(changeLook({ data: null, fresh: null, error: null }).none, 'Reading the changes…');
  assert.equal(changeLook({ data: null, fresh: null, error: 'no' }).tone, 'red');
  const data = { files: FILES };
  assert.deepEqual([changeLook({ data, fresh: null }).n, changeLook({ data, fresh: null }).tone], [3, null]);
  const red = changeLook({ data, fresh: FRESH });
  assert.deepEqual([red.n, red.tone, red.words], [1, 'red', 'new problem']);
});
