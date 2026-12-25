import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';
import { setExtras } from '../../shell/seat.mjs';

const { agreedNow, branchSeen, firstLens, routeNow, seated, seatedHash } = await import('./codebase-seat.mjs');
const { hashOf, stepOut } = await import('./codebase-focus.mjs');

const IMPACT = { files: [], interfaces: [] };
const HOSTS = [
  ['#feature/7?lens=code', { view: 'feature', id: 7 }],
  ['#plan/dark-mode?tab=code', { view: 'plan', id: 'dark-mode' }],
];
const was = globalThis.location;

function at(hash, extras = null) {
  globalThis.location = { hash };
  setExtras('codebase', extras);
}

function lensWith(extras) {
  at('#feature/7?lens=code', extras);
  return [firstLens(), routeNow().query.lens ?? null, agreedNow() !== null];
}

function sideWith(side, extras) {
  at(`#feature/7?lens=code&as=${side}`, extras);
  return routeNow().query;
}

afterEach(() => {
  globalThis.location = was;
  setExtras('codebase', null);
});

test('the Architecture view reads its own address as it is', () => {
  const { view, arg, query, host, feature } = routeNow('#codebase/ui?lens=quality');

  assert.deepEqual([view, arg, query.lens, host, feature], ['codebase', 'ui', 'quality', null, null]);
});

test('in a feature and in a plan it reads the place and the lens from the address of the host', () => {
  for (const [hash, host] of HOSTS) {
    at(hash);
    const seat = routeNow(`${hash}&place=ui&show=quality`);

    assert.deepEqual([seat.view, seat.arg, seat.host, seat.query], ['codebase', 'ui', host, { lens: 'quality' }]);
    assert.equal(seat.feature, host.view === 'feature' ? 7 : null);
  }
});

test('the first lens is the contract, else the changes of a branch, else the structure', () => {
  assert.deepEqual(lensWith({ impact: IMPACT, branch: 'parent/7' }), ['contract', 'contract', true]);
  assert.deepEqual(lensWith({ impact: null, branch: 'parent/7' }), ['changes', 'changes', false]);
  assert.deepEqual(lensWith({ impact: null, branch: null }), ['structure', null, false]);
  assert.deepEqual(lensWith(null), ['structure', null, false]);
});

test('the old addresses of a side open its lens, and with no contract the first lens', () => {
  assert.deepEqual(sideWith('built', { impact: IMPACT, branch: 'parent/7' }), { lens: 'changes' });
  assert.deepEqual(sideWith('agreed', { impact: IMPACT, branch: 'parent/7' }), { lens: 'contract' });
  assert.deepEqual(sideWith('agreed', { impact: null, branch: 'parent/7' }), { lens: 'changes' });
});

test('the contract is of a host only: the view alone has none', () => {
  at('#codebase?lens=contract', { impact: IMPACT, branch: 'parent/7' });

  assert.equal(agreedNow(), null);
  assert.equal(branchSeen({ branches: [{ name: 'parent/7', sha: 'abc' }], sha: 'one' }).sha, 'one');
});

test('it is seated in a feature and in a plan, on the Architecture part alone', () => {
  for (const [hash] of HOSTS) {
    assert.equal(seated(hash), true);
  }
  for (const hash of [
    '#codebase',
    '#codebase/ui?lens=quality',
    '#feature/7',
    '#feature/7?lens=ui',
    '#plan/x',
    '#inbox',
  ]) {
    assert.equal(seated(hash), false);
  }
  assert.deepEqual([routeNow('#feature/7?lens=ui').view, routeNow('#feature/7?lens=ui').host], [null, null]);
});

test('an address written for a host reads back the same, and leaves the first lens out', () => {
  for (const [hash, host] of HOSTS) {
    at(hash, { impact: IMPACT, branch: null });
    const { arg, query } = routeNow(seatedHash(host, ['ui', 'board'], { lens: 'quality', file: 'x' }));

    assert.deepEqual([arg, query], ['ui/board', { lens: 'quality', file: 'x' }]);
    assert.equal(routeNow(seatedHash(host, [], {})).query.lens, undefined);
    assert.equal(seatedHash(host, [], { lens: 'contract' }), hash);
  }
});

test('the links and the way out stay in the host', () => {
  for (const [hash] of HOSTS) {
    at(`${hash}&place=ui%2Fboard&file=x`, { impact: IMPACT, branch: null });

    assert.equal(hashOf({ part: 'ui' }, routeNow().query), `${hash}&place=ui&file=x`);
    assert.equal(stepOut(routeNow()), `${hash}&place=ui`);
    globalThis.location = { hash: `${hash}&place=ui` };
    assert.equal(stepOut(routeNow()), hash);
    globalThis.location = { hash };
    assert.equal(stepOut(routeNow()), null);
  }
});

test('the branch that it draws is the one the host names, else the viewed one', () => {
  const head = { sha: 'one', branches: [{ name: 'parent/7', sha: 'abc' }] };
  const seen = (branch) => {
    at('#feature/7?lens=code', { impact: null, branch });
    return branchSeen(head);
  };

  assert.deepEqual(seen('parent/7'), { name: 'parent/7', sha: 'abc', checkedOut: false, query: 'parent/7' });
  assert.equal(seen('parent/8').sha, 'one');
  assert.equal(seen(null).sha, 'one');
});
