// The hive in the lane of the Map and in the Feature view: the runner cells and the wait cells of a catch-up run, and
// the label of its stepper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { snapshot } from './webui-model.mjs';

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

class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map();
    this.dataset = {};
    this.style = { setProperty: () => {} };
    this.childNodes = [];
    this.parentElement = null;
    this.listeners = new Map();
    this.className = '';
    this.title = '';
    this.disabled = false;
    this.hidden = false;
    /** How many times an orb was painted on this canvas. */
    this.paints = 0;
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof FakeEl);
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get lastElementChild() {
    return this.children.at(-1) ?? null;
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

  get textContent() {
    return this.childNodes.map((c) => (c instanceof FakeEl ? c.textContent : c)).join('');
  }

  set textContent(text) {
    this.replaceChildren(...(text === null || text === undefined || text === '' ? [] : [String(text)]));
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

  detach(child) {
    const i = this.childNodes.indexOf(child);
    if (i !== -1) {
      this.childNodes.splice(i, 1);
      if (child instanceof FakeEl) {
        child.parentElement = null;
      }
    }
  }

  insert(at, kids) {
    const nodes = kids.map((kid) => (kid instanceof FakeEl ? kid : String(kid)));
    for (const kid of nodes) {
      if (kid instanceof FakeEl) {
        kid.parentElement?.detach(kid);
        kid.parentElement = this;
      }
    }
    const i = at === null ? this.childNodes.length : this.childNodes.indexOf(at);
    this.childNodes.splice(i, 0, ...nodes);
  }

  append(...kids) {
    this.insert(null, kids);
  }

  appendChild(kid) {
    this.insert(null, [kid]);
    return kid;
  }

  prepend(...kids) {
    this.insert(this.childNodes[0] ?? null, kids);
  }

  insertBefore(kid, ref) {
    this.insert(ref ?? null, [kid]);
    return kid;
  }

  before(...kids) {
    this.parentElement.insert(this, kids);
  }

  after(...kids) {
    const next = this.parentElement.childNodes[this.parentElement.childNodes.indexOf(this) + 1];
    this.parentElement.insert(next ?? null, kids);
  }

  replaceWith(...kids) {
    if (kids.length === 1 && kids[0] === this) {
      return;
    }
    this.before(...kids);
    this.remove();
  }

  replaceChild(kid, old) {
    old.replaceWith(kid);
    return old;
  }

  removeChild(kid) {
    this.detach(kid);
    return kid;
  }

  remove() {
    this.parentElement?.detach(this);
  }

  replaceChildren(...kids) {
    while (this.childNodes.length > 0) {
      this.detach(this.childNodes[0]);
    }
    this.append(...kids);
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

const frames = [];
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
  addEventListener: () => {},
  removeEventListener: () => {},
};
document.documentElement.append(document.body);
globalThis.window = globalThis.document;
globalThis.location = { hash: '' };
globalThis.devicePixelRatio = 1;
globalThis.getComputedStyle = () => ({ color: '#000', fontSize: '16px', getPropertyValue: () => '' });
globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = (fn) => frames.push(fn);
globalThis.cancelAnimationFrame = () => {};
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const mapView = await import('./v2/views/map.mjs');
const featureView = await import('./v2/views/feature.mjs');

const board = (n) => ({
  parent: { n, title: `Feature ${n}`, state: 'OPEN', status: 'In progress' },
  children: [{ n: n + 1, title: 'A ticket', state: 'OPEN', status: 'Ready', planned: 'Sonnet', openBlockers: [] }],
});

const KEY = 'p300-catchup';
const SINCE = new Date(Date.now() - 60e3).toISOString();

/** The page model: #300 with its catch-up run live and selected, one runner testing #318 and one agent waiting. */
function catchupModel(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'map-lane-hive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const base = snapshot(root, new Date(), { boards: [board(300)], pidAlive: (pid) => pid === process.pid });
  const gate = {
    mode: 'count',
    pct: 62,
    done: 62,
    total: 100,
    cmd: 'npm run test:unit',
    i: 1,
    of: 1,
    elapsedMs: 3e4,
    recent: [],
    end: null,
  };
  const lockWait = { name: 'gates', since: SINCE, ahead: 1 };
  return {
    ...base,
    webui: { selected: KEY, ready: true, repo: 'acme/demo', orchestrators: [] },
    run: {
      live: true,
      slots: { now: 2, pending: null, max: 8 },
      agents: [{ ticket: 315, role: 'tester', state: 'lock' }],
      tickets: [],
    },
    hive: {
      ...base.hive,
      agents: [{ key: KEY, ticket: 315, role: 'tester', model: 'sonnet', tool: null, lockWait }],
      free: [{ key: KEY, next: null }],
      runners: [{ key: KEY, parent: 300, ticket: 318, label: 'gates', gate }],
      waits: [{ ticket: 315, by: 'agent', ahead: 1, since: SINCE }],
    },
  };
}

const page = () => {
  document.body.replaceChildren();
  const el = new FakeEl('div');
  document.body.append(el);
  return el;
};
const all = (el) => [el, ...el.children.flatMap((c) => all(c))];
const nav = (arg = '') => ({ arg, query: {}, go: () => {}, post: async () => {} });

function laneText(t) {
  const view = page();
  mapView.render(view, catchupModel(t), nav());
  const lane = all(view).find((e) => e.tagName === 'SECTION' && e.getAttribute('data-n') === '300');
  assert.ok(lane, 'a lane for #300');
  return all(lane).find((e) => e.className === 'lane-hive')?.textContent ?? '';
}

function featureHiveText(t) {
  const view = page();
  featureView.render(view, catchupModel(t), nav('300'));
  return all(view).find((e) => e.getAttribute('aria-label') === 'Hive')?.textContent ?? '';
}

void test('the lane of a catch-up run on the Map shows the runner cell', (t) => {
  const text = laneText(t);
  assert.match(text, /#318/u);
  assert.match(text, /npm run test:unit/u);
});

void test('the lane of a catch-up run on the Map shows the wait cell', (t) => {
  assert.match(laneText(t), /⧗/u);
});

void test('the stepper of the catch-up run does not read the raw run key', (t) => {
  assert.doesNotMatch(laneText(t), /p300-catchup slots/iu);
});

void test('the Feature hive shows the runner cell and the wait cell', (t) => {
  const text = featureHiveText(t);
  assert.match(text, /#318/u);
  assert.match(text, /npm run test:unit/u);
  assert.match(text, /⧗/u);
});
