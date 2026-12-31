import { opensChooser } from './chat-chooser.mjs';
import { chatBox } from './chat-box.mjs';
import { chatOptions, chatRows } from './chat-feed.mjs';
import { chatLog, keyAnswers, sinceText } from './chat-log.mjs';
import { chatMenu, foldRow, menuRow } from './chat-menu.mjs';
import { activityOf, mergeThread, providerOf } from './chat-model.mjs';
import { followChat, petPost } from './chat-poll.mjs';
import { btn } from './code-block.mjs';
import { h, icon } from './dom.mjs';
import { draggable, resized } from './drag.mjs';
import { pastRow } from './pet-chats.mjs';
import { factsOf, kindOf, whereWords } from './plain-model.mjs';
import { setHead, talkHead, talkLog } from './talk.mjs';

const KEY = 'webui.plain.';
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const TEXT_FIELDS = 'input, textarea, select, [contenteditable]';

function kept(provider) {
  try {
    return JSON.parse(localStorage.getItem(KEY + provider) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

function keep(provider, settings) {
  try {
    localStorage.setItem(KEY + provider, JSON.stringify(settings));
  } catch {
    return false;
  }
  return true;
}

export function plainWindow({ provider, id = null, where, planUsage, close, changed, moved, openPast }) {
  const state = {
    id,
    provider,
    draft: kept(provider),
    window: null,
    thread: null,
    error: '',
    sending: false,
    pending: null,
    sentCount: 0,
    unfolded: false,
    history: false,
    folds: {},
    cache: new Map(),
    replied: new Map(),
  };
  const busy = () => Boolean(state.thread?.meta?.busy);
  const settings = () => ({
    ...providerOf(chatOptions(), state.provider)?.defaults,
    ...state.draft,
    ...(state.window && { window: state.window }),
    ...state.thread?.settings,
    provider: state.provider,
  });

  const folds = foldRow(() => {
    state.unfolded = !state.unfolded;
    state.folds = {};
    draw();
  });
  const pastBtn = menuRow('Earlier plain chats', 'clock', () => {
    state.history = !state.history;
    draw();
  });
  const head = talkHead({
    role: 'chat',
    model: null,
    status: 'Ready',
    acts: [
      opensChooser(btn('New chat', icon('plus'))),
      chatMenu(pastBtn, folds.row),
      btn('Close', icon('close'), () => close(), { title: 'Close (Esc). The chat goes on' }),
    ],
    props: { class: 'talk-head pet-head' },
  });
  const face = head.querySelector('.talk-face');
  const name = head.querySelector('.talk-name');
  const past = h('nav', { class: 'pet-history', 'aria-label': 'Earlier plain chats', hidden: true });
  const log = talkLog({ tabindex: 0 });
  const talk = chatLog(log, {
    key: () => `plain|${state.id}`,
    thread: () => state.thread,
    sending: () => state.sending,
    pending: () => state.pending,
    error: () => state.error,
    unfolded: () => state.unfolded,
    model: () => settings().model,
    folds: () => state.folds,
    cache: () => state.cache,
    replied: () => state.replied,
    root: () => chatOptions()?.root ?? '',
    reply: (ask, choice, answers) => void reply(ask, choice, answers),
    stopTask: (task) => void stopTask(task),
    empty: () => emptyEl(),
    waits: () => Boolean(state.id) && !state.thread,
    tick: () => drawHead(),
  });
  const box = chatBox({
    without: new Set(['sees']),
    scope: h('span', { class: 'plain-scope' }, icon('folder'), h('span', {}, 'Only the repo')),
    asks: () => `Ask ${kindOf(state.provider).name}, / for commands, @ for files`,
    view: () => 'plain',
    options: chatOptions,
    settings,
    thread: () => state.thread,
    busy,
    sending: () => state.sending,
    planUsage,
    fail: (text) => {
      state.error = text;
      draw();
    },
    send: (message, shown) => submit(message, shown),
    stop: () => void petPost('/pet/stop', { id: state.id }).then(told),
    pick: (change) => void pick(change),
    newChat: () => openPast(null, state.provider),
    showOutput: (task) => talk.showOutput(task),
    stopTask: (task) => void stopTask(task),
    changed: () => draw(),
  });
  const el = h(
    'section',
    { class: 'pet-panel plain-chat ck-chat', role: 'dialog' },
    head,
    past,
    log,
    box.el,
    ...EDGES.map(grip),
  );
  box.dropOn(el);

  const poll = followChat({
    onThread(answer) {
      state.thread = mergeThread(state.thread, answer);
      if (state.pending && state.thread.items.slice(state.sentCount).some((item) => item.kind === 'you')) {
        state.pending = null;
      }
      draw();
    },
    onGone() {
      setId(null);
      draw();
    },
  });

  function boxNow() {
    const { left: x, top: y, width: w, height: tall } = el.getBoundingClientRect();
    return { x, y, w, h: tall };
  }

  function moves(handle, to) {
    let from = null;
    draggable(handle, {
      onMove: (dx, dy) => {
        from ??= boxNow();
        moved(to(from, dx, dy));
      },
      onEnd: () => {
        from = null;
      },
    });
    return handle;
  }

  function grip(edge) {
    const props = { class: `pet-grip pet-grip-${edge}`, 'data-no-drag': '', 'aria-hidden': 'true' };
    return moves(h('span', props), (from, dx, dy) => resized(from, edge, dx, dy));
  }

  function emptyEl() {
    const { provider: now } = state;
    const at = where();
    const words = factsOf({ branch: at.branch, rules: providerOf(chatOptions(), now)?.rules });
    return h(
      'div',
      { class: 'plain-empty' },
      icon(`provider-${now}`),
      h('h3', {}, `${kindOf(now).name} in ${at.repo}`),
      h(
        'ul',
        {},
        ...words.map(({ yes, text }) => h('li', { 'data-yes': yes ? '' : null }, icon(yes ? 'check' : 'close'), text)),
      ),
    );
  }

  function drawHead(now = activityOf(state.thread, { sending: state.sending })) {
    const { meta } = state.thread ?? {};
    const text = now.act === 'need' ? now.text.split(':')[0] : now.text;
    setHead(head, { act: now.act, status: `${text}${sinceText(meta?.busy ? meta.began : 0)}` });
  }

  function drawName() {
    const own = kindOf(state.provider).name;
    const at = whereWords(where());
    const key = `${state.provider}|${at}`;
    if (el.dataset.name === key) {
      return;
    }
    el.dataset.name = key;
    el.setAttribute('aria-label', `${own}, a plain chat`);
    log.setAttribute('aria-label', `The chat with ${own}`);
    box.input.setAttribute('aria-label', `Message ${own}`);
    face.replaceChildren(icon(`provider-${state.provider}`));
    name.replaceChildren(own, h('span', { class: 'talk-role' }, ` · ${at}`));
  }

  function drawPast() {
    past.hidden = !state.history;
    pastBtn.setAttribute('aria-pressed', String(state.history));
    if (state.history) {
      const rows = chatRows().filter((row) => row.plain);
      const open = (at) => {
        state.history = false;
        openPast(at);
        draw();
      };
      past.replaceChildren(
        ...(rows.length > 0
          ? rows.map((row) => pastRow(row, { current: state.id, onOpen: open }))
          : [h('p', { class: 'muted' }, 'No plain chat yet.')]),
      );
    }
  }

  function draw() {
    const now = activityOf(state.thread, { sending: state.sending });
    drawName();
    drawHead(now);
    folds.draw(state.unfolded);
    drawPast();
    talk.draw(now);
    box.draw();
  }

  function told(answer) {
    if (answer.error) {
      state.error = answer.error;
    }
    draw();
    return !answer.error;
  }

  function setId(next) {
    if (next === state.id) {
      return;
    }
    Object.assign(state, { id: next, thread: null, error: '', folds: {}, cache: new Map(), replied: new Map() });
    follow();
    changed();
  }

  async function submit(message, shown) {
    if (state.sending) {
      return false;
    }
    Object.assign(state, {
      sending: true,
      pending: shown ?? null,
      sentCount: state.thread?.items?.length ?? 0,
      error: '',
    });
    draw();
    log.scrollTop = log.scrollHeight;
    const chat = state.id ? { id: state.id } : { plain: true };
    const answer = await petPost('/pet/send', { ...message, ...chat, attach: {}, settings: settings() });
    state.sending = false;
    if (answer.error) {
      state.pending = null;
    } else {
      setId(answer.id);
    }
    return told(answer);
  }

  async function reply(ask, choice, answers) {
    if (state.replied.has(ask)) {
      return;
    }
    state.replied.set(ask, choice);
    draw();
    if (!told(await petPost('/pet/answer', { id: state.id, ask, choice, ...(answers ? { answers } : {}) }))) {
      state.replied.delete(ask);
      draw();
    }
  }

  async function stopTask(task) {
    told(await petPost('/pet/task', { id: state.id, task: task.id }));
  }

  async function move(to, model) {
    const next = { ...providerOf(chatOptions(), to)?.defaults, ...kept(to), ...(model && { model }) };
    const answer = state.id
      ? await petPost('/pet/move', { id: state.id, settings: { ...next, provider: to } })
      : { id: null };
    if (told(answer)) {
      Object.assign(state, { provider: to, draft: next, window: null });
      setId(answer.id);
      changed();
      draw();
    }
  }

  async function pick({ provider: to, ...change }) {
    if (to && to !== state.provider) {
      await move(to, change.model);
      return;
    }
    const { window, ...lasting } = change;
    state.draft = { ...state.draft, ...lasting };
    state.window = window ?? state.window;
    keep(state.provider, state.draft);
    if (state.thread) {
      state.thread = { ...state.thread, settings: { ...state.thread.settings, ...change } };
    }
    draw();
    if (state.id) {
      told(await petPost('/pet/set', { id: state.id, ...change }));
    }
  }

  function follow() {
    if (state.id && el.isConnected) {
      poll.start({ id: state.id });
    } else {
      poll.stop();
    }
  }

  const takesKeys = (target) => Boolean(target && el.contains(target) && !target.matches(TEXT_FIELDS));
  el.addEventListener('focusin', (e) => el.toggleAttribute('data-keys', takesKeys(e.target)));
  el.addEventListener('focusout', (e) => el.toggleAttribute('data-keys', takesKeys(e.relatedTarget)));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
      return;
    }
    keyAnswers(e, state.thread, (...given) => void reply(...given));
  });
  moves(head, (from, dx, dy) => ({ ...from, x: from.x + dx, y: from.y + dy }));

  return {
    el,
    draw,
    follow,
    id: () => state.id,
    provider: () => state.provider,
    focus: () => box.input.focus({ preventScroll: true }),
  };
}
