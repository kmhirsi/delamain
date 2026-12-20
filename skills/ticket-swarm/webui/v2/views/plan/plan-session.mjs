import { h, icon } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { unsignedLenses } from './plan-lenses.mjs';
import { unapproved } from './plan-mockups.mjs';
import { askBox, glyph } from './plan-rail.mjs';

export const asking = (session) => session.decisions.filter((d) => d.status === 'asking' && !d.lookup);

export const label = (session, d) => `Q${session.decisions.filter((x) => !x.lookup).indexOf(d) + 1}`;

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

export const thinking = (session) => session.state === 'thinking';

export const writing = (text) =>
  h('div', { class: 'writing' }, orb({ role: 'orchestrator', model: 'tier3', size: 96 }), h('p', {}, text));

function button(text, mark, { kind = null, off = false, click, extra = {} }) {
  const el = h('button', { type: 'button', class: kind, 'data-item': mark, disabled: off, ...extra }, ...[text].flat());
  el.addEventListener('click', click);
  return el;
}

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
    open ? orb({ role: 'reviewer', model: 'tier3', size: 32 }) : icon('pass'),
    h('span', {}, text),
  );
}

function keptOpen({ state }, mark, name, ...parts) {
  return keptFold(state, mark, false, name, ...parts);
}

function keptFold(state, mark, first, name, ...parts) {
  const shut = `!${mark}`;
  const open = state.open.has(mark) || (first && !state.open.has(shut));
  const el = h('details', { class: name, open }, ...parts);
  el.addEventListener('toggle', () => {
    state.open[el.open ? 'add' : 'delete'](mark);
    state.open[el.open ? 'delete' : 'add'](shut);
  });
  return el;
}

function fold(ui, session, { mark, item, title, line, questions, facts }) {
  return keptOpen(
    ui,
    mark,
    'round',
    h('summary', { 'data-item': item }, icon('pass'), h('b', {}, title), h('span', {}, line)),
    h('ul', {}, ...questions.map((d) => answered(session, d))),
    ...facts.map((d) => lookup(d)),
  );
}

function folded(ui, session, list) {
  const round = list[0].round ?? 1;
  const questions = list.filter((d) => !d.lookup);
  const count = `${questions.length} ${questions.length === 1 ? 'answer' : 'answers'}`;
  return fold(ui, session, {
    mark: `${session.id}:${round}`,
    item: `round:${round}`,
    title: `Round ${round} · ${count}`,
    line: list.map((d) => d.id).join(', '),
    questions,
    facts: list.filter((d) => d.lookup),
  });
}

function roundParts(ui, session, round) {
  const newest = session.decisions.every((d) => (d.round ?? 1) <= round);
  const list = session.decisions.filter((d) => (d.round ?? 1) === round && d.status !== 'locked');
  const open = list.some((d) => d.status === 'asking');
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

const ticketName = (session, id) => session.draft?.tickets?.find((t) => t.id === id)?.title ?? id;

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

export function changeTarget(ui, session) {
  const { state } = ui;
  const tickets = session.draft?.tickets ?? [];
  return !state.whole && tickets.some((t) => t.id === state.ticket) ? state.ticket : null;
}

const kept = new WeakMap();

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

export function focused(ui, session) {
  const open = asking(session);
  return open.find((d) => d.id === ui.state.target) ?? open[0] ?? null;
}

const round = (d) => d.round ?? 1;

const settledIn = (session, n) =>
  session.decisions.filter((d) => round(d) === n && d.status === 'settled' && (!d.lookup || d.answer !== null));

function receiptRow(session, d) {
  if (d.lookup) {
    return h('li', { class: 'receipt-fact' }, icon('pass'), h('span', {}, `Fact: ${d.question} ${d.answer}`));
  }
  return h(
    'li',
    { class: 'receipt-row' },
    icon('pass'),
    h('span', { class: 'receipt-q' }, label(session, d)),
    h('span', {}, h('b', {}, answerText(d.answer)), h('small', {}, d.question)),
  );
}

function receipt(ui, session, n, last) {
  const list = settledIn(session, n);
  const answers = list.filter((d) => !d.lookup);
  const facts = list.length - answers.length;
  const counts = [
    answers.length > 0 ? `${answers.length} decided` : null,
    facts > 0 ? `${facts} ${facts === 1 ? 'fact' : 'facts'}` : null,
  ].filter(Boolean);
  return keptFold(
    ui.state,
    `${session.id}:${n}`,
    last,
    'receipt',
    h(
      'summary',
      { 'data-item': `round:${n}` },
      h('b', {}, `Round ${n}`),
      h('span', { class: 'receipt-count' }, counts.join(' · ')),
      h('span', { class: 'receipt-line' }, answers.map((d) => answerText(d.answer)).join(' · ')),
    ),
    answers.length > 0 ? h('ul', {}, ...answers.map((d) => receiptRow(session, d))) : null,
    facts > 0
      ? keptOpen(
          ui,
          `${session.id}:${n}:facts`,
          'receipt-facts',
          h('summary', { 'data-item': `facts:${n}` }, `${facts} ${facts === 1 ? 'fact' : 'facts'} Claude looked up`),
          h('ul', {}, ...list.filter((d) => d.lookup).map((d) => receiptRow(session, d))),
        )
      : null,
  );
}

function receipts(ui, session) {
  const numbers = [...new Set(session.decisions.map(round))]
    .filter((n) => settledIn(session, n).length > 0)
    .toSorted((a, b) => a - b);
  return numbers.map((n, i) => receipt(ui, session, n, i === numbers.length - 1));
}

function queue(ui, session, now) {
  const open = asking(session);
  if (open.length < 2) {
    return [];
  }
  return open.map((d) =>
    button(label(session, d), `focus:${d.id}`, {
      kind: 'queue-pill',
      extra: { 'aria-pressed': String(d === now), title: d.question },
      click: () => {
        ui.state.target = d.id;
        ui.redraw();
      },
    }),
  );
}

function choiceRow(ui, d, text, { n, item, recommended = false, extra = {} }) {
  return button(
    [
      h('span', { class: 'choice-n', 'aria-hidden': 'true' }, String(n)),
      h('span', { class: 'choice-text' }, recommended ? h('small', {}, 'Recommended') : null, text),
    ],
    item,
    {
      kind: recommended ? 'choice rec-choice' : 'choice',
      off: ui.state.sending,
      extra,
      click: () => void ui.send({ [d.id]: text }),
    },
  );
}

function answerRows(ui, d) {
  const rest = d.options.filter((o) => o !== d.recommended);
  const first = d.recommended
    ? [choiceRow(ui, d, d.recommended, { n: 1, item: `pick:${d.id}`, recommended: true })]
    : [];
  const others = rest.map((o, i) => choiceRow(ui, d, o, { n: first.length + i + 1, item: `option:${d.id}:${i}` }));
  const own = button(
    [
      h('span', { class: 'choice-n', 'aria-hidden': 'true' }, '…'),
      h('span', { class: 'choice-text' }, 'Something else: write it in the box below'),
    ],
    `other:${d.id}`,
    { kind: 'choice own-choice', off: ui.state.sending, click: () => ui.other(d.id) },
  );
  return h('div', { class: 'choices', role: 'group', 'aria-label': 'Answers' }, ...first, ...others, own);
}

function cardFoot(ui, session, d) {
  const open = asking(session).filter((x) => x.recommended);
  const locked = session.decisions.filter((x) => x.status === 'locked').length;
  const accept = d.recommended
    ? button(['Accept', h('kbd', {}, 'Y')], `accept:${d.id}`, {
        kind: 'primary',
        off: ui.state.sending,
        extra: { 'data-accept': d.id, title: `Answer: ${d.recommended}` },
        click: () => void ui.send(acceptAnswers([d])),
      })
    : null;
  const all =
    open.length > 1
      ? button(`Accept all ${open.length} recommended`, 'accept-all', {
          kind: 'ghost',
          off: ui.state.sending,
          click: () => void ui.send(acceptAnswers(open)),
        })
      : null;
  const more = locked > 0 ? h('span', { class: 'card-more' }, `${locked} more after this round`) : null;
  return accept || all || more ? h('footer', {}, accept, all, more) : null;
}

function focusCard(ui, session, d) {
  const q = label(session, d);
  const pills = queue(ui, session, d);
  return h(
    'article',
    { class: 'question focus-card', 'data-question': d.id, 'aria-label': `${q}: ${d.question}` },
    h(
      'header',
      {},
      h(
        'div',
        { class: 'card-queue' },
        ...(pills.length > 0 ? pills : [h('span', { class: 'chip', 'data-tone': 'blue' }, q)]),
        h('span', { class: 'card-round' }, `Round ${round(d)}`),
      ),
      h('h2', {}, d.question),
    ),
    answerRows(ui, d),
    cardFoot(ui, session, d),
  );
}

function composer(ui, session, d) {
  const { state } = ui;
  const name = label(session, d);
  return askBox({
    name: 'pf-ask focus-composer',
    chip: h('span', { class: 'chip pf-scope', 'data-tone': 'blue' }, name),
    field: {
      id: 'plan-reply',
      'data-item': 'reply',
      'aria-label': `Answer ${name}`,
      placeholder: `Or answer ${name} in your own words…`,
    },
    value: state.reply,
    typed: (text) => {
      state.reply = text;
    },
    send: { item: 'send', label: [glyph('send'), 'Send'] },
    busy: state.sending,
    submit: (text) => {
      state.reply = '';
      state.target = null;
      void ui.send({ [d.id]: text });
    },
  });
}

export function focusChat(ui, session) {
  const waiting = thinking(session);
  const now = waiting ? null : focused(ui, session);
  const idea = session.idea?.includes('\n')
    ? keptOpen(ui, `${session.id}:idea`, 'idea', h('summary', { 'data-item': 'idea' }, 'The whole idea'), session.idea)
    : null;
  const live = session.decisions.filter((d) => d.lookup && d.answer === null).map((d) => lookup(d));
  const done =
    session.state === 'done' ? h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'No question is left.') : null;
  const empty = !idea && live.length === 0 && !waiting && !session.error && !done;
  return h(
    'section',
    { class: 'focus-chat', 'aria-label': 'The grill' },
    h(
      'div',
      { class: 'focus-log' },
      idea,
      ...receipts(ui, session),
      ...live,
      waiting
        ? writing(session.rewriting?.length ? 'Claude rewrites the draft.' : 'Claude writes the next round.')
        : null,
      !waiting && session.error ? failure(ui, session) : null,
      done,
      empty && receipts(ui, session).length === 0
        ? h('p', { class: 'plan-note' }, 'Claude asks what it cannot decide alone.')
        : null,
    ),
    now ? focusCard(ui, session, now) : null,
    now ? composer(ui, session, now) : null,
  );
}

const SECTION = {
  done: () => icon('pass'),
  waiting: () => h('span', {}, 'waiting'),
  locked: () => h('span', {}, 'locked'),
};

export function outline({ outline: sections = [] }, ...more) {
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
