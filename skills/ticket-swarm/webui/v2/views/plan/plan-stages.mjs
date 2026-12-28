import { h } from '../../shell/dom.mjs';
import { markdown } from '../inspector/ticket-markdown.mjs';
import { decidingLens, decisionCard, openDecisions } from './plan-lenses.mjs';
import { changesEl, hasParts } from './plan-changes.mjs';
import { openPart, syncCompare } from './plan-compare.mjs';
import { partOfScreen } from './plan-today.mjs';
import { seg } from './plan-pane.mjs';
import { seatStage } from './plan-seat.mjs';

export { seg };
import { uiStage } from './plan-ui.mjs';
import { answerParts } from '../../../plan/plan-answer.mjs';
import { cardOf, movesOf } from './plan-ask.mjs';
import { answerText, asking, firstRound, label, questionsOf, roundWords, thinking, titleOf } from './plan-session.mjs';
import { waitBox } from './plan-wait.mjs';

export { answerText, questionsOf } from './plan-session.mjs';
import { mark } from './plan-rail.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const nameOf = (value) => String(value ?? '').trim();

export function sectionsOf(session) {
  const all = questionsOf(session);
  if (!all.some((d) => nameOf(d.section))) {
    return null;
  }
  const outline = list(session.outline);
  const titles = outline.map((one) => nameOf(one.title));
  for (const d of all) {
    const title = nameOf(d.section);
    if (title && !titles.some((one) => same(one, title))) {
      titles.push(title);
    }
  }
  const made = titles.map((title) => ({
    title,
    status: outline.find((one) => same(nameOf(one.title), title))?.status ?? null,
    questions: all.filter((d) => same(nameOf(d.section), title)),
  }));
  const loose = all.filter((d) => !nameOf(d.section));
  return loose.length > 0 ? [...made, { title: 'Other answers', status: null, questions: loose }] : made;
}

function scopeLine(session, ui, d, { now, landed }) {
  const settled = d.status === 'settled';
  const off = !ui?.send || thinking(session) || Boolean(session.published) || d.status === 'locked';
  const { text, remark } = settled ? answerParts(d.answer) : {};
  const kids = settled
    ? [answerText(text), remark ? h('em', {}, ` But: ${remark}`) : null]
    : [h('span', { class: 'pf-qn' }, label(session, d)), h('span', { class: 'pf-qtext' }, d.question)];
  const press = h(
    'button',
    {
      type: 'button',
      class: 'pq-line',
      'data-item': `scope:${d.id}`,
      title: settled ? `${d.question} Click to change the answer.` : d.question,
      disabled: off ? true : null,
    },
    ...kids,
  );
  press.addEventListener('click', () => movesOf(ui, session).aim(d.id));
  return h(
    'li',
    {
      'data-open': settled ? null : '',
      'data-now': now === d ? '' : null,
      'data-land': landed === d ? '' : null,
    },
    press,
  );
}

const LEFT = { waiting: 'Waits for an answer.', locked: 'Waits for the questions before it.' };

function stillLeft(all) {
  return all.length > 0
    ? [
        h('h3', {}, 'Still to write'),
        h(
          'ul',
          { class: 'pf-lines', 'data-left': '' },
          ...all.map(({ title, status }) => h('li', { title: LEFT[status] ?? LEFT.locked }, String(title))),
        ),
      ]
    : [];
}

export function scopeSoFar(session, ui = null) {
  const settled = questionsOf(session).filter((d) => d.status === 'settled');
  const now = ui ? cardOf(ui, session) : null;
  const landed = settled.find((d) => d.id === ui?.state?.deck?.landed) ?? settled.at(-1);
  const line = (d) => scopeLine(session, ui, d, { now, landed });
  const left = list(session.outline).filter(({ status }) => status !== 'done');
  const sections = sectionsOf(session);
  const over = asking(session).length === 0 && !thinking(session);
  const lead = over ? `Written from your ${plural(settled.length, 'answer')}.` : 'Written as you answer.';
  const body = sections
    ? [
        ...sections
          .filter((one) => one.questions.length > 0)
          .map(({ title, questions }) =>
            h(
              'section',
              { class: 'pq-sec', 'data-now': questions.includes(now) ? '' : null },
              h('h3', {}, title, questions.every((d) => d.status === 'settled') ? mark('done') : null),
              h('ul', { class: 'pf-lines' }, ...questions.map(line)),
            ),
          ),
        ...stillLeft(over ? [] : sections.filter((one) => one.questions.length === 0 && one.status !== 'done')),
      ]
    : [
        settled.length > 0 ? h('ul', { class: 'pf-lines' }, ...settled.map(line)) : null,
        ...stillLeft(over ? [] : left),
      ];
  return h(
    'aside',
    { class: 'pf-sheet pq-scope', 'data-sheet': '', 'aria-label': 'Scope so far' },
    h('h2', {}, 'Scope'),
    h('p', {}, settled.length > 0 && !session.published ? `${lead} Click a line to change its answer.` : lead),
    ...body,
  );
}

export function interviewStage(session, fx) {
  return h(
    'div',
    { class: 'pf-ask-stage' },
    firstRound(session)
      ? waitBox(session, { title: 'The planner', line: roundWords(session), act: 'writing' })
      : scopeSoFar(session, fx.ui),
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
    ? h(
        'div',
        { class: 'lens-decisions', 'data-anchor': 'decisions' },
        ...open.map((d) => decisionCard(session, fx, d)),
      )
    : null;
}

function lookStage(session, fx) {
  const compareToday = (screen) => openPart(session, fx, partOfScreen(screen));
  const el = () => uiStage(session, { ...fx, headless: true, compareToday });
  const sections = [{ id: 'mockups', name: 'Screens', el }];
  if (hasParts(session)) {
    sections.push({ id: 'changes', name: 'Component changes', el: () => changesEl(session, fx) });
  }
  const stage = seatStage(session, fx, 'ui', sections);
  queueMicrotask(() => {
    const whole = stage.closest?.('.plan-whole');
    if (whole) {
      syncCompare(whole, session, fx);
    }
  });
  return stage;
}

export function stageOf(session, fx, part) {
  if (part === 'idea') {
    return ideaStage(session);
  }
  if (part === 'interview') {
    return interviewStage(session, fx);
  }
  if (part === 'ui') {
    return lookStage(session, fx);
  }
  return seatStage(session, fx, part, null, choicesFor(session, fx, part));
}
