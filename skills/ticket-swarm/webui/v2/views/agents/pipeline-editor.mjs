// The pipeline editor of the Agents view: the Pipeline card with the flow of the draft, the settings of the selected
// stage in the inspector, and the save bar with its diff. With a unit picked, the flow shows that unit and each
// change is its diff. The server checks each change. `docs/PIPELINE.md` 3.4; the styles are in `pipeline.css`. The
// import has no DOM access.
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

/**
 * `saved` is the text of the pipeline on disk, `draft` the edited one; `checking` holds the number of the last
 * check, until its answer comes. `bar` is the save bar, `look` what the view gives for the flow, `watch` the
 * function of the view that follows each change, `file` the path of the pipeline file.
 */
/** The path of the pipeline file in a repo. */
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

/** The answer of `POST /pipeline` for the draft. Throws with the reason of a refusal. */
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

/** The errors of the stage `i` of the view, or of the whole unit. */
function errorsOf(i) {
  const paths = errorPaths(state, i);
  return state.errors.filter((e) => paths.some((path) => within(e.field, path)));
}

const hasError = (i) => errorsOf(i).length > 0;

/** The model of each pinned role, as the picked unit has it. */
function pins() {
  const own = state.unit ? profileOf(state.draft, state.unit).ladder?.pin : null;
  return { ...state.draft.ladder?.pin, ...own };
}

/** Adds a stage of `kind` at the insert point: at the place `at` of the view, after the stage `after`. */
function insertStage(kind, { at, after }) {
  if (state.unit) {
    const before = new Set(viewOf(state).stages.map((s) => s.id));
    state.draft = unitEdit(state.draft, state.unit, { op: 'addStage', kind, after });
    state.selected = viewOf(state).stages.findIndex((s) => !before.has(s.id));
  } else {
    // A new stage goes before the land: it moves from there to its place.
    let i = addStage(state.draft, kind);
    for (; i > at; i--) {
      moveStage(state.draft, i, -1);
    }
    state.selected = i;
  }
  drawSettings();
  void check();
}

/** Draws the flow of the view; a click on a stage selects it. */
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

/** The line above the flow: the Provider of a run, and the one that goes on at a usage limit. */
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

/** Marks each control of the inspector that has an error, and lists the errors of its stage. */
function markFields() {
  const box = state.aside?.querySelector(':scope > .pipe-settings');
  if (!box) {
    return;
  }
  const controls = [...box.querySelectorAll('[data-field]')];
  for (const control of controls) {
    // The most exact control takes the mark, not each box around it.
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

/** The parts that follow each check: the flow, the marks, the errors and the buttons. */
function refresh() {
  drawUnits();
  drawFlow();
  markFields();
  drawBar(statusText());
  state.el.querySelector('.pipe-file').textContent = state.file ? FILE : 'no file: this is the default';
  state.watch?.();
}

/** The save bar: it shows while there is a text, a change or an error. */
function drawBar(text) {
  const { bar } = state;
  const changed = Boolean(state.draft) && dirty();
  bar.hidden = !text && !changed && state.errors.length === 0;
  bar.querySelector('.pipe-status').textContent = text;
  bar.querySelector('.pipe-all-errors').replaceChildren(...state.errors.map((e) => errorLine(e)));
  bar.querySelector('.pipe-save').disabled = !changed || !valid();
  bar.querySelector('.pipe-discard').disabled = !changed;
}

/** Checks the draft; only the answer of the last check counts. */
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

/** Shows the settings of the selected stage or unit in the inspector, or closes them. */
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
  // Esc closes the panel, which on a phone covers the flow; a list that is open takes the key first.
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      closeSettings();
    }
  });
  aside.replaceChildren(panel);
  aside.hidden = false;
  // A new stage takes the focus, so Esc works at once; a redraw of the same stage keeps the focus where it is.
  const key = `${state.unit ?? ''}/${selected}`;
  if (state.settingsKey !== key) {
    state.settingsKey = key;
    panel.focus?.({ preventScroll: true });
  }
}

/** Shows the unit `name`, or the default with none. */
function pick(name) {
  state.unit = name;
  state.selected = null;
  drawSettings();
  refresh();
}

/** The picker above the flow, and the list of what the picked unit changes. */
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

/** Writes the draft, after the owner saw the diff. */
async function write() {
  try {
    const { errors } = await hold(send(false));
    state.errors = errors;
    if (errors.length === 0) {
      state.saved = JSON.stringify(state.draft);
      // The file exists now: the header says so too.
      state.file = true;
      state.message = `Saved to ${FILE}. The file is not committed.`;
    }
  } catch (error) {
    state.errors = [{ field: '(server)', message: failureOf(error) }];
  }
  refresh();
}

/** Shows the diff of the file; its button saves. The Save button is busy until the diff comes. */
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

/** Reads the pipeline of the repo and makes it the draft. */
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

/** Reads the agent definitions again, after a new one: the draft stays. */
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

/** Adds a stage to the draft, or to the unit. Returns its place in the view. */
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

/** A small button of the card or of the bar, with an icon when `mark` names one. */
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

/** What of `look` the flow and its line show. */
const lookKey = ({ live, models, provider, backup }) =>
  JSON.stringify([live, models?.map((m) => m.label), provider?.id, backup?.id]);

/**
 * The Pipeline card; it stays between two draws of the view. `aside` is the inspector. A `fresh` view reads the
 * file again, when no change waits. `look` is `{ live, models, provider, backup, ask(unit) }`: the agents at work
 * by role, the models and the Provider of a run, the Provider that goes on at a usage limit, and what the
 * **Ask an agent…** button does.
 */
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

/** The save bar of the editor: the state of the draft, Discard and Save. */
export const pipelineBar = () => state.bar;

/** What the view reads of the editor: the draft with its errors, the picked unit and the selected stage. */
export const pipelineState = () => ({
  draft: state.draft,
  unit: state.unit,
  selected: state.selected,
  agents: state.agents,
  errors: state.errors,
  dirty: Boolean(state.draft) && dirty(),
});

/** Shows the diff of the draft; its button writes the file. */
export function savePipeline() {
  void save();
}

/** Drops the changes of the draft: reads the file again. */
export function discardPipeline() {
  discard();
}

/** `watch` runs after each change of the draft, of the picked unit and of the selected stage. */
export function watchPipeline(watch) {
  state.watch = watch;
}

/** Shows the unit `name` in the flow, or the default with none. */
export function pickUnit(name) {
  if (state.draft) {
    pick(Object.hasOwn(state.draft.profiles ?? {}, name) ? name : null);
  }
}

/** Closes the settings of a stage: the inspector shows something else. */
export function closeSettings() {
  if (state.selected !== null) {
    state.selected = null;
    drawSettings();
    drawFlow();
  }
}

/** Something else changed the draft object: checks it and draws the editor again. */
export function draftChanged() {
  if (state.draft) {
    void check();
  }
}

/** Reads the file again after something else wrote it: the draft is gone. */
export async function reloadPipeline() {
  state.selected = null;
  drawSettings();
  await load();
}
