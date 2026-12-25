import { isRemotePage } from '../../shell/device.mjs';
import { fileAct, openFileViewer } from '../../shell/file-viewer.mjs';
import { h } from '../../shell/dom.mjs';
import { stateMark, tierName } from '../../shell/marks.mjs';
import { actionButton, dropFix, fixButton, proposalOf, sendEdit } from './ticket-fix.mjs';
import { pipelineUnits, unitInBody, unitPicker } from '../plan/plan-ticket.mjs';
import { TICKET_MODELS } from '../../../../runner/ladder/rubric.mjs';
import { tierTitle } from '../../../../runner/interface-ladder.mjs';
import { uiCheckTab } from './ui-check-tab.mjs';
import { failureOf } from '../../shell/failure.mjs';

const uiChecks = new Map();
const cache = new Map();
const edits = new Map();
const unitSaves = new Map();

async function read({ key, n }) {
  try {
    const response = await fetch(`/ticket?${new URLSearchParams({ key, n })}`);
    const data = await response.json();
    return response.ok ? data : { error: data.error };
  } catch (error) {
    return { error: failureOf(error) };
  }
}

async function refresh(entry, at) {
  entry.data = await read(at);
  at.again();
}

export function detailOf(at, stamp) {
  const entry = cache.get(at.id) ?? { data: null, stamp: null };
  cache.set(at.id, entry);
  if (entry.stamp !== stamp) {
    entry.stamp = stamp;
    uiChecks.delete(at.id);
    void refresh(entry, at);
  }
  return entry.data;
}

const note = (text) => h('p', { class: 'muted' }, text);
const part = (title, ...kids) => h('section', {}, h('h3', {}, title), ...kids);

function ticketLinks(numbers, { feature }) {
  const links = numbers.map((n) => h('a', { href: `#feature/${feature || 'loose'}?sel=${n}` }, `#${n}`));
  return h('p', { class: 'links' }, ...links);
}

const fieldsOf = (b) => ({
  title: b.title ?? '',
  body: (b.body ?? '').replaceAll('\r\n', '\n'),
  model: tierTitle(b.model) ?? b.model ?? '',
  blockedBy: b.blockedBy.join(', '),
});

function numbersOf(text) {
  const parts = text.split(/[\s,]+/u).filter(Boolean);
  const numbers = parts.map((p) => Number(p.replace(/^#/u, '')));
  return numbers.every((n) => Number.isInteger(n) && n > 0) ? numbers : null;
}

function changesOf({ was, fields }) {
  const changed = Object.keys(fields).filter((name) => fields[name] !== was[name]);
  const value = (name) => (name === 'blockedBy' ? numbersOf(fields[name]) : fields[name]);
  return Object.fromEntries(changed.map((name) => [name, value(name)]));
}

function reread(at) {
  const entry = cache.get(at.id);
  void refresh(entry, at);
}

async function save(at, open) {
  const edit = changesOf(open);
  if (edit.blockedBy === null) {
    open.error = 'Blocked by takes ticket numbers, such as 3, 4.';
    at.again();
    return;
  }
  if (Object.keys(edit).length === 0) {
    edits.delete(at.id);
    at.again();
    return;
  }
  open.saving = true;
  open.error = null;
  at.again();
  open.error = await sendEdit(at, edit, open.updatedAt);
  open.saving = false;
  if (open.error) {
    at.again();
    return;
  }
  edits.delete(at.id);
  reread(at);
}

function field(open, name, label, control) {
  control.value = open.fields[name];
  control.dataset.act = `ticket:field-${name}`;
  control.addEventListener('input', () => {
    open.fields[name] = control.value;
  });
  return h('label', {}, h('span', {}, label), control);
}

function editor(open, at) {
  const models = TICKET_MODELS.map((m) => h('option', { value: m }, tierName(m)));
  const unset = open.was.model ? null : h('option', { value: '' }, 'Not set');
  const cancel = () => {
    edits.delete(at.id);
    reread(at);
    at.again();
  };
  const form = h(
    'form',
    { class: 'ticket-edit' },
    field(open, 'title', 'Title', h('input', { maxlength: 250, required: true })),
    field(open, 'body', 'Text', h('textarea', { rows: 16, maxlength: 20_000 })),
    field(open, 'model', 'Planned model', h('select', {}, unset, ...models)),
    field(open, 'blockedBy', 'Blocked by (ticket numbers)', h('input', {})),
    h(
      'p',
      { class: 'muted' },
      'Save writes the title, text, planned model and blockers to GitHub. Edit goes away once a stage starts.',
    ),
    open.error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, open.error) : null,
    h(
      'div',
      { class: 'edit-buttons' },
      actionButton(open.error ? 'Reload' : 'Cancel', 'cancel', cancel, { disabled: open.saving }),
      h('button', { type: 'submit', class: 'primary', disabled: open.saving }, open.saving ? 'Saving…' : 'Save'),
    ),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!open.saving) {
      void save(at, open);
    }
  });
  return form;
}

function warningBar(list = []) {
  if (list.length === 0) {
    return null;
  }
  return h(
    'ul',
    { class: 'banner ticket-warnings', 'aria-label': 'Warnings' },
    ...list.map((w) => h('li', {}, w.text)),
  );
}

function editButton(b, at) {
  const start = () => {
    const fields = fieldsOf(b);
    edits.set(at.id, {
      was: { ...fields },
      fields,
      updatedAt: b.updatedAt,
      saving: false,
      error: null,
    });
    at.again();
  };
  return h('div', { class: 'edit-buttons' }, actionButton('Edit', 'edit', start));
}

async function saveUnit(at, unit, updatedAt) {
  const open = { unit, saving: true, error: null };
  unitSaves.set(at.id, open);
  at.again();
  open.error = await sendEdit(at, { unit }, updatedAt);
  if (!open.error) {
    await refresh(cache.get(at.id), at);
  }
  open.saving = false;
  at.again();
}

function unitControl(b, at) {
  const open = unitSaves.get(at.id);
  const current = open?.saving ? open.unit : unitInBody(b.body);
  const picker = unitPicker(pipelineUnits(at.again), current, { act: 'ticket:unit' }, (unit) => {
    void saveUnit(at, unit, b.updatedAt);
  });
  picker.querySelector('select').disabled = Boolean(open?.saving);
  const error = open?.error ? h('p', { class: 'edit-error', role: 'alert' }, open.error) : null;
  return [picker, error];
}

export const metOf = ({ brief: b }, done) => ({
  met: b.acceptance.filter((a) => done || a.done).length,
  all: b.acceptance.length,
});

export function briefRows({ brief: b }, at) {
  if (!b.editable && !b.error) {
    edits.delete(at.id);
    dropFix(at.id);
  }
  const open = edits.get(at.id);
  if (open) {
    return [warningBar(b.warnings), editor(open, at)];
  }
  const items = b.acceptance.map(({ text, done }) => {
    const met = at.done || done;
    return h('li', {}, stateMark(met ? 'done' : 'todo', met ? 'met' : 'open'), h('span', {}, text));
  });
  const fixable = b.editable && (b.warnings ?? []).length > 0;
  const here = { ...at, reread: () => reread(at) };
  return [
    warningBar(b.warnings),
    fixable ? fixButton(b, here) : null,
    ...proposalOf(b, here),
    b.error ? note(b.error) : null,
    items.length > 0 ? h('ul', { class: 'ex-accept' }, ...items) : null,
    b.body
      ? h(
          'details',
          { class: 'ex-text', open: items.length === 0 },
          h('summary', {}, 'The whole ticket'),
          h('div', { class: 'prose' }, b.body),
        )
      : null,
    b.blockedBy.length > 0 ? part('Blocked by', ticketLinks(b.blockedBy, at)) : null,
    b.blocks.length > 0 ? part('Blocks', ticketLinks(b.blocks, at)) : null,
    ...(b.editable ? unitControl(b, at) : []),
    b.editable ? editButton(b, at) : null,
  ];
}

function lineKind(line) {
  if (/^(?:diff |index |--- |\+\+\+ )/u.test(line)) {
    return 'file';
  }
  return { '+': 'add', '-': 'del', '@': 'hunk' }[line[0]] ?? null;
}

export function filesOf(text) {
  return (text ?? '')
    .split(/^(?=diff --git )/mu)
    .filter((own) => own.startsWith('diff --git '))
    .map((own) => {
      const lines = own.trimEnd().split('\n');
      const kinds = lines.map((line) => lineKind(line));
      return {
        path: / b\/(?<path>.+)$/u.exec(lines[0])?.groups.path ?? lines[0],
        added: kinds.filter((kind) => kind === 'add').length,
        removed: kinds.filter((kind) => kind === 'del').length,
        lines: lines.filter((_, i) => kinds[i] !== 'file'),
      };
    });
}

const signs = ({ added, removed }) =>
  h(
    'small',
    {},
    h('i', { class: 'ex-add' }, `+${added}`),
    ' ',
    removed ? h('i', { class: 'ex-del' }, `−${removed}`) : null,
  );

export function changeOf(file) {
  const hunks = [];
  for (const line of file.lines) {
    const at = /^@@ -(?<old>\d+)(?:,\d+)? \+(?<new>\d+)(?:,\d+)? @@/u.exec(line);
    if (at) {
      hunks.push({ old: Number(at.groups.old), new: Number(at.groups.new), lines: [] });
    } else if (hunks.length > 0 && !line.startsWith('\\')) {
      hunks.at(-1).lines.push(line);
    }
  }
  return { added: file.added, removed: file.removed, hunks };
}

function fileRow(file, { root, tree, remote }) {
  const box = h('details', {}, h('summary', { title: file.path }, h('span', {}, h('bdi', {}, file.path)), signs(file)));
  box.addEventListener(
    'toggle',
    () => {
      const lines = file.lines.map((line) => h('span', { 'data-kind': lineKind(line) }, `${line}\n`));
      box.append(h('pre', { class: 'diff', tabindex: '0' }, ...lines));
    },
    { once: true },
  );
  if (remote) {
    const open = h(
      'button',
      { type: 'button', class: 'ghost', 'data-size': 'small', 'data-act': 'change:open' },
      'Open',
    );
    open.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFileViewer(file.path, { change: changeOf(file), tab: 'changes', root, tree });
    });
    box.querySelector('summary').append(open);
  }
  return box;
}

export function changeRows({ diff }, { root = '', tree = null } = {}) {
  const remote = isRemotePage(globalThis.location);
  const files = filesOf(diff.text);
  return [
    files.length > 0
      ? h('div', { class: 'ex-files' }, ...files.map((file) => fileRow(file, { root, tree, remote })))
      : null,
    diff.cut ? note('Only the first 2000 lines show.') : null,
  ].filter(Boolean);
}

export function transcriptRows({ transcripts: list }, { root }) {
  const remote = isRemotePage(globalThis.location);
  const rounds = Map.groupBy(list, (t) => t.round);
  return Array.from(rounds, ([round, streams]) => {
    const rows = streams.map(({ role, path }) => {
      const file = h('code', {}, path.split('/').at(-1));
      const act = fileAct({ root, file: path, remote });
      if (!act.open) {
        return h('li', {}, h('b', {}, role), h('a', { href: act.href, title: path }, file));
      }
      const link = h('a', { href: '#', title: path }, file);
      link.addEventListener('click', (e) => {
        e.preventDefault();
        openFileViewer(act.open, { root });
      });
      return h('li', {}, h('b', {}, role), link);
    });
    return part(`Round ${round}`, h('ul', { class: 'streams' }, ...rows));
  });
}

export function uiCheckRows(at) {
  const body = h('div', { class: 'ui-check-body' }, note('Loading…'));
  const post = async (path, payload) => {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ n: Number(at.n), confirm: true, ...payload }),
    });
    const done = await response.json().catch(() => ({}));
    if (!response.ok) {
      globalThis.alert?.(done.error ?? 'The request failed.');
      throw new Error(done.error ?? 'The request failed.');
    }
    return done;
  };
  const actions = {
    accept: (screen) => post('/ticket/ui-check/accept', { screen }),
    waive: (screen, check, reason) => post('/ticket/ui-check/waive', { screen, check, reason }),
  };
  const show = (data) => body.replaceChildren(uiCheckTab(data, actions));
  if (uiChecks.has(at.id)) {
    show(uiChecks.get(at.id));
  } else {
    void (async () => {
      try {
        const response = await fetch(`/ticket/ui-check?${new URLSearchParams({ key: at.key, n: at.n })}`);
        const data = response.ok ? await response.json() : null;
        uiChecks.set(at.id, data);
        show(data);
      } catch (error) {
        body.replaceChildren(note(failureOf(error)));
      }
    })();
  }
  return [body];
}
