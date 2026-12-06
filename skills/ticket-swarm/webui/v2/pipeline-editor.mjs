// The pipeline editor of the Agents view: the round flow of the draft, the settings of the selected stage in the
// inspector, and the save with its diff. With a unit picked, the flow shows that unit and each change is its diff.
// The server checks each change. `docs/PIPELINE.md` 3.4; the styles are in `pipeline.css`. The import has no DOM
// access.
import { h } from './dom.mjs';
import { roundFlow } from './flow.mjs';
import { addStage, editable, flowPipeline, unitEdit, within } from './pipeline-draft.mjs';
import { button, stageSettings, unitSettings } from './pipeline-fields.mjs';
import { changeList, errorPaths, unitPicker, viewOf } from './pipeline-picker.mjs';
import { checkStages } from './stages.mjs';
import { ask } from './ticket-actions.mjs';

/** The ticket the round flow shows: a FAIL of the review, then a PASS. */
const EXAMPLE = {
  state: 'done',
  history: [
    { round: 1, verdict: 'fail', stage: 'review', findings: [{ role: 'coder' }, { role: 'tester' }] },
    { round: 2, verdict: 'pass', agents: [{ role: 'coder' }, { role: 'tester' }] },
  ],
};

/**
 * `saved` is the text of the pipeline on disk, `draft` the edited one; `checking` holds the number of the last
 * check, until its answer comes.
 */
const state = {
  el: null,
  aside: null,
  draft: null,
  saved: '',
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

/** The stage of each node of the flow, as its place in the stages of the view. */
function nodeStages(stages) {
  const place = (kind) => stages.findIndex((s) => s.kind === kind);
  const workers = flowPipeline({ stages }).workers.map(() => place('work'));
  return [...workers, ...checkStages({ stages }).map((s) => stages.indexOf(s)), place('land')];
}

/** The errors of the stage `i` of the view, or of the whole unit. */
function errorsOf(i) {
  const paths = errorPaths(state, i);
  return state.errors.filter((e) => paths.some((path) => within(e.field, path)));
}

const hasError = (i) => errorsOf(i).length > 0;

/** What the unit does to the node of the stage `stage`: `added`, `dropped`, `agents` (it adds some) or null. */
function markOf(node, stage, marks) {
  if (!marks) {
    return null;
  }
  if (node.dataset.kind === 'work') {
    return marks.agents[node.dataset.node] ?? null;
  }
  const own = (stage?.agents ?? []).some((a) => marks.agents[a.role] === 'added');
  return marks.stages[stage?.id] ?? (own ? 'agents' : null);
}

const MARK_TEXT = { added: ', added', dropped: ', dropped', agents: ', with added agents' };

/** Draws the round flow of the view; a click on a node selects its stage. */
function drawFlow() {
  const place = state.el.querySelector('.pipe-flow');
  const focus = [...place.querySelectorAll('.flow-node')].indexOf(document.activeElement);
  const { stages, marks } = viewOf(state);
  const graph = roundFlow(EXAMPLE, { wide: true, pipeline: flowPipeline({ stages }) });
  const places = nodeStages(stages);
  for (const [k, node] of graph.querySelectorAll('.flow-node').entries()) {
    const i = places[k];
    const mark = markOf(node, stages[i], marks);
    node.setAttribute('role', 'button');
    node.setAttribute('tabindex', '0');
    node.setAttribute('aria-pressed', String(i === state.selected));
    node.toggleAttribute('data-invalid', hasError(i));
    if (mark) {
      node.dataset.mark = mark;
    }
    node.title = `Settings of the ${stages[i]?.id ?? ''} stage${MARK_TEXT[mark] ?? ''}`;
    node.setAttribute('aria-label', `${node.title}${hasError(i) ? ': has an error' : ''}`);
    node.addEventListener('click', () => select(i));
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        select(i);
      }
    });
  }
  place.replaceChildren(graph);
  place.querySelectorAll('.flow-node')[focus]?.focus({ preventScroll: true });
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
  state.el.querySelector('.pipe-status').textContent = statusText();
  state.el.querySelector('.pipe-all-errors').replaceChildren(...state.errors.map((e) => errorLine(e)));
  state.el.querySelector('[data-act="save"]').disabled = !dirty() || !valid();
  state.el.querySelector('[data-act="discard"]').disabled = !dirty();
}

/** Checks the draft; only the answer of the last check counts. */
async function check() {
  const own = ++state.checking;
  refresh();
  let errors;
  try {
    ({ errors } = await send(true));
  } catch (error) {
    errors = [{ field: '(server)', message: error.message }];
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
  aside.replaceChildren(h('div', { class: 'pipe-settings' }, ...parts));
  aside.hidden = false;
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
  const focused = picker.contains(document.activeElement);
  picker.replaceChildren(...unitPicker(state, actions));
  if (focused) {
    picker.querySelector('select')?.focus({ preventScroll: true });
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
    const { errors } = await send(false);
    state.errors = errors;
    if (errors.length === 0) {
      state.saved = JSON.stringify(state.draft);
      state.message = 'Saved. The file is not committed.';
    }
  } catch (error) {
    state.errors = [{ field: '(server)', message: error.message }];
  }
  refresh();
}

/** Shows the diff of the file; its button saves. */
async function save() {
  let answer;
  try {
    answer = await send(true);
  } catch (error) {
    answer = { errors: [{ field: '(server)', message: error.message }] };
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
    answer = { error: error.message };
  }
  if (answer.error || !editable(answer.pipeline)) {
    const why = answer.error ?? 'The editor cannot read this pipeline: edit the file by hand.';
    state.draft = null;
    state.el.querySelector('.pipe-status').textContent = why;
    state.el.querySelector('.pipe-all-errors').replaceChildren(...(answer.errors ?? []).map((e) => errorLine(e)));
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
  state.message = answer.file ? '' : 'No pipeline file: this is the default.';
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
    console.error(error.message);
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

/** A button of the editor. Save and Discard wait for a change. */
function act(name, text, click) {
  const el = button(text, { click, disabled: name === 'save' || name === 'discard' });
  el.dataset.act = name;
  return el;
}

function build() {
  const tools = h(
    'div',
    { class: 'pipe-tools' },
    act('add-gates', 'Add gates stage', () => add('gates')),
    act('add-review', 'Add review stage', () => add('review')),
    h('p', { class: 'pipe-status', role: 'status' }),
    act('discard', 'Discard', discard),
    act('save', 'Save…', () => void save()),
  );
  return h(
    'div',
    { class: 'pipe-editor' },
    h('div', { class: 'pipe-picker' }),
    h('p', { class: 'pipe-hint' }, 'Select a stage to change it.'),
    h('div', { class: 'pipe-flow' }),
    h('ul', { class: 'pipe-changes', 'aria-label': 'Changes of the unit' }),
    tools,
    h('ul', { class: 'pipe-all-errors pipe-errors' }),
  );
}

/**
 * The editor element; it stays between two draws of the view. `aside` is the inspector. A `fresh` view reads the
 * file again, when no change waits.
 */
export function pipelineEditor(aside, fresh) {
  state.aside = aside;
  state.el ??= build();
  if (fresh && !(state.draft && dirty())) {
    state.selected = null;
    void load();
  }
  return state.el;
}
