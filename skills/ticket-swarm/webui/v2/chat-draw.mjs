// What the orchestrator chat shows: the picker, the state, the notes and the messages.
import { h } from './dom.mjs';
import { providerModels } from './ticket-actions.mjs';

function message(chat, { t, kind, text, tool }) {
  if (kind === 'user' || kind === 'assistant') {
    return h('p', { class: `msg ${kind}` }, text);
  }
  const id = `${t}|${kind}|${text}`;
  const [first] = text.trim().split('\n');
  const isTool = kind === 'tool';
  const head = isTool ? h('b', {}, `${tool.name} `) : '↳ ';
  const full = isTool ? JSON.stringify(tool.input, null, 2) : text;
  const el = h(
    'details',
    { class: 'msg step', open: chat.opened.has(id) },
    h('summary', {}, head, first || (isTool ? '' : '(no output)')),
    h('pre', {}, full),
  );
  el.addEventListener('toggle', () => (el.open ? chat.opened.add(id) : chat.opened.delete(id)));
  return el;
}

function drawLog(chat, off) {
  const { log } = chat.parts;
  const messages = off ? [] : (chat.data?.messages ?? []);
  const seen = JSON.stringify([off, messages]);
  if (chat.seen === seen) {
    return;
  }
  chat.seen = seen;
  const empty = off ? 'Orchestrator chats are off.' : 'No messages yet.';
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.replaceChildren(
    ...(messages.length > 0 ? messages.map((m) => message(chat, m)) : [h('p', { class: 'msg step' }, empty)]),
  );
  if (atEnd) {
    log.scrollTop = log.scrollHeight;
  }
}

/** The state of an orchestrator; `live` is undefined for a feature with none. */
function runState(live) {
  if (live === undefined) {
    return 'not started';
  }
  return live ? 'live' : 'ended';
}

const group = (label, list) => h('optgroup', { label }, ...list.map(([value, text]) => h('option', { value }, text)));

/** The chats to follow: the orchestrator of the feature, the other ones, and the sessions to attach to. */
function drawPick(chat, picked) {
  const { pick } = chat.parts;
  const orchestrators = chat.webui?.orchestrators ?? [];
  const own = orchestrators.some((o) => o.parent === chat.parent) ? [] : [{ parent: chat.parent }];
  const mine = [...own, ...orchestrators].map(({ parent, live }) => [`p${parent}`, `#${parent} · ${runState(live)}`]);
  const attach = chat.sessions.map(({ id, t, title }) => {
    const time = new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return [`s:${id}`, `${time} · ${title || id}`];
  });
  const seen = JSON.stringify([mine, attach]);
  if (pick.dataset.seen !== seen) {
    pick.dataset.seen = seen;
    pick.replaceChildren(group('Orchestrators', mine), group('Attach (read-only)', attach));
  }
  pick.value = picked;
}

/** The note text for the chat panel, including policy-governed permission notice when interactive approvals are unsupported. */
export function notesOf(data, provider = null) {
  const notes = [];
  if (provider?.capabilities?.interactivePermissions === false) {
    notes.push(`Tool approvals are policy-governed on ${provider.displayName ?? 'Gemini'}.`);
  }
  if (data?.readOnly) {
    notes.push('Attached session: you can read it, not write to it.');
  } else if (data?.busy) {
    notes.push('A turn is running: your message is queued until it ends.');
  }
  if (data?.queued) {
    notes.push(`Queued messages: ${data.queued}.`);
  }
  if (data?.note) {
    notes.push(data.note);
  }
  return notes.join('\n');
}

function stateLabel({ readOnly, busy, live }) {
  if (readOnly) {
    return busy ? 'read-only · busy' : 'read-only';
  }
  return runState(Boolean(live));
}

function drawModels(chat) {
  const { model } = chat.parts;
  if (!model) {
    return;
  }
  const list = providerModels(chat);
  const seen = JSON.stringify(list);
  if (model.dataset.seen === seen) {
    return;
  }
  const prev = model.value || 'opus';
  model.dataset.seen = seen;
  model.replaceChildren(...list.map(({ tier, label }) => h('option', { value: tier }, label)));
  model.value = list.some((m) => m.tier === prev) ? prev : 'opus';
}

function drawState({ parts, provider }, data) {
  parts.state.hidden = !data;
  if (data) {
    parts.state.textContent = stateLabel(data);
    parts.state.dataset.tone = data.live || data.busy ? 'green' : 'grey';
  }
  parts.stop.hidden = !data?.live;
  parts.form.hidden = !data || data.readOnly;
  parts.note.textContent = notesOf(data, provider);
  parts.note.hidden = parts.note.textContent === '';
}

function drawMode({ parts: { mode }, webui }) {
  if (!mode) {
    return;
  }
  mode.hidden = !webui?.permissionMode;
  if (webui?.permissionMode) {
    mode.value = webui.permissionMode;
  }
}

function drawAutoMerge({ parts: { autoMerge }, webui }) {
  if (autoMerge) {
    autoMerge.checked = webui?.autoMerge === true;
  }
}

/** Draws `chat`, which follows the chat id `picked`. While the chats are off, no transcript text shows. */
export function draw(chat, picked) {
  const { parts, parent, webui } = chat;
  const off = Boolean(webui) && !webui.chats;
  parts.turnOn.hidden = !off;
  parts.turnOff.hidden = !webui?.chats;
  parts.pick.hidden = off;
  parts.start.hidden = Boolean(webui?.orchestrators?.some((o) => o.parent === parent && o.live));
  drawModels(chat);
  drawMode(chat);
  drawAutoMerge(chat);
  drawPick(chat, picked);
  drawState(chat, off ? null : chat.data);
  drawLog(chat, off);
}
