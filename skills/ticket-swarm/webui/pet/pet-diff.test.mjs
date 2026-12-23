import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromPatch, lineDiff, newFile } from './pet-diff.mjs';

const text = (lines) => `${lines.join('\n')}\n`;
const numbers = (n, from = 1) => Array.from({ length: n }, (_, i) => `line ${i + from}`);

test('a changed line comes with the lines around it and where it starts', () => {
  const before = numbers(10);
  const after = before.with(5, 'line six');
  const diff = lineDiff(text(before), text(after));
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  assert.equal(diff.cut, false);
  assert.deepEqual(diff.hunks, [
    {
      old: 3,
      new: 3,
      lines: [' line 3', ' line 4', ' line 5', '-line 6', '+line six', ' line 7', ' line 8', ' line 9'],
    },
  ]);
});

test('changes far apart make two hunks, close ones make one', () => {
  const before = numbers(30);
  const far = lineDiff(text(before), text(before.with(2, 'a').with(25, 'b')));
  assert.equal(far.hunks.length, 2);
  assert.deepEqual([far.hunks[0].old, far.hunks[1].old], [1, 23]);
  const close = lineDiff(text(before), text(before.with(2, 'a').with(6, 'b')));
  assert.equal(close.hunks.length, 1);
});

test('added and removed lines keep the numbers of both sides', () => {
  const before = numbers(6);
  const after = [...before.slice(0, 2), 'new a', 'new b', ...before.slice(2, 5)];
  const diff = lineDiff(text(before), text(after), { context: 1 });
  assert.equal(diff.added, 2);
  assert.equal(diff.removed, 1);
  assert.deepEqual(diff.hunks[0], { old: 2, new: 2, lines: [' line 2', '+new a', '+new b', ' line 3'] });
  assert.deepEqual(diff.hunks[1], { old: 5, new: 7, lines: [' line 5', '-line 6'] });
});

test('the same text gives no hunk, and an edit of a snippet has no line numbers', () => {
  assert.deepEqual(lineDiff('a\nb', 'a\nb'), { added: 0, removed: 0, hunks: [], cut: false });
  const snippet = lineDiff('const a = 1;', 'const a = 2;', { numbered: false });
  assert.deepEqual(snippet.hunks, [{ old: null, new: null, lines: ['-const a = 1;', '+const a = 2;'] }]);
});

test('a new file is all added lines, cut when it is long, and Windows line ends are dropped', () => {
  const made = newFile('one\r\ntwo\r\n');
  assert.deepEqual(made, { added: 2, removed: 0, hunks: [{ old: null, new: 1, lines: ['+one', '+two'] }], cut: false });
  const long = newFile(text(numbers(500)), { max: 50 });
  assert.equal(long.added, 500);
  assert.equal(long.hunks[0].lines.length, 50);
  assert.equal(long.cut, true);
  assert.deepEqual(newFile(''), { added: 0, removed: 0, hunks: [{ old: null, new: 1, lines: [] }], cut: false });
});

test('a patch of the agent keeps its line numbers and counts', () => {
  const diff = fromPatch([
    {
      oldStart: 4,
      oldLines: 2,
      newStart: 4,
      newLines: 3,
      lines: [' a', '-b', '+c', '+d', '\\ No newline at end of file'],
    },
  ]);
  assert.deepEqual(diff, {
    added: 2,
    removed: 1,
    hunks: [{ old: 4, new: 4, lines: [' a', '-b', '+c', '+d'] }],
    cut: false,
  });
  assert.deepEqual(fromPatch(null), { added: 0, removed: 0, hunks: [], cut: false });
});

test('two very long texts still give a diff, as a full replace', () => {
  const diff = lineDiff(text(numbers(900)), text(numbers(900, 2000)), { max: 20 });
  assert.equal(diff.added, 900);
  assert.equal(diff.removed, 900);
  assert.equal(diff.cut, true);
  assert.equal(diff.hunks[0].lines.length, 20);
});
