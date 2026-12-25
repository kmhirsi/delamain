import { setImmediate as tick } from 'node:timers/promises';
import { loopWhile } from '../runner/interface-processes.mjs';
import { AttrElement, installPage, nothing } from './attr-test-dom.mjs';

const dataName = (name) => `data-${String(name).replaceAll(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`;

export class El extends AttrElement {
  hidden;

  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.parentElement = null;
    this.style = { setProperty: nothing };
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

  toggleAttribute(name, force = !this.attrs.has(name)) {
    super.toggleAttribute(name, force);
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

  querySelector(selector) {
    const name = selector.split('.').at(-1);
    return this.children.find((c) => c.className.split(' ').includes(name)) ?? null;
  }

  closest(selector) {
    const tags = new Set(selector.split(',').map((s) => s.trim().toUpperCase()));
    let el = this;
    while (el && !tags.has(el.tagName)) {
      el = el.parentElement;
    }
    return el ?? null;
  }

  getContext() {
    return new Proxy({}, { get: () => nothing, set: () => true });
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 0, height: 0, bottom: 0 };
  }

  removeEventListener() {}

  focus() {}

  click() {
    for (const listener of this.listeners.get('click') ?? []) {
      listener({ target: this, preventDefault: nothing });
    }
  }
}

export const all = (el) => [el, ...el.children.flatMap((c) => all(c))];

export const find = (el, test) => all(el).find(test) ?? null;

export const findAll = (el, test) => all(el).filter(test);

export const hasClass = (name) => (e) => e.className.split(' ').includes(name);

export async function settle() {
  for await (const _ of loopWhile((i) => i < 5)) {
    await tick();
  }
}

export async function drawInsights(t, load, { data, range = '30d', arg = '', lessons = { lessons: [], retro: null }, model = {} }) {
  installPage((tag) => new El(tag));
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(String(url));
    const body = String(url).startsWith('/insights') ? data : lessons;
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  });
  const { render } = await load();
  const el = new El('div');
  const drafts = [];
  const gone = [];
  const nav = {
    view: 'insights',
    arg,
    query: { range, scope: 'repo' },
    draft: (text) => drafts.push(text),
    go: (hash) => gone.push(hash),
    redraw: () => render(el, model, nav),
  };
  render(el, model, nav);
  await settle();
  return { el, nav, drafts, gone, asked };
}
