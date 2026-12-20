// One chat look for every chat in the app. The pet, the Planner, the orchestrators and the
// Agents assistant draw their messages and their message box with these parts (talk.css).
import { h, icon } from './dom.mjs';
import { orb } from './marks.mjs';
import { renderMarkdown } from './markdown.mjs';
import { STEP_WORDS, viewName } from './pet-model.mjs';
import { parseHash } from './router.mjs';

const ANSWERED = { yes: 'Allowed', always: 'Allowed for this chat', no: 'Refused', gone: 'Not answered' };
const TAG_ICONS = { view: 'eye', files: 'file', picture: 'browser' };

function button(text, run, { cls = '', title = text } = {}) {
  const el = h('button', { type: 'button', class: cls || null, title }, text);
  el.addEventListener('click', run);
  return el;
}

export function youBubble({ text, attach }) {
  return h(
    'div',
    { class: 'talk-you' },
    h('p', {}, text),
    attach?.length
      ? h(
          'div',
          { class: 'talk-tags' },
          ...attach.map((a) =>
            h('span', { class: 'talk-tag', title: a.label }, icon(TAG_ICONS[a.kind] ?? 'file'), h('span', {}, a.label)),
          ),
        )
      : null,
  );
}

export const sayBlock = (text, { draft = false } = {}) =>
  h('div', { class: 'talk-say markdown', 'data-draft': draft ? '' : null }, ...renderMarkdown(text ?? ''));

export const noteLine = (text, tone) =>
  h('p', { class: 'talk-note', 'data-tone': tone ?? null, role: tone === 'bad' ? 'alert' : null }, text);

export function workingLine(text, model) {
  return h(
    'div',
    { class: 'talk-working' },
    orb({ model, role: 'agent', size: 16, pattern: 'working' }),
    h('span', {}, text),
  );
}

// A run of tool steps, folded. `open` keeps which ones the person unfolded across redraws.
export function workBlock(item, key, open = new Set()) {
  const running = item.steps.some((step) => step.state === 'run');
  const failed = item.steps.some((step) => step.state === 'fail');
  const n = item.steps.length;
  const el = h(
    'details',
    { class: 'talk-work', 'data-state': running ? 'run' : failed ? 'fail' : 'ok', open: open.has(key) },
    h(
      'summary',
      {},
      h('span', { class: 'talk-work-mark', 'aria-hidden': 'true' }),
      h('span', { class: 'talk-work-title' }, item.title),
      n > 1 ? h('span', { class: 'talk-work-count' }, `${n} steps`) : null,
    ),
    h(
      'ul',
      { class: 'talk-steps' },
      ...item.steps.map((step) =>
        h(
          'li',
          { 'data-state': step.state, title: step.state === 'fail' ? null : step.result || null },
          h('span', {}, step.title),
          STEP_WORDS[step.state] ? h('span', { class: 'talk-step-word' }, STEP_WORDS[step.state]) : null,
          step.state === 'fail' && step.result ? h('p', { class: 'talk-step-result mono' }, step.result) : null,
        ),
      ),
    ),
  );
  el.addEventListener('toggle', () => {
    if (el.open) {
      open.add(key);
    } else {
      open.delete(key);
    }
  });
  return el;
}

export function askCard(item, onReply) {
  const what = item.title.replace(/^It wants to /u, '');
  if (item.state !== 'open') {
    return h(
      'p',
      { class: 'talk-answered', 'data-state': item.state },
      `${ANSWERED[item.state] ?? 'Answered'}: ${what}`,
    );
  }
  const answer = (choice) => () => onReply?.(item.id, choice);
  return h(
    'div',
    { class: 'talk-ask', role: 'group', 'aria-label': 'The agent asks' },
    h('strong', {}, item.title),
    item.detail ? h('p', { class: 'mono' }, item.detail) : null,
    h(
      'div',
      { class: 'talk-ask-row' },
      button('Yes', answer('yes'), { cls: 'primary' }),
      item.always
        ? button('Yes, for this chat', answer('always'), {
            title: 'Allow this kind of step for the rest of this chat',
          })
        : null,
      button('No', answer('no'), { cls: 'ghost' }),
    ),
  );
}

export function shownLink(item) {
  const target = String(item.view).replace(/^#/u, '');
  return h(
    'a',
    { class: 'talk-shown', href: `#${target}` },
    icon('external'),
    h('span', {}, `Look at ${viewName(parseHash(`#${target}`).view)}`),
    item.why ? h('span', { class: 'muted' }, item.why) : null,
  );
}

// One item of a chat thread, as the pet's and the Planner's threads carry them.
export function talkItem(item, { key, open, onReply } = {}) {
  switch (item.kind) {
    case 'you':
      return youBubble(item);
    case 'say':
      return sayBlock(item.text);
    case 'work':
      return workBlock(item, key, open);
    case 'ask':
      return askCard(item, onReply);
    case 'shown':
      return shownLink(item);
    case 'note':
      return noteLine(item.text, item.tone);
    default:
      return null;
  }
}

// Fills a chat log, and keeps it at the bottom when it was there (or when `stick` says so).
export function fillLog(log, children, { stick = false } = {}) {
  const atEnd = stick || log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.replaceChildren(...children);
  if (atEnd) {
    log.scrollTop = log.scrollHeight;
  }
}

export const talkLog = (props = {}) => h('div', { class: 'talk-log', role: 'log', 'aria-live': 'polite', ...props });

export const talkInput = (props = {}) => h('textarea', { class: 'talk-input', rows: 1, maxlength: 8000, ...props });

// Enter sends, Shift+Enter starts a new line, an IME composition is left alone.
export function sendOnEnter(input, send) {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
}

// The round send button. It turns into a stop button while the agent works, when given onStop.
export function sendButton({ onSend, onStop = null, type = 'button', label = 'Send' }) {
  const el = h('button', { type, class: 'talk-send primary', 'aria-label': label, title: `${label} (Enter)` }, '↑');
  let working = false;
  el.addEventListener('click', (e) => {
    if (working && onStop) {
      e.preventDefault();
      onStop();
    } else if (type === 'button') {
      onSend?.();
    }
  });
  el.setBusy = (busy) => {
    working = Boolean(busy && onStop);
    el.setAttribute('aria-label', working ? 'Stop' : label);
    el.title = working ? 'Stop (Esc)' : `${label} (Enter)`;
    el.textContent = working ? '■' : '↑';
    el.className = working ? 'talk-send talk-stop' : 'talk-send primary';
  };
  return el;
}

// The message box: the text and its send button in one rounded box, with optional rows before
// it (a scope chip, attachments) and a foot under it (the provider, model pickers, hints).
export function talkComposer({ input, send, lead = [], before = [], foot = [], tag = 'div', props = {} }) {
  const lines = [foot].flat().filter(Boolean);
  return h(
    tag,
    { class: 'talk-compose', ...props },
    ...[before].flat(),
    h('div', { class: 'talk-compose-box' }, ...[lead].flat(), input, send),
    lines.length ? h('div', { class: 'talk-compose-foot' }, ...lines) : null,
  );
}

// The face of a chat: the orb the pet lands on when it flies into this chat.
export const talkFace = ({ model, working = false, size = 20 } = {}) =>
  h(
    'span',
    { class: 'talk-face', 'aria-hidden': 'true' },
    orb({ model, role: 'agent', size, idle: !working, pattern: working ? 'working' : 'breathing' }),
  );

// "Delamain · Planner": every chat is Delamain, in the role the page gives it.
export const talkName = (role) =>
  h('strong', { class: 'talk-name' }, 'Delamain', role ? h('span', { class: 'talk-role' }, ` · ${role}`) : null);

// A chat's head: its face, its name and its buttons. A chat that is where Delamain lives on its
// page sets `slot`, and the pet flies into its face when the page opens (pet.mjs).
export function talkHead({ role, model, working = false, acts = [], slot = false, props = {} }) {
  return h(
    'header',
    { class: 'talk-head', 'data-pet-slot': slot ? '' : null, ...props },
    talkFace({ model, working }),
    talkName(role),
    h('div', { class: 'talk-acts' }, ...[acts].flat()),
  );
}
