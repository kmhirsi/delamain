import {
  EFFORT_LEVEL,
  MODE_LOOK,
  attachOf,
  dropMention,
  filterSkills,
  foldsPaste,
  kTokens,
  mentionOf,
  modelOf,
  seesRows,
  seesSummary,
  slashOf,
  taskRows,
  tokensOf,
} from './chat-model.mjs';
import { todoList } from './chat-steps.mjs';
import { btn } from './code-block.mjs';
import { h, icon, s } from './dom.mjs';
import { answerOf, failureOf } from './failure.mjs';
import { orb } from './marks.mjs';
import { seenOf } from './pet-context.mjs';
import { cacheLine, contextLine, costText, limitRows, pct, viewName } from './pet-model.mjs';
import { attChip } from './talk.mjs';

const KEY = 'webui.pet.sees.';
const UPLOADS_MAX = 10;
const UPLOAD_BYTES = 8 * 1024 * 1024;
const TOTAL_BYTES = 24 * 1024 * 1024;
const PASTES_MAX = 6;
const MENTIONS_MAX = 20;
const TYPED = new Set(['slash', 'at']);
const EFFORT_NOTES = {
  low: 'Quick answers, little thinking.',
  medium: 'The everyday setting.',
  high: 'Thinks longer before it answers.',
  max: 'Thinks as long as it needs. The slowest.',
};

const baseName = (file) => file.split('/').at(-1);
const dirName = (file) => file.split('/').slice(0, -1).join('/');
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tile = (name, tone = 'blue') => h('span', { class: 'ck-ico', 'data-tone': tone }, icon(name));
const tierDot = (tier) => h('i', { class: 'ck-tier', 'data-tier': String(tier ?? '') });

function readChoice(view) {
  try {
    return JSON.parse(localStorage.getItem(KEY + view) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

function keepChoice(view, choice) {
  try {
    localStorage.setItem(KEY + view, JSON.stringify(choice));
  } catch {
    return false;
  }
  return true;
}

export const effortBars = (level) =>
  h('span', { class: 'ck-bars', 'data-level': String(level), 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'));

export function ringEl(share) {
  const r = 6;
  return s(
    'svg',
    { viewBox: '0 0 16 16', class: 'ck-ring', 'aria-hidden': 'true' },
    s('circle', { r, cx: 8, cy: 8, class: 'ck-ring-track' }),
    s('circle', {
      r,
      cx: 8,
      cy: 8,
      class: 'ck-ring-fill',
      transform: 'rotate(-90 8 8)',
      'stroke-dasharray': `${2 * Math.PI * r * share} 99`,
    }),
  );
}

export function optRow({ lead, title, note, tail, selected = false, disabled = false, mono = false }, run) {
  const el = h(
    'button',
    {
      type: 'button',
      class: 'ck-opt',
      role: 'option',
      'aria-selected': String(selected),
      'data-mono': mono ? '' : null,
      disabled,
    },
    lead,
    h('span', { class: 'ck-opt-text' }, h('strong', {}, title), note ? h('span', {}, note) : null),
    tail ?? (selected ? h('span', { class: 'ck-opt-tick' }, icon('check')) : null),
  );
  el.addEventListener('click', run);
  return el;
}

const tool = (label, name, menu, run) =>
  btn(label, icon(name), run, { cls: 'ghost ck-tool', props: { 'data-menu-of': menu } });
const down = () => icon('down');
const popTitle = (...kids) => h('div', { class: 'ck-pop-title' }, ...kids);
const popFoot = (...kids) => h('div', { class: 'ck-pop-foot' }, ...kids);
const popNote = (text) => h('p', { class: 'ck-pop-note' }, text);
const keysFoot = () =>
  popFoot(
    h('span', {}, h('kbd', {}, '↑'), h('kbd', {}, '↓'), 'move'),
    h('span', {}, h('kbd', {}, '↵'), 'pick'),
    h('span', {}, h('kbd', {}, 'Esc'), 'close'),
  );

function roomAround(el) {
  const at = el.getBoundingClientRect();
  let top = 0;
  let bottom = innerHeight;
  for (let up = el.parentElement; up; up = up.parentElement) {
    if (getComputedStyle(up).overflowY !== 'visible') {
      const r = up.getBoundingClientRect();
      top = Math.max(top, r.top);
      bottom = Math.min(bottom, r.bottom);
    }
  }
  return { up: at.top - top, down: bottom - at.bottom };
}

function sizeNote(bytes) {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function base64Of(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result).split(',').at(-1)));
    reader.addEventListener('error', () => reject(new Error(`${file.name} could not be read.`)));
    reader.readAsDataURL(file);
  });
}

async function clipItem(item) {
  const image = item.types.find((type) => type.startsWith('image/'));
  if (image) {
    const blob = await item.getType(image);
    return { file: new File([blob], `Pasted picture.${image.split('/').at(-1)}`, { type: image }), text: '' };
  }
  if (item.types.includes('text/plain')) {
    const blob = await item.getType('text/plain');
    return { file: null, text: await blob.text() };
  }
  return { file: null, text: '' };
}

export function emptyState({ view, seen, choice, model, starters = [], onStarter }) {
  const rows = seesRows(view, seen, choice);
  return h(
    'div',
    { class: 'ck-empty' },
    h(
      'div',
      { class: 'ck-empty-top' },
      orb({ model, role: 'agent', size: 36, idle: true, pattern: 'breathing' }),
      h('h3', {}, `You are on ${rows[0].detail}`, h('span', {}, 'The agent answers with what this page shows.')),
    ),
    h('p', { class: 'ck-empty-cap' }, 'Sent with each message'),
    h(
      'ul',
      { class: 'ck-empty-list' },
      ...rows.map((row) =>
        h(
          'li',
          { 'data-off': row.on ? null : '' },
          tile(row.icon, row.on ? 'blue' : 'grey'),
          h('strong', {}, row.label),
          h('span', {}, row.on ? row.detail : row.empty ? 'nothing to send yet' : 'off'),
        ),
      ),
    ),
    starters.length ? h('p', { class: 'ck-empty-cap' }, 'Try') : null,
    starters.length
      ? h(
          'div',
          { class: 'ck-starters' },
          ...starters.map((text) => btn(text, text, () => onStarter(text), { cls: '' })),
        )
      : null,
  );
}

export function chatBox(host) {
  const state = {
    menu: null,
    filter: '',
    active: 0,
    found: null,
    finding: 0,
    preview: null,
    trayOpen: false,
    queued: false,
  };
  const draft = { skill: null, atts: [], picture: false };
  const choices = new Map();
  const tray = h('div', { class: 'ck-tray-slot' });
  const strip = h('button', {
    type: 'button',
    class: 'ghost ck-sees',
    'aria-label': 'What the agent sees',
    'aria-haspopup': 'dialog',
  });
  const atts = h('div', { class: 'ck-atts', hidden: true });
  const input = h('textarea', { class: 'talk-input ck-input', rows: 1, 'aria-label': 'Message the agent' });
  const filePick = h('input', { type: 'file', multiple: true, hidden: true, tabindex: -1, 'aria-hidden': 'true' });
  const hint = h('span', { class: 'ck-tools-hint' });
  const go = h('button', { type: 'button', class: 'talk-send' });
  const tools = h('div', { class: 'ck-tools' });
  const settings = h('div', { class: 'ck-set' });
  const box = h('div', { class: 'ck-box' }, strip, atts, input, tools);
  const el = h('div', { class: 'ck-composer' }, tray, box, settings, filePick);
  let pop = null;
  let opener = null;

  const view = () => host.view();
  const choiceOf = (name) => {
    if (!choices.has(name)) {
      choices.set(name, readChoice(name));
    }
    return choices.get(name);
  };
  const rowsNow = () => seesRows(view(), seenOf(view()), choiceOf(view()));
  const look = () => modelOf(host.options(), host.settings());
  const can = () => look().provider?.can ?? { ask: true, steer: true, skills: true, inline: true, tasks: true };
  const hasDraft = () => Boolean(input.value.trim() || draft.skill || draft.atts.length || draft.picture);

  function close({ focus = false } = {}) {
    if (!state.menu) {
      return;
    }
    state.menu = null;
    state.filter = '';
    state.found = null;
    state.preview = null;
    drawPop();
    draw();
    if (focus) {
      (opener?.isConnected ? opener : input).focus();
    }
  }

  function open(menu, from = null) {
    opener = from;
    state.menu = menu;
    state.active = 0;
    drawPop();
    draw();
    if (!TYPED.has(menu)) {
      const options = optionsIn();
      (options.find((row) => row.getAttribute('aria-selected') === 'true') ?? options[0])?.focus();
    }
  }

  const toggle = (menu) => (e) => (state.menu === menu ? close({ focus: true }) : open(menu, e?.currentTarget ?? null));

  function fail(text) {
    host.fail(text);
  }

  function take(files, text = '') {
    const uploads = draft.atts.filter((att) => att.file);
    let total = uploads.reduce((sum, att) => sum + att.file.size, 0);
    for (const file of files ?? []) {
      if (uploads.length >= UPLOADS_MAX) {
        fail(`A message takes up to ${UPLOADS_MAX} pictures and files.`);
        break;
      }
      if (file.size > UPLOAD_BYTES || total + file.size > TOTAL_BYTES) {
        fail(`${file.name || 'This file'} is too big to send: 8 MB a file, 24 MB a message.`);
      } else {
        const image = file.type.startsWith('image/');
        const att = {
          kind: image ? 'image' : 'file',
          label: file.name || (image ? 'Pasted picture' : 'File'),
          note: sizeNote(file.size),
          src: image ? URL.createObjectURL(file) : null,
          file,
        };
        uploads.push(att);
        total += file.size;
        draft.atts.push(att);
      }
    }
    const folded = !files?.length && foldsPaste(text);
    if (folded && draft.atts.filter((att) => att.kind === 'paste').length >= PASTES_MAX) {
      fail(`A message takes up to ${PASTES_MAX} long pastes.`);
    } else if (folded) {
      draft.atts.push({ kind: 'paste', label: 'Pasted text', note: plural(text.split('\n').length, 'line'), text });
    }
    drawAtts();
    draw();
    return Boolean(files?.length) || folded;
  }

  function mention(file) {
    if (draft.atts.filter((att) => att.kind === 'mention').length >= MENTIONS_MAX) {
      fail(`A message points at up to ${MENTIONS_MAX} files.`);
    } else if (!draft.atts.some((att) => att.path === file)) {
      draft.atts.push({ kind: 'mention', label: baseName(file), note: dirName(file) || 'the repo', path: file });
    }
    input.value = dropMention(input.value);
    drawAtts();
    close({ focus: true });
  }

  function drop(att) {
    if (att.src) {
      URL.revokeObjectURL(att.src);
    }
    draft.atts.splice(draft.atts.indexOf(att), 1);
    drawAtts();
    draw();
  }

  function drawAtts() {
    const chips = [
      draft.skill
        ? h(
            'span',
            { class: 'ck-att' },
            tile('spark', 'purple'),
            h('span', { class: 'ck-att-text' }, h('strong', {}, `/${draft.skill}`), h('span', {}, 'skill')),
            btn(
              'Remove the skill',
              icon('close'),
              () => {
                draft.skill = null;
                drawAtts();
                draw();
              },
              { cls: 'ghost ck-att-x' },
            ),
          )
        : null,
      draft.picture
        ? attChip({ kind: 'picture', label: 'A picture of this page', note: 'taken when you send' }, () => {
            draft.picture = false;
            drawAtts();
            draw();
          })
        : null,
      ...draft.atts.map((att) => attChip(att, drop)),
    ].filter(Boolean);
    atts.hidden = chips.length === 0;
    atts.replaceChildren(...chips);
  }

  async function find(query) {
    const token = ++state.finding;
    try {
      const answer = await answerOf(await fetch(`/pet/files?q=${encodeURIComponent(query)}`));
      if (token === state.finding && state.menu === 'at') {
        state.found = answer.error ? { files: [], total: 0, error: answer.error } : answer;
        state.active = 0;
        drawPop();
      }
    } catch (error) {
      if (token === state.finding) {
        state.found = { files: [], total: 0, error: failureOf(error) };
        drawPop();
      }
    }
  }

  function messageBase() {
    const rows = rowsNow();
    const attach = attachOf({
      view: view(),
      seen: seenOf(view()),
      choice: choiceOf(view()),
      hash: location.hash,
      width: innerWidth,
      theme: document.documentElement.dataset.theme || 'dark',
    });
    return { rows, attach: { ...attach, picture: attach.picture || draft.picture } };
  }

  async function showPreview() {
    state.preview = { loading: true };
    state.menu = 'preview';
    drawPop();
    const { attach } = messageBase();
    const body = {
      ...(host.thread()?.id && { id: host.thread().id }),
      text: input.value.trim() || 'Your message goes here.',
      attach,
      settings: host.settings(),
      skill: draft.skill,
      uploads: draft.atts.filter((att) => att.file).map((att) => ({ name: att.label, type: att.file.type })),
      pastes: draft.atts.filter((att) => att.kind === 'paste').map((att) => ({ name: att.label, text: att.text })),
      mentions: draft.atts.filter((att) => att.kind === 'mention').map((att) => att.path),
    };
    try {
      const response = await fetch('/pet/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      state.preview = await answerOf(response);
    } catch (error) {
      state.preview = { error: failureOf(error) };
    }
    if (state.menu === 'preview') {
      drawPop();
    }
  }

  async function send() {
    const text = input.value.trim();
    if (hasDraft() && host.sending()) {
      state.queued = true;
      draw();
      return;
    }
    if (!hasDraft() || (host.busy() && !can().steer)) {
      return;
    }
    state.queued = false;
    const kept = { text: input.value, skill: draft.skill, atts: [...draft.atts], picture: draft.picture };
    const { attach } = messageBase();
    let uploads = [];
    try {
      uploads = await Promise.all(
        kept.atts
          .filter((att) => att.file)
          .map(async (att) => ({ name: att.label, type: att.file.type, data: await base64Of(att.file) })),
      );
    } catch (error) {
      fail(failureOf(error));
      return;
    }
    const message = {
      text,
      attach,
      skill: kept.skill,
      uploads,
      pastes: kept.atts.filter((att) => att.kind === 'paste').map((att) => ({ name: att.label, text: att.text })),
      mentions: kept.atts.filter((att) => att.kind === 'mention').map((att) => att.path),
    };
    const shown = [
      ...kept.atts.map((att) => ({ kind: att.kind, label: att.label, src: att.src, note: att.note })),
      ...(kept.skill ? [{ kind: 'skill', label: `/${kept.skill}` }] : []),
    ];
    input.value = '';
    draft.skill = null;
    draft.atts = [];
    draft.picture = false;
    close();
    drawAtts();
    draw();
    const sent = await host.send(message, { text, attach: shown });
    if (!sent) {
      input.value ||= kept.text;
      draft.skill = kept.skill;
      draft.atts = kept.atts;
      draft.picture = kept.picture;
      state.queued = false;
      drawAtts();
      draw();
    } else if (state.queued) {
      void send();
    }
  }

  function seesPop() {
    const name = view();
    const rows = rowsNow();
    const total = rows.reduce((sum, row) => sum + (row.on ? row.tokens : 0), 0);
    const window = host.thread()?.meta?.context?.window || 200_000;
    return {
      label: 'What the agent sees',
      rows: [
        popTitle(icon('eye'), h('span', {}, `What the agent sees on ${viewName(name)}`)),
        popNote('This goes with each message you send from this page, so answers are about what you look at.'),
        ...rows.map((row) => {
          const made = h(
            'button',
            {
              type: 'button',
              class: 'ck-opt',
              role: 'menuitemcheckbox',
              'aria-checked': String(row.on),
              'aria-disabled': row.lock || row.empty ? 'true' : null,
              title: row.empty ? 'This page has nothing of this kind to send right now.' : null,
            },
            tile(row.icon, 'blue'),
            h(
              'span',
              { class: 'ck-opt-text' },
              h('strong', {}, row.label),
              h('span', {}, row.empty ? 'Nothing to send right now' : row.detail),
            ),
            h('span', { class: 'ck-opt-tail' }, row.on ? kTokens(row.tokens) : ''),
            row.lock
              ? h('span', { class: 'ck-lock', title: 'Always sent' }, icon('lock'))
              : h('span', { class: 'ck-switch' }),
          );
          made.addEventListener('click', () => {
            if (row.lock || row.empty) {
              return;
            }
            const next = { ...choiceOf(name), [row.id]: !row.on };
            choices.set(name, next);
            keepChoice(name, next);
            const at = optionsIn().indexOf(made);
            drawPop();
            optionsIn()[at]?.focus();
            draw();
            host.changed?.();
          });
          return made;
        }),
        popFoot(
          h(
            'span',
            {},
            `About ${kTokens(total)} tokens a message · ${pct(Math.max(0.01, total / window))} of the context`,
          ),
          btn('Show the exact text that is sent', 'Preview', () => void showPreview(), { cls: 'ghost kb-fold' }),
        ),
      ],
    };
  }

  function previewPop() {
    const made = state.preview ?? {};
    const back = btn('Back to what the agent sees', [icon('back'), 'Back'], () => open('sees', opener), {
      cls: 'ghost kb-fold',
    });
    if (made.loading || made.error) {
      return {
        label: 'The text that is sent',
        rows: [
          popTitle(icon('eye'), h('span', {}, 'The text that is sent')),
          made.error
            ? h('p', { class: 'talk-note', 'data-tone': 'bad', role: 'alert' }, made.error)
            : h('p', { class: 'ck-pop-note' }, h('span', { class: 'spinner' }), ' Reading it from the server'),
          popFoot(back),
        ],
      };
    }
    return {
      label: 'The text that is sent',
      rows: [
        popTitle(
          icon('eye'),
          h('span', {}, 'The text that is sent'),
          h('span', {}, `${kTokens(tokensOf(made.chars))} tokens`),
        ),
        h(
          'div',
          { class: 'ck-usage' },
          ...made.parts.map((part) =>
            h(
              'div',
              { class: 'ck-usage-row' },
              h('i', { 'data-tone': part.own ? 'purple' : 'blue' }),
              h('span', {}, part.label),
              h('span', {}, kTokens(tokensOf(part.chars))),
            ),
          ),
        ),
        h('pre', { class: 'ck-detail ck-preview', tabindex: 0 }, made.text),
        popFoot(back),
      ],
    };
  }

  const skillRow = (skill, tone, name) =>
    optRow({ lead: tile(name, tone), title: `/${skill.name}`, note: skill.about, mono: true }, () => {
      draft.skill = skill.name;
      if (slashOf(input.value) !== null) {
        input.value = '';
      }
      drawAtts();
      close({ focus: true });
      input.focus();
    });

  function slashPop() {
    const all = host.options()?.skills ?? [];
    const found = filterSkills(all, state.filter);
    const skills = found.filter((skill) => skill.from !== 'built in');
    const built = found.filter((skill) => skill.from === 'built in');
    if (!can().skills) {
      return {
        label: 'Skills',
        rows: [
          popTitle(h('span', {}, 'Skills')),
          popNote(`${look().provider?.name ?? 'This provider'} cannot run skills. Pick Claude Code to use them.`),
        ],
      };
    }
    return {
      label: 'Skills',
      rows: [
        popTitle(
          h('span', {}, 'Skills'),
          h('span', {}, `${skills.length} of ${all.filter((skill) => skill.from !== 'built in').length} in this repo`),
        ),
        ...skills.map((skill) => skillRow(skill, 'purple', 'spark')),
        skills.length === 0
          ? popNote(all.length ? 'No skill has that name.' : 'Reading the skills of this repo')
          : null,
        built.length ? h('hr') : null,
        built.length ? popTitle(h('span', {}, 'Chat')) : null,
        ...built.map((skill) => skillRow(skill, 'grey', 'fold')),
        keysFoot(),
      ],
    };
  }

  function atPop() {
    const found = state.found;
    const files = found?.files ?? [];
    return {
      label: 'Files of the repo',
      rows: [
        popTitle(
          h('span', {}, state.filter ? 'Files that match' : 'Files of the repo'),
          found
            ? h('span', {}, files.length < found.total ? `${files.length} of ${found.total}` : `${files.length}`)
            : null,
        ),
        ...files.map((file) =>
          optRow({ lead: tile('file', 'blue'), title: baseName(file), note: dirName(file), mono: true }, () =>
            mention(file),
          ),
        ),
        found?.error ? h('p', { class: 'talk-note', 'data-tone': 'bad', role: 'alert' }, found.error) : null,
        found && !found.error && files.length === 0 ? popNote('No file has that name.') : null,
        found ? null : popNote('Looking through the repo'),
        popFoot(
          h('span', {}, 'Type to search every file of the repo'),
          h('span', {}, h('kbd', {}, '↵'), 'pick'),
          h('span', {}, h('kbd', {}, 'Esc'), 'close'),
        ),
      ],
    };
  }

  async function fromClipboard() {
    try {
      const items = await navigator.clipboard.read();
      const read = await Promise.all(items.map(clipItem));
      const files = read.map((entry) => entry.file).filter(Boolean);
      const text = read.map((entry) => entry.text).join('');
      if (!take(files, text) && text) {
        input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
      }
    } catch {
      fail('The browser did not let this page read the clipboard. Click the message box and press Ctrl V.');
    }
    close({ focus: true });
    input.focus();
  }

  function attachPop() {
    const inline = can().inline;
    return {
      size: 'menu',
      label: 'Attach',
      rows: [
        optRow({ lead: tile('image', 'blue'), title: 'Picture or screenshot', note: 'PNG, JPEG, GIF, WebP' }, () => {
          filePick.accept = 'image/*';
          filePick.click();
          close();
        }),
        optRow({ lead: tile('file', 'blue'), title: 'File', note: 'Code, text, PDF' }, () => {
          filePick.accept = '';
          filePick.click();
          close();
        }),
        optRow(
          {
            lead: tile('camera', 'blue'),
            title: 'A picture of this page',
            note: inline ? `${viewName(view())}, as it shows now` : 'This provider cannot take pictures',
            disabled: !inline,
          },
          () => {
            draft.picture = true;
            drawAtts();
            close({ focus: true });
            input.focus();
          },
        ),
        optRow(
          {
            lead: tile('paste', 'blue'),
            title: 'From the clipboard',
            note: 'A long paste folds into one chip',
            tail: h('kbd', {}, 'Ctrl V'),
          },
          () => void fromClipboard(),
        ),
        popFoot(h('span', {}, 'Or drop anything on the chat')),
      ],
    };
  }

  function modelPop() {
    const now = host.settings();
    const providers = host.options()?.providers ?? [];
    return {
      size: 'menu',
      label: 'Provider and model',
      rows: [
        ...providers.flatMap((provider, at) => [
          at ? h('hr') : null,
          popTitle(
            icon(`provider-${provider.id}`),
            h('span', {}, provider.name),
            provider.ready ? null : h('span', {}, 'not set up'),
          ),
          provider.ready ? null : popNote(provider.why || 'This provider is not installed on this computer.'),
          ...provider.models.map((model) =>
            optRow(
              {
                lead: tierDot(model.tier),
                title: model.name,
                note: `Tier ${model.tier} · ${model.note}`,
                selected: now.provider === provider.id && now.model === model.id,
                disabled: !provider.ready,
              },
              () => {
                close({ focus: true });
                host.pick({ provider: provider.id, model: model.id });
              },
            ),
          ),
        ]),
        providers.length === 0 ? popNote('Reading the providers of this computer') : null,
        providers.length > 1
          ? popFoot(h('span', {}, 'A change of provider starts a new chat and hands over a summary'))
          : null,
      ],
    };
  }

  function effortPop() {
    const now = host.settings();
    const busy = host.busy();
    return {
      size: 'menu',
      label: 'Effort',
      rows: [
        popTitle(h('span', {}, 'Effort')),
        ...(look().provider?.efforts ?? []).map((id) =>
          optRow(
            {
              lead: h('span', { class: 'ck-ico', 'data-tone': 'text' }, effortBars(EFFORT_LEVEL[id] ?? 2)),
              title: capital(id),
              note: EFFORT_NOTES[id] ?? '',
              selected: now.effort === id,
              disabled: busy,
            },
            () => {
              close({ focus: true });
              host.pick({ effort: id });
            },
          ),
        ),
        busy ? popNote('The effort changes once this answer ends.') : null,
      ],
    };
  }

  function modePop() {
    const now = host.settings();
    const { provider } = look();
    return {
      size: 'menu',
      label: 'What it may do alone',
      rows: [
        popTitle(h('span', {}, 'What it may do alone')),
        ...(provider?.modes ?? []).map((mode) =>
          optRow(
            {
              lead: tile(MODE_LOOK[mode.id]?.icon ?? 'control', MODE_LOOK[mode.id]?.tone ?? 'grey'),
              title: mode.name,
              note: mode.hint,
              selected: now.mode === mode.id,
            },
            () => {
              close({ focus: true });
              host.pick({ mode: mode.id });
            },
          ),
        ),
        provider && !provider.can.ask
          ? popNote(`${provider.name} cannot stop to ask, so Ask first and Edits alone are off for it.`)
          : null,
      ],
    };
  }

  function usagePop() {
    const meta = host.thread()?.meta;
    const context = contextLine(meta);
    const used = meta?.context?.used ?? 0;
    const window = meta?.context?.window || 200_000;
    const cost = costText(meta?.cost);
    const cache = cacheLine(meta);
    const limits = limitRows(meta?.limits, host.planUsage());
    const tone = context.share >= 0.9 ? 'red' : context.share >= 0.7 ? 'amber' : 'purple';
    const bar = h('i', { 'data-tone': tone });
    bar.style.setProperty('--used', pct(context.share));
    return {
      size: 'end',
      label: 'Context and cost',
      rows: [
        popTitle(
          h('span', {}, 'Context'),
          h('span', {}, `${kTokens(used)} of ${kTokens(window)} · ${pct(context.share)}`),
        ),
        h('div', { class: 'ck-usage' }, h('div', { class: 'ck-usage-bar' }, bar)),
        popNote('The agent makes the chat shorter by itself near 95%.'),
        h('hr'),
        popTitle(h('span', {}, 'This chat'), h('span', {}, cost ? `${cost} at API prices` : 'nothing spent yet')),
        cache
          ? popTitle(h('span', {}, 'Cache'), h('span', { title: cache.title }, cache.text.replace(/^Cache /u, '')))
          : null,
        ...limits.map((row) =>
          popTitle(
            h('span', {}, `Plan: ${row.name}`),
            h('span', {}, [pct(row.used), row.reset].filter(Boolean).join(' · ')),
          ),
        ),
        popFoot(
          btn(
            'Sum up the chat to free context',
            [icon('fold'), 'Compact'],
            () => {
              close();
              void host.send(
                { text: '', skill: 'compact', attach: messageBase().attach },
                { text: '', attach: [{ kind: 'skill', label: '/compact' }] },
              );
            },
            { cls: '', props: { disabled: !host.thread()?.id || host.busy() || !can().skills } },
          ),
          btn(
            'Start a new chat',
            [icon('plus'), 'New chat'],
            () => {
              close();
              host.newChat();
            },
            { cls: '' },
          ),
        ),
      ],
    };
  }

  const POPS = {
    sees: seesPop,
    preview: previewPop,
    slash: slashPop,
    at: atPop,
    attach: attachPop,
    model: modelPop,
    effort: effortPop,
    mode: modePop,
    usage: usagePop,
  };

  function optionsIn() {
    return pop ? [...pop.querySelectorAll('.ck-opt:not(:disabled):not([aria-disabled="true"])')] : [];
  }

  function mark() {
    const options = optionsIn();
    state.active = Math.max(0, Math.min(state.active, options.length - 1));
    for (const [at, row] of options.entries()) {
      row.toggleAttribute('data-active', TYPED.has(state.menu) && at === state.active);
    }
    options[state.active]?.scrollIntoView?.({ block: 'nearest' });
  }

  function drawPop() {
    pop?.remove();
    pop = null;
    const made = state.menu ? POPS[state.menu]?.() : null;
    if (!made) {
      return;
    }
    pop = h(
      'div',
      {
        class: 'ck-pop',
        role: state.menu === 'sees' || state.menu === 'preview' ? 'dialog' : 'listbox',
        'aria-label': made.label,
        'data-size': made.size ?? null,
        'data-menu': state.menu,
      },
      ...made.rows.filter(Boolean),
    );
    el.append(pop);
    const room = roomAround(el);
    const side = room.up >= 260 || room.up >= room.down ? 'up' : 'down';
    pop.dataset.side = side;
    pop.style.setProperty('--ck-room', `${Math.max(140, Math.floor(room[side]) - 12)}px`);
    mark();
  }

  function move(by) {
    const options = optionsIn();
    if (options.length === 0) {
      return;
    }
    if (TYPED.has(state.menu)) {
      state.active = (state.active + by + options.length) % options.length;
      mark();
    } else {
      const at = options.indexOf(document.activeElement);
      options[(at + by + options.length) % options.length].focus();
    }
  }

  function onType() {
    const slash = slashOf(input.value);
    const at = slash === null ? mentionOf(input.value) : null;
    const want = slash !== null ? 'slash' : at !== null ? 'at' : null;
    const filter = slash ?? at ?? '';
    if (want && (want !== state.menu || filter !== state.filter)) {
      state.menu = want;
      state.filter = filter;
      state.active = 0;
      opener = null;
      if (want === 'at') {
        void find(filter);
      }
      drawPop();
    } else if (!want && TYPED.has(state.menu)) {
      close();
    }
    draw();
  }

  input.addEventListener('input', onType);
  input.addEventListener('paste', (e) => {
    if (take([...e.clipboardData.files], e.clipboardData.getData('text/plain'))) {
      e.preventDefault();
    }
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) {
      return;
    }
    const typed = TYPED.has(state.menu);
    if (e.key === 'Escape') {
      if (state.menu) {
        e.preventDefault();
        e.stopPropagation();
        if (state.menu === 'slash' && input.value === '/') {
          input.value = '';
        } else if (state.menu === 'at' && mentionOf(input.value) === '') {
          input.value = dropMention(input.value);
        }
        close();
      } else if (host.busy()) {
        e.preventDefault();
        e.stopPropagation();
        host.stop();
      }
    } else if (typed && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const options = optionsIn();
      if (typed && options.length) {
        options[state.active]?.click();
      } else {
        void send();
      }
    } else if (e.key === 'Backspace' && !input.value && draft.skill) {
      draft.skill = null;
      drawAtts();
      draw();
    }
  });

  el.addEventListener('keydown', (e) => {
    if (!state.menu || e.target === input) {
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close({ focus: true });
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    }
  });

  document.addEventListener('pointerdown', (e) => {
    if (state.menu && !pop?.contains(e.target) && !e.target.closest?.('[data-menu-of]') && e.target !== input) {
      close();
    }
  });

  filePick.addEventListener('change', () => {
    take([...filePick.files]);
    filePick.value = '';
    input.focus();
  });

  go.addEventListener('click', () => {
    if (host.busy() && !hasDraft()) {
      host.stop();
    } else {
      void send();
    }
  });

  strip.dataset.menuOf = 'sees';
  strip.addEventListener('click', toggle('sees'));

  const typedTool = (menu, lead) => () => {
    if (state.menu === menu) {
      close({ focus: true });
      return;
    }
    if (menu === 'slash' && input.value.trim()) {
      state.menu = menu;
      state.filter = '';
      state.active = 0;
      drawPop();
      draw();
    } else {
      const gap = menu === 'at' && input.value && !/\s$/u.test(input.value) ? ' ' : '';
      input.value = menu === 'slash' ? lead : `${input.value}${gap}${lead}`;
      onType();
    }
    opener = null;
    input.focus({ preventScroll: true });
  };
  const attachTool = tool('Attach a picture or a file', 'plus', 'attach', toggle('attach'));
  const slashTool = tool('Use a skill', 'slash', 'slash', typedTool('slash', '/'));
  const atTool = tool('Point at a file', 'at', 'at', typedTool('at', '@'));
  tools.append(attachTool, slashTool, atTool, hint, go);

  const pickBtn = (menu) => {
    const made = h('button', {
      type: 'button',
      class: 'ghost ck-pick',
      'data-menu-of': menu,
      'aria-haspopup': 'listbox',
    });
    made.addEventListener('click', toggle(menu));
    return made;
  };
  const modelBtn = pickBtn('model');
  const effortBtn = pickBtn('effort');
  const modeBtn = pickBtn('mode');
  const usageBtn = pickBtn('usage');
  settings.append(modelBtn, effortBtn, modeBtn, h('span', { class: 'ck-set-end' }, usageBtn));

  function drawStrip() {
    const rows = rowsNow();
    const sum = seesSummary(view(), rows);
    const total = rows.reduce((n, row) => n + (row.on ? row.tokens : 0), 0);
    strip.setAttribute('aria-expanded', String(state.menu === 'sees' || state.menu === 'preview'));
    strip.title = 'What goes to the agent with each message from this page. Click to choose.';
    strip.replaceChildren(
      icon('eye'),
      h('b', {}, 'Sees'),
      h('strong', {}, sum.title),
      h('span', { class: 'ck-sees-bits' }, ...sum.bits.map((bit) => h('span', {}, icon(bit.icon), bit.text))),
      h('span', { class: 'ck-sees-size' }, kTokens(total), icon('next')),
    );
  }

  let trayKey = '';

  function drawTray(now = Date.now()) {
    const meta = host.thread()?.meta;
    const rows = taskRows(meta, now);
    const todos = meta?.todos ?? [];
    const left = todos.filter((todo) => todo.state !== 'ok');
    const showTodos = todos.length > 0 && (left.length > 0 || host.busy());
    const key = JSON.stringify([rows, showTodos ? todos : null]);
    if (key === trayKey) {
      return;
    }
    trayKey = key;
    if (rows.length === 0 && !showTodos) {
      tray.replaceChildren();
      return;
    }
    const done = todos.length - left.length;
    const shells = rows.filter((row) => !row.helper).length;
    const helpers = rows.length - shells;
    const prog = h('i');
    prog.style.setProperty('--used', pct(todos.length ? done / todos.length : 0));
    const task = (row) => meta.tasks.find((entry) => entry.id === row.id);
    const made = h(
      'details',
      { class: 'ck-tray', open: state.trayOpen },
      h(
        'summary',
        {},
        tile('layers', 'grey'),
        h(
          'span',
          { class: 'ck-tray-sum' },
          showTodos ? h('span', {}, icon('todo'), `Step ${Math.min(done + 1, todos.length)} of ${todos.length}`) : null,
          shells ? h('span', {}, h('i', { 'data-live': '' }), `${plural(shells, 'command')} running`) : null,
          helpers ? h('span', {}, h('i', { 'data-live': '' }), plural(helpers, 'helper')) : null,
        ),
        h('span', { class: 'ck-chev' }, icon('next')),
      ),
      showTodos
        ? h(
            'div',
            { class: 'ck-tray-row' },
            tile('todo', 'purple'),
            h(
              'span',
              { class: 'ck-tray-text' },
              h('strong', {}, (todos.find((todo) => todo.state === 'run') ?? left[0] ?? todos.at(-1)).text),
              h('span', {}, `${done} of ${plural(todos.length, 'step')} done`),
            ),
            h('span', { class: 'ck-prog' }, prog),
          )
        : null,
      showTodos ? todoList(todos) : null,
      ...rows.map((row) =>
        h(
          'div',
          { class: 'ck-tray-row' },
          row.helper
            ? orb({ model: task(row)?.model ?? host.settings().model, role: 'agent', size: 18, pattern: 'searching' })
            : tile('terminal', 'text'),
          h('span', { class: 'ck-tray-text' }, h('strong', {}, row.title), h('span', {}, row.note)),
          row.helper ? null : btn('Show the output', 'Output', () => host.showOutput(task(row)), { cls: 'ghost' }),
          btn(
            row.helper ? 'Stop this helper' : 'Stop this command',
            [icon('stop'), row.stopping ? 'Stopping' : 'Stop'],
            () => host.stopTask(task(row)),
            { cls: 'ghost', props: { disabled: row.stopping } },
          ),
        ),
      ),
    );
    made.addEventListener('toggle', () => {
      state.trayOpen = made.open;
    });
    tray.replaceChildren(made);
  }

  let setKey = '';

  function drawSet() {
    const now = host.settings();
    const { provider, model } = look();
    const meta = host.thread()?.meta;
    const context = contextLine(meta);
    const cost = costText(meta?.cost);
    const key = JSON.stringify([now, provider?.id, Boolean(model), context.share.toFixed(2), cost, state.menu]);
    if (key === setKey) {
      return;
    }
    setKey = key;
    const mode = provider?.modes.find((entry) => entry.id === now.mode);
    const name = model?.name ?? capital(String(now.model ?? 'model'));
    modelBtn.setAttribute('aria-label', `Provider and model: ${provider?.name ?? 'Claude Code'}, ${name}`);
    modelBtn.title = 'Provider and model';
    modelBtn.replaceChildren(
      icon(`provider-${provider?.id ?? now.provider ?? 'claude'}`),
      tierDot(model?.tier),
      h('span', { class: 'ck-pick-text', 'data-keep': '' }, name),
      down(),
    );
    effortBtn.setAttribute('aria-label', `Effort: ${capital(now.effort ?? 'medium')}`);
    effortBtn.title = 'Effort: how long it thinks';
    effortBtn.replaceChildren(
      effortBars(EFFORT_LEVEL[now.effort] ?? 2),
      h('span', { class: 'ck-pick-text' }, capital(now.effort ?? 'medium')),
      down(),
    );
    modeBtn.setAttribute('aria-label', `What it may do alone: ${mode?.name ?? now.mode}`);
    modeBtn.title = mode?.hint ?? 'What it may do alone';
    modeBtn.dataset.tone = MODE_LOOK[now.mode]?.tone ?? 'grey';
    modeBtn.replaceChildren(
      icon(MODE_LOOK[now.mode]?.icon ?? 'control'),
      h('span', { class: 'ck-pick-text' }, mode?.name ?? String(now.mode ?? '')),
      down(),
    );
    usageBtn.setAttribute('aria-label', `Context ${pct(context.share)}${cost ? `, ${cost} so far` : ''}`);
    usageBtn.title = `${context.title}\nClick for the usage of this chat.`;
    usageBtn.dataset.tone = context.share >= 0.9 ? 'red' : context.share >= 0.7 ? 'amber' : 'grey';
    usageBtn.replaceChildren(
      ringEl(context.share),
      h('span', {}, pct(context.share)),
      ...(cost ? [h('span', { class: 'ck-pick-text' }, `· ${cost}`)] : []),
    );
    for (const [menu, made] of [
      ['model', modelBtn],
      ['effort', effortBtn],
      ['mode', modeBtn],
      ['usage', usageBtn],
    ]) {
      made.setAttribute('aria-expanded', String(state.menu === menu));
    }
  }

  function drawSend() {
    const busy = host.busy();
    const steer = busy && can().steer;
    const stop = busy && !(steer && hasDraft());
    go.className = stop ? 'talk-send talk-stop' : 'talk-send';
    go.setAttribute('aria-label', stop ? 'Stop' : 'Send');
    go.title = stop ? 'Stop (Esc)' : steer ? 'Send while it works (Enter)' : 'Send (Enter)';
    go.disabled = host.sending() || (!stop && !hasDraft());
    if (go.dataset.shows !== String(stop)) {
      go.dataset.shows = String(stop);
      go.replaceChildren(icon(stop ? 'stop' : 'send'));
    }
    hint.textContent = state.queued
      ? 'It goes as soon as the first message is in'
      : busy
        ? steer
          ? 'Type to steer it while it works'
          : 'Working. Esc stops it.'
        : 'Paste or drop pictures and files';
    input.placeholder = draft.skill
      ? 'Say what the skill should look at'
      : busy
        ? steer
          ? 'Steer it, or wait'
          : 'Working. Esc stops it.'
        : `Ask the agent about ${viewName(view())}`;
    for (const [menu, made] of [
      ['attach', attachTool],
      ['slash', slashTool],
      ['at', atTool],
    ]) {
      made.setAttribute('aria-expanded', String(state.menu === menu));
    }
  }

  function draw(now = Date.now()) {
    drawStrip();
    drawTray(now);
    drawSet();
    drawSend();
  }

  drawAtts();

  return {
    el,
    input,
    draw,
    take,
    send,
    close,
    choice: () => choiceOf(view()),
    fill(text) {
      input.value = text;
      onType();
      input.focus({ preventScroll: true });
    },
    dropOn(target) {
      let depth = 0;
      target.addEventListener('dragenter', (e) => {
        if (e.dataTransfer?.types.includes('Files')) {
          depth += 1;
          el.dataset.drop = '';
        }
      });
      target.addEventListener('dragover', (e) => {
        if (e.dataTransfer?.types.includes('Files')) {
          e.preventDefault();
        }
      });
      target.addEventListener('dragleave', () => {
        depth = Math.max(0, depth - 1);
        if (depth === 0) {
          delete el.dataset.drop;
        }
      });
      target.addEventListener('drop', (e) => {
        depth = 0;
        delete el.dataset.drop;
        if (e.dataTransfer?.files.length) {
          e.preventDefault();
          take([...e.dataTransfer.files]);
          input.focus();
        }
      });
    },
  };
}
