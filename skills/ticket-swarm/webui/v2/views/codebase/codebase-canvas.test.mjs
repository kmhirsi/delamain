// The map embedded in another view: it paints itself again for a new theme, the one the owner picks or the system's.
import assert from 'node:assert/strict';
import { test } from 'node:test';

/** Every call of the fake 2D context: it draws nothing, and a measured text has no width. */
const noop = () => ({ width: 0 });

/** An element of the fake page, sized so that the map paints, and a 2D context that draws nothing. */
class El {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.isConnected = true;
    this.clientWidth = 400;
    this.clientHeight = 300;
  }
  setAttribute() {}
  append(...kids) {
    this.children.push(...kids);
  }
  addEventListener() {}
  getContext() {
    return new Proxy({}, { get: (_, key) => (key === 'canvas' ? this : noop), set: () => true });
  }
}

const schemes = [];
const observers = [];
globalThis.document = { createElement: (tag) => new El(tag), documentElement: new El('html') };
globalThis.devicePixelRatio = 1;
globalThis.getComputedStyle = () => ({ fontFamily: 'sans-serif', color: 'rgb(0, 0, 0)', getPropertyValue: () => '' });
globalThis.matchMedia = (query) => ({
  matches: false,
  addEventListener: (_, fn) => schemes.push([query, fn]),
});
globalThis.MutationObserver = class {
  constructor(fn) {
    this.fn = fn;
  }
  observe(_, options) {
    observers.push([options.attributeFilter, this.fn]);
  }
};

const { mapCanvas } = await import('./codebase-canvas.mjs');

const map = () => mapCanvas({ items: [], fit: { x: 0, y: 0, width: 100, height: 100 }, label: 'The map' });
const scale = (el) => el.children[2].children[1];

void test('a new system theme repaints the map, as a theme the owner picks does', () => {
  const { el } = map();
  const [query, onScheme] = schemes.at(-1);
  assert.equal(query, '(prefers-color-scheme: dark)');
  assert.deepEqual(observers.at(-1)[0], ['data-theme']);
  assert.equal(scale(el).textContent, undefined);
  onScheme();
  assert.equal(scale(el).textContent, '300%');
  scale(el).textContent = '';
  observers.at(-1)[1]();
  assert.equal(scale(el).textContent, '300%');
});

void test('a map no longer on the page is not painted for a new theme', () => {
  const { el } = map();
  el.isConnected = false;
  schemes.at(-1)[1]();
  assert.equal(scale(el).textContent, undefined);
});
