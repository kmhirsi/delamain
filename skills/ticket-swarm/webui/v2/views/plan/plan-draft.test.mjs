// Unit tests of the ticket preview of a plan (SPEC 5.12): the map-update tickets, their Drop and Keep, and the
// count of Create.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptMapTickets, mapList, preview } from './plan-draft.mjs';

/** An element of the fake page: its tag, its attributes, its children and its click handler. */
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

/** A fake page for the length of test `t`. */
function fakePage(t) {
  const before = globalThis.document;
  globalThis.document = { createElement: (tag) => new El(tag), createElementNS: (_ns, tag) => new El(tag) };
  t.after(() => {
    globalThis.document = before;
  });
}

const all = (el) => [el, ...el.children.filter((c) => c instanceof El).flatMap(all)];
const find = (el, item) => all(el).find((e) => e.attrs.get('data-item') === item);

const TICKETS = [
  { id: 't1', title: 'Server', body: '', model: 'Tier 2', blockedBy: [], screens: [] },
  { id: 't2', title: 'Client', body: '', model: 'Tier 2', blockedBy: ['t1'], screens: [] },
];
const MAP = (id, title, more = {}) => ({
  id,
  title,
  body: '',
  model: 'Tier 2',
  blockedBy: ['t1', 't2'],
  screens: [],
  map: true,
  dropped: false,
  ...more,
});
const MAPS = [
  MAP('map-design', 'Recapture the Design map'),
  MAP('map-code', 'Refresh the Codebase map', { dropped: true }),
];

const fakeUi = () => {
  const calls = [];
  return {
    calls,
    state: { saving: false, publishing: false, started: new Set(), note: '' },
    mapTicket: (ticket, drop) => calls.push([ticket, drop]),
    show() {},
    change() {},
    publish() {},
    delegate() {},
    fix() {},
  };
};

const session = (more = {}) => ({
  id: 's1',
  state: 'done',
  decisions: [],
  draft: { title: 'Lenses', body: '', tickets: TICKETS },
  mapTickets: MAPS,
  impact: { story: {}, places: [], ways: [], files: [], interfaces: [], components: [], decisions: [] },
  signoff: { story: true, code: true },
  ...more,
});

test('keptMapTickets: the map tickets Create makes, without the dropped ones and their mark', () => {
  assert.deepEqual(
    keptMapTickets(session()).map((t) => [t.id, 'dropped' in t]),
    [['map-design', false]],
  );
  assert.deepEqual(keptMapTickets({}), []);
});

test('mapList: each map ticket with Drop, or Keep once dropped, posting its toggle', (t) => {
  fakePage(t);
  const ui = fakeUi();
  const list = mapList(ui, session());
  assert.equal(list.attrs.get('data-item'), 'map-tickets');
  assert.match(list.textContent, /^Map updates/);
  const rows = all(list).filter((e) => e.attrs.has('data-map'));
  assert.deepEqual(
    rows.map((r) => [r.attrs.get('data-map'), r.attrs.get('data-dropped') ?? null]),
    [
      ['map-design', null],
      ['map-code', 'true'],
    ],
  );
  assert.match(rows[0].textContent, /Recapture the Design map.*Blocked by: every feature ticket.*Drop$/);
  assert.match(rows[1].textContent, /dropped: Create leaves it out.*Keep$/);
  find(list, 'map:map-design').handlers.click();
  find(list, 'map:map-code').handlers.click();
  assert.deepEqual(ui.calls, [
    ['map-design', true],
    ['map-code', false],
  ]);
});

test('mapList: nothing with no map ticket or no draft ticket; after Create, the made ones with their number', (t) => {
  fakePage(t);
  const ui = fakeUi();
  assert.equal(mapList(ui, session({ mapTickets: [] })), null);
  assert.equal(mapList(ui, session({ draft: { title: 'x', tickets: [] } })), null);
  const published = { parent: 9, complete: true, created: [{ draftId: 'map-design', number: 12 }] };
  const list = mapList(ui, session({ published }));
  const rows = all(list).filter((e) => e.attrs.has('data-map'));
  assert.deepEqual(
    rows.map((r) => r.attrs.get('data-map')),
    ['map-design'],
  );
  assert.match(rows[0].textContent, /^#12 Recapture the Design map/);
  assert.equal(find(list, 'map:map-design'), undefined, 'no toggle once on the board');
  assert.equal(mapList(ui, session({ published: { ...published, created: [] } })), null);
});

test('preview: the Create button counts the kept map tickets', (t) => {
  fakePage(t);
  const ui = fakeUi();
  const create = (s) => find(preview(ui, s), 'create').textContent;
  assert.equal(create(session()), 'Create 3 tickets on the board');
  assert.equal(create(session({ mapTickets: [] })), 'Create 2 tickets on the board');
  assert.ok(find(preview(ui, session()), 'map-tickets'));
});
