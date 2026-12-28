import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTS } from './orb-acts.mjs';
import { Orb, dotCount } from './orb-engine.mjs';
import { FORMS, ROLE_FORMS, formOf, pointsOf } from './orb-forms.mjs';

const SIZES = [14, 20, 32, 60, 108];
const MOST = 1.35;

function badDot(dots, size) {
  return dots.find(
    ({ x, y, r, a, heat }) =>
      ![x, y, r, a, heat].every(Number.isFinite) ||
      r <= 0 ||
      a < 0 ||
      a > 1 ||
      Math.hypot(x - size / 2, y - size / 2) > (size / 2) * MOST,
  );
}

const places = (orb) => orb.step(0).map(({ x, y }) => [x, y]);

const farthest = (before, after) =>
  Math.max(...after.map(([x, y]) => Math.min(...before.map(([a, b]) => Math.hypot(a - x, b - y)))));

void test('each role has its own form, and any other is the plain ball', () => {
  const forms = Object.values(ROLE_FORMS);
  assert.equal(new Set(forms).size, forms.length);
  assert.ok(!forms.includes('sphere'));
  for (const role of ['agent', 'planner', 'runner', 'toString', undefined]) {
    assert.equal(formOf(role, 'reasoning'), 'sphere', String(role));
  }
});

void test('an orb at rest wears the mark, one that ends a tick or a cross, whatever its role', () => {
  assert.equal(formOf('agent', 'resting'), 'hive');
  assert.equal(formOf('coder', 'done'), 'tick');
  assert.equal(formOf('coder', 'failed'), 'cross');
  assert.equal(formOf('coder', 'writing'), 'orbits');
});

void test('every form places every dot of every size', () => {
  for (const form of Object.keys(FORMS)) {
    for (const size of SIZES) {
      assert.equal(pointsOf(form, dotCount(size)).length, dotCount(size), `${form} at ${size}`);
    }
  }
});

void test('every act on every form at every size draws inside its box, at each moment', () => {
  for (const form of Object.keys(FORMS)) {
    for (const act of Object.keys(ACTS)) {
      for (const size of SIZES) {
        const orb = new Orb({ size, form, act, seed: 1.3 });
        orb.set({ progress: 0.4, ahead: 2 });
        for (let i = 0; i < 40; i++) {
          const bad = badDot(orb.step(0.09), size);
          assert.equal(bad, undefined, `${form} ${act} at ${size}: ${JSON.stringify(bad)}`);
        }
      }
    }
  }
});

void test('a change of form and act moves the dots: none jumps', () => {
  for (const [form, act] of [
    ['tick', 'done'],
    ['hive', 'resting'],
    ['orbits', 'writing'],
  ]) {
    const orb = new Orb({ size: 60, form: 'sphere', act: 'reasoning' });
    for (let i = 0; i < 30; i++) {
      orb.step(1 / 60);
    }
    const before = places(orb);
    orb.set({ form, act });
    assert.ok(farthest(before, places(orb)) < 1.5, `the first frame of ${form} is where the last one was`);
    let last = places(orb);
    for (let i = 0; i < 90; i++) {
      orb.step(1 / 60);
      const now = places(orb);
      assert.ok(farthest(last, now) < 10, `${form}, frame ${i}`);
      last = now;
    }
  }
});

void test('a change in the middle of a change does not jump either', () => {
  const orb = new Orb({ size: 60, form: 'sphere', act: 'reasoning' });
  orb.set({ form: 'orbits', act: 'writing' });
  for (let i = 0; i < 20; i++) {
    orb.step(1 / 60);
  }
  const before = places(orb);
  orb.set({ form: 'tick', act: 'done' });
  assert.ok(farthest(before, places(orb)) < 6);
});

void test('in an orbit nothing circles a bare orb', () => {
  for (const act of Object.keys(ACTS).filter((name) => ACTS[name].around)) {
    const drawn = [true, false].map((bare) => {
      const orb = new Orb({ size: 14, form: 'orbits', act, bare });
      orb.set({ ahead: 2 });
      return orb.step(0.1).length;
    });
    assert.equal(drawn[0], dotCount(14), act);
    assert.ok(drawn[1] > drawn[0], act);
  }
});

void test('a bead for each wait ahead, and one for the orb itself', () => {
  for (const ahead of [0, 1, 3]) {
    const orb = new Orb({ size: 40, act: 'waiting' });
    orb.set({ ahead });
    assert.equal(orb.settle().filter(({ ink }) => ink === 'amber').length, ahead + 1);
  }
});

void test('a still orb comes to rest, and a live one never does', () => {
  const still = new Orb({ still: true });
  const live = new Orb();
  still.step(0.1);
  live.step(0.1);
  assert.ok(still.rests);
  assert.ok(!live.rests);
});

void test('settle gives the finished picture at once: the fill, the tick, the place in line', () => {
  const orb = new Orb({ size: 60, form: 'sphere', act: 'reasoning' });
  orb.set({ act: 'testing', progress: 0.5 });
  orb.settle();
  assert.equal(orb.fill, 0.5);
  orb.set({ form: 'tick', act: 'done', progress: null });
  const once = orb.settle().map(({ x, y }) => [x, y]);
  assert.ok(orb.settle().every(({ ink }) => ink === 'green'));
  assert.ok(farthest(once, places(orb)) < 0.01);
});

const place = ({ x, y }) => Math.round((Math.atan2(-y, x) / Math.PI) * 4 + 10) % 8;

void test('a plan is a dial of eight beads: green behind its station, blue on it, grey after it', () => {
  for (let at = 0; at < 8; at++) {
    const form = formOf('plan', 'resting', at);
    assert.equal(form, `dial-${at}`);
    const inks = pointsOf(form, dotCount(28))
      .filter(({ tone }) => tone)
      .toSorted((a, b) => place(a) - place(b))
      .map(({ tone }) => tone);
    const wanted = Array.from({ length: 8 }, (_, i) => (i < at ? 'green' : i === at ? 'blue' : 'grey'));
    assert.deepEqual(inks, wanted);
  }
});
