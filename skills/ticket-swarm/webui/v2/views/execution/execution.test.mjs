import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { askedOf, render } = await import('./execution.mjs');
const { outOf } = await import('./route.mjs');

const model = (more = {}) => ({
  webui: { repo: 'acme/board' },
  features: [{ n: 7, title: 'Export', tickets: [], done: 0, total: 0 }],
  runs: [],
  ...more,
});
const drawn = (own, nav) => {
  const el = document.createElement('main');
  render(el, own, nav);
  return el;
};
const at = (n) => ({ view: 'feature', arg: String(n), query: {} });

test('before the first model the view says that it loads, and does not flicker', () => {
  const el = drawn(null, at(7));
  const [first] = el.children;
  render(el, null, at(7));

  assert.equal(el.textContent, 'Loading');
  assert.equal(el.children[0], first);
});

test('a number without an open feature leads to all features and to its issue', () => {
  const el = drawn(model(), at(99));
  const [all, issue] = el.querySelectorAll('a');

  assert.equal(el.querySelector('h2').textContent, 'No open feature #99');
  assert.equal(all.getAttribute('href'), '#map');
  assert.equal(issue.getAttribute('href'), 'https://github.com/acme/board/issues/99');
});

test('a feature that shipped says so', () => {
  const el = drawn(model({ shipped: [{ n: 5, title: 'Import' }] }), at(5));

  assert.equal(el.querySelector('h2').textContent, 'Feature #5 has shipped');
});

test('the address says which lens and which box are open', () => {
  assert.deepEqual(askedOf({}), { lens: null, at: 'pr', sel: null });
  assert.deepEqual(askedOf({ query: { sel: '3' } }), { lens: null, at: 'pr', sel: '3' });
  assert.deepEqual(askedOf({ query: { lens: 'ui', sel: '3' } }), { lens: 'ui', at: 'pr', sel: null });
  assert.deepEqual(askedOf({ query: { lens: 'nothing' } }), { lens: null, at: 'pr', sel: null });
  assert.equal(askedOf({ query: { catchup: 'open' } }).sel, 'catchup');
  assert.deepEqual(askedOf({ query: { proof: 'human-3' } }), { lens: 'demo', at: 'human-3', sel: null });
});

test('out closes what is open in a feature first and then the feature', (t) => {
  t.after(() => (location.hash = ''));
  const out = (query) => {
    location.hash = `#feature/7?${new URLSearchParams(query)}`;
    return outOf({ view: 'feature', arg: '7', query });
  };

  assert.equal(out({ sel: '3' }), '#feature/7');
  assert.equal(out({ lens: 'ui' }), '#feature/7');
  assert.equal(out({}), '#map');
  assert.equal(outOf({ view: 'inbox' }), null);
  assert.match(out({ lens: 'code', place: 'ui/board' }), /^#feature\/7\?.*lens=code/u);
});
