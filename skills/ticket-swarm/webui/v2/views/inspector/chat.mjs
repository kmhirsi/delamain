import { draw, parentProvider } from './chat-draw.mjs';
import { stillSending, userCount } from './chat-pending.mjs';
import { h } from '../../shell/dom.mjs';
import { presetTier, providerModels } from './ticket-actions.mjs';

const kept = new Map();
const drafts = new Map();
let current = null;

function memory(parent) {
  if (!kept.has(parent)) {
    kept.set(parent, { open: false, pick: `p${parent}` });
  }
  return kept.get(parent);
}

function button(text, click, props = {}) {
  const el = h('button', { type: 'button', ...props }, text);
  el.addEventListener('click', click);
  return el;
}

const redraw = (chat) => draw(chat, memory(chat.parent).pick);

async function readSessions(chat) {
  if (!chat.webui?.chats) {
    return;
  }
  try {
    const response = await fetch('/sessions');
    if (response.ok) {
      const { sessions } = await response.json();
      chat.sessions = sessions;
      redraw(chat);
    }
  } catch {}
}

function takeModel(chat, { webui, provider, providers, runs }) {
  const turned = Boolean(webui.chats) !== Boolean(chat.webui?.chats);
  chat.webui = webui;
  Object.assign(chat, { providers, runs, defaultProvider: provider });
  chat.provider = parentProvider(chat, chat.parent);
  if (!webui.chats) {
    chat.data = null;
  }
  redraw(chat);
  if (turned) {
    void readSessions(chat);
  }
}

function connect(chat) {
  chat.source?.close();
  const query = new URLSearchParams({ chat: memory(chat.parent).pick });
  const source = new EventSource(`/events?${query}`);
  chat.source = source;
  source.addEventListener('message', (event) => takeModel(chat, JSON.parse(event.data)));
  source.addEventListener('chat', (event) => {
    chat.data = JSON.parse(event.data);
    chat.pending = stillSending(chat.data.messages ?? [], chat.pending);
    redraw(chat);
  });
}

function showDraft(chat) {
  chat.parts.box.value = drafts.get(memory(chat.parent).pick) ?? '';
}

function pickChat(chat, id) {
  memory(chat.parent).pick = id;
  chat.data = null;
  chat.pending = [];
  chat.opened.clear();
  showDraft(chat);
  connect(chat);
  redraw(chat);
}

async function send(chat, post) {
  const id = memory(chat.parent).pick;
  const text = chat.parts.box.value.trim();
  if (!text) {
    return;
  }
  drafts.delete(id);
  showDraft(chat);
  const entry = {
    text,
    before: userCount(chat.data?.messages ?? []) + chat.pending.length,
  };
  chat.pending.push(entry);
  redraw(chat);
  const sent = await post('/orch', { action: 'send', parent: Number(id.slice(1)), text });
  if (!sent) {
    chat.pending = chat.pending.filter((p) => p !== entry);
    redraw(chat);
  }
  if (!sent && !drafts.get(id)) {
    drafts.set(id, text);
    showDraft(chat);
  }
}

function sendForm(chat, post) {
  const box = h('textarea', { rows: 2, maxlength: 8000, placeholder: 'Message the orchestrator' });
  const form = h('form', { class: 'chat-send' }, box, h('button', { type: 'submit' }, 'Send'));
  box.addEventListener('input', () => drafts.set(memory(chat.parent).pick, box.value));
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void send(chat, post);
  });
  return { box, form };
}

function confirmStop(chat, post) {
  confirmEnd(Number(memory(chat.parent).pick.slice(1)), post);
}

export function confirmEnd(parent, post) {
  const pause = h('input', { type: 'checkbox' });
  const dialog = h(
    'dialog',
    { class: 'dialog confirm', 'aria-label': 'Stop the orchestrator' },
    h('h2', {}, `Stop the orchestrator of #${parent}?`),
    h('p', {}, 'The orchestrator ends. Its runner keeps running unless you pause it.'),
    h('label', {}, pause, ' Also pause the runner'),
    h(
      'div',
      {},
      button('Cancel', () => dialog.close()),
      button(
        'Stop',
        () => {
          dialog.close();
          void post('/orch', { action: 'stop', parent, pause: pause.checked });
        },
        { class: 'primary' },
      ),
    ),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

function startRow(chat, post) {
  const models = providerModels(chat);
  const model = h(
    'select',
    { 'aria-label': 'Model' },
    ...models.map(({ tier, label }) => h('option', { value: tier }, label)),
  );
  model.value = presetTier(models);
  model.addEventListener('change', () => {
    model.dataset.picked = model.value;
  });
  const start = async () => {
    const { parent } = chat;
    if (await post('/orch', { action: 'start', parent, model: model.value })) {
      pickChat(chat, `p${parent}`);
    }
  };
  const go = button('Start orchestrator', () => void start(), { class: 'primary' });
  return { model, start: h('div', { class: 'chat-bar' }, model, go) };
}

const MODES = [
  ['default', 'Ask for permission'],
  ['acceptEdits', 'Accept edits'],
  ['auto', 'Auto mode'],
];

function modeSelect(post) {
  const mode = h(
    'select',
    { 'aria-label': 'Permission mode', title: 'Permission mode of the next orchestrator turn', hidden: true },
    ...MODES.map(([value, label]) => h('option', { value }, label)),
  );
  mode.addEventListener('change', () => void post('/settings', { permissionMode: mode.value }));
  return mode;
}

function autoMergeBox(post) {
  const box = h('input', { type: 'checkbox', 'aria-label': 'Auto merge' });
  box.addEventListener('change', () => void post('/settings', { autoMerge: box.checked }));
  return {
    autoMerge: box,
    autoMergeLabel: h(
      'label',
      { title: 'Merge a finished parent into the default branch, in dependency order, once its checks pass' },
      box,
      ' Auto merge',
    ),
  };
}

function elements(chat, post) {
  const pick = h('select', { 'aria-label': 'Chat to follow' });
  pick.addEventListener('change', () => pickChat(chat, pick.value));
  pick.addEventListener('focus', () => void readSessions(chat));
  return {
    pick,
    tag: h('span', {}),
    state: h('span', { class: 'chip', hidden: true }),
    terminal: button(
      'Open in terminal',
      () => void post('/action', { action: 'terminal', chat: memory(chat.parent).pick }),
      { hidden: true },
    ),
    stop: button('Stop', () => confirmStop(chat, post), {
      title: 'End the orchestrator process; its runner keeps running',
      hidden: true,
    }),
    turnOn: button('Show orchestrator chats', () => void post('/settings', { chats: true })),
    turnOff: button('Hide chats', () => void post('/settings', { chats: false }), { class: 'ghost' }),
    ...startRow(chat, post),
    mode: modeSelect(post),
    ...autoMergeBox(post),
    log: h('div', { class: 'chat-log', tabindex: '0', 'aria-label': 'Chat' }),
    note: h('p', { class: 'chat-note', hidden: true }),
    ...sendForm(chat, post),
  };
}

function build({ inspector, post, redraw: redrawView }, parent) {
  const chat = {
    parent,
    webui: null,
    provider: null,
    providers: [],
    runs: [],
    defaultProvider: null,
    data: null,
    sessions: [],
    opened: new Set(),
    seen: null,
    pending: [],
    source: null,
  };
  const parts = elements(chat, post);
  chat.parts = parts;
  const close = () => {
    dismissChat(inspector);
    chat.el.remove();
    inspector.hidden = true;
    redrawView();
  };
  chat.el = h(
    'section',
    { class: 'chat', 'data-n': parent },
    h(
      'header',
      {},
      h('h2', {}, `Orchestrator of #${parent}`),
      parts.tag,
      parts.state,
      parts.terminal,
      parts.stop,
      button('Close', close, { class: 'ghost' }),
    ),
    h('div', { class: 'chat-bar' }, parts.pick, parts.mode, parts.autoMergeLabel, parts.turnOn, parts.turnOff),
    parts.start,
    parts.log,
    parts.note,
    parts.form,
  );
  return chat;
}

function show(nav, parent) {
  const { inspector } = nav;
  if (current?.parent !== parent) {
    current?.source.close();
    current = build(nav, parent);
    showDraft(current);
    redraw(current);
    connect(current);
  }
  if (current.el.parentElement !== inspector) {
    inspector.replaceChildren(current.el);
    current.parts.log.scrollTop = current.parts.log.scrollHeight;
  }
  inspector.hidden = false;
}

export function openChat(nav, parent) {
  memory(parent).open = true;
  show(nav, parent);
}

export function restoreChat(nav, parent) {
  if (memory(parent).open) {
    show(nav, parent);
  }
}

export function dismissChat(inspector) {
  if (current && current.el.parentElement === inspector && !inspector.hidden) {
    memory(current.parent).open = false;
  }
}
