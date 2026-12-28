const nothing = () => {};

const dataAttr = (key) => `data-${String(key).replaceAll(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`;

function matches(el, selector) {
  const parts = selector.match(/\[[^\]]+\]|\.[\w-]+|^[\w-]+/gu) ?? [];
  return parts.every((part) => {
    if (part.startsWith('.')) {
      return el.className.split(/\s+/u).includes(part.slice(1));
    }
    if (part.startsWith('[')) {
      const { name, value } = /^\[(?<name>[\w-]+)(?:=["']?(?<value>[^"'\]]*)["']?)?\]$/u.exec(part).groups;
      return value === undefined ? el.attrs.has(name) : el.attrs.get(name) === value;
    }
    return el.tagName === part.toUpperCase();
  });
}

export class FakeEl {
  childNodes = [];
  attrs = new Map();
  listeners = new Map();
  parentElement = null;
  style = { setProperty: nothing, removeProperty: nothing, getPropertyValue: () => '' };
  dataset = new Proxy(
    {},
    {
      get: (_, key) => this.attrs.get(dataAttr(key)),
      set: (_, key, value) => {
        this.attrs.set(dataAttr(key), String(value));
        return true;
      },
      deleteProperty: (_, key) => this.attrs.delete(dataAttr(key)) || true,
    },
  );

  constructor(tag) {
    this.tagName = tag.toUpperCase();
  }

  get className() {
    return this.attrs.get('class') ?? '';
  }

  set className(value) {
    this.attrs.set('class', String(value));
  }

  get title() {
    return this.attrs.get('title') ?? '';
  }

  set title(value) {
    this.attrs.set('title', String(value));
  }

  get value() {
    return this.held ?? this.attrs.get('value') ?? '';
  }

  set value(value) {
    this.held = String(value);
  }

  get checked() {
    return this.ticked ?? this.attrs.has('checked');
  }

  set checked(value) {
    this.ticked = Boolean(value);
  }

  get disabled() {
    return this.attrs.has('disabled');
  }

  set disabled(value) {
    this.toggleAttribute('disabled', Boolean(value));
  }

  get hidden() {
    return this.attrs.has('hidden');
  }

  set hidden(value) {
    this.toggleAttribute('hidden', Boolean(value));
  }

  get isConnected() {
    return true;
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof FakeEl);
  }

  get textContent() {
    return this.childNodes.map((c) => (c instanceof FakeEl ? c.textContent : c)).join('');
  }

  set textContent(text) {
    this.replaceChildren(String(text ?? ''));
  }

  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }

  get classList() {
    const names = () => new Set(this.className.split(/\s+/u).filter(Boolean));
    const toggle = (name, on = !names().has(name)) => {
      const own = names();
      own[on ? 'add' : 'delete'](name);
      this.className = [...own].join(' ');
    };
    return {
      contains: (name) => names().has(name),
      add: (name) => toggle(name, true),
      remove: (name) => toggle(name, false),
      toggle,
    };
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

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof FakeEl) {
        kid.parentElement = this;
      }
      this.childNodes.push(kid instanceof FakeEl ? kid : String(kid));
    }
  }

  replaceChildren(...kids) {
    this.childNodes = [];
    this.append(...kids);
  }

  insertBefore(kid, next) {
    kid.remove();
    kid.parentElement = this;
    const at = next ? this.childNodes.indexOf(next) : this.childNodes.length;
    this.childNodes.splice(at, 0, kid);
  }

  closest(selector) {
    return matches(this, selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }

  remove() {
    const parent = this.parentElement;
    if (parent) {
      parent.childNodes = parent.childNodes.filter((c) => c !== this);
      this.parentElement = null;
    }
  }

  all() {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }

  querySelectorAll(selector) {
    return this.all().filter((c) => matches(c, selector));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getContext() {
    return new Proxy({}, { get: () => nothing, set: () => true });
  }

  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener() {}

  focus() {}

  fire(type, more = {}) {
    const event = { type, target: this, preventDefault: nothing, stopPropagation: nothing, ...more };
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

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
  addEventListener: nothing,
  removeEventListener: nothing,
};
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

export function fakeFetch(routes) {
  const calls = [];
  globalThis.fetch = (url, options = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://127.0.0.1');
    const key = `${options.method ?? 'GET'} ${pathname}`;
    const body = options.body ? JSON.parse(options.body) : Object.fromEntries(searchParams);
    calls.push({ key, body });
    if (!Object.hasOwn(routes, key)) {
      return Promise.reject(new Error(`No route ${key}`));
    }
    const answer = routes[key](body);
    const refused = typeof answer?.status === 'number' && 'body' in answer;
    return Promise.resolve({
      ok: !refused,
      status: refused ? answer.status : 200,
      json: () => Promise.resolve(structuredClone(refused ? answer.body : answer)),
    });
  };
  return calls;
}

export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

export const find = (el, test) => el.all().find((c) => test(c));

export const buttonOf = (el, text) => find(el, (c) => c.tagName === 'BUTTON' && c.textContent.trim() === text);

export const fieldOf = (el, path) => find(el, (c) => c.getAttribute('data-field') === path);

export function typeIn(input, text) {
  input.value = text;
  input.fire('input');
}
