import '../../../fixtures/view-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const WORDS = {
  off: 'Remote control is off',
  on: 'Remote control is on and no phone is connected',
  connected: 'A phone is connected',
};

const scene = async () => (await import('./tunnel.mjs')).tunnelScene();
const stateOf = (el) => el.dataset.state ?? el.getAttribute('data-state');
const titleOf = (el) => [...el.childNodes].find((node) => node.tagName === 'TITLE');
const nameOf = (el) => el.getAttribute('aria-label') ?? el.ariaLabel ?? titleOf(el)?.textContent;

function shape(node, top = true) {
  if (typeof node === 'string') {
    return node;
  }
  const skip = new Set(['data-state', ...(top ? ['aria-label'] : [])]);
  const attrs = [...node.attrs].filter(([name]) => !skip.has(name)).toSorted();
  const data = Object.entries(node.dataset).filter(([name]) => name !== 'state');
  const kids = node.tagName === 'TITLE' ? [] : node.childNodes.map((kid) => shape(kid, false));
  return { node, tag: node.tagName, className: node.className, attrs, data, kids };
}

function same(now, before) {
  if (typeof before === 'string') {
    assert.equal(now, before);
    return;
  }
  assert.equal(now.node, before.node, `the ${before.tag} node is kept, not drawn again`);
  assert.equal(now.className, before.className);
  assert.deepEqual(now.attrs, before.attrs);
  assert.deepEqual(now.data, before.data);
  assert.equal(now.kids.length, before.kids.length, `the children of ${before.tag}`);
  for (const [i, kid] of before.kids.entries()) {
    same(now.kids[i], kid);
  }
}

void test('the scene is one SVG with the role img', async () => {
  const { el } = await scene();
  assert.equal(el.tagName.toLowerCase(), 'svg');
  assert.equal(el.getAttribute('role'), 'img');
});

void test('each state sets data-state and a name that says it in words', async () => {
  const { el, set } = await scene();
  for (const state of ['off', 'on', 'connected', 'on', 'off']) {
    set(state, WORDS[state]);
    assert.equal(stateOf(el), state);
    assert.equal(nameOf(el), WORDS[state]);
    assert.equal(el.getAttribute('role'), 'img');
  }
});

void test('a change of state sets data-state and the name, and nothing else in the DOM changes', async () => {
  const { el, set } = await scene();
  set('off', WORDS.off);
  const before = shape(el);
  assert.ok(before.kids.length > 0, 'the scene draws its parts');
  for (const state of ['on', 'connected', 'off']) {
    set(state, WORDS[state]);
    same(shape(el), before);
  }
});

void test('a redraw with the same state keeps every node', async () => {
  const { el, set } = await scene();
  set('connected', WORDS.connected);
  const before = shape(el);
  set('connected', WORDS.connected);
  same(shape(el), before);
  assert.equal(stateOf(el), 'connected');
  assert.equal(nameOf(el), WORDS.connected);
});

void test('two scenes keep their own states', async () => {
  const one = await scene();
  const two = await scene();
  assert.notEqual(one.el, two.el);
  one.set('off', WORDS.off);
  two.set('connected', WORDS.connected);
  assert.equal(stateOf(one.el), 'off');
  assert.equal(stateOf(two.el), 'connected');
});
