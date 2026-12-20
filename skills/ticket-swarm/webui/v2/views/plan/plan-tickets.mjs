import { h } from '../../shell/dom.mjs';
import { tierBadge } from '../../shell/marks.mjs';
import { delegateButton, estimateLine, numberOf, partial, withoutButton } from './plan-draft.mjs';
import { editForm } from './plan-edit.mjs';
import { ticketGraph } from './plan-graph.mjs';
import { asks, button, heldOf, pane } from './plan-pane.mjs';
import { failure, thinking, writing } from './plan-session.mjs';
import { ticketView } from './plan-ticket.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function ticketRows({ draft, published }) {
  const tickets = list(draft?.tickets);
  const names = new Map(
    tickets.map((t, i) => {
      const number = numberOf(published, t.id);
      return [t.id, number ? `#${number}` : `T${i + 1}`];
    }),
  );
  return tickets.map((t) => {
    const warnings = list(t.warnings).length;
    const after = list(t.blockedBy)
      .map((id) => names.get(id))
      .filter(Boolean);
    return {
      key: t.id,
      item: `ticket:${t.id}`,
      lead: h('b', { class: 'pc-num' }, names.get(t.id)),
      name: t.title,
      flag: warnings > 0 ? plural(warnings, 'warning') : null,
      number: names.get(t.id),
      model: t.model,
      after: after.length > 0 ? `after ${after.join(' and ')}` : 'starts first',
      ticket: true,
      wrap: true,
    };
  });
}

function mapRows(ui, { draft, published, mapTickets }) {
  if (list(draft?.tickets).length === 0) {
    return [];
  }
  return list(mapTickets)
    .filter((t) => !published || numberOf(published, t.id))
    .map((t) => ({
      key: `map:${t.id}`,
      item: 'map-ticket',
      change: t.dropped ? 'remove' : 'edit',
      name: t.title,
      model: t.model,
      wrap: true,
      after: t.dropped ? 'Dropped: it is not created.' : 'after every feature ticket',
      act: published
        ? null
        : button(
            `map:${t.id}`,
            () => void ui.mapTicket(t.id, !t.dropped),
            { class: 'ghost', disabled: ui.state.saving },
            t.dropped ? 'Keep' : 'Drop',
          ),
    }));
}

const droppedRows = (ui, { draft, published }) =>
  (published ? [] : list(draft?.dropped)).map((t) => ({
    key: `dropped:${t.id}`,
    item: 'dropped',
    change: 'remove',
    name: t.title,
    after: 'Dropped: it is not created.',
    act: button(
      `undo:${t.id}`,
      () => void ui.change({ ticket: t.id, undo: true }),
      { class: 'ghost', disabled: ui.state.saving },
      'Undo',
    ),
  }));

const rewritten = (session) => (session.published ? [] : list(session.draft?.tickets).filter((t) => t.suggestion));

async function keepAll(ui, ids) {
  const [ticket, ...rest] = ids;
  await ui.change({ ticket, keep: true });
  if (rest.length > 0 && !ui.state.note) {
    await keepAll(ui, rest);
  }
}

function rewriteStrip(ui, session, tickets) {
  const total = list(session.draft.tickets).length;
  const more = tickets.reduce((n, t) => n + list(t.suggestion.added).length, 0);
  const said =
    more > 0
      ? `${plural(total, 'ticket')} would become ${total + more}.`
      : `${plural(tickets.length, 'ticket')} rewritten.`;
  return h(
    'p',
    { class: 'banner pf-warn', 'data-size': 'line', 'data-item': 'rewrites' },
    `${said} `,
    button(
      'keep-all',
      () =>
        void keepAll(
          ui,
          tickets.map((t) => t.id),
        ),
      { class: 'primary', disabled: ui.state.saving || thinking(session) },
      'Keep all',
    ),
  );
}

function warnStrip(ui, session) {
  const waiting = rewritten(session);
  if (waiting.length > 0) {
    return rewriteStrip(ui, session, waiting);
  }
  const total = list(session.draft?.tickets).reduce((n, t) => n + list(t.warnings).length, 0);
  if (total === 0) {
    return null;
  }
  return h(
    'p',
    { class: 'banner pf-warn', 'data-size': 'line', 'data-item': 'warning-count' },
    `▲ ${plural(total, 'warning')} `,
    session.published
      ? null
      : button(
          'fix-all',
          () => void ui.fix(null),
          { disabled: Boolean(ui.state.sending) || thinking(session) },
          'Fix all',
        ),
  );
}

function boardActs(ui, session) {
  if (session.published?.complete) {
    return h('div', { class: 'plan-actions' }, delegateButton(ui, session), h('a', { href: '#map' }, 'Open the Map'));
  }
  const without = withoutButton(ui, session);
  return without && !without.disabled ? h('div', { class: 'plan-actions' }, without) : null;
}

function topOf(ui, session) {
  const waiting = thinking(session);
  return [
    waiting ? writing(list(session.rewriting).length > 0 ? 'Claude rewrites the draft.' : 'Claude plans.') : null,
    !waiting && session.error ? failure(ui, session) : null,
    ui.state.note ? h('p', { class: 'plan-note', role: 'status' }, ui.state.note) : null,
    ui.state.publishing ? null : partial(session),
    warnStrip(ui, session),
    boardActs(ui, session),
  ].filter(Boolean);
}

function restOf({ draft, estimate, published }) {
  const total = list(draft?.tickets).length;
  if (total === 0) {
    return [];
  }
  return [
    published
      ? h('b', {}, `On the board: ${plural(total, 'ticket')}`)
      : h('b', {}, `What you sign up for: ${plural(total, 'ticket')}, one PR to main`),
    estimate ? estimateLine(estimate) : null,
  ];
}

export function ticketsWork(ui, session) {
  const { state } = ui;
  const held = heldOf(session, 'tickets');
  const tickets = list(session.draft?.tickets);
  const ids = new Set(tickets.map((t) => t.id));
  if (state.ticket !== held.from) {
    Object.assign(held, { from: state.ticket, at: ids.has(state.ticket) ? state.ticket : null });
  }
  const editing = Boolean(state.edit) && ids.has(state.edit.id) && !session.published;
  if (editing) {
    Object.assign(held, { at: state.edit.id, reading: true });
  }
  if (!ids.has(held.at)) {
    held.reading = false;
  }
  const body = h('div', { class: 'pc-body' });
  let go = null;
  const read = (id) => {
    held.reading = true;
    go(id);
  };
  const graph =
    tickets.length > 0 ? ticketGraph(ui, session, { selected: () => held.at, pick: (id) => go(id), open: read }) : null;
  const back = () => {
    held.reading = false;
    if (state.edit) {
      ui.cancel();
    } else {
      go(held.at);
    }
  };
  const page = () =>
    h(
      'div',
      { class: 'pc-page' },
      button('graph', back, { class: 'ghost pc-back' }, '← All tickets'),
      state.edit?.id === held.at && editing ? editForm(ui, session, held.at) : ticketView(ui, session, held.at),
    );
  const none =
    list(session.draft?.dropped).length > 0 ? 'Each ticket is dropped.' : 'The tickets come when no question is left.';
  const fill = () => {
    body.replaceChildren(held.reading ? page() : (graph?.el ?? h('p', { class: 'plan-note' }, none)));
  };
  const view = pane({
    groups: [
      { name: 'Tickets', rows: ticketRows(session) },
      { name: 'Map updates', rows: mapRows(ui, session) },
      { name: 'Dropped', rows: droppedRows(ui, session) },
    ],
    held,
    top: topOf(ui, session),
    main: body,
    label: 'Tickets',
    ask: asks({ ui }, 'tickets'),
    anchors: ['tickets', 'graph'],
    rest: () => restOf(session),
    says: (one) =>
      held.reading
        ? []
        : [
            h('b', {}, one.number ? `${one.number} ${one.name}` : one.name),
            h('span', {}, one.after),
            one.model ? tierBadge(null, one.model) : null,
            one.flag ? h('span', { class: 'plan-warn' }, `▲ ${one.flag}`) : null,
            one.ticket ? button('open-ticket', () => read(one.key), {}, 'Read the ticket') : null,
          ],
    show: (one) => {
      held.from = one?.ticket ? one.key : null;
      state.ticket = held.from;
      if (!one?.ticket) {
        held.reading = false;
      }
      fill();
      if (!held.reading) {
        graph?.show(held.from);
      }
    },
    open: (one) => {
      if (one.ticket) {
        read(one.key);
      }
    },
  });
  go = view.go;
  view.el.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && held.reading && !state.edit) {
        e.stopPropagation();
        back();
      }
    },
    { capture: true },
  );
  fill();
  return view.el;
}
