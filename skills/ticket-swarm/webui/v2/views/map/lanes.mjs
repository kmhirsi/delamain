// What the Map says about a feature of the view model: the states of its tickets, its runner and its due
// action. No DOM.
import { stepperOf } from '../feature/catch-up.mjs';
import { h } from '../../shell/dom.mjs';
import { landingView } from '../../../inbox/webui-landing.mjs';

const DONE = new Set(['done', 'closed', 'Done']);
const STOPPED = new Set(['blocked', 'exhausted', 'critical']);
const RUNNING = new Set(['running', 'resume', 'In progress']);

/** The states of a ticket on the Map, in the order of the state bar: the word and the colour token. */
export const STATES = {
  done: { word: 'done', color: 'green' },
  review: { word: 'in review', color: 'purple' },
  progress: { word: 'in progress', color: 'blue' },
  need: { word: 'needs you', color: 'amber' },
  stopped: { word: 'stopped', color: 'red' },
  ready: { word: 'ready', color: 'text' },
  blocked: { word: 'blocked', color: 'grey' },
};

export const isDone = (t) => DONE.has(t.state);

/** The state of ticket `t` among its `siblings`. */
export function ticketState(t, siblings = []) {
  if (isDone(t)) {
    return 'done';
  }
  if (STOPPED.has(t.phase)) {
    return 'stopped';
  }
  // `asks`: the inbox has an item of the ticket.
  if (t.phase === 'permission' || t.asks) {
    return 'need';
  }
  if (t.state === 'In review' || t.status === 'In review') {
    return 'review';
  }
  if (RUNNING.has(t.state)) {
    return 'progress';
  }
  const held = siblings.some((o) => t.blockedBy?.includes(o.n) && !isDone(o));
  return held || t.status === 'Backlog' ? 'blocked' : 'ready';
}

/** The runs of a feature: its own keys, and each run that holds one of its tickets. */
export function runsOf(feature, runs) {
  const own = new RegExp(`^p${feature.n}(?:-catchup)?$`, 'u');
  const held = new Set(feature.tickets.map((t) => t.run));
  return runs.filter((r) => !r.old && (own.test(r.key) || held.has(r.key)));
}

const MINUTE = 60e3;

/** The time since `at` in one unit; empty for no date. */
export function age(at, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(at)) / MINUTE);
  if (!Number.isFinite(minutes) || minutes < 0) {
    return '';
  }
  const steps = [
    [60, 'm', 1],
    [60 * 24, 'h', 60],
    [60 * 24 * 14, 'd', 60 * 24],
    [Infinity, 'wk', 60 * 24 * 7],
  ];
  const [, unit, size] = steps.find(([below]) => minutes < below);
  return `${Math.floor(minutes / size)} ${unit} ago`;
}

/**
 * The one action that is due, or null. An orchestrator that is live does the work: nothing is due then. A dead
 * runner is its work too, or an item of the Inbox.
 */
function dueAction({ feature, live, died, orchestrated }) {
  const { pr, lane, tickets } = feature;
  if (live || orchestrated) {
    return pr?.state === 'OPEN' && !live ? 'review' : null;
  }
  if (died || feature.terminal) {
    return null;
  }
  if (pr?.state === 'OPEN') {
    return 'review';
  }
  return lane === 'planned' && tickets.some((t) => !isDone(t)) ? 'start' : null;
}

/** The landing of `feature` to show; null with no record, and while a ticket is open (the record is old). */
export function landingOf(feature, now = Date.now()) {
  return (feature.tickets ?? []).every(isDone) ? landingView(feature.landing, now) : null;
}

function chipOf({ feature, mine, live, died }) {
  const pause = died ? null : mine.find((r) => r.pause)?.pause;
  if (pause) {
    const why = pause.reason || (pause.by === 'auto' ? 'waits for a slot' : `by ${pause.by ?? 'you'}`);
    return { tone: 'grey', text: `paused: ${why}` };
  }
  const landing = landingOf(feature);
  if (landing?.chip) {
    return { tone: landing.tone === 'bad' ? 'red' : 'blue', text: landing.chip };
  }
  if (live) {
    return { tone: 'blue', text: 'live' };
  }
  if (!died && mine.some((r) => r.restarting)) {
    return { tone: 'grey', text: 'restarting' };
  }
  if (died) {
    return { tone: 'red', text: `runner crashed ${age(died.changedAt)}`.trim() };
  }
  if (feature.pr?.state === 'OPEN') {
    return { tone: 'purple', text: `PR #${feature.pr.n} waits for you` };
  }
  if (feature.lane === 'live') {
    return { tone: 'blue', text: 'live elsewhere' };
  }
  const started = mine.length > 0 || feature.tickets.some((t) => t.run || isDone(t));
  return { tone: 'grey', text: started ? 'not running' : 'not started' };
}

/**
 * The mini stepper banner of a parent that is catching up: a dot per step (the running one pulses), then the
 * running step with its time, `pass N` in a re-sync, and for an end that failed or died the step it failed at.
 */
export function catchUpBanner(catchUp) {
  const { phase, pass = 1 } = catchUp;
  const ended = phase === 'failed' || phase === 'died';
  const steps = stepperOf(catchUp);
  const now = steps.find((s) => ['run', 'wait', 'fail'].includes(s.state)) ?? steps[0];
  const sub = now.state === 'fail' ? '' : now.time;
  const text = [ended ? `${phase === 'died' ? 'Died' : 'Failed'} at ${now.name}` : now.name, sub]
    .filter(Boolean)
    .join(' · ');
  const dots = steps.map((s) => h('i', { class: 'dot', 'data-s': s.state, title: s.name }));
  return h(
    'a',
    {
      class: 'banner map-banner',
      'data-size': 'line',
      'data-tone': { waiting: 'amber', failed: 'red', died: 'red' }[phase] ?? 'blue',
      'data-phase': phase,
      'aria-label': `Catch-up: ${text}`,
    },
    h('span', { class: 'mini-steps' }, ...dots),
    h('span', { class: 'banner-text' }, text),
    pass > 1 ? h('span', { class: 'banner-pass' }, `pass ${pass}`) : null,
  );
}

/** The look of a lane: the worst first. */
function kindOf({ feature, live, died }) {
  if (died) {
    return 'died';
  }
  if (live || feature.lane === 'live') {
    return 'live';
  }
  if (feature.pr?.state === 'OPEN') {
    return 'pr';
  }
  return feature.lane === 'needs-you' ? 'need' : 'planned';
}

/** The inbox items of `feature`: those of its tickets, and those of its runs that name no ticket. */
function itemsOf(feature, mine, inbox = []) {
  const own = new RegExp(`^p${feature.n}(?:-catchup)?$`, 'u');
  const tickets = new Set(feature.tickets.map((t) => t.n));
  const keys = new Set(mine.map((r) => r.key));
  return inbox.filter((i) => (i.ticket ? tickets.has(i.ticket) : own.test(i.key) || keys.has(i.key)));
}

/**
 * The first blocking check that fails, else the first blocking warning: while there is one, Start is off for new
 * runs. Null when there is none.
 * @param {{ health?: { checks?: { title: string, blocking: boolean, status: string }[] } | null,
 *   warnings?: { title?: string, blocking?: boolean }[] } | null} model
 */
export function blockingFailOf(model) {
  const check = model?.health?.checks?.find((c) => c.blocking && c.status === 'fail');
  return check ?? model?.warnings?.find((w) => w.blocking) ?? null;
}

/**
 * The head of the lane of `feature`.
 * @param {object} feature a feature of the view model
 * @param {{ runs?: object[], run?: object | null, inbox?: object[],
 *   webui?: { selected?: string, orchestrators?: object[] } }} model
 */
export function laneInfo(feature, model) {
  const mine = runsOf(feature, model.runs ?? []);
  const live = mine.some((r) => r.live);
  const died = live ? null : (mine.find((r) => r.died) ?? null);
  const orchestrated = Boolean(model.webui?.orchestrators?.some((o) => o.parent === feature.n && o.live));
  const asking = feature.tickets.filter((t) => ['need', 'stopped'].includes(ticketState(t))).length;
  // Only the selected run comes with its agents.
  const selected = mine.some((r) => r.key === model.webui?.selected);
  const agents = selected ? (model.run?.agents ?? []).filter((a) => a.state !== 'free').length : 0;
  const catching = ![undefined, 'done'].includes(model.parents?.[feature.n]?.catchUp?.phase);
  const context = { feature, mine, live: live || catching, died, orchestrated };
  return {
    live,
    kind: kindOf(context),
    // `chip` of a feature says what its orchestrator does (see `markOrchestration`): it goes first.
    chip: feature.chip ?? chipOf(context),
    // A catch-up that is over and done shows no banner.
    catchUp: [undefined, 'done'].includes(model.parents?.[feature.n]?.catchUp?.phase)
      ? null
      : model.parents[feature.n].catchUp,
    terminal: feature.terminal === true,
    needs: Math.max(feature.lane === 'needs-you' ? Math.max(1, asking) : 0, itemsOf(feature, mine, model.inbox).length),
    agents,
    action: dueAction(context),
  };
}

/** The filters of the Map, each with the lanes it keeps. `shipped` keeps no lane. */
export const FILTERS = [
  { id: 'all', name: 'All', keeps: () => true },
  { id: 'live', name: 'Live', keeps: (feature, info) => info.live || info.kind === 'live' },
  { id: 'needs', name: 'Needs you', keeps: (feature, info) => feature.lane === 'needs-you' || info?.needs > 0 },
  { id: 'planned', name: 'Planned', keeps: (feature) => feature.lane === 'planned' },
  { id: 'shipped', name: 'Shipped', keeps: () => false },
];
