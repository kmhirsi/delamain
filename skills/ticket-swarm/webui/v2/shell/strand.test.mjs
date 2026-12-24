import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeEl, frames } from '../../../fixtures/view-dom.mjs';

const { strand } = await import('./strand.mjs');
const { layout, open, par, seat, seatsOf, seq, threadsOf } = await import('./strand-tree.mjs');

const page = new FakeEl('div');
document.body.append(page);

function play(count, from = 1000) {
  for (let i = 0; i < count; i++) {
    for (const run of frames.splice(0)) {
      run(from + i * 16);
    }
  }
}

const agent = (role, more = {}) => seat({ role, name: role, model: 'tier2', ...more });
const land = () => seat({ role: 'land', name: 'Land', dot: true });
const many = (n) => Array.from({ length: n }, (_, i) => agent('coder', { id: `coder${i}`, name: `coder ${i}` }));
const SHAPES = {
  'one agent': () => seq(agent('coder'), land()),
  today: () => seq(par(agent('coder'), agent('tester')), agent('merger'), agent('runner'), agent('reviewer'), land()),
  'a fork into a fork': () => seq(par(...many(2)), par(agent('a'), agent('b'), agent('c')), land()),
  'a lane with its own steps': () => seq(par(seq(agent('designer'), agent('coder')), agent('tester')), land()),
  'eight side by side': () => seq(par(...many(8)), agent('merger'), land()),
  'sixteen steps': () =>
    seq(...Array.from({ length: 15 }, (_, i) => agent('reviewer', { id: `r${i}`, name: 'review' })), land()),
  'with a place to add': () =>
    seq(
      agent('coder'),
      open('a', () => {}),
      land(),
    ),
};
const SIZES = [
  { size: 's', w: 262, h: 46 },
  { size: 'm', w: 350 },
  { size: 'l', w: 1100, h: 420 },
];

for (const [name, make] of Object.entries(SHAPES)) {
  for (const box of SIZES) {
    void test(`${name}, size ${box.size}: every seat has its place inside the box, in the order of the steps`, () => {
      const tree = make();
      const { pos, tall } = layout(tree, box);
      for (const { id } of seatsOf(tree)) {
        const { x, y } = pos.get(id);
        assert.ok(x > 0 && x < box.w, `${id} at x ${x}`);
        assert.ok(y >= 0 && y <= tall, `${id} at y ${y} of ${tall}`);
      }
      const steps = tree.kids.filter((kid) => kid.kind === 'seat').map(({ id }) => pos.get(id).x);
      assert.deepEqual(
        steps,
        steps.toSorted((a, b) => a - b),
      );
    });
  }

  void test(`${name}: every thread runs from the start to the end without a cut`, () => {
    const tree = make();
    const { legs, count } = threadsOf(layout(tree, SIZES[2]).line);
    const into = (id) => legs.filter((leg) => leg.to.id === id).reduce((sum, leg) => sum + leg.own.length, 0);
    const from = (id) => legs.filter((leg) => leg.from.id === id).reduce((sum, leg) => sum + leg.own.length, 0);
    assert.equal(from('start'), count);
    assert.equal(into('land'), count);
    for (const { id, role } of seatsOf(tree)) {
      assert.ok(into(id) > 0, `${id} is on the rope`);
      if (role !== 'land') {
        assert.equal(from(id), into(id), `${id} passes on what it takes`);
      }
    }
  });
}

void test('seq and par take any nesting, and drop what is empty', () => {
  const [a, b] = many(2);
  assert.equal(par(a), a);
  assert.deepEqual(seq(a, null, seq(b, land())).kids.length, 3);
  assert.deepEqual(par([a, b], null).kids, [a, b]);
});

function show(tree, options = {}) {
  const el = strand(tree, { id: 'x', size: 'm', w: 350, ...options });
  page.replaceChildren(el);
  play(2);
  return el;
}

const allOf = (el) => el.children.flatMap((kid) => [kid].concat(allOf(kid)));
const seatEl = (el, role) => allOf(el).find((kid) => kid.dataset?.role === role);
const canvasOf = (el) => allOf(el).find((kid) => kid.className === 'st-canvas');
const team = (state) => seq(agent('coder', { state }), agent('reviewer'), land());

void test('the same team keeps its element, and a new state changes the seat in place', () => {
  const el = show(team('now'));
  const coder = seatEl(el, 'coder');
  assert.equal(coder.dataset.state, 'now');
  assert.equal(show(team('done')), el);
  assert.equal(seatEl(el, 'coder'), coder);
  assert.equal(coder.dataset.state, 'done');
  page.replaceChildren();
  play(2);
});

void test('a seat taken out of the team leaves the rope, and one put in joins it', () => {
  const el = show(seq(agent('coder'), agent('reviewer'), land()));
  show(seq(agent('coder'), agent('tester'), land()));
  assert.equal(seatEl(el, 'reviewer'), undefined);
  assert.ok(seatEl(el, 'tester'));
  page.replaceChildren();
  play(2);
});

void test('a seat is a button only where it can be picked, and gives itself', () => {
  const still = show(seq(agent('coder'), land()));
  assert.equal(seatEl(still, 'coder').tagName, 'SPAN');
  const picked = [];
  const el = show(seq(agent('coder'), land()), { pick: (own) => picked.push(own.id) });
  const coder = seatEl(el, 'coder');
  assert.equal(coder.tagName, 'BUTTON');
  for (const run of coder.listeners.get('click')) {
    run({ target: coder });
  }
  assert.deepEqual(picked, ['coder']);
  assert.equal(seatEl(el, 'land').tagName, 'SPAN');
  page.replaceChildren();
  play(2);
});

void test('a rope with nobody at work rests; one with an agent at work is drawn each frame', () => {
  const rests = canvasOf(show(seq(agent('coder'), land())));
  const before = rests.paints;
  play(20);
  assert.ok(rests.paints - before <= 1, `${rests.paints - before} paints`);
  const lives = canvasOf(show(seq(agent('coder', { state: 'now' }), land()), { id: 'y' }));
  const from = lives.paints;
  play(20);
  assert.equal(lives.paints - from, 20);
  page.replaceChildren();
  play(2);
});
