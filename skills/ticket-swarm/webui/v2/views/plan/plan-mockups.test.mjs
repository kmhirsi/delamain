import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWaits, mockupCard, stateOf, undrawnBar, weightOf } from './plan-mockups.mjs';

class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.handlers = {};
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }
  append(...kids) {
    this.children.push(...kids);
  }
  addEventListener(type, handler) {
    this.handlers[type] = handler;
  }
  get textContent() {
    return this.children.map((c) => (c instanceof El ? c.textContent : String(c))).join('');
  }
}

function fakePage(t) {
  const before = globalThis.document;
  globalThis.document = { createElement: (tag) => new El(tag), createElementNS: (_ns, tag) => new El(tag) };
  t.after(() => {
    globalThis.document = before;
  });
}

const all = (el) => [el, ...el.children.filter((c) => c instanceof El).flatMap(all)];
const find = (el, item) => all(el).find((e) => e.attrs.get('data-item') === item);
const CHIPS = { id: 'component-chips', title: 'Chips component', component: 'Chips', width: 960 };
const MAP = { id: 'map', title: 'Map', width: 1440 };

test('weightOf: lean with no mockup, else the screens and the component mockups the contract holds', () => {
  assert.equal(weightOf([]), 'lean, no screen');
  assert.equal(weightOf([{ id: 'a' }]), 'full, 1 screen');
  assert.equal(weightOf([{ id: 'a' }, { id: 'b' }]), 'full, 2 screens');
  assert.equal(weightOf([{ id: 'a' }, { id: 'component-x', component: 'X' }]), 'full, 1 screen, 1 component mockup');
  assert.equal(
    weightOf([
      { id: 'component-x', component: 'X' },
      { id: 'component-y', component: 'Y' },
    ]),
    'full, 0 screens, 2 component mockups',
  );
});

test('stateOf: a mockup with no version is to draw, and drawing only while its turn runs', () => {
  assert.equal(stateOf({ versions: [] }), 'to draw');
  assert.equal(stateOf({ versions: [], running: true }), 'drawing');
  assert.equal(stateOf({ versions: [{ version: 1 }], approved: null }), 'to approve');
  assert.equal(stateOf({ versions: [{ version: 1 }], approved: 1, running: true }), 'change asked');
  assert.equal(stateOf({ versions: [{ version: 1 }], approved: 1 }), 'approved');
});

test('an undrawn card says so, has Draw and no Approve, and Draw starts the turn of that screen', (t) => {
  fakePage(t);
  const drawn = [];
  const card = mockupCard(CHIPS, { versions: [] }, { id: 'p1', draw: (id) => drawn.push(id) });
  assert.match(card.textContent, /Not drawn yet/u);
  assert.match(card.textContent, /to draw/u);
  assert.equal(find(card, 'approve:component-chips'), undefined);
  find(card, 'draw:component-chips').handlers.click();
  assert.deepEqual(drawn, ['component-chips']);
  assert.equal(find(card, 'draw:component-chips').attrs.has('disabled'), false);
  const busy = mockupCard(CHIPS, { versions: [] }, { id: 'p1', sending: true });
  assert.equal(find(busy, 'draw:component-chips').attrs.has('disabled'), true);
});

test('the undrawn bar counts the mockups with no version and no turn; none when all are drawn or drawing', (t) => {
  fakePage(t);
  const asked = [];
  const session = {
    mockups: [
      { screen: 'map', versions: [{ version: 1 }] },
      { screen: 'component-chips', versions: [] },
    ],
  };
  const bar = undrawnBar(session, [MAP, CHIPS], { drawUndrawn: () => asked.push('all') });
  assert.match(bar.textContent, /1 mockup is not drawn yet: Chips component\./u);
  assert.match(bar.textContent, /Draw it/u);
  find(bar, 'draw-undrawn').handlers.click();
  assert.deepEqual(asked, ['all']);
  const two = undrawnBar({ mockups: [] }, [MAP, CHIPS], {});
  assert.match(two.textContent, /2 mockups are not drawn yet: Map, Chips component\./u);
  assert.match(two.textContent, /Draw all 2/u);
  const running = { mockups: [{ screen: 'map', versions: [], running: true }] };
  assert.equal(find(undrawnBar(running, [MAP, CHIPS], {}), 'draw-undrawn').attrs.has('disabled'), true);
  assert.equal(undrawnBar({ mockups: [{ screen: 'map', versions: [], running: true }] }, [MAP], {}), null);
  assert.equal(undrawnBar(session, [MAP], {}), null);
});

test('a card whose image fails to load shows a note in its place, not a broken image', (t) => {
  fakePage(t);
  const card = mockupCard(MAP, { versions: [{ version: 1 }] }, { id: 'p1' });
  const img = all(card).find((e) => e.tag === 'img');
  assert.ok(img?.handlers.error, 'the image listens for its failure');
  let replaced = null;
  img.replaceWith = (note) => {
    replaced = note;
  };
  img.handlers.error();
  assert.match(replaced.textContent, /No preview image was rendered/u);
  assert.match(replaced.attrs.get('class'), /no-png/u);
});

test('Create names what it waits for, the mockup checks included', () => {
  const words = createWaits({
    state: 'thinking',
    decisions: [{ id: 'D1', status: 'open' }],
    mockups: [
      { screen: 'a', checking: true },
      { screen: 'b', checksMissing: true },
    ],
  });
  for (const said of [
    'the planner is writing',
    '1 question to answer',
    'checks being written for 1 mockup',
    'checks missing on 1 mockup',
  ]) {
    assert.ok(words.includes(said), `${said}: ${words.join(', ')}`);
  }
});
