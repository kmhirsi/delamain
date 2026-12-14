// The UI part of a plan session (SPEC 5.5, 5.12): one kind at a time, as the rail picks it. Screens shows one mockup
// in focus with its versions (a stepper, Approve, Compare as a swipe of two versions); Components draws each
// component's own mockup; Colour is one table per mockup, its failing rows with their fixes; Assets and Decisions are
// those of the UI lens. `fx` is what the frame reads and does (`plan.mjs`); every part of it is optional.
import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { NEED } from '../ui/ui-tokens.mjs';
import { checksList, coverage } from './plan-checks.mjs';
import {
  checkComponents,
  colourFails,
  colourTable,
  componentTiles,
  decisionCard,
  lensView,
  openDecisions,
} from './plan-lenses.mjs';
import { frame, latestOf, screenForm, stateOf, undrawnBar } from './plan-mockups.mjs';
import { glyph, mark } from './plan-rail.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The kinds of the UI part, as the rows of the rail name them. */
export const UI_KINDS = [
  ['screens', 'Screens'],
  ['components', 'Components'],
  ['colour', 'Colour'],
  ['assets', 'Assets'],
  ['decisions', 'Decisions'],
];

function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

const query = (id, screen, v) =>
  `id=${encodeURIComponent(id ?? '')}&screen=${encodeURIComponent(screen)}&v=${encodeURIComponent(v)}`;

/** The screens that are views of the app, and those that draw one component alone. */
export const viewsOf = (session) => list(session.screens).filter((s) => !s.component);
export const componentsOf = (session) => list(session.screens).filter((s) => s.component);

/** The mockup of screen `id`, with no version before the first draw. */
export const mockupOf = (session, id) => list(session.mockups).find((m) => m.screen === id) ?? { versions: [] };

/** True while the newest version of the mockup of `screen` is not approved. */
const needs = (session, screen) => stateOf(mockupOf(session, screen.id)) !== 'approved';

/**
 * The kind of the UI part shown: the one the rail picked, else the first that needs the owner (a view to approve, a
 * component to approve, a decision to take), else Screens.
 */
export function uiKind(session, sub) {
  if (UI_KINDS.some(([key]) => key === sub)) {
    return sub;
  }
  const views = viewsOf(session);
  const comps = componentsOf(session);
  if (views.some((s) => needs(session, s))) {
    return 'screens';
  }
  if (comps.some((s) => needs(session, s))) {
    return 'components';
  }
  if (session.impact && openDecisions(session).length > 0) {
    return 'decisions';
  }
  return views.length > 0 || comps.length === 0 ? 'screens' : 'components';
}

/** The screens a kind is about: the views, the components, every screen for Colour, none for Assets and Decisions. */
const poolOf = (session, kind) =>
  kind === 'screens'
    ? viewsOf(session)
    : kind === 'components'
      ? componentsOf(session)
      : kind === 'colour'
        ? list(session.screens)
        : [];

/**
 * What the UI part shows: `{ kind, pool, screen, mockup, shown, newest }`. The screen in focus is the one the owner
 * picked when the kind has it, else the first that needs the owner, else the first; `shown` is the version picked on
 * its stepper, else its newest (0 before the first draw).
 */
export function uiFocus(session, fx = {}) {
  const kind = uiKind(session, fx.sub);
  const pool = poolOf(session, kind);
  const screen = pool.find((s) => s.id === fx.focusScreen) ?? pool.find((s) => needs(session, s)) ?? pool[0] ?? null;
  const mockup = screen ? mockupOf(session, screen.id) : null;
  const newest = latestOf(mockup);
  const picked = screen ? Number(fx.shown?.[screen.id]) : 0;
  // Colour reads the version that ships: the approved one, else the newest.
  const ships = mockup?.approved || newest;
  const valid = list(mockup?.versions).some((v) => v.version === picked);
  const shown = kind === 'colour' ? ships : valid ? picked : newest;
  return { kind, pool, screen, mockup, shown, newest };
}

/** Where version `v` of `mockup` stands, as a chip: approved, to approve, change asked, an older one, or to draw. */
export function versionState(mockup, v) {
  const newest = latestOf(mockup);
  if (newest === 0) {
    return mockup?.running ? { kind: 'waiting', word: 'drawing' } : { kind: 'blocked', word: 'to draw' };
  }
  if (mockup.approved === v) {
    return { kind: 'done', word: 'approved' };
  }
  if (v === newest) {
    return mockup.running ? { kind: 'waiting', word: 'change asked' } : { kind: 'ready', word: 'to approve' };
  }
  return { kind: 'blocked', word: mockup.approved ? `v${mockup.approved} approved` : 'older version' };
}

const chipOf = (state) => h('span', { class: 'pf-chip', 'data-kind': state.kind }, mark(state.kind), state.word);

/** The PNG of version `v` of `screen`; a box that says so when its render failed. */
function png(fx, screen, v, extra = {}) {
  const img = h('img', {
    class: 'pu-png',
    alt: `${screen.title}, version ${v}`,
    src: `/plan/mockup.png?${query(fx.id, screen.id, v)}`,
    draggable: 'false',
    ...extra,
  });
  img.addEventListener('error', () =>
    img.replaceWith(h('div', { class: 'pu-png pu-none' }, 'No preview image was rendered: Open shows the mockup.')),
  );
  return img;
}

// ---- The head

/** The breadcrumb of the head: `UI › Screens › <title> ▾`, the caret listing the other screens of the kind. */
function crumbs(session, fx, at) {
  const kindName = UI_KINDS.find(([key]) => key === at.kind)[1];
  const many = at.pool.length > 1 && (at.kind === 'screens' || at.kind === 'components');
  const title = at.screen && at.kind !== 'colour' ? at.screen.title : null;
  const open = Boolean(fx.uiMenu) && many;
  const menu = open
    ? h(
        'ul',
        { class: 'pu-menu', role: 'menu', 'aria-label': `The ${kindName.toLowerCase()} of the plan` },
        ...at.pool.map((s) => {
          const state = versionState(mockupOf(session, s.id), latestOf(mockupOf(session, s.id)));
          return h(
            'li',
            { role: 'none' },
            button(
              `focus:${s.id}`,
              () => fx.focus?.(s.id),
              { role: 'menuitem', 'aria-current': s.id === at.screen?.id ? 'true' : null },
              mark(state.kind),
              h('span', {}, s.title),
              h('small', {}, state.word),
            ),
          );
        }),
      )
    : null;
  return h(
    'div',
    { class: 'pu-crumbs' },
    h('h2', {}, 'UI'),
    h('span', { class: 'pu-sep', 'aria-hidden': 'true' }, '›'),
    h('span', { class: 'pu-kind' }, kindName),
    title ? h('span', { class: 'pu-sep', 'aria-hidden': 'true' }, '›') : null,
    title
      ? many
        ? button(
            'ui-menu',
            () => fx.menuTo?.(!open),
            { class: 'pu-pick', 'aria-haspopup': 'menu', 'aria-expanded': String(open) },
            h('b', {}, title),
            h('span', { class: 'pu-caret', 'aria-hidden': 'true' }, '▾'),
          )
        : h('b', { class: 'pu-pick' }, title)
      : null,
    menu,
  );
}

/** The stepper of the versions of the screen in focus: `‹ v3 of 3 ›`. */
function stepper(fx, at) {
  const versions = list(at.mockup?.versions).map((v) => v.version);
  const i = versions.indexOf(at.shown);
  const go = (to) => fx.showV?.(at.screen.id, versions[to]);
  return h(
    'div',
    { class: 'pu-stepper', role: 'group', 'aria-label': `Versions of ${at.screen.title}` },
    button('version:prev', () => go(i - 1), { 'aria-label': 'Older version', disabled: i <= 0 ? true : null }, '‹'),
    h('span', { 'data-item': 'version-now' }, `v${at.shown} of ${versions.length}`),
    button(
      'version:next',
      () => go(i + 1),
      { 'aria-label': 'Newer version', disabled: i >= versions.length - 1 ? true : null },
      '›',
    ),
  );
}

/**
 * The head of the UI part, as `{ crumbs, summary, right, sign }`: on Screens the stepper, the state of the version
 * shown, Open and its one main action (Draw, Approve vN, Approve vN instead, or the sign-off once it is approved); on
 * the other kinds their state and the sign-off. `sign` asks the frame for the main action of the lens.
 */
export function uiHead(session, fx = {}) {
  const at = fx.uiAt ?? uiFocus(session, fx);
  const lead = crumbs(session, fx, at);
  if (at.kind === 'screens' && at.screen) {
    const { screen, mockup, shown } = at;
    const state = versionState(mockup, shown);
    const opened = fx.opened?.screen === screen.id;
    const right = [
      shown > 0 ? stepper(fx, at) : null,
      chipOf(state),
      shown > 0
        ? button(
            'open-mockup',
            () => (opened ? fx.close?.() : fx.open?.(screen.id, shown)),
            { class: 'pf-act', 'aria-pressed': String(opened) },
            opened ? 'Close' : 'Open',
          )
        : null,
    ];
    if (shown === 0) {
      right.push(
        button(
          `draw:${screen.id}`,
          () => fx.draw?.(screen.id),
          { class: 'pf-act primary', disabled: fx.sending || mockup.running ? true : null },
          'Draw',
        ),
      );
      return { crumbs: lead, summary: null, right, sign: false };
    }
    if (mockup.approved === shown) {
      return { crumbs: lead, summary: null, right, sign: true };
    }
    right.push(
      button(
        `approve:${screen.id}:${shown}`,
        () => fx.approve?.(screen.id, shown),
        {
          class: 'pf-act primary',
          disabled: fx.saving || mockup.running ? true : null,
          title: mockup.approved ? `v${mockup.approved} is approved now` : null,
        },
        glyph('check'),
        mockup.approved ? `Approve v${shown} instead` : `Approve v${shown}`,
      ),
    );
    return { crumbs: lead, summary: null, right, sign: false };
  }
  const link = h('a', { class: 'pf-link', href: '#ui' }, glyph('link'), 'Open in UI');
  if (at.kind === 'components' || at.kind === 'screens') {
    const left = at.pool.filter((s) => needs(session, s)).length;
    const chip = chipOf(left > 0 ? { kind: 'ready', word: `${left} to approve` } : { kind: 'done', word: 'approved' });
    return {
      crumbs: lead,
      summary: plural(at.pool.length, at.kind === 'screens' ? 'screen' : 'component mockup'),
      right: [chip, link],
      sign: true,
    };
  }
  if (at.kind === 'colour') {
    const counts = list(session.screens).map((s) => colourFails(session, fx, s));
    const fails = counts.reduce((n, c) => n + (c ?? 0), 0);
    const chip = counts.some((c) => c === null)
      ? null
      : chipOf(
          fails > 0
            ? { kind: 'fail', word: `${fails} fail${fails === 1 ? '' : 's'}` }
            : { kind: 'done', word: 'reads' },
        );
    return { crumbs: lead, summary: plural(at.pool.length, 'mockup'), right: [chip, link], sign: true };
  }
  if (at.kind === 'assets') {
    return {
      crumbs: lead,
      summary: plural(list(session.impact?.assets).length, 'new asset'),
      right: [link],
      sign: true,
    };
  }
  const open = openDecisions(session).length;
  return {
    crumbs: lead,
    summary: `${plural(list(session.impact?.decisions).length, 'decision')}${open > 0 ? ` · ${open} to choose` : ''}`,
    right: [link],
    sign: true,
  };
}

// ---- Compare: a swipe of two versions

const clamp = (n) => Math.min(100, Math.max(0, Math.round(Number(n))));

/** The steps of the keys of the swipe bar. */
const KEYS = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -25, PageUp: 25 };

/**
 * Two versions of `screen` over each other: `a` on the left of the bar, `b` on its right. The bar is a slider: it
 * drags with the pointer and moves with the arrows, Page Up and Down, Home and End; the view is not drawn again.
 */
export function swipe(fx, screen, a, b, at = 50) {
  let now = clamp(at);
  const bar = h(
    'div',
    {
      class: 'pu-bar',
      role: 'slider',
      tabindex: 0,
      'data-item': 'swipe-bar',
      'aria-label': `Swipe between v${a} and v${b}`,
      'aria-valuemin': 0,
      'aria-valuemax': 100,
      'aria-valuenow': now,
      'aria-valuetext': `${now}% shows v${a}`,
    },
    h('span', { class: 'pu-knob', 'aria-hidden': 'true' }, '‹›'),
  );
  const wrap = h(
    'div',
    { class: 'pu-swipe', 'data-item': 'swipe', style: `--at: ${now}%` },
    png(fx, screen, a, { class: 'pu-png pu-under' }),
    h('div', { class: 'pu-over' }, png(fx, screen, b)),
    bar,
  );
  const move = (to) => {
    now = clamp(to);
    wrap.style.setProperty('--at', `${now}%`);
    bar.setAttribute('aria-valuenow', String(now));
    bar.setAttribute('aria-valuetext', `${now}% shows v${a}`);
    fx.swipeSet?.(now);
  };
  bar.addEventListener('keydown', (e) => {
    const step = KEYS[e.key];
    if (step !== undefined || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      move(e.key === 'Home' ? 0 : e.key === 'End' ? 100 : now + step);
    }
  });
  let dragging = false;
  const pointAt = (e) => {
    const r = wrap.getBoundingClientRect();
    return r.width > 0 ? ((e.clientX - r.left) / r.width) * 100 : now;
  };
  wrap.addEventListener('pointerdown', (e) => {
    dragging = true;
    wrap.setPointerCapture?.(e.pointerId);
    move(pointAt(e));
    bar.focus();
    e.preventDefault();
  });
  wrap.addEventListener('pointermove', (e) => {
    if (dragging) {
      move(pointAt(e));
    }
  });
  const stop = () => {
    dragging = false;
  };
  wrap.addEventListener('pointerup', stop);
  wrap.addEventListener('pointercancel', stop);
  return wrap;
}

/** The versions of a swipe, in a strip of their own under it so they never cover the mockup: `a` left, `b` right. */
export const swipeTags = (a, b) =>
  h(
    'div',
    { class: 'pu-tags', 'data-item': 'swipe-tags' },
    h('span', { class: 'pu-tag', 'data-side': 'a' }, `v${a}`, h('small', {}, ' left of the bar')),
    h('span', { class: 'pu-tag', 'data-side': 'b' }, h('small', {}, 'right of the bar '), `v${b}`),
  );

/** The bar over the swipe: the version it is compared with, how to move it, and Close. */
function compareBar(fx, at, a) {
  const others = list(at.mockup.versions).filter((v) => v.version !== at.shown);
  const pick = h(
    'select',
    { 'data-item': 'compare-with', 'aria-label': `Compare v${at.shown} with` },
    ...others.map((v) =>
      h('option', { value: String(v.version), selected: v.version === a ? true : null }, `v${v.version}`),
    ),
  );
  pick.value = String(a);
  pick.addEventListener('change', () => fx.compareTo?.(at.screen.id, Number(pick.value)));
  return h(
    'div',
    { class: 'pu-compare-bar' },
    h('label', {}, h('span', {}, `v${at.shown} compared with`), pick),
    h('span', { class: 'pf-note' }, 'Drag the bar, or move it with the arrow keys.'),
    button('compare-close', () => fx.compareTo?.(at.screen.id, null), { class: 'pf-act' }, 'Close compare'),
  );
}

// ---- The stage of each kind

/** The line under the mockup shown: how its version came, and the ask that made it. */
function captionOf(session, at) {
  const v = list(at.mockup.versions).find((one) => one.version === at.shown) ?? {};
  const turn = list(session.mockupChat).findLast((c) => c.screen === at.screen.id && c.version === at.shown);
  const how = v.restored
    ? `v${at.shown} restored from v${v.parent}`
    : v.parent
      ? `v${at.shown} drawn from v${v.parent}`
      : `v${at.shown}, the first draw`;
  const cost = Number(v.costUsd ?? turn?.costUsd) || 0;
  return [
    h('b', {}, how),
    cost > 0 ? ` · $${cost.toFixed(2)}` : '',
    turn?.ask ? h('span', { class: 'pu-ask' }, ` · your ask: “${turn.ask}”`) : '',
  ];
}

/** The screen in focus: its mockup shown big (or open live, or compared), its caption and its checks once approved. */
function screensStage(session, fx, at) {
  const views = at.pool;
  const tail = fx.adding
    ? screenForm(fx)
    : button('add-screen', () => fx.openScreen?.(), { class: 'pf-act pu-add' }, 'Add a screen');
  if (!at.screen) {
    return h(
      'div',
      { class: 'pu-stage', 'data-kind': 'screens' },
      h('p', { class: 'pf-note' }, 'No screen yet: add one, or ask the planner for the screens.'),
      tail,
    );
  }
  const { screen, mockup, shown } = at;
  const versions = list(mockup.versions);
  const other = versions.find((v) => v.version === Number(fx.compare?.a) && v.version !== shown)?.version;
  const parent = versions.find((v) => v.version === shown)?.parent;
  const against =
    versions.find((v) => v.version === parent && v.version !== shown)?.version ??
    versions.findLast((v) => v.version !== shown)?.version;
  const comparing = fx.compare?.screen === screen.id && versions.length > 1;
  let body;
  if (shown === 0) {
    body = h(
      'div',
      { class: 'pu-png pu-empty', 'data-state': mockup.running ? 'drawing' : 'to draw' },
      mockup.running ? orb({ role: 'designer', model: 'opus', size: 48 }) : null,
      h('p', {}, mockup.running ? 'The designer is drawing it.' : 'Not drawn yet: Draw asks the designer for it.'),
    );
  } else if (fx.opened?.screen === screen.id) {
    body = frame(fx, screen, fx.opened.v ?? shown);
  } else if (comparing) {
    const a = other ?? against;
    body = h(
      'div',
      { class: 'pu-compare' },
      compareBar(fx, at, a),
      swipe(fx, screen, a, shown, fx.swipe ?? 50),
      swipeTags(a, shown),
    );
  } else {
    body = h(
      'figure',
      { class: 'pu-figure', 'data-screen': screen.id, 'data-v': String(shown) },
      png(fx, screen, shown),
      h(
        'figcaption',
        {},
        ...captionOf(session, at),
        against
          ? button(
              'compare',
              () => fx.compareTo?.(screen.id, against),
              { class: 'pf-link' },
              `Compare with v${against}`,
            )
          : null,
      ),
    );
  }
  const checks =
    mockup.approved && mockup.approved === shown
      ? checksList(screen, mockup.checks, { ...fx, dropped: mockup.dropped })
      : null;
  return h(
    'div',
    { class: 'pu-stage', 'data-kind': 'screens', 'data-screen': screen.id },
    undrawnBar(session, views, fx),
    body,
    checks,
    tail,
  );
}

/** One card of Components: the component drawn alone, its version and its approval. */
function componentCard(session, fx, screen, focused) {
  const mockup = mockupOf(session, screen.id);
  const newest = latestOf(mockup);
  const v = mockup.approved || newest;
  const state = versionState(mockup, newest);
  const card = h(
    'article',
    {
      class: 'pu-comp',
      'data-screen': screen.id,
      'data-state': stateOf(mockup),
      'aria-current': focused ? 'true' : null,
      'aria-label': `${screen.title}: ${state.word}`,
    },
    v > 0
      ? png(fx, screen, v)
      : h(
          'div',
          { class: 'pu-png pu-empty' },
          mockup.running ? orb({ role: 'designer', model: 'opus', size: 32 }) : null,
          mockup.running ? 'drawing' : 'not drawn yet',
        ),
    h(
      'div',
      { class: 'pu-comp-meta' },
      h('h3', {}, screen.title),
      h('span', { class: 'pu-v' }, v > 0 ? `v${v}${mockup.approved ? ' approved' : ''}` : 'no version'),
      chipOf(state),
    ),
    h(
      'div',
      { class: 'pu-comp-act' },
      v > 0 ? button(`open:${screen.id}`, () => fx.open?.(screen.id, v), { class: 'pf-act' }, 'Open') : null,
      newest === 0
        ? button(
            `draw:${screen.id}`,
            () => fx.draw?.(screen.id),
            { class: 'pf-act primary', disabled: fx.sending || mockup.running ? true : null },
            'Draw',
          )
        : mockup.approved === newest
          ? null
          : button(
              `approve:${screen.id}:${newest}`,
              () => fx.approve?.(screen.id, newest),
              { class: 'pf-act primary', disabled: fx.saving || mockup.running ? true : null },
              glyph('check'),
              `Approve v${newest}`,
            ),
      button(
        `focus:${screen.id}`,
        () => fx.focus?.(screen.id),
        { class: 'pf-link', 'aria-pressed': String(focused) },
        focused ? 'The ask bar talks about it' : 'Ask about it',
      ),
    ),
  );
  return card;
}

/** Components: each component's own mockup, then each component checked against those of the UI view. */
function componentsStage(session, fx, at) {
  const opened = at.pool.find((s) => s.id === fx.opened?.screen);
  return h(
    'div',
    { class: 'pu-stage', 'data-kind': 'components' },
    undrawnBar(session, at.pool, fx),
    opened ? frame(fx, opened, fx.opened.v) : null,
    at.pool.length > 0
      ? h('div', { class: 'pu-comps' }, ...at.pool.map((s) => componentCard(session, fx, s, s.id === at.screen?.id)))
      : h('p', { class: 'pf-note' }, 'No component has a mockup of its own.'),
    session.impact
      ? h(
          'section',
          { class: 'pu-checked', 'aria-label': 'Checked against the UI view' },
          h('h3', {}, 'Checked against the UI view'),
          ...componentTiles(checkComponents(session.impact.components), session),
        )
      : null,
  );
}

/** The fixes of a row of colour that fails, as `[text, ask]`: each one fills the ask bar, nothing runs by itself. */
export function colourFixes(kind, name) {
  return kind === 'fresh'
    ? [
        [
          'Ask the designer for a light value',
          `Give ${name} a light value that reads ${NEED.text}:1 on the light canvas.`,
        ],
        ['Use a token of the app instead', `Use a token of the app in place of ${name}.`],
      ]
    : [
        [
          'Ask the designer for a token',
          `Replace ${name} with a token of the app that reads ${NEED.text}:1 on both canvases.`,
        ],
      ];
}

/** Colour: one table per mockup, open when a row fails; each failing row is followed by its fixes. */
function colourStage(session, fx) {
  const screens = list(session.screens);
  return h(
    'div',
    { class: 'pu-stage', 'data-kind': 'colour' },
    h(
      'p',
      { class: 'pf-note' },
      `Read from the HTML of each mockup and measured on the canvas of each theme: text needs ${NEED.text}:1. A new token needs a light value before it ships.`,
    ),
    ...screens.map((screen) => {
      const fails = colourFails(session, fx, screen);
      const fixes = (kind, name) =>
        colourFixes(kind, name).map(([text, ask], i) =>
          button(`fix:${screen.id}:${name}:${i}`, () => fx.prefill?.(screen.id, ask), { class: 'pf-act' }, text),
        );
      return h(
        'details',
        { class: 'pu-colour', 'data-screen': screen.id, open: fails === null || fails > 0 ? true : null },
        h(
          'summary',
          {},
          h('b', {}, screen.title),
          fails === null
            ? null
            : chipOf(
                fails > 0
                  ? { kind: 'fail', word: `${fails} fail${fails === 1 ? '' : 's'}` }
                  : { kind: 'done', word: 'reads' },
              ),
        ),
        colourTable(session, fx, screen, fixes),
      );
    }),
  );
}

/** What an asset is, drawn in its thumbnail: `Aa` for a font, else its kind or the extension of its file. */
function thumbOf(asset) {
  const kind = String(asset.kind ?? '').toLowerCase();
  const ext = String(asset.path ?? '')
    .split('/')
    .pop()
    .split('.')
    .slice(1)
    .pop();
  if (kind.includes('font') || ['woff', 'woff2', 'ttf', 'otf'].includes(ext)) {
    return 'Aa';
  }
  return (ext || kind || 'file').toUpperCase().slice(0, 5);
}

/** Who uses an asset, in words: `Shelf row and Chips`. */
function usedByLine(usedBy) {
  const names = (Array.isArray(usedBy) ? usedBy : [usedBy]).filter(Boolean).map(String);
  if (names.length === 0) {
    return 'nothing names it yet';
  }
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * One card of Assets: a thumbnail of what the asset is, its name and folder, what uses it, and its state: the change
 * it makes (new, replace, remove), or why its check fails.
 */
export function assetCard(asset) {
  const parts = String(asset.path ?? '').split('/');
  const name = parts.pop() || String(asset.path ?? '');
  const fails = asset.ok === false;
  const change = asset.change ?? 'new';
  return h(
    'article',
    { class: 'pu-asset', 'data-item': `asset:${asset.path}`, 'data-kind': fails ? 'fail' : 'ok' },
    h('div', { class: 'pu-asset-thumb', 'aria-hidden': 'true', 'data-kind': asset.kind ?? null }, thumbOf(asset)),
    h(
      'div',
      { class: 'pu-asset-text' },
      h('b', { title: String(asset.path ?? '') }, name),
      parts.length > 0 ? h('code', {}, `${parts.join('/')}/`) : null,
      h(
        'span',
        {},
        asset.kind ? `${asset.kind}, used by ${usedByLine(asset.usedBy)}` : `Used by ${usedByLine(asset.usedBy)}`,
      ),
      fails && asset.why ? h('span', { class: 'pu-asset-why' }, asset.why) : null,
    ),
    h(
      'span',
      { class: 'pf-chip', 'data-kind': fails ? 'fail' : change === 'remove' ? 'changed' : 'done' },
      mark(fails ? 'fail' : change === 'remove' ? 'changed' : 'ok'),
      fails ? `${change} · fails` : change,
    ),
  );
}

/** Assets: one card per icon, image or font the feature adds, replaces or removes. */
function assetsStage(session) {
  const assets = list(session.impact.assets);
  return h(
    'div',
    { class: 'pu-stage', 'data-kind': 'assets' },
    h('p', { class: 'pf-note' }, 'The icons, images and fonts the feature adds to the repo, each with what uses it.'),
    assets.length > 0
      ? h('div', { class: 'pu-assets' }, ...assets.map(assetCard))
      : h('p', { class: 'pf-note' }, 'It names no new asset: the icons, the marks and the fonts are those of the app.'),
  );
}

/** The stage of the UI part: the kind the rail picked, or the first that needs the owner. */
export function uiStage(session, fx = {}) {
  const at = fx.uiAt ?? uiFocus(session, fx);
  const lensFirst = !session.impact && ['colour', 'assets', 'decisions'].includes(at.kind);
  if (lensFirst || session.impactRunning || fx.impacting) {
    if (at.kind === 'screens' || at.kind === 'components') {
      return h(
        'div',
        { class: 'pu-wait' },
        lensView(session, fx, 'ui'),
        at.kind === 'screens' ? screensStage(session, fx, at) : componentsStage(session, fx, at),
      );
    }
    return lensView(session, fx, 'ui');
  }
  if (at.kind === 'screens') {
    return screensStage(session, fx, at);
  }
  if (at.kind === 'components') {
    return componentsStage(session, fx, at);
  }
  if (at.kind === 'colour') {
    return colourStage(session, fx);
  }
  if (at.kind === 'assets') {
    return assetsStage(session);
  }
  const decisions = list(session.impact.decisions);
  return h(
    'div',
    { class: 'pu-stage', 'data-kind': 'decisions' },
    h('p', { class: 'pf-note' }, 'The choices the mockups leave open. A choice takes the sign-off of the UI back.'),
    decisions.length > 0
      ? h('div', { class: 'lens-decisions' }, ...decisions.map((d) => decisionCard(session, fx, d)))
      : h('p', { class: 'pf-note' }, 'No decision to take.'),
  );
}

// ---- The side panel

/**
 * The facts of the screen in focus for the Sign-off tab, as `[name, value]`: its place on the app map, its size and
 * theme, the tickets that name it, and its checks. Empty with no screen in focus.
 */
export function screenFacts(session, at) {
  const screen = at?.screen;
  if (!screen || at.kind === 'colour') {
    return [];
  }
  const placed = list(session.impact?.screens).find((p) => p.id === screen.id && p.place);
  const place = screen.component
    ? `the component ${screen.component}, drawn alone`
    : placed
      ? `${placed.name ?? placed.place} (${placed.fresh ? 'new place' : screen.exists === false ? 'new' : 'extend'})`
      : 'no place yet';
  const tickets = list(session.draft?.tickets).filter((t) => list(t.screens).includes(screen.id));
  const mockup = at.mockup ?? mockupOf(session, screen.id);
  return [
    ['Place', place],
    ['Size', `${screen.width ?? 1440} px · ${screen.theme ?? 'dark'}`],
    ['Ticket', tickets.length > 0 ? tickets.map((t) => t.title).join(', ') : 'no ticket names it yet'],
    ['Checks', mockup.approved ? coverage(mockup.checks) : 'written when you approve a version'],
  ];
}

/** The `This screen` block of the Sign-off tab. */
export function screenBlock(session, at) {
  const facts = screenFacts(session, at);
  return facts.length > 0
    ? [
        h('h3', {}, at.kind === 'components' ? 'This component' : 'This screen'),
        h(
          'dl',
          { class: 'pu-facts', 'data-item': 'screen-facts' },
          ...facts.flatMap(([name, value]) => [h('dt', {}, name), h('dd', {}, value)]),
        ),
      ]
    : [];
}
