import { h } from '../../shell/dom.mjs';
import { EASE } from '../../shell/motion.mjs';
import { orb } from '../../shell/marks.mjs';
import { NEED } from '../ui/ui-tokens.mjs';
import { checksList, coverage } from './plan-checks.mjs';
import { oldChip } from './plan-fresh.mjs';
import { colourFails, colourTables, decisionCard, openDecisions } from './plan-lenses.mjs';
import { frame, latestOf, screenForm, undrawnBar } from './plan-mockups.mjs';
import { screenSection } from './plan-gallery.mjs';
import { screenUses } from './plan-parts.mjs';
import { glyph, kindChip, mark } from './plan-rail.mjs';
import { heldOf, pane } from './plan-pane.mjs';
import { png, swipe, swipeTags } from './plan-shot.mjs';
import { approvedNow, defaultShown, hasTakes, newestOfTake, openTakes, takeOfV, vLabel } from './plan-takes.mjs';
import { branchChip, compareHead, compareOn, headTakes, takesStage } from './plan-takes-view.mjs';

export { swipe, swipeTags };

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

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

export const viewsOf = (session) => list(session.screens).filter((s) => !s.component);
export const componentsOf = (session) => list(session.screens).filter((s) => s.component);

export const mockupOf = (session, id) => list(session.mockups).find((m) => m.screen === id) ?? { versions: [] };

const needs = (session, screen) => !approvedNow(mockupOf(session, screen.id));

export function uiKind(session, sub) {
  if (sub === 'today') {
    return 'screens';
  }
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

const poolOf = (session, kind) =>
  kind === 'screens'
    ? viewsOf(session)
    : kind === 'components'
      ? componentsOf(session)
      : kind === 'colour'
        ? list(session.screens)
        : [];

const showsAll = (session, { sub, focusScreen }) =>
  viewsOf(session).length > 1 && (sub === 'all' || (!sub && !focusScreen));

export function uiFocus(session, fx = {}) {
  if (showsAll(session, fx)) {
    return { kind: 'all', pool: [], screen: null, mockup: null, shown: 0, newest: 0 };
  }
  const kind = uiKind(session, fx.sub);
  const pool = poolOf(session, kind);
  const screen = pool.find((s) => s.id === fx.focusScreen) ?? pool.find((s) => needs(session, s)) ?? pool[0] ?? null;
  const mockup = screen ? mockupOf(session, screen.id) : null;
  const newest = defaultShown(mockup);
  const picked = screen ? Number(fx.shown?.[screen.id]) : 0;
  const ships = mockup?.approved || newest;
  const valid = list(mockup?.versions).some((v) => v.version === picked);
  const shown = kind === 'colour' ? ships : valid ? picked : newest;
  return { kind, pool, screen, mockup, shown, newest };
}

export function versionState(mockup, v) {
  if (latestOf(mockup) === 0) {
    return mockup?.running ? { kind: 'waiting', word: 'drawing' } : { kind: 'blocked', word: 'to draw' };
  }
  if (mockup.approved === v) {
    return { kind: 'done', word: 'approved' };
  }
  const take = takeOfV(mockup, v);
  if (take && v === newestOfTake(take)) {
    const drawn = mockup.running && (!hasTakes(mockup) || mockup.drawingTake === take.id);
    return drawn ? { kind: 'waiting', word: 'change asked' } : { kind: 'ready', word: 'to approve' };
  }
  return {
    kind: 'blocked',
    word: mockup.approved ? `${vLabel(mockup, mockup.approved)} approved` : 'older version',
  };
}

const chipOf = (state) => kindChip(state.kind, mark(state.kind), state.word);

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
          const state = versionState(mockupOf(session, s.id), defaultShown(mockupOf(session, s.id)));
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

function stepper(fx, at) {
  const versions = takeOfV(at.mockup, at.shown)?.versions ?? list(at.mockup?.versions).map((v) => v.version);
  const i = versions.indexOf(at.shown);
  const go = (to) => fx.showV?.(at.screen.id, versions[to]);
  return h(
    'div',
    { class: 'pu-stepper', role: 'group', 'aria-label': `Versions of ${at.screen.title}` },
    button('version:prev', () => go(i - 1), { 'aria-label': 'Older version', disabled: i <= 0 ? true : null }, '‹'),
    h('span', { 'data-item': 'version-now' }, `${vLabel(at.mockup, at.shown)} of ${versions.length}`),
    button(
      'version:next',
      () => go(i + 1),
      { 'aria-label': 'Newer version', disabled: i >= versions.length - 1 ? true : null },
      '›',
    ),
  );
}

export function uiHead(session, fx = {}) {
  const at = fx.uiAt ?? uiFocus(session, fx);
  const lead = crumbs(session, fx, at);
  if (at.kind === 'screens' && at.screen && compareOn(at.mockup, fx, at.screen.id)) {
    const head = compareHead(fx, at);
    return { crumbs: lead, summary: head.summary, right: head.right, sign: false };
  }
  if (at.kind === 'screens' && at.screen) {
    const { screen, mockup, shown } = at;
    const state = versionState(mockup, shown);
    const opened = fx.opened?.screen === screen.id;
    const name = vLabel(mockup, shown);
    const right = [
      ...headTakes(fx, at),
      shown > 0 ? stepper(fx, at) : null,
      branchChip(mockup, shown),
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
      return { crumbs: lead, summary: null, right, sign: false };
    }
    if (mockup.approved && mockup.approved !== shown && approvedNow(mockup) && hasTakes(mockup)) {
      right.push(
        button(
          `approve:${screen.id}:${shown}`,
          () => fx.approve?.(screen.id, shown),
          { class: 'pf-act', disabled: fx.saving || mockup.running ? true : null },
          `Approve ${name} instead`,
        ),
      );
      return { crumbs: lead, summary: null, right, sign: true };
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
          title: mockup.approved ? `${vLabel(mockup, mockup.approved)} is approved now` : null,
        },
        glyph('check'),
        mockup.approved ? `Approve ${name} instead` : `Approve ${name}`,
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

function compareBar(fx, at, a) {
  const others = list(at.mockup.versions).filter((v) => v.version !== at.shown);
  const name = (v) => vLabel(at.mockup, v);
  const pick = h(
    'select',
    { 'data-item': 'compare-with', 'aria-label': `Compare ${name(at.shown)} with` },
    ...others.map((v) =>
      h('option', { value: String(v.version), selected: v.version === a ? true : null }, name(v.version)),
    ),
  );
  pick.value = String(a);
  pick.addEventListener('change', () => fx.compareTo?.(at.screen.id, Number(pick.value)));
  return h(
    'div',
    { class: 'pu-compare-bar' },
    h('label', {}, h('span', {}, `${name(at.shown)} compared with`), pick),
    h('span', { class: 'pf-note' }, 'Drag the bar, or move it with the arrow keys.'),
    button('compare-close', () => fx.compareTo?.(at.screen.id, null), { class: 'pf-act' }, 'Close compare'),
  );
}

function captionOf(session, at) {
  const v = list(at.mockup.versions).find((one) => one.version === at.shown) ?? {};
  const turn = list(session.mockupChat).findLast((c) => c.screen === at.screen.id && c.version === at.shown);
  const name = (n) => vLabel(at.mockup, n);
  const branched = v.parent && takeOfV(at.mockup, v.parent)?.id !== takeOfV(at.mockup, at.shown)?.id;
  const how = v.restored
    ? `${name(at.shown)} restored from ${name(v.parent)}`
    : v.parent
      ? `${name(at.shown)} ${branched ? 'branched' : 'drawn'} from ${name(v.parent)}`
      : `${name(at.shown)}, the first draw`;
  const cost = Number(v.costUsd ?? turn?.costUsd) || 0;
  return [
    h('b', {}, how),
    cost > 0 ? ` · $${cost.toFixed(2)}` : '',
    turn?.ask ? h('span', { class: 'pu-ask' }, ` · your ask: “${turn.ask}”`) : '',
  ];
}

const lookWords = (session, ids) =>
  ids.map((id) => list(session.impact?.decisions).find((d) => d.id === id)?.question ?? id);

const noticeBar = (attrs, words, action) => h('div', { class: 'banner pu-unlike', ...attrs }, words, action);

export function unlikeBar(session, fx, screen, mockup, v) {
  const ids = list(list(mockup?.versions).find((one) => one.version === v)?.unlike);
  if (ids.length === 0) {
    return null;
  }
  const choices = ids.map((id) => session.choices?.[id]).filter((one) => typeof one === 'string');
  const text = `Draw this again with the look choices made since: ${choices.join('; ') || ids.join(', ')}.`;
  return noticeBar(
    { 'data-tone': 'amber', 'data-item': `unlike:${screen.id}` },
    h(
      'span',
      { title: lookWords(session, ids).join('\n') },
      h('b', {}, `Drawn before ${ids.length} look choice${ids.length === 1 ? '' : 's'}. `),
      `${vLabel(mockup, v)} does not show ${ids.length === 1 ? 'it' : 'them'}.`,
    ),
    session.published
      ? null
      : button(
          `redraw:${screen.id}`,
          () => fx.redraw?.(screen.id, v, text),
          { class: 'pf-act', disabled: fx.sending || mockup.running || mockup.checking ? true : null },
          'Redraw with the choices',
        ),
  );
}

export function checksNote(fx, screen, mockup) {
  if (mockup?.checking) {
    return h(
      'p',
      { class: 'pu-checking', role: 'status', 'data-item': `checking:${screen.id}` },
      orb({ role: 'designer', model: 'tier3', size: 20, act: 'writing' }),
      h('span', {}, `${vLabel(mockup, mockup.approved)} is approved. Claude writes its checks now; you can go on.`),
    );
  }
  if (!mockup?.checksMissing) {
    return null;
  }
  return noticeBar(
    { 'data-tone': 'red', role: 'alert', 'data-item': `checks-missing:${screen.id}` },
    h('span', {}, h('b', {}, 'The checks were not written. '), mockup.checksError ?? ''),
    button(
      `checks-again:${screen.id}`,
      () => fx.approve?.(screen.id, mockup.approved),
      { class: 'pf-act', disabled: fx.saving ? true : null },
      'Write the checks again',
    ),
  );
}

function checksFact(mockup) {
  if (mockup.checking) {
    return 'being written';
  }
  if (mockup.checksMissing) {
    return 'not written: write them again';
  }
  return mockup.approved ? coverage(mockup.checks) : 'written when you approve a version';
}

function screensStage(session, fx, at) {
  const views = at.pool;
  const tail = fx.adding
    ? screenForm(fx)
    : button('add-screen', () => fx.openScreen?.(), { class: 'pf-act pu-add' }, 'Add a screen');
  if (!at.screen) {
    return h(
      'div',
      { class: 'pu-stage', 'data-kind': 'screens' },
      h(
        'p',
        { class: 'empty pf-note', 'data-size': 'line' },
        'No screen yet: add one, or ask the planner for the screens.',
      ),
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
  if (shown > 0 && compareOn(mockup, fx, screen.id) && fx.opened?.screen !== screen.id) {
    return takesStage(session, fx, at);
  }
  let body;
  if (shown === 0) {
    body = h(
      'div',
      { class: 'pu-png pu-empty', 'data-state': mockup.running ? 'drawing' : 'to draw' },
      mockup.running ? orb({ role: 'designer', model: 'tier3', size: 48, act: 'writing' }) : null,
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
      swipeTags(vLabel(mockup, a), vLabel(mockup, shown)),
      swipe(fx, screen, a, shown, fx.swipe ?? 50, [vLabel(mockup, a), vLabel(mockup, shown)]),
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
              { class: 'ghost pf-link' },
              glyph('swipe'),
              `Compare with ${vLabel(mockup, against)}${mockup.approved === against ? ', the approved one' : ''}`,
            )
          : null,
        openTakes(mockup).length > 1
          ? button(
              'compare-takes',
              () => fx.takesTo?.(screen.id, { off: false, mode: 'side' }),
              { class: 'ghost pf-link' },
              glyph('takes'),
              'Compare the takes',
            )
          : null,
      ),
    );
  }
  const checks =
    mockup.approved && mockup.approved === shown && !mockup.checking && !mockup.checksMissing
      ? checksList(screen, mockup.checks, { ...fx, dropped: mockup.dropped })
      : null;
  return h(
    'div',
    { class: 'pu-stage', 'data-kind': 'screens', 'data-screen': screen.id },
    undrawnBar(session, views, fx),
    unlikeBar(session, fx, screen, mockup, shown),
    checksNote(fx, screen, mockup),
    body,
    checks,
    tail,
  );
}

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
        ...colourTables(session, fx, screen, fixes),
      );
    }),
  );
}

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

function usedByLine(usedBy) {
  const names = (Array.isArray(usedBy) ? usedBy : [usedBy]).filter(Boolean).map(String);
  if (names.length === 0) {
    return 'nothing names it yet';
  }
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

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
    kindChip(
      fails ? 'fail' : change === 'remove' ? 'changed' : 'done',
      mark(fails ? 'fail' : change === 'remove' ? 'changed' : 'ok'),
      fails ? `${change} · fails` : change,
    ),
  );
}

function assetsStage(session) {
  const assets = list(session.impact.assets);
  return h(
    'div',
    { class: 'pu-stage', 'data-kind': 'assets' },
    h('p', { class: 'pf-note' }, 'The icons, images and fonts the feature adds to the repo, each with what uses it.'),
    assets.length > 0
      ? h('div', { class: 'pu-assets' }, ...assets.map(assetCard))
      : h(
          'p',
          { class: 'empty pf-note', 'data-size': 'line' },
          'It names no new asset: the icons, the marks and the fonts are those of the app.',
        ),
  );
}

const UNVEIL_MS = 900;

function unveil(img, seen, key) {
  const at = seen.get(key) ?? performance.now();
  seen.set(key, at);
  const gone = performance.now() - at;
  if (gone < UNVEIL_MS && globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === false) {
    img.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }], {
      duration: UNVEIL_MS,
      easing: EASE.both,
    }).currentTime = gone;
  }
}

function drawingCard(session, fx, held, screen) {
  const mockup = mockupOf(session, screen.id);
  const v = defaultShown(mockup);
  const state = versionState(mockup, v);
  const works = mockup.running || (v === 0 && fx.drawingAll);
  const img = v > 0 ? png(fx, screen, v, { alt: '' }) : null;
  if (img) {
    held.seen ??= new Map();
    img.addEventListener('load', () => unveil(img, held.seen, `${screen.id}:${v}`), { once: true });
  }
  return button(
    `drawing:${screen.id}`,
    () => fx.rowTo?.('screens', screen.id),
    {
      class: 'pu-card',
      'data-state': state.kind,
      'data-works': works ? '' : null,
      'aria-label': `${screen.title}: ${state.word}`,
    },
    h('span', { class: 'pu-card-shot' }, img, oldChip(mockup, v)),
    h('span', { class: 'pu-card-name' }, mark(state.kind), h('b', {}, screen.title), h('small', {}, state.word)),
  );
}

function allDrawings(session, fx, held) {
  const cards = viewsOf(session).map((one) => drawingCard(session, fx, held, one));
  return h(
    'section',
    { class: 'pu-all', 'aria-label': 'All drawings' },
    h('div', { class: 'pu-cards', 'data-size': 'screen' }, ...cards),
  );
}

function allRow(session, fx, held) {
  const pool = viewsOf(session);
  if (pool.length < 2) {
    return null;
  }
  const left = pool.filter((one) => needs(session, one)).length;
  return {
    key: 'all',
    name: 'All drawings',
    lead: mark(left > 0 ? 'ready' : 'done'),
    end: String(pool.length),
    whole: true,
    draw: () => allDrawings(session, fx, held),
  };
}

const MORE = new Set(['all', 'decisions', 'colour', 'assets']);

function moreRows(session, fx) {
  if (!session.impact) {
    return [];
  }
  const { decisions, assets } = session.impact;
  const open = openDecisions(session).length;
  const fails = list(session.screens).some((screen) => (colourFails(session, fx, screen) ?? 0) > 0);
  return [
    list(decisions).length > 0
      ? {
          key: 'decisions',
          name: 'Look choices',
          lead: mark(open > 0 ? 'ready' : 'done'),
          flag: open > 0 ? `${plural(open, 'choice')} to make` : null,
          draw: () =>
            h('div', { class: 'lens-decisions' }, ...list(decisions).map((d) => decisionCard(session, fx, d))),
        }
      : null,
    list(session.screens).length > 0
      ? {
          key: 'colour',
          name: 'Colours',
          lead: mark(fails ? 'fail' : 'done'),
          title: fails ? 'Colours: some text is hard to read' : 'Colours',
          draw: () => colourStage(session, fx),
        }
      : null,
    list(assets).length > 0
      ? {
          key: 'assets',
          name: 'New icons and images',
          lead: mark(list(assets).some((one) => one.ok === false) ? 'fail' : 'done'),
          draw: () => assetsStage(session),
        }
      : null,
  ].filter(Boolean);
}

const USED = { new: ' (new)', changed: ' (changed)' };

function usesLine(session, screen) {
  const uses = screenUses(session, screen);
  if (!uses) {
    return null;
  }
  return h(
    'p',
    { class: 'uc-on' },
    'Uses ',
    ...uses.flatMap(({ name, change }, i) => [
      i > 0 ? ', ' : null,
      h('button', { type: 'button', class: 'uc-name', 'data-uc': name }, name),
      USED[change] ?? null,
    ]),
  );
}

function screenRow(session, fx, sub, screen) {
  const mockup = mockupOf(session, screen.id);
  const picked = Number(fx.shown?.[screen.id]);
  const v = list(mockup.versions).some((one) => one.version === picked) ? picked : defaultShown(mockup);
  const state = versionState(mockup, v);
  return {
    key: screen.id,
    name: screen.title,
    title: `${screen.title}: ${state.word}`,
    lead: mark(state.kind),
    sub,
    screen,
    draw: () =>
      screenSection(
        session,
        { ...fx, published: Boolean(session.published) },
        {
          screen,
          mockup,
          v,
          state,
          extra:
            v > 0 && screen.exists !== false
              ? button('compare-today', () => fx.compareToday?.(screen), { class: 'ghost' }, 'Compare with today')
              : null,
          notes: [
            usesLine(session, screen),
            v > 0 ? unlikeBar(session, fx, screen, mockup, v) : null,
            checksNote(fx, screen, mockup),
          ],
          after: [
            mockup.approved && mockup.approved === v && !mockup.checking && !mockup.checksMissing
              ? checksList(screen, mockup.checks, { ...fx, dropped: mockup.dropped })
              : null,
          ],
        },
      ),
  };
}

const pageFor = (one) => (one.screen || one.whole ? [one.draw()] : [h('h3', {}, one.name), one.draw()]);

function atRow(session, fx, held, rows) {
  const compared = componentsOf(session).some((one) => one.id === fx.focusScreen);
  if (compared && !MORE.has(fx.sub) && rows.some((one) => one.key === held.at)) {
    return rows.find((one) => one.key === held.at);
  }
  const want =
    fx.compare?.screen ?? (MORE.has(fx.sub) ? fx.sub : fx.focusScreen) ?? (showsAll(session, fx) ? 'all' : null);
  if (want && want !== held.want) {
    held.at = want;
  }
  held.want = want;
  if (!rows.some((one) => one.key === held.at)) {
    held.at = rows[0]?.key ?? null;
  }
  return rows.find((one) => one.key === held.at) ?? null;
}

function comparedAt(session, fx) {
  const at = fx.uiAt ?? uiFocus(session, fx);
  const asked = list(session.screens).find((s) => s.id === fx.compare?.screen);
  const screen = asked ?? at.screen;
  const mockup = screen ? mockupOf(session, screen.id) : null;
  const versions = list(mockup?.versions);
  if (!screen || versions.length < 2 || (!asked && !compareOn(mockup, fx, screen.id))) {
    return null;
  }
  return { ...at, kind: 'screens', screen, mockup, shown: screen === at.screen ? at.shown : defaultShown(mockup) };
}

function comparePage(session, fx, at) {
  const back = button(
    'all-pictures',
    () => {
      fx.compareTo?.(at.screen.id, null);
      fx.takesTo?.(at.screen.id, { off: true });
    },
    { class: 'ghost' },
    '← All pictures',
  );
  const takes = fx.compare?.screen === at.screen.id ? null : uiHead(session, { ...fx, uiAt: at });
  return [
    h('div', { class: 'pg-back' }, back, takes ? h('div', { class: 'pf-actions' }, ...takes.right) : null),
    screensStage(session, fx, at),
  ];
}

export function uiStage(session, fx = {}) {
  const held = heldOf(session, 'ui');
  const groups = [
    { name: null, rows: [allRow(session, fx, held)].filter(Boolean) },
    { name: 'Screens', rows: viewsOf(session).map((one) => screenRow(session, fx, 'screens', one)) },
    { name: 'The rest of the look', rows: moreRows(session, fx) },
  ];
  const now = atRow(
    session,
    fx,
    held,
    groups.flatMap((g) => g.rows),
  );
  const at = comparedAt(session, fx);
  const pageOf = (one) => {
    if (fx.adding) {
      return [screenForm(fx)];
    }
    if (at && at.screen.id === one?.key) {
      return comparePage(session, fx, at);
    }
    if (!one) {
      return [h('p', { class: 'plan-note' }, 'No screen to draw yet.')];
    }
    return pageFor(one);
  };
  const page = h('div', { class: 'pc-page pg', tabindex: '-1' }, ...pageOf(now));
  page.addEventListener('scroll', () => {
    held.read = page.scrollTop;
  });
  const view = pane({
    groups,
    held,
    main: page,
    keep: true,
    label: 'Screens',
    anchors: ['screens', 'pictures'],
    after: [
      fx.adding ? null : button('add-screen', () => fx.openScreen?.(), { class: 'ghost pu-add' }, 'Add a screen'),
    ],
    show: (one) => {
      held.read = 0;
      held.want = one.key;
      held.focus = true;
      page.replaceChildren(...pageFor(one));
      page.scrollTop = 0;
      fx.rowTo?.(one.sub ?? one.key, one.screen?.id ?? null, one.screen || one.whole ? null : one.name);
    },
  });
  globalThis.requestAnimationFrame?.(() => {
    page.scrollTop = held.read ?? 0;
    if (held.focus && page.isConnected) {
      held.focus = false;
      view.reveal()?.focus({ preventScroll: true });
    }
  });
  return view.el;
}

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
    ['Checks', checksFact(mockup)],
  ];
}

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
