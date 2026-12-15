// The catch-up row of the Feature view: the merge of the default branch into the parent. It is no ticket.
// A stepper of the runner's steps (`runner/merge/catchup.mjs`), and a panel that opens on a click with the running step.
import { h } from '../../shell/dom.mjs';
import { stepMark } from '../../shell/marks.mjs';
import { keptGateMark } from './gate-mark.mjs';

const TONES = { done: 'green', failed: 'red', died: 'red', waiting: 'amber' };

/** The most merges a catch-up makes: its first, then one each time the base moved (`landCatchUp`). */
const PASSES = 5;

/** The steps of the stepper, in order: `step` is the runner step (`mark`), or the phase for Lock and Done. */
const STEPS = [
  { id: 'lock', name: 'Queue', step: 'waiting' },
  { id: 'deps', name: 'Packages', step: 'deps' },
  { id: 'merge', name: 'Merge', step: 'merging' },
  { id: 'conflicts', name: 'Conflicts', step: 'merger' },
  { id: 'gates', name: 'Gates', step: 'gates' },
  { id: 'resync', name: 'Re-sync', step: 'resync' },
  { id: 'land', name: 'Land', step: 'land' },
  { id: 'done', name: 'Done', step: 'done' },
];

/** Steps a catch-up may pass by: no install, a clean merge, a base that did not move. */
const SKIPPABLE = new Set(['deps', 'merger', 'resync']);

const minutesSince = (since, now) => Math.max(0, Math.floor((now - new Date(since).getTime()) / 60e3));

/** `2s`, `1m 05s`, `1h 02m`. */
export function stepTime(ms) {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) {
    return `${s}s`;
  }
  const m = Math.floor(s / 60);
  if (m < 60) {
    return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  }
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** The time each runner step took, all passes added up; a running step adds nothing. */
function timesOf(steps = []) {
  const times = new Map();
  for (const { step, ms } of steps) {
    if (Number.isFinite(ms)) {
      times.set(step, (times.get(step) ?? 0) + ms);
    }
  }
  return times;
}

/** The runner step the catch-up is at; for an end that failed or died, the last step it began. */
function currentOf({ phase, steps = [] }) {
  if (phase === 'failed' || phase === 'died') {
    return steps.at(-1)?.step ?? 'merging';
  }
  return phase;
}

/** Each step of the stepper with its state: `done`, `run`, `wait`, `fail`, `skip`, `loop` (a pass to come back to) or `todo`. */
export function stepperOf(catchUp) {
  const { phase, steps = [], pass = 1 } = catchUp;
  const ended = phase === 'failed' || phase === 'died';
  const current = currentOf(catchUp);
  const at = STEPS.findIndex((s) => s.step === current);
  const index = at < 0 ? STEPS.findIndex((s) => s.step === 'merging') : at;
  const seen = new Set(steps.map((s) => s.step));
  const times = timesOf(steps);
  return STEPS.map((s, i) => {
    let state = 'todo';
    if (i === index) {
      state = ended ? 'fail' : ({ waiting: 'wait', done: 'done' }[s.step] ?? 'run');
    } else if (s.id === 'lock') {
      state = index > 0 ? 'done' : 'todo';
    } else if (s.id === 'done') {
      state = 'todo';
    } else if (seen.has(s.step)) {
      state = i < index ? 'done' : s.id === 'resync' && pass > 1 ? 'loop' : 'done';
    } else if (i < index && SKIPPABLE.has(s.step)) {
      state = 'skip';
    } else if (i < index) {
      state = 'done';
    }
    const ms = times.get(s.step);
    let time = '';
    if (state === 'run' || state === 'wait') {
      time = 'now';
    } else if (state === 'skip') {
      time = '—';
    } else if (ms !== undefined && state !== 'todo') {
      time = stepTime(ms);
    }
    return { ...s, state, time };
  });
}

/** The status of `catchUp`: its phase; a wait says for which lock, how many are ahead and how long. */
function statusText({ phase, since, waitingOn }, now) {
  if (phase !== 'waiting' || !waitingOn) {
    return phase;
  }
  const { name, ahead = 0 } = waitingOn;
  return `waiting for ${name} (${ahead} ahead, ${minutesSince(waitingOn.since ?? since, now)} min)`;
}

const fromOf = (ref) => String(ref ?? 'main').replace(/^refs\/(?:remotes\/origin|heads)\//u, '');

const mergerText = (agent) => [agent.role, agent.model, agent.lastTool?.name].filter(Boolean).join(' · ');

/** What is merged, and what stands in its way. */
function factsText({ ref, base, commits, overlap, waitingOn, agent, reason }) {
  const tickets = waitingOn?.tickets ?? [];
  return [
    `${fromOf(ref)} -> ${base ?? 'the parent branch'}`,
    commits === undefined ? null : `${commits} commits`,
    overlap === undefined ? null : `${overlap} overlapping files`,
    tickets.length > 0 ? `behind ${tickets.map((n) => `#${n}`).join(', ')}` : null,
    agent ? mergerText(agent) : null,
    reason ?? null,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The title of the panel: what the running step does. */
function titleOf(catchUp) {
  const { phase, base = 'the parent branch', ref, newCommits, pass = 1 } = catchUp;
  const from = fromOf(ref);
  const titles = {
    waiting: `Waiting in the ${catchUp.waitingOn?.name ?? ''} queue`.replace('the  queue', 'a queue'),
    deps: 'Installing packages',
    merging: `Merging ${from} into ${base}`,
    merger: 'The merger settles the conflicts',
    gates: pass > 1 ? `Gates on the merge, pass ${pass} of ${PASSES}` : 'Gates on the merge',
    resync: `${base} moved: merging ${newCommits ?? 'its'} new commits`,
    land: `Moving ${base} to the merge`,
    done: `${base} is up to date with ${from}`,
  };
  const step = STEPS.find((s) => s.step === currentOf(catchUp))?.name ?? 'Merge';
  return titles[phase] ?? `${phase === 'died' ? 'Crashed' : 'Failed'} at ${step}`;
}

/** The facts of the panel: the base, the sha it moved to and the new commits. */
function panelFacts({ base, commits, newCommits, sha, overlap }) {
  return [
    base ? `base ${base}` : null,
    sha ? `at ${sha}` : null,
    commits === undefined ? null : `${commits} commits`,
    newCommits === undefined ? null : `${newCommits} new commits`,
    overlap === undefined ? null : `${overlap} overlapping files`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The place of the gate marks of a catch-up, the same on each redraw. */
const markPlace = ({ base }) => `catchup#${base ?? ''}`;

/** One step of the stepper: its state mark, name and time; Gates holds the mini gate mark while it runs. */
function stepEl(step, catchUp) {
  const mark = step.id === 'gates' && step.state === 'run' && catchUp.gate;
  const sub = step.id === 'resync' && (catchUp.pass ?? 1) > 1 ? `pass ${catchUp.pass} of ${PASSES}` : step.time;
  return h(
    'li',
    { class: 'cu-step', 'data-step': step.id, 'data-s': step.state },
    mark ? keptGateMark(markPlace(catchUp), catchUp.gate, { size: 'mini' }) : stepMark(step.state, step.name),
    h('span', { class: 'name' }, step.name),
    h('small', {}, sub),
  );
}

/** The commands of the gate: those before it passed, it runs, those after it are to come. */
function commandsEl({ gate, cmds = [] }) {
  const list = cmds.length > 0 ? cmds : [gate.cmd];
  const at = cmds.length > 0 ? gate.i - 1 : 0;
  const state = (i) => {
    if (i < at || gate.mode === 'pass') {
      return 'done';
    }
    if (i > at) {
      return 'todo';
    }
    return gate.mode === 'fail' ? 'fail' : 'run';
  };
  return h(
    'ol',
    { class: 'cu-cmds' },
    ...list.map((cmd, i) => h('li', { 'data-s': state(i) }, stepMark(state(i)), h('code', { title: cmd }, cmd))),
  );
}

/** The time of each step that ended, all passes added up, in the order of the stepper. */
function timesEl({ steps = [] }) {
  const times = timesOf(steps);
  const ended = STEPS.filter((s) => times.has(s.step));
  return h(
    'dl',
    { class: 'cu-times' },
    ...(ended.length > 0
      ? ended.flatMap((s) => [h('dt', {}, s.name), h('dd', {}, stepTime(times.get(s.step)))])
      : [h('dt', { class: 'none' }, 'nothing finished yet')]),
  );
}

/** The merger line: who settles the conflicts, or that none was needed. */
function mergerLine({ agent, phase, steps = [] }) {
  if (agent) {
    return h('p', { class: 'cu-merger', 'data-live': '' }, `merger: ${mergerText(agent)}`);
  }
  if (steps.some((s) => s.step === 'merger')) {
    return h('p', { class: 'cu-merger' }, 'merger: settled the conflicts');
  }
  return phase === 'waiting' || phase === 'deps' ? null : h('p', { class: 'cu-merger' }, 'merger: not needed');
}

/** The panel of the running step: title and facts, the gate with its commands, the log ticker, merger and times. */
function panelEl(catchUp) {
  const { gate, lines = [] } = catchUp;
  return h(
    'div',
    { class: 'cu-panel' },
    h(
      'div',
      { class: 'cu-now' },
      h('div', { class: 'cu-head' }, h('b', {}, titleOf(catchUp)), h('span', { class: 'facts' }, panelFacts(catchUp))),
      gate
        ? h('div', { class: 'cu-gate' }, keptGateMark(markPlace(catchUp), gate, { size: 'big' }), commandsEl(catchUp))
        : null,
      h('ol', { class: 'cu-ticker', 'aria-live': 'off' }, ...lines.map((line) => h('li', {}, line))),
    ),
    h('div', { class: 'cu-detail' }, mergerLine(catchUp), h('h4', {}, 'Time per step'), timesEl(catchUp)),
  );
}

/** The children of the row of `catchUp`. */
function rowKids(catchUp, now) {
  const { phase, failedTests = [], tail } = catchUp;
  const failed = failedTests.map((name) => h('li', {}, name));
  const stepper = stepperOf(catchUp).map((step) => stepEl(step, catchUp));
  return [
    h(
      'details',
      { class: 'cu-open' },
      h(
        'summary',
        { class: 'cu-row' },
        h('b', {}, 'Catch-up'),
        h('span', { class: 'chip', 'data-tone': TONES[phase] ?? 'blue' }, statusText(catchUp, now)),
        h('ol', { class: 'stepper' }, ...stepper),
        h('span', { class: 'facts' }, factsText(catchUp)),
      ),
      panelEl(catchUp),
    ),
    failed.length > 0 ? h('ul', {}, ...failed) : null,
    tail ? h('details', { class: 'cu-tail' }, h('summary', {}, 'Gate output'), h('pre', {}, tail)) : null,
  ].filter(Boolean);
}

/** The tone of the banner of a catch-up: red when it failed or died, amber while it waits, blue otherwise. */
const bannerTone = (phase) => ({ failed: 'red', died: 'red', waiting: 'amber' })[phase] ?? 'blue';

/** The row of `catchUp`, from `parents[n].catchUp` of the model. */

export function catchUpRow(catchUp, now = Date.now()) {
  return h(
    'section',
    { class: 'banner catch-up', 'data-phase': catchUp.phase, 'data-tone': bannerTone(catchUp.phase) },
    ...rowKids(catchUp, now),
  );
}

/** Puts `catchUp` on row `el` in place: a panel or gate output the owner opened stays open. */
export function updateCatchUpRow(el, catchUp, now = Date.now()) {
  const open = new Set(
    [...el.querySelectorAll(':scope > details')]
      .filter((d) => d.hasAttribute('open'))
      .map((d) => d.getAttribute('class')),
  );
  const kids = rowKids(catchUp, now);
  for (const kid of kids) {
    if (kid.localName === 'details' && open.has(kid.getAttribute('class'))) {
      kid.setAttribute('open', '');
    }
  }
  el.setAttribute('data-phase', catchUp.phase);
  el.setAttribute('data-tone', bannerTone(catchUp.phase));
  el.replaceChildren(...kids);
  return el;
}
