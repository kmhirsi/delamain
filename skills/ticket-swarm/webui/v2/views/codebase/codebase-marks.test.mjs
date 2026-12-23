import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ICONS, MARK_GAP, MARK_MOST, MARKS, markLeft, markStrip, marksOf } from './codebase-marks.mjs';

const users = (...parts) => parts.map((part) => ({ part, files: [`${part}.mjs`] }));

void test('a system with a door has the door mark, and it names the door', () => {
  const marks = marksOf({ name: 'GitHub', door: 'Board', users: users('Board', 'Runner', 'Web UI server') });
  assert.deepEqual(
    marks.map((one) => one.id),
    ['door'],
  );
  assert.match(marks[0].says, /through Board/u);
});

void test('a system that three parts reach with no door has the warning, and it names them', () => {
  const marks = marksOf({ name: 'git', door: null, users: users('Runner', 'Board', 'Health checks') });
  assert.deepEqual(
    marks.map((one) => one.id),
    ['no-door'],
  );
  assert.match(marks[0].says, /Runner, Board and Health checks/u);
});

void test('two parts with no door are no warning, and a part that only declares its use does not count', () => {
  assert.deepEqual(marksOf({ name: 'git', users: users('Runner', 'Board') }), []);
  const declared = { part: 'Docs', files: [] };
  assert.deepEqual(marksOf({ name: 'git', users: [...users('Runner', 'Board'), declared] }), []);
});

void test('an operation that is hard to undo and that the code runs is a mark; one that no code runs is none', () => {
  const system = {
    name: 'GitHub',
    users: users('Runner'),
    operations: [
      { name: 'merge a pull request', kind: 'hard', files: ['merge.mjs'] },
      { name: 'delete a branch', kind: 'hard', files: [] },
      { name: 'read an issue', kind: 'read', files: ['issue.mjs'] },
    ],
  };
  const marks = marksOf(system);
  assert.deepEqual(
    marks.map((one) => one.id),
    ['hard'],
  );
  assert.match(marks[0].says, /merge a pull request$/u);
});

void test('what a system brings in is a mark, and the marks keep their order', () => {
  const marks = marksOf({
    name: 'GitHub',
    door: 'Board',
    brings: 'the text of issues',
    users: users('Board'),
    operations: [{ name: 'close an issue', kind: 'hard', files: ['close.mjs'] }],
  });
  assert.deepEqual(
    marks.map((one) => one.id),
    ['door', 'hard', 'brings'],
  );
  assert.match(marks[2].says, /the text of issues/u);
});

void test('no system has no mark, and every mark has a path, a tone and a word', () => {
  assert.deepEqual(marksOf(undefined), []);
  for (const mark of Object.values(MARKS)) {
    assert.match(mark.path, /^M/u);
    assert.ok(['calm', 'warn', 'bad', 'info', 'good'].includes(mark.tone));
    assert.ok(mark.word.length > 0);
  }
});

void test('the strip keeps the room of each mark at its biggest; none takes no room', () => {
  assert.equal(markStrip(0), 0);
  assert.equal(markStrip(3), 3 * (MARK_MOST + MARK_GAP) + MARK_GAP);
});

void test('marks of any size end at the right edge, side by side, inside the strip', () => {
  for (const size of [12, MARK_MOST]) {
    const lefts = [0, 1, 2].map((at) => markLeft({ right: 100, at, count: 3 }, size));
    assert.equal(lefts[2] + size, 100);
    assert.equal(lefts[1] + size + MARK_GAP, lefts[2]);
    assert.ok(lefts[0] >= 100 - markStrip(3) + MARK_GAP);
  }
});

void test('the marks of the badges and of the assets are marks of the set', () => {
  for (const id of ['ban', 'no-face', 'stray', 'asset']) {
    assert.ok(MARKS[id], `${id} is a mark`);
  }
  assert.equal(MARKS.ban.tone, 'bad');
  assert.equal(MARKS['no-face'].tone, 'warn');
  assert.equal(MARKS.stray.tone, 'warn');
});

void test('a system never has the mark of a badge', () => {
  const system = { name: 'GitHub', door: 'Board', brings: 'issues', users: users('Board'), operations: [] };
  const badges = new Set(['ban', 'no-face', 'stray', 'asset']);
  assert.ok(marksOf(system).every((mark) => !badges.has(mark.id)));
});

void test('each icon of the head and the tiers is a path', () => {
  const ids = ['user', 'front', 'middle', 'plumbing', 'back', 'outside', 'tests', 'data', 'open'];
  for (const id of ids) {
    assert.ok(ICONS[id], `${id} has an icon`);
  }
  for (const path of Object.values(ICONS)) {
    assert.match(path, /^M/u);
  }
});
