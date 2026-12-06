// The catch-up row of the Feature view: the merge of the default branch into the parent. It is no ticket.
import { h } from './dom.mjs';

const TONES = { done: 'green', failed: 'red', died: 'red', waiting: 'amber' };

const minutesSince = (since, now) => Math.max(0, Math.floor((now - new Date(since).getTime()) / 60e3));

/** The status of `catchUp`: its phase; a wait says for which lock, how many are ahead and how long. */
function statusText({ phase, since, waitingOn }, now) {
  if (phase !== 'waiting' || !waitingOn) {
    return phase;
  }
  const { name, ahead = 0 } = waitingOn;
  return `waiting for ${name} (${ahead} ahead, ${minutesSince(waitingOn.since ?? since, now)} min)`;
}

/** What is merged, and what stands in its way. */
function factsText({ ref, base, commits, overlap, waitingOn, agent, reason }) {
  const from = String(ref ?? 'main').replace(/^refs\/(?:remotes\/origin|heads)\//u, '');
  const tickets = waitingOn?.tickets ?? [];
  return [
    `${from} -> ${base ?? 'the parent branch'}`,
    commits === undefined ? null : `${commits} commits`,
    overlap === undefined ? null : `${overlap} overlapping files`,
    tickets.length > 0 ? `behind ${tickets.map((n) => `#${n}`).join(', ')}` : null,
    agent ? [agent.role, agent.model, agent.lastTool?.name].filter(Boolean).join(' · ') : null,
    reason ?? null,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The row of `catchUp`, from `parents[n].catchUp` of the model. */
export function catchUpRow(catchUp, now = Date.now()) {
  const { phase, failedTests = [], tail } = catchUp;
  const failed = failedTests.map((name) => h('li', {}, name));
  return h(
    'section',
    { class: 'catch-up', 'data-phase': phase },
    h('b', {}, 'Catch-up'),
    h('span', { class: 'chip', 'data-tone': TONES[phase] ?? 'blue' }, statusText(catchUp, now)),
    h('span', { class: 'facts' }, factsText(catchUp)),
    failed.length > 0 ? h('ul', {}, ...failed) : null,
    tail ? h('details', {}, h('summary', {}, 'Gate output'), h('pre', {}, tail)) : null,
  );
}
