// One plan session of the Plan view (SPEC 5.5): the rounds as question cards, the answer box and the spec
// outline. `ui` holds the state of the view and its actions.
import { h, icon } from './dom.mjs';
import { orb } from './marks.mjs';

export const asking = (session) => session.decisions.filter((d) => d.status === 'asking' && !d.lookup);

/** `Q1`, `Q2`, …: the questions in the order of the session. */
export const label = (session, d) => `Q${session.decisions.filter((x) => !x.lookup).indexOf(d) + 1}`;

export const titleOf = ({ idea, issue }) => (idea ? idea.split('\n', 1)[0] : `Issue #${issue}`);

const acceptAnswers = (list) => Object.fromEntries(list.map((d) => [d.id, d.recommended]));

/** True while Claude writes the next round. */
export const thinking = (session) => session.state === 'thinking';

export const writing = (text) =>
  h('div', { class: 'writing' }, orb({ role: 'orchestrator', model: 'opus', size: 96 }), h('p', {}, text));

function button(text, mark, { kind = null, off = false, click, extra = {} }) {
  const el = h('button', { type: 'button', class: kind, 'data-item': mark, disabled: off, ...extra }, ...[text].flat());
  el.addEventListener('click', click);
  return el;
}

function card(ui, session, d) {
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
          kind: 'solid',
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
    h('header', {}, h('span', { class: 'plan-chip' }, q), h('h2', {}, d.question)),
    choices.length > 0 ? h('div', { class: 'options' }, ...choices) : null,
    rec,
  );
}

function answered(session, d) {
  const name = h('b', {}, `${label(session, d)} ${d.question} `);
  return h('li', { class: 'answered' }, icon('pass'), h('span', {}, name, d.answer));
}

function lookup(d) {
  const open = d.answer === null;
  const text = open ? `An agent looks up a fact: ${d.question}` : `Fact: ${d.question} ${d.answer}`;
  return h(
    'p',
    { class: 'lookup', title: text },
    orb({ role: 'reviewer', model: 'opus', size: 32, still: !open }),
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

/** The rounds in order. */
function rounds(ui, session) {
  const numbers = [...new Set(session.decisions.map((d) => d.round ?? 1))].toSorted((a, b) => a - b);
  return numbers.flatMap((round) => roundParts(ui, session, round));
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
      kind: 'solid',
      off: ui.state.sending,
      click: () => void ui.send(acceptAnswers(open)),
    }),
    locked > 0 ? h('span', {}, more) : null,
  );
}

function answerBox(ui, session) {
  const { state } = ui;
  const open = asking(session);
  const target = open.find((d) => d.id === state.target) ?? open[0];
  if (!target) {
    return null;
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
    orb({ role: 'listener', pattern: 'listening', model: 'opus', size: 28 }),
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
    { class: 'plan-error', role: 'alert' },
    h('p', {}, session.error),
    button('Try again', 'retry', { off: ui.state.sending, click: () => void ui.send({}) }),
  );
}

export function conversation(ui, session) {
  const waiting = thinking(session);
  const round = Math.max(1, ...session.decisions.map((d) => d.round ?? 1));
  const phase = session.state === 'done' ? 'Grill · done' : `Grill · round ${round}`;
  const heading = h('h1', {}, titleOf(session));
  const head = h('header', {}, heading, h('span', { class: 'plan-chip' }, phase));
  return h(
    'section',
    { class: 'plan-session' },
    h('a', { class: 'back', href: '#plan' }, 'All sessions'),
    head,
    h('p', { class: 'idea' }, session.idea ?? `Grill issue #${session.issue}`),
    ...rounds(ui, session),
    waiting ? writing('Claude writes the next round.') : null,
    !waiting && session.error ? failure(ui, session) : null,
    session.state === 'done' ? h('p', { class: 'plan-note' }, 'No question is left.') : null,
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
  const empty = h('p', { class: 'plan-note' }, 'The outline comes with the first round.');
  return h(
    'section',
    { class: 'plan-outline' },
    h('h2', {}, 'Spec draft'),
    rows.length > 0 ? h('ul', {}, ...rows) : empty,
    ...more,
  );
}
