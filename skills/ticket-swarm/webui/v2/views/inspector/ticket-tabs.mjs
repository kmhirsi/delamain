// The tabs of the inspector: Timeline, Brief, Diff, Transcripts and the Orchestrator feed of the feature. Brief,
// Diff and Transcripts come from `GET /ticket`.
// SPEC section 5.3. The Brief tab also edits a ticket that has not started (`POST /ticket/edit`) and fixes its warnings.
import { codeLink } from './branches.mjs';
import { h } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';
import { actionButton, dropFix, fixButton, proposalOf, sendEdit } from './ticket-fix.mjs';
import { pipelineUnits, unitInBody, unitPicker } from '../plan/plan-ticket.mjs';
import { TICKET_MODELS } from '../../../../runner/ladder/rubric.mjs';
import { tierTitle } from '../../../../runner/interface-ladder.mjs';
import { timeline } from './timeline.mjs';
import { uiCheckTab } from './ui-check-tab.mjs';
import { failureOf } from '../../shell/failure.mjs';

const TABS = ['Timeline', 'Brief', 'Diff', 'Transcripts'];
const UI_TAB = 'UI check';
/** The UI check of each ticket: the last round read by `GET /ticket/ui-check`; `null` before the first. */
const uiChecks = new Map();
/** The detail of each ticket: `{ stamp, data, draw }`; `data` is null while the first read runs. */
const cache = new Map();
/** The open edit of each ticket: `{ was, fields, updatedAt, saving, error }`. */
const edits = new Map();
/** The save of the unit of each ticket: `{ unit, saving, error }`. */
const unitSaves = new Map();
let chosen = 'Timeline';

/** The tab the inspector shows. */
export const chosenTab = () => chosen;

/** What the detail of each ticket says of the UI check tab: `{ mockup, failed }`. */
const uiTabs = new Map();
/** The stamp at which the detail of each ticket was last read for the tab bar. */
const probed = new Map();

/** What the detail of ticket `n` of run `key` says of the UI check tab, `{ mockup, failed }`; undefined before it is read. */
export const uiTabOf = (key, n) => uiTabs.get(`${key}/${n}`);

async function read({ key, n }) {
  try {
    const response = await fetch(`/ticket?${new URLSearchParams({ key, n })}`);
    const data = await response.json();
    return response.ok ? data : { error: data.error };
  } catch (error) {
    return { error: failureOf(error) };
  }
}

async function refresh(entry, ticket) {
  entry.data = await read(ticket);
  if (entry.data?.uiTab) {
    uiTabs.set(`${ticket.key}/${ticket.n}`, entry.data.uiTab);
  }
  entry.draw(entry.data);
}

/**
 * Reads the detail of ticket `n` for the tab bar alone when `stamp` is new: the tab bar needs the `Mockup:` line and the
 * failed checks before a tab that reads the detail is open. The tab draws the tab bar again when they changed.
 */
function probe({ id, key, n, stamp }, redraw) {
  if (probed.get(id) === stamp) {
    return;
  }
  probed.set(id, stamp);
  const before = uiTabs.get(id);
  void read({ key, n }).then((data) => {
    const now = data?.uiTab;
    // A read of the detail in the meantime is newer.
    if (now && uiTabs.get(id) === before && JSON.stringify(now) !== JSON.stringify(before)) {
      uiTabs.set(id, now);
      redraw();
    }
  });
}

/** Calls `draw` with the detail of the ticket: what was read before, and again when its `stamp` changed. */
function withDetail({ key, n, stamp }, draw) {
  const id = `${key}/${n}`;
  const entry = cache.get(id) ?? { data: null, stamp: null };
  cache.set(id, entry);
  entry.draw = draw;
  draw(entry.data);
  if (entry.stamp !== stamp) {
    entry.stamp = stamp;
    void refresh(entry, { key, n });
  }
}

const note = (text) => h('p', { class: 'muted' }, text);
const part = (title, ...kids) => h('section', {}, h('h3', {}, title), ...kids);
const prose = (text, none) => (text ? h('div', { class: 'prose' }, text) : note(none));

function ticketLinks(numbers, { feature }) {
  if (numbers.length === 0) {
    return note('None');
  }
  const links = numbers.map((n) => h('a', { href: `#feature/${feature}?sel=${n}` }, `#${n}`));
  return h('p', { class: 'links' }, ...links);
}

const fieldsOf = (b) => ({
  title: b.title ?? '',
  body: (b.body ?? '').replaceAll('\r\n', '\n'),
  model: tierTitle(b.model) ?? b.model ?? '',
  blockedBy: b.blockedBy.join(', '),
});

/** The numbers of a text such as `#3, 4`; null when a part is no ticket number. */
function numbersOf(text) {
  const parts = text.split(/[\s,]+/u).filter(Boolean);
  const numbers = parts.map((p) => Number(p.replace(/^#/u, '')));
  return numbers.every((n) => Number.isInteger(n) && n > 0) ? numbers : null;
}

/** The fields of an edit that differ from what was read. */
function changesOf({ was, fields }) {
  const changed = Object.keys(fields).filter((name) => fields[name] !== was[name]);
  const value = (name) => (name === 'blockedBy' ? numbersOf(fields[name]) : fields[name]);
  return Object.fromEntries(changed.map((name) => [name, value(name)]));
}

/** Reads the ticket again. */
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

/** A labelled control that keeps its value in `open.fields`. */
function field(open, name, label, control) {
  control.value = open.fields[name];
  control.dataset.act = `ticket:field-${name}`;
  control.addEventListener('input', () => {
    open.fields[name] = control.value;
  });
  return h('label', {}, h('span', {}, label), control);
}

/** The edit mode of the Brief tab, with the fields of the draft editor. */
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

/** Saves the unit at once; the choice shows until the ticket is read again. */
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

/** The unit select of a ticket that may be edited, with why a save was refused. */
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

function brief({ brief: b }, at) {
  if (!b.editable && !b.error) {
    edits.delete(at.id);
    dropFix(at.id);
  }
  const open = edits.get(at.id);
  if (open) {
    return [warningBar(b.warnings), editor(open, at)];
  }
  const items = b.acceptance.map(({ text, done }) =>
    h(
      'li',
      { 'data-done': String(done) },
      h('span', { role: 'img', 'aria-label': done ? 'met' : 'open' }, done ? '✓' : '○'),
      h('span', {}, text),
    ),
  );
  const fixable = b.editable && (b.warnings ?? []).length > 0;
  const here = { ...at, reread: () => reread(at) };
  return [
    warningBar(b.warnings),
    fixable ? fixButton(b, here) : null,
    ...proposalOf(b, here),
    b.editable ? editButton(b, at) : null,
    ...(b.editable ? unitControl(b, at) : []),
    b.error ? note(b.error) : null,
    part('Ticket', prose(b.body, 'No text.')),
    part('Acceptance', items.length > 0 ? h('ul', { class: 'accept' }, ...items) : note('None')),
    part('Where to test', prose(b.seam, 'None')),
    part('Blocked by', ticketLinks(b.blockedBy, at)),
    part('Blocks', ticketLinks(b.blocks, at)),
  ];
}

function lineKind(line) {
  if (/^(?:diff |index |--- |\+\+\+ )/u.test(line)) {
    return 'file';
  }
  return { '+': 'add', '-': 'del', '@': 'hunk' }[line[0]] ?? null;
}

function diff({ diff: d }) {
  if (!d.text) {
    return [note('No diff: the ticket has no integration branch and no commit.')];
  }
  const lines = d.text.split('\n').map((line) => h('span', { 'data-kind': lineKind(line) }, `${line}\n`));
  const cut = d.cut
    ? h('p', { class: 'banner cut-note', 'data-size': 'line' }, 'The diff is cut: only the first 2000 lines show.')
    : null;
  return [cut, h('pre', { class: 'diff', tabindex: '0' }, ...lines)];
}

function transcripts({ transcripts: list }, { root }) {
  if (list.length === 0) {
    return [note('No transcript.')];
  }
  const rounds = Map.groupBy(list, (t) => t.round);
  return Array.from(rounds, ([round, streams]) => {
    const rows = streams.map(({ role, path }) => {
      const file = h('code', {}, path.split('/').at(-1));
      return h('li', {}, h('b', {}, role), h('a', { href: codeLink(root, path), title: path }, file));
    });
    return part(`Round ${round}`, h('ul', { class: 'streams' }, ...rows));
  });
}

/** The UI check tab: read on first draw, then kept. */
function uiCheck(_detail, at) {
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

const DRAW = { Brief: brief, Diff: diff, Transcripts: transcripts, [UI_TAB]: uiCheck };

/** Picks the tab that the next inspector shows. */
export const chooseTab = (name) => {
  chosen = name;
};

/** The tab bar; the last tab is the feed of the orchestrator of parent `feature`. */
function tabBar(redraw, feature, ui) {
  const names = ui?.mockup ? [...TABS, UI_TAB] : TABS;
  const tabs = [...names.map((name) => [name, name]), ['Orchestrator', `Orchestrator #${feature}`]];
  const buttons = tabs.map(([name, text]) => {
    const props = {
      type: 'button',
      role: 'tab',
      'data-act': `tab:${name}`,
      'aria-selected': String(name === chosen),
    };
    const button = h('button', props, text);
    if (name === UI_TAB && ui.failed > 0) {
      button.replaceChildren(
        name,
        ' ',
        h('span', { class: 'badge', 'data-tone': 'red', 'data-badge': 'ui-check' }, String(ui.failed)),
      );
    }
    button.addEventListener('click', () => {
      chosen = name;
      redraw();
    });
    return button;
  });
  return h('div', { class: 'tabs', role: 'tablist' }, ...buttons);
}

/** The content of the body for what was read of the ticket. */
function content(data, at) {
  if (!data) {
    return [note('Loading…')];
  }
  return data.error ? [note(data.error)] : DRAW[chosen](data, at).filter(Boolean);
}

/**
 * The tab bar and the body of the chosen tab. `at` holds the run `key`, the `live` agents, the `pipeline` of the
 * ticket, the repo `root`, the parent number (`feature`), `redraw` and `orch`, which gives the feed element.
 */
export function ticketTabs(ticket, at) {
  const id = `${at.key}/${ticket.n}`;
  const stamp = JSON.stringify([ticket.phase, ticket.step, ticket.round, ticket.commit, at.live.length]);
  const ui = uiTabs.get(id);
  if (chosen === UI_TAB && ui && !ui.mockup) {
    chosen = 'Timeline';
  }
  const bar = tabBar(at.redraw, at.feature, ui);
  if (chosen === 'Orchestrator' || chosen === 'Timeline') {
    // The tab bar needs the detail (the `Mockup:` line and the failed checks) before a tab that reads it is open.
    probe({ id, key: at.key, n: ticket.n, stamp }, at.redraw);
    return [bar, chosen === 'Orchestrator' ? at.orch() : timeline(ticket, at.live, at.pipeline, at.models, at.post)];
  }
  probed.set(id, stamp);
  const body = h('div', { class: 'tab-body', 'data-tab-body': chosen });
  const again = () => {
    const entry = cache.get(id);
    entry.draw(entry.data);
  };
  const here = { ...at, id, n: ticket.n, again };
  withDetail({ key: at.key, n: ticket.n, stamp }, (data) => {
    // A later tab has its own body.
    if (body.dataset.tabBody === chosen) {
      if (chosen === UI_TAB) {
        uiChecks.delete(id);
      }
      body.replaceChildren(...content(data, here));
      // The read can change the tab bar.
      if (JSON.stringify(uiTabs.get(id)) !== JSON.stringify(ui)) {
        at.redraw();
      }
    }
  });
  return [bar, body];
}
