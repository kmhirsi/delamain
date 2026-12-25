import { agentsOf, haltOf, isHuman, lookOf } from '../feature/node.mjs';
import { stepperOf } from '../feature/catch-up.mjs';
import { isDone, landingOf, laneInfo } from '../map/lanes.mjs';
import { landingPhase } from '../../../inbox/webui-landing.mjs';
import { targetWarning } from '../../shell/status.mjs';

export const GROUPS = { you: 'Waits for you', run: 'Running', next: 'Up next', past: 'Shipped' };
const LOOSE = 'loose';
const RANK = Object.keys(GROUPS);
const ORDER = ['done', 'run', 'need', 'wait'];
const LANDING = new Set(['run', 'fixing']);
const HELD = new Set(['held', 'died']);
const MINUTE = 60e3;

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

const idOf = ({ n }) => (n === 0 ? LOOSE : String(n));

function looseFeature(tickets) {
  return {
    n: 0,
    title: 'Tickets on their own',
    status: null,
    pr: null,
    base: 'main',
    landing: null,
    lane: null,
    tickets,
    done: tickets.filter(isDone).length,
    total: tickets.length,
    costUsd: tickets.reduce((sum, t) => sum + (t.costUsd || 0), 0),
  };
}

function humanKind({ demo, turn }) {
  if (demo?.state === 'run') {
    return 'run';
  }
  const stuck = ['gaps', 'blocked'].includes(demo?.state) && !demo.fixes;
  return turn || stuck ? 'need' : 'wait';
}

export function kindOf(ticket, look) {
  if (look === 'done') {
    return 'done';
  }
  if (isHuman(ticket) && ['held', 'needs', 'ready'].includes(look)) {
    return humanKind(ticket);
  }
  if (['progress', 'review'].includes(look)) {
    return 'run';
  }
  return ['needs', 'stopped'].includes(look) ? 'need' : 'wait';
}

function span(ms) {
  const minutes = Math.floor(ms / MINUTE);
  if (!Number.isFinite(minutes) || minutes < 1) {
    return '';
  }
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export const since = (at, now = Date.now()) => span(now - Date.parse(at));

function groupOf({ needs, asks, phase, info, dropped }) {
  if (needs.length > 0 || asks || phase === 'ready' || HELD.has(phase) || info.kind === 'died' || dropped) {
    return 'you';
  }
  return LANDING.has(phase) || info.live || info.kind === 'live' || info.catchUp ? 'run' : 'next';
}

export function catchUpState(catchUp) {
  const ended = ['failed', 'died'].includes(catchUp.phase);
  const at = stepperOf(catchUp).find((s) => ['run', 'wait', 'fail'].includes(s.state));
  return { failed: ended, step: at?.name ?? '' };
}

function needWord({ needs, kinds, feature }) {
  const mine = feature.tickets.filter((t) => needs.includes(t.n));
  if (mine.length === 1 && isHuman(mine[0]) && kinds.get(mine[0].n) === 'need') {
    return 'Your turn';
  }
  return `${plural(needs.length, 'ticket')} ${needs.length === 1 ? 'needs' : 'need'} you`;
}

const PUBLISHED = {
  published: { tone: 'purple', word: 'Pull request open' },
  merged: { tone: 'green', word: 'Merged' },
};

const LANDED = {
  ready: { tone: 'purple', word: 'Ready for you' },
  held: { tone: 'red', word: 'The landing stopped' },
  died: { tone: 'red', word: 'The landing stopped' },
  merged: { tone: 'green', word: 'Merged' },
};

const PAUSED = 'Paused';
const PAUSING = 'Pausing…';

function pauseLeft({ stopping }) {
  const { agents = [], tests = [], orchestrator = false } = stopping ?? {};
  return [
    ...agents.map(({ role, ticket }) => `the ${role} of #${ticket}`),
    ...tests.map((n) => (n ? `the tests of #${n}` : 'a test run')),
    ...(orchestrator ? ['the orchestrator'] : []),
  ];
}

export function pauseState(pause, why) {
  const left = pauseLeft(pause);
  if (left.length === 0) {
    return { tone: 'amber', word: PAUSED, title: why };
  }
  const words = pause.mode === 'hard' ? 'Still stopping' : 'Still finishing';
  return { tone: 'amber', word: PAUSING, title: `${words}: ${left.join(', ')}` };
}

function stateOf(context, now = Date.now()) {
  const { feature, info, needs, phase, landing, run } = context;
  if (info.kind === 'died') {
    return { tone: 'red', word: 'The runner stopped' };
  }
  if (run?.pause) {
    return pauseState(run.pause, info.chip.text);
  }
  if (needs.length > 0) {
    return { tone: 'amber', word: needWord(context), live: info.live };
  }
  if (context.asks) {
    return { tone: 'amber', word: 'Asks you', live: info.live };
  }
  if (info.catchUp) {
    const { failed, step } = catchUpState(info.catchUp);
    return failed
      ? { tone: 'red', word: 'The catch-up failed' }
      : { tone: 'blue', word: 'Catching up', time: step, live: true };
  }
  if (context.publish) {
    return PUBLISHED[context.publish.state] ?? { tone: 'purple', word: 'Ready to publish' };
  }
  if (LANDED[phase]) {
    return LANDED[phase];
  }
  if (LANDING.has(phase)) {
    return { tone: 'blue', word: 'Landing', time: since(feature.landing.since, now), title: landing.label, live: true };
  }
  if (context.dropped) {
    return { tone: 'amber', word: 'Not landing' };
  }
  if (info.live) {
    return { tone: 'blue', word: 'Running', live: true };
  }
  if (info.kind === 'live') {
    return { tone: 'blue', word: 'Running elsewhere', live: true };
  }
  return { tone: 'grey', word: feature.done > 0 || run ? 'Not running' : 'Not started' };
}

function dueOf({ feature, info, needs, asks, phase, dropped, kinds, publish }) {
  if (info.kind === 'died') {
    return { act: 'restart', word: 'Restart' };
  }
  if (needs.length > 0) {
    const [n] = needs;
    const human = isHuman(feature.tickets.find((t) => t.n === n)) && kinds.get(n) === 'need';
    return { act: 'ticket', word: human ? 'Look' : 'See why', n };
  }
  if (asks) {
    return { act: 'answer', word: 'Answer', id: asks };
  }
  if (publish) {
    return PUBLISHED[publish.state] ? null : { act: 'landing', word: 'Publish' };
  }
  if (phase === 'ready') {
    return { act: 'review', word: 'Review' };
  }
  if (HELD.has(phase)) {
    return { act: 'landing', word: 'See why' };
  }
  if (dropped) {
    return { act: 'land', word: 'Land' };
  }
  if (info.catchUp && catchUpState(info.catchUp).failed) {
    return { act: 'catchup', word: 'See why' };
  }
  return info.action === 'start' && !info.terminal ? { act: 'start', word: 'Delegate' } : null;
}

export function countOf({ feature, phase }) {
  const words = {
    ready: 'Ready',
    merged: 'Merged',
    run: 'Landing',
    fixing: 'Landing',
    held: 'Landing',
    died: 'Landing',
  };
  return words[phase] ?? `${feature.done} of ${feature.total}`;
}

export function contextOf(feature, model, now = Date.now()) {
  const looks = new Map(feature.tickets.map((t) => [t.n, lookOf(t, feature.tickets)]));
  const kinds = new Map(feature.tickets.map((t) => [t.n, kindOf(t, looks.get(t.n))]));
  const info = laneInfo(feature, model);
  const ended = feature.total > 0 && feature.tickets.every(isDone);
  const phase = ended ? landingPhase(feature.landing, now) : null;
  const context = {
    feature,
    model,
    looks,
    kinds,
    info,
    phase,
    landing: phase ? landingOf(feature, now) : null,
    lands: feature.n !== 0,
    publish: ended ? (feature.publish ?? null) : null,
    dropped: !phase && Boolean(model.inbox?.some((i) => i.kind === 'land' && i.key === `p${feature.n}`)),
    run: model.runs?.find((r) => r.key === `p${feature.n}`) ?? null,
    asks: model.inbox?.find((i) => i.kind === 'question' && !i.ticket && i.key === `p${feature.n}`)?.id ?? null,
    needs: feature.tickets.filter((t) => kinds.get(t.n) === 'need').map((t) => t.n),
    warning: targetWarning(feature),
    agents: (t) => (haltOf(t, model) ? [] : agentsOf(t, model)),
  };
  const rank = (t) => ORDER.indexOf(kinds.get(t.n));
  return Object.assign(context, {
    group: groupOf(context),
    state: stateOf(context, now),
    due: dueOf(context),
    order: feature.tickets.toSorted((a, b) => rank(a) - rank(b)).map((t) => t.n),
    working: info.live || LANDING.has(phase) || Boolean(info.catchUp && !catchUpState(info.catchUp).failed),
  });
}

export function contextsOf(model, now = Date.now()) {
  const loose = model.loose ?? [];
  const all = [...(model.features ?? []), ...(loose.length > 0 ? [looseFeature(loose)] : [])];
  return all
    .map((feature) => contextOf(feature, model, now))
    .toSorted((a, b) => RANK.indexOf(a.group) - RANK.indexOf(b.group));
}

export function allState(contexts) {
  const atWork = contexts.filter(({ working }) => working);
  if (atWork.length === 0) {
    return { tone: 'grey', word: 'Nothing runs' };
  }
  if (atWork.some(({ run }) => !run?.pause)) {
    return { tone: 'blue', word: 'Running', live: true };
  }
  return { tone: 'amber', word: atWork.some(({ run }) => pauseLeft(run.pause).length > 0) ? PAUSING : PAUSED };
}

export const runningOf = (contexts) =>
  contexts.reduce((sum, { kinds }) => sum + [...kinds.values()].filter((kind) => kind === 'run').length, 0) +
  contexts.filter(({ phase }) => LANDING.has(phase)).length;

export const answerHash = (id) => `#inbox?item=${encodeURIComponent(id)}`;

const inSurface = ({ view }) => ['map', 'feature'].includes(view);

export const openOf = (route) => {
  if (!inSurface(route) || route.view === 'map') {
    return null;
  }
  return route.arg === LOOSE ? 0 : Number(route.arg);
};

export function hashOf(feature, query = {}) {
  const search = new URLSearchParams(
    Object.entries(query).filter(([, value]) => value !== null && value !== undefined),
  ).toString();
  const at = feature ? `#feature/${idOf(feature)}` : '#map';
  return search ? `${at}?${search}` : at;
}
