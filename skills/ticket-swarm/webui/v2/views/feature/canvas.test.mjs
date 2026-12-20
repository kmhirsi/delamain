import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bringIn, openAt } from './canvas.mjs';

const VIEW = { width: 800, height: 400 };

test('a graph that fits is centred, and a larger one opens on the current card', () => {
  assert.deepEqual(openAt({ view: VIEW, graph: { width: 400, height: 200 }, node: null }), { x: 200, y: 100 });
  const graph = { width: 3000, height: 200 };
  assert.deepEqual(openAt({ view: VIEW, graph, node: null }), { x: 24, y: 100 });
  assert.equal(openAt({ view: VIEW, graph, node: { x: 1500, y: 100 } }).x, -1100);
  assert.equal(openAt({ view: VIEW, graph, node: { x: 2950, y: 100 } }).x, 800 - 3000 - 24);
});

test('a card in view leaves the graph where it is, and one out of view is brought just inside', () => {
  const at = { x: 24, y: 24 };
  const card = { x: 300, y: 100, width: 200, height: 80 };
  assert.deepEqual(bringIn(at, VIEW, card), at);
  assert.deepEqual(bringIn(at, VIEW, { ...card, x: 900 }), { x: 800 - 12 - 1000, y: 24 });
  assert.deepEqual(bringIn({ x: -600, y: 24 }, VIEW, card), { x: 12 - 200, y: 24 });
  assert.equal(bringIn(at, VIEW, null), at);
});
