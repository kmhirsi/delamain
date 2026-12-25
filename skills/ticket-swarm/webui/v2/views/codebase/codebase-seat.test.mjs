import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { branchSeen, routeNow, seated, seatedHash } = await import('./codebase-seat.mjs');

test('the Architecture view reads its own address as it is', () => {
  const { view, arg, query, feature } = routeNow('#codebase/ui?lens=quality');

  assert.deepEqual([view, arg, query.lens, feature], ['codebase', 'ui', 'quality', null]);
});

test('inside a feature it reads the place and the lens from the address of the feature', () => {
  const seat = routeNow('#feature/7?lens=code&place=ui&show=quality');

  assert.deepEqual([seat.view, seat.arg, seat.feature, seat.query.lens], ['codebase', 'ui', 7, 'quality']);
  assert.equal(routeNow('#feature/7?lens=code').query.lens, 'changes');
  assert.equal(routeNow('#feature/7?lens=code&show=structure').query.lens, undefined);
});

test('it is nowhere on another lens, on the agreed plan and on another view', () => {
  for (const hash of ['#feature/7?lens=ui', '#feature/7?lens=code&as=agreed', '#feature/loose?lens=code', '#inbox']) {
    assert.deepEqual([routeNow(hash).view, routeNow(hash).feature], [null, null]);
  }
});

test('it is seated inside a feature only, where a draft of the chat of the view has no place', () => {
  assert.equal(seated('#feature/7?lens=code&as=built'), true);
  assert.equal(seated(seatedHash(7, ['ui'], { lens: 'quality' })), true);
  for (const hash of [
    '#codebase',
    '#codebase/ui?lens=quality',
    '#feature/7?lens=code&as=agreed',
    '#feature/7',
    '#plan/x',
  ]) {
    assert.equal(seated(hash), false);
  }
});

test('an address written for a feature reads back the same', () => {
  const { arg, feature, query } = routeNow(seatedHash(7, ['ui', 'board'], { lens: 'quality', sel: 'x' }));

  assert.deepEqual([arg, feature, query.lens, query.sel], ['ui/board', 7, 'quality', 'x']);
  assert.equal(routeNow(seatedHash(7, [], {})).query.lens, undefined);
  assert.equal(routeNow(seatedHash(7, [], { lens: 'changes' })).query.lens, 'changes');
});

test('the branch that it draws is the one of the feature', () => {
  const head = { branches: [{ name: 'parent/7', sha: 'abc' }] };

  assert.deepEqual(branchSeen(head, 7), { name: 'parent/7', sha: 'abc', checkedOut: false, query: 'parent/7' });
  assert.notEqual(branchSeen(head, 8)?.name, 'parent/8');
});
