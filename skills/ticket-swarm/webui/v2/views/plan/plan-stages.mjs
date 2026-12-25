import { h } from '../../shell/dom.mjs';
import { lensView, unread } from './plan-lenses.mjs';
import { seg } from './plan-pane.mjs';
import { seatStage } from './plan-seat.mjs';

export { seg };
import { uiStage } from './plan-ui.mjs';
import { answerText, asking, card, label, roundWords, thinking, writing } from './plan-session.mjs';

export { answerText } from './plan-session.mjs';
import { mark } from './plan-rail.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const questionsOf = (session) => list(session.decisions).filter((d) => !d.lookup);

export function interviewSummary(session) {
  const questions = questionsOf(session);
  const settled = questions.filter((d) => d.status === 'settled').length;
  const open = asking(session).length;
  const waits = questions.length - settled - open;
  const rest = [open > 0 ? `${open} open` : null, waits > 0 ? `${waits} wait${waits === 1 ? 's' : ''}` : null];
  return [`${plural(questions.length, 'question')}: ${settled} settled`, ...rest.filter(Boolean)].join(', ');
}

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

export function interviewStage(session, fx) {
  if (fx.iview === 'graph') {
    return h('div', { class: 'pf-graph' }, fx.tree?.() ?? null);
  }
  const lines = questionsOf(session).map((d) => {
    if (d.status === 'settled') {
      return settledLine(session, d);
    }
    if (d.status === 'asking') {
      return h(
        'li',
        { class: 'pf-q', 'data-status': 'asking', 'data-question': d.id },
        ...(fx.ui
          ? [card(fx.ui, session, d)]
          : [
              mark('asking'),
              h('span', { class: 'pf-qn' }, label(session, d)),
              h('span', { class: 'pf-qtext' }, d.question),
            ]),
      );
    }
    return waitingLine(session, d);
  });
  return h(
    'div',
    { class: 'pf-thread-stage' },
    h('ol', { class: 'pf-questions', 'aria-label': 'Questions' }, ...lines),
    thinking(session) ? writing(roundWords(session)) : null,
    session.state === 'done' && asking(session).length === 0
      ? h('p', { class: 'plan-note' }, 'No question is left. Ask the planner to change the draft.')
      : null,
  );
}

export function codeCounts(impact) {
  const files = list(impact?.files);
  return {
    files: files.length,
    added: files.reduce((n, f) => n + (f.change !== 'remove' && f.delta > 0 ? f.delta : 0), 0),
    removed: files.reduce((n, f) => n + (f.delta < 0 ? -f.delta : 0), 0),
    parts: new Set(files.map((f) => f.part ?? 'Outside the map')).size,
    interfaces: list(impact?.interfaces).length,
    assets: list(impact?.assets).length,
    unread: files.filter(unread).length,
  };
}

export function stageOf(session, fx, part) {
  const headless = { ...fx, headless: true };
  if (part === 'interview') {
    return interviewStage(session, fx);
  }
  if (part === 'ui') {
    return seatStage(session, fx, part, [{ id: 'mockups', name: 'Screens', el: () => uiStage(session, headless) }]);
  }
  if (['code', 'story'].includes(part) && !(session.impactRunning || fx.impacting)) {
    return seatStage(session, fx, part);
  }
  return lensView(session, headless, part);
}
