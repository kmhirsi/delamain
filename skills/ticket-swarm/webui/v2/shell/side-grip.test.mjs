import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIDE, fitSide, keepSide, keptSide, keyedSide, sideMost } from './side-grip.mjs';

function shelf() {
  const kept = new Map();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
}

void test('a width is kept for each repo and each chat, and a reset forgets it', () => {
  const storage = shelf();
  keepSide('C:/one', 'plan', 500, storage);
  keepSide('C:/one', 'agents', 400, storage);
  keepSide('C:/two', 'plan', 360, storage);
  assert.equal(keptSide('C:/one', 'plan', storage), 500);
  assert.equal(keptSide('C:/one', 'agents', storage), 400);
  assert.equal(keptSide('C:/two', 'plan', storage), 360);
  assert.equal(keptSide('C:/three', 'plan', storage), null);
  keepSide('C:/one', 'plan', null, storage);
  assert.equal(keptSide('C:/one', 'plan', storage), null);
  assert.equal(keptSide('C:/one', 'agents', storage), 400);
});

void test('a store that cannot be read or written gives the usual width', () => {
  const broken = {
    getItem: () => '{',
    setItem() {
      throw new Error('full');
    },
  };
  assert.equal(keptSide('repo', 'plan', broken), null);
  assert.equal(keepSide('repo', 'plan', 400, broken), false);
});

void test('the chat keeps a readable width and leaves room for the stage', () => {
  assert.equal(fitSide(10, 1600), SIDE.min);
  assert.equal(fitSide(5000, 1600), 1600 - SIDE.stage);
  assert.equal(fitSide(480.4, 1600), 480);
  assert.equal(sideMost(400), SIDE.min, 'a room too small for both');
});

void test('the arrows move the edge the way they point, on either side', () => {
  const right = { width: 400, room: 1600, side: 'right' };
  const left = { ...right, side: 'left' };
  assert.equal(keyedSide('ArrowLeft', false, right), 416);
  assert.equal(keyedSide('ArrowRight', false, right), 384);
  assert.equal(keyedSide('ArrowRight', false, left), 416);
  assert.equal(keyedSide('ArrowLeft', true, right), 464);
  assert.equal(keyedSide('Home', false, right), SIDE.min);
  assert.equal(keyedSide('End', false, right), 1600 - SIDE.stage);
  assert.equal(keyedSide('a', false, right), null);
});
