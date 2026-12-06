// The Agents view names the models with the labels of the active Provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const nothing = () => {};

/** The part of the DOM that the view uses. */
class FakeEl {
  childNodes = [];
  attrs = new Map();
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

  /** This element's descendants, in document order. */
  all() {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }

  /** Only `.class` and `:scope > .class`. */
  querySelectorAll(selector) {
    const name = /\.([\w-]+)/u.exec(selector)?.[1];
    const from = selector.startsWith(':scope') ? this.children : this.all();
    return from.filter((c) => c.classList.contains(name));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getContext() {
    return new Proxy({}, { get: () => nothing, set: () => true });
  }

  addEventListener() {}

  removeEventListener() {}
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
// The pipeline editor of the view reads the server: here it gets no answer.
globalThis.fetch = () => new Promise(nothing);

// The Web UI server serves the orb engine at `/orbs.js`: here it is an empty module.
const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { render } = await import('./agents.mjs');

const ANTIGRAVITY = [
  { tier: 'haiku', model: 'h-id', label: 'Hydrogen' },
  { tier: 'sonnet', model: 's-id', label: 'Neon' },
  { tier: 'opus', model: 'o-id', label: 'Carbon' },
];

const modelEntry = (model) => ({
  model,
  tier: model.toLowerCase(),
  meanCost: 0.5,
  passed: 1,
  rounds: 2,
  planWhen: 'The work is small.',
});

const roleEntry = (role, pinned = null) => ({
  role,
  description: 'Does the work.',
  access: 'read-only',
  pinned,
  file: `agents/swarm-${role}.md`,
  runs: 0,
  meanMs: 0,
  meanCost: 0,
});

/** The page model. With no `models`, the Provider lists none. */
const pageModel = (models) => ({
  roster: {
    models: ['Haiku', 'Sonnet', 'Opus'].map((m) => modelEntry(m)),
    roles: [roleEntry('coder'), roleEntry('merger', 'sonnet'), roleEntry('optimizer'), roleEntry('orchestrator')],
  },
  status: { agents: 0, free: 3 },
  provider: models ? { models } : {},
});

function draw(model, el = new FakeEl('main')) {
  render(el, model, { inspector: new FakeEl('aside') });
  return el;
}

const find = (el, name, value) => el.all().find((c) => c.getAttribute(name) === value);

/** The title, the letter and the colour class of the card of each tier. */
function cardsOf(el) {
  return ['haiku', 'sonnet', 'opus'].map((tier) => {
    const card = find(el, 'data-model', tier);
    assert.ok(card, `a card for ${tier}`);
    assert.ok(card.classList.contains(`c-${tier}`), `the card of ${tier} keeps its colour`);
    const inside = card.all();
    return {
      title: inside.find((c) => c.tagName === 'H3').textContent,
      letter: inside.find((c) => c.getAttribute('aria-hidden') === 'true' && c.textContent.length === 1).textContent,
    };
  });
}

/** The badges of the legend: each has a model and an effort in its tooltip. */
const badgesOf = (el) =>
  el
    .all()
    .filter((c) => c.getAttribute('role') === 'img' && / · (?:medium|high|xhigh)$/u.test(c.title))
    .map((c) => ({ text: c.textContent, name: c.title.split(' · ')[0] }));

const roleText = (el, role) => find(el, 'data-role', role).textContent;

const names = (el) => cardsOf(el).map((c) => c.title);

const thrice = (list) => list.flatMap((item) => [item, item, item]);

void test('the cards and the legend badges use the labels of the Provider', () => {
  const el = draw(pageModel(ANTIGRAVITY));
  assert.deepEqual(cardsOf(el), [
    { title: 'Hydrogen', letter: 'H' },
    { title: 'Neon', letter: 'N' },
    { title: 'Carbon', letter: 'C' },
  ]);
  const badges = badgesOf(el);
  assert.deepEqual(
    badges.map((b) => b.text),
    thrice(['H', 'N', 'C']),
  );
  assert.deepEqual(
    badges.map((b) => b.name),
    thrice(['Hydrogen', 'Neon', 'Carbon']),
  );
});

void test('a pinned role and the optimizer name the label of the Provider', () => {
  const el = draw(pageModel(ANTIGRAVITY));
  assert.match(roleText(el, 'merger'), /pinned Neon/u);
  assert.match(roleText(el, 'optimizer'), /own tier: Neon medium/u);
  assert.match(roleText(el, 'coder'), /ladder tier/u);
  assert.match(roleText(el, 'orchestrator'), /your session model/u);
});

void test('with no models of a Provider, the tier names stay', () => {
  const el = draw(pageModel());
  assert.deepEqual(cardsOf(el), [
    { title: 'Haiku', letter: 'H' },
    { title: 'Sonnet', letter: 'S' },
    { title: 'Opus', letter: 'O' },
  ]);
  assert.deepEqual(
    badgesOf(el).map((b) => b.text),
    thrice(['H', 'S', 'O']),
  );
  assert.match(roleText(el, 'merger'), /pinned Sonnet/u);
  assert.match(roleText(el, 'optimizer'), /own tier: Sonnet medium/u);
});

void test('a switch of the Provider draws the page again', () => {
  const el = draw(pageModel());
  assert.deepEqual(names(el), ['Haiku', 'Sonnet', 'Opus']);
  draw(pageModel(ANTIGRAVITY), el);
  assert.deepEqual(names(el), ['Hydrogen', 'Neon', 'Carbon']);
  assert.match(roleText(el, 'optimizer'), /own tier: Neon medium/u);
  draw(pageModel(), el);
  assert.deepEqual(names(el), ['Haiku', 'Sonnet', 'Opus']);
});

void test('the same Provider does not draw the page again', () => {
  const el = draw(pageModel(ANTIGRAVITY));
  const card = find(el, 'data-model', 'haiku');
  draw(pageModel(ANTIGRAVITY), el);
  assert.equal(find(el, 'data-model', 'haiku'), card);
});
