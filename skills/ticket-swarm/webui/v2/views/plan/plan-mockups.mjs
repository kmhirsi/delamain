import { h } from '../../shell/dom.mjs';
import { LENSES, unsignedLenses } from './plan-lenses.mjs';

const query = (id, screen, v) =>
  `id=${encodeURIComponent(id)}&screen=${encodeURIComponent(screen)}&v=${encodeURIComponent(v)}`;

export const latestOf = (mockup) => Math.max(0, ...(mockup?.versions ?? []).map((v) => v.version));

export function stateOf(mockup) {
  const latest = latestOf(mockup);
  if (mockup?.running) {
    return latest === 0 ? 'drawing' : 'change asked';
  }
  if (latest === 0) {
    return 'to draw';
  }
  return mockup.approved === latest ? 'approved' : 'to approve';
}

function button(text, item, click, { kind = null, off = false } = {}) {
  const el = h('button', { type: 'button', class: kind, 'data-item': item, disabled: off }, text);
  el.addEventListener('click', click);
  return el;
}

export function frame(actions, screen, v) {
  const el = h('iframe', {
    class: 'mockup-frame',
    sandbox: 'allow-scripts',
    title: `${screen.title} v${v}`,
    src: `/plan/mockup?${query(actions.id, screen.id, v)}`,
    style: `width:${screen.width}px`,
  });
  return h(
    'section',
    { class: 'mockup-open', 'aria-label': `${screen.title} v${v}` },
    h(
      'header',
      {},
      h('h3', {}, `${screen.title} · v${v}`),
      button('Close', 'close-open', () => actions.close?.()),
    ),
    h('div', { class: 'mockup-scroll' }, el),
  );
}

const FIELDS = [
  ['title', 'Title', 'text'],
  ['view', 'View', 'text'],
  ['width', 'Width (px)', 'number'],
  ['theme', 'Theme', 'select'],
  ['fixture', 'Fixture', 'text'],
  ['exists', 'The view exists today', 'checkbox'],
];

export function screenForm(actions) {
  const values = { title: '', view: '', width: '1440', theme: 'dark', fixture: '', exists: false };
  const rows = FIELDS.map(([name, text, type]) => {
    let control;
    if (type === 'select') {
      control = h('select', { name }, h('option', { value: 'dark' }, 'dark'), h('option', { value: 'light' }, 'light'));
    } else {
      control = h('input', { name, type, autocomplete: 'off', value: type === 'checkbox' ? null : values[name] });
    }
    control.addEventListener('input', () => {
      values[name] = type === 'checkbox' ? control.checked : control.value;
    });
    return h('label', { class: type === 'checkbox' ? 'check' : null }, h('span', {}, text), control);
  });
  const form = h(
    'form',
    { class: 'screen-form', 'aria-label': 'Add a screen' },
    ...rows,
    h('button', { type: 'submit', class: 'primary', 'data-item': 'screen-submit' }, 'Draw it'),
    button('Cancel', 'screen-cancel', () => actions.cancelScreen?.()),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (values.title.trim()) {
      void actions.addScreen?.({ ...values, width: Number(values.width) || 1440 });
    }
  });
  return form;
}

export function undrawnBar(session, screens, actions = {}) {
  const undrawn = screens.filter(
    (s) => stateOf((session.mockups ?? []).find((m) => m.screen === s.id) ?? { versions: [] }) === 'to draw',
  );
  if (undrawn.length === 0) {
    return null;
  }
  const many = undrawn.length > 1;
  return h(
    'div',
    { class: 'mockup-undrawn', 'data-item': 'undrawn' },
    h(
      'span',
      {},
      `${undrawn.length} ${many ? 'mockups are' : 'mockup is'} not drawn yet: ${undrawn.map((s) => s.title).join(', ')}.`,
    ),
    button(many ? `Draw all ${undrawn.length}` : 'Draw it', 'draw-undrawn', () => actions.drawUndrawn?.(), {
      kind: 'primary',
      off: Boolean(actions.sending) || (session.mockups ?? []).some((m) => m.running),
    }),
  );
}

export function unapproved(session) {
  return (session.screens ?? []).filter(
    (s) => stateOf((session.mockups ?? []).find((m) => m.screen === s.id) ?? { versions: [] }) !== 'approved',
  );
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function createWaits(session) {
  const { decisions = [], mockups = [] } = session;
  const open = decisions.filter((d) => d.status !== 'settled').length;
  const left = unapproved(session).length;
  const unsigned = unsignedLenses(session).map((lens) => LENSES.find(([name]) => name === lens)[1]);
  const writing = mockups.filter((m) => m.checking).length;
  const missing = mockups.filter((m) => m.checksMissing).length;
  return [
    session.state === 'thinking' ? 'the planner is writing' : null,
    open > 0 ? `${plural(open, 'question')} to answer` : null,
    left > 0 ? `${plural(left, 'mockup')} to approve` : null,
    writing > 0 ? `checks being written for ${plural(writing, 'mockup')}` : null,
    missing > 0 ? `checks missing on ${plural(missing, 'mockup')}` : null,
    unsigned.length > 0 ? `${unsigned.join(', ')} to sign` : null,
  ].filter(Boolean);
}
