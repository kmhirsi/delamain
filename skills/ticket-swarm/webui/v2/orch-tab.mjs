// The "Orchestrator #n" tab of the inspector: the feed of the orchestrator of a feature, from `GET /orch/feed`.
import { switchRow } from './delegate.mjs';
import { h } from './dom.mjs';
import { optimizerRow } from './optimizer-row.mjs';
import { feedModel, FILTERS } from './orch-feed.mjs';
import { questionCard } from './question-card.mjs';

/** A live orchestrator writes with no change of the model: its feed is read again after this time. */
const LIVE_MS = 5000;

/** The feed of each parent: `{ el, parent, data, stamp, filter, open, post, autoMerge, shipped }`. */
const panels = new Map();

const money = (usd, estimate) => `${estimate ? '~' : ''}$${usd.toFixed(2)}`;
const note = (text) => h('p', { class: 'muted' }, text);

function rowOf(panel, row) {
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
  // Questions with no session have no divider.
  if (session.id === 'questions') {
    return h('section', {}, h('ul', { class: 'orch-rows' }, ...session.rows.map((row) => rowOf(panel, row))));
  }
  if (!open) {
    return h('section', {}, divider);
  }
  const rows =
    session.rows.length > 0
      ? h('ul', { class: 'orch-rows' }, ...session.rows.map((row) => rowOf(panel, row)))
      : note('No rows.');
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

/** Sends a change, then reads the feed again: a refused one shows the saved value. */
async function change(panel, path, body) {
  await panel.post(path, body);
  await read(panel, panel.parent);
}

/** The switches of the feature, as the Delegate dialog has them; none once it shipped. */
function switches(panel) {
  if (panel.shipped) {
    return null;
  }
  // The read after the post draws the switch again: it shows the new value, not the one of the last model.
  const autoMerge = (on) => {
    panel.autoMerge = on;
    void change(panel, '/settings', { autoMerge: on });
  };
  const optimizer = (on) => void change(panel, '/orch', { action: 'optimizer', parent: panel.parent, optimizer: on });
  return h(
    'div',
    { class: 'orch-switches' },
    switchRow('Auto merge', panel.autoMerge, autoMerge, 'Merge the finished parent'),
    switchRow('Optimizer', panel.data.optimizer !== false, optimizer, 'Split or replan costly tickets'),
  );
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
  const { chats, questions, optimizerRows: optimizer } = data;
  const feed = feedModel(data.records, { chats, filter, questions, optimizer });
  if (feed.sessions.length === 0) {
    return [switches(panel), note('This feature has no orchestrator session.')];
  }
  return [switches(panel), filterBar(panel, feed), ...feed.sessions.map((s, i) => sessionOf(panel, s, i))];
}

function draw(panel) {
  panel.el.replaceChildren(...content(panel).filter(Boolean));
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
 * of `model`, its open questions or a setting changed. `post` sends an answer or a switch.
 */
export function orchPanel(parent, model, post) {
  let panel = panels.get(parent);
  if (!panel) {
    const el = h('div', { class: 'orch-feed', 'data-parent': parent });
    panel = { el, parent, data: null, stamp: null, filter: 'all', open: new Map() };
    panels.set(parent, panel);
    draw(panel);
  }
  panel.post = post;
  panel.autoMerge = model.webui?.autoMerge === true;
  panel.shipped = !model.features?.some((f) => f.n === parent);
  const chats = Boolean(model.webui?.chats);
  const own = model.webui?.orchestrators?.find((o) => o.parent === parent);
  // An offered Undo goes away when the runner takes it, or starts a sub-ticket.
  const offered = panel.data?.optimizerRows?.some((r) => r.undo);
  const tick = own?.live || offered ? Math.floor(Date.now() / LIVE_MS) : 0;
  const asked = (model.decisions ?? []).filter((d) => d.key === `p${parent}`).map((d) => d.id);
  const optimizers = model.hive?.optimizers;
  const stamp = JSON.stringify([chats, own, tick, asked, optimizers, panel.autoMerge, panel.shipped]);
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
