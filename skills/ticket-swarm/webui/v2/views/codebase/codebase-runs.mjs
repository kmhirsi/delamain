import { h } from '../../shell/dom.mjs';
import { ago, duration, runPanel } from '../../shell/run-panel.mjs';
import { notRun } from '../../shell/toast.mjs';

export { ago, clock, duration } from '../../shell/run-panel.mjs';

const POLL_MS = 1000;
const IDLE_MS = 5000;
const FRESH_MS = 15 * 60e3;
const READING_MOST = 8;
const EARLIER_MOST = 5;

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
};

const panel = runPanel({ name: 'cb-run', label: 'What Delamain is doing', feedLabel: 'What the agent does' });

export const money = (usd) => (usd > 0 && usd < 0.005 ? 'under $0.01' : `$${(usd ?? 0).toFixed(2)}`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function modelWords(run) {
  if (!run.model) {
    return null;
  }
  if (run.way === 'shards') {
    return 'Tier 1 shards · Tier 2 top run';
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
    how = run.way === 'shards' ? 'first draft in shards' : 'first draft';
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

export function runItems(runs, now = Date.now()) {
  const run = currentRun(runs, now);
  const earlier = runs
    .filter((one) => one !== run)
    .slice(0, EARLIER_MOST)
    .map((one) => ({
      name: runName(one),
      words: [
        (STATUS[one.status]?.[1] ?? one.status).split(':')[0].toLowerCase(),
        money(one.costUsd),
        ago(one.startedAt, now),
      ].join(' · '),
    }));
  return panel.items({
    run,
    title: run?.title,
    sub: KINDS[run?.kind]?.sub ?? '',
    facts: run ? facts(run, now) : null,
    how: KINDS[run?.kind] ?? null,
    earlier,
    now,
  });
}

export const runBox = () => panel.box();

export const runShown = () => state.runs.length > 0;

export function liveRun() {
  const [last] = state.runs;
  return ['running', 'review'].includes(last?.status) ? last.id : null;
}

function paint() {
  panel.paint(runItems(state.runs));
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
    state.join(run.kind, run.mode, run.way);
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
  } catch (error) {
    notRun('Discard', error);
  }
}
