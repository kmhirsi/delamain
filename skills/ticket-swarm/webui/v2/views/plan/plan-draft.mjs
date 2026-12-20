import { h } from '../../shell/dom.mjs';
import { tierBadge, tierName, unitMark } from '../../shell/marks.mjs';
import { pendingModel } from './plan-model.mjs';
import { pipelineUnits, unitInBody, unitPicker } from './plan-ticket.mjs';
import { RUBRIC, TICKET_MODELS } from '../../../../runner/ladder/rubric.mjs';
import { openDecisions, unsignedLenses } from './plan-lenses.mjs';
import { createWaits, unapproved } from './plan-mockups.mjs';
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

function choice(ui, { draft, published }, ticket, { selected, status }) {
  const number = numberOf(published, ticket.id);
  const open = { type: 'button', class: 'draft-open', 'data-item': `ticket:${ticket.id}` };
  const el = row(draft.tickets, ticket, number, {
    props: { 'aria-current': selected === ticket.id ? 'true' : null },
    title: h('button', open, titleOf(ticket, number)),
    pending: published ? null : suggestion(ui, ticket, { full: false, mark: `:${ticket.id}` }),
    status,
  });
  el.addEventListener('click', () => ui.show('ticket', ticket.id));
  return el;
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

function createButton(ui, session) {
  const { draft, published } = session;
  const open = session.state !== 'done' || session.decisions.some((d) => d.status !== 'settled');
  const total = draft?.tickets.length ? draft.tickets.length + keptMapTickets(session).length : 0;
  const text = published ? 'Create the missing tickets' : `Create ${total ? count(total) : 'tickets'} on the board`;
  const waiting = createWaits(session).length > 0;
  const disabled = open || total === 0 || ui.state.publishing || waiting;
  const create = h(
    'button',
    { type: 'button', class: 'primary', 'data-item': 'create', disabled },
    ui.state.publishing ? 'Creating…' : text,
  );
  create.addEventListener('click', () => confirmCreate(ui, session));
  return create;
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

export function delegateButton(ui, { published }) {
  const ready = published?.complete && !ui.state.publishing && !ui.state.started.has(published.parent);
  const props = { type: 'button', class: published?.complete ? 'primary' : null, 'data-item': 'delegate' };
  const el = h('button', { ...props, disabled: !ready }, 'Delegate');
  el.addEventListener('click', () => ui.delegate(published.parent));
  return el;
}

function openWarnings(ui, session) {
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

function actions(ui, session) {
  const done = session.published?.complete;
  return h(
    'div',
    { class: 'plan-actions' },
    done ? null : createButton(ui, session),
    done ? null : withoutButton(ui, session),
    delegateButton(ui, session),
    done ? h('a', { href: '#map' }, 'Open the Map') : null,
    ...openWarnings(ui, session),
  );
}

function waitLine(session) {
  const waits = session.published || !session.draft?.tickets.length ? [] : createWaits(session);
  return waits.length > 0
    ? h(
        'p',
        { class: 'plan-note draft-waits', 'data-item': 'create-waits' },
        h('b', {}, 'Create waits for '),
        `${waits.join(', ')}.`,
      )
    : null;
}

export function partial({ published }) {
  if (!published || published.complete) {
    return null;
  }
  const numbers = [published.parent, ...published.created.map((c) => c.number)].map((n) => `#${n}`);
  return h('p', { class: 'plan-note', role: 'status' }, `Created so far: ${numbers.join(', ')}.`);
}

function droppedList(ui, { draft, published }) {
  const gone = draft?.dropped ?? [];
  if (gone.length === 0 || published) {
    return null;
  }
  const items = gone.map((t) => {
    const undo = h('button', { type: 'button', 'data-item': `undo:${t.id}`, disabled: ui.state.saving }, 'Undo');
    undo.addEventListener('click', () => void ui.change({ ticket: t.id, undo: true }));
    return h('li', { 'data-dropped': t.id }, h('s', {}, t.title), undo);
  });
  return h('div', {}, h('h3', { class: 'plan-note' }, 'Dropped'), h('ul', { class: 'draft-list' }, ...items));
}

export function mapList(ui, { draft, published, mapTickets }) {
  if (!draft?.tickets.length || !mapTickets?.length) {
    return null;
  }
  const items = mapTickets.map((t) => {
    const number = numberOf(published, t.id);
    if (published && !number) {
      return null;
    }
    const props = { type: 'button', 'data-item': `map:${t.id}`, disabled: ui.state.saving };
    const toggle = published ? null : h('button', props, t.dropped ? 'Keep' : 'Drop');
    toggle?.addEventListener('click', () => void ui.mapTicket(t.id, !t.dropped));
    return h(
      'li',
      { 'data-map': t.id, 'data-dropped': t.dropped ? 'true' : null },
      h('b', {}, t.dropped ? h('s', {}, t.title) : titleOf(t, number)),
      tierBadge(null, t.model, { mini: true }),
      h('small', {}, t.dropped ? 'dropped: Create leaves it out' : 'Blocked by: every feature ticket'),
      toggle,
    );
  });
  if (!items.some(Boolean)) {
    return null;
  }
  return h(
    'div',
    { class: 'draft-maps', 'data-item': 'map-tickets' },
    h('h3', { class: 'plan-note' }, 'Map updates'),
    h('ul', { class: 'draft-list' }, ...items),
  );
}

const parentRow = ({ draft, published }, status) =>
  h(
    'li',
    { 'data-item': 'parent' },
    h('b', {}, `#${published.parent} ${draft.title}`),
    h('small', {}, 'Parent'),
    status ? h('small', { class: 'draft-status' }, status) : null,
  );

function listOf(ui, session, { selected, status, first, graphed }) {
  if (graphed) {
    return null;
  }
  const items = session.draft.tickets.map((t) => choice(ui, session, t, { selected, status }));
  return h('ul', { class: 'draft-list' }, first, ...items);
}

export function preview(ui, session, selected = null, graphed = false) {
  const { draft, estimate, published } = session;
  const done = Boolean(published?.complete);
  const started = done && ui.state.started.has(published.parent);
  const status = done && !started ? 'Todo' : null;
  const none = draft?.dropped?.length ? 'Each ticket is dropped.' : 'The tickets come when no question is left.';
  const empty = h('p', { class: 'empty plan-note', 'data-size': 'line' }, none);
  const first = done ? parentRow(session, status) : null;
  const note = started ? 'The swarm start is sent.' : 'On the board. The swarm has not started.';
  return h(
    'div',
    { class: 'plan-tickets' },
    h('h2', {}, done ? 'On the board' : 'Ticket preview'),
    done ? h('p', { class: 'plan-note', role: 'status' }, note) : null,
    draft?.tickets.length ? listOf(ui, session, { selected, status, first, graphed }) : empty,
    draft?.tickets.length ? estimateLine(estimate ?? null) : null,
    ui.state.note ? h('p', { class: 'plan-note', role: 'status' }, ui.state.note) : null,
    mapList(ui, session),
    droppedList(ui, session),
    ui.state.publishing ? null : partial(session),
    waitLine(session),
    actions(ui, session),
  );
}

function quickConfirm(ui) {
  const { title, body, model, unit } = ui.state.quick;
  const lines = (ui.state.quickWarnings ?? []).map((w) =>
    h('p', { class: 'banner draft-warn', 'data-size': 'line' }, w.text),
  );
  ask(
    'Create this ticket?',
    [
      h('p', {}, h('b', {}, title)),
      h('p', { class: 'draft-text' }, body),
      h('p', {}, `Planned model: ${tierName(model)}`),
      unit ? h('p', {}, `Unit: ${unit}`) : null,
      ...lines,
    ],
    { label: 'Create ticket', submit: () => void ui.quick() },
  );
}

const quickWarned = (warnings) =>
  warnings.length > 0
    ? h(
        'ul',
        { class: 'quick-warnings', 'aria-label': 'Warnings' },
        ...warnings.map((w) => h('li', { class: 'banner draft-warn', 'data-size': 'line' }, w.text)),
      )
    : null;

function bound({ quick }, name, control) {
  control.value = quick[name];
  control.addEventListener('input', () => {
    quick[name] = control.value;
  });
  return control;
}

function markPending(select, { pending }) {
  select.dataset.pending = pending ? 'true' : 'false';
  select.setAttribute('aria-busy', String(pending));
}

export function quickForm(ui) {
  const { state } = ui;
  const title = h('input', { id: 'quick-title', 'data-item': 'quick-title', maxlength: 250, required: true });
  const text = h('textarea', { id: 'quick-body', 'data-item': 'quick-body', rows: 5, maxlength: 20_000 });
  const model = h(
    'select',
    { id: 'quick-model', 'data-item': 'quick-model' },
    ...TICKET_MODELS.map((m) => h('option', { value: m }, tierName(m))),
  );
  title.addEventListener('input', () => ui.warnQuick());
  text.addEventListener('input', () => ui.warnQuick());
  model.addEventListener('change', () => {
    state.modelState = pendingModel(state.modelState, model.value);
    state.modelError = '';
    markPending(model, state.modelState);
    ui.warnQuick();
  });
  markPending(model, state.modelState);
  const fields = h(
    'div',
    { class: 'quick-fields' },
    h('label', { for: 'quick-title' }, 'Title'),
    bound(state, 'title', title),
    h('label', { for: 'quick-body' }, 'Text'),
    bound(state, 'body', text),
    quickWarned(state.quickWarnings ?? []),
    h('label', { for: 'quick-model' }, 'Planned model'),
    bound(state, 'model', model),
    state.modelError ? h('p', { class: 'edit-error', role: 'alert' }, state.modelError) : null,
    unitPicker(pipelineUnits(ui.redraw), state.quick.unit, { item: 'quick-unit' }, (unit) => {
      state.quick.unit = unit;
      ui.warnQuick();
    }),
    h(
      'button',
      { type: 'submit', class: 'primary', 'data-item': 'quick', disabled: state.publishing },
      'Create ticket',
    ),
  );
  const rubric = h(
    'dl',
    { class: 'rubric', 'aria-label': 'Which planned model' },
    ...RUBRIC.flatMap(([name, when]) => [h('dt', {}, tierName(name)), h('dd', {}, when)]),
  );
  const form = h('form', { class: 'plan-quick' }, fields, rubric);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (state.quick.title.trim() && !state.publishing) {
      quickConfirm(ui);
    }
  });
  const made = state.quickMade ? h('p', { class: 'plan-note', role: 'status' }, state.quickMade) : null;
  return h('section', { class: 'plan-quick-box', 'aria-label': 'Write one ticket' }, form, made);
}
