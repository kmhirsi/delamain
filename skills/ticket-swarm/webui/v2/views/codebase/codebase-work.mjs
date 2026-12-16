import { hashOf } from './codebase-focus.mjs';
import { h } from '../../shell/dom.mjs';

const OVER = new Set(['done', 'closed']);

function rolesOf(ticket, model) {
  const mine =
    ticket.agents ??
    (model.hive?.agents ?? []).filter((one) => one.ticket === ticket.n && (!ticket.run || one.key === ticket.run));
  return [...new Set(mine.map((one) => one.role).filter(Boolean))];
}

export function workOf(model) {
  const tickets = [
    ...(model?.tickets ?? []),
    ...(model?.features ?? []).flatMap((feature) => feature.tickets ?? []),
    ...(model?.loose ?? []),
    ...(model?.run?.tickets ?? []),
  ];
  const found = new Map();
  for (const ticket of tickets) {
    if (ticket.places?.length > 0 && !OVER.has(ticket.phase) && !found.has(ticket.n)) {
      found.set(ticket.n, { n: ticket.n, roles: rolesOf(ticket, model), places: ticket.places });
    }
  }
  return [...found.values()].toSorted((a, b) => a.n - b.n);
}

function workItem({ n, roles, places }) {
  return h(
    'li',
    {},
    h('span', { class: 'chip', 'data-fill': 'solid', 'data-tone': 'blue' }, `#${n}`),
    roles.length > 0 ? h('span', {}, roles.join(', ')) : null,
    ...places.map(({ part, area }) => h('a', { href: hashOf({ part, area }) }, `${part} › ${area}`)),
  );
}

export function workRow() {
  const el = h('section', { class: 'cb-work', 'aria-label': 'Agents at work', hidden: true });
  const show = (work) => {
    el.hidden = work.length === 0;
    el.replaceChildren(h('h2', {}, 'Agents at work'), h('ul', {}, ...work.map(workItem)));
  };
  return { el, show };
}
