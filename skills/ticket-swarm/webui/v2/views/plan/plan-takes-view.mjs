// The takes of a mockup on the UI part (SPEC 5.5, 5.12): the badges of the head, Compare of the takes (side by side,
// a swipe or an overlay of two), the Options that ask the designer for more takes, and the track map of the History
// tab. The reads are `plan-takes.mjs`; `fx` is what the frame reads and does (`plan.mjs`), every part optional.
import { h, s } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { takeFacts } from './plan-lenses.mjs';
import { glyph, mark } from './plan-rail.mjs';
import { overlay, png, swipe, swipeTags } from './plan-shot.mjs';
import {
  answerWords,
  approvedNow,
  drawingTake,
  foldedTakes,
  hasTakes,
  newestOfTake,
  nextLetters,
  openTakes,
  takeOfV,
  takesOf,
  vLabel,
} from './plan-takes.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const money = (usd) => `$${(Number(usd) || 0).toFixed(2)}`;

function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

/** The badge of take `id`: its letter in a square; `on` for the take shown, `fold` for a folded one. */
export const takeBadge = (id, state = null) =>
  h('span', { class: 'pu-tb', 'data-state': state, 'aria-hidden': 'true' }, id);

/** The name of a take: the hint it was drawn from, else `Take B` (`What you had` for the take of the first draws). */
export const takeName = (take) => take.title || (take.id === 'A' ? 'What you had' : `Take ${take.id}`);

/** The version of `mockup` numbered `v`. */
const versionOf = (mockup, v) => list(mockup?.versions).find((x) => x.version === v) ?? null;

/** The designer turn that drew version `v` of `screen`; null for none. */
const turnOf = (session, screen, v) =>
  list(session.mockupChat).findLast((c) => c.screen === screen && c.version === v) ?? null;

// ---- The head

/**
 * The takes in the head of a screen with takes: one badge per open take (pressed for the take shown, a check on the
 * approved one), then `+2 folded`, a menu of the folded takes, each with Unfold. Empty with one take.
 */
export function headTakes(fx, at) {
  const { screen, mockup, shown } = at;
  if (!hasTakes(mockup)) {
    return [];
  }
  const here = takeOfV(mockup, shown)?.id;
  const approvedIn = takeOfV(mockup, mockup.approved)?.id;
  const folded = foldedTakes(mockup);
  const open = Boolean(fx.foldMenu) && folded.length > 0;
  const switcher = h(
    'div',
    { class: 'pu-takes', role: 'group', 'aria-label': `Takes of ${screen.title}` },
    ...openTakes(mockup).map((t) =>
      button(
        `take:${t.id}`,
        () => fx.showV?.(screen.id, newestOfTake(t)),
        {
          class: 'pu-take',
          'aria-pressed': String(t.id === here),
          'aria-label': `Take ${t.id}: ${takeName(t)}${t.id === approvedIn ? ', approved' : ''}`,
          disabled: t.versions.length === 0 ? true : null,
        },
        takeBadge(t.id, t.id === here ? 'on' : null),
        t.id === approvedIn ? h('span', { class: 'pu-take-ok' }, glyph('check')) : null,
      ),
    ),
  );
  const fold =
    folded.length > 0
      ? h(
          'div',
          { class: 'pu-folded-at' },
          button(
            'takes-folded',
            () => fx.foldMenuTo?.(!open),
            { class: 'pu-folded', 'aria-haspopup': 'menu', 'aria-expanded': String(open) },
            `+${folded.length} folded`,
            h('span', { class: 'pu-caret', 'aria-hidden': 'true' }, '▾'),
          ),
          open
            ? h(
                'ul',
                { class: 'pu-menu', role: 'menu', 'aria-label': 'Folded takes' },
                ...folded.map((t) =>
                  h(
                    'li',
                    { role: 'none' },
                    button(
                      `unfold:${t.id}`,
                      () => fx.foldTake?.(screen.id, t.id, false),
                      { role: 'menuitem', disabled: fx.saving ? true : null },
                      takeBadge(t.id, 'fold'),
                      h('span', {}, takeName(t)),
                      h('small', {}, 'Unfold'),
                    ),
                  ),
                ),
              )
            : null,
        )
      : null;
  return [switcher, fold];
}

/** `branched from B1`: the chip of a version whose parent is in another take; null otherwise. */
export function branchChip(mockup, v) {
  const parent = versionOf(mockup, v)?.parent;
  if (!parent || !hasTakes(mockup) || takeOfV(mockup, parent)?.id === takeOfV(mockup, v)?.id) {
    return null;
  }
  return h(
    'span',
    { class: 'pf-chip pu-branched', 'data-kind': 'info' },
    glyph('branch'),
    `branched from ${vLabel(mockup, parent)}`,
  );
}

/**
 * True while the stage of `screen` compares its takes: the owner opened Compare, or a take of several is drawn and
 * the owner did not close it.
 */
export function compareOn(mockup, fx, screen) {
  const view = fx.takesView;
  if (view?.screen === screen) {
    return !view.off && openTakes(mockup).length > 1;
  }
  return Boolean(drawingTake(mockup)) && openTakes(mockup).length > 1;
}

/** Side by side, Swipe or Overlay: the mode of Compare. */
const modeOf = (fx, screen) => (fx.takesView?.screen === screen ? fx.takesView.mode : null) ?? 'side';

/** The head of Compare: how many takes and where they stand, its three modes, and Close compare. */
export function compareHead(fx, at) {
  const { screen, mockup } = at;
  const open = openTakes(mockup);
  const drawing = drawingTake(mockup);
  const where = drawing
    ? '1 being drawn'
    : mockup.approved && approvedNow(mockup)
      ? `${vLabel(mockup, mockup.approved)} approved`
      : 'none chosen yet';
  const mode = modeOf(fx, screen.id);
  const modes = [
    ['side', 'takes', 'Side by side'],
    ['swipe', 'swipe', 'Swipe'],
    ['overlay', 'overlay', 'Overlay'],
  ];
  const drawn = open.filter((t) => t.versions.length > 0).length;
  return {
    summary: `${plural(open.length, 'take')} · ${where}`,
    right: [
      h(
        'div',
        { class: 'pf-seg pu-modes', role: 'group', 'aria-label': 'Compare the takes' },
        ...modes.map(([key, icon, text]) =>
          button(
            `takes-mode:${key}`,
            () => fx.takesTo?.(screen.id, { mode: key }),
            { 'aria-pressed': String(mode === key), disabled: key !== 'side' && drawn < 2 ? true : null },
            glyph(icon),
            text,
          ),
        ),
      ),
      button(
        'takes-close',
        () => fx.takesTo?.(screen.id, { off: true }),
        { class: 'pf-link pu-close' },
        h('span', { 'aria-hidden': 'true' }, '×'),
        'Close compare',
      ),
    ],
  };
}

// ---- Compare, side by side

/** The facts the server and the HTML give of version `v`: its colours, its classes, and what the take cost. */
function factsOf(fx, at, take, v) {
  const read = takeFacts(fx, at.screen.id, v);
  const cost = take.versions.reduce((n, x) => n + (Number(versionOf(at.mockup, x)?.costUsd) || 0), 0);
  const colours = read.fresh
    ? read.fresh.length > 0
      ? [
          mark('fail'),
          `${read.fresh.length} new: ${read.fresh.map((t) => `--${t.name}`).join(', ')}${read.fresh.some((t) => !t.light) ? ', no light value' : ''}`,
        ]
      : [mark('ok'), 'none new']
    : [read.error ? 'not read' : 'reading'];
  const classes = read.fresh ? `${read.kept} of the app · ${read.added} new` : read.error ? 'not read' : 'reading';
  return h(
    'dl',
    { class: 'pu-take-facts', 'data-item': `facts:${take.id}` },
    h('dt', {}, 'Colours'),
    h('dd', {}, ...colours),
    h('dt', {}, 'Classes'),
    h('dd', {}, classes),
    h('dt', {}, 'Drawn'),
    h('dd', {}, `${plural(take.versions.length, 'version')} · ${money(cost)}`),
  );
}

/** The stepper of a take card: `‹ A3 of 3 ›`, within its take. */
function cardStepper(fx, at, take, v) {
  const i = take.versions.indexOf(v);
  const go = (to) => fx.takesTo?.(at.screen.id, { pick: { [take.id]: take.versions[to] } });
  return h(
    'div',
    { class: 'pu-stepper pu-card-stepper', role: 'group', 'aria-label': `Versions of take ${take.id}` },
    button(`take-prev:${take.id}`, () => go(i - 1), { 'aria-label': 'Older', disabled: i <= 0 ? true : null }, '‹'),
    h('span', {}, h('b', {}, vLabel(at.mockup, v)), ` of ${take.versions.length}`),
    button(
      `take-next:${take.id}`,
      () => go(i + 1),
      { 'aria-label': 'Newer', disabled: i >= take.versions.length - 1 ? true : null },
      '›',
    ),
  );
}

/** The version of `take` a card shows: the one picked on its stepper, else its newest. */
const pickedOf = (fx, at, take) => {
  const picked = Number(fx.takesView?.screen === at.screen.id ? fx.takesView.pick?.[take.id] : 0);
  return take.versions.includes(picked) ? picked : newestOfTake(take);
};

/** One take of Compare: its badge and name, its picture, the designer's line, its facts and its actions. */
function takeCard(session, fx, at, take) {
  const { screen, mockup } = at;
  const drawing = drawingTake(mockup) === take.id;
  const v = pickedOf(fx, at, take);
  const newest = Math.max(...list(mockup.versions).map((x) => x.version));
  const turn = turnOf(session, screen.id, v);
  const approved = mockup.approved === v;
  const line =
    answerWords(turn?.answer) ||
    (take.id === 'A' && takesOf(mockup)[0]?.id === 'A' && !take.title ? 'The versions you had before the takes.' : '');
  return h(
    'article',
    { class: 'pu-take-card', 'data-take': take.id, 'aria-label': `Take ${take.id}: ${takeName(take)}` },
    h(
      'header',
      {},
      takeBadge(take.id),
      h('b', {}, takeName(take)),
      drawing
        ? h('span', { class: 'pf-chip', 'data-kind': 'waiting' }, mark('waiting'), 'drawing')
        : v === newest && !approved
          ? h('span', { class: 'pf-chip', 'data-kind': 'info' }, 'just drawn')
          : null,
      approved ? h('span', { class: 'pf-chip', 'data-kind': 'done' }, mark('done'), 'approved') : null,
      take.versions.length > 1 ? cardStepper(fx, at, take, v) : h('span', { class: 'pu-label' }, vLabel(mockup, v)),
    ),
    button(
      `take-open:${take.id}`,
      () => fx.open?.(screen.id, v),
      { class: 'pu-take-shot', 'aria-label': `Open ${vLabel(mockup, v)}` },
      png(fx, screen, v),
    ),
    line ? h('p', { class: 'pu-take-line' }, line) : null,
    factsOf(fx, at, take, v),
    h(
      'footer',
      {},
      button(
        `take-go:${take.id}`,
        () => fx.continueWith?.(screen.id, take.id, v),
        { class: 'pf-act', disabled: fx.saving || drawing ? true : null },
        `Continue with ${take.id}`,
      ),
      button(`take-open-live:${take.id}`, () => fx.open?.(screen.id, v), { class: 'pf-act' }, glyph('link'), 'Open'),
      button(
        `take-fold:${take.id}`,
        () => fx.foldTake?.(screen.id, take.id, true),
        { class: 'pf-link pu-fold', disabled: fx.saving || drawing ? true : null },
        glyph('fold'),
        'Fold',
      ),
    ),
  );
}

/** Where a take that is drawn starts: the version it goes on from, else the spec. */
const startOf = (mockup, take) => (take.from ? vLabel(mockup, take.from) : null);

/** The card of a take with no version yet: the designer draws it now (with Stop), or it waits for the take before. */
function pendingCard(fx, at, take) {
  const { screen, mockup } = at;
  const drawing = drawingTake(mockup) === take.id;
  const from = startOf(mockup, take);
  return h(
    'article',
    {
      class: 'pu-take-card pu-take-pending',
      'data-take': take.id,
      'data-state': drawing ? 'drawing' : 'waiting',
      'aria-label': `Take ${take.id}: ${drawing ? 'being drawn' : 'waits'}`,
    },
    h(
      'header',
      {},
      takeBadge(take.id),
      h('b', {}, takeName(take)),
      h(
        'span',
        { class: 'pf-chip', 'data-kind': drawing ? 'waiting' : 'blocked' },
        mark(drawing ? 'waiting' : 'blocked'),
        drawing ? 'drawing' : 'waits',
      ),
    ),
    h(
      'div',
      { class: 'pu-png pu-empty' },
      drawing ? orb({ role: 'designer', model: 'opus', size: 40 }) : null,
      h('b', {}, drawing ? `The designer is drawing take ${take.id}` : `Take ${take.id} is drawn next`),
      h('p', {}, `It starts from ${from ?? 'the spec'}${take.title ? ' and your hint' : ''}.`),
    ),
    take.title ? h('p', { class: 'pu-take-line' }, `Your hint: ${take.title}`) : null,
    h(
      'dl',
      { class: 'pu-take-facts' },
      h('dt', {}, 'From'),
      h('dd', {}, from ?? 'the spec only'),
      h('dt', {}, 'Cost'),
      h('dd', {}, Number(mockup.meanUsd) > 0 ? `about ${money(mockup.meanUsd)}` : 'not known yet'),
    ),
    drawing
      ? h(
          'footer',
          {},
          button(
            `take-stop:${take.id}`,
            () => fx.stopTake?.(screen.id),
            { class: 'pf-act', disabled: fx.saving ? true : null },
            glyph('stop'),
            'Stop drawing',
          ),
          h('span', { class: 'pf-note' }, 'Stopped, it costs what it used.'),
        )
      : null,
  );
}

/** The two takes a swipe or an overlay shows: those picked, else the take shown on the right and the next. */
function pairOf(fx, at) {
  const drawn = openTakes(at.mockup).filter((t) => t.versions.length > 0);
  const view = fx.takesView?.screen === at.screen.id ? fx.takesView : {};
  const here = takeOfV(at.mockup, at.shown)?.id;
  const right = drawn.find((t) => t.id === view.b) ?? drawn.find((t) => t.id === here) ?? drawn[0];
  const left = drawn.find((t) => t.id === view.a && t.id !== right?.id) ?? drawn.find((t) => t.id !== right?.id);
  return [left, right];
}

/** The list of the takes beside a swipe: each with where it shows, and Show left, Show right, Continue with. */
function takesSide(fx, at, a, b) {
  const { screen, mockup } = at;
  const drawn = openTakes(mockup).filter((t) => t.versions.length > 0);
  return h(
    'aside',
    { class: 'pu-takes-side', 'aria-label': 'The takes' },
    h('h3', {}, `Takes · ${drawn.length}`),
    ...drawn.map((t) => {
      const side = t.id === a.id ? 'on the left' : t.id === b.id ? 'on the right' : 'not shown';
      return h(
        'div',
        { class: 'pu-takes-row', 'data-take': t.id, 'aria-current': side === 'not shown' ? null : 'true' },
        png(fx, screen, newestOfTake(t), { class: 'pu-png pu-thumb', alt: '' }),
        h(
          'div',
          {},
          h('p', {}, takeBadge(t.id), h('b', {}, takeName(t))),
          h('small', {}, `${vLabel(mockup, newestOfTake(t))} · ${side}`),
          h(
            'p',
            { class: 'pu-takes-links' },
            t.id === a.id
              ? null
              : button(
                  `take-left:${t.id}`,
                  () => fx.takesTo?.(screen.id, { a: t.id, b: t.id === b.id ? a.id : b.id }),
                  { class: 'pf-link' },
                  'Show left',
                ),
            t.id === b.id
              ? null
              : button(
                  `take-right:${t.id}`,
                  () => fx.takesTo?.(screen.id, { b: t.id, a: t.id === a.id ? b.id : a.id }),
                  { class: 'pf-link' },
                  'Show right',
                ),
            button(
              `take-go:${t.id}`,
              () => fx.continueWith?.(screen.id, t.id, newestOfTake(t)),
              { class: 'pf-link', disabled: fx.saving ? true : null },
              `Continue with ${t.id}`,
            ),
          ),
        ),
      );
    }),
    h(
      'p',
      { class: 'pf-note' },
      'Swipe and Overlay show two takes at the same size. Side by side shows all of them with what the server measured.',
    ),
  );
}

/** The stage while the takes of the screen in focus are compared: side by side, as a swipe, or as an overlay. */
export function takesStage(session, fx, at) {
  const { screen, mockup } = at;
  const mode = modeOf(fx, screen.id);
  const open = openTakes(mockup);
  const [a, b] = pairOf(fx, at);
  if (mode !== 'side' && a && b) {
    const va = newestOfTake(a);
    const vb = newestOfTake(b);
    const names = [vLabel(mockup, va), vLabel(mockup, vb)];
    const pictures =
      mode === 'swipe'
        ? [swipeTags(...names), swipe(fx, screen, va, vb, fx.swipe ?? 50, names)]
        : [overlay(fx, screen, va, vb, fx.swipe ?? 50, names)];
    return h(
      'div',
      { class: 'pu-stage pu-takes-stage', 'data-kind': 'screens', 'data-mode': mode, 'data-screen': screen.id },
      h(
        'div',
        { class: 'pu-takes-two' },
        h(
          'div',
          { class: 'pu-takes-main' },
          ...pictures,
          h(
            'p',
            { class: 'pf-note' },
            h('b', {}, `${names[0]} on the left, ${names[1]} on the right.`),
            mode === 'swipe'
              ? ' Drag the bar across the screen. Overlay lays one on the other, with a fader.'
              : ' The fader shows more of one or the other.',
          ),
        ),
        takesSide(fx, at, a, b),
      ),
    );
  }
  return h(
    'div',
    { class: 'pu-stage pu-takes-stage', 'data-kind': 'screens', 'data-mode': 'side', 'data-screen': screen.id },
    h(
      'div',
      { class: 'pu-take-cards', 'data-n': String(open.length) },
      ...open.map((t) => (t.versions.length > 0 ? takeCard(session, fx, at, t) : pendingCard(fx, at, t))),
    ),
    h(
      'p',
      { class: 'pf-note pu-takes-note' },
      h('b', {}, 'Go on with one.'),
      ' The others fold away: nothing is deleted, and Unfold brings a take back. A screen has one approved version, whichever take it is in.',
    ),
  );
}

// ---- Options: more takes of a screen

/** How many takes the Options draw: 1 or 2 more (`n` is the takes in all with no take yet, the takes to add after). */
export const takesToDraw = (mockup, options) => {
  const n = Number(options?.n) || 0;
  return hasTakes(mockup) ? Math.min(2, Math.max(1, n || 1)) : Math.min(2, Math.max(1, (n || 2) - 1));
};

/** The estimate of a draw of `k` takes: `2 designer turns · about $0.24`, and what a draw of the screen cost. */
export function estimateOf(session, mockup, k) {
  const mean = Number(mockup?.meanUsd) || 0;
  const costed = list(mockup?.versions).filter((v) => Number(v.costUsd) > 0).length;
  return {
    head: `${plural(k, 'designer turn')} · ${mean > 0 ? `about ${money(mean * k)}` : 'cost not known yet'}`,
    note:
      mean > 0
        ? `The ${plural(costed, 'draw')} of this screen cost ${money(mean)} each, on the mean.`
        : 'No draw of this screen has a cost yet.',
  };
}

/**
 * The Options of the ask bar for the screen in focus: how many takes, where they start (the version shown or the
 * spec alone), one optional line per take, the estimate, and Draw. Typing keeps the text in `fx.options` with no draw.
 */
export function optionsPanel(session, fx, at) {
  const { screen, mockup, shown } = at;
  const options = fx.options ?? {};
  const more = hasTakes(mockup);
  const k = takesToDraw(mockup, options);
  const letters = nextLetters(mockup, k);
  const from = options.from === 'spec' ? 'spec' : 'shown';
  const hints = list(options.hints);
  const est = estimateOf(session, mockup, k);
  const set = (patch) => fx.optionsSet?.(patch);
  const newest = takesOf(mockup)[0]?.versions.at(-1) ?? 0;
  const inputs = [];
  const fields = letters.map((letter, i) => {
    const input = h('input', {
      'data-item': `take-hint:${letter}`,
      maxlength: 400,
      placeholder: i === 0 ? 'Chips in one line' : 'A column at the left',
      'aria-label': `Take ${letter}: what it tries, in one line`,
    });
    input.value = hints[i] ?? '';
    inputs.push(input);
    input.addEventListener('input', () => fx.optionsType?.(i, input.value));
    return h('label', { class: 'pu-opt-row' }, h('span', {}, `Take ${letter}`), input);
  });
  return h(
    'div',
    {
      class: 'pu-options',
      role: 'dialog',
      'aria-label': 'Options: other takes of this screen',
      'data-item': 'options-panel',
    },
    h(
      'header',
      {},
      glyph('takes'),
      h('b', {}, more ? 'Options: more takes of this screen' : 'Options: other takes of this screen'),
      button('options-close', () => fx.optionsTo?.(null), { class: 'pf-link', 'aria-label': 'Close' }, '×'),
    ),
    more
      ? null
      : h(
          'p',
          { class: 'pf-note' },
          `What you have, ${newest > 1 ? `v1 to v${newest}` : 'v1'}, becomes take A. The designer draws the others; you compare them and go on with one.`,
        ),
    h(
      'div',
      { class: 'pu-opt-row' },
      h('span', {}, more ? 'Takes to add' : 'Takes in all'),
      h(
        'div',
        { class: 'pf-seg', role: 'group', 'aria-label': more ? 'Takes to add' : 'Takes in all' },
        ...(more ? [1, 2] : [2, 3]).map((n) =>
          button(`takes-n:${n}`, () => set({ n }), { 'aria-pressed': String((more ? k : k + 1) === n) }, String(n)),
        ),
      ),
    ),
    h(
      'div',
      { class: 'pu-opt-row' },
      h('span', {}, 'Start from'),
      h(
        'div',
        { class: 'pf-seg', role: 'group', 'aria-label': 'Start from' },
        button(
          'takes-from:shown',
          () => set({ from: 'shown' }),
          { 'aria-pressed': String(from === 'shown') },
          `${vLabel(mockup, shown)} as it is now`,
        ),
        button(
          'takes-from:spec',
          () => set({ from: 'spec' }),
          { 'aria-pressed': String(from === 'spec') },
          'The spec only',
        ),
      ),
    ),
    ...fields,
    h('p', { class: 'pf-note pu-opt-hint' }, 'A line left empty lets the designer choose the direction.'),
    h(
      'footer',
      {},
      h('div', { class: 'pu-est', 'data-item': 'estimate' }, h('b', {}, est.head), h('small', {}, est.note)),
      button(
        'draw-takes',
        () =>
          fx.drawTakes?.(screen.id, { n: k, from: from === 'spec' ? null : shown, hints: inputs.map((x) => x.value) }),
        { class: 'primary', disabled: fx.sending || mockup.running ? true : null },
        glyph('takes'),
        k === 1 ? `Draw take ${letters[0]}` : `Draw ${k} takes`,
      ),
    ),
  );
}

// ---- The track map of the History tab

/** One entry of the track map's legend: a ring drawn as `state`, then `text`. */
function keyOf(state, text) {
  return h(
    'span',
    { 'data-state': state },
    s('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }, s('circle', { cx: 6, cy: 6, r: 4.5 })),
    text,
  );
}

const LANE = 24;
const STEP = 34;

/**
 * The track map of `mockup`: one lane per take, a dot per version, a curve where a take branched from another. The
 * version shown has a blue ring, the approved one a green check, a folded take a dashed grey ring; a legend under it.
 */
export function trackMap(mockup, shown) {
  const takes = takesOf(mockup);
  const order = list(mockup?.versions).map((v) => v.version);
  const x = (v) => 26 + order.indexOf(v) * STEP;
  const y = (id) => 12 + takes.findIndex((t) => t.id === id) * LANE;
  const width = 26 + Math.max(1, order.length) * STEP;
  const height = takes.length * LANE;
  const kids = [];
  for (const t of takes) {
    // The letter of the lane, centred on its line; the lane of the version shown reads brighter.
    const live = t.versions.includes(shown) ? 'true' : null;
    kids.push(s('text', { x: 4, y: y(t.id) + 4, class: 'pu-track-name', 'data-live': live }, t.id));
    const first = t.versions[0];
    const parent = first ? versionOf(mockup, first)?.parent : null;
    if (parent && takeOfV(mockup, parent)?.id !== t.id) {
      const [x1, y1, x2, y2] = [x(parent), y(takeOfV(mockup, parent).id), x(first), y(t.id)];
      const mid = (x1 + x2) / 2;
      kids.push(
        s('path', {
          d: `M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`,
          class: 'pu-track-link',
          'data-folded': t.folded ? 'true' : null,
        }),
      );
    }
    if (t.versions.length > 1) {
      kids.push(
        s('path', {
          d: `M${x(t.versions[0])} ${y(t.id)}H${x(t.versions.at(-1))}`,
          class: 'pu-track-line',
          'data-folded': t.folded ? 'true' : null,
        }),
      );
    }
    for (const v of t.versions) {
      const state =
        v === shown ? 'shown' : v === Number(mockup.approved) ? 'approved' : t.folded ? 'folded' : 'version';
      kids.push(
        s(
          'g',
          { class: 'pu-track-dot', 'data-state': state, 'data-v': String(v) },
          s('title', {}, `${vLabel(mockup, v)}${state === 'version' ? '' : `, ${state}`}`),
          s('circle', { cx: x(v), cy: y(t.id), r: state === 'version' ? 3.5 : 6 }),
          state === 'approved' ? s('path', { d: `M${x(v) - 3} ${y(t.id)}l2 2 4-4`, class: 'pu-track-check' }) : null,
        ),
      );
    }
  }
  return h(
    'figure',
    { class: 'pu-track', 'data-item': 'track-map' },
    s(
      'svg',
      {
        viewBox: `0 0 ${width} ${height}`,
        width,
        height,
        // The page sizes every svg as an icon; the map keeps its own size.
        style: `width:${width}px;height:${height}px`,
        role: 'img',
        'aria-label': `The takes of the mockup: ${takes.map((t) => `${t.id} ${plural(t.versions.length, 'version')}${t.folded ? ', folded' : ''}`).join('; ')}`,
      },
      ...kids,
    ),
    h(
      'figcaption',
      { class: 'pu-track-key' },
      keyOf('shown', 'shown'),
      keyOf('approved', 'approved'),
      keyOf('folded', 'folded'),
      h('span', { 'data-state': 'branched' }, glyph('branch'), 'branched'),
    ),
  );
}
