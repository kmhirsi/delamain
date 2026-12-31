import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  closeTab,
  emptyLayout,
  focused,
  keepTab,
  moveTab,
  openPaths,
  openTab,
  readLayout,
  sizedPair,
  splitTo,
} from './layout.mjs';
import { diffLines, kindOfHunk } from './line-diff.mjs';

const tabs = (layout) =>
  layout.columns.map((column) =>
    column.groups.map((group) => group.tabs.map((tab) => `${tab.path}${tab.peek ? '?' : ''}`).join(' ')),
  );

test('a peek is replaced by the next peek until it is kept', () => {
  let layout = openTab(emptyLayout(), 'a', { peek: true });
  layout = openTab(layout, 'b', { peek: true });
  assert.deepEqual(tabs(layout), [['b?']]);
  layout = openTab(keepTab(layout, 'b'), 'c', { peek: true });
  assert.deepEqual(tabs(layout), [['b c?']]);
  assert.deepEqual(tabs(openTab(layout, 'c')), [['b c']]);
});

test('files split to the side and below, move, and an empty panel goes away', () => {
  let layout = openTab(openTab(emptyLayout(), 'a'), 'b');
  layout = splitTo(layout, 1, 'b', 'right');
  assert.deepEqual(tabs(layout), [['a b'], ['b']]);
  layout = splitTo(layout, layout.focus, 'c', 'below');
  assert.deepEqual(tabs(layout), [['a b'], ['b', 'c']]);
  layout = moveTab(layout, { from: layout.focus, path: 'c', to: 1 });
  assert.deepEqual(tabs(layout), [['a b c'], ['b']]);
  assert.equal(focused(layout).at, 'c');
  layout = closeTab(layout, 2, 'b');
  assert.deepEqual(tabs(layout), [['a b c']]);
  assert.deepEqual(openPaths(layout), ['a', 'b', 'c']);
  layout = moveTab(layout, { from: 1, path: 'a', to: 1, side: 'right' });
  assert.deepEqual(tabs(layout), [['b c'], ['a']]);
});

test('closing the last file leaves one empty panel, and a broken memory starts anew', () => {
  assert.deepEqual(tabs(closeTab(openTab(emptyLayout(), 'a'), 1, 'a')), [['']]);
  assert.deepEqual(readLayout({ columns: [{ size: 1, groups: [] }] }), emptyLayout());
  assert.deepEqual(readLayout(null), emptyLayout());
  const layout = openTab(emptyLayout(), 'a');
  assert.equal(readLayout(layout), layout);
  assert.deepEqual(sizedPair([1, 1, 1], 0, 0.01), [0.3, 1.7, 1]);
});

const split = (text) => [...text];

const patched = (a, b) => {
  const out = [];
  let from = 0;
  for (const hunk of diffLines(a, b)) {
    out.push(...a.slice(from, hunk.from), ...b.slice(hunk.at, hunk.until));
    from = hunk.to;
  }
  return [...out, ...a.slice(from)];
};

test('the changed lines are the fewest that turn one text into the other', () => {
  assert.deepEqual(diffLines(split('abcd'), split('abXd')), [{ from: 2, to: 3, at: 2, until: 3 }]);
  assert.deepEqual(diffLines(split('abc'), split('abc')), []);
  assert.deepEqual(diffLines(split('ac'), split('abc')).map(kindOfHunk), ['added']);
  assert.deepEqual(diffLines(split('abc'), split('ac')).map(kindOfHunk), ['removed']);
  let seed = 7;
  const next = () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed;
  };
  for (let turn = 0; turn < 300; turn++) {
    const [a, b] = [0, 0].map(() => Array.from({ length: next() % 12 }, () => 'abcd'[next() % 4]));
    assert.deepEqual(patched(a, b), b, `${a} to ${b}`);
  }
});
