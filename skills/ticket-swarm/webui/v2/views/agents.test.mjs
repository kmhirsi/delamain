// The Agents view: the hive mark, the ladder with the names of the Provider, the rows of the agents and of the
// units, and the wiring of the inspector and of the assistant canvas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const nothing = () => {};

/** One part of a selector: `tag`, `.class`, `[attr]` and `[attr="value"]`, in any mix. */
function matches(el, part) {
  const tag = /^[a-z][\w-]*/iu.exec(part)?.[0];
  const classes = [...part.matchAll(/\.([\w-]+)/gu)].map((m) => m[1]);
  const attrs = [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/gu)];
  return (
    (!tag || el.tagName === tag.toUpperCase()) &&
    classes.every((name) => el.classList.contains(name)) &&
    attrs.every(([, name, value]) => (value === undefined ? el.attrs.has(name) : el.attrs.get(name) === value))
  );
}

/** The part of the DOM that the view uses. */
class FakeEl {
  childNodes = [];
  attrs = new Map();
  listeners = new Map();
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

  get hidden() {
    return this.attrs.has('hidden');
  }

  set hidden(value) {
    this.toggleAttribute('hidden', Boolean(value));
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

  get classList() {
    return {
      contains: (n) => this.className.split(/\s+/u).includes(n),
      add: nothing,
      remove: nothing,
      toggle: nothing,
    };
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
        kid.parentElement?.remove(kid);
        kid.parentElement = this;
      }
      this.childNodes.push(kid instanceof FakeEl ? kid : String(kid));
    }
  }

  remove(kid) {
    this.childNodes = this.childNodes.filter((c) => c !== kid);
  }

  replaceChildren(...kids) {
    for (const kid of this.children) {
      kid.parentElement = null;
    }
    this.childNodes = [];
    this.append(...kids);
  }

  /** This element's descendants, in document order. */
  all() {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }

  contains(other) {
    return other === this || this.all().includes(other);
  }

  querySelectorAll(selector) {
    return selector.split(',').flatMap((one) => {
      const own = one.trim().startsWith(':scope >');
      const part = one.replace(':scope >', '').trim().split(/\s+/u).at(-1);
      return (own ? this.children : this.all()).filter((c) => matches(c, part));
    });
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

  click() {
    for (const listener of this.listeners.get('click') ?? []) {
      listener({ preventDefault: nothing, stopPropagation: nothing });
    }
  }
}

globalThis.document = {
  visibilityState: 'visible',
  documentElement: new FakeEl('html'),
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

/** The pipeline file that the server gives to the editor. */
const PIPELINE = {
  version: 1,
  stages: [
    {
      id: 'build',
      kind: 'work',
      agents: [
        { role: 'coder', agent: 'swarm-coder', owns: 'source' },
        { role: 'tester', agent: 'swarm-tester', owns: 'tests' },
      ],
    },
    { id: 'merge', kind: 'merge', order: ['base', 'coder', 'tester'], resolver: 'swarm-merger' },
    { id: 'gates', kind: 'gates', commands: ['npm run check'], fail: 'soft' },
    { id: 'review', kind: 'review', agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }], fail: 'hard' },
    { id: 'land', kind: 'land' },
  ],
  back: { to: 'build', who: 'roles-in-findings' },
  ladder: { softFailsPerTier: 3, pin: {} },
  agents: { 'swarm-coder': { budgetUsd: 3, autocompact: 200_000 } },
  profiles: {
    light: { about: 'One worker.', remove: ['tester'], ladder: { models: ['haiku', 'sonnet'] } },
  },
};

globalThis.fetch = async () => {
  await Promise.resolve();
  const answer = { pipeline: structuredClone(PIPELINE), agents: ['swarm-coder'], errors: [], file: true, diff: '' };
  return { ok: true, json: async () => Promise.resolve(answer) };
};

// The Web UI server serves the orb engine at `/orbs.js`, and another module has the inspector and the canvas: here
// each is an empty module, and a test gives its own inspector and canvas.
const hooks = `const EMPTY = { url: 'data:text/javascript,', shortCircuit: true };
const STUB = {
  url: 'data:text/javascript,export const agentEditor = () => null; export const agentCanvas = () => null; export const markAgentFields = () => {};',
  shortCircuit: true,
};
export const resolve = (name, context, next) => {
  if (name === '/orbs.js') {
    return EMPTY;
  }
  return /agent-(?:editor|canvas)\\.mjs$/u.test(name) ? STUB : next(name, context);
};`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { render } = await import('./agents.mjs');

const tierEntries = (labels) =>
  ['haiku', 'sonnet', 'opus'].map((tier, i) => ({ tier, model: `${labels[i].toLowerCase()}-id`, label: labels[i] }));
const CLAUDE = { id: 'claude', displayName: 'Claude Code', models: tierEntries(['Haiku', 'Sonnet', 'Opus']) };
const ANTIGRAVITY = {
  id: 'antigravity',
  displayName: 'Antigravity',
  models: tierEntries(['Hydrogen', 'Neon', 'Carbon']),
};

const modelEntry = (model) => ({
  model,
  tier: model.toLowerCase(),
  meanCost: 0.5,
  passed: 1,
  rounds: 2,
  planWhen: 'The work is small.',
});

const roleEntry = (role, more = {}) => ({
  role,
  definition: role === 'orchestrator' ? 'orchestrator' : `swarm-${role}`,
  description: 'Ticket-swarm agent. Does the work.',
  access: role === 'orchestrator' ? 'repo root, no worktree' : 'read-only',
  pinned: null,
  file: `agents/swarm-${role}.md`,
  runs: 0,
  meanMs: 0,
  meanCost: 0,
  compactions: 0,
  spawnTokens: null,
  ...more,
});

/** The page model, with `active` as the Provider of the repo. */
const pageModel = (active = CLAUDE, more = {}) => ({
  roster: {
    models: ['Haiku', 'Sonnet', 'Opus'].map((m) => modelEntry(m)),
    roles: [
      roleEntry('coder', { runs: 3, meanMs: 120_000, meanCost: 0.25, spawnTokens: 18_230, compactions: 1.26 }),
      roleEntry('merger', { pinned: 'sonnet' }),
      roleEntry('optimizer'),
      roleEntry('orchestrator'),
    ],
  },
  hive: { agents: [], free: [] },
  status: { agents: 0, free: 0 },
  provider: active,
  providers: [CLAUDE, ANTIGRAVITY],
  ...more,
});

const settle = async () => {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
};

/** Draws the view, and again on each redraw that the view asks for. Returns what the fake parts got. */
async function draw(model, page = { el: new FakeEl('main'), aside: new FakeEl('aside'), calls: [] }, query = {}) {
  const deps = {
    agentEditor: (agent, ctx) => {
      page.calls.push({ editor: agent.role, ctx });
      return new FakeEl('section');
    },
    markAgentFields: (el, errors) => {
      page.calls.push({ marked: errors });
    },
    agentCanvas: (kind, ctx) => {
      page.calls.push({ canvas: kind, ctx });
      return new FakeEl('section');
    },
  };
  const nav = { inspector: page.aside, query, redraw: () => render(page.el, page.model, nav, deps) };
  page.model = model;
  nav.redraw();
  // The editor reads the pipeline, then the view draws again.
  await settle();
  await settle();
  return page;
}

const find = (el, wanted) => el.all().find((c) => wanted(c));
const byAttr = (el, name, value) => find(el, (c) => c.getAttribute(name) === value);
const button = (el, text) => find(el, (c) => c.tagName === 'BUTTON' && c.textContent.trim() === text);
const rowText = (el, role) => byAttr(el, 'data-agent', role).textContent;
const factText = (el, tier) => byAttr(el, 'data-model', tier).textContent;
const lastOf = (page, key) => page.calls.findLast((c) => c[key]);

/** The letters of the tier badges on the steps. */
const badgesOf = (el) =>
  el
    .all()
    .filter((c) => c.getAttribute('role') === 'img' && / · (?:medium|high|xhigh)$/u.test(c.title))
    .map((c) => c.textContent);

const thrice = (list) => list.flatMap((item) => [item, item, item]);

void test('the head has the hive mark with the agents at work and the free slots', async () => {
  const hive = {
    agents: [
      { role: 'coder', model: 'sonnet' },
      { role: 'coder', model: 'sonnet' },
    ],
    free: [{ key: 'p1' }],
  };
  const { el } = await draw(pageModel(CLAUDE, { hive, status: { agents: 2, free: 1 } }));
  const mark = el.querySelector('.hive-mark');
  assert.equal(mark.getAttribute('aria-label'), '2 agents at work, 1 free slot');
  assert.equal(mark.querySelectorAll('.lit').length, 1, 'one cell is lit: the coder');
  assert.equal(mark.querySelectorAll('.pip').length, 2);
  assert.equal(mark.querySelectorAll('.free').length, 1);
  assert.match(el.querySelector('.ag-head').textContent, /2 at work · 1 free slot/u);
  assert.match(rowText(el, 'coder'), /2 at work/u);
});

void test('with no agent at work, no cell is lit and no dot is live', async () => {
  const { el } = await draw(pageModel());
  assert.equal(el.querySelectorAll('.lit').length, 0);
  assert.equal(el.querySelectorAll('.live').length, 0);
});

void test('the ladder names the models with the labels of the Provider', async () => {
  const { el } = await draw(pageModel(ANTIGRAVITY));
  assert.deepEqual(badgesOf(el), thrice(['H', 'N', 'C']));
  assert.match(factText(el, 'haiku'), /^Hydrogen/u);
  assert.match(factText(el, 'haiku'), /hydrogen-id/u);
  assert.match(factText(el, 'sonnet'), /\$0\.50per run/u);
  assert.match(factText(el, 'sonnet'), /50%1 of 2/u);
  assert.match(el.querySelector('.stop').textContent, /after Carbon/u);
  assert.match(factText(el, 'sonnet'), /Merger is pinned here/u);
});

void test('the header of the ladder says after how many soft FAILs a tier climbs', async () => {
  const { el } = await draw(pageModel());
  assert.match(el.querySelector('.ladder-card').textContent, /or 3 soft FAILs, climbs one step/u);
});

void test('the Provider switch shows the models of the other Provider, without the numbers of the first', async () => {
  const { el } = await draw(pageModel());
  assert.match(factText(el, 'opus'), /^Opus/u);
  button(el, 'Antigravity').click();
  assert.match(factText(el, 'opus'), /^Carbon.*carbon-id/u);
  assert.doesNotMatch(factText(el, 'opus'), /\$0\.50/u);
  assert.equal(button(el, 'Antigravity').getAttribute('aria-pressed'), 'true');
  button(el, 'Claude Code').click();
  assert.match(factText(el, 'opus'), /\$0\.50/u);
});

void test('a row says where the agent runs, its context at spawn, its compactions and its numbers', async () => {
  const { el } = await draw(pageModel(ANTIGRAVITY));
  assert.match(rowText(el, 'coder'), /ladder tier/u);
  assert.match(rowText(el, 'coder'), /18\.2k/u);
  assert.match(rowText(el, 'coder'), /1\.3/u);
  assert.match(rowText(el, 'coder'), /3 · 2m · \$0\.25/u);
  assert.match(rowText(el, 'coder'), /Does the work\./u);
  assert.match(rowText(el, 'merger'), /Neonpinned/u);
  assert.match(rowText(el, 'merger'), /–/u, 'a dash stands for no context record');
  assert.match(rowText(el, 'optimizer'), /Neonown tier/u);
  assert.match(rowText(el, 'orchestrator'), /session model/u);
  assert.match(rowText(el, 'orchestrator'), /repo rootno worktree/u);
});

void test('a row has a chip for each run setting of its definition in the pipeline', async () => {
  const { el } = await draw(pageModel());
  assert.match(rowText(el, 'coder'), /cap \$3\.00autocompact 200k/u);
  assert.match(rowText(el, 'merger'), /defaults/u);
});

void test('a click on a row opens the inspector of that agent on the pipeline draft', async () => {
  const page = await draw(pageModel());
  byAttr(page.el, 'data-agent', 'coder').click();
  const { editor, ctx } = lastOf(page, 'editor');
  assert.equal(editor, 'coder');
  assert.equal(ctx.tab, 'limits');
  assert.deepEqual(ctx.draft.agents, PIPELINE.agents);
  assert.equal(page.aside.hidden, false);
  assert.ok(byAttr(page.el, 'data-agent', 'coder').classList.contains('on'));
  ctx.onTab('context');
  assert.equal(lastOf(page, 'editor').ctx.tab, 'context');
  lastOf(page, 'editor').ctx.close();
  assert.equal(page.aside.hidden, true);
  assert.equal(page.aside.children.length, 0);
});

void test('a change in the inspector shows in the row and in the save bar', async () => {
  const page = await draw(pageModel());
  byAttr(page.el, 'data-agent', 'merger').click();
  const { ctx } = lastOf(page, 'editor');
  ctx.draft.agents['swarm-merger'] = { mcp: [] };
  ctx.onChange();
  await settle();
  await settle();
  assert.match(rowText(page.el, 'merger'), /no MCP/u);
  const bar = page.el.querySelector('.pipe-bar');
  assert.equal(bar.hidden, false);
  assert.match(bar.textContent, /Changes not saved/u);
  // The inspector stays: the owner types in it.
  assert.equal(page.calls.filter((c) => c.editor).length, 1);
  assert.deepEqual(lastOf(page, 'marked').marked, [], 'the inspector gets the errors of each check');
  assert.equal(ctx.dirty(), true);
  button(page.el, 'Discard').click();
  await settle();
  await settle();
  assert.match(rowText(page.el, 'merger'), /defaults/u);
});

void test('the inspector gets the picked unit, the Providers, the save bar and the way to the canvas', async () => {
  const page = await draw(pageModel());
  button(page.el, 'light').click();
  byAttr(page.el, 'data-agent', 'coder').click();
  const { ctx } = lastOf(page, 'editor');
  assert.equal(ctx.unit, 'light');
  assert.deepEqual(
    ctx.providers.map((p) => p.id),
    ['claude', 'antigravity'],
  );
  assert.equal(ctx.dirty(), false);
  assert.equal(typeof ctx.save, 'function');
  assert.equal(typeof ctx.discard, 'function');
  button(page.el, 'Default').click();
  assert.equal(lastOf(page, 'editor').ctx.unit, null, 'another unit draws the inspector again');
  ctx.assist('swarm-coder');
  assert.equal(lastOf(page, 'canvas').canvas, 'agent');
  assert.equal(lastOf(page, 'canvas').ctx.target, 'swarm-coder');
  lastOf(page, 'canvas').ctx.close();
  await settle();
});

void test('New agent, New unit and Ask an agent replace the page with the canvas', async () => {
  const page = await draw(pageModel());
  button(page.el, 'New agent').click();
  assert.equal(lastOf(page, 'canvas').canvas, 'agent');
  assert.equal(page.el.querySelector('.ag-page'), null);
  assert.equal(lastOf(page, 'canvas').ctx.roster, page.model.roster);
  lastOf(page, 'canvas').ctx.close();
  await settle();
  assert.ok(page.el.querySelector('.ag-page'), 'close shows the roster again');
  button(page.el, 'New unit').click();
  assert.equal(lastOf(page, 'canvas').canvas, 'unit');
  assert.equal(lastOf(page, 'canvas').ctx.target, undefined);
  lastOf(page, 'canvas').ctx.close();
  await settle();
  button(page.el, 'light').click();
  button(page.el, 'Ask an agent…').click();
  assert.equal(lastOf(page, 'canvas').canvas, 'unit');
  assert.equal(lastOf(page, 'canvas').ctx.target, 'light');
  lastOf(page, 'canvas').ctx.close();
  await settle();
  button(page.el, 'Default').click();
});

void test('a unit with its own ladder dims the rungs outside it', async () => {
  const page = await draw(pageModel());
  byAttr(page.el, 'data-unit', 'light').click();
  const off = page.el.querySelectorAll('.step').filter((c) => c.classList.contains('off'));
  assert.deepEqual(
    off.map((c) => c.getAttribute('data-rung')),
    ['7', '8', '9'],
  );
  assert.match(page.el.querySelector('.ladder-card').textContent, /Unit light: Haiku, then Sonnet/u);
  assert.match(page.el.querySelector('.stop').textContent, /after Sonnet/u);
  assert.ok(byAttr(page.el, 'data-unit', 'light').classList.contains('on'));
  assert.match(byAttr(page.el, 'data-unit', 'light').textContent, /−tester · ladder Haiku, then Sonnet/u);
  byAttr(page.el, 'data-unit', 'default').click();
  assert.equal(page.el.querySelectorAll('.step').filter((c) => c.classList.contains('off')).length, 0);
});

void test('the same model does not draw the page again', async () => {
  const page = await draw(pageModel(ANTIGRAVITY));
  const row = byAttr(page.el, 'data-agent', 'coder');
  await draw(pageModel(ANTIGRAVITY), page);
  assert.equal(byAttr(page.el, 'data-agent', 'coder'), row);
  await draw(pageModel(CLAUDE), page);
  assert.notEqual(byAttr(page.el, 'data-agent', 'coder'), row);
});
