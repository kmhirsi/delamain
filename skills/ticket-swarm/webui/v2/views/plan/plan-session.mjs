import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';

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

export const firstRound = (session) => thinking(session) && (session.decisions ?? []).length === 0 && !session.draft;

export const roundWords = (session) => {
  if (firstRound(session)) {
    return 'The planner reads the code, then asks its first questions.';
  }
  return session.rewriting?.length ? 'The planner rewrites the draft.' : 'The planner writes the next round.';
};

export const writing = (text) =>
  h('div', { class: 'writing' }, orb({ role: 'planner', model: 'tier3', size: 96, act: 'writing' }), h('p', {}, text));

function button(text, mark, { kind = null, off = false, click, extra = {} }) {
  const el = h('button', { type: 'button', class: kind, 'data-item': mark, disabled: off, ...extra }, ...[text].flat());
  el.addEventListener('click', click);
  return el;
}

export const ticketName = (session, id) => session.draft?.tickets?.find((t) => t.id === id)?.title ?? id;

export function changeTarget(ui, session) {
  const { state } = ui;
  const tickets = session.draft?.tickets ?? [];
  return !state.whole && tickets.some((t) => t.id === state.ticket) ? state.ticket : null;
}

export function focused(ui, session) {
  const open = asking(session);
  return open.find((d) => d.id === ui?.state?.target) ?? open[0] ?? null;
}

const round = (d) => d.round ?? 1;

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
      h('span', { class: 'choice-text' }, recommended ? h('small', {}, 'Recommended') : null, answerText(text)),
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
        extra: { 'data-accept': d.id, title: `Answer: ${answerText(d.recommended)}` },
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

export function focusCard(ui, session, d) {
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
