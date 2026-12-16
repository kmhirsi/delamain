// What changed between two view models, for the live choreography. SPEC section 6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { diffModel } from './changes.mjs';
import { snapshot } from '../../../model/webui-model.mjs';

// The orb engine is served by the Web UI server: here it draws nothing.
const ENGINE = 'export const MODE_FRAMES = { m: () => ({ dots: [], lines: [] }) };';
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === '/orbs.js'
      ? { url: `data:text/javascript,${encodeURIComponent(ENGINE)}`, shortCircuit: true }
      : next(specifier, context),
});

const AT = '2026-11-29T10:00:00.000Z';
const LATER = '2026-11-29T10:05:00.000Z';

/** A Ready ticket of the view model that no run holds, with the fields in `over`. */
const ticket = (n, over = {}) => {
  const base = { n, title: `Ticket ${n}`, state: 'Ready', status: 'Ready', planned: 'sonnet', round: 0, costUsd: 0 };
  const empty = { phase: null, run: null, tier: null, step: null, stepAt: null, reason: null };
  return { ...base, ...empty, blockedBy: [], openBlockers: [], history: [], ...over };
};

const round = (n, verdict) => ({ round: n, tier: { model: 'sonnet', effort: 'medium' }, verdict, startedAt: AT });

/** A ticket that the run `p312` works on, in round 1. */
const running = (n, over = {}) => {
  const state = { state: 'running', status: 'In progress', phase: 'running', run: 'p312', round: 1 };
  const work = { step: 'code+test', stepAt: AT, history: [round(1, 'running')] };
  return ticket(n, { ...state, ...work, ...over });
};

const landedTicket = (n) => {
  const state = { state: 'done', status: 'Done', phase: 'done', step: null, stepAt: null };
  return running(n, { ...state, costUsd: 1.5, history: [round(1, 'pass')] });
};

const waiting = (n, ...blockers) => ticket(n, { blockedBy: blockers, openBlockers: blockers });

const run = (key, over = {}) => {
  const base = { key, base: `parent/${key.slice(1)}`, pause: null, live: true, old: false, died: false };
  return { ...base, changedAt: AT, costUsd: 0, ...over };
};

const feature = (n, tickets) => ({ n, title: `Feature ${n}`, pr: null, lane: 'live', costUsd: 0, tickets });

const model = ({ features = [], loose = [], shipped = [], runs = [run('p312')] } = {}) => {
  const hive = { agents: [], free: [] };
  return { features, loose, shipped, runs, run: null, hive };
};

/** A model with the one feature 312 and its `tickets`. */
const one = (tickets, over = {}) => model({ features: [feature(312, tickets)], ...over });

const shippedFeature = (n) => ({ n, title: `Feature ${n}`, total: 1, rounds: 1, costUsd: 1.5, closedAt: AT, pr: null });

const of = (changes, type) => changes.filter((c) => c.type === type);
/** The `[key, ticket]` pairs of the changes of one type. */
const pairs = (changes, type) => of(changes, type).map((c) => [c.key, c.ticket]);
const numbers = (changes, type) =>
  of(changes, type)
    .map((c) => c.ticket)
    .toSorted((a, b) => a - b);
const keys = (changes) => [...new Set(changes.map((c) => c.key))];

function assertNone(changes, ...types) {
  for (const type of types) {
    assert.deepEqual(of(changes, type), [], type);
  }
}

// A model with a ticket in each lasting state: none of them is a change by itself.
const busy = () => {
  const history = [round(1, 'fail'), round(2, 'soft'), round(3, 'running')];
  const asks = running(3, { state: 'permission', phase: 'permission', reason: 'needs a command' });
  const stopped = running(4, { state: 'blocked', phase: 'blocked', reason: 'stopped' });
  const own = [landedTicket(1), running(2, { round: 3, history }), asks, stopped, waiting(5, 2), ticket(6)];
  const dead = feature(400, [running(7, { run: 'p400' })]);
  const held = feature(500, [running(8, { run: 'p500' })]);
  return model({
    features: [feature(312, own), dead, held],
    loose: [ticket(9)],
    shipped: [shippedFeature(200)],
    runs: [run('p312'), run('p400', { live: false, died: true }), run('p500', { pause: { by: 'user', at: AT } })],
  });
};

void test('a redraw with no change gives no change', () => {
  assert.deepEqual(diffModel(busy(), busy()), []);
});

void test('a new cost, step time, tool call or file time starts nothing', () => {
  const agent = { key: 'p312', ticket: 2, role: 'coder', model: 'sonnet' };
  const prev = one([running(2)]);
  prev.hive.agents = [{ ...agent, tool: { name: 'Read', target: 'a.mjs' } }];
  const next = one([running(2, { costUsd: 0.4, stepAt: LATER })], {
    runs: [run('p312', { changedAt: LATER, costUsd: 0.4 })],
  });
  next.hive.agents = [{ ...agent, tool: { name: 'Edit', target: 'b.mjs' } }];
  assert.deepEqual(diffModel(prev, next), []);
});

void test('a new order of the lanes and tickets starts nothing', () => {
  const next = busy();
  next.features.reverse();
  for (const f of next.features) {
    f.tickets.reverse();
  }
  assert.deepEqual(diffModel(busy(), next), []);
});

void test('the function does not change its input', () => {
  const prev = one([running(1), waiting(2, 1)]);
  const next = one([landedTicket(1), ticket(2, { blockedBy: [1] })]);
  const copies = structuredClone([prev, next]);
  diffModel(prev, next);
  assert.deepEqual([prev, next], copies);
});

void test('a new ticket in a lane is created', () => {
  const changes = diffModel(one([ticket(1)]), one([ticket(1), ticket(2), waiting(3, 2)]));
  assert.deepEqual(numbers(changes, 'created'), [2, 3]);
  assert.equal(changes.length, 2);
});

void test('each ticket of a new lane is created', () => {
  const added = feature(400, [ticket(7), ticket(8)]);
  const next = model({ features: [feature(312, [ticket(1)]), added] });
  const changes = diffModel(one([ticket(1)]), next);
  assert.deepEqual(numbers(changes, 'created'), [7, 8]);
});

void test('a ticket whose last blocker lands is unblocked', () => {
  const next = one([landedTicket(1), ticket(2, { blockedBy: [1] })]);
  const changes = diffModel(one([running(1), waiting(2, 1)]), next);
  assert.deepEqual(numbers(changes, 'unblocked'), [2]);
  assert.deepEqual(numbers(changes, 'pass'), [1]);
  assertNone(changes, 'created', 'dispatched');
});

void test('a ticket with a blocker left is not unblocked', () => {
  const left = ticket(3, { blockedBy: [1, 2], openBlockers: [2] });
  const prev = one([running(1), running(2), waiting(3, 1, 2)]);
  const next = one([landedTicket(1), running(2), left]);
  assertNone(diffModel(prev, next), 'unblocked');
});

void test('a ticket that a run starts is dispatched', () => {
  const changes = diffModel(one([ticket(1), ticket(2)]), one([running(1), ticket(2)]));
  assert.deepEqual(pairs(changes, 'dispatched'), [['p312', 1]]);
  assertNone(changes, 'created', 'unblocked', 'fail', 'soft', 'pass', 'needs');
});

void test('the next segment of the phase track is a phase change', () => {
  const steps = ['code+test', 'merge', 'gates', 'review', 'squash'];
  for (let i = 1; i < steps.length; i += 1) {
    const prev = one([running(1, { step: steps[i - 1] })]);
    const next = one([running(1, { step: steps[i], stepAt: LATER })]);
    const changes = diffModel(prev, next).map((c) => [c.type, c.key, c.ticket]);
    assert.deepEqual(changes, [['phase', 'p312', 1]], steps[i]);
  }
});

void test('a failed round is a fail', () => {
  const history = [round(1, 'fail'), round(2, 'running')];
  const tier = { model: 'sonnet', effort: 'high' };
  const next = one([running(1, { round: 2, tier, history })]);
  const changes = diffModel(one([running(1, { step: 'review' })]), next);
  assert.deepEqual(pairs(changes, 'fail'), [['p312', 1]]);
  assertNone(changes, 'soft', 'pass', 'created', 'dispatched', 'needs');
});

void test('a second failed round is a new fail', () => {
  const first = [round(1, 'fail'), round(2, 'running')];
  const second = [round(1, 'fail'), round(2, 'fail'), round(3, 'running')];
  const prev = one([running(1, { round: 2, history: first })]);
  const next = one([running(1, { round: 3, history: second })]);
  assert.deepEqual(numbers(diffModel(prev, next), 'fail'), [1]);
});

void test('a soft failed round is soft, not a fail', () => {
  const history = [round(1, 'soft'), round(2, 'running')];
  const next = one([running(1, { round: 2, history })]);
  const changes = diffModel(one([running(1, { step: 'review' })]), next);
  assert.deepEqual(pairs(changes, 'soft'), [['p312', 1]]);
  assertNone(changes, 'fail', 'pass');
});

void test('a ticket that lands is a pass', () => {
  const prev = one([running(1, { step: 'squash' }), running(2)]);
  const changes = diffModel(prev, one([landedTicket(1), running(2)]));
  assert.deepEqual(pairs(changes, 'pass'), [['p312', 1]]);
  assertNone(changes, 'fail', 'soft', 'needs', 'created', 'landed');
});

for (const phase of ['permission', 'blocked', 'exhausted']) {
  void test(`a ticket that goes to the phase ${phase} needs you`, () => {
    const next = one([running(1, { state: phase, phase, reason: 'waits' })]);
    const changes = diffModel(one([running(1)]), next);
    assert.deepEqual(pairs(changes, 'needs'), [['p312', 1]]);
    assertNone(changes, 'pass');
  });
}

/** Two lanes with their runners; `over` changes the run `p312`. */
const twoRuns = (over = {}) => {
  const other = feature(400, [running(7, { run: 'p400' })]);
  return model({ features: [feature(312, [running(1)]), other], runs: [run('p312', over), run('p400')] });
};

void test('a runner that dies is died, for its run only', () => {
  const died = of(diffModel(twoRuns(), twoRuns({ live: false, died: true })), 'died');
  assert.deepEqual(keys(died), ['p312']);
});

void test('a run that pauses is paused, for its run only', () => {
  const changes = diffModel(twoRuns(), twoRuns({ pause: { by: 'user', at: LATER } }));
  assert.ok(of(changes, 'paused').length > 0, 'no paused change');
  assert.deepEqual(keys(changes), ['p312']);
  assertNone(changes, 'died');
});

void test('a feature that ships is landed, one time', () => {
  const prev = one([landedTicket(1)], { runs: [run('p312', { live: false })] });
  const runs = [run('p312', { live: false, old: true })];
  const next = model({ shipped: [shippedFeature(312)], runs });
  const changes = diffModel(prev, next);
  assert.equal(of(changes, 'landed').length, 1);
  assertNone(changes, 'created', 'died');
  assert.deepEqual(diffModel(next, structuredClone(next)), []);
});

void test('two changes on one ticket come in the order they run', () => {
  const prev = one([running(1), waiting(2, 1)]);
  const next = one([landedTicket(1), running(2, { blockedBy: [1] })]);
  const mine = diffModel(prev, next).filter((c) => c.ticket === 2 && c.type !== 'phase');
  assert.deepEqual(
    mine.map((c) => c.type),
    ['unblocked', 'dispatched'],
  );
});

// The Map and the Feature view on a minimal fake DOM: only what a person reads and follows.
class FakeEl {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.dataset = {};
    this.style = { setProperty() {} };
    this.children = [];
    this.parent = null;
    this.raw = null;
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name.startsWith('data-')) {
      this.dataset[name.slice(5)] = String(value);
    }
  }

  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name) {
    return this.attrs.has(name);
  }

  removeAttribute(name) {
    this.attrs.delete(name);
    if (name.startsWith('data-')) {
      Reflect.deleteProperty(this.dataset, name.slice(5));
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

  get open() {
    return this.attrs.has('open');
  }

  set open(value) {
    this.toggleAttribute('open', Boolean(value));
  }

  get classList() {
    const names = () => (this.attrs.get('class') ?? '').split(' ').filter(Boolean);
    const set = (list) => this.attrs.set('class', list.join(' '));
    return {
      contains: (name) => names().includes(name),
      add: (...more) => set([...new Set([...names(), ...more])]),
      remove: (...less) => set(names().filter((n) => !less.includes(n))),
      toggle: (name, force = !names().includes(name)) => {
        set(force ? [...new Set([...names(), name])] : names().filter((n) => n !== name));
        return force;
      },
    };
  }

  hasClass(name) {
    return (this.attrs.get('class') ?? '').split(' ').includes(name);
  }

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof FakeEl) {
        kid.remove();
        kid.parent = this;
      }
      this.children.push(kid);
    }
  }

  prepend(...kids) {
    const rest = this.children;
    this.children = [];
    this.append(...kids);
    this.children.push(...rest);
  }

  replaceChildren(...kids) {
    this.raw = null;
    this.children = [];
    this.append(...kids);
  }

  after(next) {
    const { parent } = this;
    next.remove();
    next.parent = parent;
    parent.children.splice(parent.children.indexOf(this) + 1, 0, next);
  }

  replaceWith(next) {
    const { parent } = this;
    next.parent = parent;
    parent.children = parent.children.map((c) => (c === this ? next : c));
    this.parent = null;
  }

  remove() {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((c) => c !== this);
      this.parent = null;
    }
  }

  // Markup set as text stays one child; it answers for the class it starts with.
  set innerHTML(html) {
    const box = new FakeEl('div');
    box.raw = String(html);
    box.attrs.set('class', /class="([^"]*)"/u.exec(box.raw)?.[1] ?? '');
    this.children = [];
    this.append(box);
  }

  set textContent(text) {
    this.raw = null;
    this.children = [String(text)];
  }

  get textContent() {
    if (this.raw !== null) {
      return this.raw.replaceAll(/<[^>]*>/gu, '');
    }
    return this.children.map((c) => (c instanceof FakeEl ? c.textContent : String(c))).join('');
  }

  get localName() {
    return this.tag;
  }

  querySelectorAll(selector) {
    const tag = /^:scope > ([\w-]+)$/u.exec(selector)?.[1];
    return this.children.filter((c) => c instanceof FakeEl && c.tag === tag);
  }

  querySelector(selector) {
    const name = /^:scope > \.([\w-]+)$/u.exec(selector)?.[1];
    return this.children.find((c) => c instanceof FakeEl && c.hasClass(name)) ?? null;
  }

  addEventListener() {
    this.listens = true;
  }

  get firstElementChild() {
    return this.children.find((c) => c instanceof FakeEl) ?? null;
  }

  contains(other) {
    return all(this).includes(other);
  }
}

const all = (el) => [el, ...el.children.filter((c) => c instanceof FakeEl).flatMap(all)];

/** The addresses of all links in `el`. */
const hrefs = (el) =>
  all(el).flatMap((node) => {
    if (node.raw !== null) {
      return [...node.raw.matchAll(/href="([^"]*)"/gu)].map((m) => m[1]);
    }
    return node.attrs.has('href') ? [node.attrs.get('href')] : [];
  });

function page(t) {
  const before = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => new FakeEl(tag),
    createElementNS: (_ns, tag) => new FakeEl(tag),
    documentElement: {},
    addEventListener: () => {},
  };
  t.after(() => {
    globalThis.document = before;
  });
  return new FakeEl('main');
}

const nav = (arg) => ({ arg, query: {}, go: () => {}, post: () => {} });

const loaded = (repo, over = {}) => ({ ...model(), hive: null, webui: { ready: true, repo }, ...over });

const ISSUE = 'https://github.com/owner/name/issues/92';

async function shippedLineOf(t, repo) {
  const { render } = await import('./map.mjs');
  const el = page(t);
  render(el, loaded(repo, { shipped: [shippedFeature(92)] }), nav());
  const line = all(el).find((node) => node.hasClass('commit'));
  assert.ok(line, 'no shipped line');
  assert.match(line.textContent, /#92.*Feature 92/u);
  return line;
}

void test('a shipped line of the Map opens its issue in a new tab, with an icon that says so', async (t) => {
  const line = await shippedLineOf(t, 'owner/name');
  assert.equal(line.tag, 'a');
  assert.equal(line.getAttribute('href'), ISSUE);
  assert.equal(line.getAttribute('target'), '_blank');
  assert.ok(
    all(line).some((node) => node.tag === 'svg'),
    'no external-link icon',
  );
});

void test('with no repo a shipped line of the Map is not a link', async (t) => {
  const line = await shippedLineOf(t, null);
  assert.deepEqual(hrefs(line), []);
});

void test('a shipped line has a style for hover and for keyboard focus', () => {
  const css = readFileSync(new URL('./map.css', import.meta.url), 'utf8');
  assert.match(css, /\.commit\b[^{},]*:hover/u);
  assert.match(css, /\.commit\b[^{},]*:focus/u);
});

async function featureView(t) {
  const { render } = await import('../feature/feature.mjs');
  const el = page(t);
  return { el, show: (arg, data) => render(el, data, nav(arg)) };
}

void test('the Feature view of a number with no open feature says so, with links to the Map and the issue', async (t) => {
  const { el, show } = await featureView(t);
  show('92', loaded('owner/name'));
  assert.match(el.textContent, /No open feature #92/u);
  assert.doesNotMatch(el.textContent, /not built/u);
  assert.ok(hrefs(el).includes('#map'), 'no link to the Map');
  assert.ok(hrefs(el).includes(ISSUE), 'no link to the issue');
});

void test('with no repo the missing feature has a link to the Map only', async (t) => {
  const { el, show } = await featureView(t);
  show('92', loaded(null));
  assert.match(el.textContent, /No open feature #92/u);
  assert.deepEqual(hrefs(el), ['#map']);
});

void test('before the data has loaded the Feature view does not say that the feature is missing', async (t) => {
  const { el, show } = await featureView(t);
  for (const data of [null, loaded('owner/name', { webui: { ready: false, repo: 'owner/name' } })]) {
    show('92', data);
    assert.doesNotMatch(el.textContent, /No open feature|not built/u);
  }
  show('92', loaded('owner/name'));
  assert.match(el.textContent, /No open feature #92/u);
});

void test('the message follows the number in the address', async (t) => {
  const { el, show } = await featureView(t);
  show('92', loaded('owner/name'));
  show('93', loaded('owner/name'));
  assert.match(el.textContent, /No open feature #93/u);
  assert.doesNotMatch(el.textContent, /#92/u);
  assert.ok(hrefs(el).includes('https://github.com/owner/name/issues/93'));
});

/** Stand-ins for what the graph canvas of the Feature view asks of a browser. */
function browser(t) {
  // The head of a Feature view has the orchestrator orb, which animates and watches the media queries.
  const names = ['ResizeObserver', 'MutationObserver', 'getComputedStyle', 'matchMedia'];
  const before = names.map((name) => globalThis[name]);
  const observer = class {
    observe() {
      this.watches = true;
    }
  };
  // The engine loads after the test ends, and then asks for a frame: these two stay.
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  Object.assign(globalThis, {
    ResizeObserver: observer,
    MutationObserver: observer,
    getComputedStyle: () => ({ fontSize: '16px' }),
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  });
  t.after(() => {
    names.forEach((name, i) => {
      globalThis[name] = before[i];
    });
  });
}

const PID = 4242;
const MERGE_LINE = '11:00 #312 catch-up: merge main into parent/312';
const BOARD_312 = { parent: { n: 312, title: 'Feature 312', state: 'OPEN', status: 'In progress' }, children: [] };

/**
 * The Feature view of parent 312, whose catch-up wrote the log `lines` (none: no catch-up) and beat `age` ms ago;
 * `wait`: it waits on the gates lock for that many minutes; `state`: more of its state file; `progress`: its gate
 * progress file. `again(lines)` shows the view again after the log gains `lines`.
 */
async function catchUpView(t, lines, { age = 1000, wait = 0, state = {}, progress } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-catchup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(path.join(dir, 'lock-wait'), { recursive: true });
  mkdirSync(path.join(dir, 'gates'), { recursive: true });
  const now = new Date();
  const ago = (ms) => new Date(now.getTime() - ms).toISOString();
  const write = (name, value) => writeFileSync(path.join(dir, name), value);
  if (lines) {
    write('p312-catchup.json', JSON.stringify({ base: 'parent/312', tickets: {}, ...state }));
    write('p312-catchup.log', `${lines.join('\n')}\n`);
    write('p312-catchup.alive', JSON.stringify({ pid: PID, t: ago(age), cmd: 'catchup 312' }));
  }
  if (progress) {
    write(path.join('gates', 'p312-catchup-catchup.json'), JSON.stringify({ ...progress, at: now.getTime() }));
  }
  if (wait) {
    const record = { name: 'gates', ticket: 312, by: 'runner', since: ago(wait * 60e3) };
    write(path.join('lock-wait', `${PID}.json`), JSON.stringify(record));
  }
  browser(t);
  const { el, show } = await featureView(t);
  const draw = () => {
    const data = snapshot(root, now, { boards: { 312: BOARD_312 }, pidAlive: (pid) => pid === PID });
    show('312', { ...data, hive: null, webui: { ready: true, repo: 'owner/name' } });
  };
  draw();
  const again = (more) => {
    write('p312-catchup.log', `${[...lines, ...more].join('\n')}\n`);
    draw();
  };
  return { el, again };
}

async function catchUpText(t, lines, options) {
  return (await catchUpView(t, lines, options)).el.textContent;
}

const STEP_NAMES = ['Queue', 'Packages', 'Merge', 'Conflicts', 'Gates', 'Re-sync', 'Land', 'Done'];

const namesEveryStep = (node) => STEP_NAMES.every((name) => node.textContent.includes(name));

/** The stepper of the catch-up in `el`: the smallest element that names every step. */
function stepperOf(el) {
  const found = all(el).filter(namesEveryStep).toReversed()[0];
  assert.ok(found, 'no stepper with every step');
  return found;
}

/** The node of the step `name` in `stepper`: the outermost child that holds its name and no other step. */
function stepNode(stepper, name) {
  const others = STEP_NAMES.filter((n) => n !== name && !n.includes(name) && !name.includes(n));
  const alone = (node) => node.textContent.includes(name) && others.every((n) => !node.textContent.includes(n));
  const found = all(stepper).find(alone);
  assert.ok(found, `no step ${name}`);
  return found;
}

const STATES = [
  ['skipped', /skip/iu],
  ['running', /run|active|current|now/iu],
  ['done', /done|pass|ok\b|complete/iu],
  ['to come', /todo|to-come|next|pending|future|idle|wait/iu],
];

const bare = (text) => text.toLowerCase().replaceAll(/[^a-z]/gu, '');

/** The state that the step node `node` (or a node in it) says in its attributes; the step's own name says none. */
function stateOf(node) {
  const name = STEP_NAMES.find((n) => node.textContent.includes(n)) ?? '';
  const own = bare(name);
  // A step mark's label names its step first ("Done: Not started"): only the words after the name say the state.
  const said = all(node)
    .flatMap((n) => [...n.attrs].filter(([attr]) => attr !== 'd' && attr !== 'viewBox').map(([, v]) => v))
    .filter((v) => bare(v) !== own)
    .map((v) => (name && v.startsWith(`${name}: `) ? v.slice(name.length + 2) : v))
    .join(' ');
  return STATES.find(([, re]) => re.test(said))?.[0] ?? `none (${said})`;
}

/** The open/closed control of the expanded panel in `el`: a details element, or one with aria-expanded. */
function panelOf(el) {
  const row = all(el).find((n) => n.hasClass('catch-up'));
  assert.ok(row, 'no catch-up row');
  const control = all(row).find((n) => n.tag === 'details' || n.attrs.has('aria-expanded'));
  assert.ok(control, 'the catch-up row has no panel to open');
  return control;
}

const isOpen = (control) =>
  control.tag === 'details' ? control.attrs.has('open') : control.getAttribute('aria-expanded') === 'true';

function openPanel(control) {
  if (control.tag === 'details') {
    control.setAttribute('open', '');
  } else {
    control.setAttribute('aria-expanded', 'true');
  }
}

const GATES_AT_PASS_2 = {
  phase: 'running',
  step: 'gates',
  pass: 2,
  steps: [
    { step: 'merging', at: '2026-11-29T10:00:00.000Z', ms: 2000 },
    { step: 'gates', at: '2026-11-29T10:00:02.000Z', ms: 161_000 },
    { step: 'resync', at: '2026-11-29T10:02:43.000Z', ms: 110_000 },
    { step: 'gates', at: '2026-11-29T10:04:33.000Z' },
  ],
};

const GATE_PROGRESS = {
  cmds: [
    { cmd: 'npm run check', state: 'pass', ms: 4000 },
    { cmd: 'node bin/test-unit.mjs', state: 'run', ms: 0 },
  ],
  i: 1,
  mode: 'count',
  done: 3,
  total: 10,
  doneMs: 0,
  totalMs: 0,
  recent: [],
  startedAt: 0,
  cmdStartedAt: 0,
  expectMs: 0,
};

const CHECK_LINE = '11:01 #312 check ok (4.0s): npm run check';

void test('the Feature view with no catch-up has no catch-up row', async (t) => {
  assert.doesNotMatch(await catchUpText(t, null), /catch-?up/iu);
});

void test('the Feature view shows a merging catch-up as a stepper at its Merge step', async (t) => {
  const { el } = await catchUpView(t, [MERGE_LINE]);
  assert.match(el.textContent, /catch-?up/iu);
  const stepper = stepperOf(el);
  const text = stepper.textContent;
  const at = STEP_NAMES.map((name) => text.indexOf(name));
  assert.deepEqual(
    at.toSorted((a, b) => a - b),
    at,
    'the steps come in order',
  );
  assert.equal(stateOf(stepNode(stepper, 'Merge')), 'running');
  assert.equal(stateOf(stepNode(stepper, 'Land')), 'to come');
});

void test('the stepper shows done steps with their times, a skipped Conflicts and the pass', async (t) => {
  const { el } = await catchUpView(t, [MERGE_LINE, CHECK_LINE], { state: GATES_AT_PASS_2, progress: GATE_PROGRESS });
  const stepper = stepperOf(el);
  const merge = stepNode(stepper, 'Merge');
  assert.equal(stateOf(merge), 'done');
  assert.match(merge.textContent, /2\s*s/u, 'the Merge step shows its time');
  assert.equal(stateOf(stepNode(stepper, 'Conflicts')), 'skipped');
  assert.equal(stateOf(stepNode(stepper, 'Gates')), 'running');
  assert.equal(stateOf(stepNode(stepper, 'Land')), 'to come');
  assert.equal(stateOf(stepNode(stepper, 'Done')), 'to come');
  assert.match(el.textContent, /pass 2 of 5/u);
});

void test('the expanded catch-up shows the gate commands and the log lines', async (t) => {
  const { el } = await catchUpView(t, [MERGE_LINE, CHECK_LINE], { state: GATES_AT_PASS_2, progress: GATE_PROGRESS });
  const text = el.textContent;
  assert.match(text, /npm run check/u);
  assert.match(text, /node bin\/test-unit\.mjs/u);
  assert.match(text, /merge main into parent\/312/u, 'the log ticker shows the merge line');
  assert.match(text, /check ok/u, 'the log ticker shows the gate line');
});

void test('an expanded catch-up stays open across a redraw with new log lines', async (t) => {
  const lines = [MERGE_LINE, CHECK_LINE];
  const { el, again } = await catchUpView(t, lines, { state: GATES_AT_PASS_2, progress: GATE_PROGRESS });
  openPanel(panelOf(el));
  again(['11:02 #312 check ok (9.0s): node bin/test-unit.mjs']);
  assert.match(el.textContent, /9\.0s/u, 'the redraw shows the new line');
  assert.ok(isOpen(panelOf(el)), 'the panel the owner opened closed on a redraw');
});

void test('the Feature view shows what a catch-up waits for and how long', async (t) => {
  const text = await catchUpText(t, [MERGE_LINE], { wait: 38 });
  assert.match(text, /waiting/iu);
  assert.match(text, /gates/iu);
  assert.match(text, /38\s*m/u);
});

void test('the Feature view shows a catch-up with no heartbeat as died', async (t) => {
  const text = await catchUpText(t, [MERGE_LINE], { age: 3_600_000 });
  // The chip of the feature may say "died" too: the row says it after its own name.
  assert.match(text, /catch-?up[^]*died/iu);
});

const withEnd = (n, ok, at = LATER) =>
  running(n, { step: 'gates', gate: { mode: 'count', pct: 100, end: { ok, at } } });
const gating = (n) => running(n, { step: 'gates', gate: { mode: 'count', pct: 40 } });

void test('a gate that ends gives one gatePass or gateFail change for its ticket', () => {
  const before = diffModel(one([gating(7)]), one([withEnd(7, true)]));
  assert.deepEqual(numbers(before, 'gatePass'), [7]);
  assertNone(before, 'gateFail');
  const failed = diffModel(one([gating(7)]), one([withEnd(7, false)]));
  assert.deepEqual(numbers(failed, 'gateFail'), [7]);
  assertNone(failed, 'gatePass');
  assert.equal(of(failed, 'gateFail')[0].n ?? 7, 7);
});

void test('the same gate end in two snapshots in a row gives no new change', () => {
  const changes = diffModel(one([withEnd(7, true)]), one([withEnd(7, true)]));
  assertNone(changes, 'gatePass', 'gateFail');
  const failed = diffModel(one([withEnd(7, false)]), one([withEnd(7, false)]));
  assertNone(failed, 'gatePass', 'gateFail');
});

void test('a gate with no end gives no gate change', () => {
  assertNone(diffModel(one([gating(7)]), one([gating(7)])), 'gatePass', 'gateFail');
});
