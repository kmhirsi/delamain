import { h } from '../../shell/dom.mjs';
import { TILES } from '../../../plan/plan-tiles.mjs';
import { codeMap, codeMapNote, journeysError, storyMap } from './plan-lenses.mjs';
import { focusChat, focused, label, outline, stepBar, titleOf } from './plan-session.mjs';
import { seg, stageOf } from './plan-stages.mjs';
import { uiFocus, uiStage } from './plan-ui.mjs';

export const FIRST_TILES = ['code'];

const NAME = Object.fromEntries(TILES.map(([id, name]) => [id, name]));

const LINE = {
  code: 'what this feature changes in the code',
  story: 'the journeys of the user it touches',
  mocks: 'the screens it changes',
  ui: 'the components, colours and assets',
  spec: 'the sections of the spec',
  tickets: 'the tickets so far',
};

const CONTRACT = [
  ['components', 'Components'],
  ['colour', 'Colour'],
  ['assets', 'Assets'],
  ['decisions', 'Decisions'],
];

function button(text, item, click, props = {}) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...[text].flat());
  el.addEventListener('click', click);
  return el;
}

const note = (text) => h('p', { class: 'empty plan-note', 'data-size': 'line' }, text);

const estimating = (session, fx) => Boolean(session.impactRunning || fx.impacting);

function markChanges(session, fx) {
  return button('Mark what changes', 'estimate-impact', () => fx.impact?.(''), {
    class: 'primary',
    'data-size': 'small',
    title: 'One planner turn marks the files, places and components this feature changes',
    disabled: Boolean(fx.sending),
  });
}

const MAPS = {
  code: { draw: codeMap, wait: codeMapNote },
  story: {
    draw: storyMap,
    wait: () =>
      journeysError()
        ? `▲ The map of the journeys could not be read (${journeysError()}).`
        : 'Drawing the map of the journeys…',
  },
};

function mapTile(session, fx, part) {
  if (session.impact || estimating(session, fx)) {
    return stageOf(session, fx, part);
  }
  const drawn = MAPS[part].draw(session, fx);
  return h(
    'div',
    { class: 'pf-code' },
    h('div', { class: 'pf-code-top' }, markChanges(session, fx)),
    holder(drawn, part),
  );
}

const holder = (drawn, part) =>
  h('div', { class: 'pf-code-map', 'data-anchor': 'map' }, drawn ? drawn.el : note(MAPS[part].wait()));

function mocksTile(session, fx) {
  const at = uiFocus(session, { ...fx, sub: 'screens' });
  const pick =
    at.pool.length > 1
      ? seg(
          'Screen',
          at.pool.map((s) => [s.id, s.title ?? s.id]),
          at.screen?.id ?? null,
          (id) => fx.focus?.(id),
          { 'data-size': 'small' },
        )
      : null;
  return h('div', { class: 'focus-stack' }, pick, uiStage(session, { ...fx, headless: true, uiAt: at }));
}

function uiTile(session, fx, kind) {
  return h(
    'div',
    { class: 'focus-stack' },
    seg('Contract', CONTRACT, kind, (key) => fx.contractTo?.(key), { 'data-size': 'small' }),
    uiStage(session, { ...fx, headless: true, sub: kind }),
  );
}

const BODY = {
  code: (session, fx) => mapTile(session, fx, 'code'),
  story: (session, fx) => mapTile(session, fx, 'story'),
  mocks: mocksTile,
  ui: (session, fx) => uiTile(session, fx, fx.contract ?? 'components'),
  spec: (session) => outline(session),
};

const PANES = TILES.map(([id]) => id).filter((id) => id !== 'tickets');

const spark = () => h('span', { class: 'focus-hint', 'aria-hidden': 'true' }, '✦');

function tab(fx, id, shown, hints) {
  const hint = hints.get(id);
  return button([hint ? spark() : null, NAME[id]].filter(Boolean), `tile:${id}`, () => fx.tileTo(id), {
    class: 'focus-tab',
    role: 'tab',
    'aria-selected': String(shown.includes(id)),
    'data-hint': hint ? 'yes' : null,
    title: hint ? `${hint.q} suggests it: ${hint.why}` : LINE[id],
  });
}

function tabs(fx, shown, hints) {
  return h(
    'div',
    { class: 'focus-tabs' },
    h('div', { role: 'tablist', 'aria-label': 'Beside the question' }, ...PANES.map((id) => tab(fx, id, shown, hints))),
    button(['◫ ', 'Split'], 'split', () => fx.splitTo(!fx.split), {
      class: 'toggle focus-split',
      'data-size': 'small',
      'aria-pressed': String(Boolean(fx.split)),
      title: fx.split ? 'Show one tab' : 'Show two tabs side by side',
    }),
  );
}

function why(id, hint) {
  return hint
    ? h('p', { class: 'focus-why', 'data-hint': 'yes' }, spark(), h('b', {}, `${hint.q}:`), ` ${hint.why}`)
    : h('p', { class: 'focus-why' }, `Shows ${LINE[id]}.`);
}

function suggestion(fx, shown, hints) {
  const left = [...hints].find(([id]) => PANES.includes(id) && !shown.includes(id));
  if (!left) {
    return null;
  }
  const [id, hint] = left;
  return h(
    'p',
    { class: 'focus-suggest', 'data-tile': id },
    spark(),
    h('span', {}, h('b', {}, `${hint.q} suggests ${NAME[id]}:`), ` ${hint.why}`),
    button(`Show ${NAME[id]}`, `tile-open:${id}`, () => fx.tileTo(id), { 'data-size': 'small' }),
  );
}

function pane(session, fx, id, hints, named) {
  return h(
    'section',
    { class: 'focus-pane', 'data-tile': id, role: 'tabpanel', 'aria-label': NAME[id] },
    named ? h('h2', {}, NAME[id]) : null,
    why(id, hints.get(id)),
    h('div', { class: 'focus-pane-body' }, BODY[id](session, fx)),
  );
}

function second(fx, first, hints) {
  const picked = fx.tiles.find((id, i) => i > 0 && PANES.includes(id) && id !== first);
  const hinted = [...hints.keys()].find((id) => PANES.includes(id) && id !== first);
  return picked ?? hinted ?? (first === 'code' ? 'story' : 'code');
}

export function shownOf(fx, hints) {
  const first = fx.tiles.find((id) => PANES.includes(id)) ?? 'code';
  return fx.split ? [first, second(fx, first, hints)] : [first];
}

export function hintsOf(ui, session) {
  const d = focused(ui, session);
  const q = d ? label(session, d) : '';
  return new Map((d?.tiles ?? []).map(({ tile: id, why: text }) => [id, { q, why: text }]));
}

export function focusView(ui, session, fx) {
  const hints = hintsOf(ui, session);
  const shown = shownOf(fx, hints);
  return h(
    'div',
    { class: 'plan-focus' },
    h(
      'header',
      { class: 'focus-head' },
      h('a', { class: 'back', href: '#plan' }, 'All sessions'),
      h('h1', {}, titleOf(session)),
      stepBar(ui, session),
    ),
    focusChat(ui, session),
    h(
      'div',
      { class: 'focus-side', 'data-split': fx.split ? 'yes' : null },
      tabs(fx, shown, hints),
      suggestion(fx, shown, hints),
      h('div', { class: 'focus-panes' }, ...shown.map((id) => pane(session, fx, id, hints, fx.split))),
    ),
  );
}
