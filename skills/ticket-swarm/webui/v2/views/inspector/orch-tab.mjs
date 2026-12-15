// The "Orchestrator #n" tab of the inspector: a conversation with the orchestrator of a feature. The feed is read
// from `GET /orch/feed`; the composer at the bottom talks to it at any time, also in the middle of a turn.
import { switchRow } from '../feature/delegate.mjs';
import { h } from '../../shell/dom.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';
import { optimizerRow } from './optimizer-row.mjs';
import { composerOf, countBefore, MODES, shownText, statusOf, stillPending } from './orch-compose.mjs';
import { composer } from './orch-composer.mjs';
import { feedModel, filterFeed, FILTERS } from './orch-feed.mjs';
import { questionCard } from './question-card.mjs';
import { failureOf } from '../../shell/failure.mjs';

/** A live orchestrator writes with no change of the model: its feed is read again after this time. */
const LIVE_MS = 5000;
/** While a turn runs, or just after a message, the feed is read this often. */
const BUSY_MS = 1000;
/** How long after a message the feed is read fast, whatever the status says. */
const AFTER_SEND_MS = 8000;
/** The distance from the end at which the feed follows new rows, in px. */
const FOLLOW_PX = 80;

/** The feed of each parent: `{ el, parent, data, stamp, filter, open, post, autoMerge, shipped, pending, ... }`. */
const panels = new Map();

let sequence = 0;

const money = (usd, estimate) => `${estimate ? '~' : ''}$${usd.toFixed(2)}`;
const note = (text) => h('p', { class: 'muted' }, text);
const TONES = { working: 'green', waiting: 'blue', dead: 'red', stopped: 'grey', ended: 'grey', none: 'grey' };

function button(text, click, props = {}) {
  const el = h('button', { type: 'button', ...props }, text);
  el.addEventListener('click', click);
  return el;
}

// --- what the panel knows ---

/** The status and abilities of the orchestrator, from the feed (fresh) over the model of the page. */
function derive(panel) {
  const { data, own } = panel;
  const chats = data ? Boolean(data.chats) : panel.chats;
  const live = data?.live ?? own?.live ?? false;
  const busy = live && (data?.busy ?? own?.busy ?? false);
  const mode = data?.mode ?? own?.mode ?? null;
  const started = Boolean(own) || (data?.records?.length ?? 0) > 0;
  const status = statusOf({ live, busy, state: own?.state, started });
  return { chats, live, busy, mode, status, started, queued: own?.queued ?? 0 };
}

/** The element that scrolls the feed: the inspector. */
const scroller = (panel) => panel.el.closest?.('#inspector') ?? null;

const gapOf = (el) => el.scrollHeight - el.scrollTop - el.clientHeight;

function toEnd(panel) {
  const el = scroller(panel);
  if (el) {
    el.scrollTop = el.scrollHeight;
  }
}

// --- rows ---

function actionRow(panel, row, id) {
  const text = h('span', {}, row.text);
  let body = text;
  if (row.input) {
    const details = h(
      'details',
      { class: 'orch-step', open: panel.opened.has(id) },
      h('summary', {}, text),
      h('pre', {}, row.input),
    );
    details.addEventListener('toggle', () => (details.open ? panel.opened.add(id) : panel.opened.delete(id)));
    body = details;
  }
  const link = row.href ? h('a', { href: row.href }, `#${row.ticket}`) : null;
  return h('li', { 'data-type': row.type, class: 'orch-act' }, ...[body, link].filter(Boolean));
}

function messageRow(row) {
  if (row.from === 'you' && row.text.startsWith('[Request interrupted')) {
    return h('li', { 'data-type': 'message', class: 'orch-note' }, 'Interrupted');
  }
  if (row.from === 'you') {
    return h('li', { 'data-type': 'message', class: 'orch-msg you' }, h('div', { class: 'orch-bubble' }, row.text));
  }
  return h(
    'li',
    { 'data-type': 'message', class: 'orch-msg bot' },
    h('b', {}, row.from),
    h('div', { class: 'orch-md' }, ...renderMarkdown(row.text)),
  );
}

function rowOf(panel, row, session, i) {
  if (row.type === 'optimizer') {
    const post = (path, body) => change(panel, path, body);
    return h('li', { 'data-type': row.type }, optimizerRow(row, post));
  }
  if (row.type === 'question') {
    return h(
      'li',
      { 'data-type': row.type },
      questionCard(row, (path, body) => change(panel, path, body)),
    );
  }
  return row.type === 'action' ? actionRow(panel, row, `${session.id}|${i}|${row.t}|${row.text}`) : messageRow(row);
}

/** The divider of a session with its spend, then its rows when it is open. */
function sessionOf(panel, session, i) {
  const open = panel.open.get(session.id) ?? !session.collapsed;
  const at = session.startedAt ? new Date(session.startedAt).toLocaleString() : '';
  const divider = h(
    'button',
    { type: 'button', class: 'orch-session', 'aria-expanded': String(open) },
    h('span', {}, `${open ? '▾' : '▸'} Session ${i + 1}${at ? ` · ${at}` : ''}`),
    h('span', { class: 'spend' }, money(session.usd, session.estimate)),
  );
  divider.addEventListener('click', () => {
    panel.open.set(session.id, !open);
    draw(panel);
  });
  const list = (rows) => h('ul', { class: 'orch-rows' }, ...rows.map((row, at2) => rowOf(panel, row, session, at2)));
  // Questions with no session have no divider.
  if (session.id === 'questions') {
    return h('section', {}, list(session.rows));
  }
  if (!open) {
    return h('section', {}, divider);
  }
  return h('section', {}, divider, session.rows.length > 0 ? list(session.rows) : note('No rows.'));
}

function filterBar(panel, feed, chats) {
  // With the chats off there is no message to filter.
  const filters = chats ? FILTERS : [];
  const buttons = filters.map(({ id, name }) => {
    const el = h('button', { type: 'button', 'data-filter': id, 'aria-pressed': String(panel.filter === id) }, name);
    el.addEventListener('click', () => {
      panel.filter = id;
      draw(panel);
    });
    return el;
  });
  const estimate = feed.sessions.some((s) => s.estimate);
  const seg =
    buttons.length > 0
      ? h('span', { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': 'Show' }, ...buttons)
      : null;
  return h('div', { class: 'orch-filter' }, seg, h('span', { class: 'total' }, money(feed.usd, estimate)));
}

/** The bubble of a message that the feed has not echoed yet. */
function pendingRow(panel, entry) {
  const failed = entry.status === 'failed';
  const pics =
    entry.images.length > 0
      ? h('span', { class: 'orch-pics' }, ...entry.images.map((i) => h('img', { src: i.url, alt: i.name })))
      : null;
  const text = entry.text ? h('span', {}, entry.text) : null;
  const status = h('small', { class: 'orch-pending-state' }, failed ? 'Not sent' : 'Sending…');
  const actions = failed
    ? [
        button('Retry', () => void deliver(panel, entry), { class: 'ghost' }),
        button('Edit', () => edit(panel, entry), { class: 'ghost' }),
      ]
    : [];
  return h(
    'li',
    { class: 'orch-msg you pending', 'data-type': 'message', 'data-status': entry.status },
    h('div', { class: 'orch-bubble' }, ...[pics, text].filter(Boolean)),
    h('div', { class: 'orch-pending-line' }, status, ...actions),
  );
}

/** The rows after the sessions: messages on their way, the streaming message, and what the orchestrator does. */
function tailOf(panel, feed, d) {
  const rows = [];
  const showBubbles = panel.filter !== 'actions' || !d.chats;
  if (d.chats && showBubbles) {
    rows.push(...panel.pending.map((entry) => pendingRow(panel, entry)));
  }
  const last = feed.sessions.at(-1);
  if (d.live && d.busy) {
    if (d.chats && showBubbles && last?.partial) {
      rows.push(
        h(
          'li',
          { class: 'orch-msg bot streaming', 'data-type': 'message' },
          h('b', {}, 'orchestrator'),
          h(
            'div',
            { class: 'orch-md' },
            ...renderMarkdown(last.partial),
            h('span', { class: 'orch-caret', 'aria-hidden': 'true' }),
          ),
        ),
      );
    } else {
      rows.push(
        h(
          'li',
          { class: 'orch-working', role: 'status' },
          h('span', { class: 'spinner', 'aria-hidden': 'true' }),
          'working…',
        ),
      );
    }
  }
  if (d.queued > 0) {
    rows.push(
      h('li', { class: 'orch-note' }, `${d.queued} message${d.queued === 1 ? '' : 's'} wait for the turn to end.`),
    );
  }
  return rows.length > 0 ? [h('ul', { class: 'orch-rows orch-tail' }, ...rows)] : [];
}

function logOf(panel, d) {
  const { data } = panel;
  if (!data) {
    return { nodes: [note('Loading…')], sig: 'loading' };
  }
  if (data.error) {
    return { nodes: [note(data.error)], sig: data.error };
  }
  const { questions, optimizerRows: optimizer } = data;
  const full = feedModel(data.records, { chats: d.chats, filter: 'all', questions, optimizer });
  panel.full = full;
  panel.pending = d.chats ? stillPending(panel.pending, full) : [];
  const feed = filterFeed(full, d.chats ? panel.filter : 'all');
  const sig = JSON.stringify([
    feed,
    [...panel.open],
    panel.filter,
    panel.pending.map((p) => [p.id, p.status]),
    d.live && d.busy,
    d.queued,
    d.chats,
  ]);
  if (feed.sessions.length === 0) {
    return { nodes: [note('This feature has no orchestrator session.'), ...tailOf(panel, feed, d)], sig };
  }
  const nodes = [
    filterBar(panel, feed, d.chats),
    ...feed.sessions.map((s, i) => sessionOf(panel, s, i)),
    ...tailOf(panel, feed, d),
  ];
  return { nodes, sig };
}

// --- head, composer and its slots ---

/** Sends a change, then reads the feed again: a refused one shows the saved value. */
async function change(panel, path, body) {
  await panel.post(path, body);
  await read(panel);
}

/** The switches of the feature, as the Delegate dialog has them; none once it shipped. */
function settingsOf(panel) {
  if (panel.shipped) {
    return null;
  }
  // The read after the post draws the switch again: it shows the new value, not the one of the last model.
  const autoMerge = (on) => {
    panel.autoMerge = on;
    void change(panel, '/settings', { autoMerge: on });
  };
  const demonstrator = (on) => {
    panel.demonstrator = on;
    void change(panel, '/settings', { demonstrator: on });
  };
  const optimizer = (on) => void change(panel, '/orch', { action: 'optimizer', parent: panel.parent, optimizer: on });
  const details = h(
    'details',
    { class: 'menu orch-settings', open: panel.settingsOpen },
    h('summary', {}, 'Settings'),
    h(
      'div',
      { class: 'orch-switches' },
      switchRow('Auto merge', panel.autoMerge, autoMerge, 'Merge the finished parent'),
      switchRow('Demonstrator', panel.demonstrator, demonstrator, 'Show the finished ticket'),
      switchRow('Optimizer', panel.data?.optimizer !== false, optimizer, 'Split or replan costly tickets'),
    ),
  );
  details.addEventListener('toggle', () => {
    panel.settingsOpen = details.open;
  });
  return details;
}

function moreOf(panel, d) {
  if (!d.started) {
    return null;
  }
  const items = [
    button('Open in terminal', () => void panel.post('/action', { action: 'terminal', chat: `p${panel.parent}` }), {
      class: 'ghost',
    }),
  ];
  if (panel.nav) {
    items.push(
      button(
        'Other sessions…',
        () => void import('./chat.mjs').then(({ openChat }) => openChat(panel.nav, panel.parent)),
        { class: 'ghost', title: 'Follow another chat, or attach a session' },
      ),
    );
  }
  return h('details', { class: 'menu orch-more' }, h('summary', { 'aria-label': 'More' }, '⋯'), h('div', {}, ...items));
}

function drawHead(panel, d) {
  const sig = JSON.stringify([
    d.status,
    d.live,
    d.started,
    panel.shipped,
    panel.autoMerge,
    panel.data?.optimizer,
    Boolean(panel.nav),
  ]);
  if (panel.seen.head === sig) {
    return;
  }
  panel.seen.head = sig;
  const { id, label } = d.status;
  const chip = h(
    'span',
    { class: 'chip orch-status', 'data-tone': TONES[id], 'data-status': id, role: 'status' },
    // A spinner while the orchestrator works; the tone and the words say every other state.
    id === 'working' ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : null,
    label,
  );
  const back = ['dead', 'stopped'].includes(id)
    ? button('Bring back', () => void bringBack(panel), {
        class: 'orch-back',
        title: 'Start the orchestrator again where it stopped',
      })
    : null;
  const end =
    d.live && !panel.shipped
      ? button('End', () => void import('./chat.mjs').then(({ confirmEnd }) => confirmEnd(panel.parent, panel.post)), {
          class: 'orch-end',
          title: 'End the orchestrator process; its runner keeps running',
          'aria-label': 'End the orchestrator',
        })
      : null;
  panel.head.replaceChildren(
    ...[chip, h('span', { class: 'grow' }), back, end, moreOf(panel, d), settingsOf(panel)].filter(Boolean),
  );
}

/** The segmented control of the permission mode; disabled for a Provider with none. */
function modeControl(panel, d) {
  const group = h('div', { class: 'seg', 'data-size': 'small', role: 'radiogroup', 'aria-label': 'Permission mode' });
  for (const { id, name, title } of MODES) {
    const on = d.mode === id;
    const el = h(
      'button',
      { type: 'button', role: 'radio', 'aria-checked': String(on), 'data-mode': id, title, disabled: d.mode === null },
      name,
    );
    el.addEventListener('click', () => {
      if (!on) {
        void change(panel, '/orch', { action: 'mode', parent: panel.parent, mode: id });
      }
    });
    group.append(el);
  }
  if (d.mode === null) {
    group.title = 'This provider has no permission modes';
  }
  return group;
}

function stopButton(panel) {
  const el = button('Stop turn', () => void stopTurn(panel, el), {
    class: 'orch-stop',
    title: 'Interrupt the turn; the orchestrator stays live',
  });
  return el;
}

function drawSlots(panel, d) {
  const { slots } = panel.composer;
  const canStop = d.live && d.busy && d.mode !== null;
  const sig = JSON.stringify([d.mode, canStop, d.started]);
  if (panel.seen.slots === sig) {
    return;
  }
  panel.seen.slots = sig;
  slots.mode.replaceChildren(...(d.started ? [modeControl(panel, d)] : []));
  slots.stop.replaceChildren(...(canStop ? [stopButton(panel)] : []));
}

/** Gives the composer to the dock when the chats are on, else the note that turns them on. */
function drawDock(panel, d) {
  const kind = !panel.data && !panel.chats ? 'loading' : d.chats ? 'composer' : 'off';
  if (panel.dockKind !== kind) {
    panel.dockKind = kind;
    if (kind === 'composer') {
      panel.composer ??= composer({ onSend: () => void submit(panel) });
      panel.dock.replaceChildren(panel.jump, panel.composer.el);
    } else if (kind === 'off') {
      const on = button('Show orchestrator chats', () => void panel.post('/settings', { chats: true }));
      panel.dock.replaceChildren(
        h('div', { class: 'orch-off' }, h('p', { class: 'muted' }, 'Orchestrator chats are off.'), on),
      );
    } else {
      panel.dock.replaceChildren();
    }
  }
  if (kind === 'composer') {
    const options = { shipped: panel.shipped, chats: true, liveInput: d.mode !== null };
    panel.composer.setState(composerOf(d.status, options));
    drawSlots(panel, d);
  }
}

// --- actions ---

async function bringBack(panel) {
  await panel.post('/orch', { action: 'bring-back', parent: panel.parent });
  panel.fastUntil = Date.now() + AFTER_SEND_MS;
  await read(panel);
}

async function stopTurn(panel, el) {
  el.disabled = true;
  await panel.post('/orch', { action: 'interrupt', parent: panel.parent });
  panel.fastUntil = Date.now() + AFTER_SEND_MS;
  await read(panel);
}

/** Posts the message of `entry`: the orchestrator comes back first when it is dead or stopped. */
async function deliver(panel, entry) {
  const { parent } = panel;
  entry.status = 'sending';
  draw(panel);
  let ok = true;
  if (entry.restart) {
    ok = await panel.post('/orch', { action: 'bring-back', parent });
    // Back already: a retry sends the message only.
    entry.restart = !ok;
  }
  if (ok) {
    const images = entry.images.map(({ mediaType, data }) => ({ mediaType, data }));
    ok = await panel.post('/orch', { action: 'send', parent, text: entry.text, images });
  }
  entry.status = ok ? 'sent' : 'failed';
  panel.fastUntil = Date.now() + AFTER_SEND_MS;
  await read(panel);
}

/** Takes the message of a failed `entry` back into the composer. */
function edit(panel, entry) {
  panel.pending = panel.pending.filter((p) => p !== entry);
  panel.composer.restore({ text: entry.text, images: entry.images });
  panel.composer.focus();
  draw(panel);
}

/** Shows the message in the feed at once, then posts it. */
async function submit(panel) {
  const { composer: box } = panel;
  const text = box.text().trim();
  const images = box.images();
  if (!text && images.length === 0) {
    return;
  }
  const shown = shownText(text, images.length > 0);
  const restart = ['dead', 'stopped'].includes(derive(panel).status.id);
  sequence += 1;
  const before = panel.full ? countBefore(panel.full, panel.pending, shown) : 0;
  const entry = { id: sequence, text, images, shown, before, status: 'sending', restart };
  panel.pending.push(entry);
  box.clear();
  panel.stick = true;
  draw(panel);
  toEnd(panel);
  await deliver(panel, entry);
}

// --- drawing and reading ---

function draw(panel) {
  const d = derive(panel);
  const { nodes, sig } = logOf(panel, d);
  drawHead(panel, d);
  drawDock(panel, d);
  if (panel.seen.log === sig) {
    return;
  }
  panel.seen.log = sig;
  const scroll = scroller(panel);
  const top = scroll?.scrollTop ?? 0;
  panel.log.replaceChildren(...nodes);
  if (scroll) {
    // The log is shorter for a moment while it is replaced: the end or the place is set again at once.
    scroll.scrollTop = panel.stick ? scroll.scrollHeight : top;
  }
}

/** Follows the end of the feed while the owner stays there; the pill brings them back. */
function watchScroll(panel) {
  const scroll = scroller(panel);
  if (!scroll || panel.watched === scroll) {
    return;
  }
  panel.watched = scroll;
  scroll.addEventListener('scroll', () => {
    if (panel.el.isConnected && scroll.clientHeight > 0) {
      panel.stick = gapOf(scroll) < FOLLOW_PX;
      panel.jump.hidden = panel.stick;
    }
  });
}

function schedule(panel) {
  clearTimeout(panel.timer);
  panel.timer = null;
  if (!panel.el.isConnected) {
    return;
  }
  const d = derive(panel);
  const fast = d.busy || Date.now() < panel.fastUntil;
  const delay = fast ? BUSY_MS : d.live ? LIVE_MS : 0;
  if (delay > 0) {
    panel.timer = setTimeout(() => {
      panel.timer = null;
      void read(panel);
    }, delay);
    panel.timer.unref?.();
  }
}

async function fetchFeed(panel) {
  try {
    const response = await fetch(`/orch/feed?${new URLSearchParams({ parent: panel.parent })}`);
    const data = await response.json();
    panel.data = response.ok ? data : { error: data.error };
  } catch (error) {
    panel.data = { error: failureOf(error) };
  }
  draw(panel);
}

/** One read, then another when one was asked for during it: that one may know a newer change. */
async function readAgain(panel) {
  panel.again = false;
  await fetchFeed(panel);
  if (panel.again) {
    await readAgain(panel);
  }
}

/** Reads the feed now, or after the read in progress. */
function read(panel) {
  if (panel.reading) {
    panel.again = true;
    return panel.reading;
  }
  panel.reading = readAgain(panel).finally(() => {
    panel.reading = null;
    schedule(panel);
  });
  return panel.reading;
}

/** What follows each call: the page puts the element in, then the composer takes its focus back. */
function settle(panel) {
  watchScroll(panel);
  panel.composer?.reclaim();
  if (panel.stick) {
    toEnd(panel);
  }
  if (!panel.timer && !panel.reading) {
    schedule(panel);
  }
}

function build(parent) {
  const head = h('header', { class: 'orch-head' });
  const log = h('div', { class: 'orch-log', role: 'log', 'aria-label': 'Orchestrator conversation' });
  const jump = h('button', { type: 'button', class: 'orch-jump', hidden: true }, 'Jump to latest ↓');
  const dock = h('div', { class: 'orch-dock' });
  const el = h('div', { class: 'orch-feed', 'data-parent': parent }, head, log, dock);
  const panel = {
    el,
    head,
    log,
    dock,
    jump,
    parent,
    data: null,
    stamp: null,
    filter: 'all',
    open: new Map(),
    opened: new Set(),
    pending: [],
    full: null,
    seen: {},
    stick: true,
    fastUntil: 0,
    timer: null,
    reading: null,
    again: false,
    dockKind: null,
    composer: null,
    settingsOpen: false,
    watched: null,
  };
  jump.addEventListener('click', () => {
    panel.stick = true;
    jump.hidden = true;
    toEnd(panel);
  });
  panels.set(parent, panel);
  return panel;
}

/**
 * The element of the feed of parent `parent`. It stays between two draws, and is read again when the orchestrator
 * of `model`, its open questions or a setting changed; while a turn runs it is read each second. `post` sends an
 * answer, a switch or a message; `nav` (optional) opens the other chats.
 */
export function orchPanel(parent, model, post, nav = null) {
  const fresh = !panels.has(parent);
  const panel = panels.get(parent) ?? build(parent);
  panel.post = post;
  panel.nav = nav;
  panel.autoMerge = model.webui?.autoMerge === true;
  panel.demonstrator = model.webui?.demonstrator !== false;
  panel.shipped = !model.features?.some((f) => f.n === parent);
  const chats = Boolean(model.webui?.chats);
  panel.chats = chats;
  const own = model.webui?.orchestrators?.find((o) => o.parent === parent);
  panel.own = own;
  if (fresh) {
    draw(panel);
  }
  // An offered Undo goes away when the runner takes it, or starts a sub-ticket.
  const offered = panel.data?.optimizerRows?.some((r) => r.undo);
  const tick = own?.live || offered ? Math.floor(Date.now() / LIVE_MS) : 0;
  const asked = (model.decisions ?? []).filter((d) => d.key === `p${parent}`).map((d) => d.id);
  const optimizers = model.hive?.optimizers;
  const stamp = JSON.stringify([
    chats,
    own,
    tick,
    asked,
    optimizers,
    panel.autoMerge,
    panel.demonstrator,
    panel.shipped,
  ]);
  // Keep no transcript text in the page while the setting is off.
  if (!chats && panel.data?.chats) {
    panel.data = null;
    panel.seen = {};
    draw(panel);
  }
  if (panel.stamp !== stamp) {
    panel.stamp = stamp;
    void read(panel);
  }
  queueMicrotask(() => settle(panel));
  return panel.el;
}
