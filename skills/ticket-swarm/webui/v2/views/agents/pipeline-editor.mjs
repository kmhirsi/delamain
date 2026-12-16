import { h } from '../../shell/dom.mjs';
import { hold } from '../../shell/pressed.mjs';
import { glyph, plogo } from './agents-marks.mjs';
import { addStage, editable, moveStage, unitEdit, within } from './pipeline-draft.mjs';
import { stageSettings, unitSettings } from './pipeline-fields.mjs';
import { fitFlow, pipeFlow } from './pipeline-flow.mjs';
import { changeList, errorPaths, unitPicker, viewOf } from './pipeline-picker.mjs';
import { profileOf } from './pipeline-units.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { failureOf } from '../../shell/failure.mjs';

const FILE = 'docs/agents/pipeline.json';

const state = {
  el: null,
  bar: null,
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

function drawFlow() {
  const place = state.el.querySelector('.pipe-flow');
  if (!state.draft) {
    place.replaceChildren();
    return;
  }
  const focus = [...place.querySelectorAll('.stage')].indexOf(document.activeElement);
  const { live, models } = state.look;
  const flow = pipeFlow(
    { ...viewOf(state), base: state.draft.stages },
    {
      selected: state.selected,
      invalid: hasError,
      select,
      add: insertStage,
      live,
      models,
      pin: pins(),
      back: state.draft.back,
      softFails: state.draft.ladder?.softFailsPerTier,
    },
  );
  place.replaceChildren(flow);
  fitFlow(flow, place);
  place.querySelectorAll('.stage')[focus]?.focus({ preventScroll: true });
}

const named = (p) => [plogo(p), h('b', {}, p.displayName)];

function drawMeta() {
  const { provider, backup } = state.look;
  state.el
    .querySelector('.pflow-meta')
    .replaceChildren(
      ...(provider ? ['Runs on', ...named(provider)] : []),
      ...(provider && backup ? [h('span', {}, '· at a usage limit it goes on with'), ...named(backup)] : []),
      h('span', { class: 'grow' }),
      h('span', {}, 'Select a stage to change it'),
    );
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
  return state.message;
}

function refresh() {
  drawUnits();
  drawFlow();
  markFields();
  drawBar(statusText());
  state.el.querySelector('.pipe-file').textContent = state.file ? FILE : 'no file: this is the default';
  state.watch?.();
}

function drawBar(text) {
  const { bar } = state;
  const changed = Boolean(state.draft) && dirty();
  bar.hidden = !text && !changed && state.errors.length === 0;
  bar.querySelector('.pipe-status').textContent = text;
  bar.querySelector('.pipe-all-errors').replaceChildren(...state.errors.map((e) => errorLine(e)));
  bar.querySelector('.pipe-save').disabled = !changed || !valid();
  bar.querySelector('.pipe-discard').disabled = !changed;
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
  const editing = {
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
  const picker = state.el.querySelector('.pipe-picker');
  const focused = picker.contains(document.activeElement) ? document.activeElement.dataset.item : null;
  picker.replaceChildren(...unitPicker(state, actions));
  if (focused) {
    [...picker.querySelectorAll('button')].find((b) => b.dataset.item === focused)?.focus({ preventScroll: true });
  }
  state.el.querySelector('.pipe-changes').replaceChildren(...changeList(state, actions));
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

function addedStage(kind) {
  if (!state.unit) {
    return addStage(state.draft, kind);
  }
  const before = new Set(viewOf(state).stages.map((s) => s.id));
  state.draft = unitEdit(state.draft, state.unit, { op: 'addStage', kind });
  return viewOf(state).stages.findIndex((s) => !before.has(s.id));
}

function add(kind) {
  if (state.draft) {
    state.selected = addedStage(kind);
    drawSettings();
    void check();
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
    { class: 'pipe-bar', hidden: true },
    h(
      'div',
      { class: 'pipe-tools' },
      h('p', { class: 'pipe-status', role: 'status' }),
      act('discard', 'Discard', { click: discard, disabled: true }),
      act('save', 'Save…', { click: () => void save(), disabled: true, accent: true }),
    ),
    h('ul', { class: 'pipe-all-errors pipe-errors' }),
  );
}

function build() {
  const flow = h('div', { class: 'pipe-flow' });
  new ResizeObserver(() => fitFlow(flow.querySelector('.pflow'), flow)).observe(flow);
  return h(
    'section',
    { class: 'card pipe-editor' },
    h(
      'header',
      {},
      h('h2', {}, 'Pipeline'),
      h('span', { class: 'pipe-picker' }),
      h('span', { class: 'grow' }),
      h('span', { class: 'mono muted plain pipe-file' }),
      act('add-gates', 'Add gates stage', { click: () => add('gates'), mark: 'plus' }),
      act('add-review', 'Add review stage', { click: () => add('review'), mark: 'plus' }),
      act('ask', 'Ask an agent…', { click: () => state.look.ask?.(state.unit), mark: 'spark' }),
    ),
    h('div', { class: 'pflow-box' }, h('div', { class: 'pflow-meta' }), flow),
    h('ul', { class: 'pipe-changes', 'aria-label': 'Changes of the unit' }),
  );
}

const lookKey = ({ live, models, provider, backup }) =>
  JSON.stringify([live, models?.map((m) => m.label), provider?.id, backup?.id]);

export function pipelineEditor(aside, fresh, look = {}) {
  state.aside = aside;
  if (!state.el) {
    state.bar = buildBar();
    state.el = build();
  }
  const changed = lookKey(look) !== lookKey(state.look);
  state.look = look;
  if (changed) {
    drawMeta();
    drawFlow();
  }
  if (fresh && !(state.draft && dirty())) {
    state.selected = null;
    void load();
  }
  return state.el;
}

export const pipelineBar = () => state.bar;

export const pipelineState = () => ({
  draft: state.draft,
  unit: state.unit,
  selected: state.selected,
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
