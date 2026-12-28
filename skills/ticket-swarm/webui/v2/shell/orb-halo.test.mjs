import assert from 'node:assert/strict';
import test from 'node:test';
import { HALOS, Halo, gaugeInk, haloCount } from './orb-halo.mjs';

const far = (dot, size) => Math.hypot(dot.x - size / 2, dot.y - size / 2);

test('a halo is a ring of dots round the centre of the orb, inside its canvas', () => {
  for (const size of [20, 40, 64, 96]) {
    const halo = new Halo();
    halo.step({ halo: 'open' }, 0, true);
    const dots = halo.dots(size, 0);
    assert.equal(dots.length, haloCount(size));
    for (const dot of dots) {
      assert.ok(Math.abs(far(dot, size) - size * 0.47) < 1e-9, `a dot of the ${size} px halo is off the ring`);
      assert.ok(far(dot, size) + dot.r <= size / 2 + 0.75, `a dot of the ${size} px halo is cut by the canvas`);
      assert.equal(dot.ink, 'blue');
      assert.equal(dot.share, 1);
    }
  }
});

test('each state has its halo, and an unknown one draws nothing', () => {
  for (const [name, { ink }] of Object.entries(HALOS)) {
    const halo = new Halo();
    halo.step({ halo: name }, 0, true);
    assert.ok(
      halo.dots(40, 0).every((dot) => dot.ink === ink),
      name,
    );
  }
  const none = new Halo();
  none.step({ halo: 'no such state' }, 0, true);
  assert.deepEqual(none.dots(40, 0), []);
});

test('a halo fades in over a fifth of a second and stays', () => {
  const halo = new Halo();
  halo.step({}, 0, true);
  assert.equal(halo.step({ halo: 'dead' }, 0.1), true);
  const half = halo.dots(40, 0)[0].a;
  assert.equal(halo.step({ halo: 'dead' }, 0.1), false);
  const full = halo.dots(40, 0)[0].a;
  assert.ok(half > 0.25 && half < 0.37, `half way it shows ${half}`);
  assert.ok(Math.abs(full - 0.62) < 1e-9, `at rest it shows ${full}`);
});

test('one halo fades out before the next fades in', () => {
  const halo = new Halo();
  halo.step({ halo: 'dead' }, 0, true);
  halo.step({ halo: 'open' }, 0.1);
  assert.ok(halo.dots(40, 0).every((dot) => dot.ink === 'red'));
  halo.step({ halo: 'open' }, 0.1);
  assert.deepEqual(halo.dots(40, 0), []);
  halo.step({ halo: 'open' }, 0.1);
  assert.ok(halo.dots(40, 0).every((dot) => dot.ink === 'blue'));
});

test('a halo that calls keeps turning, and its light goes round once a lap', () => {
  const halo = new Halo();
  halo.step({ halo: 'call' }, 0, true);
  assert.equal(halo.step({ halo: 'call' }, 0.016), true);
  const brightest = (time) => {
    const dots = halo.dots(40, time);
    return dots.indexOf(dots.reduce((a, b) => (b.a > a.a ? b : a)));
  };
  const n = haloCount(40);
  const start = brightest(0);
  assert.equal(brightest(HALOS.call.lap), start);
  assert.equal(brightest(HALOS.call.lap / 4), (start + Math.round(n / 4)) % n);
  const still = new Halo();
  still.step({ halo: 'stuck' }, 0, true);
  assert.equal(still.step({ halo: 'stuck' }, 0.016), false);
});

test('the gauge fills clockwise from the top by its share', () => {
  const halo = new Halo();
  halo.step({ gauge: 0.5 }, 0, true);
  const dots = halo.dots(64, 0);
  const n = haloCount(64);
  assert.equal(dots.length, n / 2);
  assert.ok(Math.abs(dots[0].x - 32) < 1e-9 && dots[0].y < 32, 'the first dot is not at the top');
  assert.ok(dots[1].x > 32, 'the gauge fills anticlockwise');
  assert.ok(
    dots.every((dot) => dot.x >= 32 - 1e-9),
    'half a gauge leaves the right half',
  );
  const empty = new Halo();
  empty.step({ gauge: null }, 0, true);
  assert.deepEqual(empty.dots(64, 0), []);
});

test('the gauge eases to a new share and then rests', () => {
  const halo = new Halo();
  halo.step({ gauge: 0.2 }, 0, true);
  assert.equal(halo.step({ gauge: 0.8 }, 0.016), true);
  assert.ok(halo.fill > 0.2 && halo.fill < 0.8);
  let moving = true;
  for (let i = 0; i < 240 && moving; i++) {
    moving = halo.step({ gauge: 0.8 }, 0.016);
  }
  assert.equal(moving, false);
  assert.equal(halo.fill, 0.8);
});

test('the gauge is blue, amber from 70% and red from 90%', () => {
  assert.equal(gaugeInk(0.3), 'blue');
  assert.equal(gaugeInk(0.7), 'amber');
  assert.equal(gaugeInk(0.89), 'amber');
  assert.equal(gaugeInk(0.9), 'red');
  const halo = new Halo();
  halo.step({ gauge: 0.95 }, 0, true);
  assert.ok(halo.dots(64, 0).every((dot) => dot.ink === 'red'));
});

test('a state halo hides the gauge while it shows', () => {
  const halo = new Halo();
  halo.step({ gauge: 0.5, halo: 'invite' }, 0, true);
  const dots = halo.dots(64, 0);
  assert.equal(dots.length, haloCount(64));
  assert.ok(dots.every((dot) => dot.ink === 'blue'));
});

test('a halo that asks turns three times and then stands still, and is still at once in a still picture', () => {
  const halo = new Halo();
  halo.step({ halo: 'ask' }, 0.2);
  const { lap, laps } = HALOS.ask;
  assert.equal(laps, 3);
  assert.equal(halo.step({ halo: 'ask' }, lap * laps - 0.4), true);
  assert.equal(halo.step({ halo: 'ask' }, 0.5), false);
  assert.equal(new Set(halo.dots(40, 0).map((dot) => dot.a)).size, 1);
  const still = new Halo();
  assert.equal(still.step({ halo: 'ask' }, 0, true), false);
});
