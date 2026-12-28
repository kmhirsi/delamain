import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeEl, buttonOf, fakeFetch, find, settle } from '../agents/agent-test-dom.mjs';

FakeEl.prototype.contains = function contains(el) {
  return el === this || this.all().includes(el);
};
FakeEl.prototype.replaceWith = function replaceWith(next) {
  this.parentElement.insertBefore(next, this);
  this.remove();
};
FakeEl.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, width: 800, height: 600 });
const keys = [];
globalThis.document.addEventListener = (type, listener) => type === 'keydown' && keys.push(listener);

const { changesEl, hasParts } = await import('./plan-changes.mjs');
const { closeCompare, openPart, syncCompare } = await import('./plan-compare.mjs');
const { partsIn } = await import('./plan-parts.mjs');

const versions = (...uses) => uses.map((one, i) => ({ version: i + 1, uses: one }));
const session = (over = {}) => ({
  id: 'p1',
  impact: {
    components: [
      { name: 'Machine row', change: 'new', note: 'one shape for each machine' },
      { name: 'Switch', change: 'extend' },
      { name: 'Banner', change: 'reused', note: 'as it is' },
    ],
  },
  screens: [
    { id: 'on', title: 'All on' },
    { id: 'row', title: 'Machine row component', component: 'Machine row', exists: false },
    { id: 'switch', title: 'Switch component', component: 'Switch', exists: true },
  ],
  mockups: [
    { screen: 'on', versions: versions(null) },
    { screen: 'switch', versions: versions(null) },
  ],
  ...over,
});
const rowOf = (el, name) => el.querySelector(`[data-item="part:${name}"]`);

fakeFetch({ 'GET /plan/mockup': () => ({ status: 500, body: { error: 'the file is gone' } }) });

test('changesEl: one row per changed component, the used ones folded, and the silence of old drawings said', () => {
  const el = changesEl(session(), { id: 'p1' });
  const rows = el.querySelectorAll('.uc');
  assert.deepEqual(
    rows.map((row) => [row.getAttribute('data-item'), row.getAttribute('data-state')]),
    [
      ['part:Machine row', 'todo'],
      ['part:Switch', 'ready'],
    ],
  );
  assert.match(el.querySelector('.uc-silent').textContent, /do not say which components they use/u);
  assert.match(el.querySelector('.uc-same').textContent, /^The plan uses 1 more component as it is: Banner/u);
  assert.match(rows[0].textContent, /There is no Machine row today: it is new\./u);
  assert.match(rows[0].textContent, /Not drawn yet\./u);
  assert.equal(hasParts(session()), true);
  assert.equal(hasParts({ screens: [{ id: 'on' }] }), false);
});

test('changesEl: Draw and Approve go the way of the contract, and the pressed one answers at once', () => {
  const calls = [];
  const fx = { id: 'p1', draw: (...a) => calls.push(['draw', ...a]), approve: (...a) => calls.push(['approve', ...a]) };
  const el = changesEl(session(), fx);
  buttonOf(rowOf(el, 'Machine row'), 'Draw it').fire('click');
  buttonOf(rowOf(el, 'Switch'), 'Approve').fire('click');
  assert.deepEqual(calls, [
    ['draw', 'row'],
    ['approve', 'switch', 1],
  ]);
  const sending = changesEl(session(), { ...fx, saving: true });
  assert.equal(rowOf(sending, 'Switch').getAttribute('data-state'), 'sending');
  assert.ok(buttonOf(rowOf(sending, 'Switch'), 'Approving…').disabled);
  const done = session();
  done.mockups[1].approved = 1;
  assert.match(rowOf(changesEl(done, fx), 'Switch').textContent, /Approved v1/u);
  const works = session();
  works.mockups[1].running = true;
  assert.match(rowOf(changesEl(works, fx), 'Switch').textContent, /The designer draws the next version/u);
});

test('changesEl: a drawing that cannot be read says so in the row', async () => {
  const el = changesEl(session({ id: 'broken' }), { id: 'broken' });
  assert.match(rowOf(el, 'Switch').textContent, /Reading the drawing…/u);
  await settle();
  await settle();
  assert.match(rowOf(el, 'Switch').textContent, /The drawing cannot be read\./u);
});

test('changesEl: a component changed since it was approved says so', () => {
  const signatures = { ui: { changes: [{ kind: 'component', key: 'Switch' }] } };
  const el = changesEl(session({ signatures }), { id: 'p1' });
  assert.equal(rowOf(el, 'Switch').querySelector('.uc-since').textContent, 'Changed since you approved it.');
  assert.equal(rowOf(el, 'Machine row').querySelector('.uc-since'), null);
});

test('the comparison opens over the plan, asks for a change in the chat, and Escape goes back to where you were', () => {
  const at = { sub: 'screens', focusScreen: 'on' };
  const asked = [];
  const fx = () => ({
    id: 'p1',
    ...at,
    drawingTo: (sub, screen) => Object.assign(at, { sub, focusScreen: screen }),
    askOpen: () => asked.push('ask'),
  });
  const page = new FakeEl('div');
  page.setAttribute('id', 'view');
  const whole = new FakeEl('div');
  whole.setAttribute('class', 'plan-whole');
  page.append(whole);
  whole.closest = () => page;
  const s = session();
  syncCompare(whole, s, fx());
  assert.equal(whole.querySelector('.uc-layer'), null);
  openPart(s, fx(), partsIn(s).changed[1], null);
  assert.deepEqual(at, { sub: 'components', focusScreen: 'switch' });
  syncCompare(whole, s, fx());
  const layer = whole.querySelector('.uc-layer');
  layer.checkVisibility = () => true;
  assert.match(layer.textContent, /Switch v1 is to approve/u);
  assert.match(layer.textContent, /2 of 2/u);
  buttonOf(layer, 'Ask for a change').fire('click');
  assert.deepEqual(asked, ['ask']);
  const press = { key: 'Escape', defaultPrevented: true, preventDefault: () => {} };
  keys.at(-1)(press);
  assert.equal(at.focusScreen, 'switch');
  keys.at(-1)({ ...press, defaultPrevented: false });
  assert.deepEqual(at, { sub: 'screens', focusScreen: 'on' });
  syncCompare(whole, s, fx());
  assert.equal(whole.querySelector('.uc-layer'), null);
});

test('the comparison of a component with no drawing yet offers to draw it', () => {
  const page = new FakeEl('div');
  const whole = new FakeEl('div');
  page.append(whole);
  whole.closest = () => page;
  syncCompare(whole, session(), { id: 'p1', sub: null, focusScreen: 'row' });
  const layer = whole.querySelector('.uc-layer');
  assert.ok(buttonOf(layer, 'Draw it'));
  assert.equal(
    find(layer, (one) => one.getAttribute('data-item') === 'mode:swipe'),
    undefined,
  );
});

test('an approved component has Undo beside it, for that version, until the tickets are on the board', () => {
  const calls = [];
  const fx = { id: 'p1', unapprove: (...a) => calls.push(a) };
  const mockups = [{ screen: 'switch', approved: 1, versions: versions(null) }];
  const row = rowOf(changesEl(session({ mockups }), fx), 'Switch');
  assert.match(row.textContent, /Approved v1/u);
  buttonOf(row, 'Undo').fire('click');
  assert.deepEqual(calls, [['switch', 1]]);
  assert.ok(buttonOf(rowOf(changesEl(session({ mockups }), { ...fx, saving: true }), 'Switch'), 'Undo').disabled);
  const done = rowOf(changesEl(session({ mockups, published: { parent: 7 } }), fx), 'Switch');
  assert.equal(buttonOf(done, 'Undo'), undefined);
});

test('a component pressed at another station compares at UI, and closing it goes back to that station', () => {
  const moves = [];
  const s = session({ state: 'done', decisions: [], draft: { title: 'x', tickets: [] }, scopeState: 'approved' });
  const drawingTo = (...a) => moves.push(a);
  const fx = { id: 'p1', part: 'spec', sub: null, focusScreen: null, drawingTo };
  assert.equal(openPart(s, fx, partsIn(s).changed[1], null), true);
  const page = new FakeEl('div');
  const whole = new FakeEl('div');
  page.append(whole);
  whole.closest = () => page;
  syncCompare(whole, s, { ...fx, part: 'ui', sub: 'components', focusScreen: 'switch' });
  assert.equal(closeCompare(), true);
  assert.deepEqual(moves, [
    ['components', 'switch', { part: 'ui', history: false }],
    ['all', '', { part: 'spec', history: false }],
  ]);
  assert.equal(whole.querySelector('.uc-layer'), null);
});
