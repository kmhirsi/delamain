// The DOM, for Node, that the tests of the v2 views draw the Map, the Feature view and the hive on: the elements,
// the document and the window globals, and an orb engine that draws nothing. A test imports it before the views.
import { registerHooks } from 'node:module';
import { FakeNode } from './view-dom-node.mjs';
// The orb engine is served by the Web UI server: here it draws nothing.
const ENGINE = `export const MODE_FRAMES = { m: () => ({ dots: [], lines: [] }) };
export const resolvePreset = () => ({ mode: 'm', speed: 1, opts: {} });`;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === '/orbs.js'
      ? { url: `data:text/javascript,${encodeURIComponent(ENGINE)}`, shortCircuit: true }
      : next(specifier, context),
});

const nothing = () => {};

export class FakeEl extends FakeNode {
  constructor(tag) {
    super(tag);
    this.attrs = new Map();
    this.dataset = {};
    this.style = { setProperty: nothing };
    this.listeners = new Map();
    this.className = '';
    this.title = '';
    this.disabled = false;
    this.hidden = false;
    /** How many times an orb was painted on this canvas. */
    this.paints = 0;
  }

  get isConnected() {
    return this === globalThis.document.documentElement || Boolean(this.parentElement?.isConnected);
  }

  getContext() {
    return {
      setTransform: nothing,
      clearRect: () => {
        this.paints += 1;
      },
      beginPath: nothing,
      moveTo: nothing,
      lineTo: nothing,
      stroke: nothing,
      arc: nothing,
      fill: nothing,
    };
  }

  get classList() {
    const names = () => this.className.split(/\s+/u).filter(Boolean);
    const set = (list) => {
      this.className = list.join(' ');
    };
    return {
      contains: (n) => names().includes(n),
      add: (...n) => set([...new Set([...names(), ...n])]),
      remove: (...n) => set(names().filter((x) => !n.includes(x))),
      toggle: (n, force = !names().includes(n)) => {
        set(force ? [...new Set([...names(), n])] : names().filter((x) => x !== n));
        return force;
      },
    };
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name === 'class') {
      this.className = String(value);
    } else if (name === 'disabled' || name === 'hidden') {
      this[name] = true;
    } else if (name === 'title') {
      this.title = String(value);
    } else if (name.startsWith('data-')) {
      this.dataset[name.slice(5)] = String(value);
    }
  }

  getAttribute(name) {
    if (name === 'class') {
      return this.className;
    }
    return name === 'title' ? this.title || null : (this.attrs.get(name) ?? null);
  }

  removeAttribute(name) {
    this.attrs.delete(name);
    if (name === 'disabled' || name === 'hidden') {
      this[name] = false;
    }
  }

  toggleAttribute(name, force = !this.attrs.has(name)) {
    if (force) {
      this.setAttribute(name, '');
    } else {
      this.removeAttribute(name);
    }
    return force;
  }

  contains(node) {
    return node === this || this.children.some((c) => c.contains(node));
  }

  /** Simple selectors only: `:scope > x`, a tag, `.class`, `[attr="value"]` and `:not(x)`. */
  matches(selector) {
    return selector.split(',').some((one) => {
      const parts = one.trim().match(/:not\([^)]*\)|^[a-z]+\d?|\.[\w-]+|\[[^\]]+\]/giu) ?? [];
      return (
        parts.length > 0 &&
        parts.every((part) => {
          if (part.startsWith(':not(')) {
            return !this.matches(part.slice(5, -1));
          }
          if (part.startsWith('.')) {
            return this.classList.contains(part.slice(1));
          }
          if (part.startsWith('[')) {
            const [name, value] = part.slice(1, -1).split('=');
            const got = this.getAttribute(name);
            return value === undefined ? got !== null : got === value.replaceAll(/["']/gu, '');
          }
          return this.tagName === part.toUpperCase();
        })
      );
    });
  }

  querySelectorAll(selector) {
    const scoped = /^:scope\s*>\s*/u;
    if (scoped.test(selector)) {
      return this.children.filter((c) => c.matches(selector.replace(scoped, '')));
    }
    const last = selector
      .trim()
      .split(/\s+(?![^[]*\])/u)
      .at(-1);
    return this.children.flatMap((c) => [...(c.matches(last) ? [c] : []), ...c.querySelectorAll(last)]);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector) {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }

  addEventListener(type, fn) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }

  removeEventListener() {}

  getBoundingClientRect() {
    return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }

  scrollTo() {}

  focus() {}
}

/** The callbacks given to requestAnimationFrame, in order. */
export const frames = [];
globalThis.document = {
  visibilityState: 'visible',
  documentElement: new FakeEl('html'),
  body: new FakeEl('body'),
  activeElement: null,
  createElement: (tag) => new FakeEl(tag),
  createElementNS: (_ns, tag) => new FakeEl(tag),
  createTextNode: String,
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  addEventListener: nothing,
  removeEventListener: nothing,
};
document.documentElement.append(document.body);
globalThis.window = globalThis.document;
globalThis.location = { hash: '' };
globalThis.devicePixelRatio = 1;
globalThis.getComputedStyle = () => ({ color: '#000', fontSize: '16px', getPropertyValue: () => '' });
globalThis.matchMedia = () => ({ matches: false, addEventListener: nothing });
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (fn) => frames.push(fn);
globalThis.cancelAnimationFrame = nothing;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
