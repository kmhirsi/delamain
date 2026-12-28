import { answerPath } from './answer-path.mjs';
import { h, icon } from './dom.mjs';
import { elapsed } from '../views/feature/node.mjs';
import { pendingNote, sourcePending } from './pending.mjs';
import { petOpen } from './pet-ask.mjs';
import { demoBadge, demoHref } from '../views/execution/proof.mjs';
import { ageOf, KINDS, place, timerText } from '../views/inbox/inbox.mjs';
import { markRead, onRead, storedReadAt, trayNotices } from '../views/inbox/notices.mjs';

export { trayNotices };

const MINUTE = 60e3;
const PENDING_MS = 10e3;

const state = { pending: new Set(), seen: null, redraw: null };

const SHOWN = 2;

onRead(() => state.redraw?.());

export const plainAnswers = (item) =>
  item.kind === 'cleanup'
    ? []
    : (item.answers ?? []).filter(({ action }) => !action.url && !action.proof && !action.page);

async function send(item, action, post) {
  state.pending.add(item.id);
  state.redraw();
  const ran = await post(answerPath(action), action);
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

const PROVEN = new Set(['pr', 'human', 'land']);

function take(item, action, { tray, post }) {
  if (action.page) {
    tray.hidePopover?.();
    location.hash = action.page;
  } else if (action.proof) {
    tray.hidePopover?.();
    location.hash = demoHref(action.proof);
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
  if (item.kind === 'question') {
    const words = h('a', { class: 'button ghost', href: itemHref(item) }, 'Answer in words');
    words.addEventListener('click', () => tray.hidePopover());
    buttons.push(words);
  }
  if (item.kind === 'chat') {
    const open = h('button', { type: 'button', class: 'ghost' }, 'Open the chat');
    open.addEventListener('click', () => {
      tray.hidePopover?.();
      petOpen(item.chat);
    });
    buttons.push(open);
  }
  const badge = demoBadge(item.demo);
  return buttons.length > 0 || badge ? h('div', { class: 'inbox-answers' }, ...buttons, badge) : null;
}

const itemHref = (item) => `#inbox?item=${encodeURIComponent(item.id)}`;

function trayRow(tray, row, ...after) {
  const link = h(
    'a',
    { class: 'inbox-row', href: row.href, 'data-item': row.id },
    h('span', { class: 'inbox-icon', 'data-tone': row.tone, title: row.word }, icon(row.icon)),
    h('span', { class: 'inbox-title cut' }, row.title),
    h('span', { class: 'inbox-age' }, row.age),
    h('span', { class: row.cut ? 'inbox-sub cut' : 'inbox-sub' }, row.sub),
  );
  link.addEventListener('click', () => tray.hidePopover());
  return h('div', { class: 'tray-item' }, link, ...after);
}

function entry(item, tray, post) {
  const kind = KINDS[item.kind];
  const sub = [item.reason || place(item), timerText(item)].filter(Boolean).join(' · ');
  const row = { ...kind, href: itemHref(item), id: item.id, title: item.title, age: ageOf(item), sub };
  return trayRow(tray, row, answers(item, tray, post));
}

function notice(item, tray) {
  const age = Date.parse(item.at) > 0 ? elapsed(item.at) : '';
  return trayRow(tray, { ...item, id: undefined, word: undefined, age, cut: true });
}

const section = (name, tone, rows) =>
  rows.length > 0 ? h('section', {}, h('h3', { class: 'caps tray-section', 'data-tone': tone }, name), ...rows) : null;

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
  const pending = reading ? pendingNote(['stale'], model) : null;
  const read = h('button', { type: 'button', class: 'ghost', disabled: notices.length === 0 }, 'Mark all read');
  read.addEventListener('click', markRead);
  const foot = h('footer', {}, h('span', {}, 'A question also shows on its lane in the Map'), read);
  const needs = items.map((item) => entry(item, tray, post));
  const info = notices.map((item) => notice(item, tray));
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
