import { btn } from './code-block.mjs';
import { h, icon } from './dom.mjs';
import { whenText } from './pet-model.mjs';

const RECENT_MS = 8 * 60 * 60e3;
const WORDS = { need: 'Asks you', work: 'Working', fail: 'Stopped', new: 'New answer', done: 'Read' };
const ACT = { need: 'need', work: 'think', fail: 'fail', new: 'done', done: 'idle' };

const LEAD = /^(?:please|can you|could you|hey|hi|ok|okay)[\s,]+/iu;

export const chatName = (title) => {
  const line = String(title ?? '')
    .split('\n')[0]
    .replace(LEAD, '')
    .trim();
  return line ? `${line.charAt(0).toUpperCase()}${line.slice(1)}` : 'Untitled chat';
};

export function markOf(chat, { current, seen, since }) {
  if (chat.at === 'need' || chat.at === 'work') {
    return chat.at;
  }
  const read = chat.id === current || (chat.updated ?? 0) <= (seen[chat.id] ?? since);
  return read ? 'done' : chat.at === 'fail' ? 'fail' : 'new';
}

export const staysUp = ({ mark, updated, closed = 0 }, now = Date.now()) =>
  mark !== 'done' || (now - updated < RECENT_MS && closed < updated);

export function chatsShown(threads, { current, seen = {}, closed = {}, since = 0, now = Date.now() }) {
  return threads
    .map((chat) => ({ ...chat, mark: markOf(chat, { current, seen, since }) }))
    .filter(({ id, mark, updated }) => id === current || staysUp({ mark, updated, closed: closed[id] }, now))
    .toSorted((a, b) => (a.born ?? 0) - (b.born ?? 0));
}

const ORBS = {
  need: { act: 'asking', halo: 'call' },
  work: { act: 'reasoning', halo: null },
  fail: { act: 'failed', halo: 'dead' },
  new: { act: 'done', halo: 'open' },
};

export const bubblesOf = (chats, current) =>
  chats
    .filter(({ id, mark }) => id !== current && Object.hasOwn(ORBS, mark))
    .map(({ id, title, mark, model }) =>
      Object.assign({ id, model, name: chatName(title), word: WORDS[mark], tone: ACT[mark] }, ORBS[mark]),
    );

function chip(chat, { current, onOpen, onClose }) {
  const name = chatName(chat.title);
  const here = chat.id === current;
  const open = btn(
    `${name}. ${WORDS[chat.mark]}`,
    [h('i', { 'aria-hidden': 'true' }), h('span', {}, name)],
    () => onOpen(chat.id),
    { cls: 'ghost pet-chat-open', title: `${chat.title || name}\n${WORDS[chat.mark]}` },
  );
  const closes = chat.mark !== 'work' && chat.mark !== 'need';
  return h(
    'li',
    { class: 'pet-chat', 'data-act': ACT[chat.mark], 'data-mark': chat.mark, 'data-here': here ? '' : null },
    open,
    closes
      ? btn(`Put away ${name}`, icon('close'), () => onClose(chat), { cls: 'ghost pet-chat-close', title: 'Put away' })
      : null,
  );
}

const fresh = (acts) =>
  h(
    'li',
    { class: 'pet-chat', 'data-act': 'idle', 'data-mark': 'draft', 'data-here': '' },
    btn('New chat', [h('i', { 'aria-hidden': 'true' }), h('span', {}, 'New chat')], acts.onFresh, {
      cls: 'ghost pet-chat-open',
    }),
  );

export function pastRow(past, { current, onOpen }) {
  const row = btn(
    past.title || 'Untitled chat',
    [
      icon(`provider-${past.provider === 'antigravity' ? 'antigravity' : 'claude'}`),
      h('span', { class: 'pet-past-title' }, past.title || 'Untitled chat'),
      past.busy ? h('span', { class: 'spinner' }) : null,
      h(
        'time',
        { class: 'muted', datetime: Number.isFinite(past.updated) ? new Date(past.updated).toISOString() : null },
        whenText(past.updated),
      ),
    ],
    () => onOpen(past.id),
    { cls: 'ghost pet-past' },
  );
  row.setAttribute('aria-current', String(past.id === current));
  return row;
}

export function chatRow(chats, acts) {
  return [...chats.map((chat) => chip(chat, acts)), acts.current ? null : fresh(acts)].filter(Boolean);
}
