// The slot stepper of the hive bar: one click counts while agents work, and a pending count is marked. A fake DOM
// that, as a browser, gives no click to a button that left the page while it was pressed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate as tick } from 'node:timers/promises';

// The orb engine is served by the Web UI server: here it is an empty module.
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === '/orbs.js'
      ? { url: 'data:text/javascript,export const MODE_FRAMES = {};', shortCircuit: true }
      : next(specifier, context),
});

class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map();
    this.dataset = {};
    this.style = {
      setProperty(k, v) {
        this[k] = v;
      },
    };
    this.childNodes = [];
    this.parentElement = null;
    this.listeners = new Map();
    this.className = '';
    this.title = '';
    this.disabled = false;
    this.hidden = false;
    /** How many times this element was taken out of its parent. */
    this.detached = 0;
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
    }
  }

  getAttribute(name) {
    return name === 'class' ? this.className : (this.attrs.get(name) ?? null);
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
        child.detached += 1;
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
      const parts = one.trim().match(/:not\([^)]*\)|^[a-z]+|\.[\w-]+|\[[^\]]+\]/giu) ?? [];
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
    // The last step of a descendant selector; a space inside `[...]` is no step.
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

  removeEventListener(type, fn) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((f) => f !== fn),
    );
  }

  focus() {}
}

/** Send event `type` to `target`; it bubbles to the ancestors. */
function fire(target, type) {
  const event = { type, target, button: 0, preventDefault: () => {}, stopPropagation: () => {} };
  const path = [];
  for (let el = target; el; el = el.parentElement) {
    path.push(el);
  }
  path.push(globalThis.document);
  for (const el of path) {
    for (const fn of el.listeners.get(type) ?? []) {
      fn({ ...event, currentTarget: el });
    }
  }
}

const documentListeners = new Map();
globalThis.document = {
  listeners: documentListeners,
  visibilityState: 'hidden',
  documentElement: new FakeEl('html'),
  activeElement: null,
  createElement: (tag) => new FakeEl(tag),
  createElementNS: (_ns, tag) => new FakeEl(tag),
  addEventListener: (type, fn) => documentListeners.set(type, [...(documentListeners.get(type) ?? []), fn]),
  removeEventListener: (type, fn) =>
    documentListeners.set(
      type,
      (documentListeners.get(type) ?? []).filter((f) => f !== fn),
    ),
};
globalThis.window = globalThis.document;
globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
globalThis.MutationObserver = class {
  observe() {}
};
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

const { hiveBar } = await import('./v2/hive.mjs');

/** The model of a live run with one agent at work. */
function model(key, { slots = { now: 2, pending: null, max: 8 }, target = 'a.mjs' } = {}) {
  return {
    hive: {
      agents: [{ key, ticket: 7, role: 'coder', model: 'sonnet', tool: { name: 'Read', target } }],
      free: [{ key, next: null }],
    },
    run: { live: true, slots, agents: [{ ticket: 7, role: 'coder', state: 'run' }] },
    runs: [{ key, pause: null }],
    webui: { selected: key },
  };
}

/** Record the `slots` requests the page sends; the server accepts each one. */
function fakeFetch(t) {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({ url, ...JSON.parse(options.body) });
    return { ok: true, status: 202, json: async () => ({}) };
  });
  return sent;
}

const button = (view, label) => view.querySelector(`button[aria-label="${label}"]`);

/** The elements from `el` up to `view`, with the times each one left its parent. */
function place(view, el) {
  const chain = [];
  for (let at = el; at && at !== view; at = at.parentElement) {
    chain.push({ at, detached: at.detached });
  }
  return chain;
}

/**
 * Press the button, let the model change under the pointer, then release. As in a browser, the click comes only
 * when the button stayed in the page all the time.
 */
function clickAcrossUpdate(view, el, update) {
  const chain = place(view, el);
  fire(el, 'pointerdown');
  fire(el, 'mousedown');
  update();
  fire(el, 'pointerup');
  fire(el, 'mouseup');
  const stayed = view.contains(el) && chain.every(({ at, detached }) => at.detached === detached);
  if (stayed && !el.disabled) {
    fire(el, 'click');
  }
}

for (const [label, key, k] of [
  ['One slot more', 'p201', 3],
  ['One slot less', 'p202', 1],
]) {
  void test(`one click on "${label}" counts while the activity of an agent changes`, async (t) => {
    const sent = fakeFetch(t);
    const view = new FakeEl('div');
    hiveBar(view, model(key));
    clickAcrossUpdate(view, button(view, label), () => hiveBar(view, model(key, { target: 'b.mjs' })));
    await tick();
    assert.deepEqual(sent, [{ url: '/action', key, action: 'slots', args: { k } }]);
    assert.match(view.textContent, /b\.mjs/u, 'the bar shows the new activity after the click');
  });
}

void test('the bar still shows new agent activity when no button is pressed', () => {
  const view = new FakeEl('div');
  hiveBar(view, model('p203'));
  hiveBar(view, model('p203', { target: 'c.mjs' }));
  assert.match(view.textContent, /c\.mjs/u);
  assert.doesNotMatch(view.textContent, /a\.mjs/u);
});

void test('the bar shows the highest used share with its Provider, and none without a reading', () => {
  const view = new FakeEl('div');
  const key = 'p206';
  const read = (usage, usageProvider) => ({
    ...model(key),
    providers: [{ id: 'antigravity', displayName: 'Antigravity' }],
    status: { usage, usageProvider },
  });
  hiveBar(view, read(null, null));
  assert.doesNotMatch(view.textContent, /% used/u);
  hiveBar(view, read(0.8, 'antigravity'));
  assert.match(view.textContent, /Antigravity\s*80% used/u);
  hiveBar(view, read(0.9, 'claude'));
  assert.match(view.textContent, /Claude\s*90% used/u);
  assert.doesNotMatch(view.textContent, /Antigravity/u);
  hiveBar(view, read(null, null));
  assert.doesNotMatch(view.textContent, /% used/u);
});

void test('a pending count is marked until the runner takes it', () => {
  const view = new FakeEl('div');
  const key = 'p204';
  hiveBar(view, model(key));
  assert.doesNotMatch(view.textContent, /→/u);
  hiveBar(view, model(key, { slots: { now: 2, pending: 3, max: 8 } }));
  assert.match(view.textContent, /2\s*→\s*3/u);
  // An agent changes while the request waits: the mark stays.
  hiveBar(view, model(key, { slots: { now: 2, pending: 3, max: 8 }, target: 'b.mjs' }));
  assert.match(view.textContent, /2\s*→\s*3/u);
  hiveBar(view, model(key, { slots: { now: 3, pending: null, max: 8 } }));
  assert.doesNotMatch(view.textContent, /→/u);
  assert.match(view.textContent, /slots\D*3/u);
});

void test('a click on a pending count asks for one more than the pending one', async (t) => {
  const sent = fakeFetch(t);
  const view = new FakeEl('div');
  hiveBar(view, model('p205', { slots: { now: 2, pending: 3, max: 8 } }));
  fire(button(view, 'One slot more'), 'click');
  await tick();
  assert.deepEqual(
    sent.map((s) => s.args.k),
    [4],
  );
});

/** The text a person sees: no hidden element. */
const seenText = (el) => (el.hidden ? '' : el.childNodes.map((c) => (c instanceof FakeEl ? seenText(c) : c)).join(' '));

/** A model whose status holds the highest used share of a plan limit and its Provider. */
const withUsage = (key, usage, usageProvider) => ({
  ...model(key),
  status: { usage, usageProvider },
  providers: [
    { id: 'claude', displayName: 'Claude Code' },
    { id: 'codex', displayName: 'Codex CLI' },
  ],
});

void test('the hive bar shows the highest used share and names its Provider, as the readings change', () => {
  const view = new FakeEl('div');
  hiveBar(view, withUsage('p206', 0.87, 'codex'));
  assert.match(seenText(view), /87\s*%/u);
  assert.match(seenText(view), /Codex CLI/u);
  // Only the reading changes: the bar follows it.
  hiveBar(view, withUsage('p206', 0.91, 'codex'));
  assert.match(seenText(view), /91\s*%/u);
  assert.doesNotMatch(seenText(view), /87\s*%/u);
  hiveBar(view, withUsage('p206', 0.91, 'claude'));
  assert.match(seenText(view), /Claude Code/u);
  assert.doesNotMatch(seenText(view), /Codex CLI/u);
});

void test('the hive bar shows no usage when there is no reading', () => {
  const view = new FakeEl('div');
  hiveBar(view, withUsage('p207', null, null));
  assert.doesNotMatch(seenText(view), /%|Claude Code|Codex CLI/u);
  // A reading that goes away leaves the bar.
  hiveBar(view, withUsage('p207', 0.87, 'codex'));
  hiveBar(view, withUsage('p207', null, null));
  assert.doesNotMatch(seenText(view), /%|Codex CLI/u);
});

/** The model with the gates stepper of the run. */
const withGates = (key, gates) => ({ ...model(key), run: { ...model(key).run, tests: { gates } } });

void test('the gates stepper shows the value and posts the testSlots action', async (t) => {
  const sent = fakeFetch(t);
  const view = new FakeEl('div');
  hiveBar(view, withGates('p301', { now: 2, pending: null, max: 16 }));
  assert.match(view.textContent, /Gates at once/u);
  fire(button(view, 'One gate more'), 'click');
  await tick();
  fire(button(view, 'One gate less'), 'click');
  await tick();
  assert.deepEqual(sent, [
    { url: '/action', key: null, action: 'testSlots', args: { gates: 3 } },
    { url: '/action', key: null, action: 'testSlots', args: { gates: 2 } },
  ]);
});

void test('the gates stepper shows a pending change until the next snapshot', () => {
  const view = new FakeEl('div');
  hiveBar(view, withGates('p302', { now: 1, pending: null, max: 16 }));
  assert.doesNotMatch(view.textContent, /1\s*→\s*2/u);
  hiveBar(view, withGates('p302', { now: 1, pending: 2, max: 16 }));
  assert.match(view.textContent, /1\s*→\s*2/u);
  hiveBar(view, withGates('p302', { now: 2, pending: null, max: 16 }));
  assert.doesNotMatch(view.textContent, /1\s*→\s*2/u);
});

/** The model with the gates and files steppers of the run. */
const withTests = (key, tests) => ({ ...model(key), run: { ...model(key).run, tests } });
const GATES = { now: 1, pending: null, max: 16 };
const atFiles = (files) => withTests('p319b', { gates: GATES, files, cpus: 24 });
const atBoth = (gates, files) =>
  withTests('p319c', {
    gates: { now: gates, pending: null, max: 16 },
    files: { now: files, pending: null, max: 24 },
    cpus: 24,
  });

void test('the files stepper shows auto with the CPU count and posts the testSlots action', async (t) => {
  const sent = fakeFetch(t);
  const view = new FakeEl('div');
  hiveBar(view, withTests('p319a', { gates: GATES, files: { now: null, pending: null, max: 24 }, cpus: 24 }));
  assert.match(view.textContent, /Files per gate/u);
  assert.match(view.textContent, /auto\s*\(23\)/u);
  fire(button(view, 'One file more per gate'), 'click');
  await tick();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { url: '/action', key: null, action: 'testSlots', args: { files: sent[0].args.files } });
  assert.ok(Number.isInteger(sent[0].args.files));
  hiveBar(view, atFiles({ now: sent[0].args.files, pending: null, max: 24 })); // the snapshot has it: clears the asked value
});

void test('the files stepper shows the value, and a pending change until the next snapshot', () => {
  const view = new FakeEl('div');
  hiveBar(view, atFiles({ now: 4, pending: null, max: 24 }));
  assert.doesNotMatch(view.textContent, /auto\s*\(/u);
  assert.doesNotMatch(view.textContent, /4\s*→\s*6/u);
  hiveBar(view, atFiles({ now: 4, pending: 6, max: 24 }));
  assert.match(view.textContent, /4\s*→\s*6/u);
  hiveBar(view, atFiles({ now: 6, pending: null, max: 24 }));
  assert.doesNotMatch(view.textContent, /4\s*→\s*6/u);
});

void test('the hive warns exactly when gates × files is over the CPUs', () => {
  const view = new FakeEl('div');
  hiveBar(view, atBoth(3, 12));
  assert.match(view.textContent, /3 × 12 files > 24 CPUs: tests will slow each other/u);
  hiveBar(view, atBoth(2, 12));
  assert.doesNotMatch(view.textContent, /slow each other/u);
  hiveBar(view, atBoth(3, 8));
  assert.doesNotMatch(view.textContent, /slow each other/u);
  hiveBar(view, atBoth(5, 5));
  assert.match(view.textContent, /5 × 5 files > 24 CPUs/u);
});

// The runner cell, the wait cell and the status bar (#321). Imported by name so the other tests run without them.
const hiveModule = await import('./v2/hive.mjs');
const statusModule = await import('./v2/status.mjs');
globalThis.location ??= { hash: '' };

const runner318 = (pct = 62) => ({
  ticket: 318,
  label: 'gates',
  gate: {
    mode: 'count',
    pct,
    done: pct,
    total: 100,
    cmd: 'npm run test:unit',
    i: 1,
    of: 1,
    elapsedMs: 30e3,
    recent: [],
    end: null,
  },
});

/** Every element under `el`, `el` first. */
const allOf = (el) => [el, ...el.children.flatMap((c) => allOf(c))];

/** A number `pct` alone, not part of a longer number. */
const pctRe = (pct) => new RegExp(String.raw`(^|\D)${pct}(%|$|\D)`, 'u');

/** True when some element under `el` draws `pct` as a bar: a width, a value or a CSS variable. */
const drawsPct = (el, pct) =>
  allOf(el).some(
    (e) =>
      pctRe(pct).test(JSON.stringify(e.style)) ||
      ['value', 'aria-valuenow', 'style', 'data-pct'].some((a) => {
        const v = e.getAttribute(a) ?? (a === 'value' ? e.value : null);
        return v !== null && v !== undefined && pctRe(pct).test(String(v));
      }),
  );

/** The model of a live run with one agent at work, one free slot, and the runner testing #318. */
function runnerModel(key, runners = [runner318()], waits = []) {
  const m = model(key);
  return { ...m, hive: { ...m.hive, runners, waits } };
}

const cellsOf = (bar, text) => bar.children.filter((c) => c.textContent.includes(text));
const freeCount = (bar) => bar.querySelectorAll('.free').length;

void test('runnerCell shows the ticket, the running command and a bar at its progress', () => {
  assert.equal(typeof hiveModule.runnerCell, 'function', 'hive.mjs exports runnerCell');
  const el = hiveModule.runnerCell(runner318());
  assert.match(el.textContent, /#318/u);
  assert.match(el.textContent, /npm run test:unit/u);
  assert.ok(drawsPct(el, 62), 'a bar at 62%');
});

void test('a click on the runner cell opens its ticket', () => {
  assert.equal(typeof hiveModule.runnerCell, 'function', 'hive.mjs exports runnerCell');
  globalThis.location.hash = '#map';
  const el = hiveModule.runnerCell(runner318());
  const link = allOf(el).find((e) => /318/u.test(e.getAttribute('href') ?? ''));
  if (link) {
    return;
  }
  fire(el, 'click');
  assert.match(globalThis.location.hash, /318/u, 'the click goes to #318');
});

void test('the hive draws one runner cell per runner and keeps the free slots', () => {
  const plain = new FakeEl('div');
  hiveBar(plain, model('p318'));
  const free = freeCount(plain.querySelector('.hive'));
  const view = new FakeEl('div');
  const other = { ...runner318(40), ticket: 319, label: '319', gate: { ...runner318(40).gate, cmd: 'npm run check' } };
  hiveBar(view, runnerModel('p318', [runner318(), other]));
  const bar = view.querySelector('.hive');
  assert.equal(cellsOf(bar, '#318').length, 1, 'one cell for #318');
  assert.equal(cellsOf(bar, '#319').length, 1, 'one cell for #319');
  assert.match(bar.textContent, /npm run check/u);
  assert.equal(freeCount(bar), free, 'the free slots stay the same');
  assert.match(bar.textContent, /free slot/u);
});

void test('the hive with no runner draws no runner cell', () => {
  const view = new FakeEl('div');
  hiveBar(view, runnerModel('p318', []));
  assert.equal(cellsOf(view.querySelector('.hive'), '#318').length, 0);
});

void test('the runner cell updates in place as its gate moves on', () => {
  const view = new FakeEl('div');
  hiveBar(view, runnerModel('p318', [runner318(62)]));
  const bar = view.querySelector('.hive');
  const [before] = cellsOf(bar, '#318');
  assert.ok(before, 'a cell for #318');
  hiveBar(view, runnerModel('p318', [runner318(80)]));
  const [after] = cellsOf(bar, '#318');
  assert.ok(drawsPct(after, 80), 'the bar reads 80%');
  assert.equal(after, before, 'the same cell, brought up to date');
});

void test('an agent that waits for the lock shows the hourglass and its place in line', () => {
  const view = new FakeEl('div');
  const since = new Date(Date.now() - 60e3).toISOString();
  const m = model('p315');
  const lockWait = { name: 'gates', since, ahead: 1 };
  const waiting = {
    ...m,
    hive: {
      ...m.hive,
      agents: [{ ...m.hive.agents[0], ticket: 315, role: 'tester', lockWait }],
      runners: [],
      waits: [{ ticket: 315, by: 'agent', ahead: 1, since }],
    },
    run: { ...m.run, agents: [{ ticket: 315, role: 'tester', state: 'lock' }] },
  };
  hiveBar(view, waiting);
  const [cell] = cellsOf(view.querySelector('.hive'), '#315');
  assert.ok(cell, 'the agent cell of #315');
  assert.match(cell.textContent, /⧗/u);
  assert.match(cell.textContent, /2nd/u);
});

void test('agentsText reads the runner progress and the lock wait beside the agent counts', () => {
  assert.equal(typeof statusModule.agentsText, 'function', 'status.mjs exports agentsText');
  const since = new Date(Date.now() - 60e3).toISOString();
  const lockWait = { name: 'gates', since, ahead: 1 };
  const text = statusModule.agentsText({
    status: { agents: 1, free: 1, live: 1 },
    hive: {
      agents: [{ key: 'p1', ticket: 315, role: 'tester', model: 'sonnet', tool: null, lockWait }],
      free: [{ key: 'p1', next: null }],
      runners: [runner318()],
      waits: [{ ticket: 315, by: 'agent', ahead: 1, since }],
    },
    run: {
      live: true,
      agents: [{ ticket: 315, role: 'tester', state: 'lock' }],
      tickets: [
        { n: 318, step: 'gates' },
        { n: 315, step: 'code+test', lockWait },
      ],
    },
  });
  assert.match(text, /#318 tests 62%/u);
  assert.match(text, /#315 2nd for (the (test )?)?lock/u);
  assert.equal(text.match(/#318/gu).length, 1, '#318 once');
  assert.equal(text.match(/#315/gu).length, 1, '#315 once');
  assert.match(text, /1 agent/u);
  assert.match(text, /1 free slot/u);
});
