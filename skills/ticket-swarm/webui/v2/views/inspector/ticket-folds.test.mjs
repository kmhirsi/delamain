import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeOf } from './ticket-folds.mjs';

const lines = ['+const total = sum(items);', '-const total = 0;', ' return total;', '+export default total;'];

test('changeOf counts the added and removed lines of a file', () => {
  const change = changeOf({ added: 2, removed: 1, lines });
  assert.equal(change.added, 2);
  assert.equal(change.removed, 1);
});

test('changeOf keeps every changed line in the hunks, in order', () => {
  const change = changeOf({ added: 2, removed: 1, lines });
  const kept = change.hunks.flatMap((hunk) => hunk.lines);
  assert.deepEqual(kept, lines);
});

test('changeOf gives each hunk numbered old and new starts', () => {
  const change = changeOf({ added: 2, removed: 1, lines });
  assert.ok(change.hunks.length >= 1);
  for (const hunk of change.hunks) {
    assert.equal(typeof hunk.old, 'number');
    assert.equal(typeof hunk.new, 'number');
    assert.ok(Array.isArray(hunk.lines));
  }
});

test('changeOf of a file with no changed lines has no added or removed count', () => {
  const change = changeOf({ added: 0, removed: 0, lines: [] });
  assert.equal(change.added, 0);
  assert.equal(change.removed, 0);
  assert.deepEqual(
    change.hunks.flatMap((hunk) => hunk.lines),
    [],
  );
});
