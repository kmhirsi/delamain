// The Inbox tray of Web UI v2: the items that wait for the owner, under the bell of the title bar. An item with a
// plain answer takes it here; each item opens in the Inbox view.
import { h, icon } from './dom.mjs';
import { elapsed } from '../views/feature/node.mjs';
import { pendingNote, sourcePending } from './pending.mjs';
import { demoBadge, openProof } from '../views/inbox/proof-viewer.mjs';
import { ageOf, KINDS, place, timerText } from '../views/inbox/inbox.mjs';

const MINUTE = 60e3;
/** How long an answered item takes no second answer while the model still has it. */
const PENDING_MS = 10e3;

/** The answered items that the model may still have, and what the tray shows now. */
const state = { pending: new Set(), seen: null, redraw: null };

/** How many answers of an item the tray shows: the Inbox view has all of them. */
const SHOWN = 2;

/** The answers of `item` that need no dialog and no other page: the tray sends them as they are. */
export const plainAnswers = (item) =>
  item.kind === 'cleanup' ? [] : (item.answers ?? []).filter(({ action }) => !action.url && !action.proof);

async function send(item, action, post) {
  state.pending.add(item.id);
  state.redraw();
  // An action of an orchestrator names its parent.
  const ran = await post(action.parent === undefined ? '/action' : '/orch', action);
  if (ran) {
    setTimeout(() => {
      state.pending.delete(item.id);
      state.redraw();
    }, PENDING_MS);
    return;
  }
  state.pending.delete(item.id);
  state.redraw();
}

/** The items with a proof: the tray has all their answers, also those that open the viewer or a page. */
const PROVEN = new Set(['pr', 'human']);

/** Takes one answer: the viewer, a page, else an action to send. */
function take(item, action, { tray, post }) {
  if (action.proof) {
    tray.hidePopover?.();
    void openProof(action.proof);
  } else if (!action.url) {
    void send(item, action, post);
  } else if (/^https?:/u.test(action.url)) {
    window.open(action.url, '_blank', 'noopener');
  }
}

function answers(item, tray, post) {
  const list = (PROVEN.has(item.kind) ? (item.answers ?? []) : plainAnswers(item)).slice(0, SHOWN);
  const disabled = state.pending.has(item.id);
  const buttons = list.map(({ label, action }, i) => {
    const button = h('button', { type: 'button', class: i === 0 ? 'primary' : null, disabled }, label);
    button.addEventListener('click', () => take(item, action, { tray, post }));
    return button;
  });
  // A question takes its answer in words in the Inbox view.
  if (item.kind === 'question') {
    const words = h('a', { class: 'button ghost', href: itemHref(item) }, 'Answer in words');
    words.addEventListener('click', () => tray.hidePopover());
    buttons.push(words);
  }
  const badge = demoBadge(item.demo);
  return buttons.length > 0 || badge ? h('div', { class: 'inbox-answers' }, ...buttons, badge) : null;
}

const itemHref = (item) => `#inbox?item=${encodeURIComponent(item.id)}`;

function entry(item, tray, post) {
  const kind = KINDS[item.kind];
  const sub = [item.reason || place(item), timerText(item)].filter(Boolean).join(' · ');
  const row = h(
    'a',
    { class: 'inbox-row', href: itemHref(item), 'data-item': item.id },
    h('span', { class: 'inbox-icon', 'data-tone': kind.tone, title: kind.word }, icon(kind.icon)),
    h('span', { class: 'inbox-title cut' }, item.title),
    h('span', { class: 'inbox-age' }, ageOf(item)),
    h('span', { class: 'inbox-sub' }, sub),
  );
  row.addEventListener('click', () => tray.hidePopover());
  return h('div', { class: 'tray-item' }, row, answers(item, tray, post));
}

const DAY = 24 * 3600e3;
const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The parent number of a run key: `p12` and `p12-catchup` give 12. */
const parentOfKey = (key) => /^p(?<n>\d+)/u.exec(String(key))?.groups.n ?? null;

/**
 * What the tray shows for information, newest first: the features merged in the last day and the optimizer runs
 * at work. `readAt` (ms) hides what came before the owner marked all read.
 */
export function trayNotices(model, { now = Date.now(), readAt = 0 } = {}) {
  const merged = (model?.shipped ?? [])
    .filter((f) => Date.parse(f.closedAt) > Math.max(now - DAY, readAt))
    .map((f) => ({
      id: `shipped-${f.n}`,
      icon: 'pass',
      tone: 'green',
      title: `#${f.n} merged`,
      sub: [f.title, plural(f.total, 'ticket'), plural(f.rounds, 'round'), money(f.costUsd)]
        .filter(Boolean)
        .join(' · '),
      at: f.closedAt,
      href: `#feature/${f.n}`,
    }));
  const optimizers = (model?.hive?.optimizers ?? [])
    .filter((o) => !(Date.parse(o.since) <= readAt))
    .map((o) => {
      const parent = parentOfKey(o.key);
      return {
        id: `optimizer-${o.key}-${o.ticket}`,
        icon: 'star',
        tone: 'purple',
        title: `Optimizer is looking at #${o.ticket}`,
        sub: [o.reason || o.trigger, 'No action needed'].filter(Boolean).join(' · '),
        at: o.since,
        href: parent ? `#feature/${parent}` : '#map',
      };
    });
  return [...merged, ...optimizers].toSorted((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

function notice(item, tray) {
  const row = h(
    'a',
    { class: 'inbox-row', href: item.href },
    h('span', { class: 'inbox-icon', 'data-tone': item.tone }, icon(item.icon)),
    h('span', { class: 'inbox-title cut' }, item.title),
    h('span', { class: 'inbox-age' }, Date.parse(item.at) > 0 ? elapsed(item.at) : ''),
    h('span', { class: 'inbox-sub cut' }, item.sub),
  );
  row.addEventListener('click', () => tray.hidePopover());
  return h('div', { class: 'tray-item' }, row);
}

const READ_KEY = 'webui.inboxReadAt';

function storedReadAt() {
  try {
    return Number(globalThis.localStorage?.getItem(READ_KEY)) || 0;
  } catch {
    return 0;
  }
}

function markRead() {
  try {
    globalThis.localStorage?.setItem(READ_KEY, String(Date.now()));
  } catch {
    // No storage: the notices stay.
  }
  state.redraw();
}

const section = (name, tone, rows) =>
  rows.length > 0 ? h('section', {}, h('h3', { class: 'caps tray-section', 'data-tone': tone }, name), ...rows) : null;

/**
 * Draws the Inbox items of `model` in `tray`; `post(path, body)` sends an answer. An unchanged tray stays. A
 * `sample` is a picture of the tray in the UI view: it reads and writes none of the state of the real tray.
 */
export function drawInboxTray(tray, model, { post, sample = false }) {
  const items = model?.inbox ?? [];
  const notices = trayNotices(model, { readAt: sample ? 0 : storedReadAt() });
  const reading = sample ? false : sourcePending('stale', model);
  if (!sample) {
    state.redraw = () => {
      state.seen = null;
      drawInboxTray(tray, model, { post });
    };
    const seen = JSON.stringify([items, notices, [...state.pending], Math.floor(Date.now() / MINUTE), reading]);
    if (state.seen === seen) {
      return;
    }
    state.seen = seen;
  }
  const all = h('a', { href: '#inbox' }, 'Open full page');
  all.addEventListener('click', () => tray.hidePopover());
  const counts = `${items.length} need${items.length === 1 ? 's' : ''} you · ${notices.length} for information`;
  const head = h('header', {}, h('h2', {}, 'Inbox'), h('span', { class: 'tray-counts' }, counts), all);
  const empty = items.length === 0 && notices.length === 0 ? h('p', {}, 'Nothing needs you') : null;
  // The cleanup items come from the stale list: until it is read, the tray says so.
  const pending = reading ? pendingNote(['stale'], model) : null;
  const read = h('button', { type: 'button', class: 'ghost', disabled: notices.length === 0 }, 'Mark all read');
  read.addEventListener('click', markRead);
  const foot = h('footer', {}, h('span', {}, 'A question also shows on its lane in the Map'), read);
  const needs = items.map((item) => entry(item, tray, post));
  const info = notices.map((item) => notice(item, tray));
  // `replaceChildren` writes a null as the text "null".
  tray.replaceChildren(
    ...[
      head,
      section('Needs you', 'amber', needs),
      section('For information', 'grey', info),
      empty,
      pending,
      foot,
    ].filter(Boolean),
  );
}
