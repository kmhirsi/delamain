import { h } from '../../shell/dom.mjs';
import { TILES } from '../../../plan/plan-tiles.mjs';
import { stepBar, titleOf } from './plan-session.mjs';
import { lensesIn } from './plan-lenses.mjs';
import { ticketsState } from './plan-rail.mjs';

export const TAB_NAME = Object.fromEntries(TILES.map(([id, name]) => [id, name]));

const AT = {
  code: ['code', null],
  story: ['story', null],
  mocks: ['ui', 'screens'],
  ui: ['ui', 'components'],
  spec: ['spec', null],
  tickets: ['tickets', null],
};

export function planHead(ui, session) {
  return h(
    'header',
    { class: 'focus-head' },
    h('a', { class: 'back', href: '#plan' }, 'All sessions'),
    h('h1', { title: titleOf(session) }, titleOf(session)),
    stepBar(ui, session),
  );
}

export function tabButton(id, { on, click, title, mark = null, count = null, hint = null }) {
  const el = h(
    'button',
    {
      type: 'button',
      class: 'focus-tab',
      role: 'tab',
      'data-item': `tile:${id}`,
      'aria-selected': String(on),
      'data-hint': hint,
      title,
    },
    ...[mark, TAB_NAME[id], count].filter(Boolean),
  );
  el.addEventListener('click', click);
  return el;
}

const hasTab = (session, id) => {
  const lenses = lensesIn(session);
  if (id === 'mocks') {
    return lenses.includes('ui') && (session.screens ?? []).length > 0;
  }
  return id === 'spec' || id === 'tickets' || lenses.includes(id);
};

const tabOf = (part, fx) => (part === 'ui' && fx.uiAt?.kind === 'screens' ? 'mocks' : part);

const ticketCount = ({ total, warnings }) =>
  h('small', { 'data-warn': warnings > 0 ? 'true' : null }, warnings > 0 ? `${total} · ▲ ${warnings}` : String(total));

export function frameTabs(session, fx, part) {
  const now = tabOf(part, fx);
  const tickets = ticketsState(session);
  return h(
    'div',
    { class: 'focus-tabs' },
    h(
      'div',
      { role: 'tablist', 'aria-label': 'Parts of the plan' },
      ...TILES.filter(([id]) => hasTab(session, id)).map(([id, name]) =>
        tabButton(id, {
          on: id === now,
          click: () => fx.pick?.(...AT[id]),
          title: `Open ${name}`,
          count: id === 'tickets' && tickets.total > 0 ? ticketCount(tickets) : null,
        }),
      ),
    ),
  );
}
