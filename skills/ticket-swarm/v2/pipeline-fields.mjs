// The settings of one stage, in the inspector. Each control has the path of its field in `data-field`, so an
// error of the server can mark it.
import { h } from './dom.mjs';
import { addAgent, canMove, moveStage, removeAgent, removeStage, renameRole, renameStage } from './pipeline-draft.mjs';

/**
 * @typedef {{ draft: any, agents: string[], changed: () => void, redraw: () => void,
 *   select: (i: number | null) => void }} Editing
 * `changed` follows a value, `redraw` a change of the parts of the stage, and `select` shows another stage.
 */

const KIND_NAMES = { work: 'Work', merge: 'Merge', gates: 'Gates', review: 'Review', land: 'Land' };

export function button(name, { click, disabled = false, title = null }) {
  const el = h('button', { type: 'button', disabled, title }, name);
  el.addEventListener('click', click);
  return el;
}

const labelled = (label, path, control) =>
  h('label', { class: 'pipe-field', 'data-field': path }, h('span', {}, label), control);

/** A text input of `value`; `set` takes each new text. */
function text(value, { set, type = 'text', placeholder = null }) {
  const el = h('input', { type, placeholder, spellcheck: 'false', autocomplete: 'off' });
  el.value = value ?? '';
  el.addEventListener('input', () => set(el.value));
  return el;
}

function area(list, { set, placeholder = null }) {
  const el = h('textarea', { rows: 4, placeholder, spellcheck: 'false' });
  el.value = (Array.isArray(list) ? list : []).join('\n');
  el.addEventListener('input', () => set(el.value));
  return el;
}

/** A choice of `values`; a value that is not in them stays as a choice. */
function choice(value, values, set) {
  const all = values.includes(value) || value === undefined ? values : [value, ...values];
  const el = h('select', {}, ...all.map((v) => h('option', { value: v }, v)));
  el.value = value ?? all[0];
  el.addEventListener('change', () => set(el.value));
  return el;
}

const lines = (value) =>
  value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** Sets `key` of `target`; an empty value leaves the key out of the file. */
function put(target, key, value) {
  // The text of the file and the request leave out an undefined key.
  target[key] = value === '' ? undefined : value;
}

function ownsField(agent, path, editing) {
  const set = (value) => {
    agent.owns = value;
    editing.changed();
  };
  const skip = (value) => {
    put(agent, 'skipWhen', value);
    editing.changed();
  };
  return [
    labelled('Owns the files', `${path}.owns`, text(agent.owns, { set })),
    labelled('Skipped when', `${path}.skipWhen`, text(agent.skipWhen, { set: skip, placeholder: 'never' })),
  ];
}

function agentBox(stage, k, { path, editing }) {
  const agent = stage.agents[k];
  const at = `${path}.agents[${k}]`;
  const rename = (value) => {
    renameRole(editing.draft, agent, value);
    editing.changed();
  };
  const definition = (value) => {
    agent.agent = value;
    editing.changed();
  };
  const remove = () => {
    removeAgent(editing.draft, stage, k);
    editing.redraw();
  };
  return h(
    'fieldset',
    { 'data-field': at },
    h('legend', {}, `Agent ${k + 1}`),
    labelled('Role', `${at}.role`, text(agent.role, { set: rename })),
    labelled('Agent definition', `${at}.agent`, choice(agent.agent, editing.agents, definition)),
    ...(stage.kind === 'work' ? ownsField(agent, at, editing) : []),
    button('Remove agent', { click: remove }),
  );
}

function agentList(stage, path, editing) {
  const boxes = (stage.agents ?? []).map((_, k) => agentBox(stage, k, { path, editing }));
  const add = () => {
    addAgent(editing.draft, stage);
    editing.redraw();
  };
  return h(
    'div',
    { class: 'pipe-agents', 'data-field': `${path}.agents` },
    ...boxes,
    button('Add agent', { click: add }),
  );
}

function failField(stage, path, editing) {
  const set = (value) => {
    stage.fail = value;
    editing.changed();
  };
  return labelled('A FAIL is', `${path}.fail`, choice(stage.fail ?? 'soft', ['soft', 'hard'], set));
}

function gateFields(stage, path, editing) {
  const list = (key, label, placeholder) => {
    const set = (value) => {
      stage[key] = lines(value);
      editing.changed();
    };
    return labelled(label, `${path}.${key}`, area(stage[key], { set, placeholder }));
  };
  const omitted = (key) => (stage[key] === undefined ? 'from the board config' : null);
  return [
    list('commands', 'Commands, one per line', omitted('commands')),
    list('rerun', 'Run again once alone', omitted('rerun')),
    failField(stage, path, editing),
  ];
}

function reviewFields(stage, path, editing) {
  const split = (value) => {
    put(stage, 'splitAbove', value === '' ? '' : Number(value));
    editing.changed();
  };
  const control = text(stage.splitAbove, { set: split, type: 'number', placeholder: 'from the board config' });
  return [
    agentList(stage, path, editing),
    labelled('Split a diff above (lines)', `${path}.splitAbove`, control),
    failField(stage, path, editing),
  ];
}

function mergeFields(stage, path, editing) {
  const order = (value) => {
    stage.order = value
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    editing.changed();
  };
  const resolver = (value) => {
    stage.resolver = value;
    editing.changed();
  };
  const names = Array.isArray(stage.order) ? stage.order.join(', ') : '';
  return [
    labelled('Merge order', `${path}.order`, text(names, { set: order })),
    h('p', {}, 'On a conflict the owner of the file wins.'),
    labelled('Agent for the rest', `${path}.resolver`, choice(stage.resolver, editing.agents, resolver)),
  ];
}

const FIELDS = {
  work: (stage, path, editing) => [agentList(stage, path, editing)],
  merge: mergeFields,
  gates: gateFields,
  review: reviewFields,
  land: () => [h('p', {}, 'The runner squashes and closes the ticket. This stage has no settings.')],
};

/** Move and remove, for a `gates` or `review` stage. */
function placeButtons(i, editing) {
  const move = (by, label) => {
    const click = () => {
      moveStage(editing.draft, i, by);
      editing.select(i + by);
    };
    return button(label, { click, disabled: !canMove(editing.draft, i, by) });
  };
  const remove = () => {
    removeStage(editing.draft, i);
    editing.select(null);
  };
  return h(
    'div',
    { class: 'pipe-buttons' },
    move(-1, 'Move earlier'),
    move(1, 'Move later'),
    button('Remove stage', { click: remove }),
  );
}

/** The elements of the settings of stage `i` of the draft. */
export function stageSettings(i, editing) {
  const stage = editing.draft.stages[i];
  const path = `stages[${i}]`;
  const rename = (value) => {
    renameStage(editing.draft, stage, value);
    editing.changed();
  };
  const close = button('✕', { click: () => editing.select(null), title: 'Close' });
  close.setAttribute('aria-label', 'Close');
  const title = h('h2', {}, `${KIND_NAMES[stage.kind] ?? stage.kind} stage`);
  const name = stage.kind === 'land' ? null : labelled('Stage id', `${path}.id`, text(stage.id, { set: rename }));
  const fields = Object.hasOwn(FIELDS, stage.kind) ? FIELDS[stage.kind](stage, path, editing) : [];
  const movable = stage.kind === 'gates' || stage.kind === 'review';
  return [
    h('header', {}, title, close),
    name,
    ...fields,
    movable ? placeButtons(i, editing) : null,
    h('ul', { class: 'pipe-errors', 'aria-live': 'polite' }),
  ].filter(Boolean);
}
