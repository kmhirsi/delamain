import { mergePending } from './chat-pending.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { providerTag } from '../../shell/provider-mark.mjs';
import { TURBO_WARNING } from '../feature/provider-pick.mjs';
import { presetTier, providerModels } from './ticket-actions.mjs';

function message(chat, { t, kind, text, tool, pending }) {
  if (kind === 'user' || kind === 'assistant') {
    return h('p', { class: `msg ${kind}${pending ? ' pending' : ''}`, title: pending ? 'Sending…' : '' }, text);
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
  const messages = off ? [] : mergePending(chat.data?.messages ?? [], chat.pending ?? []);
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

function runState(live) {
  if (live === undefined) {
    return 'no orchestrator';
  }
  return live ? 'live' : 'ended';
}

const entry = ([value, text, provider]) =>
  h(
    'option',
    { value },
    provider ? icon(`provider-${provider.id}`) : null,
    provider ? `${text} · ${provider.displayName}` : text,
  );

const group = (label, list) => h('optgroup', { label }, ...list.map((item) => entry(item)));

const known = (chat, id) => chat.providers?.find((p) => p.id === id) ?? null;

export const parentProvider = (chat, parent) =>
  chat.runs?.find((r) => r.key === `p${parent}`)?.provider ?? chat.defaultProvider ?? null;

export function chatProvider(chat, picked) {
  if (picked.startsWith('s:')) {
    return known(chat, chat.sessions.find((s) => `s:${s.id}` === picked)?.provider);
  }
  const parent = Number(picked.slice(1));
  const own = chat.webui?.orchestrators?.find((o) => o.parent === parent);
  return known(chat, own?.provider) ?? parentProvider(chat, parent);
}

function drawPick(chat, picked) {
  const { pick } = chat.parts;
  const orchestrators = chat.webui?.orchestrators ?? [];
  const own = orchestrators.some((o) => o.parent === chat.parent) ? [] : [{ parent: chat.parent }];
  const mine = [...own, ...orchestrators].map(({ parent, live }) => [
    `p${parent}`,
    `#${parent} · ${runState(live)}`,
    chatProvider(chat, `p${parent}`),
  ]);
  const attach = chat.sessions.map(({ id, t, title }) => {
    const time = new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return [`s:${id}`, `${time} · ${title || id}`, chatProvider(chat, `s:${id}`)];
  });
  const seen = JSON.stringify([mine, attach]);
  if (pick.dataset.seen !== seen) {
    pick.dataset.seen = seen;
    pick.replaceChildren(group('Orchestrators', mine), group('Attach (read-only)', attach));
  }
  pick.value = picked;
}

export function notesOf(data, provider = null) {
  const notes = [];
  if (provider?.mode === 'turbo') {
    notes.push(TURBO_WARNING);
  }
  if (provider?.capabilities?.interactivePermissions === false) {
    notes.push(`Tool approvals are policy-governed on ${provider.displayName ?? 'this provider'}.`);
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
  const preset = presetTier(list);
  const prev = model.dataset.picked || preset;
  model.dataset.seen = seen;
  model.replaceChildren(...list.map(({ tier, label }) => h('option', { value: tier }, label)));
  model.value = list.some((m) => m.tier === prev) ? prev : preset;
}

function drawProvider({ parts: { tag } }, provider) {
  if (tag && tag.dataset.seen !== (provider?.id ?? '')) {
    tag.dataset.seen = provider?.id ?? '';
    tag.replaceChildren(...[providerTag(provider)].filter(Boolean));
  }
}

function drawState({ parts }, data, provider) {
  parts.state.hidden = !data;
  if (data) {
    parts.state.textContent = stateLabel(data);
    parts.state.dataset.tone = data.live || data.busy ? 'green' : 'grey';
  }
  parts.stop.hidden = !data?.live;
  if (parts.terminal) {
    parts.terminal.hidden = !data?.terminal;
  }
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
  const provider = chatProvider(chat, picked);
  drawProvider(chat, provider);
  drawState(chat, off ? null : chat.data, provider);
  drawLog(chat, off);
}
