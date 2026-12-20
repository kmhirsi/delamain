import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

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

const { approvedNow, defaultShown, hasTakes, nextLetters, screenWord, shippingOf, takeOfV, takesOf, vLabel } =
  await import('./plan-takes.mjs');
const { compareOn, estimateOf, optionsPanel, takesStage, takesToDraw, trackMap } =
  await import('./plan-takes-view.mjs');
const { uiFocus, uiHead, uiStage } = await import('./plan-ui.mjs');
const { askScope, planDock, planFrame } = await import('./plan-frame.mjs');
const dockOf = (s, fx) => planDock(s, fx).el;
const { subRows } = await import('./plan-rail.mjs');
const { partHistory } = await import('./plan-history.mjs');

const all = (el) => [el, ...el.children.filter((c) => c instanceof El).flatMap(all)];
const item = (el, name) => all(el).find((one) => one.attrs.get('data-item') === name);
const items = (el) =>
  all(el)
    .map((one) => one.attrs.get('data-item'))
    .filter(Boolean);
const flat = (kids) => kids.filter(Boolean).flatMap((k) => (k instanceof El ? all(k) : []));
const click = (el) => el.on.click?.({ preventDefault() {} });

function mockup(over = {}) {
  return {
    screen: 'home',
    versions: [
      { version: 1, parent: null, take: 'A', costUsd: 0.1 },
      { version: 2, parent: 1, take: 'A', costUsd: 0.1 },
      { version: 3, parent: null, take: 'B', costUsd: 0.2 },
      { version: 4, parent: 2, take: 'C', costUsd: 0.2 },
      { version: 5, parent: 3, take: 'B', costUsd: 0.2 },
    ],
    takes: [
      { id: 'A', title: '', from: null, folded: false, versions: [1, 2] },
      { id: 'B', title: 'Chips in one line', from: null, folded: false, versions: [3, 5] },
      { id: 'C', title: 'A column at the left', from: 2, folded: false, versions: [4] },
    ],
    meanUsd: 0.16,
    ...over,
  };
}

function session(over = {}) {
  return {
    id: 'shelf',
    idea: 'Pin my repos on Home',
    state: 'done',
    rev: 6,
    decisions: [],
    draft: { title: 'Pins', tickets: [{ id: 'b', title: 'Shelf on Home', screens: ['home'] }] },
    screens: [{ id: 'home', title: 'Home with the shelf', view: 'home', width: 1440, theme: 'dark', exists: true }],
    mockups: [mockup()],
    mockupChat: [{ screen: 'home', version: 5, parent: 3, ask: 'Denser', answer: 'Chips sit on one line.' }],
    impact: {
      story: { stories: [] },
      places: [],
      ways: [],
      files: [],
      interfaces: [],
      assets: [],
      components: [],
      screens: [{ id: 'home', place: 'home', name: 'Home', ok: true }],
      decisions: [],
    },
    signoff: { story: true, code: true },
    signatures: {},
    revisions: [],
    ...over,
  };
}

const at = (s = session(), fx = {}) => uiFocus(s, fx);

test('takesOf: the takes the server sends, else one take A of the versions; none before the first', () => {
  assert.deepEqual(
    takesOf(mockup()).map((t) => [t.id, t.versions]),
    [
      ['A', [1, 2]],
      ['B', [3, 5]],
      ['C', [4]],
    ],
  );
  const old = { versions: [{ version: 1 }, { version: 2 }] };
  assert.deepEqual(takesOf(old), [{ id: 'A', title: '', from: null, folded: false, versions: [1, 2] }]);
  assert.equal(hasTakes(old), false);
  assert.deepEqual(takesOf({ versions: [] }), []);
});

test('vLabel names a version by its take, B2, and by its number with one take', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((v) => vLabel(mockup(), v)),
    ['A1', 'A2', 'B1', 'C1', 'B2'],
  );
  assert.equal(vLabel({ versions: [{ version: 4 }] }, 4), 'v4');
  assert.equal(takeOfV(mockup(), 5).id, 'B');
});

test('defaultShown, approvedNow and shippingOf: a folded take neither shows nor ships; a newer version unapproves', () => {
  const folded = mockup({
    takes: mockup().takes.map((t) => (t.id === 'B' ? Object.assign({}, t, { folded: true }) : t)),
  });
  assert.equal(defaultShown(mockup()), 5);
  assert.equal(defaultShown(folded), 4);
  assert.deepEqual(shippingOf(mockup()), [2, 5, 4]);
  assert.deepEqual(shippingOf(folded), [2, 4]);
  assert.deepEqual(shippingOf(mockup({ approved: 5 })), [5]);
  assert.deepEqual(shippingOf(mockup({ shipping: [4] })), [4]);
  assert.equal(approvedNow(mockup({ approved: 5 })), true);
  assert.equal(approvedNow(mockup({ approved: 3 })), false);
});

test('screenWord: drawing take C, then N takes to pick, then B2 to approve', () => {
  assert.equal(screenWord(mockup({ running: true, drawingTake: 'C' })), 'drawing take C');
  assert.equal(screenWord(mockup()), '3 takes to pick');
  assert.equal(screenWord(mockup({ approved: 5 })), 'B2 to approve');
  assert.equal(screenWord({ versions: [{ version: 3 }] }), 'v3 to approve');
  assert.equal(screenWord({ versions: [] }), 'to draw');
  assert.deepEqual(nextLetters(mockup(), 2), ['D', 'E']);
});

test('the rail: one screen with takes says how many to pick, then which one is approved', () => {
  const [screens] = subRows(session(), 'ui');
  assert.equal(screens.word, '3 takes to pick');
  const done = session({ mockups: [mockup({ approved: 5 })] });
  assert.match(subRows(done, 'ui')[0].word, /B2 approved/u);
});

test('uiHead: take badges with the one shown pressed and a check on the approved, +N folded, B2 of 2', () => {
  const s = session({
    mockups: [
      mockup({
        approved: 5,
        takes: mockup().takes.map((t) => (t.id === 'C' ? Object.assign({}, t, { folded: true }) : t)),
      }),
    ],
  });
  const folds = [];
  const right = flat(uiHead(s, { foldMenu: true, foldTake: (...a) => folds.push(a) }).right);
  const take = (id) => right.find((el) => el.attrs.get('data-item') === `take:${id}`);
  assert.equal(take('B').attrs.get('aria-pressed'), 'true');
  assert.equal(take('A').attrs.get('aria-pressed'), 'false');
  assert.equal(take('C'), undefined);
  assert.ok(all(take('B')).some((el) => el.attrs.get('class') === 'pu-take-ok'));
  assert.match(right.find((el) => el.attrs.get('data-item') === 'takes-folded').textContent, /\+1 folded/u);
  click(right.find((el) => el.attrs.get('data-item') === 'unfold:C'));
  assert.deepEqual(folds, [['home', 'C', false]]);
  assert.ok(right.some((el) => el.textContent === 'B2 of 2'));
});

test('uiHead: C1 shown while B2 is approved offers Approve C1 instead, and says where C1 branched from', () => {
  const s = session({ mockups: [mockup({ approved: 5 })] });
  const right = flat(uiHead(s, { shown: { home: 4 } }).right);
  assert.match(right.find((el) => el.attrs.get('data-item') === 'approve:home:4').textContent, /Approve C1 instead/u);
  assert.ok(right.some((el) => el.textContent.endsWith('branched from A2')));
});

test('compareOn: on while a take of several is drawn, and while the owner keeps Compare open', () => {
  assert.equal(compareOn(mockup({ running: true, drawingTake: 'C' }), {}, 'home'), true);
  assert.equal(
    compareOn(mockup({ running: true, drawingTake: 'C' }), { takesView: { screen: 'home', off: true } }, 'home'),
    false,
  );
  assert.equal(compareOn(mockup(), {}, 'home'), false);
  assert.equal(compareOn(mockup(), { takesView: { screen: 'home', mode: 'side' } }, 'home'), true);
  assert.equal(compareOn({ versions: [{ version: 1 }] }, { takesView: { screen: 'home' } }, 'home'), false);
});

test('Compare side by side: the screen page draws the takes, a card per take with its facts, the drawing one with Stop, Continue with and Fold', () => {
  const calls = [];
  const fx = {
    id: 'shelf',
    continueWith: (...a) => calls.push(['go', ...a]),
    foldTake: (...a) => calls.push(['fold', ...a]),
    stopTake: (...a) => calls.push(['stop', ...a]),
  };
  const drawing = mockup({
    running: true,
    drawingTake: 'D',
    takes: [...mockup().takes, { id: 'D', title: 'Bigger chips', from: 5, folded: false, versions: [] }],
  });
  const s = session({ mockups: [drawing] });
  const page = uiStage(s, fx);
  assert.equal(item(page, 'row:home').attrs.get('aria-pressed'), 'true');
  assert.equal(item(page, 'all-pictures').textContent, '← All pictures');
  const stage = all(page).find((el) => el.attrs.has('data-mode'));
  assert.equal(stage.attrs.get('data-mode'), 'side');
  const cards = all(stage).filter((el) => el.tag === 'article');
  assert.deepEqual(
    cards.map((el) => el.attrs.get('data-take')),
    ['A', 'B', 'C', 'D'],
  );
  assert.match(cards[1].textContent, /Chips sit on one line\./u);
  assert.match(item(stage, 'facts:B').textContent, /Colours.*Classes.*Drawn2 versions · \$0\.40/u);
  assert.match(cards[3].textContent, /The designer is drawing take D.*It starts from B2 and your hint/u);
  click(item(stage, 'take-stop:D'));
  click(item(stage, 'take-go:B'));
  click(item(stage, 'take-fold:C'));
  assert.deepEqual(calls, [
    ['stop', 'home'],
    ['go', 'home', 'B', 5],
    ['fold', 'home', 'C', true],
  ]);
  assert.equal(item(stage, 'take-go:B').attrs.get('disabled'), undefined);
  assert.equal(item(stage, 'take-stop:D').attrs.get('disabled'), undefined);
});

test('Compare head: the summary, the modes and Close compare; the frame draws the takes with All pictures and the modes', () => {
  const moves = [];
  const looks = [];
  const fx = {
    takesView: { screen: 'home', mode: 'side' },
    takesTo: (...a) => moves.push(a),
    compareTo: (...a) => looks.push(a),
  };
  const head = uiHead(session(), fx);
  assert.equal(head.summary, '3 takes · none chosen yet');
  const right = flat(head.right);
  click(right.find((el) => el.attrs.get('data-item') === 'takes-mode:swipe'));
  click(right.find((el) => el.attrs.get('data-item') === 'takes-close'));
  assert.deepEqual(moves, [
    ['home', { mode: 'swipe' }],
    ['home', { off: true }],
  ]);
  const frame = planFrame(session(), Object.assign({ part: 'ui' }, fx));
  const main = all(frame).find((el) => el.attrs.get('class') === 'pf-main');
  assert.equal(
    all(main)
      .find((el) => el.attrs.has('data-mode'))
      .attrs.get('data-mode'),
    'side',
  );
  assert.ok(item(main, 'takes-mode:swipe'));
  click(item(main, 'all-pictures'));
  assert.deepEqual(looks, [['home', null]]);
  assert.deepEqual(moves.at(-1), ['home', { off: true }]);
});

test('Compare as a swipe and an overlay: two takes on one stage, the list of the takes beside them', () => {
  const moves = [];
  const fx = {
    id: 'shelf',
    takesView: { screen: 'home', mode: 'swipe', a: 'A', b: 'B' },
    takesTo: (...a) => moves.push(a),
  };
  const stage = takesStage(session(), fx, at(session(), fx));
  assert.ok(item(stage, 'swipe'));
  assert.match(stage.textContent, /A2 on the left, B2 on the right\./u);
  click(item(stage, 'take-right:C'));
  assert.deepEqual(moves, [['home', { b: 'C', a: 'A' }]]);
  const over = Object.assign({}, fx, { takesView: { screen: 'home', mode: 'overlay', a: 'C', b: 'B' } });
  const fade = takesStage(session(), over, at(session(), over));
  assert.ok(item(fade, 'overlay-fader'));
  assert.match(fade.textContent, /C1 on the left, B2 on the right\./u);
});

test('Options: with one take, 2 or 3 in all, from the version shown or the spec, a hint each, an estimate, Draw', () => {
  const one = session({
    mockups: [
      {
        screen: 'home',
        versions: [
          { version: 1, costUsd: 0.12 },
          { version: 2, parent: 1, costUsd: 0.12 },
        ],
        meanUsd: 0.12,
      },
    ],
  });
  const drawn = [];
  const fx = { options: { screen: 'home', n: 3, hints: ['Chips'] }, drawTakes: (...a) => drawn.push(a) };
  const panel = optionsPanel(one, fx, at(one, fx));
  assert.match(panel.textContent, /What you have, v1 to v2, becomes take A\./u);
  assert.equal(item(panel, 'takes-n:3').attrs.get('aria-pressed'), 'true');
  assert.ok(item(panel, 'take-hint:B') && item(panel, 'take-hint:C'));
  assert.equal(item(panel, 'take-hint:B').value, 'Chips');
  assert.match(item(panel, 'estimate').textContent, /2 designer turns · about \$0\.24.*cost \$0\.12 each/u);
  item(panel, 'take-hint:C').value = 'A column';
  click(item(panel, 'draw-takes'));
  assert.deepEqual(drawn, [['home', { n: 2, from: 2, hints: ['Chips', 'A column'] }]]);
  const spec = Object.assign({}, fx, { options: { screen: 'home', n: 2, from: 'spec' } });
  click(item(optionsPanel(one, spec, at(one, spec)), 'draw-takes'));
  assert.deepEqual(drawn[1], ['home', { n: 1, from: null, hints: [''] }]);
});

test('Options on a screen with takes adds 1 or 2 more, named by the next letters', () => {
  assert.equal(takesToDraw(mockup(), { n: 2 }), 2);
  assert.equal(takesToDraw(mockup(), {}), 1);
  assert.equal(takesToDraw({ versions: [{ version: 1 }] }, {}), 1);
  const fx = { options: { screen: 'home', n: 2 } };
  const panel = optionsPanel(session(), fx, at(session(), fx));
  assert.match(panel.textContent, /Options: more takes of this screen/u);
  assert.ok(item(panel, 'take-hint:D') && item(panel, 'take-hint:E'));
  assert.equal(item(panel, 'draw-takes').textContent, 'Draw 2 takes');
  assert.equal(estimateOf(session(), { versions: [] }, 1).head, '1 designer turn · cost not known yet');
});

test('the ask bar: Options opens the panel; while a take is drawn, send waits and Options is off', () => {
  const opened = [];
  const fx = { part: 'ui', optionsTo: (...a) => opened.push(a) };
  const frame = dockOf(session(), fx);
  click(item(frame, 'options'));
  assert.deepEqual(opened, [['home']]);
  assert.ok(
    item(dockOf(session(), Object.assign({}, fx, { options: { screen: 'home' } })), 'options').attrs.get(
      'aria-expanded',
    ) === 'true',
  );
  const running = session({ mockups: [mockup({ running: true, drawingTake: 'C' })] });
  const busy = dockOf(running, Object.assign({}, fx, { options: { screen: 'home' } }));
  assert.ok(item(busy, 'options').attrs.has('disabled'));
  assert.equal(item(busy, 'options-close'), undefined);
  const scope = askScope(running, 'ui', { selected: 'home', from: 5 });
  assert.equal(scope.busy, true);
  assert.equal(scope.placeholder, 'Take C is being drawn: send once it is done');
  assert.equal(askScope(session(), 'ui', { selected: 'home', from: 5 }).placeholder, 'Say what to change on take B');
});

test('trackMap: a lane per take, the shown version ringed, the approved one checked, a folded take dashed', () => {
  const m = mockup({
    approved: 2,
    takes: mockup().takes.map((t) => (t.id === 'C' ? Object.assign({}, t, { folded: true }) : t)),
  });
  const map = trackMap(m, 5);
  const dots = all(map).filter((el) => el.attrs.get('class') === 'pu-track-dot');
  assert.deepEqual(
    dots.map((el) => [el.attrs.get('data-v'), el.attrs.get('data-state')]),
    [
      ['1', 'version'],
      ['2', 'approved'],
      ['3', 'version'],
      ['5', 'shown'],
      ['4', 'folded'],
    ],
  );
  assert.ok(all(map).some((el) => el.attrs.get('class') === 'pu-track-link' && el.attrs.get('data-folded') === 'true'));
  assert.match(map.textContent, /shown.*approved.*folded/u);
  assert.deepEqual(items(map), ['track-map']);
});

test('History of UI with takes: the track map, a card per version of the open takes, a dashed row per folded take', () => {
  const calls = [];
  const fx = {
    uiAt: { screen: { id: 'home' }, shown: 5 },
    compareTo: (screen, v) => calls.push(['compare', screen, v]),
    restoreVersion: (screen, v) => calls.push(['restore', screen, v]),
    branch: (screen, v) => calls.push(['branch', screen, v]),
    foldTake: (screen, take, folded) => calls.push(['fold', screen, take, folded]),
  };
  const folded = mockup({
    approved: 3,
    takes: [
      { id: 'A', title: '', from: null, folded: true, versions: [1, 2] },
      { id: 'B', title: 'Chips in one line', from: null, folded: false, versions: [3, 5] },
      { id: 'C', title: 'A column at the left', from: 2, folded: false, versions: [4] },
    ],
  });
  const revisions = [{ n: 6, at: '2026-12-14T12:31:00' }];
  const chat = [{ screen: 'home', version: 5, parent: 3, ask: 'Denser', answer: 'Chips sit on one line.', rev: 6 }];
  const out = flat(partHistory(session({ mockups: [folded], revisions, mockupChat: chat }), fx, 'ui'));
  assert.ok(out.some((el) => el.attrs.get('data-item') === 'track-map'));
  const rows = out.find((el) => el.attrs.get('data-item') === 'versions:home').children;
  assert.deepEqual(
    rows.map((li) => li.attrs.get('data-v') ?? `fold:${li.attrs.get('data-take')}`),
    ['5', '4', '3', 'fold:A'],
  );
  assert.match(rows[0].textContent, /B2 12:31.*to approve.*Chips sit on one line, drawn from B1/u);
  assert.ok(!items(rows[0]).some((name) => name.endsWith(':5')));
  assert.match(rows[1].textContent, /C1.*from A2.*A column at the left, drawn from A2/u);
  assert.match(rows[2].textContent, /B1.*approved.*Chips in one line, the first draw/u);
  assert.deepEqual(items(rows[2]), ['compare-v:home:3', 'restore-v:home:3', 'branch-v:home:3']);
  assert.deepEqual(items(rows[1]), ['compare-v:home:4', 'branch-v:home:4']);
  assert.match(rows[3].textContent, /AWhat you had2 versionsUnfold/u);
  for (const name of ['compare-v:home:3', 'restore-v:home:3', 'branch-v:home:4', 'unfold:home:A']) {
    click(out.find((el) => el.attrs.get('data-item') === name));
  }
  assert.deepEqual(calls, [
    ['compare', 'home', 3],
    ['restore', 'home', 3],
    ['branch', 'home', 4],
    ['fold', 'home', 'A', false],
  ]);
  assert.match(
    out.find((el) => el.attrs.get('class') === 'pf-note').textContent,
    /Restore copies a version forward in its take, free\. Branch starts a new take from a version, with your ask: one designer turn, about \$0\.16\. A folded take keeps every version\./u,
  );
});
