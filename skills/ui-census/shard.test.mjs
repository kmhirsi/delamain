// Unit tests for shard.mjs: how a census is cut into explorer shards, and the brief each explorer gets.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { briefOf, clustersOf, shard, VERDICTS } from './shard.mjs';

const fileOf = (name, weight, { lines = 10, imports = [] } = {}) => ({
  path: name,
  sort: 'style',
  weight,
  lines,
  imports,
});
const itemOf = (file, line, weight = 1) => ({
  id: `rule:${file}:${line}:.x`,
  kind: 'rule',
  file,
  line,
  name: '.x',
  weight,
});
/** An inventory of files, each with `count` items of weight 1 spread over its lines. */
const inventoryOf = (files) => ({
  files,
  items: files.flatMap((file) => Array.from({ length: Math.round(file.weight) }, (_, n) => itemOf(file.path, n + 1))),
});

describe('clustersOf', () => {
  test('groups files that import each other, directly or through a third', () => {
    const clusters = clustersOf([
      fileOf('a', 1, { imports: ['b'] }),
      fileOf('b', 1, { imports: ['c'] }),
      fileOf('c', 1),
      fileOf('d', 1),
    ]);
    assert.deepEqual(clusters.map((group) => group.map((file) => file.path).toSorted()).toSorted(), [
      ['a', 'b', 'c'],
      ['d'],
    ]);
  });

  test('ignores an import of a file that is not in the census', () => {
    assert.equal(clustersOf([fileOf('a', 1, { imports: ['gone'] })]).length, 1);
  });
});

describe('shard', () => {
  test('packs small files together up to the weight of a shard', () => {
    const inventory = inventoryOf([fileOf('a', 6), fileOf('b', 6), fileOf('c', 6)]);
    const { shards, uncovered } = shard(inventory, { perShard: 10 });
    assert.equal(shards.length, 3);
    assert.deepEqual(uncovered, []);
    assert.ok(shards.every((one) => one.weight <= 10));
    assert.equal(shard(inventory, { perShard: 12 }).shards.length, 2);
  });

  test('names shards from the heaviest', () => {
    const { shards } = shard(inventoryOf([fileOf('a', 2), fileOf('b', 8)]), { perShard: 10 });
    assert.deepEqual(
      shards.map((one) => one.id),
      ['shard-01'],
    );
    const split = shard(inventoryOf([fileOf('a', 5), fileOf('b', 8)]), { perShard: 9 }).shards;
    assert.deepEqual(
      split.map((one) => [one.id, one.weight]),
      [
        ['shard-01', 8],
        ['shard-02', 5],
      ],
    );
  });

  test('keeps files that import each other in one shard', () => {
    const inventory = inventoryOf([fileOf('a', 3, { imports: ['b'] }), fileOf('b', 3), fileOf('c', 8), fileOf('d', 8)]);
    const { shards } = shard(inventory, { perShard: 10 });
    const holding = shards.find((one) => one.files.some((file) => file.path === 'a'));
    assert.ok(holding.files.some((file) => file.path === 'b'));
  });

  test('splits an oversized file into line ranges with their own items', () => {
    const file = fileOf('big.css', 6, { lines: 60 });
    const inventory = { files: [file], items: Array.from({ length: 6 }, (_, n) => itemOf('big.css', n * 10 + 1)) };
    const { shards } = shard(inventory, { perShard: 3 });
    assert.equal(shards.length, 2);
    assert.deepEqual(
      shards.map((one) => one.files[0]).toSorted((a, b) => a.from - b.from),
      [
        { path: 'big.css', from: 1, to: 30 },
        { path: 'big.css', from: 31, to: 60 },
      ],
    );
    assert.deepEqual(
      shards.map((one) => one.items.length),
      [3, 3],
    );
  });

  test('splits a file that has more lines than a shard reads', () => {
    const inventory = {
      files: [fileOf('long.css', 2, { lines: 100 })],
      items: [itemOf('long.css', 5), itemOf('long.css', 95)],
    };
    assert.equal(shard(inventory, { perShard: 40, maxLines: 60 }).shards.length, 2);
  });

  test('puts every item in exactly one shard', () => {
    const inventory = inventoryOf([fileOf('a', 7), fileOf('b', 7), fileOf('c', 9)]);
    const { shards } = shard(inventory, { perShard: 8 });
    const ids = shards.flatMap((one) => one.items);
    assert.equal(ids.length, inventory.items.length);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('leaves the lightest shards uncovered over a budget', () => {
    const inventory = inventoryOf([fileOf('a', 6), fileOf('b', 5), fileOf('c', 4)]);
    const { shards, uncovered } = shard(inventory, { perShard: 6, budget: 1 });
    assert.deepEqual(
      shards.map((one) => one.weight),
      [6],
    );
    assert.deepEqual(
      uncovered.map((one) => one.weight),
      [5, 4],
    );
  });

  test('has no shard for files without items', () => {
    assert.deepEqual(shard({ files: [fileOf('a', 0)], items: [] }), { shards: [], uncovered: [] });
  });
});

describe('briefOf', () => {
  const inventory = {
    files: [fileOf('a.css', 2)],
    items: [
      { id: 'rule:a.css:1:.x', kind: 'rule', file: 'a.css', line: 1, name: '.x', weight: 1 },
      {
        id: 'literal:a.css:2:.y length',
        kind: 'literal',
        file: 'a.css',
        line: 2,
        name: '.y length',
        detail: 'padding: 10px',
        weight: 2,
      },
    ],
  };
  const one = {
    id: 'shard-01',
    files: [{ path: 'a.css' }, { path: 'b.css', from: 1, to: 30 }],
    items: inventory.items.map((item) => item.id),
  };

  test('lists every item with its detail, and each file with its line range', () => {
    const brief = briefOf(one, inventory);
    assert.match(brief, /^# UI census, shard-01/u);
    assert.match(brief, /## Items \(2\)/u);
    assert.match(brief, /- `rule:a\.css:1:\.x`\n/u);
    assert.match(brief, /- `literal:a\.css:2:\.y length`: padding: 10px/u);
    assert.match(brief, /- `a\.css`\n/u);
    assert.match(brief, /- `b\.css` lines 1 to 30/u);
  });

  test('names every verdict', () => {
    const brief = briefOf(one, inventory);
    for (const verdict of VERDICTS) {
      assert.ok(brief.includes(`**${verdict}**`), verdict);
    }
  });

  test('asks for shown and notShown only with a view', () => {
    assert.ok(!briefOf(one, inventory).includes('"shown"'));
    const withView = briefOf(one, inventory, 'src/ui-view.mjs');
    assert.match(withView, /"shown": /u);
    assert.match(withView, /"notShown": /u);
    assert.match(withView, /The UI view is `src\/ui-view\.mjs`/u);
  });
});
