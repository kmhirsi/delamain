import { h } from '../../shell/dom.mjs';
import { fenced, markdown } from '../inspector/ticket-markdown.mjs';
import { tierBadge } from '../../shell/marks.mjs';
import { numberOf, suggestion } from './plan-draft.mjs';

const UNITS_MS = 10_000;
const unitCache = { list: [], at: 0 };

async function readUnits(redraw) {
  let list;
  try {
    const response = await fetch('/pipeline/units');
    list = response.ok ? await response.json() : null;
  } catch {
    list = null;
  }
  if (list && JSON.stringify(list) !== JSON.stringify(unitCache.list)) {
    unitCache.list = list;
    redraw();
  }
}

export function pipelineUnits(redraw) {
  if (Date.now() - unitCache.at >= UNITS_MS) {
    unitCache.at = Date.now();
    void readUnits(redraw);
  }
  return unitCache.list;
}

export const unitInBody = (body) => /^unit:[ \t]*(?<name>\S+)/imu.exec(body ?? '')?.groups.name ?? '';

export function unitSelect(units, current) {
  const chosen = current ?? '';
  const known = chosen === '' || units.some((u) => u.name === chosen);
  const list = known ? units : [...units, { name: chosen }];
  const select = h(
    'select',
    { 'aria-label': 'Unit' },
    h('option', { value: '' }, 'Default'),
    ...list.map((u) => h('option', { value: u.name, title: u.about ?? null }, u.name)),
  );
  select.value = chosen;
  const hint = () => {
    select.title = list.find((u) => u.name === select.value)?.about ?? '';
  };
  hint();
  select.addEventListener('change', hint);
  return select;
}

export function unitPicker(list, current, mark, change) {
  const select = unitSelect(list, current);
  Object.assign(select.dataset, mark);
  const about = h('small', { class: 'unit-about' }, select.title);
  select.addEventListener('change', () => {
    about.textContent = select.title;
    change(select.value);
  });
  return h('div', { class: 'unit-picker' }, h('label', {}, h('span', {}, 'Unit'), select), about);
}

function draftUnit(ui, ticket) {
  const current = ticket.unit ?? unitInBody(ticket.body);
  const save = (unit) => {
    const body =
      !unit && unitInBody(ticket.body) ? { body: ticket.body.replaceAll(/^unit:[ \t]*\S.*\n?/gimu, '') } : {};
    void ui.change({ ticket: ticket.id, edit: { unit, ...body } });
  };
  const picker = unitPicker(pipelineUnits(ui.redraw), current, { item: 'unit' }, save);
  picker.querySelector('select').disabled = ui.state.saving;
  return picker;
}

function nameOf({ draft, published }, ticket) {
  const number = numberOf(published, ticket.id);
  return number ? `#${number}` : `Ticket ${draft.tickets.indexOf(ticket) + 1}`;
}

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
    { class: 'seg', role: 'group', 'aria-label': 'Middle column' },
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
    text === null
      ? h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'The spec has no such section.')
      : markdown(text),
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

function sources({ draft, decisions }, { from }) {
  return h(
    'section',
    { class: 'plan-from', 'aria-label': 'From the spec' },
    h('h3', {}, 'From the spec'),
    ...(from?.sections ?? []).map((name) => specSection(draft.body, name)),
    ...(from?.decisions ?? []).map((id) => decision(decisions, id)),
  );
}

function links(label, tickets) {
  const names = tickets.map((t) => t.title);
  return names.length > 0 ? h('p', { class: 'plan-note' }, `${label}: ${names.join(', ')}`) : null;
}

export function specNote({ againstSpec = [] }) {
  if (againstSpec.length === 0) {
    return null;
  }
  const said = againstSpec.map((text) => `"${text}"`).join(', ');
  const text = `Your edit goes against the spec, which says ${said}. The spec is not changed.`;
  return h('p', { class: 'banner draft-warn', role: 'note' }, text);
}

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

function warningBox(ui, session, ticket) {
  const list = ticket.warnings ?? [];
  if (list.length === 0) {
    return [];
  }
  const lines = list.map((w) => h('p', { class: 'banner draft-warn', 'data-size': 'line' }, w.text));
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
      session.published ? null : draftUnit(ui, ticket),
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
