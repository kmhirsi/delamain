// The orchestrator in the hive, the lane head, the Feature head and the compact cells of the Map. The view model
// comes from `snapshot`, so these tests name none of its fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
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

const { hiveBar } = await import('./v2/hive.mjs');
const mapView = await import('./v2/views/map.mjs');
const featureView = await import('./v2/views/feature.mjs');

const DEAD_PID = 999_999_999;
const STATES = {
  turn: { pid: process.pid, result: false },
  idle: {},
  stopped: { result: false, stopped: true },
  dead: { result: false },
};

/** The record, stream and spend of the orchestrator of `parent`, as the Web UI server writes them. */
function writeOrch(root, parent, { pid = DEAD_PID, result = true, stopped = false, usd = 2.5 } = {}) {
  const dir = path.join(root, '.claude', 'swarm', 'orch');
  mkdirSync(dir, { recursive: true });
  const stream = path.join(dir, `p${parent}-session.jsonl`);
  const session = `session-${parent}`;
  const tool = { type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'gh issue view 301' } };
  const lines = [
    { type: 'system', subtype: 'init', session_id: session },
    { type: 'assistant', message: { role: 'assistant', content: [tool] } },
    ...(result ? [{ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: session }] : []),
  ];
  writeFileSync(stream, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const now = new Date().toISOString();
  const record = { parent, pid, sessionId: session, stream, startedAt: now, provider: 'claude', model: 'opus' };
  writeFileSync(path.join(dir, `p${parent}.json`), JSON.stringify({ ...record, mode: 'orch', ledger: true, stopped }));
  const usage = { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 };
  const spend = { t: now, key: `p${parent}`, role: 'orchestrator', model: 'opus', parent, provider: 'claude' };
  appendFileSync(
    path.join(root, '.claude', 'swarm', 'usage.jsonl'),
    `${JSON.stringify({ ...spend, sessionId: session, costUsd: usd, usage })}\n`,
  );
}

const board = (n) => ({
  parent: { n, title: `Feature ${n}`, state: 'OPEN', status: 'In progress' },
  children: [{ n: n + 1, title: 'A ticket', state: 'OPEN', status: 'Ready', planned: 'Sonnet', openBlockers: [] }],
});

function tempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'orch-cell-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  return root;
}

const alive = (pid) => pid === process.pid;

/** The model of the page: the snapshot of `root` with what the server adds. */
function modelOf(root, parents) {
  const model = snapshot(root, new Date(), { boards: parents.map((n) => board(n)), pidAlive: alive });
  return { ...model, webui: { selected: `p${parents[0]}`, ready: true, repo: 'acme/demo', orchestrators: [] } };
}

/** A model with the orchestrator of #300 in `state`. */
function stateModel(t, state) {
  const root = tempRoot(t);
  writeOrch(root, 300, STATES[state]);
  return modelOf(root, [300]);
}

/** A view element in the page. */
function page() {
  document.body.replaceChildren();
  const el = new FakeEl('div');
  document.body.append(el);
  return el;
}

const all = (el) => [el, ...el.children.flatMap((c) => all(c))];
const labelOf = (el) => `${el.getAttribute('aria-label') ?? ''} ${el.title}`;
const orchOrbs = (el) => all(el).filter((e) => e.tagName === 'CANVAS' && /orchestrator/iu.test(labelOf(e)));
const hiveOf = (view) => all(view).find((e) => e.getAttribute('aria-label') === 'Hive');
const buttons = (el) => all(el).filter((e) => e.tagName === 'BUTTON');
const hasLetter = (el, letter) => all(el).some((e) => e.textContent.trim() === letter);
const nav = (arg = '') => ({ arg, query: {}, go: () => {}, post: async () => {} });

/** The clock of the frames: each run starts long after the last, so no orb takes its speed from an earlier test. */
let clock = 0;

/** Run the animation loop of the orbs for some frames. */
async function animate(count = 6) {
  await sleep(20);
  clock += 10_000;
  for (let i = 1; i <= count; i++) {
    for (const frame of frames.splice(0)) {
      frame(clock + i * 100);
    }
  }
}

function bar(t, state) {
  const view = page();
  hiveBar(view, stateModel(t, state));
  return hiveOf(view);
}

for (const state of Object.keys(STATES)) {
  void test(`the hive shows the orchestrator cell with spend and last action: ${state}`, (t) => {
    const hive = bar(t, state);
    assert.match(hive.textContent, /·\s*\$2\.50/u);
    assert.match(hive.textContent, /Bash|gh issue view/u);
  });

  void test(`only a dead orchestrator has Bring back: ${state}`, (t) => {
    const hive = bar(t, state);
    assert.match(hive.textContent, /\$2\.50/u);
    const back = buttons(hive).filter((b) => /bring back/iu.test(b.textContent));
    assert.equal(back.length, state === 'dead' ? 1 : 0);
  });
}

void test('the orb of the cell animates during a turn', async (t) => {
  const [orb] = orchOrbs(bar(t, 'turn'));
  assert.ok(orb, 'no orchestrator orb');
  await animate();
  assert.ok(orb.paints > 2, `painted ${orb.paints} times`);
});

void test('the orb of an idle orchestrator drifts on, slowly', async (t) => {
  const [orb] = orchOrbs(bar(t, 'idle'));
  assert.ok(orb, 'no orchestrator orb');
  await animate();
  assert.ok(orb.paints > 2, `painted ${orb.paints} times`);
});

for (const state of ['stopped', 'dead']) {
  void test(`no orb animates for a ${state} orchestrator`, async (t) => {
    const hive = bar(t, state);
    assert.match(hive.textContent, /\$2\.50/u);
    // An orb that moved before slows to a halt, and then holds its frame.
    await animate(40);
    const painted = orchOrbs(hive).map((orb) => orb.paints);
    await animate();
    assert.deepEqual(
      orchOrbs(hive).map((orb) => orb.paints),
      painted,
    );
  });
}

const draw = (model) => {
  const view = page();
  hiveBar(view, model);
  return hiveOf(view).textContent;
};
const freeCells = (text) => text.split('free slot').length - 1;

void test('the orchestrator cell comes first and takes no slot', (t) => {
  const root = tempRoot(t);
  const dir = path.join(root, '.claude', 'swarm');
  writeFileSync(path.join(dir, 'p300.json'), JSON.stringify({ base: 'parent/300', slots: 2, tickets: {} }));
  writeFileSync(path.join(dir, 'p300.log'), '10:00 START parent #300\n');
  const live = () => {
    const beat = { pid: process.pid, t: new Date().toISOString(), cmd: 'run 300' };
    writeFileSync(path.join(dir, 'p300.alive'), JSON.stringify(beat));
    return modelOf(root, [300]);
  };
  const without = live();
  const before = draw(without);
  writeOrch(root, 300);
  const model = live();
  const text = draw(model);
  assert.equal(model.hive.free.length, without.hive.free.length);
  assert.deepEqual(model.run.slots, without.run.slots);
  assert.equal(freeCells(text), freeCells(before));
  assert.ok(text.includes('$2.50'), text);
  for (const later of ['slots', 'free slot']) {
    if (text.includes(later)) {
      assert.ok(text.indexOf('$2.50') < text.indexOf(later), `"${later}" comes before the orchestrator: ${text}`);
    }
  }
});

function lane(t, state) {
  const view = page();
  mapView.render(view, stateModel(t, state), nav());
  return all(view).find((e) => e.tagName === 'SECTION' && e.getAttribute('data-n') === '300');
}

void test('the lane shows the cell of its orchestrator, and its orb moves during a turn', async (t) => {
  const [orb] = orchOrbs(lane(t, 'turn'));
  assert.ok(orb, 'no orchestrator orb in the lane');
  await animate();
  assert.ok(orb.paints > 2, `painted ${orb.paints} times`);
});

for (const state of ['stopped', 'dead']) {
  void test(`the lane shows the cell of its orchestrator with a still orb: ${state}`, async (t) => {
    const el = lane(t, state);
    const [orb] = orchOrbs(el);
    assert.ok(orb, 'no orchestrator orb in the lane');
    assert.ok(hasLetter(el, 'O'), el.textContent);
    assert.equal(el.getAttribute('data-orch'), state);
    await animate(40);
    const painted = orb.paints;
    await animate();
    assert.equal(orb.paints, painted);
  });
}

void test('the lane of a dead orchestrator says so and has Bring back', (t) => {
  const el = lane(t, 'dead');
  assert.match(el.textContent, /ended with no result/u);
  assert.ok(
    buttons(el).some((b) => b.textContent.trim() === 'Bring back'),
    el.textContent,
  );
});

void test('the Feature head has an Orchestrator button in place of Chat', (t) => {
  const view = page();
  featureView.render(view, stateModel(t, 'turn'), nav('300'));
  const head = all(view).find((e) => e.tagName === 'HEADER');
  assert.deepEqual(
    buttons(head)
      .map((b) => b.textContent.trim())
      .filter((text) => text === 'Chat'),
    [],
  );
  const button = buttons(head).find((b) => b.textContent.includes('$2.50'));
  assert.ok(button, head.textContent);
  assert.ok(
    all(button).some((e) => /orchestrator/iu.test(`${labelOf(e)} ${e.textContent}`)),
    'the button does not say Orchestrator',
  );
  assert.ok(
    all(button).some((e) => e.tagName === 'CANVAS'),
    'no orb',
  );
  assert.ok(hasLetter(button, 'O'), button.textContent);
});

const PARENTS = [300, 400, 500, 600];
const SPEND = ['$1.11', '$2.22', '$3.33', '$4.44'];

function mapLanes(t, { question = null, parents = PARENTS } = {}) {
  const root = tempRoot(t);
  for (const [i, n] of parents.entries()) {
    writeOrch(root, n, { usd: Number(SPEND[i].slice(1)) });
  }
  if (question) {
    const ask = path.join(root, '.claude', 'swarm', 'ask');
    mkdirSync(ask, { recursive: true });
    const request = { key: `p${question}`, text: 'Which one?', options: ['A', 'B'], since: new Date().toISOString() };
    writeFileSync(path.join(ask, 'q1.json'), JSON.stringify({ ...request, timeoutMin: null }));
  }
  const view = page();
  mapView.render(view, modelOf(root, parents), nav());
  const lanes = all(view).filter((e) => e.tagName === 'SECTION' && e.getAttribute('data-n'));
  return { view, lanes: new Map(lanes.map((e) => [Number(e.getAttribute('data-n')), e])) };
}

void test('each lane of the Map shows its own orchestrator, with its spend and one orb', (t) => {
  const { lanes } = mapLanes(t);
  for (const [i, n] of PARENTS.entries()) {
    const el = lanes.get(n);
    assert.ok(el, `no lane for #${n}`);
    assert.equal(orchOrbs(el).length, 1, el.textContent);
    assert.ok(el.textContent.includes(SPEND[i]), el.textContent);
    for (const other of SPEND.filter((usd) => usd !== SPEND[i])) {
      assert.ok(!el.textContent.includes(other), `#${n} shows the spend ${other} of another lane`);
    }
  }
});

void test('the Map has no hive bar under it when each orchestrator has its lane', (t) => {
  const { view } = mapLanes(t);
  assert.equal(
    view.children.filter((e) => e.getAttribute('aria-label') === 'Hive').length,
    0,
    'a hive bar is under the Map',
  );
});

void test('the lane of an orchestrator with an open question says that it needs the owner', (t) => {
  const quiet = mapLanes(t).lanes.get(300);
  const asking = mapLanes(t, { question: 300 }).lanes.get(300);
  assert.doesNotMatch(quiet.textContent, /needs you/u);
  assert.match(asking.textContent, /needs you/u);
});

// The orbs of the agents at their tickets on the Map.

const { featureGraph } = await import('./v2/mini-graph.mjs');

/** A feature with one ticket in progress, and a model whose hive has `agents` at work on it. */
function working(agents) {
  const ticket = { n: 301, title: 'A ticket', state: 'In progress', run: 'p300', blockedBy: [] };
  const feature = { n: 300, total: 1, tickets: [ticket] };
  const hive = { agents: agents.map((a) => ({ key: 'p300', ticket: 301, ...a })) };
  return { feature, model: { runs: [{ key: 'p300' }], hive, webui: { selected: null } } };
}

const nodeOf = (graph, n) => all(graph).find((e) => e.getAttribute('data-n') === String(n));
const orbsOf = (el) => all(el).filter((e) => e.tagName === 'CANVAS');

void test('the node of a ticket on the Map has one orb per agent at work on it', () => {
  const { feature, model } = working([
    { role: 'coder', model: 'sonnet' },
    { role: 'tester', model: 'haiku' },
  ]);
  const node = nodeOf(featureGraph(feature, undefined, model), 301);
  assert.deepEqual(
    orbsOf(node).map((orb) => labelOf(orb).trim().split(' ')[1]),
    ['coder', 'tester'],
  );
});

void test('the node of a ticket with no agent has no orb, and a dead runner has none at work', () => {
  const idle = working([]);
  assert.equal(orbsOf(nodeOf(featureGraph(idle.feature, undefined, idle.model), 301)).length, 0);
  const dead = working([{ role: 'coder', model: 'sonnet' }]);
  dead.model.runs[0].died = true;
  assert.equal(orbsOf(nodeOf(featureGraph(dead.feature, undefined, dead.model), 301)).length, 0);
});

void test('the node of a ticket on the Map has its phase track, with the phase at work active', () => {
  const { feature, model } = working([{ role: 'coder', model: 'sonnet' }]);
  const node = nodeOf(featureGraph(feature, undefined, model), 301);
  const cells = all(node).filter((e) => e.tagName === 'I');
  assert.ok(cells.length >= 3, `${cells.length} cells`);
  assert.equal(cells.filter((e) => e.className === 'active').length, 1);
});
