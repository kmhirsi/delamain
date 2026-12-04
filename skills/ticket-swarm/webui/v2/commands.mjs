// The entries of the command box and the keys of Web UI v2. SPEC section 8. No DOM.
import { blockingFailOf, laneInfo, ticketState } from './lanes.mjs';
import { VIEWS } from './router.mjs';

/**
 * What a command does its work with.
 * @typedef {{ go: (hash: string) => void, panel: () => void,
 *   post: (path: string, body: object) => void, open: (url: string) => void }} App
 */
/** @typedef {{ id: string, label: string, run: (app: App) => void }} Command */

const named = (t) => `#${t.n} ${t.title ?? ''}`.trim();

/** Without an app, a link needs only the address of the page. */
const address = {
  go: (hash) => {
    location.hash = hash;
  },
  open: (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  },
};

const go = (id, label, hash) => ({ id, label, run: (app = address) => app.go(hash) });

/** A ticket entry: a shipped feature opens its issue, any other one goes to its place. */
const entry = ({ t, hash, url }) => {
  const id = `ticket:${t.n}`;
  return url ? { id, label: named(t), run: (app = address) => app.open(url) } : go(id, named(t), hash);
};

const action = (id, label, body) => ({ id, label, run: (app) => app.post('/action', body) });

/** The GitHub issue `n` of `repo`; null with no repo. */
export function issueUrl(repo, n) {
  return repo ? `https://github.com/${repo}/issues/${n}` : null;
}

/** Each ticket of the model once, with its place: a feature, a ticket of one, a loose or a shipped one. */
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
    add(t, `#map?sel=${t.n}`);
  }
  for (const t of shipped) {
    add(t, `#feature/${t.n}`, issueUrl(webui?.repo, t.n));
  }
  return [...found.values()];
}

/** Resume for a paused run, pause for a live one. */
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

/** The start of each feature whose lane has it due. */
function startActions(model) {
  const blocker = blockingFailOf(model);
  return (model.features ?? []).flatMap((feature) => {
    const due = laneInfo({ ...feature, tickets: feature.tickets ?? [] }, model).action;
    if (due === 'restart') {
      const body = { action: 'start', parent: feature.n, model: 'opus' };
      return [
        { id: `${due}:${feature.n}`, label: `Restart runner ${named(feature)}`, run: (app) => app.post('/orch', body) },
      ];
    }
    if (due !== 'start') {
      return [];
    }
    // A blocking check that fails turns Start off: the command then overrides it, and the log records it.
    const body = { action: 'start', parent: feature.n, model: 'opus', ...(blocker ? { override: true } : {}) };
    const label = blocker
      ? `Start anyway ${named(feature)}: "${blocker.title}" fails`
      : `Start swarm ${named(feature)}`;
    return [{ id: `${due}:${feature.n}`, label, run: (app) => app.post('/action', body) }];
  });
}

const retryActions = (tickets) =>
  tickets
    // A question of a running ticket is no reason to retry it.
    .filter(({ t }) => t.run && ['stopped', 'need'].includes(ticketState({ ...t, asks: false })))
    .map(({ t }) => action(`retry:${t.n}`, `Retry ${named(t)}`, { key: t.run, action: 'retry', args: { n: t.n } }));

function actionsOf(model, tickets) {
  const views = VIEWS.filter((view) => view !== 'feature').map((view) =>
    go(`view:${view}`, `Go to ${view[0].toUpperCase()}${view.slice(1)}`, `#${view}`),
  );
  const panel = { id: 'panel', label: 'Open or close the Panel', run: (app) => app.panel() };
  return [...retryActions(tickets), ...startActions(model), ...pauseActions(model), ...views, panel];
}

/** A number finds the tickets whose number starts with it, the exact one first; a text finds titles. */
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

/**
 * The tickets and then the actions that match `query`; all the actions for an empty one.
 * @param {string} query
 * @param {object | null | undefined} model the view model
 * @returns {Command[]}
 */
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
  plan: { y: 'accept' },
};
const ALIASES = { esc: 'escape', space: ' ' };

/** The keys of a sequence: a list, or a text with a space between the keys (`g m`). */
function keysOf(sequence) {
  // The space bar alone is a key, not a separator.
  const text = sequence === ' ' ? [' '] : sequence;
  const list = Array.isArray(text) ? text : text.trim().split(/\s+/u);
  return list.map((key) => {
    const low = key.toLowerCase();
    return ALIASES[low] ?? low;
  });
}

/**
 * What a key sequence does in `view`. A key is a `KeyboardEvent.key`, with `Ctrl+` before it for a chord with
 * Ctrl. `view:<view>`, `command`, `panel`, `open`, `close`, `move:<direction>`, `fit`, `retry`, `pause`,
 * `next`, `previous`, `accept`, or null.
 * @param {string | string[]} sequence
 * @param {string} view
 * @returns {string | null}
 */
export function keyAction(sequence, view) {
  const [first, second, ...rest] = keysOf(sequence);
  if (rest.length > 0) {
    return null;
  }
  if (second !== undefined) {
    return first === 'g' && Object.hasOwn(CHORDS, second) ? `view:${CHORDS[second]}` : null;
  }
  const keys = { ...EVERYWHERE, ...BY_VIEW[view] };
  return Object.hasOwn(keys, first) ? keys[first] : null;
}
