import { h } from '../../shell/dom.mjs';
import { tierBadge, unitMark } from '../../shell/marks.mjs';
import { unitInBody } from './plan-ticket.mjs';
import { openDecisions, unsignedLenses } from './plan-lenses.mjs';
import { unapproved } from './plan-mockups.mjs';
import { markdown } from '../inspector/ticket-markdown.mjs';
import { ask } from '../inspector/ticket-actions.mjs';

const count = (n) => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;

function blockers(tickets, ticket) {
  const names = ticket.blockedBy.map((id) => tickets.find((t) => t.id === id)?.title ?? id);
  return names.length > 0 ? h('small', {}, `Blocked by: ${names.join(', ')}`) : null;
}

const warned = (ticket) =>
  (ticket.warnings ?? []).map((w) => h('small', { class: 'banner draft-warn', 'data-size': 'line' }, w.text));

export function editNote(ticket) {
  if (ticket.marks?.includes('edited')) {
    return 'edited by you';
  }
  return ticket.marks?.includes('rewritten') ? 'rewritten by the planner' : null;
}

export const rewriteLine = ({ suggestion: found }) => {
  const more = (found.added ?? []).length;
  return more > 0 ? `The planner rewrote this ticket and adds ${count(more)}.` : 'The planner rewrote this ticket.';
};

export function suggestion(ui, ticket, { full = true, mark = '' } = {}) {
  if (!ticket.suggestion) {
    return null;
  }
  const button = (text, verb) => {
    const props = { type: 'button', 'data-item': `${verb}${mark}`, disabled: ui.state.saving };
    const el = h('button', props, text);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      void ui.change({ ticket: ticket.id, [verb]: true });
    });
    return el;
  };
  const next = ticket.suggestion.ticket;
  const added = ticket.suggestion.added ?? [];
  const more =
    added.length > 0 ? `Keep also adds ${count(added.length)}: ${added.map((t) => t.title).join(', ')}` : null;
  const acts = h('div', { class: 'plan-actions' }, button('Keep', 'keep'), button('Discard', 'discard'));
  if (full) {
    return h(
      'div',
      { class: 'draft-suggestion' },
      h('p', { class: 'banner', 'data-size': 'line', 'data-item': `adds${mark}` }, rewriteLine(ticket), acts),
      h('h3', {}, next.title),
      markdown(next.body),
      ...added.flatMap((t) => [
        h('h3', {}, h('span', { class: 'chip', 'data-tone': 'green' }, 'new'), ' ', t.title),
        markdown(t.body),
      ]),
    );
  }
  return h(
    'div',
    { class: 'draft-suggestion' },
    h('small', {}, 'suggested rewrite'),
    more ? h('p', { class: 'draft-adds', 'data-item': `adds${mark}` }, more) : null,
    acts,
  );
}

const titleOf = (ticket, number) => (number ? `#${number} ${ticket.title}` : ticket.title);

function row(tickets, ticket, number, { props = {}, title = titleOf(ticket, number), pending, status } = {}) {
  return h(
    'li',
    { 'data-ticket': ticket.id, ...props },
    h('b', {}, title),
    tierBadge(null, ticket.model, { mini: true }),
    unitMark(ticket.unit ?? unitInBody(ticket.body)),
    status ? h('small', { class: 'draft-status' }, status) : null,
    ticket.why ? h('small', {}, ticket.why) : null,
    editNote(ticket) ? h('small', { class: 'draft-edited' }, editNote(ticket)) : null,
    ticket.marks?.includes('rewriting') ? h('small', { class: 'draft-rewriting' }, 'rewriting') : null,
    pending ?? (ticket.suggestion ? h('small', { class: 'draft-suggestion' }, 'suggested rewrite') : null),
    blockers(tickets, ticket),
    ...warned(ticket),
  );
}

export function estimateLine(estimate) {
  const text = estimate
    ? `Estimate: $${estimate.costUsd.toFixed(2)} and ${estimate.rounds.toFixed(1)} rounds, from similar tickets.`
    : 'Estimate: no data.';
  return h('p', { class: 'plan-note', 'data-item': 'estimate' }, text);
}

export const numberOf = (published, id) => published?.created.find((c) => c.draftId === id)?.number;

export const keptMapTickets = (session) =>
  (session.mapTickets ?? []).filter((t) => !t.dropped).map(({ dropped: _dropped, ...t }) => t);

function rows(session) {
  const { draft, published } = session;
  const tickets = [...draft.tickets, ...keptMapTickets(session)];
  return tickets.map((t) => row(tickets, t, numberOf(published, t.id)));
}

export function confirmCreate(ui, session, withoutMockups = false) {
  const { draft, published } = session;
  const parent = published?.parent ? `#${published.parent} ` : '';
  const note = published
    ? 'The tickets with a number are on the board: only the missing parts are made.'
    : 'This makes a parent issue and these sub-issues.';
  ask(
    'Create on the board?',
    [
      h('p', {}, `${note} It does not start the swarm.`),
      h('p', {}, h('b', {}, `Parent: ${parent}${draft.title}`)),
      h('ul', { class: 'draft-list' }, ...rows(session)),
    ],
    {
      label: 'Create on the board',
      submit: () => void ui.publish(session.id, false, withoutMockups),
      also: { label: 'Publish and delegate', submit: () => void ui.publish(session.id, true, withoutMockups) },
    },
  );
}

export function withoutButton(ui, session) {
  const waiting = unapproved(session).length > 0 || unsignedLenses(session).includes('ui');
  if (session.published || (session.screens ?? []).length === 0 || !waiting) {
    return null;
  }
  const total = session.draft?.tickets.length ?? 0;
  const open = session.state !== 'done' || session.decisions.some((d) => d.status !== 'settled');
  const lean = unsignedLenses({ ...session, screens: [] }).length > 0 || openDecisions(session).length > 0;
  const el = h(
    'button',
    {
      type: 'button',
      'data-item': 'create-without-mockups',
      disabled: open || total === 0 || ui.state.publishing || lean,
      title: lean ? 'Sign off Story and Code first: every plan keeps its contract.' : null,
    },
    'Create without mockups',
  );
  el.addEventListener('click', () => confirmCreate(ui, session, true));
  return el;
}

export function openWarnings(ui, session) {
  const { draft, published } = session;
  const total = (draft?.tickets ?? []).reduce((n, t) => n + (t.warnings?.length ?? 0), 0);
  if (total === 0) {
    return [];
  }
  const text = `${total} open ${total === 1 ? 'warning' : 'warnings'}`;
  const shown = h('span', { class: 'banner draft-warn', 'data-size': 'line', 'data-item': 'warning-count' }, text);
  if (published) {
    return [shown];
  }
  const off = ui.state.sending || session.state === 'thinking';
  const all = h('button', { type: 'button', 'data-item': 'fix-all', disabled: off }, 'Fix all');
  all.addEventListener('click', () => void ui.fix(null));
  return [shown, all];
}

export function partial({ published }) {
  if (!published || published.complete) {
    return null;
  }
  const numbers = [published.parent, ...published.created.map((c) => c.number)].map((n) => `#${n}`);
  return h('p', { class: 'plan-note', role: 'status' }, `Created so far: ${numbers.join(', ')}.`);
}
