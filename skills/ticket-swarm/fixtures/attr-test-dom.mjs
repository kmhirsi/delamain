// The parts the fake DOMs of the Web UI view tests share: an element that keeps its state in its attributes, a tree
// element on it, and the globals of a page. Each test's DOM extends them with the tree and selector rules it needs.

export const nothing = () => {};

/** An element whose class, hidden flag and other attributes live in `attrs`, with its event listeners. */
export class AttrElement {
  attrs = new Map();
  listeners = new Map();

  get className() {
    return this.attrs.get('class') ?? '';
  }

  set className(value) {
    this.attrs.set('class', String(value));
  }

  get hidden() {
    return this.attrs.has('hidden');
  }

  set hidden(value) {
    this.toggleAttribute('hidden', Boolean(value));
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name) {
    return this.attrs.has(name);
  }

  removeAttribute(name) {
    this.attrs.delete(name);
  }

  toggleAttribute(name, on = !this.attrs.has(name)) {
    if (on) {
      this.attrs.set(name, '');
    } else {
      this.attrs.delete(name);
    }
  }

  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
}

/**
 * An attribute element in a tree of `childNodes`, where a text is a string. `dataset` maps a key to `data-<key>` as
 * written. A subclass adds how children are added and removed, and `querySelectorAll`.
 */
export class TreeElement extends AttrElement {
  childNodes = [];
  parentElement = null;
  style = { setProperty: nothing };
  dataset = new Proxy(
    {},
    {
      get: (_, key) => this.attrs.get(`data-${String(key)}`),
      set: (_, key, value) => {
        this.attrs.set(`data-${String(key)}`, String(value));
        return true;
      },
    },
  );

  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
  }

  get title() {
    return this.attrs.get('title') ?? '';
  }

  set title(value) {
    this.attrs.set('title', String(value));
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof TreeElement);
  }

  get textContent() {
    return this.childNodes.map((c) => (c instanceof TreeElement ? c.textContent : c)).join('');
  }

  set textContent(text) {
    this.replaceChildren(String(text ?? ''));
  }

  /** The descendants of this element, in document order. */
  all() {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getContext() {
    return new Proxy({}, { get: () => nothing, set: () => true });
  }

  removeEventListener() {}

  focus() {}
}

/** A visible `document` whose elements `make` builds, with the fields of `more`. */
const pageDocument = (make, more) => ({
  visibilityState: 'visible',
  documentElement: make('html'),
  activeElement: null,
  createElement: (tag) => make(tag),
  createElementNS: (_ns, tag) => make(tag),
  createTextNode: String,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: nothing,
  removeEventListener: nothing,
  ...more,
});

/** Puts a visible page in place whose elements `make` builds; `more` adds to its `document`. */
export function installPage(make, more = {}) {
  globalThis.document = pageDocument(make, more);
  globalThis.window = globalThis.document;
  globalThis.location = { hash: '' };
  globalThis.devicePixelRatio = 1;
  globalThis.getComputedStyle = () => ({ color: '#000', fontSize: '16px', getPropertyValue: () => '' });
  globalThis.matchMedia = () => ({ matches: false, addEventListener: nothing });
  globalThis.MutationObserver = class {
    observe() {}

    disconnect() {}
  };
  globalThis.ResizeObserver = globalThis.MutationObserver;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = nothing;
}
