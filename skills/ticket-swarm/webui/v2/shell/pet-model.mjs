import { toolAct } from './orb-act.mjs';

export const VIEW_NAMES = {
  home: 'Home',
  codebase: 'Architecture',
  design: 'UX',
  ui: 'UI',
  map: 'Execution',
  feature: 'Feature',
  inbox: 'Inbox',
  plan: 'Planning',
  agents: 'Agents',
  git: 'Git',
  machines: 'Machines',
  insights: 'Insights',
  health: 'Health',
  guide: 'Guide',
  remote: 'Remote control',
  start: 'Setup',
  projects: 'Projects',
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WINDOWS = [
  ['five_hour', '5 hours'],
  ['seven_day', 'Week'],
  ['weekly', 'Week'],
];

export const viewName = (view) => VIEW_NAMES[view] ?? `${view.charAt(0).toUpperCase()}${view.slice(1)}`;

export const threadKey = (view) => (view === 'inspector' ? 'feature' : view);

export const carriedTo = (carried, view) => (carried?.id && carried.view === threadKey(view) ? carried.id : null);

const share = (x) => Math.max(0, Math.min(1, Number(x) || 0));

export const pct = (x) => `${Math.round(share(x) * 100)}%`;

export function tokens(n) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (v >= 1e6) {
    return `${(v / 1e6).toFixed(v % 1e6 === 0 ? 0 : 1)}M`;
  }
  if (v >= 1000) {
    return `${Math.round(v / 1000)}k`;
  }
  return String(v);
}

const two = (n) => String(n).padStart(2, '0');

export function clock(ms) {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

const timeOf = (at) => {
  const ms = typeof at === 'number' ? at : Date.parse(at ?? '');
  return Number.isFinite(ms) ? ms : null;
};

export function resetText(at, now = Date.now()) {
  const ms = timeOf(at);
  if (ms === null || ms <= now) {
    return '';
  }
  const d = new Date(ms);
  return d.toDateString() === new Date(now).toDateString()
    ? `resets ${clock(ms)}`
    : `resets ${DAYS[d.getDay()]} ${clock(ms)}`;
}

export function minutesText(ms) {
  if (ms < 60e3) {
    return 'under a minute';
  }
  const m = Math.floor(ms / 60e3);
  if (m < 60) {
    return `${m} min`;
  }
  const rest = m % 60;
  return rest ? `${Math.floor(m / 60)} h ${rest} min` : `${m / 60} h`;
}

export function cacheLine(meta, now = Date.now()) {
  const at = meta?.cache?.at;
  if (!at) {
    return null;
  }
  const end = at + (meta.cache.ttl ?? 5 * 60e3);
  if (now < end) {
    return {
      warm: true,
      text: `Cache ${minutesText(end - now)} left`,
      title: `The cache keeps this chat until ${clock(end)}. A message sent before then costs less; after, the agent reads the whole chat again.`,
    };
  }
  return {
    warm: false,
    text: `Cache cold since ${clock(end)}`,
    title:
      'The next message makes the agent read the whole chat again, so it costs more than one sent while the cache was warm.',
  };
}

export function contextLine(meta) {
  const used = meta?.context?.used ?? 0;
  const window = meta?.context?.window || 200_000;
  const part = share(used / window);
  return {
    share: part,
    text: `${pct(part)} context`,
    title: `${tokens(used)} of ${tokens(window)} tokens of the chat are in use. The agent makes it shorter by itself when it is full.`,
  };
}

export function limitRows(limits = {}, planUsage = [], { provider = 'claude', now = Date.now() } = {}) {
  const plan = (planUsage ?? []).find((p) => p.provider === provider)?.windows ?? [];
  return WINDOWS.flatMap(([id, name]) => {
    const live = limits?.[id];
    const known = live ?? plan.find((w) => w.name === id);
    if (!known || typeof known.used !== 'number') {
      return [];
    }
    return [{ id, name, used: share(known.used), reset: resetText(known.resetsAt, now) }];
  });
}

export function planLine(rows) {
  if (rows.length === 0) {
    return null;
  }
  const top = rows.reduce((a, b) => (b.used > a.used ? b : a));
  return {
    share: top.used,
    text: `Plan ${pct(top.used)}`,
    title: rows.map((r) => `${r.name}: ${pct(r.used)} used${r.reset ? `, ${r.reset}` : ''}`).join('\n'),
  };
}

const USAGE_SHOWN = 0.02;

export function usageShare(context, plan) {
  const top = Math.max(context?.share ?? 0, plan?.share ?? 0);
  return top >= USAGE_SHOWN ? top : null;
}

export function costText(cost) {
  const v = Number(cost) || 0;
  if (v <= 0) {
    return '';
  }
  return v < 0.01 ? 'under $0.01' : `$${v.toFixed(2)}`;
}

export const openAsk = (thread) => thread?.items?.findLast((i) => i.kind === 'ask' && i.state === 'open') ?? null;

export const questionTitle = (questions) =>
  questions.length === 1 ? questions[0].head || questions[0].text : `${questions.length} questions`;

export const askLine = (ask) =>
  ask.questions
    ? `Asks you: ${questionTitle(ask.questions)}`
    : `Needs your OK: ${ask.title.replace(/^It wants to /u, '')}`;

export function orbStatus(thread) {
  const ask = openAsk(thread);
  if (ask) {
    return askLine(ask);
  }
  if (!thread?.meta?.busy) {
    return '';
  }
  const last = thread.items.at(-1);
  if (last?.kind === 'work') {
    return `Working: ${last.steps.at(-1)?.title ?? last.title}`;
  }
  return thread.meta.draft ? 'Writing the answer' : 'Thinking';
}

export function orbAct(thread, { sending = false, ended = null } = {}) {
  if (sending) {
    return 'reasoning';
  }
  if (openAsk(thread)) {
    return 'asking';
  }
  if (!thread?.meta?.busy) {
    return ended ?? 'resting';
  }
  if (thread.meta.draft) {
    return 'writing';
  }
  const last = thread.items.at(-1);
  if (last?.kind === 'work') {
    const step = last.steps.at(-1);
    return toolAct({ name: step?.tool, target: step?.title });
  }
  return 'reasoning';
}

const ORB = 64;
const TOP = 48;
const EDGE = 8;

export function clampOrb(at, { w, h }) {
  return {
    x: Math.round(Math.max(EDGE, Math.min(w - ORB - EDGE, at.x))),
    y: Math.round(Math.max(TOP, Math.min(h - ORB - EDGE, at.y))),
  };
}

export const MIN_BOX = { w: 340, h: 360 };

export function clampBox(box, { w, h }) {
  const bw = Math.round(Math.max(MIN_BOX.w, Math.min(w - EDGE * 2, box.w)));
  const bh = Math.round(Math.max(MIN_BOX.h, Math.min(h - TOP - EDGE, box.h)));
  return {
    x: Math.round(Math.max(EDGE, Math.min(w - bw - EDGE, box.x))),
    y: Math.round(Math.max(TOP, Math.min(h - bh - EDGE, box.y))),
    w: bw,
    h: bh,
  };
}

const GAP = 10;

export const PANEL = { w: 480, h: 600 };

export function sidesFor(orb, size, { w, h }, side = ORB) {
  const right = w - EDGE - (orb.x + side + GAP);
  const left = orb.x - GAP - EDGE;
  const up = orb.y + side - TOP;
  const down = h - EDGE - orb.y;
  return {
    x: right >= size.w || right >= left ? 'right' : 'left',
    y: up >= size.h || up >= down ? 'up' : 'down',
  };
}

export function boxBeside(orb, size, screen, sides = null, side = ORB) {
  sides ??= sidesFor(orb, size, screen, side);
  const wide = sides.x === 'right' ? screen.w - EDGE - (orb.x + side + GAP) : orb.x - GAP - EDGE;
  const tall = sides.y === 'up' ? orb.y + side - TOP : screen.h - EDGE - orb.y;
  const w = Math.max(MIN_BOX.w, Math.min(size.w, wide));
  const h = Math.max(MIN_BOX.h, Math.min(size.h, tall));
  const x = sides.x === 'right' ? orb.x + side + GAP : orb.x - GAP - w;
  const y = sides.y === 'up' ? orb.y + side - h : orb.y;
  return { ...clampBox({ x, y, w, h }, screen), sides };
}

const STARTERS = {
  home: ['What is this repo?', 'What should I do next?', 'What changed lately?'],
  codebase: ['Explain the part I selected', 'What depends on this?', 'Where is the risk here?'],
  design: ['Walk me through this journey', 'Which steps have no test?', 'What is missing in this flow?'],
  ui: ['What is off on this screen?', 'Which parts repeat?', 'How would you tidy this page?'],
  map: ['What runs now?', 'Why is this ticket stuck?', 'What runs next?'],
  feature: ['Sum up this feature', 'What is left to do?', 'Is it ready to merge?'],
  inbox: ['What needs me first?', 'Sum up what waits for me', 'Which of these can wait?'],
  plan: ['Is this plan complete?', 'Which ticket is the riskiest?', 'What would you cut?'],
  agents: ['What does each agent do?', 'Which agent costs the most?', 'How would you tune this agent?'],
  git: ['What changed here, and why?', 'Which branches can go?', 'What would this merge do?'],
  machines: ['Which machine is the fastest?', 'Why did the dry run fail?', 'How do I add a machine?'],
  insights: ['What stands out here?', 'Where does the money go?', 'What got slower?'],
  health: ['What should I fix first?', 'Why does this check fail?', 'How do I fix this?'],
  guide: ['Where do I start?', 'What does a swarm do?', 'How do I plan a feature?'],
  remote: ['Is it safe?', 'How do I set up Tailscale?', 'Why keep the PC awake?'],
};

export const startersOf = (view) =>
  STARTERS[threadKey(view)] ?? ['What does this page show?', 'What should I do next?'];

export function whenText(ms, now = Date.now()) {
  const at = timeOf(ms);
  if (at === null) {
    return '';
  }
  const ago = now - at;
  if (ago < 60e3) {
    return 'just now';
  }
  if (ago < 60 * 60e3) {
    return `${Math.floor(ago / 60e3)} min ago`;
  }
  const d = new Date(at);
  return d.toDateString() === new Date(now).toDateString() ? clock(at) : `${DAYS[d.getDay()]} ${clock(at)}`;
}
