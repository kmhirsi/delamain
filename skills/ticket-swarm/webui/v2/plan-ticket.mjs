// One draft ticket in the middle column of the Plan view (SPEC 5.5): its whole text, and under it the spec sections
// and the decisions it comes from. `ui` holds the state of the view and its actions.
import { h } from './dom.mjs';
import { fenced, markdown } from './ticket-markdown.mjs';
import { tierBadge } from './marks.mjs';
import { numberOf, suggestion } from './plan-draft.mjs';

/** `#12` for a ticket on the board, else its place in the draft: `Ticket 2`. */
function nameOf({ draft, published }, ticket) {
  const number = numberOf(published, ticket.id);
  return number ? `#${number}` : `Ticket ${draft.tickets.indexOf(ticket) + 1}`;
}

/** The toggle of the middle column: the design tree, or draft ticket `ticketId`. `shown` is `tree` or `ticket`. */
export function switcher(ui, session, ticketId, shown) {
  const ticket = session.draft.tickets.find((t) => t.id === ticketId);
  const side = (view, text) => {
    const props = { type: 'button', 'data-item': `middle:${view}`, 'aria-pressed': String(shown === view) };
    const el = h('button', props, text);
    el.addEventListener('click', () => ui.show(view, ticketId));
    return el;
  };
  return h(
    'div',
    { class: 'plan-toggle', role: 'group', 'aria-label': 'Middle column' },
    side('tree', 'Design tree'),
    side('ticket', `${nameOf(session, ticket)}: ${ticket.title}`),
  );
}

const headingOf = (line) => /^\s{0,3}(?<marks>#{1,6})\s+(?<text>.*?)[\s#]*$/u.exec(line)?.groups;
const plain = (title) =>
  title
    .replace(/^\s*#+/u, '')
    .trim()
    .toLowerCase();

/** The text under the heading `name` of `body`, up to the next heading of its level; null with no such heading. */
function sectionOf(body, name) {
  const lines = fenced(body);
  const headings = lines.map(({ line, code }) => (code ? undefined : headingOf(line)));
  const start = headings.findIndex((found) => found && plain(found.text) === plain(name));
  if (start === -1) {
    return null;
  }
  const level = headings[start].marks.length;
  const end = headings.findIndex((found, i) => i > start && found && found.marks.length <= level);
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .map(({ line }) => line)
    .join('\n');
}

function specSection(body, name) {
  const text = sectionOf(body, name);
  return h(
    'div',
    { class: 'plan-from-item', 'data-section': name },
    h('b', {}, name.replace(/^\s*#+\s*/u, '')),
    text === null ? h('p', { class: 'plan-note' }, 'The spec has no such section.') : markdown(text),
  );
}

function decision(decisions, id) {
  const found = decisions.find((d) => d.id === id);
  return h(
    'div',
    { class: 'plan-from-item', 'data-decision': id },
    h('b', {}, found?.question ?? id),
    h('p', {}, found?.answer ?? 'No answer.'),
  );
}

/** "From the spec": empty for a ticket with no `from`. */
function sources({ draft, decisions }, { from }) {
  return h(
    'section',
    { class: 'plan-from', 'aria-label': 'From the spec' },
    h('h3', {}, 'From the spec'),
    ...(from?.sections ?? []).map((name) => specSection(draft.body, name)),
    ...(from?.decisions ?? []).map((id) => decision(decisions, id)),
  );
}

/** `Blocked by: A, B` or `Blocks: C`, by the titles; nothing for none. */
function links(label, tickets) {
  const names = tickets.map((t) => t.title);
  return names.length > 0 ? h('p', { class: 'plan-note' }, `${label}: ${names.join(', ')}`) : null;
}

/** The note of an edit that took out what the spec or a decision says; nothing for none. */
export function specNote({ againstSpec = [] }) {
  if (againstSpec.length === 0) {
    return null;
  }
  const said = againstSpec.map((text) => `"${text}"`).join(', ');
  const text = `Your edit goes against the spec, which says ${said}. The spec is not changed.`;
  return h('p', { class: 'draft-warn', role: 'note' }, text);
}

/** Edit and Drop. */
function actions(ui, ticket) {
  const button = (text, mark, click) => {
    const el = h('button', { type: 'button', 'data-item': mark, disabled: ui.state.saving }, text);
    el.addEventListener('click', click);
    return el;
  };
  return h(
    'div',
    { class: 'plan-actions' },
    button('Edit', 'edit', () => ui.edit(ticket.id)),
    button('Drop', 'drop', () => void ui.change({ ticket: ticket.id, drop: true })),
  );
}

function warnButton(text, mark, off, click) {
  const el = h('button', { type: 'button', 'data-item': mark, disabled: off }, text);
  el.addEventListener('click', click);
  return el;
}

/** The warnings of a ticket, with Fix and "Write it myself"; nothing for none. */
function warningBox(ui, session, ticket) {
  const list = ticket.warnings ?? [];
  if (list.length === 0) {
    return [];
  }
  const lines = list.map((w) => h('p', { class: 'draft-warn' }, w.text));
  if (session.published) {
    return lines;
  }
  const busy = ui.state.sending || session.state === 'thinking';
  return [
    ...lines,
    h(
      'div',
      { class: 'plan-actions' },
      warnButton('Fix', 'fix', busy, () => void ui.fix(ticket.id)),
      warnButton('Write it myself', 'write', ui.state.saving, () => ui.edit(ticket.id, 'Test seam')),
    ),
  ];
}

/** The element of the middle column for draft ticket `ticketId` of `session`. */
export function ticketView(ui, session, ticketId) {
  const { tickets } = session.draft;
  const ticket = tickets.find((t) => t.id === ticketId);
  const blockers = ticket.blockedBy.map((id) => tickets.find((t) => t.id === id) ?? { title: id });
  const blocked = tickets.filter((t) => t.blockedBy.includes(ticket.id));
  const number = numberOf(session.published, ticket.id);
  const title = number ? `#${number} ${ticket.title}` : ticket.title;
  return h(
    'section',
    { class: 'plan-ticket', 'aria-label': 'Draft ticket' },
    switcher(ui, session, ticketId, 'ticket'),
    h(
      'article',
      { 'data-ticket': ticket.id },
      h('header', {}, h('h2', {}, title), tierBadge(null, ticket.model)),
      ticket.marks?.includes('edited') ? h('p', { class: 'plan-note' }, 'edited by you') : null,
      session.published ? null : actions(ui, ticket),
      specNote(ticket),
      links('Blocked by', blockers),
      links('Blocks', blocked),
      ...warningBox(ui, session, ticket),
      session.published ? null : suggestion(ui, ticket),
      markdown(ticket.body),
    ),
    sources(session, ticket),
  );
}
