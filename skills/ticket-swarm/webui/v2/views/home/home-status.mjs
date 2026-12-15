// What the Home view says about a view model: one tile per view of the status row, the one message of the agent
// above the chat box, and the lines the chat sends with a message. No DOM. A tile only tells a state and opens its
// view: nothing is managed from the Home view.
import { healthMark, inboxCount } from '../../shell/status.mjs';
import { sourcePending } from '../../shell/pending.mjs';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

/**
 * The views of the status row, in the order of the activity bar: the axis name the owner reads, and the group it
 * stands in (`design`: what the product is; `build`: how it gets made; `watch`: how it goes).
 */
export const AXES = [
  { view: 'inbox', name: 'Inbox', group: 'you' },
  { view: 'codebase', name: 'Architecture', group: 'design' },
  { view: 'design', name: 'UX', group: 'design' },
  { view: 'ui', name: 'UI', group: 'design' },
  { view: 'plan', name: 'Planning', group: 'build' },
  { view: 'map', name: 'Execution', group: 'build' },
  { view: 'agents', name: 'Agents', group: 'build' },
  { view: 'health', name: 'Health', group: 'watch' },
  { view: 'insights', name: 'Insights', group: 'watch' },
];

const features = (model, lane) => (model.features ?? []).filter((f) => f.lane === lane);

/** The one line and the tone of each view, by view. `drafts` is the count of plan drafts; null while unread. */
const LINES = {
  inbox: (model) => {
    const n = inboxCount(model);
    return n > 0
      ? { line: plural(n, 'needs you', 'need you'), tone: 'amber' }
      : { line: 'Nothing waits', tone: 'grey' };
  },
  codebase: (model) => {
    if (sourcePending('health', model)) {
      return { line: 'Reading…', tone: 'grey' };
    }
    const map = model.health?.checks?.find((c) => c.id === 'map-doc');
    if (!map) {
      return { line: 'The map of the code', tone: 'grey' };
    }
    return map.status === 'pass' ? { line: 'Mapped', tone: 'green' } : { line: 'No current map', tone: 'amber' };
  },
  design: () => ({ line: 'Screens and flows', tone: 'grey' }),
  ui: () => ({ line: 'Rules of the interface', tone: 'grey' }),
  plan: (model, { drafts }) => {
    const planned = features(model, 'planned').length;
    const parts = [drafts > 0 && plural(drafts, 'draft'), planned > 0 && `${planned} planned`].filter(Boolean);
    return parts.length > 0 ? { line: parts.join(' · '), tone: 'purple' } : { line: 'No draft', tone: 'grey' };
  },
  map: (model) => {
    const died = (model.runs ?? []).filter((r) => r.died && !r.old).length;
    if (died > 0) {
      return { line: plural(died, 'runner crashed', 'runners crashed'), tone: 'red' };
    }
    const live = features(model, 'live').length;
    const review = features(model, 'pr').length;
    const parts = [live > 0 && `${live} live`, review > 0 && `${review} in review`].filter(Boolean);
    return parts.length > 0
      ? { line: parts.join(' · '), tone: live > 0 ? 'blue' : 'green' }
      : { line: 'Nothing runs', tone: 'grey' };
  },
  agents: (model) => {
    const { agents = 0, free = 0 } = model.status ?? {};
    return agents > 0
      ? { line: `${agents} at work`, tone: 'blue' }
      : { line: free > 0 ? `Idle · ${plural(free, 'free slot')}` : 'Idle', tone: 'grey' };
  },
  health: (model) => {
    const mark = healthMark(model);
    if (!mark) {
      return { line: sourcePending('health', model) ? 'Checking…' : 'Not checked', tone: 'grey' };
    }
    return { line: `${mark.score} · ${mark.text}`, tone: mark.tone };
  },
  insights: (model) => ({ line: `${money(model.status?.spendToday)} today`, tone: 'grey' }),
};

/**
 * The tiles of the status row.
 * @param {object} model the view model
 * @param {{ drafts?: number | null }} [extra] the count of plan drafts
 * @returns {{ view: string, name: string, group: string, hash: string, line: string, tone: string }[]}
 */
export function tilesOf(model, extra = {}) {
  return AXES.map(({ view, name, group }) => {
    const { line, tone } = LINES[view](model, extra);
    return { view, name, group, hash: `#${view}`, line, tone };
  });
}

/**
 * The one message of the agent above the chat box: what matters most now, and the view that holds it (null with
 * none). A repo with nothing in progress gets the first step.
 * @param {object} model
 * @param {{ drafts?: number | null }} [extra]
 * @returns {{ text: string, view: string | null }}
 */
export function briefOf(model, extra = {}) {
  const tiles = new Map(tilesOf(model, extra).map((t) => [t.view, t]));
  const waits = inboxCount(model);
  if (tiles.get('map').tone === 'red') {
    return { text: `${tiles.get('map').line}. Open Execution to see which run, and restart it.`, view: 'map' };
  }
  if (waits > 0) {
    const what = waits === 1 ? 'One thing waits for you' : `${waits} things wait for you`;
    return { text: `${what}. The agents go on once you answer in the Inbox.`, view: 'inbox' };
  }
  const health = healthMark(model);
  if (health?.tone === 'red') {
    return { text: `This repo is not ready for agents yet. ${health.text}. Health says what to fix.`, view: 'health' };
  }
  const live = features(model, 'live').length;
  const review = features(model, 'pr').length;
  if (live > 0 || review > 0) {
    const parts = [
      live > 0 && `${plural(live, 'feature is', 'features are')} being built`,
      review > 0 && `${plural(review, 'pull request waits', 'pull requests wait')} for review`,
    ].filter(Boolean);
    return { text: `${parts.join(', and ')}. Nothing needs you right now.`, view: 'map' };
  }
  if ((extra.drafts ?? 0) > 0 || features(model, 'planned').length > 0) {
    return { text: 'Nothing runs. A plan is ready to go on with in Planning.', view: 'plan' };
  }
  return { text: 'Nothing is in progress. Tell me what you want to build, or ask me where to start.', view: null };
}

const any = (list) => (list ?? []).length > 0;

/** True when the repo has no feature, no run and no draft yet: the Home view welcomes, and offers the first step. */
export function isFresh(model, extra = {}) {
  return !any(model.features) && !any(model.runs) && !any(model.shipped) && !(extra.drafts > 0);
}

/** The lines a chat message brings: what the status row shows now, one line per view. */
export const contextLines = (model, extra = {}) => tilesOf(model, extra).map((t) => `${t.name}: ${t.line}`);
