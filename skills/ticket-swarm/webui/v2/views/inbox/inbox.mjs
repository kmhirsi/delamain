import { permission, askPermission } from '../../shell/alarm.mjs';
import { answerPath } from '../../shell/answer-path.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { elapsed, ticketNode } from '../feature/node.mjs';
import { pendingNote } from '../../shell/pending.mjs';
import { demoBadge, demoHref } from '../execution/proof.mjs';
import { eventTime } from '../../shell/status.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { petOpen } from '../../shell/pet-ask.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { justSent, publishReview, reviewStamp } from './publish-review.mjs';
import { inboxContext } from './inbox-context.mjs';
import { markRead, onRead, storedReadAt, trayNotices } from './notices.mjs';

export const KINDS = {
  permission: { word: 'Permission', icon: 'lock', tone: 'amber' },
  question: { word: 'Question', icon: 'question', tone: 'blue' },
  chat: { word: 'A chat asks', icon: 'question', tone: 'amber' },
  stop: { word: 'Stopped', icon: 'died', tone: 'red' },
  died: { word: 'Runner crashed', icon: 'died', tone: 'red' },
  pr: { word: 'Ready to review', icon: 'pr', tone: 'purple' },
  land: { word: 'Landing stopped', icon: 'pr', tone: 'amber' },
  cleanup: { word: 'Clean up', icon: 'trash', tone: 'grey' },
  flaky: { word: 'Flaky tests', icon: 'need', tone: 'amber' },
  orch: { word: 'Orchestrator crashed', icon: 'died', tone: 'red' },
  human: { word: 'Your turn', icon: 'need', tone: 'amber' },
  publish: { word: 'Ready to publish', icon: 'pr', tone: 'purple' },
};
const MINUTE = 60e3;
const PENDING_MS = 10e3;

const state = {
  id: null,
  index: 0,
  pending: new Set(),
  items: [],
  shown: null,
  el: null,
  nav: null,
  timer: 0,
  askedNotices: false,
};

export const ageOf = (item) => (Date.parse(item.at) > 0 ? elapsed(item.at) : '');

export function timerText({ deadline, fallback }) {
  if (!deadline) {
    return null;
  }
  const minutes = Math.max(0, Math.ceil((Date.parse(deadline) - Date.now()) / MINUTE));
  const what = /^\w+$/u.test(fallback ?? '') ? `auto-${fallback.toLowerCase()}` : 'default answer';
  return `${what} in ${minutes}m`;
}

export const place = (item) => [item.key, item.ticket ? `#${item.ticket}` : null].filter(Boolean).join(' · ');

function open(id) {
  state.id = id;
  state.index = state.items.findIndex((i) => i.id === id);
  state.nav.redraw();
}

export function move(step) {
  const next = state.items[Math.min(state.items.length - 1, Math.max(0, state.index + step))];
  if (next) {
    open(next.id);
  }
  return Boolean(next);
}

export function press(letter) {
  const found = state.el?.querySelector(`.inbox-detail button[data-answer="${letter}"]:enabled`);
  found?.click();
  return Boolean(found);
}

async function send(item, action) {
  state.pending.add(item.id);
  const next = state.items[state.index + 1] ?? state.items[state.index - 1];
  open(next?.id ?? item.id);
  const ran = await state.nav.post(answerPath(action), action);
  if (ran) {
    setTimeout(() => {
      state.pending.delete(item.id);
      state.nav.redraw();
    }, PENDING_MS);
    return;
  }
  state.pending.delete(item.id);
  open(item.id);
}

function answer(item, { label, action }) {
  if (action.proof) {
    state.nav.go(demoHref(action.proof));
    return;
  }
  if (action.page) {
    state.nav.go(`#${action.page}`);
    return;
  }
  if (action.url) {
    if (/^https?:/u.test(action.url)) {
      window.open(action.url, '_blank', 'noopener');
      move(1);
    }
    return;
  }
  if (item.kind === 'cleanup') {
    const list = h('pre', {}, item.detail);
    ask('Clean up these worktrees and branches?', [list], { label, submit: () => void send(item, action) });
    return;
  }
  void send(item, action);
}

function row(item, selected) {
  const kind = KINDS[item.kind];
  const sub = [place(item) || item.reason, timerText(item)].filter(Boolean).join(' · ');
  const el = h(
    'button',
    { type: 'button', class: 'inbox-row', 'data-item': item.id, 'aria-current': selected ? 'true' : null },
    h('span', { class: 'inbox-icon', 'data-tone': kind.tone, title: kind.word }, icon(kind.icon)),
    h('span', { class: 'inbox-title cut' }, item.title),
    h('span', { class: 'inbox-age' }, ageOf(item)),
    h('span', { class: 'inbox-sub cut' }, sub),
  );
  el.addEventListener('click', () => open(item.id));
  return el;
}

function ticketOf(item, model) {
  const own = model.webui?.selected === item.key ? model.run?.tickets : [];
  const parent = Number(/^p(?<n>\d+)/u.exec(item.key)?.groups.n ?? 0);
  const groups = [...model.features, { n: 0, tickets: model.loose ?? [] }, { n: parent, tickets: own }];
  for (const feature of groups) {
    const ticket = feature.tickets?.find((t) => t.n === item.ticket);
    if (ticket) {
      return { ticket, feature };
    }
  }
  return null;
}

function button(letter, label, { primary = false, disabled = false, click }) {
  const el = h(
    'button',
    { type: 'button', class: primary ? 'primary' : null, 'data-answer': letter, disabled },
    label,
    h('kbd', {}, letter),
  );
  el.addEventListener('click', click);
  return el;
}

function buttons(item, found) {
  const disabled = state.pending.has(item.id);
  const answers = item.answers.map((a, i) =>
    button(a.letter, a.label, { primary: i === 0, disabled, click: () => answer(item, a) }),
  );
  if (found?.feature.n) {
    const hash = `#feature/${found.feature.n}?sel=${item.ticket}`;
    answers.push(button('O', 'Open the ticket', { click: () => state.nav.go(hash) }));
  }
  if (item.chat) {
    answers.push(button('O', 'Open the chat', { click: () => petOpen(item.chat) }));
  }
  return h('div', { class: 'inbox-answers' }, ...answers);
}

function detail(item, model) {
  if (item.kind === 'publish') {
    return publishReview(item.parent, state.nav);
  }
  const kind = KINDS[item.kind];
  const found = item.ticket ? ticketOf(item, model) : null;
  const age = ageOf(item);
  const timer = timerText(item);
  const where = [place(item), age ? `asked ${age} ago` : null].filter(Boolean).join(' · ');
  const node = found ? ticketNode(found.ticket, { ...found, model, selected: null }) : null;
  const clock = timer ? icon('clock') : null;
  const chip = timer ? h('span', { class: 'chip inbox-timer', 'data-tone': 'grey' }, clock, timer) : null;
  const mark = h('span', { class: 'chip', 'data-tone': kind.tone }, kind.word);
  return h(
    'article',
    { class: 'inbox-detail', 'data-item-detail': item.id },
    h('div', { class: 'inbox-meta' }, mark, demoBadge(item.demo), h('span', {}, where), chip),
    h('h1', {}, item.title),
    h('p', { class: 'inbox-reason' }, item.reason),
    item.detail && item.detail !== item.reason ? h('pre', {}, item.detail) : null,
    buttons(item, found),
    node ? h('h2', {}, 'Where it is') : null,
    node ? h('div', { class: 'inbox-node' }, node) : null,
    h(
      'p',
      { class: 'inbox-hint' },
      h('kbd', {}, 'J'),
      h('kbd', {}, 'K'),
      ' move in the list. An answer opens the next item.',
    ),
  );
}

function nothing(answeredAt, reading, info) {
  const ago = elapsed(answeredAt);
  const last = answeredAt ? `Last answer at ${eventTime(answeredAt)}${ago ? ` (${ago} ago)` : ''}` : 'No answer yet';
  const words = [h('h1', {}, 'Nothing needs you'), h('p', {}, last), reading, info];
  return h('div', { class: 'empty' }, h('div', {}, ...words));
}

export function noticeLine(permissionNow, pressed) {
  if (permissionNow === 'denied') {
    return 'Desktop notifications are blocked: allow them for this site in the browser settings.';
  }
  return permissionNow === 'default' && pressed ? 'The browser closed the question without an answer.' : null;
}

function notices() {
  const now = permission();
  const line = noticeLine(now, state.askedNotices);
  const hint = line ? h('span', { class: 'chip', role: 'status', 'data-tone': 'amber' }, line) : null;
  if (now !== 'default') {
    return hint;
  }
  const el = h('button', { type: 'button', class: 'ghost' }, 'Allow desktop notifications');
  el.addEventListener('click', async () => {
    state.askedNotices = true;
    await askPermission();
    state.nav.redraw();
  });
  return h('span', { class: 'notices' }, el, hint);
}

function information(list) {
  if (list.length === 0) {
    return null;
  }
  const rows = list.map((n) =>
    h(
      'div',
      { class: 'tray-item' },
      h(
        'a',
        { class: 'inbox-row', href: n.href },
        h('span', { class: 'inbox-icon', 'data-tone': n.tone }, icon(n.icon)),
        h('span', { class: 'inbox-title cut' }, n.title),
        h('span', { class: 'inbox-age' }, Date.parse(n.at) > 0 ? elapsed(n.at) : ''),
        h('span', { class: 'inbox-sub cut' }, n.sub),
      ),
    ),
  );
  const read = h('button', { type: 'button', class: 'ghost' }, 'Mark all read');
  read.addEventListener('click', markRead);
  return h(
    'section',
    { class: 'inbox-info' },
    h('h3', { class: 'caps tray-section', 'data-tone': 'grey' }, 'For information'),
    ...rows,
    h('div', { class: 'inbox-info-foot' }, read),
  );
}

onRead(() => state.nav?.redraw());

function asked(items, query = {}) {
  return items.find((i) => i.id === query.item || (query.ticket && String(i.ticket) === query.ticket));
}

function current(items, query) {
  const found = state.id === null ? asked(items, query) : items.find((i) => i.id === state.id);
  const item = found ?? items[Math.min(state.index, items.length - 1)];
  state.id = item?.id ?? null;
  state.index = Math.max(0, items.indexOf(item));
  return item;
}

function sentReview(items) {
  const { shown, id } = state;
  const gone = shown?.kind === 'publish' && shown.id === id && !items.some((i) => i.id === id);
  return gone && justSent(shown.parent) ? shown : null;
}

function tick(el, nav) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    if (el.dataset.view === 'inbox') {
      nav.redraw();
    }
  }, MINUTE / 2);
}

export function render(el, model, nav) {
  if (!el.querySelector(':scope > .inbox, :scope > .empty')) {
    state.id = asked(model?.inbox ?? [], nav.query)?.id ?? state.id;
    state.shown = null;
  }
  const items = model?.inbox ?? [];
  Object.assign(state, { items, el, nav });
  if (!model) {
    return;
  }
  tick(el, nav);
  const item = sentReview(items) ?? current(items, nav.query);
  state.shown = item;
  petSees('inbox', inboxContext({ items, item }));
  const found = item?.ticket ? ticketOf(item, model) : null;
  const list = trayNotices(model, { readAt: storedReadAt() });
  const minute = Math.floor(Date.now() / MINUTE);
  const reading = pendingNote(['stale'], model);
  const review = item?.kind === 'publish' ? reviewStamp(item.parent) : null;
  const seen = JSON.stringify([
    items,
    item?.id,
    [...state.pending],
    model.answeredAt,
    review ?? minute,
    found,
    model.hive,
    !reading,
    list,
  ]);
  const old = el.firstElementChild;
  if (old?.dataset.seen === seen) {
    return;
  }
  const rows = items.map((i) => row(i, i === item));
  const head = h('header', {}, h('h2', {}, 'Inbox'), h('span', { class: 'chip' }, `Open ${items.length}`), notices());
  const info = information(list);
  const box = item
    ? h('div', { class: 'inbox' }, h('div', { class: 'inbox-list' }, head, reading, ...rows), detail(item, model), info)
    : nothing(model.answeredAt, reading, info);
  box.dataset.seen = seen;
  el.replaceChildren(box);
  box.querySelector('[aria-current="true"].inbox-row')?.scrollIntoView({ block: 'nearest' });
}
