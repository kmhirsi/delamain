import { h } from '../../shell/dom.mjs';

const POLL_MS = 1000;
const IDLE_MS = 5000;
const FRESH_MS = 15 * 60e3;
const READING_MOST = 8;
const EARLIER_MOST = 5;
const FEED_SHOWN = 14;

const KINDS = {
  map: {
    name: 'Map',
    sub: 'An agent reads the repo and drafts docs/MAP.md. Nothing is written until you accept.',
    how: 'How the map is drafted',
    flow: [
      'Delamain reads the tracked files and the current docs/MAP.md itself: no agent, no cost.',
      'It lists what the map misses and gives the agent only that, with the map-codebase skill.',
      'The agent opens files and answers with the whole new map.',
      'Delamain checks the answer and reads the repo as if the draft were written, to mark what changed.',
      'You accept or discard. Nothing is written before you accept.',
    ],
  },
  stories: {
    name: 'Stories',
    sub: 'An agent reads the docs and the app and drafts docs/STORIES.md. Nothing is written until you accept.',
    how: 'How the stories are drafted',
    flow: [
      'Delamain reads docs/MAP.md, docs/STORIES.md and the places a walk of the app reached: no agent, no cost.',
      'It lists the gaps: surfaces with no story, and steps whose file is gone.',
      'The agent reads the code behind each gap and answers with the whole stories doc and notes to check.',
      'Delamain traces each new and changed story on the map.',
      'You accept, ask for changes (the agent runs again with your words), or discard.',
    ],
  },
};

const STATUS = {
  running: ['blue', 'Running'],
  review: ['amber', 'Waiting for your review'],
  accepted: ['green', 'Accepted'],
  nothing: ['green', 'Nothing to change'],
  discarded: [null, 'Discarded'],
  revised: [null, 'Redrafted'],
  failed: ['red', 'Failed'],
  stopped: ['red', 'Stopped: the Web UI closed during the run'],
};

const state = {
  runs: [],
  timer: null,
  asking: false,
  waiting: 0,
  seen: '',
  redraw: () => {},
  join: () => {},
  hasDraft: () => true,
  box: null,
  feed: null,
  hows: {},
};

export const money = (usd) => (usd > 0 && usd < 0.005 ? 'under $0.01' : `$${(usd ?? 0).toFixed(2)}`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function duration(ms) {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 10) {
    return `${seconds.toFixed(1)} s`;
  }
  if (seconds < 60) {
    return `${Math.round(seconds)} s`;
  }
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes} m ${String(Math.floor(seconds % 60)).padStart(2, '0')} s`
    : `${Math.floor(minutes / 60)} h ${minutes % 60} m`;
}

export function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function ago(at, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(at)) / 60e3);
  if (!(minutes >= 1)) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours} h ago`;
  }
  return hours < 48 ? 'yesterday' : `${Math.round(hours / 24)} days ago`;
}

export function modelWords(run) {
  if (!run.model) {
    return null;
  }
  const tier = /^tier(?<n>\d)$/u.exec(run.model);
  if (tier) {
    return `Tier ${tier.groups.n} model`;
  }
  return run.mode === 'update' && !run.revise ? `Cheapest model · ${run.model}` : run.model;
}

export function runName(run) {
  let how = 'update';
  if (run.revise) {
    how = 'redraft';
  } else if (run.mode === 'first') {
    how = 'first draft';
  }
  return `${KINDS[run.kind]?.name ?? run.kind} · ${how}`;
}

export function currentRun(runs, now = Date.now()) {
  const [last] = runs;
  if (!last) {
    return null;
  }
  if (last.status === 'running' || last.status === 'review') {
    return last;
  }
  return now - Date.parse(last.endedAt ?? last.startedAt) < FRESH_MS ? last : null;
}

export function readingFiles(run) {
  if (run?.status !== 'running') {
    return [];
  }
  const files = [];
  for (const row of (run.feed ?? []).toReversed()) {
    if (row.file && !files.includes(row.file)) {
      files.push(row.file);
    }
    if (files.length === READING_MOST) {
      break;
    }
  }
  return files;
}

export function readingWork() {
  const files = readingFiles(state.runs[0]);
  return files.length === 0
    ? []
    : [{ n: 'agent', tag: 'Agent reads here', short: 'reads', roles: [], places: [{ part: null, area: null, files }] }];
}

function statusChip(run, now) {
  let [tone, words] = STATUS[run.status] ?? [null, run.status];
  if (run.status === 'running') {
    words = `Running · ${duration(now - Date.parse(run.startedAt))}`;
  } else if (run.status === 'review' && !state.hasDraft(run.kind)) {
    [tone, words] = [null, 'Not reviewed: run it again to see the draft'];
  } else if (run.endedAt && run.status !== 'review') {
    words = `${words} · ${duration(Date.parse(run.endedAt) - Date.parse(run.startedAt))}`;
  }
  return h('span', { class: 'chip', ...(tone ? { 'data-tone': tone } : {}) }, words);
}

function facts(run, now) {
  const model = modelWords(run);
  const free = !model && run.status !== 'running' && !(run.costUsd > 0);
  return h(
    'div',
    { class: 'cb-run-facts' },
    statusChip(run, now),
    model ? h('span', { class: 'chip' }, model) : null,
    free ? h('span', { class: 'chip' }, 'No agent · free') : null,
    free ? null : h('span', { class: 'chip' }, `${money(run.costUsd)}${run.status === 'running' ? ' so far' : ''}`),
    run.tools > 0 ? h('span', { class: 'chip' }, plural(run.tools, 'tool call')) : null,
  );
}

function stepTime(step, now) {
  if (step.state === 'running' || (step.state === 'waiting' && step.startedAt)) {
    return duration(now - Date.parse(step.startedAt));
  }
  return step.startedAt && step.endedAt ? duration(Date.parse(step.endedAt) - Date.parse(step.startedAt)) : '';
}

function steps(run, now) {
  return h(
    'ol',
    { class: 'cb-run-steps', 'aria-label': 'Steps' },
    ...run.steps.map((step) =>
      h(
        'li',
        { 'data-state': step.state },
        h('span', { class: 'cb-run-dot', 'aria-hidden': 'true' }),
        h('b', {}, step.name),
        h('span', { class: 'cb-run-t' }, stepTime(step, now)),
        h('span', { class: 'cb-run-what' }, step.detail || step.what),
      ),
    ),
  );
}

function feedOf(run) {
  const rows = (run.feed ?? []).slice(-FEED_SHOWN);
  state.feed ??= h('ul', { class: 'cb-run-feed', 'aria-label': 'What the agent does', tabindex: '0' });
  if (rows.length === 0) {
    return null;
  }
  const atEnd = state.feed.scrollTop + state.feed.clientHeight >= state.feed.scrollHeight - 4;
  const start = Date.parse(run.startedAt);
  state.feed.replaceChildren(
    ...rows.map((row, at) =>
      h(
        'li',
        run.status === 'running' && at === rows.length - 1 ? { 'data-now': '' } : {},
        h('span', { class: 'cb-run-t' }, row.t ? clock(Date.parse(row.t) - start) : ''),
        h('span', { class: 'cb-run-verb' }, row.verb),
        h('span', row.verb === 'thinks' ? { class: 'cb-run-say' } : { class: 'cb-run-one', title: row.text }, row.text),
      ),
    ),
  );
  if (atEnd) {
    queueMicrotask(() => {
      state.feed.scrollTop = state.feed.scrollHeight;
    });
  }
  return state.feed;
}

function howOf(kind) {
  const about = KINDS[kind];
  state.hows[kind] ??= h(
    'details',
    { class: 'cb-run-how' },
    h('summary', {}, about.how),
    h('ol', {}, ...about.flow.map((line) => h('li', {}, line))),
  );
  return state.hows[kind];
}

function earlier(runs, now) {
  return runs.length === 0
    ? null
    : h(
        'section',
        { class: 'cb-run-earlier', 'aria-label': 'Earlier runs' },
        h('h3', {}, 'Earlier runs'),
        h(
          'ul',
          {},
          ...runs.map((run) =>
            h(
              'li',
              {},
              h('span', {}, runName(run)),
              h(
                'span',
                {},
                [
                  (STATUS[run.status]?.[1] ?? run.status).split(':')[0].toLowerCase(),
                  money(run.costUsd),
                  ago(run.startedAt, now),
                ].join(' · '),
              ),
            ),
          ),
        ),
      );
}

export function runItems(runs, now = Date.now()) {
  const run = currentRun(runs, now);
  const rest = runs.filter((one) => one !== run).slice(0, EARLIER_MOST);
  if (!run) {
    return rest.length === 0 ? [] : [earlier(rest, now)];
  }
  const about = KINDS[run.kind] ?? { sub: '' };
  return [
    h('header', {}, h('h2', {}, run.title), h('p', { class: 'cb-run-sub' }, about.sub)),
    facts(run, now),
    run.error ? h('p', { class: 'banner', 'data-size': 'line', 'data-tone': 'red', role: 'alert' }, run.error) : null,
    steps(run, now),
    feedOf(run),
    KINDS[run.kind] ? howOf(run.kind) : null,
    earlier(rest, now),
  ].filter(Boolean);
}

export function runBox() {
  state.box ??= h('section', { class: 'cb-run', 'aria-label': 'What Delamain is doing', 'aria-live': 'polite' });
  return state.box;
}

export const runShown = () => state.runs.length > 0;

function paint() {
  const items = runItems(state.runs);
  runBox().replaceChildren(...items);
  runBox().hidden = items.length === 0;
}

function later(ms) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    state.timer = null;
    void fetchRuns();
  }, ms);
}

function schedule() {
  if (state.waiting > 0 || state.runs.some((run) => run.status === 'running')) {
    later(POLL_MS);
  } else if (/^#codebase\b/u.test(globalThis.location?.hash ?? '')) {
    later(IDLE_MS);
  } else {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

function took(runs) {
  state.runs = Array.isArray(runs) ? runs : [];
  paint();
  for (const run of state.runs.filter((one) => one.status === 'running' && one.here && !one.revise)) {
    state.join(run.kind, run.mode);
  }
  const seen = JSON.stringify([
    state.runs.length > 0,
    state.runs[0]?.id,
    state.runs[0]?.status,
    readingFiles(state.runs[0]),
  ]);
  if (seen !== state.seen) {
    state.seen = seen;
    state.redraw();
  }
  schedule();
}

async function fetchRuns() {
  if (state.asking) {
    return;
  }
  state.asking = true;
  try {
    const response = await fetch('/codebase/runs');
    if (response.ok) {
      const { runs } = await response.json();
      state.asking = false;
      took(runs);
      return;
    }
  } catch {}
  state.asking = false;
  schedule();
}

export function watchRuns({ redraw, join, hasDraft }) {
  Object.assign(state, { redraw, join, hasDraft });
  if (state.timer === null) {
    void fetchRuns();
  }
}

export function runStarted() {
  state.waiting += 1;
  later(POLL_MS / 2);
}

export function runEnded() {
  state.waiting = Math.max(0, state.waiting - 1);
  void fetchRuns();
}

export async function discardRun(kind) {
  try {
    const response = await fetch('/codebase/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ discard: kind }),
    });
    if (response.ok) {
      took((await response.json()).runs);
    }
  } catch {}
}
