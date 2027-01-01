import {
  attachOf,
  dropMention,
  filterSkills,
  foldsPaste,
  kTokens,
  mentionOf,
  modelOf,
  seesLine,
  seesRows,
  seesShort,
  slashOf,
  taskRows,
  tokensOf,
} from './chat-model.mjs';
import { saveSize, sizeName, sizesWith, sizeWords } from './chat-size.mjs';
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
const DIALOGS = new Set(['sees', 'preview', 'set']);
const CONTEXT_HIGH = 0.7;
const EFFORT_NOTES = {
  low: 'Quick answers, little thinking.',
  medium: 'The everyday setting.',
  high: 'Thinks longer before it answers.',
  xhigh: 'Thinks a lot longer. Slow.',
  max: 'Thinks as long as it needs. The slowest.',
};

const effortName = (id) => (id === 'xhigh' ? 'Extra' : capital(id));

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

const everyWords = (size) => `Use ${sizeName(size)} for every chat`;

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
      orb({ model, role: 'agent', size: 36, act: 'resting' }),
      h('h3', {}, `Ask about ${viewName(view)}`, h('span', {}, seesLine(rows))),
    ),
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
  const without = host.without ?? new Set();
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
  const draft = { skill: null, atts: [] };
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
  const hint = h('span', { class: 'ck-tools-hint', hidden: true }, 'It goes as soon as the first message is in');
  const go = h('button', { type: 'button', class: 'talk-send' });
  const tools = h('div', { class: 'ck-tools' });
  const box = h('div', { class: 'ck-box' }, atts, input, tools);
  const el = h('div', { class: 'ck-composer' }, tray, box, filePick);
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
  const hasDraft = () => Boolean(input.value.trim() || draft.skill || draft.atts.length);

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
      (
        options.find((row) => row.matches('[aria-selected="true"], [aria-pressed="true"]')) ??
        options[0] ??
        pop
      )?.focus();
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
            h(
              'span',
              { class: 'ck-att-text' },
              h('strong', {}, `/${draft.skill}`),
              h('span', {}, picked()?.from === 'built in' ? 'command' : 'skill'),
            ),
            btn(
              'Remove it',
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
    return { rows, attach: attachOf({ view: view(), seen: seenOf(view()), choice: choiceOf(view()) }) };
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
    if (hasDraft() && (host.sending() || host.queues?.())) {
      state.queued = true;
      draw();
      return;
    }
    if (!hasDraft()) {
      host.blank?.();
      return;
    }
    state.queued = false;
    const kept = { text: input.value, skill: draft.skill, atts: [...draft.atts] };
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
    close();
    drawAtts();
    draw();
    const sent = await host.send(message, { text, attach: shown });
    if (!sent) {
      input.value ||= kept.text;
      draft.skill = kept.skill;
      draft.atts = kept.atts;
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
    const window = host.thread()?.meta?.context?.window || look().provider?.window || 200_000;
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

  const commandRow = (command) => skillRow(command, 'grey', 'slash');

  const picked = () => (host.options()?.skills ?? []).find(({ name }) => name === draft.skill);

  function slashPop() {
    const { provider } = look();
    const all = (host.options()?.skills ?? []).filter((skill) => !skill.only || skill.only === provider?.id);
    const found = filterSkills(all, state.filter);
    const skills = found.filter((skill) => skill.from !== 'built in');
    const built = found.filter((skill) => skill.from === 'built in');
    return {
      label: 'Commands and skills',
      rows: [
        ...(built.length > 0 ? [popTitle(h('span', {}, 'This chat')), ...built.map(commandRow), h('hr')] : []),
        popTitle(
          h('span', {}, 'Skills'),
          h('span', {}, `${skills.length} of ${all.filter((skill) => skill.from !== 'built in').length} in this repo`),
        ),
        ...skills.map((skill) => skillRow(skill, 'purple', 'spark')),
        skills.length === 0
          ? popNote(all.length ? 'No skill has that name.' : 'Reading the skills of this repo')
          : null,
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
            lead: tile('paste', 'blue'),
            title: 'From the clipboard',
            note: 'A long paste folds into one chip',
            tail: h('kbd', {}, 'Ctrl V'),
          },
          () => void fromClipboard(),
        ),
        h('hr'),
        without.has('skills')
          ? null
          : optRow(
              { lead: tile('slash', 'grey'), title: 'Use a command or a skill', tail: h('kbd', {}, '/') },
              typedTool('slash', '/'),
            ),
        optRow({ lead: tile('at', 'grey'), title: 'Point at a file', tail: h('kbd', {}, '@') }, typedTool('at', '@')),
        popFoot(h('span', {}, 'Or paste or drop anything here')),
      ],
    };
  }

  const backToSettings = () =>
    btn('Back to the settings', [icon('back'), 'Back'], () => open('set', opener), { cls: 'ghost kb-fold' });

  const providerRows = (provider) => [
    popTitle(
      icon(`provider-${provider.id}`),
      h('span', {}, provider.name),
      provider.ready ? null : h('span', {}, 'not set up'),
    ),
    provider.ready ? null : popNote(provider.why || 'This provider is not installed on this computer.'),
    provider.models.map((model) =>
      optRow(
        {
          lead: tierDot(model.tier),
          title: model.name,
          note: `Tier ${model.tier} · ${model.note}`,
          disabled: !provider.ready,
        },
        () => {
          close({ focus: true });
          host.pick({ provider: provider.id, model: model.id });
        },
      ),
    ),
  ];

  function modelPop() {
    const now = look().provider?.id;
    const others = (host.options()?.providers ?? []).filter((provider) => provider.id !== now);
    return {
      size: 'menu',
      label: 'Another provider',
      rows: [
        ...others.flatMap(providerRows).flat(),
        popNote('A change of provider starts a new chat and hands over a summary.'),
        popFoot(backToSettings()),
      ],
    };
  }

  function segment(label, rows, now, run, disabled = false) {
    return h(
      'div',
      { class: 'ck-seg', role: 'group', 'aria-label': label },
      ...rows.map(({ id, name, note }) => {
        const made = h(
          'button',
          { type: 'button', class: 'ghost ck-seg-btn', 'aria-pressed': String(id === now), title: note, disabled },
          name,
        );
        made.addEventListener('click', () => {
          const at = optionsIn().indexOf(made);
          run(id);
          drawPop();
          optionsIn()[at]?.focus();
        });
        return made;
      }),
    );
  }

  async function sizeAll(window) {
    const saved = await saveSize(window);
    if (saved.error) {
      fail(saved.error);
    } else if (state.menu === 'set') {
      drawPop();
    }
  }

  function sizeRows(now) {
    const all = host.options()?.size;
    if (all === undefined) {
      return [];
    }
    const own = now.window ?? all;
    return [
      popTitle(h('span', {}, 'Make it shorter at'), h('span', {}, 'tokens')),
      segment('Make it shorter at', sizesWith(own), own, (window) => host.pick({ window })),
      popNote(sizeWords(own, all)),
      own === all ? null : btn(everyWords(own), everyWords(own), () => void sizeAll(own), { cls: 'ck-size-all' }),
    ];
  }

  function setPop() {
    const now = host.settings();
    const { provider } = look();
    const others = (host.options()?.providers ?? []).filter((entry) => entry.id !== provider?.id);
    const context = contextLine(host.thread()?.meta);
    const busy = host.busy();
    const own = provider?.models.find((model) => model.id === now.model)?.efforts;
    const efforts = [
      ...(provider?.unset ? [{ id: null, name: 'Standard', note: `${provider.name} decides.` }] : []),
      ...(own ?? provider?.efforts ?? []).map((id) => ({
        id,
        name: effortName(id),
        note: EFFORT_NOTES[id] ?? '',
      })),
    ];
    const modes = (provider?.modes ?? []).map((mode) => ({ id: mode.id, name: mode.name, note: mode.hint }));
    return {
      size: 'set',
      label: 'Settings of this chat',
      rows: provider
        ? [
            popTitle(h('span', {}, 'Model'), h('span', {}, provider.name)),
            segment('Model', provider.models, now.model, (model) => host.pick({ provider: provider.id, model })),
            ...others.map((entry) =>
              optRow(
                {
                  lead: h('span', { class: 'ck-ico' }, icon(`provider-${entry.id}`)),
                  title: `Use ${entry.name}`,
                  note: entry.ready ? 'A new chat, with a summary of this one' : 'Not set up on this computer',
                  tail: icon('next'),
                },
                () => open('model', opener),
              ),
            ),
            popTitle(h('span', {}, 'Effort')),
            segment('Effort', efforts, now.effort, (effort) => host.pick({ effort }), busy),
            busy ? popNote('The effort changes once this answer ends.') : null,
            ...(modes.length > 0
              ? [
                  popTitle(h('span', {}, 'What it may do alone')),
                  segment('What it may do alone', modes, now.mode, (mode) => host.pick({ mode })),
                  popNote(provider.modes.find((mode) => mode.id === now.mode)?.hint ?? ''),
                ]
              : []),
            ...sizeRows(now),
            host.about ? popNote(host.about) : null,
            ...(without.has('usage')
              ? []
              : [
                  h('hr'),
                  optRow(
                    {
                      lead: h('span', { class: 'ck-ico' }, ringEl(context.share)),
                      title: `Context ${pct(context.share)}`,
                      note: [costText(host.thread()?.meta?.cost), 'limits, compact'].filter(Boolean).join(' · '),
                      tail: icon('next'),
                    },
                    () => open('usage', opener),
                  ),
                ]),
          ]
        : [popNote('Reading the providers of this computer')],
    };
  }

  function usagePop() {
    const { provider } = look();
    const meta = host.thread()?.meta;
    const context = contextLine(meta);
    const used = meta?.context?.used ?? 0;
    const window = meta?.context?.window || provider?.window || 200_000;
    const cost = costText(meta?.cost);
    const cache = cacheLine(meta);
    const limits = limitRows(meta?.limits, host.planUsage(), { provider: provider?.id });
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
        popNote(
          Number.isInteger(host.settings().window)
            ? `The agent makes this chat shorter by itself at ${kTokens(host.settings().window)} tokens.`
            : 'The agent makes the chat shorter by itself when your Claude settings say, or near 95%. Set a size in the settings of the chat.',
        ),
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
          backToSettings(),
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
            { cls: '', props: { disabled: !host.thread()?.id || host.busy() } },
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
    set: setPop,
    sees: seesPop,
    preview: previewPop,
    slash: slashPop,
    at: atPop,
    attach: attachPop,
    model: modelPop,
    usage: usagePop,
  };

  function optionsIn() {
    return pop ? [...pop.querySelectorAll(':is(.ck-opt, .ck-seg-btn):not(:disabled, [aria-disabled="true"])')] : [];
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
        tabindex: -1,
        role: DIALOGS.has(state.menu) ? 'dialog' : 'listbox',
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
    const slash = without.has('skills') ? null : slashOf(input.value);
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
  const attachTool = tool('Attach, use a skill or point at a file', 'plus', 'attach', toggle('attach'));

  const pickBtn = (menu) => {
    const made = h('button', {
      type: 'button',
      class: 'ghost ck-pick',
      'data-menu-of': menu,
      'aria-haspopup': 'dialog',
    });
    made.addEventListener('click', toggle(menu));
    return made;
  };
  const usageBtn = pickBtn('usage');
  const setBtn = pickBtn('set');
  const parts = [
    ['attach', attachTool],
    ['sees', strip],
    ['scope', host.scope],
    ['gap', h('span', { class: 'ck-gap' })],
    ['hint', hint],
    ['usage', usageBtn],
    ['set', setBtn],
    ['go', go],
  ];
  tools.append(...parts.filter(([part, made]) => made && !without.has(part)).map(([, part]) => part));

  function drawStrip() {
    const rows = rowsNow();
    const total = rows.reduce((n, row) => n + (row.on ? row.tokens : 0), 0);
    const title = rows[0].detail;
    strip.setAttribute('aria-expanded', String(state.menu === 'sees' || state.menu === 'preview'));
    strip.setAttribute('aria-label', `The agent sees ${title}`);
    strip.title = `The agent sees ${title}, about ${kTokens(total)} tokens a message. Click to choose.`;
    strip.replaceChildren(icon('eye'), h('span', {}, `Sees ${seesShort(rows)}`));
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
    const step = todos.find((todo) => todo.state === 'run') ?? left[0];
    const task = (row) => meta.tasks.find((entry) => entry.id === row.id);
    const made = h(
      'details',
      { class: 'ck-tray', open: state.trayOpen },
      h(
        'summary',
        {},
        h(
          'span',
          { class: 'ck-tray-sum' },
          showTodos
            ? h(
                'span',
                { class: 'ck-tray-step' },
                icon('todo'),
                `Step ${Math.min(done + 1, todos.length)} of ${todos.length}`,
                step ? h('span', { class: 'ck-now' }, step.text) : null,
              )
            : null,
          shells ? h('span', {}, h('i', { 'data-live': '' }), `${plural(shells, 'command')} running`) : null,
          helpers ? h('span', {}, h('i', { 'data-live': '' }), plural(helpers, 'helper')) : null,
        ),
        h('span', { class: 'ck-chev' }, icon('next')),
      ),
      showTodos ? todoList(todos) : null,
      ...rows.map((row) =>
        h(
          'div',
          { class: 'ck-tray-row' },
          row.helper
            ? orb({ model: task(row)?.model ?? host.settings().model, role: 'agent', size: 18, act: 'searching' })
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
  let setShown = '';

  function freshPop(now) {
    const shown = JSON.stringify(now);
    const stale = shown !== setShown && state.menu === 'set' && pop !== null;
    setShown = shown;
    if (stale) {
      const at = optionsIn().indexOf(document.activeElement);
      drawPop();
      optionsIn()[at]?.focus();
    }
  }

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
    freshPop(now);
    const mode = provider?.modes.find((entry) => entry.id === now.mode);
    const name = model?.name ?? capital(String(now.model ?? 'model'));
    const effort = now.effort === null ? '' : effortName(now.effort ?? 'medium');
    const alone = mode?.name ?? String(now.mode ?? '');
    const free = Boolean(mode?.free);
    const words = [provider?.name ?? 'Claude Code', name, effort && `effort ${effort}`, alone].filter(Boolean);
    setBtn.setAttribute('aria-label', `Settings of this chat: ${words.join(', ')}`);
    setBtn.title = alone ? 'Model, effort, size and what it may do alone' : 'Model and effort';
    setBtn.replaceChildren(
      ...[
        h('span', { class: 'ck-pick-text', 'data-keep': '' }, name),
        effort ? h('span', { class: 'ck-pick-text' }, effort) : null,
        alone
          ? h(
              'span',
              { class: 'ck-pick-text', 'data-keep': free ? '' : null, 'data-tone': free ? 'amber' : null },
              alone,
            )
          : null,
        down(),
      ].filter(Boolean),
    );
    usageBtn.hidden = context.share < CONTEXT_HIGH;
    usageBtn.setAttribute('aria-label', `Context ${pct(context.share)}${cost ? `, ${cost} so far` : ''}`);
    usageBtn.title = `${context.title}\nClick for the usage of this chat.`;
    usageBtn.dataset.tone = context.share >= 0.9 ? 'red' : 'amber';
    usageBtn.replaceChildren(ringEl(context.share), h('span', {}, pct(context.share)));
    setBtn.setAttribute('aria-expanded', String(['set', 'model'].includes(state.menu)));
    usageBtn.setAttribute('aria-expanded', String(state.menu === 'usage'));
  }

  function drawSend() {
    const busy = host.busy();
    const stop = busy && !hasDraft();
    go.className = stop ? 'talk-send talk-stop' : 'talk-send';
    const name = host.sendName ?? 'Send';
    go.setAttribute('aria-label', stop ? 'Stop' : name);
    go.title = stop ? 'Stop (Esc)' : busy ? 'Send while it works (Enter)' : `${name} (Enter)`;
    go.disabled = host.sending() || (!stop && !hasDraft());
    if (go.dataset.shows !== String(stop)) {
      go.dataset.shows = String(stop);
      go.replaceChildren(icon(stop ? 'stop' : 'send'));
    }
    hint.hidden = !state.queued;
    input.placeholder =
      host.words?.() ??
      (draft.skill
        ? (picked()?.hint ?? 'Say what the skill should look at')
        : busy
          ? 'Steer it, or wait'
          : (host.asks?.() ?? 'Ask, or type / for commands and skills, @ for files'));
    attachTool.setAttribute('aria-expanded', String(state.menu === 'attach'));
  }

  function draw(now = Date.now()) {
    if (!without.has('sees')) {
      drawStrip();
    }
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
    queued: () => state.queued,
    blank: () => !hasDraft(),
    fill(text, brief = null) {
      if (brief) {
        const note = plural(brief.text.split('\n').length, 'line');
        draft.atts = [{ kind: 'paste', label: brief.name, note, text: brief.text }];
        drawAtts();
      }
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
