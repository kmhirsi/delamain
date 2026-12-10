// The small fake DOM the tests of the Insights view draw it on, and the draw of the view they load: the view reads
// its numbers from a mocked `fetch` that answers `/insights` with the given data.
import { setImmediate as tick } from 'node:timers/promises';
import { loopWhile } from '../runner/loop-while.mjs';

const dataName = (name) => `data-${String(name).replaceAll(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`;

export class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map();
    this.childNodes = [];
    this.parentElement = null;
    this.listeners = new Map();
    this.style = {};
    this.dataset = new Proxy(
      {},
      {
        get: (_, name) => this.attrs.get(dataName(name)),
        set: (_, name, value) => {
          this.attrs.set(dataName(name), String(value));
          return true;
        },
      },
    );
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof El);
  }

  get className() {
    return this.attrs.get('class') ?? '';
  }

  set className(value) {
    this.attrs.set('class', value);
  }

  get textContent() {
    return this.childNodes.map((c) => (c instanceof El ? c.textContent : c)).join(' ');
  }

  set textContent(text) {
    this.replaceChildren(String(text));
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attrs.delete(name);
  }

  toggleAttribute(name, force = !this.attrs.has(name)) {
    if (force) {
      this.attrs.set(name, '');
    } else {
      this.attrs.delete(name);
    }
    return force;
  }

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof El) {
        kid.parentElement = this;
      }
      this.childNodes.push(kid instanceof El ? kid : String(kid));
    }
  }

  appendChild(kid) {
    this.append(kid);
    return kid;
  }

  prepend(...kids) {
    const rest = this.childNodes.splice(0);
    this.append(...kids);
    this.childNodes.push(...rest);
  }

  replaceChildren(...kids) {
    this.childNodes = [];
    this.append(...kids);
  }

  /** Only `:scope > .class`, which the view uses to find its drawn body. */
  querySelector(selector) {
    const name = selector.split('.').at(-1);
    return this.children.find((c) => c.className.split(' ').includes(name)) ?? null;
  }

  addEventListener(type, fn) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
}

/** An element and every element it holds, in document order. */
export const all = (el) => [el, ...el.children.flatMap((c) => all(c))];

/** Waits until the reads and the redraws of the view are done. */
export async function settle() {
  for await (const _ of loopWhile((i) => i < 5)) {
    await tick();
  }
}

/**
 * Draws the Insights view for `range`, with `/insights` answering `data`; returns the root element. `load` imports the
 * view, once the fake document is in place.
 */
export async function drawInsights(t, load, data, range) {
  globalThis.document = { createElement: (tag) => new El(tag), createElementNS: (_, tag) => new El(tag) };
  t.mock.method(globalThis, 'fetch', async (url) => {
    const body = String(url).startsWith('/insights') ? data : { lessons: [], retro: null };
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  });
  const { render } = await load();
  const el = new El('div');
  const nav = { query: { range, scope: 'repo' }, redraw: () => render(el, {}, nav) };
  render(el, {}, nav);
  await settle();
  return el;
}
