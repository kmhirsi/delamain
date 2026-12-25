import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extrasFor, seatHash, seatOf, setExtras } from './seat.mjs';

test('a view that is open by itself reads its own address and has no host', () => {
  assert.deepEqual(seatOf('#codebase/ui?lens=quality'), {
    view: 'codebase',
    arg: 'ui',
    query: { lens: 'quality' },
    host: null,
  });
  assert.equal(seatOf('#design/plan?step=quick').host, null);
});

test('a feature and a plan seat the same three views', () => {
  for (const [part, view, own] of [
    ['code', 'codebase', 'place'],
    ['story', 'design', 'walk'],
    ['ui', 'ui', 'part'],
  ]) {
    const inFeature = seatOf(`#feature/7?lens=${part}&${own}=one&show=x`);
    const inPlan = seatOf(`#plan/dark-mode?tab=${part}&${own}=one&show=x`);

    assert.deepEqual(inFeature, { view, arg: 'one', query: { show: 'x' }, host: { view: 'feature', id: 7 } });
    assert.deepEqual(inPlan, { view, arg: 'one', query: { show: 'x' }, host: { view: 'plan', id: 'dark-mode' } });
  }
});

test('no view is seated on the tickets, on the demo, on another part of a plan or on another view', () => {
  for (const hash of ['#feature/7', '#feature/7?lens=demo', '#feature/loose?lens=code', '#plan/x?tab=spec', '#inbox']) {
    assert.deepEqual([seatOf(hash).view, seatOf(hash).host], [null, null]);
  }
});

test('an address written for a host reads back the same', () => {
  const host = { view: 'plan', id: 'dark mode' };
  const seat = seatOf(seatHash({ view: 'plan', id: 'dark-mode' }, 'design', 'theme', { step: 'two', none: null }));

  assert.deepEqual([seat.view, seat.arg, seat.query], ['design', 'theme', { step: 'two' }]);
  assert.equal(seatHash(host, 'ui'), '#plan/dark%20mode?tab=ui');
});

test('what a host keeps in its address for itself never reaches the view', () => {
  assert.deepEqual(seatOf('#plan/x?tab=code&auto=on&place=ui').query, {});
  assert.deepEqual(seatOf('#feature/7?lens=code&as=agreed&at=pr').query, {});
});

test('the extras of a host show only while the view is seated', () => {
  const was = globalThis.location;
  setExtras('codebase', { items: [] });
  try {
    globalThis.location = { hash: '#codebase' };
    assert.equal(extrasFor('codebase'), null);
    globalThis.location = { hash: '#feature/7?lens=code' };
    assert.deepEqual(extrasFor('codebase'), { items: [] });
    setExtras('codebase', null);
    assert.equal(extrasFor('codebase'), null);
  } finally {
    globalThis.location = was;
  }
});
