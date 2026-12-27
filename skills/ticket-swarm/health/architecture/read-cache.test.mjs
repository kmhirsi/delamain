import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digestOf, readCache } from './read-cache.mjs';

test('a key is made once, and again only under another key', () => {
  const cache = readCache();
  const made = [];
  const read = (text) =>
    cache.get(`a.mjs\n${digestOf(text)}`, () => {
      made.push(text);
      return text.length;
    });
  cache.begin();
  assert.deepEqual([read('one'), read('one'), read('three'), read('one')], [3, 3, 5, 3]);
  assert.deepEqual(made, ['one', 'three']);
});

test('what no build used for four builds is dropped, and what each build uses stays', () => {
  const cache = readCache();
  cache.begin();
  cache.get('used', () => 1);
  cache.get('left', () => 2);
  for (let build = 0; build < 5; build += 1) {
    cache.begin();
    cache.get('used', () => assert.fail('the used one is made again'));
  }
  assert.equal(cache.size(), 1);
  assert.equal(
    cache.get('left', () => 3),
    3,
  );
});

test('a dropped key is made again', () => {
  const cache = readCache();
  cache.get('key', () => 1);
  cache.drop('key');
  assert.equal(
    cache.get('key', () => 2),
    2,
  );
});
