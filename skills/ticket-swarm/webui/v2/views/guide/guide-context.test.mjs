import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideContext } from './guide-context.mjs';
import { RAIL } from './guide.mjs';

const rail = [
  [
    'Start',
    [
      ['start', 'Getting started'],
      ['views', 'The views'],
    ],
  ],
  ['Reference', [['words', 'Words']]],
];

test('the open section is named with its group', () => {
  const seen = guideContext({ arg: 'words', rail });

  assert.equal(seen.title, 'Guide: Words');
  assert.deepEqual(seen.items[0].lines, ['The owner reads the section Words of the Guide, in the group Reference.']);
});

test('an unknown section falls back to the first one and all sections are listed', () => {
  const seen = guideContext({ arg: 'nope', rail });

  assert.equal(seen.items[0].detail, 'Getting started');
  assert.equal(seen.items[1].detail, '3 sections');
  assert.deepEqual(seen.items[1].lines, ['The Guide has these sections: Getting started, The views, Words.']);
});

test('the real rail gives a section for every id', () => {
  for (const [, links] of RAIL) {
    for (const [id, name] of links) {
      assert.equal(guideContext({ arg: id, rail: RAIL }).items[0].detail, name);
    }
  }
});
