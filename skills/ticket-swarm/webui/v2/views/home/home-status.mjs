import { healthMark, inboxCount } from '../../shell/status.mjs';
import { sourcePending } from '../../shell/pending.mjs';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

export const AXES = [
  { view: 'inbox', name: 'Inbox', group: 'you' },
  { view: 'codebase', name: 'Architecture', group: 'design' },
  { view: 'design', name: 'UX', group: 'design' },
  { view: 'ui', name: 'UI', group: 'design' },
  { view: 'plan', name: 'Planning', group: 'build' },
  { view: 'map', name: 'Execution', group: 'build' },
  { view: 'agents', name: 'Agents', group: 'build' },
  { view: 'git', name: 'Git', group: 'build' },
  { view: 'health', name: 'Health', group: 'watch' },
  { view: 'machines', name: 'Machines', group: 'watch' },
  { view: 'insights', name: 'Insights', group: 'watch' },
];

const features = (model, lane) => (model.features ?? []).filter((f) => f.lane === lane);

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
  git: () => ({ line: 'Changes, branches, worktrees', tone: 'grey' }),
  health: (model) => {
    const mark = healthMark(model);
    if (!mark) {
      return { line: sourcePending('health', model) ? 'Checking…' : 'Not checked', tone: 'grey' };
    }
    return { line: `${mark.count} set up · ${mark.text}`, tone: mark.tone };
  },
  machines: (model) => {
    const { ready = 0, down = 0, failed = 0, trials = 0 } = model.webui?.machines ?? {};
    const parts = [
      ready > 0 && `${ready} ready`,
      trials > 0 && plural(trials, 'dry run'),
      down > 0 && plural(down, 'does not answer', 'do not answer'),
      failed > 0 && `${failed} failed`,
    ].filter(Boolean);
    if (parts.length === 0) {
      return { line: 'Tests run on this PC', tone: 'grey' };
    }
    return { line: parts.join(' · '), tone: down + failed > 0 ? 'amber' : trials > 0 ? 'blue' : 'green' };
  },
  insights: (model) => ({ line: `${money(model.status?.spendToday)} today`, tone: 'grey' }),
};

export function tilesOf(model, extra = {}) {
  return AXES.map(({ view, name, group }) => {
    const { line, tone } = LINES[view](model, extra);
    return { view, name, group, hash: `#${view}`, line, tone };
  });
}

const isOpen = (feature) => feature.pr?.state === 'OPEN' && feature.landing?.state !== 'run';

function workOf(model) {
  const live = features(model, 'live').length;
  const ended = features(model, 'pr');
  const open = ended.filter(isOpen);
  const soon = ended.length - open.length;
  if (live + ended.length === 0) {
    return null;
  }
  const parts = [
    open.length > 1 && `${open.length} pull requests wait for your review`,
    live > 0 && `${plural(live, 'feature is', 'features are')} being built`,
    soon > 0 && `${plural(soon, 'feature gets', 'features get')} ready for your review`,
  ].filter(Boolean);
  if (open.length !== 1) {
    const rest = open.length > 0 ? 'Nothing else needs you.' : 'Nothing needs you right now.';
    return { text: `${parts.join(', and ')}. ${rest}`, view: 'map' };
  }
  const [{ n, title, pr }] = open;
  return {
    pull: [`#${pr.n}`, title].filter(Boolean).join(' '),
    hash: `#feature/${n}`,
    text: `${[' waits for your review', ...parts].join(', and ')}. Nothing else needs you.`,
    view: 'map',
  };
}

export const briefWords = ({ pull = '', text }) => `${pull}${text}`;

export function briefOf(model, extra = {}) {
  const tiles = new Map(tilesOf(model, extra).map((t) => [t.view, t]));
  const waits = inboxCount(model);
  if (tiles.get('map').tone === 'red') {
    return { text: `${tiles.get('map').line}. Open Execution to see which run, and restart it.`, view: 'map' };
  }
  const chats = (model.inbox ?? []).filter((item) => item.kind === 'chat' && !extra.shown?.(item.chat));
  if (chats.length > 0) {
    const [first] = chats;
    const text = chats.length === 1 ? 'A chat waits for your answer' : `${chats.length} chats wait for your answer`;
    return { text, detail: `${first.title}: ${first.reason}`, chat: first.chat, view: 'inbox' };
  }
  if (waits > 0) {
    const what = waits === 1 ? 'One thing waits for you' : `${waits} things wait for you`;
    return { text: `${what}. The agents go on once you answer in the Inbox.`, view: 'inbox' };
  }
  const health = healthMark(model);
  if (health?.tone === 'red') {
    return { text: `This repo is not ready for agents yet. ${health.text}. Health says what to fix.`, view: 'health' };
  }
  const work = workOf(model);
  if (work) {
    return work;
  }
  if ((extra.drafts ?? 0) > 0) {
    return null;
  }
  return { text: 'Nothing is in progress. Tell me what you want to build, or ask me where to start.', view: null };
}

const any = (list) => (list ?? []).length > 0;

export function isFresh(model, extra = {}) {
  return !any(model.features) && !any(model.runs) && !any(model.shipped) && !(extra.drafts > 0);
}

export const contextLines = (model, extra = {}) => tilesOf(model, extra).map((t) => `${t.name}: ${t.line}`);
