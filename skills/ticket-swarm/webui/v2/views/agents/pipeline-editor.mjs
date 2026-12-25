import { h } from '../../shell/dom.mjs';
import { hold } from '../../shell/pressed.mjs';
import { strand } from '../../shell/strand.mjs';
import { seatsOf } from '../../shell/strand-tree.mjs';
import { glyph } from './agents-marks.mjs';
import { addMenu, rolesIn, teamOf } from './agents-team.mjs';
import { addStage, editable, moveStage, unitEdit, within } from './pipeline-draft.mjs';
import { stageSettings, unitSettings } from './pipeline-fields.mjs';
import { changeList, errorPaths, unitPicker, viewOf } from './pipeline-picker.mjs';
import { baseTarget, unitTarget } from './pipeline-target.mjs';
import { profileOf } from './pipeline-units.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { commitOffer } from '../../shell/repo-acts.mjs';

const FILE = 'docs/agents/pipeline.json';
const LEAST = { seat: 120, par: 120, open: 40 };
const HINT = 'Press + to add and × to take out. A click opens the settings.';

const state = {
  el: null,
  bar: null,
  picker: null,
  changes: null,
  edit: false,
  seat: null,
  look: {},
  watch: null,
  file: null,
  aside: null,
  draft: null,
  saved: '',
  settingsKey: null,
  agents: [],
  errors: [],
  unit: null,
  selected: null,
  checking: 0,
  checked: 0,
  message: '',
  offer: null,
};

const dirty = () => JSON.stringify(state.draft) !== state.saved;
const valid = () => state.errors.length === 0 && state.checking === state.checked;

async function send(dryRun) {
  const body = JSON.stringify({ pipeline: state.draft, dryRun });
  const headers = { 'content-type': 'application/json' };
  const response = await fetch('/pipeline', { method: 'POST', headers, body });
  const answer = await response.json();
  if (!response.ok) {
    throw new Error(answer.error);
  }
  return answer;
}

const errorLine = ({ field, message }) => h('li', {}, h('code', {}, field), ` ${message}`);

function errorsOf(i) {
  const paths = errorPaths(state, i);
  return state.errors.filter((e) => paths.some((path) => within(e.field, path)));
}

const hasError = (i) => errorsOf(i).length > 0;

function pins() {
  const own = state.unit ? profileOf(state.draft, state.unit).ladder?.pin : null;
  return { ...state.draft.ladder?.pin, ...own };
}

function insertStage(kind, { at, after }) {
  if (state.unit) {
    const before = new Set(viewOf(state).stages.map((s) => s.id));
    state.draft = unitEdit(state.draft, state.unit, { op: 'addStage', kind, after });
    state.selected = viewOf(state).stages.findIndex((s) => !before.has(s.id));
  } else {
    let i = addStage(state.draft, kind);
    for (; i > at; i--) {
      moveStage(state.draft, i, -1);
    }
    state.selected = i;
  }
  drawSettings();
  void check();
}

function targetOf(i) {
  const editing = editingNow();
  return state.unit ? unitTarget(viewOf(state).stages[i], editing) : baseTarget(i, editing);
}

function change(i, edit) {
  edit(targetOf(i));
  drawSettings();
  void check();
}

const showAgent = (k) =>
  state.aside.querySelectorAll('.pipe-agents > fieldset')[k]?.scrollIntoView?.({ block: 'nearest' });

const EDIT = {
  take: (i, k) => {
    state.selected = null;
    change(i, (target) => (k === null ? target.removeStage() : target.removeAgent(k)));
  },
  beside: (i) => {
    state.selected = i;
    change(i, (target) => target.addAgent());
    const { id, agents } = viewOf(state).stages[i];
    state.seat = `${id}:${agents.at(-1).role}`;
    showAgent(agents.length - 1);
    drawFlow();
  },
  between: (el, place) => addMenu(el, (kind) => insertStage(kind, place)),
};

function pickSeat(own) {
  if (!state.edit && own.entry !== null) {
    state.look.open?.(own.entry);
    return;
  }
  const again = state.selected === own.stage && state.seat === own.id;
  state.seat = own.id;
  select(again ? null : own.stage);
  showAgent(own.k ?? -1);
}

function seatOn(seats) {
  const { selected, seat, look } = state;
  if (selected === null) {
    return seats.find((own) => look.agent && own.entry === look.agent)?.id ?? null;
  }
  const mine = seats.filter((own) => own.stage === selected);
  return (mine.find((own) => own.id === seat) ?? mine[0])?.id ?? null;
}

export function drawFlow() {
  const place = state.el.querySelector('.pipe-flow');
  if (!state.draft) {
    place.replaceChildren();
    return;
  }
  if (!(place.clientWidth > 0)) {
    return;
  }
  const { tree, backs } = teamOf(viewOf(state), {
    ...state.look,
    pin: pins(),
    back: state.draft.back,
    softFails: state.draft.ladder?.softFailsPerTier,
    invalid: hasError,
    edit: state.edit ? EDIT : null,
  });
  const least = tree.kids.reduce((sum, kid) => sum + LEAST[kid.kind], 0);
  const el = strand(tree, {
    id: 'team',
    size: 'l',
    w: Math.max(least, place.clientWidth),
    h: place.clientHeight,
    backs,
    pick: pickSeat,
    selected: seatOn(seatsOf(tree)),
  });
  if (el.parentElement !== place) {
    place.replaceChildren(el);
  }
}

function markFields() {
  const box = state.aside?.querySelector(':scope > .pipe-settings');
  if (!box) {
    return;
  }
  const controls = [...box.querySelectorAll('[data-field]')];
  for (const control of controls) {
    const own = state.errors.filter((e) => {
      const hits = controls.filter((c) => within(e.field, c.dataset.field));
      return hits.toSorted((a, b) => b.dataset.field.length - a.dataset.field.length)[0] === control;
    });
    control.toggleAttribute('data-invalid', own.length > 0);
    control.title = own.map((e) => e.message).join('; ');
    control.querySelector('input, select, textarea')?.setAttribute('aria-invalid', String(own.length > 0));
  }
  const mine = errorsOf(state.selected);
  box.querySelector('.pipe-errors').replaceChildren(...mine.map((e) => errorLine(e)));
}

function statusText() {
  if (state.errors.length > 0) {
    return `The pipeline is invalid: ${state.errors.length} to fix.`;
  }
  if (dirty()) {
    return valid() ? 'Changes not saved.' : 'Checking…';
  }
  return state.message || (state.edit ? HINT : '');
}

function refresh() {
  drawUnits();
  drawFlow();
  markFields();
  drawBar(statusText());
  state.bar.querySelector('.pipe-file').textContent = state.file ? FILE : 'no file: this is the default';
  state.watch?.();
}

function drawBar(text) {
  const { bar } = state;
  const changed = Boolean(state.draft) && dirty();
  bar.hidden = !text && !changed && state.errors.length === 0;
  bar.toggleAttribute('data-bad', state.errors.length > 0);
  bar.querySelector('.pipe-status').textContent = text;
  bar.querySelector('.pipe-all-errors').replaceChildren(...state.errors.map((e) => errorLine(e)));
  bar.querySelector('.pipe-save').disabled = !changed || !valid();
  bar.querySelector('.pipe-discard').disabled = !changed;
  bar.querySelector('.pipe-offer').replaceChildren(...(state.offer && !changed ? [state.offer] : []));
}

async function check() {
  const own = ++state.checking;
  refresh();
  let errors;
  try {
    ({ errors } = await send(true));
  } catch (error) {
    errors = [{ field: '(server)', message: failureOf(error) }];
  }
  if (own === state.checking) {
    state.checked = own;
    state.errors = errors;
    refresh();
  }
}

function editingNow() {
  return {
    get draft() {
      return state.draft;
    },
    unit: state.unit,
    apply: (draft) => {
      state.draft = draft;
    },
    agents: state.agents,
    changed: () => void check(),
    redraw: () => {
      drawSettings();
      void check();
    },
    select: (i) => {
      state.selected = i;
      drawSettings();
      void check();
    },
  };
}

function drawSettings() {
  const { aside, selected } = state;
  const stages = state.draft ? viewOf(state).stages : [];
  if (!(selected === 'unit' ? state.unit : stages[selected])) {
    state.selected = null;
    if (aside.querySelector(':scope > .pipe-settings')) {
      aside.replaceChildren();
      aside.hidden = true;
    }
    state.settingsKey = null;
    return;
  }
  const editing = editingNow();
  const parts = selected === 'unit' ? unitSettings(editing) : stageSettings(selected, editing);
  const panel = h('div', { class: 'pipe-settings', tabindex: '-1' }, ...parts);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      closeSettings();
    }
  });
  aside.replaceChildren(panel);
  aside.hidden = false;
  const key = `${state.unit ?? ''}/${selected}`;
  if (state.settingsKey !== key) {
    state.settingsKey = key;
    panel.focus?.({ preventScroll: true });
  }
}

function pick(name) {
  state.unit = name;
  state.selected = null;
  drawSettings();
  refresh();
}

function drawUnits() {
  const actions = {
    pick,
    settings: () => select('unit'),
    changed: (draft) => {
      state.draft = draft;
      drawSettings();
      void check();
    },
    create: (draft, name) => {
      state.draft = draft;
      pick(name);
      select('unit');
      void check();
    },
  };
  const { picker } = state;
  const focused = picker.contains(document.activeElement) ? document.activeElement.dataset.item : null;
  picker.replaceChildren(...unitPicker(state, actions));
  if (focused) {
    [...picker.querySelectorAll('button')].find((b) => b.dataset.item === focused)?.focus({ preventScroll: true });
  }
  const changes = state.edit ? changeList(state, actions) : [];
  state.changes.hidden = changes.length === 0;
  state.changes.querySelector('.pipe-changes').replaceChildren(...changes);
}

function select(i) {
  state.selected = i;
  drawSettings();
  refresh();
}

async function write() {
  try {
    const { errors } = await hold(send(false));
    state.errors = errors;
    if (errors.length === 0) {
      state.saved = JSON.stringify(state.draft);
      state.file = true;
      state.message = `Saved to ${FILE}. The file is not committed.`;
      state.offer = commitOffer([FILE]);
    }
  } catch (error) {
    state.errors = [{ field: '(server)', message: failureOf(error) }];
  }
  refresh();
}

async function save() {
  let answer;
  try {
    answer = await hold(send(true));
  } catch (error) {
    answer = { errors: [{ field: '(server)', message: failureOf(error) }] };
  }
  if (answer.errors.length > 0) {
    state.errors = answer.errors;
    refresh();
    return;
  }
  const diff = h('pre', { class: 'fix-file pipe-diff' }, answer.diff || 'No line of the file changes.');
  ask('Save the pipeline?', [diff], { label: 'Save file', submit: () => void write() });
}

async function load() {
  let answer;
  try {
    const response = await fetch('/pipeline');
    answer = await response.json();
  } catch (error) {
    answer = { error: failureOf(error) };
  }
  if (answer.error || !editable(answer.pipeline)) {
    const why = answer.error ?? 'The editor cannot read this pipeline: edit the file by hand.';
    state.draft = null;
    state.errors = answer.errors ?? [];
    drawFlow();
    drawBar(why);
    state.watch?.();
    return;
  }
  state.draft = answer.pipeline;
  if (!Object.hasOwn(answer.pipeline.profiles ?? {}, state.unit)) {
    state.unit = null;
  }
  state.saved = JSON.stringify(answer.pipeline);
  state.agents = answer.agents;
  state.errors = answer.errors;
  state.checked = state.checking;
  state.file = Boolean(answer.file);
  state.message = '';
  state.offer = state.file
    ? commitOffer([FILE], {
        onShown: () => {
          state.message ||= `${FILE} is not committed.`;
          refresh();
        },
      })
    : null;
  refresh();
}

export async function reloadAgents() {
  try {
    const response = await fetch('/pipeline');
    const { agents } = await response.json();
    if (agents && state.draft) {
      state.agents = agents;
      drawSettings();
      refresh();
    }
  } catch (error) {
    console.warn(error);
  }
}

function discard() {
  state.selected = null;
  drawSettings();
  void load();
}

function act(name, text, { click, mark = null, disabled = false, accent = false }) {
  const el = h(
    'button',
    { type: 'button', class: `pipe-${name}${accent ? ' primary' : ''}`, 'data-size': 'small', disabled },
    mark ? glyph(mark) : null,
    text,
  );
  el.dataset.act = name;
  el.addEventListener('click', click);
  return el;
}

function buildBar() {
  return h(
    'div',
    { class: 'pipe-bar kit-float', hidden: true },
    h(
      'div',
      { class: 'pipe-tools' },
      h('p', { class: 'pipe-status', role: 'status' }),
      h('code', { class: 'pipe-file' }),
      act('discard', 'Discard', { click: discard, disabled: true }),
      act('save', 'Save…', { click: () => void save(), disabled: true, accent: true }),
    ),
    h('ul', { class: 'pipe-all-errors pipe-errors' }),
    h('div', { class: 'pipe-offer' }),
  );
}

function build() {
  const flow = h('div', { class: 'pipe-flow' });
  new ResizeObserver(() => drawFlow()).observe(flow);
  Object.assign(state, {
    el: h('div', { class: 'ag-team', 'aria-label': 'Pipeline' }, flow),
    bar: buildBar(),
    picker: h('span', { class: 'pipe-picker' }),
    changes: h(
      'section',
      { class: 'ag-card ag-changes kit-float', hidden: true },
      h('h2', {}, 'Changes'),
      h('ul', { class: 'pipe-changes', 'aria-label': 'Changes of the unit' }),
    ),
  });
}

export function pipelineEditor(aside, fresh, look = {}) {
  state.aside = aside;
  if (!state.el) {
    build();
  }
  state.look = look;
  if (fresh && !(state.draft && dirty())) {
    state.selected = null;
    void load();
  }
  return { team: state.el, picker: state.picker, changes: state.changes, bar: state.bar };
}

export function editTeam(on, { keep = false } = {}) {
  if (state.edit === on) {
    return;
  }
  state.edit = on;
  state.selected = null;
  drawSettings();
  refresh();
  if (!on && !keep && dirty() && valid()) {
    void save();
  }
}

export const teamRoles = () => (state.draft ? rolesIn(viewOf(state)) : new Set());

export const pipelineState = () => ({
  draft: state.draft,
  unit: state.unit,
  selected: state.selected,
  edit: state.edit,
  agents: state.agents,
  errors: state.errors,
  dirty: Boolean(state.draft) && dirty(),
});

export function savePipeline() {
  void save();
}

export function discardPipeline() {
  discard();
}

export function watchPipeline(watch) {
  state.watch = watch;
}

export function pickUnit(name) {
  if (state.draft) {
    pick(Object.hasOwn(state.draft.profiles ?? {}, name) ? name : null);
  }
}

export function closeSettings() {
  if (state.selected !== null) {
    state.selected = null;
    drawSettings();
    drawFlow();
  }
}

export function draftChanged() {
  if (state.draft) {
    void check();
  }
}

export async function reloadPipeline() {
  state.selected = null;
  drawSettings();
  await load();
}
