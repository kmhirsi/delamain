// The agents at work on the Codebase view (SPEC 5.10): the tickets in progress of the view model with their places, and
// the row under the map that lists them. The same in all lenses.
import { hashOf } from './codebase-focus.mjs';
import { h } from '../../shell/dom.mjs';

const OVER = new Set(['done', 'closed']);

/** The roles of the agents at work on `ticket`. */
function rolesOf(ticket, model) {
  const mine =
    ticket.agents ??
    (model.hive?.agents ?? []).filter((one) => one.ticket === ticket.n && (!ticket.run || one.key === ticket.run));
  return [...new Set(mine.map((one) => one.role).filter(Boolean))];
}

/**
 * The tickets in progress that changed files, by number.
 * @param {object | null} model the view model
 * @returns {Array<{ n: number, roles: string[], places: Array<{ part: string, area: string, files: string[],
 *   interface: boolean }> }>}
 */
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

/** One ticket of the row: its number, its roles and a link to each of its places. */
function workItem({ n, roles, places }) {
  return h(
    'li',
    {},
    h('span', { class: 'chip', 'data-fill': 'solid', 'data-tone': 'blue' }, `#${n}`),
    roles.length > 0 ? h('span', {}, roles.join(', ')) : null,
    ...places.map(({ part, area }) => h('a', { href: hashOf({ part, area }) }, `${part} › ${area}`)),
  );
}

/** The row **Agents at work**; hidden with no ticket in it. */
export function workRow() {
  const el = h('section', { class: 'cb-work', 'aria-label': 'Agents at work', hidden: true });
  const show = (work) => {
    el.hidden = work.length === 0;
    el.replaceChildren(h('h2', {}, 'Agents at work'), h('ul', {}, ...work.map(workItem)));
  };
  return { el, show };
}
