import { ACTS, PAGE_PARTS, fileRef, sentLine } from './chat-model.mjs';
import { counts, fileLink, stepCtx, trail } from './chat-steps.mjs';
import { btn, codeBlock, diffBlock, termBlock } from './code-block.mjs';
import { h, icon } from './dom.mjs';
import { openPictureViewer } from './file-viewer.mjs';
import { langOfFile } from './hl.mjs';
import { renderMarkdown } from './markdown.mjs';
import { orb } from './marks.mjs';
import { viewName } from './pet-model.mjs';
import { parseHash } from './router.mjs';

const ANSWERED = { yes: 'Allowed', always: 'Allowed for this chat', no: 'Refused', gone: 'Not answered' };
const ATT_ICONS = {
  view: 'eye',
  files: 'file',
  picture: 'camera',
  skill: 'spark',
  image: 'image',
  file: 'file',
  paste: 'paste',
  mention: 'at',
};
const WANTS = /^It wants to /u;
const FOLDS = new WeakMap();

function foldsOf(open) {
  if (!FOLDS.has(open)) {
    FOLDS.set(open, {});
  }
  return FOLDS.get(open);
}

function ctxOf(given, key) {
  if (given instanceof Set) {
    return stepCtx({ key, folds: foldsOf(given) });
  }
  return given?.taskOf ? { ...given, key } : stepCtx({ ...given, key });
}

function attOpens(att, ctx) {
  if (att.kind === 'image' && att.src) {
    return () => openPictureViewer(att.src, att.label ?? 'Picture');
  }
  const file = att.file ?? att.path ?? null;
  return att.kind === 'mention' && file && ctx?.openFile ? () => ctx.openFile(file) : null;
}

function attWords(att) {
  const name = String(att.label ?? att.name ?? '');
  if (att.kind !== 'mention' || att.note || !name.includes('/')) {
    return [name, att.note ?? ''];
  }
  const parts = name.split('/');
  return [parts.at(-1), parts.slice(0, -1).join('/')];
}

export function attChip(att, onRemove = null, ctx = null) {
  const name = att.label ?? att.name ?? '';
  const remove = onRemove ? btn(`Remove ${name}`, icon('close'), () => onRemove(att), { cls: 'ghost ck-att-x' }) : null;
  const open = attOpens(att, ctx);
  const [title, note] = attWords(att);
  const body =
    att.kind === 'image'
      ? [att.src ? h('img', { src: att.src, alt: name }) : h('span', { class: 'ck-att-ph' }, icon('image'))]
      : [
          h('span', { class: 'ck-ico', 'data-tone': 'blue' }, icon(ATT_ICONS[att.kind] ?? 'file')),
          h('span', { class: 'ck-att-text' }, h('strong', {}, title), note ? h('span', {}, note) : null),
        ];
  const cls = att.kind === 'image' ? 'ck-att ck-att-img' : 'ck-att';
  if (!open) {
    return h('span', { class: cls, title: name }, ...body, remove);
  }
  const face = h('button', { type: 'button', class: 'ck-att-open', title: `Open ${name}` }, ...body);
  face.addEventListener('click', open);
  return h('span', { class: cls, 'data-opens': '' }, face, remove);
}

export function youBubble({ text, attach = [], steer = false }, ctx = null) {
  const list = (attach ?? []).map((a) => (typeof a === 'string' ? { kind: 'file', label: a } : a));
  const skill = list.find((a) => a.kind === 'skill');
  const sent = list.filter((a) => PAGE_PARTS.has(a.kind));
  const given = list.filter((a) => !PAGE_PARTS.has(a.kind) && a !== skill);
  return h(
    'div',
    { class: 'talk-you', 'data-steer': steer ? '' : null },
    given.length ? h('div', { class: 'ck-atts' }, ...given.map((a) => attChip(a, null, ctx))) : null,
    skill ? h('span', { class: 'ck-skill-tag' }, icon('spark'), skill.label) : null,
    text ? h('p', {}, text) : null,
    sent.length
      ? h(
          'div',
          { class: 'ck-sent', title: `Went with this message: ${sent.map((a) => a.label).join(' · ')}` },
          icon('eye'),
          h('span', {}, sentLine(sent)),
        )
      : null,
    steer ? h('span', { class: 'ck-steer' }, icon('bolt'), 'Sent while it worked') : null,
  );
}

function linkFiles(el, ctx) {
  if (!ctx?.openFile) {
    return el;
  }
  for (const code of el.querySelectorAll('code')) {
    const ref = code.closest('pre, a, button') ? null : fileRef(code.textContent, ctx.known);
    if (ref) {
      const link = h('button', { type: 'button', class: 'ck-file', title: `Open ${ref.file}` }, code.textContent);
      link.addEventListener('click', () => ctx.openFile(ref.file, { line: ref.line }));
      code.replaceWith(link);
    }
  }
  return el;
}

export const sayBlock = (text, { draft = false, ctx = null } = {}) =>
  linkFiles(
    h('div', { class: 'talk-say markdown', 'data-draft': draft ? '' : null }, ...renderMarkdown(text ?? '')),
    draft ? null : ctx,
  );

export const noteLine = (text, tone) =>
  h('p', { class: 'talk-note', 'data-tone': tone ?? null, role: tone === 'bad' ? 'alert' : null }, text);

function noteItem(item, ctx) {
  if (item.tone !== 'bg') {
    return noteLine(item.text, item.tone);
  }
  const task = item.task ? ctx.taskOf(item.task) : null;
  return h(
    'p',
    { class: 'ck-note' },
    h('span', { class: 'ck-ico', 'data-tone': task?.state === 'fail' ? 'red' : 'grey' }, icon('layers')),
    h('span', {}, item.text),
    task && ctx.showOutput
      ? btn('Show its output', ['Output', icon('external')], () => ctx.showOutput(task), { cls: 'ghost kb-fold' })
      : null,
  );
}

export function workingLine(text, model, act = 'think') {
  const look = ACTS[act] ?? ACTS.think;
  return h(
    'div',
    { class: 'talk-working', 'data-tone': look.tone },
    orb({ model, role: 'agent', size: 16, act: look.orb }),
    h('span', {}, text),
  );
}

export function workBlock(item, key, given) {
  const el = trail(item.steps, ctxOf(given, key));
  el?.classList.add('talk-work');
  return el;
}

function askPreview(item, ctx) {
  const step = item.step;
  if (step?.cmd) {
    return termBlock({ shell: step.cmd.shell, command: step.cmd.text, max: 0 });
  }
  if (step?.edit?.hunks.length) {
    const lang = langOfFile(step.file);
    const made = step.edit.mode === 'new';
    const text = step.edit.hunks.flatMap((hunk) => hunk.lines.map((line) => line.slice(1))).join('\n');
    return h(
      'div',
      { class: 'ck-ask-edit' },
      h(
        'div',
        { class: 'ck-line' },
        h('span', { class: 'ck-what' }, ...fileLink(step.file, ctx)),
        h('span', { class: 'ck-meta' }, ...counts(step.edit)),
      ),
      made
        ? codeBlock(text, { lang, numbers: true, max: ctx.unfolded ? 0 : 6, bare: true })
        : diffBlock(step.edit.hunks, { lang, max: ctx.unfolded ? 0 : 14, bare: true }),
    );
  }
  return item.detail ? h('p', { class: 'mono ck-ask-why' }, item.detail) : null;
}

function askWords({ step, title }) {
  if (step?.edit?.hunks.length) {
    return step.edit.mode === 'new' ? 'to write a file' : 'to change a file';
  }
  return title.replace(WANTS, 'to ');
}

export function askCard(item, onReply, given) {
  const ctx = ctxOf(given, 'ask');
  const what = item.title.replace(WANTS, '');
  if (item.step && (item.state === 'yes' || item.state === 'no')) {
    return null;
  }
  if (item.state !== 'open') {
    return h(
      'p',
      { class: 'talk-answered', 'data-state': item.state },
      icon(item.state === 'yes' || item.state === 'always' ? 'pass' : 'died'),
      h('span', {}, `${ANSWERED[item.state] ?? 'Answered'}: ${what}`),
    );
  }
  const sent = ctx.replied?.(item.id) ?? null;
  const answer = (choice) => () => onReply?.(item.id, choice);
  const key = (letter) => (ctx.keys && !sent ? h('kbd', {}, letter) : null);
  const mark = (choice) => (sent === choice ? h('span', { class: 'spinner' }) : null);
  const off = (choice) => ({
    'data-answer': choice,
    disabled: Boolean(sent),
    'data-sent': sent === choice ? '' : null,
  });
  return h(
    'div',
    { class: 'talk-ask', role: 'group', 'aria-label': 'The agent asks' },
    h(
      'header',
      {},
      h('span', { class: 'ck-ico', 'data-tone': 'amber' }, icon('need')),
      h('strong', {}, 'Needs your OK'),
      h('span', {}, askWords(item)),
    ),
    askPreview(item, ctx),
    h(
      'div',
      { class: 'talk-ask-row' },
      btn('Yes', [mark('yes'), 'Yes', key('Y')], answer('yes'), { cls: 'primary', props: off('yes') }),
      item.always
        ? btn('Yes, for this chat', [mark('always'), 'Yes, for this chat', key('A')], answer('always'), {
            cls: '',
            title: 'Allow this kind of step for the rest of this chat',
            props: off('always'),
          })
        : null,
      btn('No', [mark('no'), 'No', key('N')], answer('no'), { cls: 'ghost', props: off('no') }),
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

export function proposedCard(item, onPropose) {
  return h(
    'div',
    { class: 'talk-ask', 'data-tone': 'blue', role: 'group', 'aria-label': 'The agent offers a draft' },
    h(
      'header',
      {},
      h('span', { class: 'ck-ico', 'data-tone': 'blue' }, icon('structure')),
      h('strong', {}, 'A draft for the map'),
      h('span', {}, 'It can draft this change to the architecture map'),
    ),
    h('p', { class: 'ck-ask-why' }, item.ask),
    h(
      'div',
      { class: 'talk-ask-row' },
      btn('Draft it on the map', 'Draft it on the map', () => onPropose?.(item), { cls: 'primary' }),
    ),
  );
}

export function talkItem(item, { key, open, onReply, onPropose, ctx = open } = {}) {
  switch (item.kind) {
    case 'you':
      return youBubble(item, ctx);
    case 'say':
      return sayBlock(item.text, { ctx });
    case 'work':
      return workBlock(item, key, ctx);
    case 'ask':
      return askCard(item, onReply, ctx);
    case 'shown':
      return shownLink(item);
    case 'proposed':
      return proposedCard(item, onPropose);
    case 'note':
      return noteItem(item, ctxOf(ctx, key));
    default:
      return null;
  }
}

export function fillLog(log, children, { stick = false } = {}) {
  const atEnd = stick || log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.replaceChildren(...children.filter(Boolean));
  if (atEnd) {
    log.scrollTop = log.scrollHeight;
  }
}

export const talkLog = (props = {}) => h('div', { class: 'talk-log', role: 'log', 'aria-live': 'polite', ...props });

export const talkInput = (props = {}) => h('textarea', { class: 'talk-input', rows: 1, maxlength: 8000, ...props });

export function sendOnEnter(input, send) {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
}

export function sendButton({ onSend, onStop = null, type = 'button', label = 'Send' }) {
  const el = h(
    'button',
    { type, class: 'talk-send primary', 'aria-label': label, title: `${label} (Enter)` },
    icon('send'),
  );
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
    const next = Boolean(busy && onStop);
    if (next === working) {
      return;
    }
    working = next;
    el.setAttribute('aria-label', working ? 'Stop' : label);
    el.title = working ? 'Stop (Esc)' : `${label} (Enter)`;
    el.replaceChildren(icon(working ? 'stop' : 'send'));
    el.className = working ? 'talk-send talk-stop' : 'talk-send primary';
  };
  return el;
}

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

export const talkFace = ({ model, size = 20, act = 'resting', id = 'delamain' } = {}) =>
  h('span', { class: 'talk-face', 'aria-hidden': 'true' }, orb({ model, role: 'agent', size, act, id }));

export const talkName = (role) =>
  h('strong', { class: 'talk-name' }, 'Delamain', role ? h('span', { class: 'talk-role' }, ` · ${role}`) : null);

const statusLine = (text) =>
  h('span', { class: 'talk-status', role: 'status', hidden: !text }, h('i', {}), h('span', {}, text ?? ''));

export function talkHead({
  role,
  model,
  working = false,
  act = working ? 'think' : 'idle',
  status = null,
  acts = [],
  slot = false,
  size = 20,
  id,
  props = {},
}) {
  const look = ACTS[act] ?? ACTS.idle;
  return h(
    'header',
    {
      class: 'talk-head',
      'data-act': act,
      'data-busy': look.busy ? '' : null,
      'data-pet-slot': slot ? '' : null,
      ...props,
    },
    talkFace({ model, size, act: look.orb, id }),
    h('div', { class: 'talk-id' }, talkName(role), statusLine(status)),
    h('div', { class: 'talk-acts' }, ...[acts].flat()),
    h('span', { class: 'talk-rail', 'aria-hidden': 'true' }),
  );
}

export function setHead(head, { act = 'idle', status = null }) {
  const look = ACTS[act] ?? ACTS.idle;
  head.dataset.act = act;
  head.toggleAttribute('data-busy', look.busy);
  const line = head.querySelector('.talk-status');
  if (line) {
    line.hidden = !status;
    line.lastElementChild.textContent = status ?? '';
  }
}
