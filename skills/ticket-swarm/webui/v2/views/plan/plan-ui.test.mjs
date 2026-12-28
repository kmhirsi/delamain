import assert from 'node:assert/strict';
import { test } from 'node:test';

const {
  assetCard,
  checksNote,
  colourFixes,
  screenFacts,
  swipe,
  uiFocus,
  uiHead,
  uiKind,
  uiStage,
  unlikeBar,
  versionState,
} = await import('./plan-ui.mjs');
const { picturesFor } = await import('./plan-gallery.mjs');
const { planDock } = await import('./plan-frame.mjs');
const dockOf = (s, fx) => planDock(s, fx).el;
const { subRows } = await import('./plan-rail.mjs');

const blank = { querySelector: () => null, querySelectorAll: () => [], body: { children: [] } };
const shot = { width: 1440, height: 900, doc: blank, cuts: [] };
const made = [];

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
  get childNodes() {
    return this.children;
  }
  addEventListener(name, fn) {
    this.on[name] = fn;
  }
  focus() {}
  remove() {}
  get naturalWidth() {
    return shot.width;
  }
  get naturalHeight() {
    return shot.height;
  }
  get contentDocument() {
    return shot.doc;
  }
  getContext() {
    return {
      drawImage: (...args) => shot.cuts.push(args.slice(1, 5)),
      getImageData: () => ({ data: [10, 20, 30] }),
    };
  }
  toBlob(done) {
    done(new Blob([this.tag]));
  }
  get dataset() {
    return Object.fromEntries(
      [...this.attrs]
        .filter(([name]) => name.startsWith('data-'))
        .map(([name, value]) => [name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase()), value]),
    );
  }
  querySelectorAll(selector) {
    const name = selector.slice(1);
    return all(this)
      .slice(1)
      .filter((one) => (one.attrs.get('class') ?? '').split(' ').includes(name));
  }
  get textContent() {
    return this.children.map((c) => (c instanceof El ? c.textContent : String(c))).join('');
  }
}

const make = (tag) => {
  const el = new El(tag);
  made.push(el);
  return el;
};

globalThis.document = {
  createElement: make,
  createElementNS: (_ns, tag) => make(tag),
  documentElement: new El('html'),
  body: new El('body'),
  visibilityState: 'hidden',
  addEventListener() {},
};
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
globalThis.MutationObserver = class {
  observe() {}
};

const all = (el) => [el, ...el.children.filter((c) => c instanceof El).flatMap(all)];
const item = (el, name) => all(el).find((one) => one.attrs.get('data-item') === name);
const items = (el) =>
  all(el)
    .map((one) => one.attrs.get('data-item'))
    .filter(Boolean);
const flat = (kids) => kids.filter(Boolean).flatMap((k) => (k instanceof El ? all(k) : []));
const click = (el) => el.on.click?.({ preventDefault() {} });
const loaded = async () => {
  for (const one of made.splice(0)) {
    one.on.load?.();
  }
  await new Promise((done) => {
    setImmediate(done);
  });
};
const classed = (el, name) => all(el).find((one) => one.attrs.get('class') === name);

const versions = (...parents) => parents.map((parent, i) => ({ version: i + 1, parent }));

function session(over = {}) {
  return {
    id: 'shelf',
    idea: 'Pin my repos on Home',
    state: 'done',
    rev: 6,
    decisions: [],
    draft: {
      title: 'Pins',
      tickets: [
        { id: 'a', title: 'Store', screens: [] },
        { id: 'b', title: 'Shelf on Home', screens: ['home'] },
      ],
    },
    screens: [
      { id: 'home', title: 'Home with the shelf', view: 'home', width: 1440, theme: 'dark', exists: true },
      { id: 'edit', title: 'Edit pins', view: 'pins', width: 1280, theme: 'light', exists: false },
      { id: 'card', title: 'Pin card', view: 'home', width: 480, theme: 'dark', component: 'PinCard' },
    ],
    mockups: [
      { screen: 'home', versions: versions(0, 1, 2), approved: 2, checks: [{ id: 'c1', kind: 'present' }] },
      { screen: 'edit', versions: versions(0), approved: 1 },
      { screen: 'card', versions: [] },
    ],
    mockupChat: [{ screen: 'home', version: 3, parent: 2, ask: 'Make the shelf denser', costUsd: 0.12 }],
    impact: {
      story: { stories: [] },
      places: [],
      ways: [],
      files: [],
      interfaces: [],
      assets: [{ change: 'new', path: 'icons/pin.svg', usedBy: 'PinCard', ok: true }],
      components: [{ change: 'new', name: 'PinCard', ok: true }],
      screens: [{ id: 'home', place: 'home', name: 'Home', ok: true }],
      decisions: [{ id: 'd1', question: 'Pins left or right?', options: ['left', 'right'] }],
    },
    signoff: { story: true, code: true },
    signatures: {},
    revisions: [],
    ...over,
  };
}

test('uiKind: the kind the rail picked, else the first that needs the owner', () => {
  assert.equal(uiKind(session(), 'colour'), 'colour');
  assert.equal(uiKind(session(), 'nope'), 'screens');
  const views = session();
  views.mockups[0].approved = 3;
  assert.equal(uiKind(views, null), 'components');
  views.mockups[2].versions = versions(0);
  views.mockups[2].approved = 1;
  assert.equal(uiKind(views, null), 'decisions');
  assert.equal(uiKind({ ...views, choices: { d1: 'left' } }, null), 'screens');
});

test('uiFocus: every drawing at first, then the screen picked, else the one that needs the owner', () => {
  const whole = uiFocus(session(), {});
  assert.deepEqual([whole.kind, whole.screen, whole.shown], ['all', null, 0]);
  assert.equal(uiFocus(session(), { sub: 'all', focusScreen: 'edit' }).kind, 'all');
  const at = uiFocus(session(), { sub: 'screens' });
  assert.deepEqual([at.kind, at.screen.id, at.shown, at.newest], ['screens', 'home', 3, 3]);
  assert.equal(uiFocus(session(), { focusScreen: 'edit' }).screen.id, 'edit');
  assert.equal(uiFocus(session(), { focusScreen: 'card' }).screen.id, 'home');
  assert.equal(uiFocus(session(), { sub: 'components', focusScreen: 'card' }).screen.id, 'card');
  assert.equal(uiFocus(session(), { sub: 'screens', shown: { home: 1 } }).shown, 1);
  assert.equal(uiFocus(session(), { sub: 'screens', shown: { home: 9 } }).shown, 3);
  assert.equal(uiFocus(session(), { sub: 'colour', shown: { home: 3 } }).shown, 2);
  const unapproved = session();
  delete unapproved.mockups[0].approved;
  assert.equal(uiFocus(unapproved, { sub: 'colour', shown: { home: 1 } }).shown, 3);
});

test('versionState: approved, to approve, change asked, an older one, or to draw', () => {
  const m = session().mockups[0];
  assert.deepEqual(versionState(m, 2), { kind: 'done', word: 'approved' });
  assert.deepEqual(versionState(m, 3), { kind: 'ready', word: 'to approve' });
  assert.deepEqual(versionState({ ...m, running: true }, 3), { kind: 'waiting', word: 'change asked' });
  assert.deepEqual(versionState(m, 1), { kind: 'blocked', word: 'v2 approved' });
  assert.deepEqual(versionState({ versions: [] }, 0), { kind: 'blocked', word: 'to draw' });
  assert.deepEqual(versionState({ versions: [], running: true }, 0), { kind: 'waiting', word: 'drawing' });
});

test('uiHead: the stepper, Approve v3 instead once v2 is approved, and the caret lists the other screens', () => {
  const calls = [];
  const fx = {
    focusScreen: 'home',
    approve: (...a) => calls.push(['approve', ...a]),
    showV: (...a) => calls.push(['show', ...a]),
    menuTo: (on) => calls.push(['menu', on]),
  };
  const head = uiHead(session(), fx);
  const right = flat(head.right);
  const names = right.map((el) => el.attrs.get('data-item')).filter(Boolean);
  assert.deepEqual(names, ['version:prev', 'version-now', 'version:next', 'open-mockup', 'approve:home:3']);
  assert.equal(item({ children: right, attrs: new Map() }, 'version-now')?.textContent, 'v3 of 3');
  const approve = right.find((el) => el.attrs.get('data-item') === 'approve:home:3');
  assert.match(approve.textContent, /Approve v3 instead/);
  assert.equal(right.find((el) => el.attrs.get('data-item') === 'version:next').attrs.get('disabled'), '');
  click(approve);
  click(right.find((el) => el.attrs.get('data-item') === 'version:prev'));
  assert.deepEqual(calls, [
    ['approve', 'home', 3],
    ['show', 'home', 2],
  ]);
  assert.equal(head.sign, false);
  assert.match(head.crumbs.textContent, /UI›Screens›Home with the shelf▾/);
  click(item(head.crumbs, 'ui-menu'));
  assert.deepEqual(calls.at(-1), ['menu', true]);
  const open = uiHead(session(), { focusScreen: 'home', uiMenu: true });
  assert.deepEqual(
    items(open.crumbs).filter((n) => n.startsWith('focus:')),
    ['focus:home', 'focus:edit'],
  );
});

test('uiHead: the approved version shown hands the head to the sign-off; a first version reads Approve v1', () => {
  assert.equal(uiHead(session(), { focusScreen: 'home', shown: { home: 2 } }).sign, true);
  const first = session();
  first.mockups[0] = { screen: 'home', versions: versions(0) };
  const right = flat(uiHead(first, { focusScreen: 'home' }).right);
  assert.match(right.find((el) => el.attrs.get('data-item') === 'approve:home:1').textContent, /^.*Approve v1$/);
  const none = session({ choices: { d1: 'left' } });
  none.mockups[0] = { screen: 'home', versions: [] };
  const undrawn = flat(uiHead(none, { focusScreen: 'home' }).right);
  assert.deepEqual(undrawn.map((el) => el.attrs.get('data-item')).filter(Boolean), []);
  assert.match(undrawn.map((el) => el.textContent).join(' '), /to draw/);
});

test('uiStage Screens: the page of the screen shows its picture and state, Compare with another version, and Approve until approved', async () => {
  shot.doc = blank;
  const calls = [];
  const fx = {
    id: 'shelf',
    focusScreen: 'home',
    compareTo: (...a) => calls.push(['compare', ...a]),
    approve: (...a) => calls.push(['approve', ...a]),
  };
  const stage = uiStage(session(), fx);
  assert.equal(item(stage, 'row:home').attrs.get('aria-pressed'), 'true');
  assert.equal(item(stage, 'row:home').attrs.get('title'), 'Home with the shelf: to approve');
  assert.equal(classed(stage, 'pg-screen').attrs.get('aria-label'), 'Home with the shelf: to approve');
  const compare = item(stage, 'compare');
  assert.equal(compare.textContent, 'Compare with v2');
  click(compare);
  click(item(stage, 'approve:home:3'));
  assert.deepEqual(calls, [
    ['compare', 'home', 2],
    ['approve', 'home', 3],
  ]);
  await loaded();
  const picture = item(stage, 'picture:home:0');
  assert.equal(picture.attrs.get('title'), 'Home with the shelf');
  assert.equal(
    all(picture)
      .find((el) => el.tag === 'img')
      .attrs.get('src'),
    '/plan/mockup.png?id=shelf&screen=home&v=3',
  );
  const approved = uiStage(session(), { ...fx, shown: { home: 2 } });
  assert.equal(classed(approved, 'pg-screen').attrs.get('aria-label'), 'Home with the shelf: approved');
  assert.equal(item(approved, 'approve:home:2'), undefined);
  assert.equal(item(approved, 'compare').textContent, 'Compare with v3');
});

test('uiStage: every drawing on one page, its state and its picture, and a press opens it', () => {
  const opened = [];
  const fx = { id: 'gallery', rowTo: (...a) => opened.push(a) };
  const stage = uiStage(session(), fx);
  assert.equal(item(stage, 'row:all').attrs.get('aria-pressed'), 'true');
  const cards = all(stage).filter((el) => el.attrs.get('data-item')?.startsWith('drawing:'));
  assert.deepEqual(
    cards.map((el) => [el.attrs.get('data-item'), el.attrs.get('data-state')]),
    [
      ['drawing:home', 'ready'],
      ['drawing:edit', 'done'],
    ],
  );
  const pictures = cards.map(
    (el) =>
      all(el)
        .find((one) => one.tag === 'img')
        ?.attrs.get('src') ?? null,
  );
  assert.deepEqual(pictures, [
    '/plan/mockup.png?id=gallery&screen=home&v=3',
    '/plan/mockup.png?id=gallery&screen=edit&v=1',
  ]);
  click(cards[1]);
  assert.deepEqual(opened, [['screens', 'edit']]);
  const drawing = uiStage(session(), { id: 'gallery', drawingAll: true });
  assert.equal(item(drawing, 'drawing:home').attrs.has('data-works'), false);
  const one = uiStage(session({ screens: session().screens.slice(0, 1) }), { id: 'single' });
  assert.equal(item(one, 'row:all'), undefined);
});

test('uiStage Screens: Compare draw a swipe of the two versions with a slider and a pick of the other version', () => {
  const stage = uiStage(session(), { id: 'shelf', compare: { screen: 'home', a: 1 }, swipe: 30 });
  const wrap = item(stage, 'swipe');
  assert.equal(wrap.attrs.get('style'), '--at: 30%');
  const imgs = all(wrap).filter((el) => el.tag === 'img');
  assert.deepEqual(
    imgs.map((el) => el.attrs.get('src').split('v=')[1]),
    ['1', '3'],
  );
  assert.equal(item(stage, 'compare-with').value, '1');
  assert.ok(item(stage, 'compare-close'));
});

test('swipe: the bar is a slider that moves with the arrows, Page keys, Home and End, and keeps its place', () => {
  const kept = [];
  const wrap = swipe({ id: 'shelf', swipeSet: (at) => kept.push(at) }, { id: 'home', title: 'Home' }, 2, 3, 50);
  const bar = item(wrap, 'swipe-bar');
  assert.deepEqual(
    ['role', 'tabindex', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow'].map((n) => bar.attrs.get(n)),
    ['slider', '0', '0', '100', '50'],
  );
  const key = (k) => bar.on.keydown({ key: k, preventDefault() {} });
  key('ArrowRight');
  key('PageDown');
  key('End');
  key('ArrowRight');
  key('Home');
  key('a');
  assert.deepEqual(kept, [55, 30, 100, 100, 0]);
  assert.equal(bar.attrs.get('aria-valuenow'), '0');
  assert.equal(bar.attrs.get('aria-valuetext'), '0% shows v2');
  assert.equal(wrap.style.vars['--at'], '0%');
  wrap.getBoundingClientRect = () => ({ left: 100, width: 400 });
  wrap.on.pointerdown({ clientX: 200, pointerId: 1, preventDefault() {} });
  wrap.on.pointermove({ clientX: 300 });
  wrap.on.pointerup();
  wrap.on.pointermove({ clientX: 500 });
  assert.deepEqual(kept.slice(-2), [25, 50]);
});

test('uiStage: a component has no row and no card there, and one that is compared leaves the page as it was', () => {
  const s = session({ id: 'comps' });
  s.mockups[2] = { screen: 'card', versions: versions(0, 1), approved: 1 };
  uiStage(s, { id: 'comps', sub: 'screens', focusScreen: 'edit' });
  const stage = uiStage(s, { id: 'comps', sub: 'components', focusScreen: 'card' });
  assert.equal(item(stage, 'row:card'), undefined);
  assert.equal(item(stage, 'drawing:card'), undefined);
  assert.equal(item(stage, 'row:edit').attrs.get('aria-pressed'), 'true');
});

test('uiStage: a drawn screen compares with the app as it is today; one that is new does not', () => {
  const asked = [];
  const s = session({ id: 'today' });
  s.screens[1] = { ...s.screens[1], exists: false };
  const compareToday = ({ id }) => asked.push(id);
  click(item(uiStage(s, { id: 'today', sub: 'screens', focusScreen: 'home', compareToday }), 'compare-today'));
  assert.deepEqual(asked, ['home']);
  assert.equal(item(uiStage(s, { id: 'today', sub: 'screens', focusScreen: 'edit' }), 'compare-today'), undefined);
});

test('uiStage: a screen says which components it uses when its drawing is marked, and nothing when it is not', () => {
  const uses = [
    { name: 'Pin card', change: 'new' },
    { name: 'Buttons', change: 'same' },
  ];
  const s = session({ id: 'uses' });
  s.mockups[0].versions = s.mockups[0].versions.map((one) => Object.assign({}, one, { uses }));
  const marked = classed(uiStage(s, { id: 'uses', sub: 'screens', focusScreen: 'home' }), 'uc-on');
  assert.equal(marked.textContent, 'Uses Pin card (new), Buttons');
  assert.equal(classed(uiStage(s, { id: 'uses', sub: 'screens', focusScreen: 'edit' }), 'uc-on'), undefined);
});

test('picturesFor: a cropped PNG of a component is cut from the corner of its sheet; an older one, from the corner of the page', async () => {
  const sheet = { getBoundingClientRect: () => ({ left: 100, top: 60, width: 400, height: 300 }) };
  const caption = {
    textContent: 'Pin card hover',
    querySelector: () => ({ textContent: 'Pin card' }),
    getBoundingClientRect: () => ({ top: 190, bottom: 210 }),
  };
  const figure = {
    getBoundingClientRect: () => ({ left: 120, top: 80, width: 200, height: 100, bottom: 180 }),
    querySelector: () => caption,
    closest: () => null,
  };
  const doc = { querySelector: () => sheet, querySelectorAll: () => [figure], body: { children: [sheet] } };
  await loaded();
  Object.assign(shot, { width: 480, height: 400, doc, cuts: [] });
  const component = { id: 'card', title: 'Pin card', component: 'PinCard', width: 480 };
  const newer = picturesFor('crop', component, 2, { cropped: true });
  await loaded();
  const cropped = await newer;
  const first = picturesFor('crop', component, 1);
  await loaded();
  const older = await first;
  Object.assign(shot, { width: 1440, height: 900, doc: blank });
  assert.deepEqual(shot.cuts, [
    [36, 36, 200, 110],
    [120, 80, 200, 110],
  ]);
  for (const [picture] of [cropped, older]) {
    assert.deepEqual([picture.title, picture.note, picture.ground], ['Pin card', 'hover', 'rgb(10 20 30)']);
    assert.match(picture.src, /^blob:/);
  }
});

const rest = (stage) =>
  items(all(stage).find((el) => el.tag === 'section' && el.attrs.get('aria-label') === 'The rest of the look'));

test('uiStage Assets and Decisions: a row each under the rest of the look, each decision as its card, no row without one', () => {
  const look = (over = {}) => session({ id: 'look', ...over });
  const assets = uiStage(look(), { sub: 'assets' });
  assert.deepEqual(rest(assets), ['row:decisions', 'row:colour', 'row:assets']);
  assert.equal(item(assets, 'row:assets').attrs.get('aria-pressed'), 'true');
  assert.equal(classed(assets, 'pu-stage').attrs.get('data-kind'), 'assets');
  assert.match(classed(assets, 'pc-page pg').textContent, /^New icons and images.*pin\.svg/);
  const decisions = uiStage(look(), { sub: 'decisions' });
  assert.equal(item(decisions, 'row:decisions').attrs.get('aria-pressed'), 'true');
  assert.match(classed(decisions, 'pc-page pg').textContent, /^Look choicesPins left or right\?/);
  const none = uiStage(look({ impact: { ...session().impact, decisions: [] } }), { sub: 'decisions' });
  assert.equal(item(none, 'row:decisions'), undefined);
  assert.doesNotMatch(none.textContent, /Pins left or right\?/);
});

test('uiStage Colour: one table per mockup; the fixes of a row fill the ask bar for that screen', () => {
  const stage = uiStage(session(), { sub: 'colour' });
  const tables = all(stage).filter((el) => el.tag === 'details');
  assert.deepEqual(
    tables.map((el) => el.attrs.get('data-screen')),
    ['home', 'edit', 'card'],
  );
  assert.deepEqual(
    colourFixes('fresh', '--pin').map(([text]) => text),
    ['Ask the designer for a light value', 'Use a token of the app instead'],
  );
  assert.match(colourFixes('raw', '#777')[0][1], /Replace #777 with a token of the app that reads 4\.5:1/);
});

test('screenFacts: place, size and theme, the tickets that name it, and its checks', () => {
  const facts = screenFacts(session(), uiFocus(session(), { focusScreen: 'home' }));
  assert.deepEqual(facts, [
    ['Place', 'Home (extend)'],
    ['Size', '1440 px · dark'],
    ['Ticket', 'Shelf on Home'],
    ['Checks', facts[3][1]],
  ]);
  assert.notEqual(facts[3][1], 'written when you approve a version');
  const edit = screenFacts(session(), uiFocus(session(), { focusScreen: 'edit' }));
  assert.deepEqual(edit.slice(0, 3), [
    ['Place', 'no place yet'],
    ['Size', '1280 px · light'],
    ['Ticket', 'no ticket names it yet'],
  ]);
});

test('planFrame UI: the ask bar talks to the designer about the version shown, and sends it as from', () => {
  const sent = [];
  let box = null;
  const talk = (to) => {
    box = to;
  };
  const frame = dockOf(session(), { part: 'ui', focusScreen: 'home', talk, askSend: (...a) => sent.push(a) });
  assert.match(frame.textContent, /To the designer@ Home with the shelf · v3/u);
  assert.match(box.label, /Send to the designer: Home with the shelf · v3/);
  box.send({ text: 'Denser' });
  assert.deepEqual(sent, [['ui', 'home', 3, { text: 'Denser' }]]);
});

const tagged = (el) => all(el).filter((one) => one.attrs.get('class') === 'pu-tag');

test('uiStage Screens: the versions of a swipe sit in a strip of their own, never over the mockup', () => {
  const stage = uiStage(session(), { id: 'shelf', compare: { screen: 'home', a: 1 }, swipe: 30 });
  assert.deepEqual(tagged(item(stage, 'swipe')), []);
  const strip = item(stage, 'swipe-tags');
  assert.deepEqual(
    tagged(strip).map((one) => [one.attrs.get('data-side'), one.textContent]),
    [
      ['a', 'v1 left of the bar'],
      ['b', 'right of the bar v3'],
    ],
  );
});

test('uiStage Assets: each asset is a card with its thumbnail, its name, what uses it and its state', () => {
  const assets = [
    { change: 'new', path: 'icons/pin.svg', kind: 'icon', usedBy: ['PinCard', 'Shelf row'], ok: true },
    { change: 'replace', path: 'fonts/inter.woff2', kind: 'font', usedBy: [], ok: false, why: 'Not in the repo' },
  ];
  const stage = uiStage(session({ impact: { ...session().impact, assets } }), { sub: 'assets' });
  const pin = item(stage, 'asset:icons/pin.svg');
  assert.match(pin.textContent, /^SVGpin\.svgicons\/icon, used by PinCard and Shelf rownew$/u);
  assert.equal(pin.attrs.get('data-kind'), 'ok');
  const font = item(stage, 'asset:fonts/inter.woff2');
  assert.equal(font.attrs.get('data-kind'), 'fail');
  assert.match(font.textContent, /^Aainter\.woff2.*nothing names it yet.*Not in the repo.*replace · fails$/u);
  assert.match(assetCard({ path: 'logo.png', usedBy: 'Header' }).textContent, /^PNGlogo\.pngUsed by Headernew$/u);
  const none = uiStage(session({ impact: { ...session().impact, assets: [] } }), { sub: 'assets' });
  assert.equal(item(none, 'row:assets'), undefined);
  assert.equal(
    all(none).find((el) => el.attrs.get('data-item')?.startsWith('asset:')),
    undefined,
  );
});

test('subRows UI: Screens counts the views, and Components asks for its own mockups', () => {
  const [screens, components] = subRows(session(), 'ui');
  assert.deepEqual([screens.count, screens.word], [2, 'v3 to approve']);
  assert.deepEqual([components.kind, components.word], ['need', 'to draw']);
});

test('planFrame UI: the dock shows the designer turns of the screen in focus, never the planner', () => {
  const frame = dockOf(session(), { part: 'ui', focusScreen: 'home' });
  const head = item(frame, 'designer-turns');
  assert.match(head.textContent, /Home with the shelf with the designer · 1 turn · \$0\.12/u);
  assert.match(frame.textContent, /Make the shelf denser/u);
  assert.equal(item(frame, 'read-thread'), undefined);
  const none = dockOf(session({ mockupChat: [{ screen: 'edit', version: 2, ask: 'Other screen' }] }), {
    part: 'ui',
    focusScreen: 'home',
  });
  assert.match(item(none, 'designer-turns').textContent, /with the designer · No designer turn yet/u);
  assert.doesNotMatch(none.textContent, /Other screen|planner/u);
});

const HOME = { id: 'home', title: 'Home' };

test('a version drawn before a look choice says so, and Redraw sends the words of the choice', () => {
  const mockup = { screen: 'home', versions: [{ version: 1, unlike: ['D4'] }, { version: 2 }] };
  const plan = session({ choices: { D4: 'Rows, not cards' }, decisions: [{ id: 'D4', question: 'Rows or cards?' }] });
  const sent = [];
  const fx = { redraw: (...args) => sent.push(args) };
  const bar = unlikeBar(plan, fx, HOME, mockup, 1);
  assert.match(bar.textContent, /Drawn before 1 look choice\. v1 does not show it\./u);
  click(item(bar, 'redraw:home'));
  assert.deepEqual(sent, [['home', 1, 'Draw this again with the look choices made since: Rows, not cards.']]);
  assert.equal(unlikeBar(plan, fx, HOME, mockup, 2), null);
  assert.equal(item(unlikeBar({ ...plan, published: {} }, fx, HOME, mockup, 1), 'redraw:home'), undefined);
});

test('an approved mockup says its checks are being written, and offers them again when they failed', () => {
  const drawn = [{ version: 1 }];
  const writing = checksNote({}, HOME, { versions: drawn, approved: 1, checking: true });
  assert.match(writing.textContent, /v1 is approved.*you can go on/u);
  const asked = [];
  const failed = checksNote({ approve: (...args) => asked.push(args) }, HOME, {
    versions: drawn,
    approved: 1,
    checksMissing: true,
    checksError: 'Claude stopped',
  });
  assert.match(failed.textContent, /The checks were not written\. Claude stopped/u);
  click(item(failed, 'checks-again:home'));
  assert.deepEqual(asked, [['home', 1]]);
  assert.equal(checksNote({}, HOME, { versions: drawn, approved: 1 }), null);
});
