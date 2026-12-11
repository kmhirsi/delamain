// The gate mark of a ticket at the runner's gates: a ring around a flask (#314, SPEC 4.5 and 4.9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../v2/views/agents/agent-test-dom.mjs';

const { gateMark, updateGateMark } = await import('../v2/views/feature/gate-mark.mjs').catch(() => ({}));

const count = (pct, over = {}) => ({
  mode: 'count',
  pct,
  done: 2,
  total: 3,
  cmd: 'npm run test:unit',
  i: 2,
  of: 3,
  eta: 100e3,
  elapsedMs: 60e3,
  recent: [],
  ...over,
});
const estimate = (pct) => count(pct, { mode: 'estimate', done: 0, total: 0 });
const unknown = (elapsedMs) => count(undefined, { mode: 'unknown', done: 0, total: 0, eta: undefined, elapsedMs });
const pass = () => count(100, { mode: 'pass', end: { ok: true, failed: null } });
const fail = () => count(62, { mode: 'fail', end: { ok: false, failed: 'npm run test:unit' } });

const DASH = ['stroke-dasharray', 'stroke-dashoffset'];

/** The drawn arc of the mark: the dash attributes of its dashed elements, else the shapes of its paths. */
function arcOf(el) {
  const all = [el, ...el.all()];
  const dashed = all.filter((c) => DASH.some((name) => c.hasAttribute(name)));
  const parts = dashed.length > 0 ? dashed : all.filter((c) => c.hasAttribute('d'));
  const names = dashed.length > 0 ? [...DASH, 'pathLength'] : ['d'];
  return parts.map((c) => names.map((name) => c.getAttribute(name) ?? '').join('|')).join(';');
}

/** Every class of the mark and of its elements. */
const classesOf = (el) => [el, ...el.all()].flatMap((c) => c.className.split(/\s+/u)).filter(Boolean);

/** All attributes of the mark and of its elements, to tell two marks apart. */
const dump = (el) =>
  [el, ...el.all()].map((c) => `${c.tagName}${JSON.stringify([...c.attrs])}${c.textContent}`).join('\n');

// The bubble circles are shapes (class `bubble`); the motion is a class that sets them moving (`bubbles`, `spin`).
const ANIMATION = /spin|bubbles|anim|motion|rise|pulse|turn|rotat/iu;

/** Runs `fn` with the media query prefers-reduced-motion set to `reduce`. */
function withMotion(reduce, fn) {
  const was = globalThis.matchMedia;
  globalThis.matchMedia = (query) => ({
    matches: /prefers-reduced-motion/u.test(query) ? reduce : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  try {
    return fn();
  } finally {
    globalThis.matchMedia = was;
  }
}

void test('the module exports gateMark and updateGateMark', () => {
  assert.equal(typeof gateMark, 'function');
  assert.equal(typeof updateGateMark, 'function');
});

void test('a count gate shows its percentage, with no tilde', () => {
  const text = gateMark(count(62), { size: 'node' }).textContent;
  assert.match(text, /(?<!~)62%/u);
  assert.doesNotMatch(text, /~/u);
});

void test('an estimate gate shows its percentage after a tilde', () => {
  assert.match(gateMark(estimate(62), { size: 'node' }).textContent, /~62%/u);
});

void test('an unknown gate shows the elapsed time and no percentage', () => {
  const text = gateMark(unknown(95e3), { size: 'node' }).textContent;
  assert.match(text, /1\s*m\s*35\s*s|1:35/u);
  assert.doesNotMatch(text, /%/u);
});

void test('a passed and a failed gate show no percentage, and differ', () => {
  const ok = gateMark(pass(), { size: 'node' });
  const bad = gateMark(fail(), { size: 'node' });
  assert.doesNotMatch(ok.textContent, /%/u);
  assert.doesNotMatch(bad.textContent, /%/u);
  assert.notEqual(dump(ok), dump(bad));
});

/** The arc of a node-size mark of `gate`. */
const at = (gate) => arcOf(gateMark(gate, { size: 'node' }));

void test('the arc length follows the percentage, and a passed ring differs from a part one', () => {
  assert.equal(at(count(62)), at(count(62)), 'the same value draws the same arc');
  assert.notEqual(at(count(40)), at(count(62)));
  assert.notEqual(at(estimate(40)), at(estimate(62)));
  assert.notEqual(at(pass()), at(count(62)));
});

void test('an estimate arc is drawn apart from a count arc', () => {
  assert.notEqual(dump(gateMark(estimate(62), { size: 'node' })), dump(gateMark(count(62), { size: 'node' })));
});

void test('updateGateMark changes the arc and the text of the same element', () => {
  const el = gateMark(count(40), { size: 'node' });
  const kids = el.all();
  const back = updateGateMark(el, count(62));
  assert.ok(back === undefined || back === el, 'it returns nothing or the same element');
  assert.match(el.textContent, /62%/u);
  assert.doesNotMatch(el.textContent, /40%/u);
  assert.equal(arcOf(el), arcOf(gateMark(count(62), { size: 'node' })));
  // The ring itself stays: the elements that carry the motion are not rebuilt.
  const after = new Set(el.all());
  assert.ok(
    kids.some((k) => after.has(k)),
    'the update keeps the elements of the mark',
  );
});

void test('updateGateMark moves a mark from count to estimate, unknown and pass in place', () => {
  const el = gateMark(count(40), { size: 'mini' });
  updateGateMark(el, estimate(55));
  assert.match(el.textContent, /~55%/u);
  updateGateMark(el, unknown(95e3));
  assert.doesNotMatch(el.textContent, /%/u);
  updateGateMark(el, pass());
  assert.doesNotMatch(el.textContent, /%/u);
});

void test('the mark comes in node, mini and big sizes', () => {
  const marks = ['node', 'mini', 'big'].map((size) => dump(gateMark(count(62), { size })));
  assert.equal(new Set(marks).size, 3, 'each size draws its own mark');
});

void test('a running mark moves; under reduced motion no animation class is set, and the arc still shows', () => {
  const moving = withMotion(false, () => gateMark(unknown(95e3), { size: 'node' }));
  assert.ok(
    classesOf(moving).some((c) => ANIMATION.test(c)),
    classesOf(moving).join(' '),
  );
  for (const gate of [count(62), estimate(62), unknown(95e3)]) {
    const still = withMotion(true, () => gateMark(gate, { size: 'node' }));
    const moves = classesOf(still).filter((c) => ANIMATION.test(c));
    assert.deepEqual(moves, [], `${gate.mode}: ${moves.join(' ')}`);
  }
  const still = withMotion(true, () => gateMark(count(62), { size: 'node' }));
  assert.match(still.textContent, /62%/u);
  assert.equal(
    arcOf(still),
    withMotion(false, () => arcOf(gateMark(count(62), { size: 'node' }))),
  );
});

void test('an update under reduced motion sets no animation class', () => {
  const el = withMotion(true, () => gateMark(count(40), { size: 'node' }));
  withMotion(true, () => updateGateMark(el, unknown(95e3)));
  assert.deepEqual(
    classesOf(el).filter((c) => ANIMATION.test(c)),
    [],
  );
});

// The waiting mode (#315): the ticket waits for the test lock. An amber dashed ring turns slowly; the flask is still.
const waiting = () => ({ mode: 'waiting', elapsedMs: 80e3, ahead: 1, recent: [] });

void test('a waiting mark shows no percentage and is drawn apart from the running modes', () => {
  const el = gateMark(waiting(), { size: 'node' });
  assert.doesNotMatch(el.textContent, /%/u);
  for (const other of [count(62), estimate(62), unknown(80e3), pass(), fail()]) {
    assert.notEqual(dump(el), dump(gateMark(other, { size: 'node' })), other.mode);
  }
});

void test('a waiting mark draws a dashed ring', () => {
  const el = gateMark(waiting(), { size: 'node' });
  const all = [el, ...el.all()];
  assert.ok(
    all.some((c) => c.hasAttribute('stroke-dasharray')) || classesOf(el).some((c) => /dash|wait/iu.test(c)),
    classesOf(el).join(' '),
  );
});

void test('a waiting ring turns; its flask does not bubble', () => {
  const el = withMotion(false, () => gateMark(waiting(), { size: 'node' }));
  const classes = classesOf(el);
  assert.ok(
    classes.some((c) => ANIMATION.test(c)),
    classes.join(' '),
  );
  assert.ok(!classes.includes('bubbles'), `the flask is still: ${classes.join(' ')}`);
});

void test('under reduced motion the waiting ring does not turn', () => {
  const el = withMotion(true, () => gateMark(waiting(), { size: 'node' }));
  assert.deepEqual(
    classesOf(el).filter((c) => ANIMATION.test(c)),
    [],
  );
  const moved = withMotion(true, () => gateMark(count(40), { size: 'node' }));
  withMotion(true, () => updateGateMark(moved, waiting()));
  assert.deepEqual(
    classesOf(moved).filter((c) => ANIMATION.test(c)),
    [],
  );
});

void test('updateGateMark moves a mark from waiting to count in place', () => {
  const el = gateMark(waiting(), { size: 'node' });
  updateGateMark(el, count(62));
  assert.match(el.textContent, /62%/u);
  assert.equal(arcOf(el), arcOf(gateMark(count(62), { size: 'node' })));
});
