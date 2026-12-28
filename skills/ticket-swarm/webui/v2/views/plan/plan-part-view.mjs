import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { countWords, sidesOf } from './plan-parts.mjs';
import { glyph, mark } from './plan-rail.mjs';
import { seatHost } from './plan-seat.mjs';
import { pictureOf, sampleOf, sheetFor } from './plan-sheet.mjs';
import { defaultShown, vLabel } from './plan-takes.mjs';

const WIDE = 440;
const MOST_WIDE = 2;
const SIGNS = { new: ['blue', 'New'], extend: ['blue', 'Extended'] };
const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

let sent = null;

export function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

export function statusOf(session, fx, { drawing }) {
  if (!drawing) {
    return { kind: 'none', screen: null, mockup: null, v: 0 };
  }
  const mockup = list(session.mockups).find((one) => one.screen === drawing.id) ?? { versions: [] };
  const picked = Number(fx.shown?.[drawing.id]);
  const v = list(mockup.versions).some((one) => one.version === picked) ? picked : defaultShown(mockup);
  const at = { screen: drawing, mockup, v };
  if (!fx.saving) {
    sent = null;
  }
  if (mockup.running) {
    return { ...at, kind: 'drawing' };
  }
  if (v === 0) {
    return { ...at, kind: 'todo' };
  }
  if (mockup.approved === v) {
    return { ...at, kind: 'approved' };
  }
  return { ...at, kind: fx.saving && sent === `${session.id}/${drawing.id}` ? 'sending' : 'ready' };
}

const LEADS = {
  approved: 'done',
  drawing: 'waiting',
  sending: 'waiting',
  ready: 'ready',
  todo: 'blocked',
  none: 'blocked',
};

export const leadMark = ({ kind }) => h('span', { class: 'uc-mark' }, mark(LEADS[kind]));

export const nameEl = (name, said = name) => h('button', { type: 'button', class: 'uc-name', 'data-uc': name }, said);

export function signChip({ change }) {
  const [tone, word] = SIGNS[change] ?? [null, 'Used'];
  return h('span', { class: 'chip', 'data-tone': tone }, word);
}

const works = (words) =>
  h(
    'span',
    { class: 'uc-work', role: 'status' },
    orb({ role: 'designer', model: 'tier3', size: 16, act: 'writing' }),
    words,
  );

export const undoButton = (fx, screen, mockup, name, { words = 'Undo', done } = {}) =>
  fx.unapprove && !fx.published
    ? button(
        `unapprove:${screen.id}:${mockup.approved}`,
        () => {
          fx.unapprove(screen.id, mockup.approved);
          done?.();
        },
        {
          class: 'ghost uc-undo',
          disabled: Boolean(fx.saving),
          title: 'Take this approval back',
          'aria-label': `Undo the approval of ${name} ${vLabel(mockup, mockup.approved)}`,
        },
        words,
      )
    : null;

export function actOf(session, fx, part, st, { full = false } = {}) {
  const { kind, screen, mockup, v } = st;
  if (kind === 'none') {
    return null;
  }
  if (kind === 'drawing') {
    return works(v > 0 ? 'The designer draws the next version' : 'The designer draws it');
  }
  if (kind === 'approved') {
    return h(
      'span',
      { class: 'uc-done' },
      glyph('check'),
      `Approved ${vLabel(mockup, v)}`,
      session.published ? null : undoButton(fx, screen, mockup, part.name),
    );
  }
  if (kind === 'sending') {
    return h('button', { type: 'button', class: 'primary', disabled: true }, 'Approving…');
  }
  if (session.published) {
    return null;
  }
  if (kind === 'todo') {
    return button(
      `draw:${screen.id}`,
      () => fx.draw?.(screen.id),
      { class: 'primary', disabled: Boolean(fx.sending) },
      'Draw it',
    );
  }
  const instead = mockup.approved ? ' instead' : '';
  return button(
    `approve:${screen.id}:${v}`,
    () => {
      sent = `${session.id}/${screen.id}`;
      fx.approve?.(screen.id, v);
    },
    {
      class: 'primary',
      disabled: Boolean(fx.saving),
      'aria-label': `Approve ${part.name} ${vLabel(mockup, v)}${instead}`,
    },
    glyph('check'),
    full ? `Approve ${part.name}${instead}` : `Approve${instead}`,
  );
}

export const plain = (text) => h('p', { class: 'uc-none' }, text);

export const cell = (sheet, state, { words = true, change = null } = {}) =>
  h(
    'figure',
    { class: 'uc-cell', 'data-change': change, 'data-wide': state.width > WIDE },
    h('span', { class: 'uc-pic' }, pictureOf(sheet, state)),
    words ? h('figcaption', {}, h('b', {}, state.title), state.note ? h('span', {}, ` ${state.note}`) : null) : null,
  );

export const isWide = (states) => states.some(({ width }) => width > WIDE);

export const cells = (sheet, states, more) =>
  h(
    'div',
    { class: 'uc-sheet', 'data-wide': isWide(states) },
    ...states.map((one) => cell(sheet, one, { ...more, change: one.change })),
  );

export const todayWords = ({ name, change }) =>
  change === 'new' ? `There is no ${name} today: it is new.` : `No picture of ${name} as it is today.`;

export const sheetOf = (session, fx, { screen, v }) =>
  sheetFor(fx.id ?? session.id, screen, v, session.mockupVersions?.[screen.id]?.[v]);

export function todayPicture(host, part, sheet, sides, most) {
  if (part.change === 'new') {
    return plain(todayWords(part));
  }
  const live = sampleOf(host, part.name);
  if (live) {
    return h('div', { class: 'uc-pic' }, live);
  }
  const before = sides ? [...sides.pairs.map(({ today }) => today).filter(Boolean), ...sides.same] : [];
  return before.length > 0 ? cells(sheet, before.slice(0, most)) : plain(todayWords(part));
}

const newStates = ({ pairs, loose }) => {
  const next = pairs.map((one) => one.next).filter(Boolean);
  return next.length > 0 ? next : loose;
};

const restWords = (n) => (n > 0 ? h('p', { class: 'uc-more' }, `and ${plural(n, 'more state')}`) : null);

const put = (side, words, ...kids) => {
  side.replaceChildren(...kids.filter(Boolean));
  if (words) {
    side.previousElementSibling.append(h('small', {}, words));
  }
};

function fill(pair, { host, part, st, entry, most }) {
  const [a, b] = pair.querySelectorAll('.uc-side');
  if (!entry.value) {
    put(a, null, todayPicture(host, part, null, null, most));
    put(b, null, plain(`The drawing cannot be read. ${entry.error ?? ''}`));
    return;
  }
  const sheet = entry.value;
  const sides = sidesOf(sheet.states);
  const next = newStates(sides);
  const shown = isWide(next) ? Math.min(most, MOST_WIDE) : most;
  put(a, null, todayPicture(host, part, sheet, sides, most));
  put(
    b,
    countWords(sides),
    next.length > 0 ? cells(sheet, next.slice(0, shown)) : plain('The drawing marks nothing as new or changed.'),
    restWords(next.length - shown),
  );
  pair.toggleAttribute('data-wide', isWide(next));
  pair.dataset.v = String(st.v);
}

const sideEl = (key, title, ...kids) => [
  h('h4', { 'data-side': key }, title),
  h('div', { class: 'uc-side', 'data-side': key }, ...kids),
];

export function pairOf(session, fx, part, st, { most = 4 } = {}) {
  const host = seatHost(session, 'ui');
  const name = st.v > 0 ? `Proposed · ${vLabel(st.mockup, st.v)}` : 'Proposed';
  const pair = h(
    'div',
    { class: 'uc-pair', 'data-state': st.kind },
    h('div', {}, ...sideEl('a', 'Today', part.change === 'new' ? plain(todayWords(part)) : null)),
    h(
      'div',
      {},
      ...sideEl('b', name, st.v > 0 ? h('p', { class: 'uc-none', 'data-wait': '' }, 'Reading the drawing…') : null),
    ),
  );
  if (st.v > 0) {
    const entry = sheetOf(session, fx, st);
    const now = () => fill(pair, { host, part, st, entry, most });
    if (entry.value) {
      now();
    } else {
      void entry.wait.then(now);
    }
    return pair;
  }
  const [a, b] = pair.querySelectorAll('.uc-side');
  const words = {
    drawing: 'The designer is drawing it.',
    todo: 'Not drawn yet.',
    none: 'Nobody drew it: ask the planner for a drawing.',
  };
  b.append(plain(words[st.kind]));
  queueMicrotask(() => a.replaceChildren(todayPicture(host, part, null, null, most)));
  return pair;
}
