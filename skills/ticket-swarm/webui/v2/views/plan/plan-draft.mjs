// The tickets of the Plan view (SPEC 5.5): the preview of the draft with its create button, and the quick ticket
// form. Each tracker write comes after a dialog that shows what it makes.
import { h } from '../../shell/dom.mjs';
import { tierBadge, tierName, unitMark } from '../../shell/marks.mjs';
import { pendingModel } from './plan-model.mjs';
import { pipelineUnits, unitInBody, unitPicker } from './plan-ticket.mjs';
import { RUBRIC, TICKET_MODELS } from '../../../../runner/ladder/rubric.mjs';
import { openDecisions, unsignedLenses } from './plan-lenses.mjs';
import { unapproved } from './plan-mockups.mjs';
import { ask } from '../inspector/ticket-actions.mjs';

const count = (n) => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;

/** `Blocked by A, B`, by the titles of the blockers; nothing for none. */
function blockers(tickets, ticket) {
  const names = ticket.blockedBy.map((id) => tickets.find((t) => t.id === id)?.title ?? id);
  return names.length > 0 ? h('small', {}, `Blocked by: ${names.join(', ')}`) : null;
}

/** The warnings of a draft ticket, each in amber; nothing for none. */
const warned = (ticket) =>
  (ticket.warnings ?? []).map((w) => h('small', { class: 'banner draft-warn', 'data-size': 'line' }, w.text));

/**
 * The pending suggestion of a ticket with Keep and Discard; nothing for none. `full` also shows the suggested text.
 * `mark` keeps the `data-item` of the preview row apart from the one of the ticket view.
 */
export function suggestion(ui, ticket, { full = true, mark = '' } = {}) {
  if (!ticket.suggestion) {
    return null;
  }
  const button = (text, verb) => {
    const props = { type: 'button', 'data-item': `${verb}${mark}`, disabled: ui.state.saving };
    const el = h('button', props, text);
    el.addEventListener('click', (e) => {
      // A click in a preview row must not also select the row.
      e.stopPropagation();
      void ui.change({ ticket: ticket.id, [verb]: true });
    });
    return el;
  };
  const next = ticket.suggestion.ticket;
  return h(
    'div',
    { class: 'draft-suggestion' },
    h('small', {}, 'suggested rewrite'),
    full ? h('p', {}, h('b', {}, next.title)) : null,
    full ? h('p', { class: 'draft-text' }, next.body) : null,
    h('div', { class: 'plan-actions' }, button('Keep', 'keep'), button('Discard', 'discard')),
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
    ticket.marks?.includes('edited') ? h('small', { class: 'draft-edited' }, 'edited by you') : null,
    ticket.marks?.includes('rewriting') ? h('small', { class: 'draft-rewriting' }, 'rewriting') : null,
    pending ?? (ticket.suggestion ? h('small', { class: 'draft-suggestion' }, 'suggested rewrite') : null),
    blockers(tickets, ticket),
    ...warned(ticket),
  );
}

/** The estimate of the draft from similar past tickets: its cost and rounds, or no data. */
function estimateLine(estimate) {
  const text = estimate
    ? `Estimate: $${estimate.costUsd.toFixed(2)} and ${estimate.rounds.toFixed(1)} rounds, from similar tickets.`
    : 'Estimate: no data.';
  return h('p', { class: 'plan-note', 'data-item': 'estimate' }, text);
}

/** The issue number of draft ticket `id` once it is on the board; else undefined. */
export const numberOf = (published, id) => published?.created.find((c) => c.draftId === id)?.number;

/** The map tickets of the session that Create makes: the ones the owner kept, without `dropped`. */
export const keptMapTickets = (session) =>
  (session.mapTickets ?? []).filter((t) => !t.dropped).map(({ dropped: _dropped, ...t }) => t);

/** The rows of the Create dialog: the tickets of the draft, then the kept map tickets. */
function rows(session) {
  const { draft, published } = session;
  const tickets = [...draft.tickets, ...keptMapTickets(session)];
  return tickets.map((t) => row(tickets, t, numberOf(published, t.id)));
}

/**
 * A row of the preview: a click on it shows its ticket in the middle column. The title is a button, so that the
 * keyboard reaches the row and the row stays a list item.
 */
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

/** The dialog that lists the issues to make; it publishes, or publishes and then opens the Delegate dialog. */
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
  const waiting = unapproved(session).length > 0 || unsignedLenses(session).length > 0;
  const disabled = open || total === 0 || ui.state.publishing || waiting;
  const create = h(
    'button',
    { type: 'button', class: 'primary', 'data-item': 'create', disabled },
    ui.state.publishing ? 'Creating…' : text,
  );
  create.addEventListener('click', () => confirmCreate(ui, session));
  return create;
}

/**
 * Create without mockups: shown for a plan with screens while a mockup is not approved or the UI lens is not signed
 * off; the tickets get no mockup and no check. It drops the UI lens only: the lean contract, Story and Code signed
 * off and every decision chosen, still holds.
 */
function withoutButton(ui, session) {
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

/** Delegate: off until the draft is fully on the board, and after this page started it. */
function delegateButton(ui, { published }) {
  const ready = published?.complete && !ui.state.publishing && !ui.state.started.has(published.parent);
  const props = { type: 'button', class: published?.complete ? 'primary' : null, 'data-item': 'delegate' };
  const el = h('button', { ...props, disabled: !ready }, 'Delegate');
  el.addEventListener('click', () => ui.delegate(published.parent));
  return el;
}

/** The number of open warnings; nothing for none. Fix all comes with it while the draft may change. */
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

/**
 * Create beside Delegate; once the draft is on the board, Delegate beside the Map link. A warning never blocks
 * a button.
 */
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

/** What an earlier try made, when it stopped part way. */
function partial({ published }) {
  if (!published || published.complete) {
    return null;
  }
  const numbers = [published.parent, ...published.created.map((c) => c.number)].map((n) => `#${n}`);
  return h('p', { class: 'plan-note', role: 'status' }, `Created so far: ${numbers.join(', ')}.`);
}

/** The dropped tickets, each with its Undo. */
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

/**
 * The map-update tickets (SPEC 5.12): one per map of the app the feature makes stale, each blocked by every feature
 * ticket. Before Create each has Drop, or Keep once dropped; after, its number when it was made. Nothing for none.
 */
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

/** The parent of a published draft, as the first line of its list. */
const parentRow = ({ draft, published }, status) =>
  h(
    'li',
    { 'data-item': 'parent' },
    h('b', {}, `#${published.parent} ${draft.title}`),
    h('small', {}, 'Parent'),
    status ? h('small', { class: 'draft-status' }, status) : null,
  );

/**
 * The ticket preview below the spec outline; `selected` is the id of the selected ticket, or null. Once the draft is
 * fully on the board it lists the parent and its tickets, in Todo until the swarm starts.
 */
export function preview(ui, session, selected = null) {
  const { draft, estimate, published } = session;
  const done = Boolean(published?.complete);
  const started = done && ui.state.started.has(published.parent);
  const status = done && !started ? 'Todo' : null;
  const none = draft?.dropped?.length ? 'Each ticket is dropped.' : 'The tickets come when no question is left.';
  const empty = h('p', { class: 'empty plan-note', 'data-size': 'line' }, none);
  const items = (draft?.tickets ?? []).map((t) => choice(ui, session, t, { selected, status }));
  const first = done ? parentRow(session, status) : null;
  const note = started ? 'The swarm start is sent.' : 'On the board. The swarm has not started.';
  return h(
    'div',
    { class: 'plan-tickets' },
    h('h2', {}, done ? 'On the board' : 'Ticket preview'),
    done ? h('p', { class: 'plan-note', role: 'status' }, note) : null,
    draft?.tickets.length ? h('ul', { class: 'draft-list' }, first, ...items) : empty,
    draft?.tickets.length ? estimateLine(estimate ?? null) : null,
    ui.state.note ? h('p', { class: 'plan-note', role: 'status' }, ui.state.note) : null,
    mapList(ui, session),
    droppedList(ui, session),
    ui.state.publishing ? null : partial(session),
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

/** The warnings of the quick ticket under its text, each in amber; nothing for none. */
const quickWarned = (warnings) =>
  warnings.length > 0
    ? h(
        'ul',
        { class: 'quick-warnings', 'aria-label': 'Warnings' },
        ...warnings.map((w) => h('li', { class: 'banner draft-warn', 'data-size': 'line' }, w.text)),
      )
    : null;

/** A control that keeps its value in `state.quick`. */
function bound({ quick }, name, control) {
  control.value = quick[name];
  control.addEventListener('input', () => {
    quick[name] = control.value;
  });
  return control;
}

/** Marks the select as waiting for its confirmation. */
function markPending(select, { pending }) {
  select.dataset.pending = pending ? 'true' : 'false';
  select.setAttribute('aria-busy', String(pending));
}

/** One form: title, text and planned model, with the rubric beside it. */
export function quickForm(ui) {
  const { state } = ui;
  const title = h('input', { id: 'quick-title', 'data-item': 'quick-title', maxlength: 250, required: true });
  const text = h('textarea', { id: 'quick-body', 'data-item': 'quick-body', rows: 5, maxlength: 20_000 });
  const model = h(
    'select',
    { id: 'quick-model', 'data-item': 'quick-model' },
    ...TICKET_MODELS.map((m) => h('option', { value: m }, tierName(m))),
  );
  // Typing asks the warnings again, once it stops; the warnings never block the ticket.
  title.addEventListener('input', () => ui.warnQuick());
  text.addEventListener('input', () => ui.warnQuick());
  model.addEventListener('change', () => {
    // The choice stays and shows as pending until the reply of the warnings confirms it.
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
  return h('section', { class: 'plan-saved' }, h('h2', {}, 'Quick ticket'), form, made);
}
