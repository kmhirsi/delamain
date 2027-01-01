import '../../../../fixtures/view-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';

const { reviewSection } = await import('./codebase-review.mjs');

const ANSWER = { cost: 0.03, cached: false, read: ['src/format.mjs'], candidates: [] };

function pending(t) {
  const { promise, resolve } = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', () => promise);
  return (body, ok = true) => resolve({ ok, json: async () => body });
}

const partsOf = ({ children }) => ({ button: children[1], out: children[2] });
const fire = (el, type) => {
  for (const listener of el.listeners.get(type)) {
    listener();
  }
};
const files = (out) => out.querySelector('details');
const click = (el) => fire(el, 'click');

void test('a review that is running goes on when the panel is drawn again, and its answer shows there', async (t) => {
  const answer = pending(t);
  const first = partsOf(reviewSection({ part: 'Saves' }));
  click(first.button);
  const second = partsOf(reviewSection({ part: 'Saves' }));
  assert.equal(second.button.disabled, true);
  assert.match(second.out.textContent, /Reviewing/u);
  answer(ANSWER);
  await turn();
  assert.equal(second.button.disabled, false);
  assert.match(second.out.textContent, /Files read: 1/u);
});

void test('the list of files read stays open when the panel is drawn again', async (t) => {
  const answer = pending(t);
  const first = partsOf(reviewSection({ part: 'Maps' }));
  click(first.button);
  answer(ANSWER);
  await turn();
  assert.equal(files(first.out).attrs.has('open'), false);
  files(first.out).open = true;
  fire(files(first.out), 'toggle');
  assert.equal(files(partsOf(reviewSection({ part: 'Maps' })).out).attrs.has('open'), true);
});

void test('a failed review says why, also when the panel is drawn again', async (t) => {
  const answer = pending(t);
  click(partsOf(reviewSection({ part: 'Rooms' })).button);
  answer({ error: 'No agent is set up.' }, false);
  await turn();
  const { button, out } = partsOf(reviewSection({ part: 'Rooms' }));
  assert.equal(button.disabled, false);
  assert.match(out.textContent, /No agent is set up/u);
});
