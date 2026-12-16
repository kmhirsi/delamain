import assert from 'node:assert/strict';
import test from 'node:test';
import { add } from '../src/sum.js';

test('covered: adds two numbers', () => {
  assert.equal(add(2, 3), 5);
});

test('fails: adds wrongly', () => {
  assert.equal(add(2, 2), 5);
});
