import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMPONENTS } from '../ui/ui-tokens.mjs';
import {
  decidingLens,
  blockers,
  checkComponents,
  componentMockup,
  componentTiles,
  lensesIn,
  lensView,
  mockupsLeft,
  openDecisions,
  unsignedLenses,
} from './plan-lenses.mjs';

class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.style = {};
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }
  append(...kids) {
    this.children.push(...kids);
  }
  addEventListener() {}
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

const known = COMPONENTS[0];

test('checkComponents: a new component must not be in the UI view, an extended one must be', () => {
  const [fresh, clash, extended, missing] = checkComponents([
    { change: 'new', name: 'Attachment tray' },
    { change: 'new', name: known.toLowerCase() },
    { change: 'extend', name: known.toUpperCase() },
    { change: 'reused', name: 'Nothing like it' },
  ]);
  assert.equal(fresh.ok, true);
  assert.equal(clash.ok, false);
  assert.match(clash.why, /extend it/);
  assert.equal(extended.ok, true);
  assert.equal(extended.name, known);
  assert.equal(missing.ok, false);
});

test('blockers: no impact blocks every lens', () => {
  for (const lens of ['story', 'code', 'ui']) {
    assert.deepEqual(blockers({}, lens), ['No impact yet.']);
  }
});

test('blockers: failing items block their own lens only', () => {
  const session = {
    impact: {
      story: { stories: [{ ok: false, why: 'no such story' }] },
      places: [{ ok: true }],
      files: [{ ok: false, why: 'no such file' }],
      interfaces: [],
      components: [],
      decisions: [],
    },
  };
  assert.deepEqual(blockers(session, 'story'), ['no such story']);
  assert.deepEqual(blockers(session, 'code'), ['no such file']);
  assert.deepEqual(blockers(session, 'ui'), []);
});

test('blockers: an open decision blocks the last lens, UI with screens, until a choice is made; UI waits for each newest mockup approved', () => {
  const session = {
    screens: [{ id: 'tray', title: 'Tray' }],
    mockups: [{ screen: 'tray', versions: [{ version: 1 }, { version: 2 }], approved: 2 }],
    impact: { components: [], decisions: [{ id: 'd1', question: 'Tray or chips?', options: ['Tray', 'Chips'] }] },
  };
  assert.deepEqual(
    openDecisions(session).map((d) => d.id),
    ['d1'],
  );
  assert.deepEqual(blockers(session, 'ui'), ['Tray or chips?']);
  const chosen = { ...session, choices: { d1: 'Tray' } };
  assert.deepEqual(openDecisions(chosen), []);
  assert.deepEqual(blockers(chosen, 'ui'), []);
  const redrawn = { ...chosen, mockups: [{ screen: 'tray', versions: [{ version: 1 }, { version: 2 }], approved: 1 }] };
  assert.deepEqual(mockupsLeft(redrawn), ['Tray']);
  assert.deepEqual(blockers(redrawn, 'ui'), ['Approve the mockup of Tray.']);
  const lean = { ...session, screens: [] };
  assert.deepEqual(blockers(lean, 'code'), ['Tray or chips?']);
  assert.deepEqual(blockers(lean, 'story'), []);
});

test('unsignedLenses: Story and Code always, UI with screens, less the lenses signed off', () => {
  assert.deepEqual(lensesIn({}), ['story', 'code']);
  assert.deepEqual(lensesIn({ screens: [{}] }), ['story', 'code', 'ui']);
  assert.deepEqual(unsignedLenses({ signoff: {} }), ['story', 'code']);
  assert.deepEqual(unsignedLenses({ signoff: { story: true, code: true } }), []);
  assert.deepEqual(unsignedLenses({ screens: [{}], signoff: { code: true } }), ['story', 'ui']);
  assert.deepEqual(unsignedLenses({ screens: [{}], signoff: { story: true, code: true, ui: true } }), []);
});

test('blockers: a dep or an asset that does not check holds the Code lens', () => {
  const session = {
    impact: {
      story: { stories: [] },
      places: [],
      files: [],
      interfaces: [],
      deps: [{ ok: false, why: 'depends on it already' }],
      assets: [{ ok: false, why: 'No folder art.' }, { ok: true }],
      components: [],
      decisions: [],
    },
  };
  assert.deepEqual(blockers(session, 'code'), ['depends on it already', 'No folder art.']);
  assert.deepEqual(blockers(session, 'story'), []);
});

test('blockers: a screen with no place holds the UI lens', () => {
  const session = {
    screens: [{ id: 'a', title: 'A' }],
    mockups: [{ screen: 'a', versions: [{ version: 1 }], approved: 1 }],
    impact: {
      story: { stories: [] },
      places: [],
      files: [],
      interfaces: [],
      screens: [{ id: 'a', place: '', ok: false, why: 'Name the place this screen shows.' }],
      components: [],
      decisions: [],
    },
  };
  assert.deepEqual(blockers(session, 'ui'), ['a: Name the place this screen shows.']);
});

const PART = {
  id: 'p1',
  screens: [{ id: 'component-lens-tab', title: 'Lens tab component', component: 'Lens tab', width: 960 }],
  mockups: [{ screen: 'component-lens-tab', versions: [{ version: 1 }, { version: 2 }], approved: 1, checks: [] }],
  impact: {
    components: [
      { name: 'Lens tab', change: 'new', ok: true },
      { name: 'Buttons', change: 'reused', ok: true },
    ],
    screens: [],
    decisions: [],
  },
};

test('componentMockup: where the mockup of a new or extended component stands; none for a reused one', () => {
  assert.deepEqual(componentMockup(PART, 'Lens tab'), {
    id: 'component-lens-tab',
    state: 'to approve',
    text: 'mockup to approve, v2',
  });
  const approved = { ...PART, mockups: [{ ...PART.mockups[0], approved: 2 }] };
  assert.equal(componentMockup(approved, 'Lens tab').text, 'mockup approved, v2');
  assert.equal(componentMockup({ ...PART, mockups: [] }, 'Lens tab').state, 'to draw');
  assert.equal(componentMockup({ ...PART, mockups: [] }, 'Lens tab').text, 'mockup to draw');
  const running = { ...PART, mockups: [{ screen: 'component-lens-tab', versions: [], running: true }] };
  assert.equal(componentMockup(running, 'Lens tab').text, 'mockup drawing');
  assert.equal(componentMockup(PART, 'Buttons'), null);
});

test('a plan with a component mockup and no screen: UI lens held by the mockup, the component tile shows where the mockup stands', (t) => {
  fakePage(t);
  assert.deepEqual(lensesIn(PART), ['story', 'code', 'ui']);
  assert.deepEqual(mockupsLeft(PART), ['Lens tab component']);
  assert.deepEqual(blockers(PART, 'ui'), ['Approve the mockup of Lens tab component.']);
  const tiles = componentTiles(PART.impact.components, PART);
  const marks = tiles.flatMap(all).filter((el) => el.attrs.get('class') === 'lens-comp-mockup');
  assert.deepEqual(
    marks.map((el) => [el.attrs.get('data-screen'), el.attrs.get('data-state'), el.textContent]),
    [['component-lens-tab', 'to approve', 'mockup to approve, v2']],
  );
});

test('lensView: the planner estimating while the impact runs, and a button to ask for it when there is none', (t) => {
  fakePage(t);
  Object.assign(globalThis.document, {
    documentElement: new El('html'),
    visibilityState: 'hidden',
    addEventListener() {},
  });
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
  globalThis.MutationObserver = class {
    observe() {}
  };
  const running = lensView({ impactRunning: true }, {}, 'code');
  assert.match(running.textContent, /The planner is estimating the impact/u);
  assert.equal(running.attrs.get('role'), 'status');
  const idle = lensView({}, {}, 'ui');
  assert.match(idle.textContent, /No impact yet/u);
  assert.match(idle.textContent, /One planner turn, a long one/u);
  const priced = lensView({ impactCost: { usd: 0.42, ms: 61e3 } }, {}, 'ui');
  assert.match(priced.textContent, /about \$0\.42 and 1 min last time/u);
  assert.ok(all(idle).some((el) => el.attrs.get('data-item') === 'estimate-impact'));
});

test('decidingLens: the choices are made on UI; with no screen on UX while the code waits, else on Architecture', () => {
  assert.equal(decidingLens({ screens: [{ id: 'home' }], impact: { waits: ['code'] } }), 'ui');
  assert.equal(decidingLens({ screens: [], impact: { waits: ['code'] } }), 'story');
  assert.equal(decidingLens({ screens: [], impact: {} }), 'code');
});
