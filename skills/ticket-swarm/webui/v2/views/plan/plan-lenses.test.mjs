import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMPONENTS } from '../ui/ui-tokens.mjs';
import {
  blockers,
  checkComponents,
  componentMockup,
  extrasCard,
  lensesIn,
  lensView,
  mockupsLeft,
  openDecisions,
  screenPlaces,
  unsignedLenses,
} from './plan-lenses.mjs';

/** An element of the fake page: its tag, its attributes and its children, and the text in it. */
class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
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

/** A fake page for the length of test `t`. */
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

test('extrasCard: the deps and the assets with their change, and why one fails; nothing with none', (t) => {
  fakePage(t);
  assert.equal(extrasCard({ deps: [], assets: [] }), null);
  assert.equal(extrasCard(null), null);
  const card = extrasCard({
    deps: [
      { change: 'add', name: 'left-pad', source: 'npm', dev: true, note: 'pads', ok: true },
      { change: 'add', name: 'playwright', ok: false, why: 'The repo depends on playwright already.' },
    ],
    assets: [{ change: 'new', path: 'src/lens.svg', kind: 'icon', usedBy: ['Lens tab'], ok: true }],
  });
  const text = card.textContent;
  assert.match(text, /Dependencies · 2/u);
  assert.match(text, /left-pad dev · npm · pads/u);
  assert.match(text, /depends on playwright already/u);
  assert.match(text, /Assets · 1/u);
  assert.match(text, /src\/lens\.svg icon · used by Lens tab/u);
  const rows = all(card).filter((el) => el.tag === 'li');
  assert.deepEqual(
    rows.map((li) => li.attrs.get('data-ok')),
    ['true', 'false', 'true'],
  );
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

test('screenPlaces: each screen with the place it shows, a new place marked, and why one fails', (t) => {
  fakePage(t);
  assert.equal(screenPlaces({ screens: [] }), null);
  const el = screenPlaces({
    screens: [
      { id: 'a', title: 'Composer' },
      { id: 'b', title: 'Popup' },
      { id: 'c', title: 'Lost' },
      { id: 'd', title: 'Unplaced' },
    ],
    impact: {
      screens: [
        { id: 'a', place: 'plan', name: 'Plan view', ok: true },
        { id: 'b', place: 'popup', name: 'popup', fresh: true, ok: true },
        { id: 'c', place: 'nowhere', ok: false, why: 'No place nowhere on the map, nor a new one here.' },
      ],
    },
  });
  const rows = el.children;
  assert.deepEqual(
    rows.map((li) => [li.attrs.get('data-screen'), li.attrs.get('data-ok')]),
    [
      ['a', 'true'],
      ['b', 'true'],
      ['c', 'false'],
      ['d', 'false'],
    ],
  );
  assert.match(rows[0].textContent, /Composer at Plan view/u);
  assert.match(rows[1].textContent, /Popup at popupnew place/u);
  assert.match(rows[2].textContent, /No place nowhere/u);
  assert.match(rows[3].textContent, /Unplaced at no place yet/u);
});

/** A plan whose only mockup is the one of its new component, as the server sends it. */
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

test('a plan with a component mockup and no screen: UI lens, held by the mockup, no place asked of it', (t) => {
  fakePage(t);
  assert.deepEqual(lensesIn(PART), ['story', 'code', 'ui']);
  assert.deepEqual(mockupsLeft(PART), ['Lens tab component']);
  assert.deepEqual(blockers(PART, 'ui'), ['Approve the mockup of Lens tab component.']);
  assert.equal(screenPlaces(PART), null);
  const lens = lensView(PART, {}, 'ui');
  const marks = all(lens).filter((el) => el.attrs.get('class') === 'lens-comp-mockup');
  assert.deepEqual(
    marks.map((el) => [el.attrs.get('data-screen'), el.attrs.get('data-state'), el.textContent]),
    [['component-lens-tab', 'to approve', 'mockup to approve, v2']],
  );
});
