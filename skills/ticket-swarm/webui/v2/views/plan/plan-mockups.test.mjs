import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWaits, stateOf, undrawnBar } from './plan-mockups.mjs';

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

test('stateOf: a mockup with no version is to draw, and drawing only while its turn runs', () => {
  assert.equal(stateOf({ versions: [] }), 'to draw');
  assert.equal(stateOf({ versions: [], running: true }), 'drawing');
  assert.equal(stateOf({ versions: [{ version: 1 }], approved: null }), 'to approve');
  assert.equal(stateOf({ versions: [{ version: 1 }], approved: 1, running: true }), 'change asked');
  assert.equal(stateOf({ versions: [{ version: 1 }], approved: 1 }), 'approved');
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
