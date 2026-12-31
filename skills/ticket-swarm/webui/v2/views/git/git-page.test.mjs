import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { gitScene } from '../../../../fixtures/git-scene.mjs';
import { viewOf } from '../../../git/git-engine.mjs';
import { nameWhy } from './git-acts-branches.mjs';
import { squarify } from './git-cleanup.mjs';
import { graphRows, historyOf, reachOf } from './git-graph.mjs';
import { lineModel } from './git-lines.mjs';
import { ago, sizeWords } from './git-parts.mjs';
import { partMarks } from './git-place.mjs';
import { D, S, files, isLoud, locked, place, staged, unstaged, untracked } from './git-state.mjs';
import { withFresh } from './git-world.mjs';

const START = { S: structuredClone(S), D: { view: null, trees: null, disk: null } };

beforeEach(() => {
  Object.assign(S, structuredClone(START.S));
  Object.assign(D, START.D);
});

const commit = (sha, ...p) => ({ sha, p });
const added = (path, add = 3) => ({ path, add, state: 'added' });
const back = (minutes) => ago(Date.now() - minutes * 60e3);
const loudAt = (mb) => {
  D.trees = {
    list: [
      { place: 'a', sort: 'look' },
      { place: 'b', sort: 'use' },
    ],
    files: {},
    others: {},
  };
  D.disk = { sizes: { a: { mb, links: 0 }, b: { mb: 90_000, links: 0 } } };
  return isLoud();
};

test('the graph gives a side branch its own lane, and frees it where the branch began', () => {
  const list = [commit('merge', 'main2', 'side'), commit('side', 'main1'), commit('main2', 'main1'), commit('main1')];
  const { rows, wide } = graphRows(list);
  assert.deepEqual(
    rows.map(({ c, at, down }) => [c.sha, at, down]),
    [
      ['merge', 0, [0, 1]],
      ['side', 1, [1]],
      ['main2', 0, [0]],
      ['main1', 0, []],
    ],
  );
  assert.equal(wide, 2);
  assert.deepEqual([...reachOf(list, 'side')], ['side', 'main1']);
});

test('the area of each unused folder on the picture is its share of the disk, inside the room and with no overlap', () => {
  const room = { x: 0, y: 0, w: 400, h: 200 };
  const sizes = [500, 250, 120, 80, 50];
  const drawn = squarify(
    sizes.map((v) => ({ v })),
    room,
  );
  assert.equal(drawn.length, sizes.length);
  for (const { it, x, y, w, h } of drawn) {
    assert.ok(Math.abs(w * h - it.v * 80) < 0.01, `${it.v} takes its share`);
    assert.ok(x > -0.01 && y > -0.01 && x + w < 400.01 && y + h < 200.01, `${it.v} is in the room`);
  }
  const clash = drawn.some((a, i) =>
    drawn
      .slice(i + 1)
      .some(
        (b) => a.x + a.w > b.x + 0.01 && b.x + b.w > a.x + 0.01 && a.y + a.h > b.y + 0.01 && b.y + b.h > a.y + 0.01,
      ),
  );
  assert.equal(clash, false);
});

test('marks of files that sit on each other move apart, and one that is alone stays', () => {
  const marks = [
    { cx: 10, cy: 10, size: 20 },
    { cx: 12, cy: 10, size: 20 },
    { cx: 200, cy: 10, size: 20 },
  ];
  partMarks(marks);
  assert.ok(Math.hypot(marks[1].cx - marks[0].cx, marks[1].cy - marks[0].cy) >= 21.9);
  assert.deepEqual([marks[2].cx, marks[2].cy], [200, 10]);
});

test('a new file stands beside its neighbours on the map, and one with no neighbour is left out', () => {
  const map = { files: [{ path: 'src/api/cart.mjs', lines: 4, part: 'Shop', area: 'Api' }] };
  const more = withFresh(map, [added('src/api/deep/gift.mjs'), added('other/x.mjs'), added('src/api/cart.mjs')]);
  assert.deepEqual(more.files.slice(1), [{ path: 'src/api/deep/gift.mjs', lines: 3, part: 'Shop', area: 'Api' }]);
  assert.equal(withFresh(map, []), map);
});

test('ages and sizes are short words', () => {
  assert.deepEqual([back(0), back(5), back(180), back(60 * 24 * 3)], ['now', '5 min', '3 h', '3 d']);
  assert.match(sizeWords(12_400), /^12(?:\.4)? GB$/u);
  assert.equal(sizeWords(420), '420 MB');
});

test('the warning of the disk is loud from 10 GB of unused folders', () => {
  assert.deepEqual([loudAt(9999), loudAt(10_000)], [false, true]);
});

test('the page reads a real repo: groups of files, names that are free, the lines of the picture', async (t) => {
  const repo = gitScene(t);
  D.view = await viewOf({ root: repo.root, home: repo.home }, null);
  assert.equal(D.view.ok, true);
  S.place = D.view.place;
  assert.deepEqual(
    [staged(), unstaged(), untracked()].map((list) => list.map((x) => x.path)),
    [['src/store/items.mjs'], ['src/api/cart.mjs'], ['src/api/gift.mjs']],
  );
  assert.deepEqual(
    ['', 'a b', '-x', 'a..b', 'x.lock', 'main', 'new-idea'].map((name) => nameWhy(name) === ''),
    [false, false, false, false, false, false, true],
  );
  const { fam } = D.view;
  const history = historyOf(fam);
  assert.equal(history.rows[0].c.sha, 'work');
  assert.equal(history.rows.length, fam.commits.length + 1);
  const model = lineModel(fam, place());
  const names = new Set(model.lines.map((one) => one.name));
  for (const name of ['main', 'red-buttons', 'ticket/9-coder', 'parent/7']) {
    assert.ok(names.has(name), `${name} has a line`);
  }
  const line = (name) => model.byName.get(name);
  assert.deepEqual([line('parent/7').kind, line('ticket/9-coder').kind], ['runner', 'agent']);
  assert.equal(locked(line('ticket/9-coder').q), true);
  assert.equal(files().length, 3);
  const spots = model.lines.filter((one) => one.zone).map((one) => `${one.y}:${one.x2 ?? ''}:${one.name}`);
  assert.equal(new Set(spots).size, spots.length);
});
