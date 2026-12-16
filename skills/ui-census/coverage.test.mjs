// Unit tests for coverage.mjs: which census items a UI view shows or excuses, and the ratchet of the findings.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { coverage, FINDINGS } from './coverage.mjs';

const itemOf = (kind, file, name, line = 1) => ({ id: `${kind}:${file}:${line}:${name}`, kind, file, line, name });
const inventoryOf = (...items) => ({ items });
const idsOf = (list) => list.map((item) => item.id);

describe('coverage of inventory items', () => {
  const button = itemOf('component', 'src/button.mjs', 'Button');
  const card = itemOf('component', 'src/card.mjs', 'Card');
  const tones = itemOf('variantMap', 'src/button.mjs', 'TONES');

  test('sorts items into shown, excused and uncovered', () => {
    const result = coverage(inventoryOf(button, card, tones), {
      shown: [{ match: 'src/button.mjs', where: 'ui view' }],
      excused: [{ match: 'src/card.mjs', reason: 'internal' }],
    });
    assert.deepEqual(idsOf(result.shown), [button.id, tones.id]);
    assert.deepEqual(idsOf(result.excused), [card.id]);
    assert.deepEqual(result.uncovered, []);
  });

  test('leaves an item no line takes uncovered', () => {
    const result = coverage(inventoryOf(button, card), { shown: [{ match: 'src/button.mjs' }] });
    assert.deepEqual(idsOf(result.uncovered), [card.id]);
  });

  test('shows an item that a shown line and an excused line both take', () => {
    const result = coverage(inventoryOf(button), { shown: [{ match: 'src/*.mjs' }], excused: [{ match: 'src/**' }] });
    assert.equal(result.shown.length, 1);
    assert.equal(result.excused.length, 0);
    assert.equal(result.unused.length, 1);
  });

  test('matches an item name after a hash', () => {
    const result = coverage(inventoryOf(button, tones), {
      shown: [{ match: 'src/button.mjs#TONES' }, { match: 'src/*#But*' }],
    });
    assert.deepEqual(idsOf(result.shown), [button.id, tones.id]);
  });

  test('limits a line to its kinds', () => {
    const result = coverage(inventoryOf(button, tones), {
      shown: [{ match: 'src/button.mjs', kinds: ['variantMap'] }],
    });
    assert.deepEqual(idsOf(result.shown), [tones.id]);
    assert.deepEqual(idsOf(result.uncovered), [button.id]);
  });

  test('lists a config line that takes no item as unused', () => {
    const gone = { match: 'src/gone.mjs', reason: 'was here' };
    const unusedShow = { match: 'nowhere/**' };
    const result = coverage(inventoryOf(button), { shown: [{ match: 'src/button.mjs' }, unusedShow], excused: [gone] });
    assert.deepEqual(result.unused, [unusedShow, gone]);
  });
});

describe('coverage of findings', () => {
  const literal = itemOf('literal', 'a.css', '.a length');
  const inline = itemOf('inline', 'b.mjs', 'style="');
  const duplicate = itemOf('duplicate', 'c.css', '.c');

  test('names the kinds that are findings', () => {
    assert.deepEqual(FINDINGS, ['literal', 'inline', 'duplicate']);
  });

  test('counts findings by kind and never lists them uncovered', () => {
    const result = coverage(inventoryOf(literal, literal, inline, duplicate), {});
    assert.deepEqual(result.counts, { literal: 2, inline: 1, duplicate: 1 });
    assert.deepEqual(result.uncovered, []);
    assert.deepEqual(result.shown, []);
  });

  test('is quiet when each count equals its baseline', () => {
    const result = coverage(inventoryOf(literal, inline), { baseline: { literal: 1, inline: 1 } });
    assert.deepEqual(result.ratchet, []);
  });

  test('flags a count over its baseline', () => {
    const result = coverage(inventoryOf(literal, literal), { baseline: { literal: 1 } });
    assert.deepEqual(result.ratchet, [{ kind: 'literal', count: 2, baseline: 1 }]);
  });

  test('flags a count under its baseline, so it is lowered', () => {
    const result = coverage(inventoryOf(literal), { baseline: { literal: 4, duplicate: 0 } });
    assert.deepEqual(result.ratchet, [{ kind: 'literal', count: 1, baseline: 4 }]);
  });

  test('takes a missing baseline as 0', () => {
    const result = coverage(inventoryOf(duplicate), {});
    assert.deepEqual(result.ratchet, [{ kind: 'duplicate', count: 1, baseline: 0 }]);
  });

  test('does not count a finding that a line with its kind excuses', () => {
    const result = coverage(inventoryOf(literal, inline), {
      excused: [{ match: 'a.css', kinds: ['literal'], reason: 'brand colour' }],
      baseline: { inline: 1 },
    });
    assert.deepEqual(idsOf(result.excused), [literal.id]);
    assert.equal(result.counts.literal, 0);
    assert.deepEqual(result.ratchet, []);
    assert.deepEqual(result.unused, []);
  });

  test('does not excuse a finding by a line without kinds', () => {
    const result = coverage(inventoryOf(literal), {
      excused: [{ match: 'a.css', reason: 'whole file' }],
      baseline: { literal: 1 },
    });
    assert.equal(result.counts.literal, 1);
    assert.equal(result.excused.length, 0);
    assert.equal(result.unused.length, 1);
  });
});
