// The Retro card of the Insights view (SPEC 5.7): what the last retro read and its cost, and its lessons with
// Apply and Dismiss. Apply first shows the change; a second press writes it. The data comes from `GET /lessons`.
import { h } from '../../shell/dom.mjs';
import { money, plural } from './viz.mjs';
import { failureOf } from '../../shell/failure.mjs';

/** How old the lessons can be before a draw reads them again. */
const MAX_AGE = 30_000;
const STATES = {
  new: { tone: 'blue', name: 'New' },
  applied: { tone: 'blue', name: 'Applied' },
  verified: { tone: 'green', name: 'Applied · verified' },
};
const SCOPES = { repo: 'This repo', all: 'All repos' };
const SPANS = { '24h': 'the last 24 hours', '7d': 'the last 7 days', '30d': 'the last 30 days', all: 'all time' };

const state = { data: null, error: null, at: 0, pending: false, running: false, preview: null, failure: null };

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

/** Send `body` to `path`; the answer, or null after a failure that the card shows. */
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

/** Run the retro of `range`; the card shows the new lessons, or the error with nothing stored. */
async function runRetro(range, redraw) {
  state.running = true;
  state.preview = null;
  redraw();
  await send('/retro', { range });
  state.running = false;
  await read(redraw);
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

/** What the last retro read and its cost. */
function summaryOf(retro) {
  if (state.running) {
    return 'Claude reads the rounds of this range. This can take a few minutes.';
  }
  if (!retro) {
    return 'No retro yet. Run one to get lessons from the rounds of this range.';
  }
  const { rounds, findings, stops } = retro.read;
  const counts = `${plural(rounds, 'round')}, ${plural(findings, 'finding')} and ${plural(stops, 'stop')}`;
  return `Claude read ${counts} of ${SPANS[retro.range] ?? retro.range}. Cost of this retro: ${money(retro.costUsd)}.`;
}

/** The change of Apply, before it is written. */
function previewOf(lesson, redraw) {
  const { file, line, present } = state.preview;
  return h(
    'div',
    { class: 'lesson-change', role: 'group', 'aria-label': 'The change' },
    h('p', {}, present ? `${file} has this line already:` : `Adds to ${file}:`),
    h('pre', {}, line),
    h(
      'div',
      { class: 'lesson-row' },
      h('span', { class: 'grow' }),
      button('Cancel', {}, () => {
        state.preview = null;
        redraw();
      }),
      button('Write it', { class: 'primary' }, () => void act({ id: lesson.id, status: 'applied' }, redraw)),
    ),
  );
}

function lessonOf(lesson, redraw) {
  const { tone, name } = STATES[lesson.status];
  const label = typeof lesson.action === 'string' ? lesson.action : lesson.action.label;
  const tickets = lesson.tickets.length > 0 ? ` Tickets: ${lesson.tickets.map((n) => `#${n}`).join(', ')}.` : '';
  const open = lesson.status === 'new';
  const actions = open
    ? [
        button('Dismiss', {}, () => void act({ id: lesson.id, status: 'dismissed' }, redraw)),
        button(
          label,
          { class: 'primary' },
          () => void act({ id: lesson.id, status: 'applied', preview: true }, redraw),
        ),
      ]
    : [h('span', { class: 'lesson-done' }, label)];
  return h(
    'li',
    { class: 'lesson' },
    h('div', { class: 'lesson-row' }, h('h3', {}, lesson.title), h('span', { class: 'chip', 'data-tone': tone }, name)),
    h('p', {}, `${lesson.evidence}${tickets}`),
    open && state.preview?.id === lesson.id ? previewOf(lesson, redraw) : null,
    h(
      'div',
      { class: 'lesson-row' },
      h('span', { class: 'lesson-scope' }, SCOPES[lesson.scope]),
      h('span', { class: 'grow' }),
      ...actions,
    ),
  );
}

/** The key of what the card shows: the view draws again when it changes. */
export const retroSeen = () => JSON.stringify([state.data, state.error, state.running, state.preview, state.failure]);

/**
 * The Retro card. `range` is the range of the view: a run reads it.
 * @param {{ range: string, redraw: () => void }} options
 */
export function retroCard({ range, redraw }) {
  if (!state.pending && Date.now() - state.at > MAX_AGE) {
    void read(redraw);
  }
  const { data } = state;
  const shown = (data?.lessons ?? []).filter((l) => Object.hasOwn(STATES, l.status));
  let label = data?.retro ? 'Run again' : 'Run retro';
  if (state.running) {
    label = 'Running…';
  }
  const run = button(label, { disabled: state.running }, () => void runRetro(range, redraw));
  const failure = state.failure ?? state.error;
  return h(
    'section',
    { class: 'viz-card retro', 'aria-label': 'Retro', 'aria-busy': String(state.running) },
    h('header', {}, h('h2', {}, 'Retro'), run),
    h('p', { class: 'retro-read' }, summaryOf(data?.retro)),
    failure ? h('p', { class: 'banner retro-error', 'data-tone': 'red', role: 'alert' }, failure) : null,
    shown.length > 0 ? h('ul', { class: 'lessons' }, ...shown.map((l) => lessonOf(l, redraw))) : null,
  );
}
