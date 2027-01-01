import { laneInfo, ticketState } from '../views/map/lanes.mjs';
import { KINDS } from './plain-model.mjs';
import { issueUrl, VIEWS } from './router.mjs';

const named = (t) => `#${t.n} ${t.title ?? ''}`.trim();

const address = {
  go: (hash) => {
    location.hash = hash;
  },
  open: (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  },
};

const go = (id, label, hash) => ({ id, label, run: (app = address) => app.go(hash) });

const entry = ({ t, hash, url }) => {
  const id = `ticket:${t.n}`;
  return url ? { id, label: named(t), run: (app = address) => app.open(url) } : go(id, named(t), hash);
};

const action = (id, label, body) => ({ id, label, run: (app) => app.post('/action', body) });

function ticketsOf({ features = [], loose = [], shipped = [], webui }) {
  const found = new Map();
  const add = (t, hash, url = null) => {
    if (!found.has(t.n)) {
      found.set(t.n, { t, hash, url });
    }
  };
  for (const feature of features) {
    add(feature, `#feature/${feature.n}`);
    for (const t of feature.tickets ?? []) {
      add(t, `#feature/${feature.n}?sel=${t.n}`);
    }
  }
  for (const t of loose) {
    add(t, `#feature/loose?sel=${t.n}`);
  }
  for (const t of shipped) {
    add(t, `#feature/${t.n}`, issueUrl(webui?.repo, t.n));
  }
  return [...found.values()];
}

function pauseActions({ runs = [] }) {
  return runs.flatMap((r) => {
    if (r.old) {
      return [];
    }
    if (r.pause) {
      const body = { key: r.key, action: 'resume', args: { all: Boolean(r.pause.all) } };
      return [action(`resume:${r.key}`, `Resume run ${r.key}`, body)];
    }
    return r.live ? [action(`pause:${r.key}`, `Pause run ${r.key}`, { key: r.key, action: 'pause' })] : [];
  });
}

function startActions(model) {
  return (model.features ?? []).flatMap((feature) => {
    const due = laneInfo({ ...feature, tickets: feature.tickets ?? [] }, model).action;
    if (due !== 'start') {
      return [];
    }
    const label = `Delegate ${named(feature)}`;
    return [{ id: `${due}:${feature.n}`, label, run: (app) => app.delegate(feature.n) }];
  });
}

const retryActions = (tickets) =>
  tickets
    .filter(({ t }) => t.run && ['stopped', 'need'].includes(ticketState({ ...t, asks: false })))
    .map(({ t }) => action(`retry:${t.n}`, `Retry ${named(t)}`, { key: t.run, action: 'retry', args: { n: t.n } }));

const viewName = (view) => (view === 'remote' ? 'Remote control' : `${view[0].toUpperCase()}${view.slice(1)}`);

function actionsOf(model, tickets) {
  const views = VIEWS.filter((view) => view !== 'feature').map((view) =>
    go(`view:${view}`, `Go to ${viewName(view)}`, `#${view}`),
  );
  const feature = go('feature:new', 'New feature', '#plan');
  const panel = { id: 'panel', label: 'Open or close the Panel', run: (app) => app.panel() };
  const terminal = { id: 'terminal', label: 'Open or close the terminal', run: (app) => app.terminal?.() };
  const runApp = { id: 'run-app', label: 'Run app: start or stop', run: (app) => app.runApp?.() };
  const chooseApp = { id: 'run-choose', label: 'Run app: choose what to run', run: (app) => app.chooseApp?.() };
  const repos = { id: 'repos', label: 'Switch repo', run: (app) => app.repos?.() };
  const branches = { id: 'branches', label: 'Switch branch', run: (app) => app.branches?.() };
  const chats = Object.entries(KINDS).map(([id, { name }]) => ({
    id: `chat:${id}`,
    label: `New plain chat with ${name}`,
    run: (app) => app.chat?.(id),
  }));
  return [
    ...retryActions(tickets),
    ...startActions(model),
    ...pauseActions(model),
    feature,
    ...views,
    panel,
    ...chats,
    terminal,
    runApp,
    chooseApp,
    repos,
    branches,
  ];
}

function findTickets(tickets, words) {
  const [first] = words;
  if (words.length === 1 && /^#?\d+$/u.test(first)) {
    const digits = first.replace('#', '');
    return tickets
      .filter(({ t }) => String(t.n).startsWith(digits))
      .toSorted((a, b) => Number(String(b.t.n) === digits) - Number(String(a.t.n) === digits));
  }
  return tickets.filter(({ t }) => words.every((word) => named(t).toLowerCase().includes(word)));
}

export function matchCommands(query, model) {
  const tickets = ticketsOf(model ?? {});
  const words = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const actions = actionsOf(model ?? {}, tickets).filter(({ label }) =>
    words.every((word) => label.toLowerCase().includes(word)),
  );
  const hits = words.length > 0 ? findTickets(tickets, words) : [];
  return [...hits.map(entry), ...actions];
}

const CHORDS = { m: 'map', i: 'inbox', p: 'plan', a: 'agents', n: 'insights', h: 'health' };
const EVERYWHERE = { 'ctrl+k': 'command', 'ctrl+j': 'panel', enter: 'open', escape: 'close' };
const GRAPH = {
  arrowleft: 'move:left',
  arrowright: 'move:right',
  arrowup: 'move:up',
  arrowdown: 'move:down',
  0: 'fit',
  r: 'retry',
  ' ': 'pause',
};
const BY_VIEW = {
  map: GRAPH,
  feature: GRAPH,
  inbox: { j: 'next', k: 'previous' },
  plan: { y: 'accept', n: 'next-part' },
  codebase: { 0: 'fit' },
  design: { 0: 'fit', arrowleft: 'step:back', arrowright: 'step:next' },
};
const ALIASES = { esc: 'escape', space: ' ' };

function keysOf(sequence) {
  const text = sequence === ' ' ? [' '] : sequence;
  const list = Array.isArray(text) ? text : text.trim().split(/\s+/u);
  return list.map((key) => {
    const low = key.toLowerCase();
    return ALIASES[low] ?? low;
  });
}

export function keyAction(sequence, view, seated = null) {
  const [first, second, ...rest] = keysOf(sequence);
  if (rest.length > 0) {
    return null;
  }
  if (second !== undefined) {
    return first === 'g' && Object.hasOwn(CHORDS, second) ? `view:${CHORDS[second]}` : null;
  }
  const keys = { ...EVERYWHERE, ...BY_VIEW[view], ...BY_VIEW[seated] };
  return Object.hasOwn(keys, first) ? keys[first] : null;
}
