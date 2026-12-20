import { h } from '../../shell/dom.mjs';
import { preview } from './plan-draft.mjs';
import { editForm } from './plan-edit.mjs';
import { ticketGraph } from './plan-graph.mjs';
import { changeTalk, outline } from './plan-session.mjs';
import { switcher, ticketView } from './plan-ticket.mjs';
import { designTree } from './plan-tree.mjs';

function middleOf(ui, session) {
  const { state } = ui;
  const tickets = session.draft?.tickets ?? [];
  if (tickets.length === 0) {
    return { main: designTree(ui, session), selected: null, graphed: false };
  }
  const id = tickets.some((t) => t.id === state.ticket) ? state.ticket : tickets[0].id;
  const settled = session.decisions.every((d) => d.status === 'settled');
  const middle = state.middle ?? (settled ? 'ticket' : 'tree');
  if (middle !== 'ticket') {
    const main = designTree(ui, session, switcher(ui, session, id, 'tree'));
    return { main, selected: state.ticket ? id : null, graphed: false };
  }
  if (state.edit?.id === id && !session.published) {
    return { main: editForm(ui, session, id), selected: id, graphed: false };
  }
  return { main: ticketView(ui, session, id, ticketGraph(ui, session, id)), selected: id, graphed: true };
}

export function ticketsWork(ui, session) {
  const { main, selected, graphed } = middleOf(ui, session);
  return h(
    'div',
    { class: 'pf-work pf-tickets' },
    h('div', { class: 'pf-main' }, main),
    h(
      'aside',
      { class: 'pf-side', 'aria-label': 'Create the tickets' },
      h('div', { class: 'pf-side-body' }, changeTalk(ui, session), preview(ui, session, selected, graphed)),
    ),
  );
}

export const specWork = (session) =>
  h('div', { class: 'pf-work pf-spec' }, h('div', { class: 'pf-main' }, outline(session)));
