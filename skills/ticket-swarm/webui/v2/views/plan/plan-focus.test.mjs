import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { focusView } = await import('./plan-focus.mjs');

class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.on = {};
    this.style = {
      vars: {},
      setProperty: (name, value) => {
        this.style.vars[name] = value;
      },
    };
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }
  append(...kids) {
    this.children.push(...kids);
  }
  replaceChildren(...kids) {
    this.children = kids;
  }
  addEventListener(name, fn) {
    this.on[name] = fn;
  }
  focus() {}
  get textContent() {
    return this.children.map((c) => (c instanceof El ? c.textContent : String(c))).join('');
  }
}

globalThis.document = {
  createElement: (tag) => new El(tag),
  createElementNS: (_ns, tag) => new El(tag),
  documentElement: new El('html'),
  visibilityState: 'hidden',
  addEventListener() {},
};
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
globalThis.MutationObserver = class {
  observe() {}
};

const all = (el) => [el, ...el.children.filter((c) => c instanceof El).flatMap(all)];
const item = (el, name) => all(el).find((one) => one.attrs.get('data-item') === name);
const having = (el, attr) => all(el).filter((one) => one.attrs.has(attr));
const click = (el) => el.on.click?.({ preventDefault() {} });

const question = (id, tiles, round = 2) => ({
  id,
  question: `Question ${id}?`,
  options: ['A', 'B'],
  recommended: 'A',
  answer: null,
  status: 'asking',
  round,
  tiles,
});

function session() {
  return {
    id: 's1',
    idea: 'Dark mode for the app',
    state: 'asking',
    outline: [{ title: 'Goal', status: 'done' }],
    decisions: [
      { id: 'q0', question: 'Theme source?', options: [], answer: 'The device', status: 'settled', round: 1 },
      question('q1', [
        { tile: 'mocks', why: 'Both options change the settings screen.' },
        { tile: 'code', why: 'Q1 touches the theme store.' },
      ]),
      question('q2', []),
    ],
  };
}

function setup(over = {}) {
  const calls = { tile: [], split: [], sent: [], redraw: 0 };
  const ui = {
    state: { target: null, sending: false, open: new Set(), reply: '', started: new Set() },
    send: (answers) => calls.sent.push(answers),
    other: () => {},
    redraw: () => {
      calls.redraw += 1;
    },
  };
  const fx = {
    tiles: ['spec'],
    split: false,
    tileTo: (id) => calls.tile.push(id),
    splitTo: (on) => calls.split.push(on),
    ...over,
  };
  return { ui, fx, calls };
}

const panes = (view) => all(view).filter((el) => el.attrs.get('class') === 'focus-pane');
const shownTiles = (view) => panes(view).map((el) => el.attrs.get('data-tile'));

test('the focused question is the only card, and the others wait as pills on it', () => {
  const s = session();
  const { ui, fx, calls } = setup();
  const view = focusView(ui, s, fx);
  assert.deepEqual(
    having(view, 'data-question').map((el) => el.attrs.get('data-question')),
    ['q1'],
  );
  assert.equal(item(view, 'focus:q1').attrs.get('aria-pressed'), 'true');
  click(item(view, 'focus:q2'));
  assert.equal(ui.state.target, 'q2');
  assert.equal(calls.redraw, 1);
  const next = focusView(ui, s, fx);
  assert.deepEqual(
    having(next, 'data-question').map((el) => el.attrs.get('data-question')),
    ['q2'],
  );
});

test('the recommended answer comes first and only Accept carries data-accept', () => {
  const { ui, fx, calls } = setup();
  const view = focusView(ui, session(), fx);
  assert.match(item(view, 'pick:q1').textContent, /RecommendedA/);
  assert.equal(item(view, 'option:q1:0').textContent, '2B');
  assert.ok(item(view, 'other:q1'));
  assert.deepEqual(
    having(view, 'data-accept').map((el) => el.attrs.get('data-item')),
    ['accept:q1'],
  );
  click(item(view, 'option:q1:0'));
  click(item(view, 'accept-all'));
  assert.deepEqual(calls.sent, [{ q1: 'B' }, { q1: 'A', q2: 'A' }]);
});

test('settled rounds are receipts in the log, the latest open and the older ones folded', () => {
  const s = session();
  s.decisions.unshift({ id: 'q00', question: 'Who?', options: [], answer: 'Everyone', status: 'settled', round: 0 });
  const { ui, fx } = setup();
  const view = focusView(ui, s, fx);
  const shut = all(view).filter((el) => el.attrs.get('class') === 'receipt');
  assert.deepEqual(
    shut.map((el) => el.attrs.get('open')),
    [undefined, ''],
  );
  assert.match(shut[1].textContent, /Round 1.*The device/);
});

test('the pane shows one tab, a suggested tab carries a mark and is offered with its why', () => {
  const { ui, fx, calls } = setup();
  const view = focusView(ui, session(), fx);
  assert.deepEqual(shownTiles(view), ['spec']);
  assert.equal(item(view, 'tile:spec').attrs.get('aria-selected'), 'true');
  assert.equal(item(view, 'tile:spec').textContent, 'Spec');
  const mocks = item(view, 'tile:mocks');
  assert.match(mocks.textContent, /✦Mocks/);
  assert.equal(mocks.attrs.get('aria-selected'), 'false');
  assert.equal(mocks.attrs.get('title'), 'Q2 suggests it: Both options change the settings screen.');
  const offer = all(view).find((el) => el.attrs.get('class') === 'focus-suggest');
  assert.equal(offer.attrs.get('data-tile'), 'mocks');
  assert.match(offer.textContent, /Q2 suggests Mocks: Both options change the settings screen\./);
  click(item(view, 'tile-open:mocks'));
  click(item(view, 'tile:code'));
  assert.deepEqual(calls.tile, ['mocks', 'code']);
});

test('the tickets tab stays hidden before the draft', () => {
  const { ui, fx } = setup({ tiles: ['tickets'] });
  const view = focusView(ui, session(), fx);
  assert.equal(item(view, 'tile:tickets'), undefined);
  assert.deepEqual(shownTiles(view), ['code']);
});

test('split shows the last picked tab beside the first, or the suggested one', () => {
  const { ui, fx, calls } = setup({ tiles: ['story', 'spec'] });
  const one = focusView(ui, session(), fx);
  click(item(one, 'split'));
  assert.deepEqual(calls.split, [true]);
  assert.deepEqual(shownTiles(focusView(ui, session(), { ...fx, split: true })), ['story', 'spec']);
  const hinted = focusView(ui, session(), { ...fx, tiles: ['story'], split: true });
  assert.deepEqual(shownTiles(hinted), ['story', 'mocks']);
  assert.equal(item(hinted, 'split').attrs.get('aria-pressed'), 'true');
  const s = session();
  s.decisions[1].tiles = [];
  assert.deepEqual(shownTiles(focusView(ui, s, { ...fx, tiles: ['code'], split: true })), ['code', 'story']);
});
