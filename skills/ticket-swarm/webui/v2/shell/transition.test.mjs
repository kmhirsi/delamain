import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motionOf } from './transition.mjs';

test('the first page comes in without a move', () => {
  assert.deepEqual(motionOf(null, { view: 'home', arg: null }), { kind: 'none', dx: 0 });
});

test('a new selection on the same page does not move it', () => {
  assert.equal(motionOf({ view: 'map', arg: null }, { view: 'map', arg: null }).kind, 'none');
});

test('another item of the same page fades in place', () => {
  assert.deepEqual(motionOf({ view: 'plan', arg: 'a' }, { view: 'plan', arg: 'b' }), { kind: 'fade', dx: 0 });
});

test('pages slide in the rail order', () => {
  const down = motionOf({ view: 'home', arg: null }, { view: 'plan', arg: null });
  const up = motionOf({ view: 'plan', arg: null }, { view: 'home', arg: null });
  assert.equal(down.kind, 'slide');
  assert.ok(down.dx > 0);
  assert.ok(up.dx < 0);
});

test('a feature sits just after the Execution page', () => {
  assert.ok(motionOf({ view: 'map', arg: null }, { view: 'feature', arg: '12' }).dx > 0);
  assert.ok(motionOf({ view: 'feature', arg: '12' }, { view: 'agents', arg: null }).dx > 0);
});
