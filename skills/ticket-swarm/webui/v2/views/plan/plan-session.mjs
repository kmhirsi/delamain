// One plan session of the Plan view (SPEC 5.5): the rounds as question cards, the answer box and the spec
// outline. `ui` holds the state of the view and its actions.
import { h, icon } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { unsignedLenses } from './plan-lenses.mjs';
import { unapproved } from './plan-mockups.mjs';

export const asking = (session) => session.decisions.filter((d) => d.status === 'asking' && !d.lookup);

/** `Q1`, `Q2`, …: the questions in the order of the session. */
export const label = (session, d) => `Q${session.decisions.filter((x) => !x.lookup).indexOf(d) + 1}`;

/**
 * The answer of a question as the owner reads it: a list of screens (the answer of the Screens question, kept as JSON)
 * is their titles, any other answer its text.
 */
export function answerText(answer) {
  if (typeof answer !== 'string' || !answer.trim().startsWith('[')) {
    return answer === undefined || answer === null ? '' : String(answer);
  }
  try {
    const items = JSON.parse(answer);
    const names = Array.isArray(items) ? items.map((one) => one?.title ?? one?.id ?? null) : [];
    return names.length > 0 && names.every((name) => typeof name === 'string') ? names.join(', ') : answer;
  } catch {
    return answer;
  }
}

export const titleOf = ({ idea, issue }) => (idea ? idea.split('\n', 1)[0] : `Issue #${issue}`);

const acceptAnswers = (list) => Object.fromEntries(list.map((d) => [d.id, d.recommended]));

/** True while Claude writes the next round. */
export const thinking = (session) => session.state === 'thinking';

export const writing = (text) =>
  h('div', { class: 'writing' }, orb({ role: 'orchestrator', model: 'tier3', size: 96 }), h('p', {}, text));

function button(text, mark, { kind = null, off = false, click, extra = {} }) {
  const el = h('button', { type: 'button', class: kind, 'data-item': mark, disabled: off, ...extra }, ...[text].flat());
  el.addEventListener('click', click);
  return el;
}

/** The card of open question `d`: its options, and the recommended answer with Accept (`Y`) and Other. */
export function card(ui, session, d) {
  const q = label(session, d);
  const options = d.options.filter((o) => o !== d.recommended);
  const choices = options.map((o, i) =>
    button(o, `option:${d.id}:${i}`, { off: ui.state.sending, click: () => void ui.send({ [d.id]: o }) }),
  );
  const rec = d.recommended
    ? h(
        'div',
        { class: 'rec' },
        h('p', {}, h('b', {}, 'Recommended: '), d.recommended),
        button(['Accept', h('kbd', {}, 'Y')], `accept:${d.id}`, {
          kind: 'primary',
          off: ui.state.sending,
          extra: { 'data-accept': d.id },
          click: () => void ui.send(acceptAnswers([d])),
        }),
        button('Other…', `other:${d.id}`, { off: ui.state.sending, click: () => ui.other(d.id) }),
      )
    : null;
  return h(
    'article',
    { class: 'question', 'data-question': d.id, 'aria-label': `${q}: ${d.question}` },
    h('header', {}, h('span', { class: 'chip', 'data-tone': 'blue' }, q), h('h2', {}, d.question)),
    choices.length > 0 ? h('div', { class: 'options' }, ...choices) : null,
    rec,
  );
}

function answered(session, d) {
  const name = h('b', {}, `${label(session, d)} ${d.question} `);
  return h('li', { class: 'answered' }, icon('pass'), h('span', {}, name, answerText(d.answer)));
}

function lookup(d) {
  const open = d.answer === null;
  const text = open ? `An agent looks up a fact: ${d.question}` : `Fact: ${d.question} ${d.answer}`;
  return h(
    'p',
    { class: 'lookup', title: text },
    // An orb while the agent looks the fact up; once it is found, the agent thinks no more.
    open ? orb({ role: 'reviewer', model: 'tier3', size: 32 }) : icon('pass'),
    h('span', {}, text),
  );
}

/** An earlier round on one line; it opens to its answers. */
function folded({ state }, session, list) {
  const round = list[0].round ?? 1;
  const questions = list.filter((d) => !d.lookup);
  const mark = `${session.id}:${round}`;
  const count = `${questions.length} ${questions.length === 1 ? 'answer' : 'answers'}`;
  const summary = h(
    'summary',
    { 'data-item': `round:${round}` },
    icon('pass'),
    h('b', {}, `Round ${round} · ${count}`),
    h('span', {}, list.map((d) => d.id).join(', ')),
  );
  const facts = list.filter((d) => d.lookup).map((d) => lookup(d));
  const el = h(
    'details',
    { class: 'round', open: state.open.has(mark) },
    summary,
    h('ul', {}, ...questions.map((d) => answered(session, d))),
    ...facts,
  );
  el.addEventListener('toggle', () => {
    if (el.open) {
      state.open.add(mark);
    } else {
      state.open.delete(mark);
    }
  });
  return el;
}

/** One round: folded when no question of it is open, else its facts, answers and cards. */
function roundParts(ui, session, round) {
  const newest = session.decisions.every((d) => (d.round ?? 1) <= round);
  const list = session.decisions.filter((d) => (d.round ?? 1) === round && d.status !== 'locked');
  const open = list.some((d) => d.status === 'asking');
  // The facts of the newest round stay in view, also with no question open.
  if (!open && (!newest || thinking(session))) {
    return list.some((d) => d.status === 'settled') ? [folded(ui, session, list)] : [];
  }
  const facts = list.filter((d) => d.lookup).map((d) => lookup(d));
  const settled = list.filter((d) => !d.lookup && d.status === 'settled');
  const next = thinking(session) ? [] : list.filter((d) => d.status === 'asking');
  const cards = next.map((d) => card(ui, session, d));
  const done = settled.map((d) => answered(session, d));
  const answers = done.length > 0 ? h('ul', { class: 'settled' }, ...done) : null;
  return [...facts, answers, ...cards];
}

const changes = (session) => (session.rounds ?? []).filter((r) => r?.kind === 'change');

/** The name of draft ticket `id` of the session. */
const ticketName = (session, id) => session.draft?.tickets?.find((t) => t.id === id)?.title ?? id;

/** A change that the owner asked for: a round titled with its comment. */
function changeRound(session, entry, index) {
  const target = entry.ticket ? ticketName(session, entry.ticket) : 'Whole draft';
  return h(
    'div',
    { class: 'round change', 'data-item': `change:${index}`, 'data-round': 'change' },
    icon('pass'),
    h('b', {}, `Change: ${entry.comment}`),
    h('span', { class: 'chip', 'data-tone': 'blue' }, target),
  );
}

/** The rounds in order; a change comes before the questions that its turn asked. */
function rounds(ui, session) {
  const list = changes(session);
  const numbers = [
    ...new Set([...session.decisions.map((d) => d.round ?? 1), ...list.map((c) => c.round ?? 1)]),
  ].toSorted((a, b) => a - b);
  return numbers.flatMap((round) => {
    const asked = list.flatMap((c, i) => ((c.round ?? 1) === round ? [changeRound(session, c, i)] : []));
    return asked.concat(roundParts(ui, session, round));
  });
}

function acceptAll(ui, session) {
  const open = asking(session).filter((d) => d.recommended);
  if (open.length === 0) {
    return null;
  }
  const locked = session.decisions.filter((d) => d.status === 'locked').length;
  const more = `${locked} more ${locked === 1 ? 'decision opens' : 'decisions open'} after this round`;
  return h(
    'div',
    { class: 'accept-all' },
    button(`Accept all ${open.length} recommended`, 'accept-all', {
      kind: 'primary',
      off: ui.state.sending,
      click: () => void ui.send(acceptAnswers(open)),
    }),
    locked > 0 ? h('span', {}, more) : null,
  );
}

/** The ticket that a change targets: the selected one, or null for the whole draft. */
export function changeTarget(ui, session) {
  const { state } = ui;
  const tickets = session.draft?.tickets ?? [];
  return !state.whole && tickets.some((t) => t.id === state.ticket) ? state.ticket : null;
}

/** The change box of the open view: a new draw moves the same form, so it keeps its focus and its place. */
const kept = new WeakMap();

/** The form of the change box of `state`; made once, then moved by each new draw. */
function changeForm(ui) {
  const { state } = ui;
  const old = kept.get(state);
  if (old) {
    return old;
  }
  const input = h('input', { id: 'plan-reply', 'data-item': 'change', autocomplete: 'off', maxlength: 8000 });
  input.addEventListener('input', () => {
    state.reply = input.value;
  });
  const pill = h('span', { class: 'change-pill' });
  const form = h(
    'form',
    { class: 'answer-box change-box' },
    orb({ role: 'listener', pattern: 'listening', model: 'tier3', size: 28 }),
    pill,
    input,
    h('kbd', {}, 'Enter'),
  );
  const box = { form, pill, input, ticket: null };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = state.reply.trim();
    if (text && !state.sending) {
      state.reply = '';
      void ui.ask(text, box.ticket);
    }
  });
  kept.set(state, box);
  return box;
}

/** After the last round, the answer box asks for a change: of the selected ticket or of the whole draft. */
function changeBox(ui, session) {
  const { state } = ui;
  if (!session.draft || session.published) {
    return null;
  }
  const ticket = changeTarget(ui, session);
  const name = ticket ? ticketName(session, ticket) : 'Whole draft';
  const box = changeForm(ui);
  box.ticket = ticket;
  box.pill.replaceChildren(
    button(name, 'change-target', {
      kind: 'target',
      off: !ticket && !state.ticket,
      extra: { title: ticket ? 'Ask for a change of the whole draft' : 'Ask for a change of the selected ticket' },
      click: () => {
        state.whole = !state.whole;
        ui.redraw();
      },
    }),
  );
  const { input } = box;
  input.setAttribute('aria-label', `Ask for a change: ${name}`);
  input.placeholder = ticket ? `Ask for a change of ${name}…` : 'Ask for a change, like "merge 1 and 2"…';
  if (input.value !== state.reply) {
    input.value = state.reply;
  }
  return box.form;
}

function answerBox(ui, session) {
  const { state } = ui;
  const open = asking(session);
  const target = open.find((d) => d.id === state.target) ?? open[0];
  if (!target) {
    return changeBox(ui, session);
  }
  const name = label(session, target);
  const input = h('input', {
    id: 'plan-reply',
    'data-item': 'reply',
    autocomplete: 'off',
    maxlength: 8000,
    'aria-label': `Answer ${name}`,
    placeholder: `Claude listens. Answer ${name}…`,
  });
  input.value = state.reply;
  input.addEventListener('input', () => {
    state.reply = input.value;
  });
  const form = h(
    'form',
    { class: 'answer-box' },
    orb({ role: 'listener', pattern: 'listening', model: 'tier3', size: 28 }),
    input,
    h('kbd', {}, 'Enter'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = state.reply.trim();
    if (text && !state.sending) {
      state.reply = '';
      state.target = null;
      void ui.send({ [target.id]: text });
    }
  });
  return form;
}

function failure(ui, session) {
  return h(
    'div',
    { class: 'banner plan-error', 'data-tone': 'red', role: 'alert' },
    h('p', {}, session.error),
    button('Try again', 'retry', { off: ui.state.sending, click: () => void ui.send({}) }),
  );
}

/**
 * The steps of the session (SPEC 5.5). Review is in every plan: it makes the contract that the owner signs, lean with
 * no screen (Story and Code) and full with screens (their mockups and the UI lens too).
 */
export function stepsOf() {
  const names = [
    ['grill', 'Grill'],
    ['spec', 'Spec'],
    ['review', 'Review'],
    ['tickets', 'Tickets'],
    ['start', 'Start'],
  ];
  return names.map(([key, name], i) => ({ key, name, n: i + 1 }));
}

/** The step that the session is in, unless the owner picked another one. */
export function currentStep(ui, session) {
  const steps = new Set(stepsOf().map((x) => x.key));
  if (steps.has(ui.state.step)) {
    return ui.state.step;
  }
  if (session.published) {
    return 'start';
  }
  if (session.decisions.some((d) => d.status !== 'settled')) {
    return 'grill';
  }
  if (!session.draft) {
    return 'spec';
  }
  return unapproved(session).length > 0 || unsignedLenses(session).length > 0 ? 'review' : 'tickets';
}

/** The step bar: `1 Grill`, `2 Spec`, `3 Review`, `4 Tickets`, `5 Start`; the current one is marked. */
export function stepBar(ui, session) {
  const now = currentStep(ui, session);
  const items = stepsOf().map(({ key, name, n }) => {
    const el = h(
      'button',
      { type: 'button', 'data-step': key, 'aria-current': key === now ? 'step' : null },
      h('span', { class: 'step-n' }, String(n)),
      name,
    );
    el.addEventListener('click', () => {
      ui.state.step = key;
      ui.redraw();
    });
    return h('li', {}, el);
  });
  return h('ol', { class: 'plan-steps', 'aria-label': 'Steps' }, ...items);
}

export function conversation(ui, session) {
  const waiting = thinking(session);
  const round = Math.max(1, ...session.decisions.map((d) => d.round ?? 1));
  const phase = session.state === 'done' ? 'Grill · done' : `Grill · round ${round}`;
  const heading = h('h1', {}, titleOf(session));
  const head = h('header', {}, heading, h('span', { class: 'chip', 'data-tone': 'blue' }, phase));
  return h(
    'section',
    { class: 'plan-session' },
    h('a', { class: 'back', href: '#plan' }, 'All sessions'),
    head,
    stepBar(ui, session),
    h('p', { class: 'idea' }, session.idea ?? `Grill issue #${session.issue}`),
    ...rounds(ui, session),
    waiting
      ? writing(session.rewriting?.length ? 'Claude rewrites the draft.' : 'Claude writes the next round.')
      : null,
    !waiting && session.error ? failure(ui, session) : null,
    session.state === 'done' ? h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'No question is left.') : null,
    waiting ? null : acceptAll(ui, session),
    waiting ? null : answerBox(ui, session),
  );
}

const SECTION = {
  done: () => icon('pass'),
  waiting: () => h('span', {}, 'waiting'),
  locked: () => h('span', {}, 'locked'),
};

export function outline({ outline: sections }, ...more) {
  const rows = sections.map(({ title, status }) => {
    const known = Object.hasOwn(SECTION, status) ? status : 'locked';
    const mark = SECTION[known]();
    mark.setAttribute('aria-label', known);
    return h('li', { 'data-status': known }, h('span', {}, String(title)), mark);
  });
  const empty = h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'The outline comes with the first round.');
  return h(
    'section',
    { class: 'plan-outline' },
    h('h2', {}, 'Spec draft'),
    rows.length > 0 ? h('ul', {}, ...rows) : empty,
    ...more,
  );
}
