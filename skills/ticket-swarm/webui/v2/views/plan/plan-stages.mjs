import { h } from '../../shell/dom.mjs';
import { markdown } from '../inspector/ticket-markdown.mjs';
import { decidingLens, decisionCard, lensView, openDecisions } from './plan-lenses.mjs';
import { seg } from './plan-pane.mjs';
import { seatStage } from './plan-seat.mjs';

export { seg };
import { uiStage } from './plan-ui.mjs';
import { answerText, focusCard, focused, label, roundWords, thinking, titleOf } from './plan-session.mjs';
import { waitBox } from './plan-wait.mjs';

export { answerText } from './plan-session.mjs';
import { mark } from './plan-rail.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const questionsOf = (session) => list(session.decisions).filter((d) => !d.lookup);

const settledLine = (session, d) =>
  h(
    'li',
    { class: 'pf-q', 'data-status': 'settled', 'data-question': d.id },
    mark('done'),
    h('span', { class: 'pf-qn' }, label(session, d)),
    h('span', { class: 'pf-qtext' }, d.question),
    h('b', { class: 'pf-qanswer' }, answerText(d.answer)),
  );

const waitingLine = (session, d) =>
  h(
    'li',
    { class: 'pf-q', 'data-status': 'waiting', 'data-question': d.id },
    mark('blocked'),
    h('span', { class: 'pf-qn' }, label(session, d)),
    h('span', { class: 'pf-qtext' }, d.question),
    h('span', { class: 'pf-word' }, 'waits'),
  );

const SHOWN = 3;

function settledLines(session, all) {
  const settled = questionsOf(session).filter((d) => d.status === 'settled');
  const early = all ? [] : settled.slice(0, -SHOWN);
  const fold =
    early.length > 0
      ? h(
          'li',
          { class: 'pf-early' },
          h(
            'details',
            {},
            h('summary', {}, `${plural(early.length, 'earlier answer')}`),
            h('ol', { class: 'pf-questions' }, ...early.map((d) => settledLine(session, d))),
          ),
        )
      : null;
  return [fold, ...settled.slice(early.length).map((d) => settledLine(session, d))];
}

const LEFT = { waiting: 'Waits for an answer.', locked: 'Waits for the questions before it.' };

export function scopeSoFar(session) {
  const settled = questionsOf(session).filter((d) => d.status === 'settled');
  const left = list(session.outline).filter(({ status }) => status !== 'done');
  return h(
    'aside',
    { class: 'pf-sheet', 'data-sheet': '', 'aria-label': 'Scope so far' },
    h('h2', {}, 'Scope'),
    h('p', {}, 'Written as you answer.'),
    settled.length > 0
      ? h(
          'ul',
          { class: 'pf-lines' },
          ...settled.map((d, i) =>
            h('li', { title: d.question, 'data-land': i === settled.length - 1 ? '' : null }, answerText(d.answer)),
          ),
        )
      : null,
    left.length > 0 ? h('h3', {}, 'Still to write') : null,
    left.length > 0
      ? h(
          'ul',
          { class: 'pf-lines', 'data-left': '' },
          ...left.map(({ title, status }) => h('li', { title: LEFT[status] ?? LEFT.locked }, String(title))),
        )
      : null,
  );
}

export function interviewStage(session, fx) {
  if (fx.iview === 'graph') {
    return h('div', { class: 'pf-graph' }, fx.tree?.() ?? null);
  }
  const now = thinking(session) ? null : focused(fx.ui, session);
  const over = Boolean(session.draft) && !now && !thinking(session);
  const waiting = questionsOf(session).filter((d) => d.status !== 'settled' && d.status !== 'asking');
  return h(
    'div',
    { class: 'pf-ask-stage' },
    h(
      'div',
      { class: 'pf-thread-stage' },
      h(
        'ol',
        { class: 'pf-questions', 'aria-label': 'Questions' },
        ...settledLines(session, over),
        now
          ? h(
              'li',
              { class: 'pf-q', 'data-status': 'asking', 'data-question': now.id },
              fx.ui ? focusCard(fx.ui, session, now) : h('span', { class: 'pf-qtext' }, now.question),
            )
          : null,
        ...(over ? waiting.map((d) => waitingLine(session, d)) : []),
      ),
      thinking(session) ? waitBox(session, { title: 'The planner', line: roundWords(session), act: 'writing' }) : null,
    ),
    over ? null : scopeSoFar(session),
  );
}

export function ideaStage(session) {
  return h(
    'article',
    { class: 'pf-sheet', 'data-full': '', 'aria-label': 'The idea' },
    h('h2', {}, 'What you asked for'),
    markdown(session.idea || titleOf(session)),
  );
}

function choicesFor(session, fx, part) {
  const open = part === decidingLens(session) && !session.published ? openDecisions(session) : [];
  return open.length > 0
    ? h('div', { class: 'lens-decisions' }, ...open.map((d) => decisionCard(session, fx, d)))
    : null;
}

export function stageOf(session, fx, part) {
  const headless = { ...fx, headless: true };
  if (part === 'idea') {
    return ideaStage(session);
  }
  if (part === 'interview') {
    return interviewStage(session, fx);
  }
  if (part === 'ui') {
    return seatStage(session, fx, part, [{ id: 'mockups', name: 'Screens', el: () => uiStage(session, headless) }]);
  }
  if (['code', 'story'].includes(part)) {
    return seatStage(session, fx, part, null, choicesFor(session, fx, part));
  }
  return lensView(session, headless, part);
}
