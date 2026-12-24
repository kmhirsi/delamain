import { h } from '../../shell/dom.mjs';
import { agentButton } from '../../shell/agent-button.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { dayName, mark, roleName, usd } from './insights-marks.mjs';
import { emptyText, plural } from './viz.mjs';

const MAX_AGE = 30_000;
const STATES = {
  new: { tone: 'blue', name: 'new' },
  applied: { tone: 'green', name: 'kept' },
  verified: { tone: 'green', name: 'kept · verified' },
};
const SPANS = { '24h': 'the last 24 hours', '7d': 'the last 7 days', '30d': 'the last 30 days', all: 'all time' };

const state = { data: null, error: null, at: 0, pending: false, preview: null, failure: null };

async function read(redraw) {
  state.pending = true;
  try {
    const response = await fetch('/lessons');
    const body = await response.json();
    state.error = response.ok ? null : body.error;
    state.data = response.ok ? body : state.data;
  } catch (error) {
    state.error = failureOf(error);
  }
  state.at = Date.now();
  state.pending = false;
  redraw();
}

async function send(path, body) {
  try {
    const headers = { 'content-type': 'application/json' };
    const response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
    const answer = await response.json();
    if (response.ok) {
      state.failure = null;
      return answer;
    }
    state.failure = answer.error ?? `The request failed (${response.status}).`;
  } catch (error) {
    state.failure = failureOf(error);
  }
  return null;
}

async function act(body, redraw) {
  const answer = await send('/lesson', body);
  state.preview = body.preview && answer ? answer.preview : null;
  if (body.preview) {
    redraw();
    return;
  }
  await read(redraw);
}

function button(label, props, run) {
  const el = h('button', { type: 'button', ...props }, label);
  el.addEventListener('click', run);
  return el;
}

export const retroPrompt = (range) =>
  `Run the Insights retro of ${SPANS[range] ?? range}: run \`npx @kmhirsi/delamain retro ${range}\`, then go through the new lessons it lists and tell me which to keep and why.`;

function previewOf(lesson, redraw) {
  const { file, line, present } = state.preview;
  return h(
    'div',
    { class: 'lesson-change', role: 'group', 'aria-label': 'The change' },
    h('p', {}, present ? `${file} has this line already:` : `Adds to ${file}:`),
    h('pre', {}, line),
    h(
      'div',
      { class: 'acts' },
      button('Cancel', {}, () => {
        state.preview = null;
        redraw();
      }),
      button('Write it', { class: 'primary' }, () => void act({ id: lesson.id, status: 'applied' }, redraw)),
    ),
  );
}

function lessonOf(lesson, { redraw, hrefOf }) {
  const { tone, name } = STATES[lesson.status];
  const open = lesson.status === 'new';
  const role = lesson.action?.role;
  const rounds = lesson.tickets.length;
  const to = h(
    'span',
    { class: 'to' },
    role ? `${roleName(role)} · ` : null,
    rounds > 0 ? h('a', { href: hrefOf('rounds') }, plural(rounds, 'ticket')) : 'all tickets',
  );
  const acts = open
    ? h(
        'span',
        { class: 'acts' },
        button(
          'Keep',
          { class: 'primary', 'data-size': 'small' },
          () => void act({ id: lesson.id, status: 'applied', preview: true }, redraw),
        ),
        button('Drop', { 'data-size': 'small' }, () => void act({ id: lesson.id, status: 'dismissed' }, redraw)),
      )
    : null;
  return h(
    'li',
    { class: 'lesson', 'data-status': lesson.status },
    h('span', { class: 'chip', 'data-tone': tone }, name),
    h(
      'div',
      { class: 'grow' },
      h('b', {}, lesson.title),
      h('p', {}, lesson.evidence),
      open && state.preview?.id === lesson.id ? previewOf(lesson, redraw) : null,
    ),
    to,
    acts,
  );
}

function fresh(redraw) {
  if (!state.pending && Date.now() - state.at > MAX_AGE) {
    void read(redraw);
  }
}

const shownLessons = () => (state.data?.lessons ?? []).filter((l) => Object.hasOwn(STATES, l.status));

export const lessonsOf = () => state.data?.lessons ?? [];

export const retroSeen = () => JSON.stringify([state.data, state.error, state.preview, state.failure]);

function readOf(retro) {
  if (!retro) {
    return 'No retro yet. Run one to learn from the rounds of this range.';
  }
  const ran = retro.at ? `run ${dayName(retro.at)} · ` : '';
  return `${ran}read ${plural(retro.read?.rounds ?? 0, 'failed round')} · ${usd(retro.costUsd ?? 0)}`;
}

export function lessonsTab({ range, redraw, draft, hrefOf }) {
  fresh(redraw);
  const retro = state.data?.retro;
  const list = shownLessons().toSorted((a, b) => Number(b.status === 'new') - Number(a.status === 'new'));
  const failure = state.failure ?? state.error;
  const run = agentButton(retro ? 'Run again' : 'Run the retro', retroPrompt(range), draft, {
    props: { 'data-act': 'retro' },
  });
  const head = h(
    'header',
    {},
    h('h3', {}, retro ? `Retro of ${SPANS[retro.range] ?? retro.range}` : 'Retro'),
    h('p', { class: 'retro-read' }, readOf(retro)),
    h('span', { class: 'right' }, run),
  );
  const body =
    list.length > 0
      ? h('ul', { class: 'lessons' }, ...list.map((l) => lessonOf(l, { redraw, hrefOf })))
      : emptyText(state.data ? 'No lesson yet.' : 'Reading the lessons.');
  return [
    h('h2', { class: 'sec-head' }, 'Lessons ', h('small', {}, 'what the retro learned from the rounds of this range')),
    h(
      'section',
      { class: 'card retro', 'aria-label': 'Retro' },
      head,
      failure ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, failure) : null,
      body,
    ),
  ];
}

export function leadCard({ redraw, hrefOf }) {
  fresh(redraw);
  const list = shownLessons();
  const waiting = list.filter((l) => l.status === 'new').length;
  const top = list[0];
  const text = top
    ? [h('b', {}, top.title), h('span', { class: 'muted' }, ' · the top lesson of the last retro')]
    : [h('b', {}, 'No retro yet'), h('span', { class: 'muted' }, ' · run one to learn from the failed rounds')];
  return h(
    'a',
    { class: 'card lead', href: hrefOf('lessons'), 'data-block': 'lead' },
    h('span', { class: 'ti', 'aria-hidden': 'true' }, mark('lessons')),
    h(
      'span',
      { class: 'grow' },
      ...text,
      waiting > 0
        ? h(
            'span',
            { class: 'muted' },
            ` · ${plural(waiting, 'new lesson')} ${waiting === 1 ? 'waits' : 'wait'} for you`,
          )
        : null,
    ),
    h('span', { class: 'go' }, 'Lessons →'),
  );
}
