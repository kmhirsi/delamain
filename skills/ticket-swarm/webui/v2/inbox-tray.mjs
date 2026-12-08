// The Inbox tray of Web UI v2: the items that wait for the owner, under the bell of the title bar. An item with a
// plain answer takes it here; each item opens in the Inbox view.
import { h, icon } from './dom.mjs';
import { demoBadge, openProof } from './proof-viewer.mjs';
import { ageOf, KINDS, place, timerText } from './views/inbox.mjs';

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
  if (list.length === 0) {
    return null;
  }
  const disabled = state.pending.has(item.id);
  const buttons = list.map(({ label, action }, i) => {
    const button = h('button', { type: 'button', class: i === 0 ? 'primary' : null, disabled }, label);
    button.addEventListener('click', () => take(item, action, { tray, post }));
    return button;
  });
  return h('div', { class: 'inbox-answers' }, ...buttons, demoBadge(item.demo));
}

function entry(item, tray, post) {
  const kind = KINDS[item.kind];
  const sub = [place(item) || item.reason, timerText(item)].filter(Boolean).join(' · ');
  const row = h(
    'a',
    { class: 'inbox-row', href: `#inbox?item=${encodeURIComponent(item.id)}`, 'data-item': item.id },
    h('span', { class: 'inbox-icon', 'data-tone': kind.tone, title: kind.word }, icon(kind.icon)),
    h('span', { class: 'inbox-title cut' }, item.title),
    h('span', { class: 'inbox-age' }, ageOf(item)),
    h('span', { class: 'inbox-sub cut' }, sub),
  );
  row.addEventListener('click', () => tray.hidePopover());
  return h('div', { class: 'tray-item' }, row, answers(item, tray, post));
}

/** Draws the Inbox items of `model` in `tray`; `post(path, body)` sends an answer. An unchanged tray stays. */
export function drawInboxTray(tray, model, { post }) {
  const items = model?.inbox ?? [];
  state.redraw = () => {
    state.seen = null;
    drawInboxTray(tray, model, { post });
  };
  const seen = JSON.stringify([items, [...state.pending], Math.floor(Date.now() / MINUTE)]);
  if (state.seen === seen) {
    return;
  }
  state.seen = seen;
  const all = h('a', { href: '#inbox' }, 'Open the Inbox');
  all.addEventListener('click', () => tray.hidePopover());
  const head = h('header', {}, h('h2', {}, 'Inbox'), h('span', { class: 'chip' }, `Open ${items.length}`), all);
  const body = items.length > 0 ? items.map((item) => entry(item, tray, post)) : [h('p', {}, 'Nothing needs you')];
  tray.replaceChildren(head, ...body);
}
