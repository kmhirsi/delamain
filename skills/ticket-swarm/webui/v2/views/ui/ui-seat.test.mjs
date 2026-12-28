import '../agents/agent-test-dom.mjs';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { h } from '../../shell/dom.mjs';
import { setExtras } from '../../shell/seat.mjs';
import { fakeFetch, find, settle } from '../agents/agent-test-dom.mjs';
import { sectionRail } from './ui-parts.mjs';
import { agreedChip, featurePart, revealSeat, sameName, seatFeature, seatRoot, uiSeat } from './ui-seat.mjs';
import { renderSpec } from './ui-spec.mjs';

globalThis.addEventListener ??= () => {};

const GROUPS = [['Expression', [['components', 'Components']]]];

const item = (kind, name, change, more = {}) => ({
  key: `${kind}:${name}`,
  kind,
  change,
  name,
  group: kind,
  say: '',
  note: '',
  at: [name],
  bad: null,
  state: null,
  why: null,
  ...more,
});

const extrasWith = (more = {}) => ({
  key: 'one',
  impact: null,
  items: [],
  branch: null,
  held: { at: null },
  title: 'UI',
  lead: null,
  top: () => [],
  foot: () => [],
  onPick() {},
  sections: [{ id: 'screens', name: 'Screens', el: () => h('p', { 'data-body': '' }, 'the screens') }],
  ...more,
});

const fieldIn = () => h('textarea', { 'data-field': 'say' }, 'typed');

const toneOf = (more, change = 'new') => agreedChip(item('component', 'A', change, more)).getAttribute('data-tone');

const cardOf = (name) => h('div', { 'data-component': name }, h('dt', { 'data-name': '' }, name));

function pageOf(place) {
  const root = seatRoot({ class: 'ui', 'data-section': '' }, place.id);
  root.append(
    sectionRail('ui', 'Sections', GROUPS, null, place.hrefOf),
    h(
      'div',
      { class: 'ui-main' },
      h(
        'section',
        { id: 'ui-components' },
        h('h2', {}, 'Components'),
        h('p', {}, 'Lead'),
        cardOf('Switch'),
        cardOf('Buttons'),
      ),
    ),
  );
  return root;
}

function seatedAt(hash, extras) {
  globalThis.location.hash = hash;
  setExtras('ui', extras);
  return uiSeat();
}

const linksOf = (root) =>
  root
    .querySelector('.ui-rail')
    .querySelectorAll('a')
    .map((one) => [one.textContent, one.getAttribute('href')]);

afterEach(() => {
  setExtras('ui', null);
  globalThis.location.hash = '';
});

test('the view alone has no seat, no extras and its own addresses', () => {
  const place = seatedAt('#ui/colour', extrasWith());

  assert.deepEqual([place.id, place.extras, place.arg], [null, null, 'colour']);
  assert.deepEqual([place.hrefOf('type'), place.hrefOf(null)], ['#ui/type', '#ui']);
  const root = pageOf(place);
  seatFeature(root, place);
  assert.equal(root.querySelector('.ui-feature'), null);
  assert.equal(root.getAttribute('data-seat'), null);
});

test('in a host the rail starts with This feature, opened by default, and each link stays in the host', () => {
  const place = seatedAt('#feature/12?lens=ui&shot=a', extrasWith());
  const root = pageOf(place);
  seatFeature(root, place);
  revealSeat(root, place, GROUPS);

  assert.deepEqual(linksOf(root), [
    ['Screens', '#feature/12?lens=ui&part=feature-screens&shot=a'],
    ['Components', '#feature/12?lens=ui&part=components&shot=a'],
  ]);
  assert.equal(root.querySelector('.ui-label').textContent, 'This feature');
  assert.equal(root.querySelector('[aria-current="true"]').textContent, 'Screens');
  assert.equal(root.querySelector('.ui-main').children[0].className, 'ui-feature');
  assert.equal(root.querySelector('.ct-box'), null);
});

test('an id of a section of a host never meets the id of a real section', () => {
  assert.equal(featurePart('colour'), 'feature-colour');
});

test('the agreed items are a list at the top of This feature, with what the host puts over and under it', () => {
  const place = seatedAt(
    '#plan/dark-mode?tab=ui',
    extrasWith({
      items: [item('component', 'Switch', 'extend')],
      lead: 'The lead',
      top: () => [h('p', { class: 'over' }, 'over')],
      foot: () => [h('p', { class: 'under' }, 'under')],
    }),
  );
  const root = pageOf(place);
  seatFeature(root, place);

  const words = root.querySelector('.ui-feature').children[0].textContent;
  assert.match(words, /^UI1 changeoverThe lead.*Switch.*under$/u);
  assert.equal(linksOf(root)[0][0], 'What was agreed');
});

const chipOf = ({ name }) => h('button', { class: 'ui-agreed', 'data-cd': name }, 'Extended');

test('a host that shows its own changes has no box of agreed items, and its own chip on each card', () => {
  const place = seatedAt(
    '#plan/dark-mode?tab=ui',
    extrasWith({ items: [item('component', 'Switch', 'extend')], box: false, chipOf }),
  );
  const root = pageOf(place);
  seatFeature(root, place);

  assert.equal(root.querySelector('.ct-box'), null);
  assert.equal(linksOf(root)[0][0], 'Screens');
  assert.equal(root.querySelector('.ui-agreed').getAttribute('data-cd'), 'Switch');
});

test('a component of the contract is marked on its own card, and a new one stands as a ghost', () => {
  const items = [
    item('component', 'switch', 'extend', { state: 'missing' }),
    item('component', 'Button', 'use'),
    item('component', 'Theme picker', 'new', { note: 'Three choices.' }),
    item('component', 'Nowhere', 'use'),
  ];
  const place = seatedAt('#feature/12?lens=ui', extrasWith({ items }));
  const root = pageOf(place);
  seatFeature(root, place);

  const chips = root.querySelectorAll('[data-component]').map((card) => card.querySelector('.ui-agreed'));
  assert.deepEqual(
    chips.map((one) => [one.textContent.trim(), one.getAttribute('data-tone')]),
    [
      ['Extended', 'red'],
      ['Used', null],
    ],
  );
  const ghosts = root.querySelector('.ui-ghosts');
  assert.equal(ghosts.children.length, 1);
  assert.match(ghosts.textContent, /Theme picker New.*Three choices\.Not built yet/u);
  assert.equal(root.querySelector('[id="ui-components"]').children[2], ghosts);
});

test('new extras redraw only the feature and its marks', () => {
  const first = seatedAt('#feature/12?lens=ui', extrasWith({ items: [item('component', 'Switch', 'extend')] }));
  const root = pageOf(first);
  seatFeature(root, first);
  const real = root.querySelector('[id="ui-components"]');
  const drawn = root.querySelector('.ui-feature');

  seatFeature(root, uiSeat());
  assert.equal(root.querySelector('.ui-feature'), drawn);

  seatFeature(root, seatedAt('#feature/12?lens=ui', extrasWith({ key: 'two' })));
  assert.notEqual(root.querySelector('.ui-feature'), drawn);
  assert.equal(root.querySelectorAll('.ui-feature').length, 1);
  assert.equal(root.querySelector('[id="ui-components"]'), real);
  assert.equal(root.querySelector('.ui-agreed'), null);
  assert.equal(root.querySelector('[data-agreed]'), null);
});

test('a page that was moved by its host keeps its place and the field in use', () => {
  const sections = [{ id: 'screens', name: 'Screens', el: fieldIn }];
  const place = seatedAt('#plan/dark-mode?tab=ui', extrasWith({ sections }));
  const root = pageOf(place);
  seatFeature(root, place);
  const field = root.querySelector('textarea');
  root.scrollTop = 240;
  root.fire('scroll');
  root.fire('focusin', { target: field });
  root.scrollTop = 0;
  const calls = [];
  const next = Object.assign(fieldIn(), { focus: () => calls.push('focus') });
  seatFeature(
    root,
    seatedAt('#plan/dark-mode?tab=ui', extrasWith({ key: 'two', sections: [{ ...sections[0], el: () => next }] })),
  );

  assert.equal(root.scrollTop, 240);
  assert.deepEqual(calls, ['focus']);
});

test('picking a component goes to its card and tells the host; picking a screen shows that screen', () => {
  const told = [];
  const pressed = [];
  const screen = () => {
    const el = h('button', { 'data-screen': 'settings', 'aria-pressed': 'false' }, 'Settings');
    el.click = () => pressed.push('settings');
    return el;
  };
  const items = [item('component', 'Switch', 'extend'), item('screen', 'settings', 'edit')];
  const sections = [{ id: 'screens', name: 'Screens', el: screen }];
  const place = seatedAt('#feature/12?lens=ui', extrasWith({ items, sections, onPick: (one) => told.push(one.key) }));
  const root = pageOf(place);
  seatFeature(root, place);
  root.querySelector('[data-key="component:Switch"]').fire('click');

  assert.equal(globalThis.location.hash, '#feature/12?lens=ui&part=components');
  assert.equal(root.querySelector('[data-lit]').getAttribute('data-component'), 'Switch');
  root.querySelector('[data-key="screen:settings"]').fire('click');
  assert.deepEqual(told, ['component:Switch', 'screen:settings']);
  assert.deepEqual(pressed, ['settings']);
  assert.equal(root.querySelector('[data-lit]'), null);
});

test('a chip takes the colour of the state, and of the change while there is none', () => {
  assert.deepEqual(
    [toneOf({}), toneOf({}, 'extend'), toneOf({ state: 'respected' }), toneOf({ state: 'off' }), toneOf({ bad: 'no' })],
    ['green', 'blue', 'green', 'amber', 'red'],
  );
  assert.equal(toneOf({ state: 'waiting' }), null);
});

test('a name is the same name in any case, with or without its last s', () => {
  assert.equal(sameName('Segmented control', 'SegmentedControls'), true);
  assert.equal(sameName('Card', 'Chip'), false);
});

const part = (n) => ({ name: `Part${n}`, kind: 'component', file: `src/${n}.js`, line: 1 });

const SPEC = {
  name: 'notes',
  kind: 'web',
  grade: { verdict: 'clean', checks: [], next: [], gate: null, letter: 'A', score: 95 },
  stacks: [],
  docs: [],
  files: { read: 1, listed: 2 },
  parts: { total: 30, counts: { component: 30 }, list: Array.from({ length: 30 }, (_, n) => part(n)) },
  sections: [{ id: 'components', title: 'Components', lead: '', group: 'Expression', state: 'pass', gaps: [] }],
};

test('the design spec of another repo sits in the host too, reads the branch of the feature, and shows the feature at once', async () => {
  const model = { webui: { self: false, repo: 'me/notes', head: { sha: 'a', current: 'main', branches: [] } } };
  const calls = fakeFetch({
    'GET /design-spec': () => ({ spec: SPEC, saved: null, checkedOut: false }),
    'GET /design-spec/run': () => ({ run: null, earlier: [] }),
    'GET /journeys/status': () => ({}),
  });
  seatedAt('#feature/12?lens=ui', extrasWith({ branch: 'parent/12', items: [item('component', 'part29', 'extend')] }));
  const el = h('div');
  renderSpec(el, model, {});
  assert.match(el.textContent, /the screens.*Reading every file/u);

  await settle();
  await settle();
  renderSpec(el, model, {});
  assert.equal(calls.find(({ key }) => key === 'GET /design-spec').body.branch, 'parent/12');
  const root = el.children[0];
  assert.equal(root.getAttribute('data-seat'), 'feature/12');
  assert.match(root.querySelector('[data-component="Part29"]').textContent, /^Part29 Extended/u);
  assert.equal(root.querySelector('.ui-draft'), null);
  assert.equal(root.querySelector('.ui-spec-save'), null);
  assert.deepEqual(linksOf(root).at(-1), ['Components', '#feature/12?lens=ui&part=components']);

  globalThis.location.hash = '#ui';
  const alone = h('div');
  renderSpec(alone, model, {});
  await settle();
  await settle();
  assert.equal(
    find(alone, (one) => one.className === 'ui-feature'),
    undefined,
  );
  assert.equal(alone.querySelector('.ui-agreed'), null);
  assert.equal(alone.querySelector('[data-component="Part29"]'), null);
  assert.deepEqual(linksOf(alone).at(-1), ['Components', '#ui/components']);
});
