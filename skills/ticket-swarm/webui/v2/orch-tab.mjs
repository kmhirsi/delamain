// The "Orchestrator #n" tab of the inspector: the feed of the orchestrator of a feature, from `GET /orch/feed`.
import { h } from './dom.mjs';
import { feedModel, FILTERS } from './orch-feed.mjs';

/** A live orchestrator writes with no change of the model: its feed is read again after this time. */
const LIVE_MS = 5000;

/** The feed of each parent: `{ el, data, stamp, filter, open }`. */
const panels = new Map();

const money = (usd, estimate) => `${estimate ? '~' : ''}$${usd.toFixed(2)}`;
const note = (text) => h('p', { class: 'muted' }, text);

function rowOf(row) {
  const who = row.type === 'message' ? h('b', {}, row.from) : null;
  const link = row.href ? h('a', { href: row.href }, `#${row.ticket}`) : null;
  return h('li', { 'data-type': row.type }, ...[who, h('span', {}, row.text), link].filter(Boolean));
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
  if (!open) {
    return h('section', {}, divider);
  }
  const rows = session.rows.length > 0 ? h('ul', { class: 'orch-rows' }, ...session.rows.map(rowOf)) : note('No rows.');
  return h('section', {}, divider, rows);
}

function filterBar(panel, feed) {
  // With the chats off there is no message to filter.
  const filters = panel.data.chats ? FILTERS : [];
  const buttons = filters.map(({ id, name }) => {
    const button = h(
      'button',
      { type: 'button', 'data-filter': id, 'aria-pressed': String(panel.filter === id) },
      name,
    );
    button.addEventListener('click', () => {
      panel.filter = id;
      draw(panel);
    });
    return button;
  });
  const estimate = feed.sessions.some((s) => s.estimate);
  return h('div', { class: 'orch-filter' }, ...buttons, h('span', { class: 'total' }, money(feed.usd, estimate)));
}

function content(panel) {
  const { data } = panel;
  if (!data) {
    return [note('Loading…')];
  }
  if (data.error) {
    return [note(data.error)];
  }
  const filter = data.chats ? panel.filter : 'all';
  const feed = feedModel(data.records, { chats: data.chats, filter });
  if (feed.sessions.length === 0) {
    return [note('This feature has no orchestrator session.')];
  }
  return [filterBar(panel, feed), ...feed.sessions.map((s, i) => sessionOf(panel, s, i))];
}

function draw(panel) {
  panel.el.replaceChildren(...content(panel));
}

async function read(panel, parent) {
  try {
    const response = await fetch(`/orch/feed?${new URLSearchParams({ parent })}`);
    const data = await response.json();
    panel.data = response.ok ? data : { error: data.error };
  } catch (error) {
    panel.data = { error: error.message };
  }
  draw(panel);
}

/**
 * The element of the feed of parent `parent`. It stays between two draws, and is read again when the orchestrator
 * of `model` or the chats setting changed.
 */
export function orchPanel(parent, model) {
  let panel = panels.get(parent);
  if (!panel) {
    const el = h('div', { class: 'orch-feed', 'data-parent': parent });
    panel = { el, data: null, stamp: null, filter: 'all', open: new Map() };
    panels.set(parent, panel);
    draw(panel);
  }
  const chats = Boolean(model.webui?.chats);
  const own = model.webui?.orchestrators?.find((o) => o.parent === parent);
  const tick = own?.live ? Math.floor(Date.now() / LIVE_MS) : 0;
  const stamp = JSON.stringify([chats, own, tick]);
  // Keep no transcript text in the page while the setting is off.
  if (!chats && panel.data?.chats) {
    panel.data = null;
    draw(panel);
  }
  if (panel.stamp !== stamp) {
    panel.stamp = stamp;
    void read(panel, parent);
  }
  return panel.el;
}
